// Persistent `agy acp` stdio JSON-RPC client process.
import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import type { PermissionMode } from '../../common/types.ts'
import { preemptAgyAutoUpdate } from '../../host/auto-updater.ts'
import { killTree } from '../../runtime/agy/process.ts'
import { consoleOutputEncoding, makeLineDecoder } from '../../runtime/agy/console.ts'
import { withAgyQuietEnv } from '../../runtime/agy/env.ts'
import { awaitAuthEvidence, classifyIdentity, readAuthEmailFromLog, type AuthEvidence } from './identity.ts'
import { extractAvailableCommands, pickPermissionOption, type AvailableCommand, type JsonRpcResponse } from './protocol.ts'
import { runAcpTurn, type AcpPromptOptions } from './turn.ts'
import { collectAdvertisedModels, extractCurrentModelId } from './session-models.ts'
import {
  AcpRpcError,
  openAcpSession,
  type AcpOpenSessionOptions,
  type AcpOpenSessionResult,
  type AcpSessionConfigState,
  type AcpSessionOpenStatus,
  type AcpSessionOpsHost,
} from './session-ops.ts'
export type { AcpOpenSessionOptions, AcpOpenSessionResult, AcpSessionOpenStatus }
import {
  ClosingSessionGuard,
  confirmSessionClose,
  DEFAULT_HANDOFF_CLOSE_MS,
  DEFAULT_HANDOFF_EXIT_MS,
  SessionClaimLock,
  waitExitOnEmitter,
  waitPromptSettledOnEmitter,
} from './session-handoff.ts'
import { buildAcpSpawnArgs, resolveAcpLogFile, spawnAcpChild } from './spawn.ts'

export interface AcpProcessOptions {
  bin: string
  cwd: string
  env?: NodeJS.ProcessEnv
  permissionMode: PermissionMode
  sandbox?: boolean
  agent?: string
  addDirs?: readonly string[]
  preemptAutoUpdate?: boolean
  log?: (msg: string) => void
  /** Directory for the per-process `acp-*.log` (default: <state>/logs). */
  logDir?: string
  /** Explicit log file path (tests / diagnostics); overrides `logDir`. */
  logFile?: string
  /**
   * Account this process is SUPPOSED to authenticate as. When set, the identity
   * agy reports in its own log (`applyAuthResult: email=...`) is compared after
   * the first session is opened: the machine-wide credential slot can be
   * refreshed by another agy at its own hourly mark, and a mismatch means this
   * process is silently spending someone else's quota.
   */
  expectedEmail?: string
  /** Account has its own isolated HOME; a keyring fallback means the wrong account. */
  expectedIsolated?: boolean
}

/** Absolute stderr kept per process; older bytes are dropped from the front. */
const STDERR_MAX_CHARS = 256 * 1024

interface PendingRpc {
  resolve: (res: Record<string, unknown>) => void
  reject: (err: Error) => void
  timer?: NodeJS.Timeout
  /** RPC name: lets `isBusy` tell a long turn from a short control request. */
  method: string
  sessionId?: string
}

export class AcpProcess extends EventEmitter {
  private child: ChildProcess | null = null
  private nextId = 1
  private readonly pending = new Map<number, PendingRpc>()
  private readonly sessionListeners = new Map<string, Set<(u: Record<string, unknown>) => void>>()
  private readonly openSessions = new Set<string>()
  private readonly closing = new ClosingSessionGuard()
  private readonly openClaim = new SessionClaimLock()
  // Last mode/model/effort actually applied per session (`session/set_config_option` is not idempotent on agy).
  private readonly sessionConfigs = new Map<string, AcpSessionConfigState>()
  /** Advertised model ids per session (atomic `${model}-${effort}` switch). */
  private readonly sessionModels = new Map<string, Set<string>>()
  private readonly sessionCurrentModels = new Map<string, string>()
  private buffer = ''
  /**
   * Rolling stderr window plus absolute character offsets, so a failure can be
   * classified from THIS turn's stderr only. The previous transport fed the
   * whole tail into every failure, which let one old warning poison later
   * classifications.
   */
  private stderrBuffer = ''
  private stderrStart = 0
  private stderrEnd = 0
  private logFile: string | null = null
  /** Identity agy reported for THIS process (cached: the log line never changes). */
  private authEmail: string | null = null
  /** The identity probe already ran for this process — never wait on it twice. */
  private identityProbeDone = false
  private identityProbe: Promise<AuthEvidence> | null = null
  private alive = false
  private exited = false
  private supportsInlineImages = false
  private activePrompts = 0
  private readonly rebuiltSessions = new Set<string>()
  private availableCommands: AvailableCommand[] = []
  private initPromise: Promise<Record<string, unknown>> | null = null
  lastUsedAt = Date.now()

  constructor(private readonly opts: AcpProcessOptions) {
    super()
  }

  isAlive(): boolean { return this.alive && this.child !== null }
  hasExited(): boolean { return this.exited }
  waitForExit(timeoutMs = DEFAULT_HANDOFF_EXIT_MS, signal?: AbortSignal): Promise<boolean> {
    return waitExitOnEmitter(this, () => this.exited, timeoutMs, signal)
  }
  get advertisedCommands(): readonly AvailableCommand[] { return this.availableCommands }
  /** Foreground prompts own the process until completion, timeout or cancellation. */
  hasActivePrompt(): boolean { return this.activePrompts > 0 }
  /** Live child pid, or null before start / after exit (stray reconciliation). */
  get pid(): number | null { return this.child?.pid ?? null }
  /** A `session/prompt` is still in flight — the child is mid-turn, however quiet (#182). */
  get isBusy(): boolean {
    for (const p of this.pending.values()) if (p.method === 'session/prompt') return true
    return false
  }
  get sessionCount(): number { return this.openSessions.size }
  /** Tail of the process stderr (diagnostics / crash messages). */
  get stderr(): string { return this.stderrBuffer.slice(-4096) }
  /** Absolute stderr offset right now; pass it to `readStderrSince` later. */
  stderrOffset(): number { return this.stderrEnd }
  /** stderr text produced since `offset` ('' when the window already rotated past it). */
  readStderrSince(offset: number): string {
    const from = Math.max(offset, this.stderrStart)
    if (from >= this.stderrEnd) return ''
    return this.stderrBuffer.slice(from - this.stderrStart)
  }
  /** Path of the agy ACP log this process writes (null until started). */
  get logFilePath(): string | null { return this.logFile }
  /** True when the remote `agy acp` advertised `promptCapabilities.image === true`. */
  get supportsImageBlocks(): boolean { return this.supportsInlineImages }
  hasOpenSession(sessionId: string): boolean { return this.openSessions.has(sessionId) }
  consumeRebuiltSession(sessionId: string): boolean { return this.rebuiltSessions.delete(sessionId) }

  /**
   * The account agy authenticated as, read from its own `--log-file`. Gate 2:
   * the credential slot is machine-wide, so the account we dispatched is no
   * proof of the account this process loaded — another agy can refresh the slot
   * at its own hourly mark and hand this process the wrong identity.
   * Returns null until agy has written the line (a few seconds after start).
   */
  readAuthEmail(): string | null {
    if (this.authEmail !== null) return this.authEmail
    const email = readAuthEmailFromLog(this.logFile)
    if (email !== null) this.authEmail = email
    return email
  }

  private appendStderr(text: string): void {
    if (text === '') return
    this.stderrBuffer += text
    this.stderrEnd += text.length
    if (this.stderrBuffer.length > STDERR_MAX_CHARS) {
      const drop = this.stderrBuffer.length - STDERR_MAX_CHARS
      this.stderrBuffer = this.stderrBuffer.slice(drop)
      this.stderrStart += drop
    }
  }

  /**
   * Reserve a per-process log path so `agy acp --log-file` writes somewhere the
   * plugin owns and can read after an empty turn. agy logs the real cause of a
   * silent failure (proxy connect errors, executor construction) only there —
   * the JSON-RPC stream and stderr both stay empty.
   */
  private resolveLogFile(): string {
    if (this.logFile === null) {
      this.logFile = resolveAcpLogFile(this.opts.logFile, this.opts.logDir)
    }
    return this.logFile
  }

  subscribeSession(sessionId: string, listener: (u: Record<string, unknown>) => void): () => void {
    let set = this.sessionListeners.get(sessionId)
    if (!set) {
      set = new Set()
      this.sessionListeners.set(sessionId, set)
    }
    set.add(listener)
    return () => {
      const current = this.sessionListeners.get(sessionId)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) this.sessionListeners.delete(sessionId)
    }
  }

  private ensureStarted(): void {
    if (this.child !== null) return
    const env = withAgyQuietEnv(this.opts.env ?? process.env)
    if (this.opts.preemptAutoUpdate !== false) preemptAgyAutoUpdate(env)
    const args = buildAcpSpawnArgs(this.opts, this.resolveLogFile())

    const child = spawnAcpChild(this.opts, args, env)
    this.child = child
    this.alive = true
    this.exited = false
    child.stdin?.on('error', () => {})

    const outDec = makeLineDecoder(consoleOutputEncoding())
    const errDec = makeLineDecoder(consoleOutputEncoding())
    child.stdout?.on('data', (chunk: Buffer) => this.consumeStdout(outDec.push(chunk)))
    child.stderr?.on('data', (chunk: Buffer) => this.appendStderr(errDec.push(chunk)))
    child.on('close', (code, sig) => {
      this.consumeStdout(outDec.flush() + '\n')
      this.appendStderr(errDec.flush())
      this.alive = false
      this.exited = true
      this.child = null
      const err = new Error(`agy acp exited (code=${String(code)}, signal=${String(sig)}): ${this.stderr.slice(-240)}`)
      for (const [, p] of this.pending) {
        if (p.timer) clearTimeout(p.timer)
        p.reject(err)
      }
      this.pending.clear()
      this.openSessions.clear()
      this.closing.clearAll()
      this.sessionConfigs.clear()
      this.sessionModels.clear()
      this.sessionCurrentModels.clear()
      this.emit('rpc-settled', '')
      this.emit('exit', code, sig)
    })
    child.on('error', (err) => {
      this.alive = false
      this.appendStderr(String(err))
    })
  }

  private consumeStdout(text: string): void {
    if (text === '') return
    this.buffer += text
    let nl: number
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).replace(/\r$/, '').trim()
      this.buffer = this.buffer.slice(nl + 1)
      if (line !== '') this.handleLine(line)
    }
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(line) as Record<string, unknown>
    } catch {
      return
    }
    // ANY inbound frame is activity so streaming mirrored-tool runs do not look idle.
    this.lastUsedAt = Date.now()
    if ((typeof msg.id === 'number' || typeof msg.id === 'string') && typeof msg.method === 'string') {
      this.handleServerRequest(msg.id, msg.method, (msg.params ?? {}) as Record<string, unknown>)
      return
    }
    if (typeof msg.id === 'number') {
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      if (p.timer) clearTimeout(p.timer)
      const resp = msg as unknown as JsonRpcResponse
      if (resp.error) {
        p.reject(new AcpRpcError(resp.error.code, resp.error.message || `ACP error ${resp.error.code}`))
      } else {
        p.resolve(resp.result ?? {})
      }
      this.emit('rpc-settled', p.sessionId ?? '')
      return
    }
    if (msg.method === 'session/update' && msg.params && typeof msg.params === 'object') {
      const params = msg.params as { sessionId?: unknown; update?: unknown }
      const sid = typeof params.sessionId === 'string' ? params.sessionId : ''
      const update = params.update && typeof params.update === 'object' ? (params.update as Record<string, unknown>) : null
      if (sid && update) {
        const cmds = extractAvailableCommands(update)
        if (cmds !== null) this.availableCommands = cmds
        const set = this.sessionListeners.get(sid)
        if (set) for (const cb of [...set]) cb(update)
      }
    }
  }

  private handleServerRequest(id: number | string, method: string, params: Record<string, unknown>): void {
    if (method === 'session/request_permission') {
      const sid = typeof params.sessionId === 'string' ? params.sessionId : ''
      if (this.closing.isClosing(sid)) {
        try { this.writeLine({ jsonrpc: '2.0', id, result: { outcome: { outcome: 'cancelled' } } }) } catch { /* ignore */ }
        return
      }
      const outcome = pickPermissionOption(params, this.opts.permissionMode)
      this.writeLine({ jsonrpc: '2.0', id, result: { outcome } })
      return
    }
    this.writeLine({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported client method: ${method}` } })
  }

  cancelSession(sessionId: string): void {
    this.notify('session/cancel', { sessionId })
  }

  private writeLine(payload: unknown): void {
    if (!this.child?.stdin || !this.alive) throw new Error('agy acp process is not running')
    this.child.stdin.write(JSON.stringify(payload) + '\n')
  }

  request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 60_000,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (signal?.aborted) {
      return Promise.reject(new Error(`ACP request ${method} aborted`))
    }
    this.ensureStarted()
    this.lastUsedAt = Date.now()
    const id = this.nextId++
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId : undefined
    return new Promise((resolve, reject) => {
      let settled = false
      let timer: NodeJS.Timeout | undefined
      const cleanup = () => {
        if (timer) { clearTimeout(timer); timer = undefined }
        if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      }
      const finishResolve = (res: Record<string, unknown>) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(res)
      }
      const finishReject = (err: Error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(err)
      }
      const onAbort = signal
        ? () => {
            if (this.pending.delete(id)) this.emit('rpc-settled', sessionId ?? '')
            finishReject(new Error(`ACP request ${method} aborted`))
          }
        : undefined
      if (signal && onAbort) signal.addEventListener('abort', onAbort, { once: true })
      timer = timeoutMs > 0
        ? setTimeout(() => {
            if (this.pending.delete(id)) this.emit('rpc-settled', sessionId ?? '')
            finishReject(new Error(`ACP request ${method} timed out after ${timeoutMs}ms`))
          }, timeoutMs)
        : undefined
      timer?.unref?.()
      this.pending.set(id, {
        resolve: finishResolve,
        reject: finishReject,
        method,
        ...(timer ? { timer } : {}),
        ...(sessionId ? { sessionId } : {}),
      })
      try {
        this.writeLine({ jsonrpc: '2.0', id, method, params })
      } catch (e) {
        if (this.pending.delete(id)) this.emit('rpc-settled', sessionId ?? '')
        finishReject(e instanceof Error ? e : new Error(String(e)))
      }
    })
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (!this.alive || !this.child) return
    this.lastUsedAt = Date.now()
    try {
      this.writeLine({ jsonrpc: '2.0', method, params })
    } catch {
      // ignore closed pipe
    }
  }

  async ensureInitialized(): Promise<Record<string, unknown>> {
    if (!this.initPromise) {
      this.initPromise = this.request('initialize', { protocolVersion: 1, clientCapabilities: {} }, 25_000)
        .then((res) => {
          const caps = (res.agentCapabilities ?? res.capabilities) as
            | { promptCapabilities?: { image?: unknown } }
            | undefined
          this.supportsInlineImages = caps?.promptCapabilities?.image === true
          return res
        })
        .catch((err) => {
          this.initPromise = null
          throw err
        })
    }
    return this.initPromise
  }

  private sessionOpsHost(): AcpSessionOpsHost {
    return {
      ensureInitialized: () => this.ensureInitialized(),
      request: (method, params, timeoutMs, signal) => this.request(method, params, timeoutMs, signal),
      subscribeSession: (sid, listener) => this.subscribeSession(sid, listener),
      rememberModels: (sid, r) => this.rememberModels(sid, r),
      clearTombstone: (sid) => this.closing.clearTombstone(sid),
      openSessions: this.openSessions,
      rebuiltSessions: this.rebuiltSessions,
      sessionConfigs: this.sessionConfigs,
      sessionModels: this.sessionModels,
      sessionCurrentModels: this.sessionCurrentModels,
      defaultPermissionMode: this.opts.permissionMode,
      assertIdentity: () => this.assertIdentity(),
    }
  }

  openSession(opts: AcpOpenSessionOptions): Promise<AcpOpenSessionResult> {
    if (opts.signal?.aborted) return Promise.reject(new Error('ACP openSession aborted'))
    const run = () => openAcpSession(this.sessionOpsHost(), opts)
    return opts.resumeId ? this.openClaim.run(opts.resumeId, opts.signal, run) : run()
  }

  /** Record the model ids and currentModelId a session advertises. */
  private rememberModels(sid: string, r: Record<string, unknown>): void {
    const advertised = collectAdvertisedModels(r)
    if (advertised.length > 0) this.sessionModels.set(sid, new Set(advertised.map((m) => m.slug)))
    const currentModelId = extractCurrentModelId(r)
    if (currentModelId !== undefined) this.sessionCurrentModels.set(sid, currentModelId)
  }

  /**
   * Gate 2: prove this process is running as the account we dispatched.
   * agy prints its resolved identity to the `--log-file` a few seconds after
   * start; the slot is machine-wide, so a mismatched identity means another agy
   * refreshed it under us and this turn would bill the wrong account.
   * Failing here (instead of silently answering) lets the caller reinstall the
   * slot and retry once.
   */
  private async assertIdentity(): Promise<void> {
    const expected = (this.opts.expectedEmail ?? '').trim().toLowerCase()
    if (expected === '') return
    if (this.authEmail !== null) return this.checkIdentity(this.authEmail, expected)
    if (this.identityProbeDone) return
    this.identityProbe ??= awaitAuthEvidence(this.logFile, () => this.isAlive()).finally(() => {
      this.identityProbeDone = true
    })
    const evidence = await this.identityProbe
    // Only a DIFFERENT account in the log is actionable; an identity agy could not
    // prove because its userinfo lookup died on the network is retried, not flagged.
    const verdict = classifyIdentity(evidence, expected, this.opts.expectedIsolated === true)
    if (verdict.kind === 'mismatch' || verdict.kind === 'unproven') throw new Error(verdict.message)
    if (evidence.email === null) return
    this.authEmail = evidence.email
  }

  private checkIdentity(actual: string, expected: string): void {
    if (actual === expected) return
    throw new Error(`ACP identity mismatch: agy authenticated as ${actual}, expected ${expected}`)
  }

  async prompt(opts: AcpPromptOptions): Promise<Record<string, unknown>> {
    const effectiveOpts = this.supportsInlineImages ? opts : { ...opts, images: undefined }
    this.activePrompts++
    try {
      return await runAcpTurn(this, effectiveOpts)
    } finally {
      this.activePrompts--
      if (!this.hasActivePrompt()) this.lastUsedAt = Date.now()
    }
  }

  private hasPendingPromptFor(sessionId: string): boolean {
    for (const p of this.pending.values()) {
      if (p.method === 'session/prompt' && p.sessionId === sessionId) return true
    }
    return false
  }

  private clearSessionState(sessionId: string): void {
    this.openSessions.delete(sessionId)
    this.sessionConfigs.delete(sessionId)
    this.sessionModels.delete(sessionId)
    this.sessionCurrentModels.delete(sessionId)
    this.rebuiltSessions.delete(sessionId)
    this.sessionListeners.delete(sessionId)
  }

  closeSessionConfirmed(
    sessionId: string,
    timeoutMs = DEFAULT_HANDOFF_CLOSE_MS,
    signal?: AbortSignal,
  ): Promise<boolean> {
    this.closing.markClosing(sessionId, (s) => this.openSessions.has(s))
    return confirmSessionClose(
      {
        isAlive: () => this.isAlive(),
        hasExited: () => this.exited,
        waitForExit: (ms, sig) => this.waitForExit(ms, sig),
        hasPendingPromptFor: (sid) => this.hasPendingPromptFor(sid),
        cancelSession: (sid) => this.cancelSession(sid),
        waitPromptSettled: (sid, ms, sig) => waitPromptSettledOnEmitter(this, sid, ms, sig),
        requestClose: async (sid, ms, sig) => {
          await this.request('session/close', { sessionId: sid }, ms, sig)
        },
        clearSessionState: (sid) => this.clearSessionState(sid),
      },
      sessionId,
      timeoutMs,
      signal,
    )
  }

  async closeSession(sessionId: string): Promise<void> {
    this.closing.markClosing(sessionId, (s) => this.openSessions.has(s))
    await this.closeSessionConfirmed(sessionId, 10_000).catch(() => undefined)
    this.clearSessionState(sessionId)
  }

  /** Graceful close: end stdin and let agy flush SQLite, then kill remainder. */
  async closeGracefully(timeoutMs: number): Promise<void> {
    if (!this.isAlive()) {
      this.close()
      return
    }
    const c = this.child
    try { c?.stdin?.end() } catch { /* ignore */ }
    const exited = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs)
      timer.unref?.()
      this.once('exit', () => {
        clearTimeout(timer)
        resolve(true)
      })
    })
    if (!exited) this.close()
    else this.alive = false
  }

  close(): void {
    this.alive = false
    const c = this.child
    this.child = null
    this.initPromise = null
    if (!c) {
      this.exited = true
      return
    }
    try { c.stdin?.end() } catch { /* ignore */ }
    // agy spawns helpers that ignore SIGTERM and orphan if only bare kill() runs.
    killTree(c)
  }
}
