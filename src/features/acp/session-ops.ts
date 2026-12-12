// Session restore and configuration helpers extracted from AcpProcess so
// client.ts stays focused on process lifecycle and JSON-RPC transport.
import { sleepWithAbort } from '../../common/async.ts'
import type { PermissionMode } from '../../common/types.ts'
import { prefillSessionConfigFromCurrentModel } from './session-models.ts'

export class AcpRpcError extends Error {
  readonly code: number
  constructor(code: number, message: string) {
    super(message)
    this.name = 'AcpRpcError'
    this.code = code
  }
}

export type AcpSessionOpenStatus = 'cached' | 'resumed' | 'loaded' | 'created'

export interface AcpOpenSessionResult {
  sessionId: string
  status: AcpSessionOpenStatus
  /**
   * True when a resume/load was requested but the server could not prove it
   * restored anything (a stale id or a foreign account). The caller must then
   * rebuild the context instead of silently continuing on an empty session.
   */
  resumeFailed: boolean
}

export interface AcpOpenSessionOptions {
  cwd: string
  resumeId?: string
  addDirs?: readonly string[]
  model?: string
  effort?: string
  mode?: PermissionMode
  signal?: AbortSignal
}

export interface AcpSessionConfigState {
  mode: string
  model: string
  effort: string
}

export interface AcpSessionOpsHost {
  ensureInitialized(): Promise<Record<string, unknown>>
  request(method: string, params: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal): Promise<Record<string, unknown>>
  subscribeSession(sessionId: string, listener: (u: Record<string, unknown>) => void): () => void
  rememberModels(sid: string, r: Record<string, unknown>): void
  clearTombstone(sessionId: string): void
  readonly openSessions: Set<string>
  readonly rebuiltSessions: Set<string>
  readonly sessionConfigs: Map<string, AcpSessionConfigState>
  readonly sessionModels: Map<string, Set<string>>
  readonly sessionCurrentModels: Map<string, string>
  readonly defaultPermissionMode: PermissionMode
  assertIdentity(): Promise<void>
}

const LOAD_REPLAY_BUDGET_MS = 1_500
const LOAD_REPLAY_STEP_MS = 100

/**
 * Restore a persisted session via `session/resume`, falling back to `session/load`
 * and polling up to 1.5s for replay evidence so an empty load is never mistaken
 * for a restored conversation.
 */
export async function restoreAcpSession(
  host: AcpSessionOpsHost,
  sessionId: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<{ sessionId: string; status: 'resumed' | 'loaded' } | null> {
  if (signal?.aborted) throw new Error(`ACP restoreSession for ${sessionId} aborted`)
  try {
    const r = await host.request('session/resume', { sessionId, cwd, mcpServers: [] }, 30_000, signal)
    const sid = typeof r.sessionId === 'string' && r.sessionId !== '' ? r.sessionId : sessionId
    host.rememberModels(sid, r)
    return { sessionId: sid, status: 'resumed' }
  } catch (err) {
    if (signal?.aborted) throw err
  }
  let replayed = 0
  let cachedReadTokens = 0
  const unsub = host.subscribeSession(sessionId, (u) => {
    const kind = typeof u.sessionUpdate === 'string' ? u.sessionUpdate : ''
    if (
      kind === 'agent_message_chunk' ||
      kind === 'agent_thought_chunk' ||
      kind === 'user_message_chunk' ||
      kind === 'tool_call' ||
      kind === 'tool_call_update'
    ) {
      replayed += 1
    }
    if (kind === 'usage_update') {
      const raw = u.cachedReadTokens ?? u.cache_read_tokens ?? u.cached_read_tokens
      const n = typeof raw === 'number' ? raw : Number.NaN
      if (Number.isFinite(n) && n > cachedReadTokens) cachedReadTokens = n
    }
  })
  try {
    const r = await host.request('session/load', { sessionId, cwd, mcpServers: [] }, 30_000, signal)
    const sid = typeof r.sessionId === 'string' && r.sessionId !== '' ? r.sessionId : sessionId
    host.rememberModels(sid, r)
    const deadline = Date.now() + LOAD_REPLAY_BUDGET_MS
    while (replayed === 0 && cachedReadTokens === 0 && !signal?.aborted) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      await sleepWithAbort(Math.min(LOAD_REPLAY_STEP_MS, remaining), signal)
    }
    if (signal?.aborted) throw new Error(`ACP restoreSession for ${sessionId} aborted`)
    if (replayed === 0 && cachedReadTokens === 0) return null
    return { sessionId: sid, status: 'loaded' }
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  } finally {
    unsub()
  }
}

/**
 * Apply permission mode, model, and effort to `sid`, skipping already-matching
 * config and failing closed if `plan` mode cannot be asserted.
 */
export async function applyAcpSessionConfig(
  host: AcpSessionOpsHost,
  sid: string,
  opts: { model?: string; effort?: string; mode?: PermissionMode; signal?: AbortSignal },
): Promise<void> {
  const mode = opts.mode ?? host.defaultPermissionMode
  const model = opts.model?.trim() ?? ''
  const effort = opts.effort?.trim() ?? ''
  const prev =
    host.sessionConfigs.get(sid) ??
    prefillSessionConfigFromCurrentModel(
      host.sessionCurrentModels.get(sid),
      host.sessionModels.get(sid),
      model,
      effort,
    )
  if (prev?.mode !== mode && mode !== 'skip') {
    const modeReq = host.request('session/set_mode', { sessionId: sid, modeId: mode }, 15_000, opts.signal)
    if (mode === 'plan') {
      await modeReq.catch((err) => {
        throw new Error(`ACP session/set_mode(plan) failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    } else {
      await modeReq.catch(() => undefined)
    }
  }
  const modelChanged = model !== '' && prev?.model !== model
  let appliedAtomically = false
  if (modelChanged) {
    const atomicId = effort !== '' && !model.endsWith('-' + effort) ? `${model}-${effort}` : model
    if (host.sessionModels.get(sid)?.has(atomicId)) {
      appliedAtomically = await host
        .request('session/set_model', { sessionId: sid, modelId: atomicId }, 15_000, opts.signal)
        .then(() => true)
        .catch(() => false)
    }
    if (!appliedAtomically) {
      await host
        .request('session/set_config_option', { sessionId: sid, configId: 'model', value: model }, 15_000, opts.signal)
        .catch(() => undefined)
    }
  }
  const effortToSend = effort !== '' ? effort : modelChanged ? '' : (prev?.effort ?? '')
  if (!appliedAtomically && effortToSend !== '' && (modelChanged || prev?.effort !== effortToSend)) {
    await host
      .request('session/set_config_option', { sessionId: sid, configId: 'thought_level', value: effortToSend }, 15_000, opts.signal)
      .catch(() => undefined)
  }
  host.sessionConfigs.set(sid, {
    mode,
    model: model === '' ? (prev?.model ?? '') : model,
    effort: effortToSend === '' ? '' : effortToSend,
  })
  await host.assertIdentity()
}

/** Open or resume an ACP session and apply mode/model/effort config. */
export async function openAcpSession(
  host: AcpSessionOpsHost,
  opts: AcpOpenSessionOptions,
): Promise<AcpOpenSessionResult> {
  await host.ensureInitialized()
  let sid = ''
  let status: AcpSessionOpenStatus = 'created'
  let resumeFailed = false
  if (opts.resumeId) {
    if (host.openSessions.has(opts.resumeId)) {
      sid = opts.resumeId
      status = 'cached'
    } else {
      const restored = await restoreAcpSession(host, opts.resumeId, opts.cwd, opts.signal)
      if (restored !== null) {
        sid = restored.sessionId
        status = restored.status
      } else {
        resumeFailed = true
      }
    }
  }
  if (sid === '') {
    const params: Record<string, unknown> = { cwd: opts.cwd, mcpServers: [] }
    if (opts.addDirs && opts.addDirs.length > 0) params.additionalDirectories = [...opts.addDirs]
    const r = await host.request('session/new', params, 30_000, opts.signal)
    sid = typeof r.sessionId === 'string' ? r.sessionId : ''
    if (sid === '') throw new Error('ACP session/new returned empty sessionId')
    host.rememberModels(sid, r)
    if (opts.resumeId && sid !== opts.resumeId) {
      host.rebuiltSessions.add(sid)
    }
  }
  host.clearTombstone(sid)
  host.openSessions.add(sid)
  await applyAcpSessionConfig(host, sid, opts)
  return { sessionId: sid, status, resumeFailed }
}
