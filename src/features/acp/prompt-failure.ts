// Build failure outcomes for aborted, empty, timed-out, or banner-failed ACP turns.
import type { ModelFamily } from '../../common/pool-types.ts'
import {
  Err,
  isTransportFailure,
  looksLikeAuthFailure,
  looksLikeAuthVerificationJitter,
  looksLikeRateLimit,
  networkRetryDelayMs,
  type PluginConfig,
} from '../../common/types.ts'
import { StreamJsonParser } from '../../host/parser.ts'
import type { RunRecording } from '../../host/recording.ts'
import type { RunOutcome } from '../../host/runner.ts'
import type { AttemptDeps, AttemptInput } from '../../provider/attempt.ts'
import { classifyFailure } from '../../provider/failure.ts'
import type { LiveQuotaFailoverState } from '../../provider/quota-failover.ts'
import type { AcpPromptOutcome } from './settle.ts'
import { firstLine } from './turn-format.ts'

/** Diagnostic message when an ACP turn ended without producing consumable model output. */
export function buildEmptyAcpTurnMessage(errText: string, logText: string, textOnly: string): string {
  const combined = `${errText} ${logText}`
  const transport = isTransportFailure({
    rawErrText: errText,
    authFailureText: '',
    stderrTail: errText,
    stdoutHead: '',
    runLogText: logText,
  })
  if (transport) return `ACP prompt returned an empty turn: ${firstLine(combined) || 'transport failure'}`
  if (looksLikeAuthFailure(combined)) {
    return `ACP prompt returned an empty turn (authentication): ${firstLine(combined)}`
  }
  return `ACP prompt returned an empty turn: ${firstLine(textOnly) || 'agy produced no output for this request'}`
}

export interface PromptFailureInput {
  cfg: PluginConfig
  deps: AttemptDeps
  input: AttemptInput
  rec: RunRecording
  err: unknown
  failureBanner?: string
  startedAt: number
  errText: string
  logText: string
  quotaCancelled: boolean
  emittedAny: boolean
  sawRealOutput: boolean
  liveQf: LiveQuotaFailoverState | null
  cooledInLiveFamilies: ReadonlySet<ModelFamily>
}

/** Classify a thrown ACP prompt failure into an `AcpPromptOutcome` with network backoff. */
export function buildPromptFailure(opts: PromptFailureInput): AcpPromptOutcome {
  const {
    cfg,
    deps,
    input,
    rec,
    err,
    failureBanner,
    startedAt,
    errText,
    logText,
    quotaCancelled,
    emittedAny,
    sawRealOutput,
    liveQf,
    cooledInLiveFamilies,
  } = opts
  const msg = err instanceof Error ? err.message : String(err)
  const rawErrText = [msg, errText, liveQf?.rawErrorText, failureBanner].filter(Boolean).join(' ').trim()
  // A quota-triggered kill or upstream banner failure is not user cancellation.
  const timedOut = liveQf === null && /timed out/i.test(msg)
  const aborted =
    !quotaCancelled &&
    liveQf === null &&
    (Boolean(input.signal?.aborted) ||
      rec.isAbortRequested ||
      (failureBanner === undefined && /aborted|cancelled|canceled/i.test(msg)))
  const outcome: RunOutcome = {
    code: 1,
    signal: null,
    timedOut,
    aborted,
    capped: false,
    stdout: '',
    stderrTail: errText,
    durationMs: Date.now() - startedAt,
  }
  const transportEvidence = isTransportFailure({
    rawErrText,
    authFailureText: '',
    stderrTail: errText,
    stdoutHead: '',
    runLogText: logText,
  })
  const networkStreak = transportEvidence ? deps.noteNetworkFailure(input.sessionKey) : 0
  const keyringJitter = looksLikeAuthVerificationJitter(`${errText} ${logText}`)
  const failure =
    classifyFailure({
      cfg,
      outcome,
      parser: new StreamJsonParser(),
      sawAuthFailure: looksLikeAuthFailure(rawErrText),
      consumable: false,
      transportFailure: transportEvidence,
      keyringJitter,
      rawErrText,
      isRateLimit: looksLikeRateLimit(rawErrText),
      silentTimeout: timedOut && !emittedAny,
    }) ?? { kind: aborted ? 'aborted' : 'error', code: Err.AGY_ERROR, message: msg }
  if (networkStreak > 0 && failure.retryAfterMs === undefined) {
    failure.retryAfterMs = networkRetryDelayMs(networkStreak)
  }
  return {
    failure,
    durationMs: outcome.durationMs,
    stderr: errText,
    rawErrText,
    runLogText: logText,
    silentTimeout: timedOut && !emittedAny,
    outcomeOverride: outcome,
    quotaFailover: liveQf,
    cooledInLiveFamilies,
    empty: !sawRealOutput,
    keyringJitter,
  }
}
