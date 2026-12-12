// Execute one AttemptInput over the persistent `agy acp` session pool,
// populating the same RunRecording + finalizeAttempt lifecycle as the CLI path.
// Failure evidence is per-turn: the process outlives a single prompt, so its
// stderr ring and its --log-file are sliced from the offsets captured before the
// prompt. Feeding the whole tail into classifyFailure made an old proxy blip
// blame a later healthy turn.
import { readFile } from 'node:fs/promises'
import { delay } from '../../common/async.ts'
import {
  Err,
  extractAgyQuotaBanner,
  isNonConsumableResultError,
} from '../../common/types.ts'
import { logSize, readLogSlice } from '../../host/agy-log.ts'
import type { RunRecording } from '../../host/recording.ts'
import { resolveModelSlug } from '../../host/models.ts'
import { ensureIsolatedKeychain } from '../../host/runner.ts'
import { supportsSshIsolation } from '../../runtime/agy/env.ts'
import { buildAgyEnv } from '../../runtime/net/account-env.ts'
import { prepareOrchestratorSettingsForAcp } from './orchestrator-prep.ts'
import { createAttemptRecorder, type AttemptDeps, type AttemptInput, type AttemptSlot } from '../../provider/attempt.ts'
import {
  createLiveQuotaController,
  reportDirectToolQuota,
} from '../../provider/quota-failover.ts'
import { SubagentTracker } from '../subagent/tracker.ts'
import type { AcpProcess } from './client.ts'
import type { AcpSessionPool } from './pool.ts'
import { buildEmptyAcpTurnMessage, buildPromptFailure } from './prompt-failure.ts'
import { acpPromptResultToAgyEvent, acpUpdateToAgyEvents, createAcpStreamState } from './protocol.ts'
import { rebuildAcpSession } from './rebuild.ts'
import { AcpSessionHandoffError } from './session-handoff.ts'
import {
  applyThinkingOnlyNoReplyFallback,
  buildAcpPromptOutcome,
  finishAcpAttempt,
  identityFailureKind,
  isAgyFailureBanner,
  recoverAcpPromptResult,
  settleEarlyAbort,
  settleEarlyFailure,
  settleIdentityFailure,
  shouldRetryAcpOnCli,
  TrailingBannerTracker,
  type AcpPromptFlags,
  type AcpPromptOutcome,
} from './settle.ts'
export { isAgyFailureBanner, shouldSelfHealAcpResult } from './settle.ts'
import { AcpTranscriptUsageTailer } from './transcript-usage.ts'
import { reportAcpCacheTurn } from './cache-turn.ts'
import { FIRST_OUTPUT_GATE_MS, firstLine } from './turn-format.ts'

/** Drive one prompt and classify what happened. Never settles, never cleans up. */
async function runAcpPrompt(opts: {
  deps: AttemptDeps
  input: AttemptInput
  recorder: ReturnType<typeof createAttemptRecorder>
  proc: AcpProcess
  sid: string
  prompt: string
  onFirstOutput?: () => void
  sessionStatus: 'created' | 'resumed' | 'loaded' | 'cached' | 'rebuilt'
}): Promise<AcpPromptOutcome> {
  const { deps, input, recorder, proc, sid, prompt, onFirstOutput, sessionStatus } = opts
  const { cfg, account } = input
  const startedAt = Date.now()
  const streamState = createAcpStreamState()
  /** Anything at all arrived for this turn (including agy's own banners). */
  let emittedAny = false
  /** Real model output arrived (text that is not an infrastructure banner, or a tool call). */
  let sawRealOutput = false
  let sawText = false
  let sawThinking = false
  let sawTools = false
  let trailingSawText = false
  let trailingSawThinking = false
  const banners = new TrailingBannerTracker()
  let failedBanner: string | undefined
  const stderrOffset = proc.stderrOffset()
  const logFile = proc.logFilePath
  const logOffset = logSize(logFile)
  const roundStderr = (): string => proc.readStderrSince(stderrOffset)
  const roundLog = (): string => (logFile === null ? '' : readLogSlice(logFile, logOffset))
  let quotaCancelled = false
  const quotaCtrl = createLiveQuotaController({
    pool: deps.pool,
    account,
    inputFamily: input.family,
    activeModel: input.activeModel,
    emitNotice: (stepKey, text) => recorder.rec.append({ kind: 'step', stepKey, stepKind: 'subagent', text, raw: {} }),
    onTriggerKill: () => {
      quotaCancelled = true
      proc.cancelSession(sid)
    },
  })
  const subTracker = !input.isAux && sid !== ''
    ? new SubagentTracker({
        conversationId: sid,
        sessionKey: input.sessionKey,
        resumed: Boolean(input.binding?.conversationId),
        accountHome: recorder.rec.accountHome,
        log: deps.log,
        onEvent: (ev) => recorder.rec.append(ev),
        onQuotaExhausted: (info) => quotaCtrl.handleQuotaExhausted(info),
      })
    : null

  const usageTailer = !input.isAux && sid !== ''
    ? new AcpTranscriptUsageTailer(sid, recorder.rec.accountHome)
    : null
  let lastSampleModel: string | undefined
  let flushedAfterContent = false
  const flushTranscriptUsage = (): number => {
    if (!usageTailer) return 0
    const samples = usageTailer.poll()
    for (const s of samples) {
      if (s.model) lastSampleModel = s.model
      recorder.rec.append({
        kind: 'step',
        stepKey: s.stepKey,
        stepKind: 'text',
        text: '',
        state: 'DONE',
        usage: s.usage,
        raw: { source: 'acp-transcript' },
      })
    }
    if (samples.length > 0) flushedAfterContent = true
    return samples.length
  }

  try {
    subTracker?.start()
    // Align ACP's generation idle floor with the CLI watchdog (15m minimum when
    // configured timeout >= 60s) so large tool-argument generation never trips a
    // premature 600s idle timeout (#183).
    const idleMs = !input.isAux && cfg.timeoutMs >= 60_000 ? Math.max(cfg.timeoutMs, 15 * 60_000) : cfg.timeoutMs
    const longToolIdleMs = cfg.longToolIdleMinutes > 0 ? cfg.longToolIdleMinutes * 60_000 : 0
    const maxTurnMs = cfg.maxTurnMinutes > 0 ? cfg.maxTurnMinutes * 60_000 : 0
    const inlineImages: Array<{ data: string; mimeType: string }> = []
    if (proc.supportsImageBlocks && input.stagedImages && input.stagedImages.length > 0) {
      for (const img of input.stagedImages) {
        try {
          const buf = await readFile(img.path)
          if (buf.length > 0 && buf.length <= cfg.mediaMaxBytes) {
            inlineImages.push({ data: buf.toString('base64'), mimeType: img.mediaType })
          }
        } catch {
          // keep path-based fallback already in prompt
        }
      }
    }
    const runOnePrompt = (promptText: string, includeImages: boolean) =>
      proc.prompt({
        sessionId: sid,
        text: promptText,
        ...(includeImages && inlineImages.length > 0 ? { images: inlineImages } : {}),
        timeoutMs: idleMs,
        idleTimeoutMs: idleMs,
        longToolIdleMs,
        maxTurnMs,
        ...(input.signal ? { signal: input.signal } : {}),
        onUpdate: (update) => {
          const updateKind = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : ''
          if (updateKind === 'tool_call' || updateKind === 'tool_call_update' || updateKind === 'usage_update') {
            flushTranscriptUsage()
          }
          if (
            updateKind === 'agent_message_chunk' ||
            updateKind === 'agent_thought_chunk' ||
            updateKind === 'tool_call' ||
            updateKind === 'tool_call_update'
          ) {
            flushedAfterContent = false
          }
          for (const ev of acpUpdateToAgyEvents(sid, update, streamState)) {
            const isWsOnlyText = ev.kind === 'step' && ev.stepKind === 'text' && streamState.accumulatedText.trim() === ''
            if (
              !sawRealOutput &&
              ev.kind !== 'init' &&
              !isWsOnlyText &&
              !isAgyFailureBanner(streamState.accumulatedText) &&
              extractAgyQuotaBanner(streamState.accumulatedText) === undefined
            ) {
              sawRealOutput = true
              onFirstOutput?.()
            }
            emittedAny = true
            if (ev.kind === 'step') {
              if (ev.stepKind === 'text' && ev.text.trim() !== '') {
                sawText = true
                trailingSawText = true
              } else if (ev.stepKind === 'thinking' && ev.text.trim() !== '') {
                sawThinking = true
                trailingSawThinking = true
              } else if (ev.stepKind === 'tool') {
                sawTools = true
                trailingSawText = false
                trailingSawThinking = false
              }
            }
            banners.noteEvent(ev)
            recorder.rec.append(ev)
            input.agyOnEvent?.(ev)
            reportDirectToolQuota(quotaCtrl, ev)
          }
        },
      })
    let result = await runOnePrompt(prompt, true)
    subTracker?.flush()
    const isCancelled = () => recorder.rec.isAbortRequested || result.stopReason === 'cancelled' || result.stopReason === 'canceled'
    const drainTranscriptUsage = async () => {
      if (!usageTailer || input.signal?.aborted || isCancelled()) return
      flushTranscriptUsage()
      for (let attempt = 0; !flushedAfterContent && attempt < (usageTailer.hasFile() ? 10 : 3); attempt++) {
        await delay(50)
        flushTranscriptUsage()
      }
    }
    await drainTranscriptUsage()
    let liveQf = quotaCtrl.failoverState()
    if (liveQf !== null) {
      throw new Error(liveQf.rawErrorText)
    }
    const canRetryTurn = () => !input.isAux && !input.signal?.aborted && !quotaCancelled && !isCancelled()
    const readFlags = (): AcpPromptFlags => ({ sawText, sawThinking, sawTools, sawRealOutput, trailingSawText, trailingSawThinking })
    const { resEv, selfHealed, danglingBanner } = await recoverAcpPromptResult({
      deps,
      input,
      sid,
      initialResEv: acpPromptResultToAgyEvent(sid, result, streamState.accumulatedText, streamState.lastContextUsed),
      banners,
      flags: readFlags,
      canRetryTurn,
      nudgeAndRefresh: async () => {
        streamState.accumulatedText = ''
        trailingSawText = false
        trailingSawThinking = false
        banners.reset()
        result = await runOnePrompt('Continue and provide your response.', false)
        subTracker?.flush()
        await drainTranscriptUsage()
        liveQf = quotaCtrl.failoverState()
        if (liveQf !== null) {
          throw new Error(liveQf.rawErrorText)
        }
        return acpPromptResultToAgyEvent(sid, result, streamState.accumulatedText, streamState.lastContextUsed)
      },
    })
    if (!input.isAux) {
      reportAcpCacheTurn({
        deps,
        input,
        sessionStatus,
        lastUsage: recorder.rec.lastUsage,
        envelopeUsage: resEv.kind === 'result' ? resEv.usage : undefined,
        selfHealed,
        ...(lastSampleModel ? { observedModel: lastSampleModel } : {}),
      })
    }
    const quotaBanner = resEv.kind === 'result'
      ? (extractAgyQuotaBanner(resEv.response) ?? extractAgyQuotaBanner(resEv.error))
      : undefined
    if (quotaBanner !== undefined) {
      throw new Error(quotaBanner)
    }
    if (!quotaCancelled && isCancelled()) {
      return buildAcpPromptOutcome({ kind: 'aborted', code: Err.AGY_ERROR, message: 'ACP prompt cancelled' }, startedAt, roundStderr(), quotaCtrl.cooledFamilies())
    }
    if (danglingBanner !== null) {
      failedBanner = danglingBanner
      throw new Error(`ACP prompt ended with upstream error banner: ${firstLine(danglingBanner)}`)
    }
    if (resEv.kind === 'result' && !resEv.ok && (resEv.response === '' || isNonConsumableResultError(resEv.ok, resEv.error, resEv.response))) {
      throw new Error(resEv.error ?? 'ACP prompt returned error without response')
    }
    const finalResEv = applyThinkingOnlyNoReplyFallback(recorder.rec, resEv, {
      sid,
      isAux: input.isAux,
      cancelled: isCancelled(),
      quotaCancelled,
      flags: readFlags(),
      ...(input.agyOnEvent ? { onEvent: input.agyOnEvent } : {}),
    })
    recorder.rec.append(finalResEv)
    input.agyOnEvent?.(finalResEv)
    const textOnly = streamState.accumulatedText.trim()
    if (!sawRealOutput) {
      throw new Error(buildEmptyAcpTurnMessage(roundStderr(), roundLog(), textOnly))
    }
    return buildAcpPromptOutcome(null, startedAt, roundStderr(), quotaCtrl.cooledFamilies())
  } catch (err) {
    subTracker?.flush()
    return buildPromptFailure({
      cfg,
      deps,
      input,
      rec: recorder.rec,
      err,
      ...(failedBanner === undefined ? {} : { failureBanner: failedBanner }),
      startedAt,
      errText: roundStderr(),
      logText: roundLog(),
      quotaCancelled,
      emittedAny,
      sawRealOutput,
      liveQf: quotaCtrl.failoverState(),
      cooledInLiveFamilies: quotaCtrl.cooledFamilies(),
    })
  } finally {
    // Subagents belong to this round: stopping detaches the tracker from the
    // live registry so the header stops reporting them the moment the turn ends.
    subTracker?.stop()
    // The streak is counted where the failure is classified (above), so this
    // only has to clear it on a turn that actually produced model output.
    if (sawRealOutput) deps.clearNetworkStreak(input.sessionKey)
  }
}

/**
 * Open or resume an ACP session and fall back cleanly (`null`, keeping `slot`
 * held) on pre-stream failures. Once the session is ready, stream the prompt in
 * the background and return the live `RunRecording`.
 */
export async function runAcpAttempt(
  pool: AcpSessionPool,
  deps: AttemptDeps,
  input: AttemptInput,
  slot: AttemptSlot,
): Promise<RunRecording | null> {
  const { cfg, account, sessionKey, workspaceRoot } = input
  if (input.signal?.aborted) {
    return settleEarlyAbort(deps, input, slot, input.binding?.conversationId ?? null, 'request aborted before ACP session opened')
  }

  if (account && account.dir) ensureIsolatedKeychain(account.dir)
  const env = buildAgyEnv({
    ...(account === undefined ? {} : { account }),
    cfg,
    ...(sessionKey === '' ? {} : { sessionId: sessionKey }),
    telemetryFlags: cfg.disableTelemetry,
  })
  if (input.bridgeRoute) env.DSH_MCP_ROUTE = input.bridgeRoute
  else delete env.DSH_MCP_ROUTE

  // ACP has no per-invocation `--settings`: the resident server reads
  // `<home>/.gemini/antigravity-cli/settings.json` at STARTUP. Persist the
  // Orchestrator seats; the returned tag joins the process key so a process
  // spawned under other seats is never reused. If the file cannot be merged
  // safely, fall back to the CLI path below so `--settings` still applies (#204).
  let settingsTag: string | undefined
  if (!input.isAux) {
    const prep = prepareOrchestratorSettingsForAcp({
      cfg,
      activeModel: input.activeModel,
      account,
      ...(deps.log === undefined ? {} : { log: deps.log }),
    })
    if (!prep.ok) return null
    settingsTag = prep.settingsTag
  }

  // Isolated accounts must authenticate from their OWN token file. If that
  // token is stale agy may fall back to the machine-wide keyring and silently
  // run as another account (observed 2026-11-23: "authenticated via keyring",
  // empty email, then an empty turn). Refresh it first.
  if (account && account.dir && !account.systemHome && deps.ensureFreshToken) {
    const fresh = await deps.ensureFreshToken(account).catch(() => false)
    if (!fresh) deps.log?.('acp: isolated token for ' + account.id + ' could not be refreshed — agy may fall back to the system keyring')
  }
  let proc!: AcpProcess
  let sid = ''
  let prompt = input.prompt
  let openedStatus: 'created' | 'resumed' | 'loaded' | 'cached' | 'rebuilt' = 'created'
  const usesSharedSlot =
    process.platform === 'win32'
    && !(account?.dir && !account.systemHome && supportsSshIsolation(deps.agyVersion?.() ?? null))
  // Gate 2 allows exactly ONE self-heal: a second mismatch means the slot keeps
  // being stolen (another agy refreshing it hourly), and retrying forever would
  // just burn the wrong account's quota.
  let identityRetried = false
  for (;;) {
    try {
      proc = pool.acquireProcess({
        bin: input.bin,
        cwd: workspaceRoot,
        env,
        ...(account ? { accountId: account.id } : {}),
        mode: input.permissionMode,
        sandbox: input.sandbox ?? cfg.sandbox,
        agent: (input.agent ?? cfg.agent).trim(),
        ...(cfg.mediaDir !== '' ? { addDirs: [cfg.mediaDir] } : {}),
        preemptAutoUpdate: cfg.suppressAgyAutoUpdate,
        ...(account?.email ? { expectedEmail: account.email } : {}),
        ...(account?.dir && !account.systemHome ? { expectedIsolated: true } : {}),
        ...(settingsTag === undefined ? {} : { settingsTag }),
        usesSharedSlot,
      })
      const resumeId = input.persistBinding ? input.binding?.conversationId : undefined
      // Returning to the original cwd preserves agy's system-prompt prefix and
      // keeps Google prompt cache hit rate high across turns.
      const sessionCwd = resumeId && input.binding?.cwd ? input.binding.cwd : workspaceRoot
      const openOwned = async () => {
        if (resumeId && typeof pool.releaseSessionOwnership === 'function') {
          await pool.releaseSessionOwnership(resumeId, proc, input.signal)
        }
        return proc.openSession({
          cwd: sessionCwd,
          ...(resumeId ? { resumeId } : {}),
          addDirs: input.addDirs,
          model: resolveModelSlug(input.activeModel || cfg.defaultModel),
          ...(input.effort ? { effort: input.effort } : {}),
          mode: input.permissionMode,
          ...(input.signal ? { signal: input.signal } : {}),
        })
      }
      const opened = resumeId && typeof pool.withSessionClaim === 'function'
        ? await pool.withSessionClaim(resumeId, input.signal, openOwned)
        : await openOwned()
      sid = opened.sessionId
      openedStatus = opened.resumeFailed ? 'rebuilt' : opened.status
      if (opened.resumeFailed) {
        const rebuilt = await rebuildAcpSession({ deps, input, proc, previousSid: sid, workspaceRoot })
        sid = rebuilt.sid
        prompt = rebuilt.prompt
      }
      break
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (input.signal?.aborted) {
        return settleEarlyAbort(deps, input, slot, input.binding?.conversationId ?? null, msg)
      }
      if (err instanceof AcpSessionHandoffError) {
        deps.log?.(`${msg} — refusing concurrent resume and CLI fallback`)
        return await settleEarlyFailure(deps, input, slot, input.binding?.conversationId ?? null, {
          kind: 'error',
          code: Err.BUSY,
          message: msg,
        })
      }
      const identityFailure = identityFailureKind(msg)
      // mismatch = another account in the log (AUTH); unproven = userinfo died on the network (NETWORK).
      if (identityFailure !== null && !identityRetried && account && deps.reinstallCredentialSlot) {
        identityRetried = true
        deps.log?.(`${msg} — reinstalling the credential slot and retrying the ACP process once`)
        pool.discardProcess(proc)
        if (deps.reinstallCredentialSlot(account)) continue
        return await settleIdentityFailure(deps, input, slot, sid || null, msg, identityFailure)
      }
      if (identityFailure !== null) {
        deps.log?.(`${msg} — ${identityFailure === 'mismatch' ? 'refusing to run on the wrong account' : 'retrying without quarantining the account'}`)
        pool.discardProcess(proc)
        return await settleIdentityFailure(deps, input, slot, sid || null, msg, identityFailure)
      }
      deps.log?.(`acp pre-stream failure (${msg}) — falling back to CLI -p transport`)
      return null
    }
  }

  if (input.signal?.aborted) {
    proc.cancelSession(sid)
    return settleEarlyAbort(deps, input, slot, sid, 'request aborted after ACP session opened')
  }

  const recorder = createAttemptRecorder(deps, cfg, account, sid, !input.isAux)
  recorder.setTrackerSession?.(input.sessionKey)
  recorder.streamCid = sid
  recorder.startTracker?.()
  recorder.rec.requestAbort = () => {
    recorder.rec.markAbortRequested()
    proc.cancelSession(sid)
  }
  if (!input.isAux && sessionKey !== '') {
    deps.registerActiveRun(sessionKey, recorder.rec)
  }
  // Arm the narrow hand-off now, but do NOT fire onFirstEvent yet. ACP reads the
  // credential when the child starts, however this turn can still be abandoned
  // below and re-run over the CLI — and the CLI path spawns a NEW agy that must
  // read the slot again. Releasing the lease here would let the slot be
  // rewritten (typically back to the primary) before that second spawn, so the
  // fallback would silently run as a different account.
  const handoff = slot.armHandoff()

  const initEv = { kind: 'init' as const, conversationId: sid, raw: { transport: 'acp' } }
  recorder.rec.append(initEv)
  input.agyOnEvent?.(initEv)

  // Watch only until the first sign of life: after that the turn is genuinely
  // streaming and must be handed back immediately.
  let gateSettled = false
  let releaseGate: (value: 'stream' | 'done' | 'timeout') => void = () => {}
  const gate = new Promise<'stream' | 'done' | 'timeout'>((resolve) => {
    releaseGate = resolve
  })
  const settleGate = (value: 'stream' | 'done' | 'timeout'): void => {
    if (gateSettled) return
    gateSettled = true
    releaseGate(value)
  }
  const gateTimer = setTimeout(() => settleGate('timeout'), FIRST_OUTPUT_GATE_MS)
  gateTimer.unref?.()

  const promptPromise = runAcpPrompt({
    deps,
    input,
    recorder,
    proc,
    sid,
    prompt,
    sessionStatus: openedStatus,
    onFirstOutput: () => settleGate('stream'),
  }).finally(() => {
  })
  promptPromise.then(
    () => {
      clearTimeout(gateTimer)
      settleGate('done')
    },
    () => {
      clearTimeout(gateTimer)
      settleGate('done')
    },
  )

  const started = await gate
  if (started === 'done') {
    const result = await promptPromise
    // A turn that never emitted anything and then failed is a dead transport,
    // not a model answer. Drop the bad process and let the caller re-run the
    // same prompt over the CLI instead of surfacing a fake empty reply.
    const failure = result.failure
    if (failure !== null && shouldRetryAcpOnCli(result, input.signal?.aborted)) {
      deps.log?.(`acp turn produced no output (${failure.code}) — discarding the process and retrying over CLI -p`)
      recorder.stop()
      deps.unregisterActiveRun(sessionKey, recorder.rec)
      recorder.rec.settle(failure)
      pool.discardProcess(proc)
      // Keep the slot held: the CLI re-run is the same turn and must read the
      // same account. releaseOnce() below is the single release point.
      return null
    }
    handoff?.onFirstEvent()
    await finishAcpAttempt({ deps, input, recorder, slot, proc, sid, result })
    return recorder.rec
  }

  handoff?.onFirstEvent()
  void promptPromise
    .then((result) => finishAcpAttempt({ deps, input, recorder, slot, proc, sid, result }))
    .catch((e: unknown) => {
      recorder.stop()
      deps.unregisterActiveRun(sessionKey, recorder.rec)
      slot.releaseOnce()
      deps.clearInFlightPrompt(sessionKey, input.prompt)
      recorder.rec.settle({ kind: 'error', code: Err.AGY_ERROR, message: String(e) })
    })
  return recorder.rec
}
