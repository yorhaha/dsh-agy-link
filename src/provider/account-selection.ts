// Session account selection: the single primary account, a cross-family model
// fallback, and the "why is nothing available" diagnostic.
import { LlmError } from '@deepseek-ai/dsh-llm'
import { Err, type PluginConfig } from '../common/types.ts'
import { modelFamilyOf, type ManagedAccount, type ModelFamily } from '../common/pool-types.ts'
import { resolveModelSlug } from '../domain/models/parse.ts'
import { isModelQuotaClear } from '../domain/accounts/selection.ts'
import type { AccountPoolManager } from '../host/pool.ts'
import type { SessionStore } from '../host/sessions.ts'
import {
  PREFERRED_CLAUDE,
  PREFERRED_GEMINI_ARGON,
  PREFERRED_GEMINI_HYDROGEN,
  PREFERRED_OPENAI,
} from '../common/model-lineup.ts'

export interface AccountSelectionDeps {
  pool?: AccountPoolManager
  store: SessionStore
  syncSessionModel?: (sessionId: string, model: string, effort?: string) => void
  /**
   * Re-poll quotas (and the model catalog) for the whole pool. Used only as a
   * self-heal: when EVERY enabled account is denied purely because the model is
   * missing from its snapshot, that snapshot is far more likely truncated than
   * the pool is genuinely incapable (issue #125).
   */
  refreshQuota?: () => Promise<void>
  /**
   * Called once per wait step with the countdown being waited out and the cap it
   * stays under, so the caller can log and stream a progress notice.
   */
  poolWaitNotice?: (countdownMs: number, capMs: number) => void
}

/** Upper bound on the self-heal refresh so a slow network cannot stall a turn. */
const MODEL_HEAL_TIMEOUT_MS = 20_000

export interface AccountSelectionInput {
  deps: AccountSelectionDeps
  cfg: PluginConfig
  model: string
  isAux: boolean
  sessionKey: string
  reasoningEffort?: string
  /**
   * A SECOND model whose own quota bucket must also be clear for this call
   * (image generation: driver model + image model share the family pool but not
   * the same bucket). Empty/undefined keeps the historical behaviour.
   */
  quotaModel?: string
  /** Accounts that just failed THIS request's quota bucket; never pick them again. */
  avoidAccountIds?: readonly string[]
  /** Allow switching to a widely-supported model when zero accounts can serve a scarce model (compaction / session-title). */
  allowAuxModelFallback?: boolean
  /** Caller's abort signal; a reset wait must give up immediately when it fires. */
  signal?: AbortSignal
}

export interface AccountSelectionResult {
  account: ManagedAccount | undefined
  family: ModelFamily
  activeModel: string
}

/**
 * The account serving a session for THIS family. With a single primary account
 * there is no affinity to arbitrate: the answer is that account whenever it is
 * eligible, and undefined otherwise.
 *
 * Exported because the session-view readout must describe the same account
 * the selection path would use.
 */
export function stickyAccount(
  deps: AccountSelectionDeps,
  family: ModelFamily,
  _sessionKey: string,
  model?: string,
): ManagedAccount | undefined {
  const pool = deps.pool
  if (pool === undefined) return undefined
  const primary = pool.getPrimaryAccount()
  if (primary === undefined || primary.enabled !== true) return undefined
  return (
    typeof pool.isAccountEligibleForModel === 'function'
      ? pool.isAccountEligibleForModel(primary, family, model)
      : pool.isAccountEligible(primary, family)
  )
    ? primary
    : undefined
}

/**
 * Pick a widely-available model + eligible account when zero accounts can serve
 * a scarce model for background auxiliary work (compaction / session-title).
 */
export function pickAuxFallbackCandidate(
  pool: AccountPoolManager,
  preferredFamily: ModelFamily,
  requestedModel: string,
): { account: ManagedAccount; family: ModelFamily; activeModel: string } | null {
  const reqSlug = resolveModelSlug(requestedModel)
  const seen = new Set<string>(reqSlug ? [reqSlug] : [])
  const sameFamilyMap: Partial<Record<ModelFamily, readonly string[]>> = {
    google: [PREFERRED_GEMINI_HYDROGEN, PREFERRED_GEMINI_ARGON],
    argon: [PREFERRED_GEMINI_HYDROGEN, PREFERRED_GEMINI_ARGON],
    anthropic: [PREFERRED_CLAUDE],
    openai: [PREFERRED_OPENAI],
  }
  const ordered = [
    ...(sameFamilyMap[preferredFamily] ?? []),
    PREFERRED_GEMINI_HYDROGEN,
    PREFERRED_CLAUDE,
    PREFERRED_OPENAI,
  ]
  for (const cand of ordered) {
    const slug = resolveModelSlug(cand)
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    const fam = modelFamilyOf(slug)
    const acc = pool.selectAccount(fam, slug)
    if (acc !== null && acc !== undefined) {
      return { account: acc, family: fam, activeModel: slug }
    }
  }
  return null
}

/** Cross-family failover when the requested family has no account left. */
function crossFamilyFallback(
  deps: AccountSelectionDeps,
  family: ModelFamily,
): { account: ManagedAccount; family: ModelFamily; activeModel: string } | null {
  const pool = deps.pool
  if (pool === undefined) return null
  // Quota pools are per FAMILY; downgrading within one shares the exhausted
  // pool, so fail over across families and pin a model of the picked family.
  const familyModel: Partial<Record<ModelFamily, string>> = {
    google: PREFERRED_GEMINI_HYDROGEN,
    anthropic: PREFERRED_CLAUDE,
    openai: PREFERRED_OPENAI,
  }
  for (const fbFam of ['google', 'anthropic', 'openai'] as ModelFamily[]) {
    if (fbFam === family) continue
    const fbAcc = pool.selectAccount(fbFam)
    if (fbAcc !== null && fbAcc !== undefined) {
      return { account: fbAcc, family: fbFam, activeModel: familyModel[fbFam] ?? '' }
    }
  }
  return null
}

/** Abort-aware sleep for {@link waitForPoolReset}. */
function resetDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) {
    return Promise.reject(new LlmError('aborted while waiting for the Antigravity quota reset', Err.AGY_ERROR))
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new LlmError('aborted while waiting for the Antigravity quota reset', Err.AGY_ERROR))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * True when a reset is what the account is actually waiting for.
 *
 * The account must be held back by quota or a 429 cooldown — the two states the
 * next reset repairs. A missing plan, a model absent from the catalog, or a
 * signed-out account is still true after the reset, so parking the call on one
 * would just delay the real error (a turn asking for a model that is merely
 * cooling must fail now, not in 15 minutes). A pool without
 * `explainIneligibility` cannot be judged and keeps the wait.
 */
function resetCanUnblockPool(pool: AccountPoolManager, family: ModelFamily, model: string): boolean {
  if (typeof pool.explainIneligibility !== 'function') return true
  const accounts = pool.getAccounts().filter((a) => a.enabled)
  if (accounts.length === 0) return false
  const now = Date.now()
  return accounts.every((a) => {
    const reason = pool.explainIneligibility?.(a, family, now, model) ?? null
    // `null` means the pool reports the account as eligible even though it handed
    // us nothing; that is not provably a non-reset blocker, and the bounded wait
    // is cheap, so it keeps the wait.
    return reason === 'cooldown' || reason === 'quota' || reason === null
  })
}

/**
 * Wait out a finite reset (quota window or cooldown) before giving up.
 *
 * A near-drained 5h window is benched by the low-quota guard (LOW_QUOTA_5H) well
 * before it resets, and the former 20s cap failed the whole turn while the reset
 * was still minutes away (upstream 2026-11-27: 4% left, 665s to reset, the turn
 * died with AGY_ERROR and no assistant output). Waiting is the whole point of a
 * single account: there is no failover to rotate to. The wait follows
 * `poolResetWaitMs`, stays abort-aware, and re-runs the caller's gated `pick`
 * once the reset lands, so a cooled or quota-model-blocked candidate is never
 * resurrected just because time passed. A deadline further away than the cap
 * still fails fast with the real state and the earliest-reset time.
 */
async function waitForPoolReset(
  deps: AccountSelectionDeps,
  pool: AccountPoolManager,
  family: ModelFamily,
  model: string,
  pick: () => ManagedAccount | undefined,
  capMs: number,
  signal?: AbortSignal,
): Promise<ManagedAccount | undefined> {
  if (!(capMs > 0)) return undefined
  if (!resetCanUnblockPool(pool, family, model)) return undefined
  const deadline = Date.now() + capMs
  const countdownNow = (): number | null =>
    pool.getEarliestAvailableCountdown?.(family) ?? pool.getEarliestResetCountdown(family)
  for (;;) {
    const countdown = countdownNow()
    if (countdown === null || countdown <= 0) return pick()
    if (countdown > deadline - Date.now()) return undefined
    deps.poolWaitNotice?.(countdown, capMs)
    await resetDelay(countdown + 250, signal)
    const account = pick()
    if (account !== undefined) return account
    // The reset we just waited for is behind us and the pool still offers
    // nothing. A snapshot that did NOT advance across the wait is stale (or the
    // pool has no usable account): re-arming the same countdown would replay it
    // until the cap and park the call for the whole cap. A fresh snapshot always
    // reports less than the countdown we slept on, and then the loop is waiting
    // for a genuinely later reset.
    const after = countdownNow()
    if (after !== null && after >= countdown) return undefined
  }
}

/**
 * One self-heal attempt for issue #125: if EVERY enabled account was denied
 * solely because the requested model is absent from its per-model snapshot,
 * refresh quotas and retry selection once. A truncated snapshot is the common
 * cause (the pool demonstrably served the model minutes earlier); a genuinely
 * unsupported model simply fails the retry and reports as before.
 */
async function healStaleModelSnapshot(
  deps: AccountSelectionDeps,
  pool: AccountPoolManager,
  family: ModelFamily,
  model: string,
): Promise<ManagedAccount | undefined> {
  const refresh = deps.refreshQuota
  if (refresh === undefined || model === '') return undefined
  const enabled = pool.getAccounts().filter((a) => a.enabled)
  if (enabled.length === 0) return undefined
  const reasons = enabled.map((a) => pool.explainIneligibility?.(a, family, Date.now(), model) ?? null)
  // Only the model-mismatch reason qualifies: quota/auth/cooldown have their own
  // remedies and must not trigger a network round-trip here.
  if (!reasons.every((r) => r === 'model-unsupported')) return undefined
  try {
    await Promise.race([
      refresh(),
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, MODEL_HEAL_TIMEOUT_MS)
        t.unref?.()
      }),
    ])
  } catch {
    return undefined
  }
  return pool.selectAccount(family, model) ?? undefined
}

/** Build the "account unavailable" error with the real reason. */
function unavailableError(pool: AccountPoolManager, family: ModelFamily, model?: string, waitCapMs?: number): LlmError {
  const allAccounts = pool.getAccounts()
  const accounts = allAccounts.filter((a) => a.enabled)
  const disabled = allAccounts.length - accounts.length
  const reasons = accounts.map((a) =>
    typeof pool.explainIneligibility === 'function'
      ? pool.explainIneligibility(a, family, Date.now(), model)
      : (pool.isAccountEligible(a, family) ? null : 'cooldown'),
  )
  const cooling = reasons.filter((r) => r === 'cooldown').length
  const quotaBlocked = reasons.filter((r) => r === 'quota').length
  const unsupported = reasons.filter((r) => r === 'unsupported').length
  const modelUnsupported = reasons.filter((r) => r === 'model-unsupported').length
  const signedOut = accounts.filter((a) => a.authRequired === true).length
  const countdown = pool.getEarliestAvailableCountdown?.(family) ?? pool.getEarliestResetCountdown(family)
  let why: string
  if (accounts.length === 0 && allAccounts.length > 0) {
    why = 'the Antigravity account is disabled'
  } else if (signedOut > 0 && signedOut === accounts.length) {
    why = 'the Antigravity account needs a re-login (run /agy auth)'
  } else {
    const details: string[] = []
    if (cooling > 0) details.push('in cooldown')
    if (quotaBlocked > 0) details.push('quota-exhausted')
    if (unsupported > 0) details.push(`no ${family} access`)
    if (modelUnsupported > 0) details.push(`model "${model ?? ''}" missing from the catalog`)
    if (signedOut > 0) details.push('signed out')
    if (disabled > 0) details.push('disabled')
    why = `the Antigravity account cannot serve ${family} right now${details.length > 0 ? ` (${details.join(', ')})` : ''}`
  }
  const waitStr = countdown !== null && countdown > 0 ? ` (earliest reset in ${Math.ceil(countdown / 1000)}s)` : ''
  // The reset was further away than the cap: say so, otherwise the message looks
  // identical to the cap=0 / no-wait case and the remedy is not discoverable.
  const capHint = waitCapMs !== undefined && waitCapMs > 0 && countdown !== null && countdown > waitCapMs
    ? ` The reset is beyond the ${Math.ceil(waitCapMs / 1000)}s wait cap (poolResetWaitMs); raise the cap to outlast it.`
    : ''
  const hint = modelUnsupported > 0 && unsupported === 0 && quotaBlocked === 0 && cooling === 0
    ? `Requested model "${model ?? ''}" is not in the account's catalog — refresh the model list (POST /plugins/agy-link/account/refresh-quota) or pick a listed model. It is NOT a missing ${family} plan.`
    : unsupported > 0 && quotaBlocked === 0 && cooling === 0
      ? `This account's plan has no ${family} access enabled.`
    : quotaBlocked > 0 && cooling === 0
      ? 'Wait for the quota reset, or run /agy clear-cooldown to override the current quota snapshot.'
      : 'Wait for the reset, or run /agy clear-cooldown.'
  return new LlmError(`Antigravity is unavailable: ${why}${waitStr}. ${hint}${capHint}`, Err.AGY_ERROR)
}

export async function selectSessionAccount(input: AccountSelectionInput): Promise<AccountSelectionResult> {
  const { deps, cfg, model, isAux, sessionKey, reasoningEffort, signal } = input
  let activeModel = model === '' ? cfg.defaultModel : model
  let family = modelFamilyOf(activeModel)
  if (model === '' && activeModel !== '' && !isAux && sessionKey !== '') {
    deps.syncSessionModel?.(sessionKey, activeModel, reasoningEffort)
  }

  const pool = deps.pool
  let account: ManagedAccount | undefined
  const avoid = new Set(input.avoidAccountIds ?? [])
  const quotaModel = (input.quotaModel ?? '').trim()
  const quotaClear = (acc: ManagedAccount | undefined): acc is ManagedAccount =>
    acc !== undefined &&
    !avoid.has(acc.id) &&
    (quotaModel === '' || isModelQuotaClear(acc, family, quotaModel, Date.now()))
  // There is exactly one account, so session affinity, the Windows pack-share
  // rule and per-family pinning all collapse into a single eligibility check.
  // Nothing is stamped back onto the pool: there is no active-account pointer
  // to move any more.
  // The same gated pick the reset wait re-runs: a candidate that is cooled or
  // quota-model-blocked must never be resurrected just because time passed.
  const pick = (): ManagedAccount | undefined => {
    if (pool === undefined) return undefined
    const picked =
      quotaModel !== ''
        ? pool.findAccount(family, activeModel, quotaModel, input.avoidAccountIds) ?? undefined
        : pool.selectAccount(family, activeModel, undefined, input.avoidAccountIds) ?? undefined
    return quotaClear(picked) ? picked : undefined
  }

  if (pool !== undefined) account = pick()

  if (account === undefined && pool !== undefined && pool.getAccounts().length > 0) {
    if (input.allowAuxModelFallback) {
      const auxFb = pickAuxFallbackCandidate(pool, family, activeModel)
      if (auxFb !== null) {
        account = auxFb.account
        family = auxFb.family
        activeModel = auxFb.activeModel
      }
    }
    if (account === undefined && cfg.autoFallbackModel) {
      const fb = crossFamilyFallback(deps, family)
      if (fb !== null) {
        account = fb.account
        family = fb.family
        if (fb.activeModel !== '') activeModel = fb.activeModel
        if (!isAux && sessionKey !== '') deps.syncSessionModel?.(sessionKey, activeModel)
      }
    }
    // Auxiliary calls (title / compaction / review) never park on a reset: their
    // latency budget belongs to the failed turn, not to them.
    if (account === undefined && !isAux) {
      account = await waitForPoolReset(deps, pool, family, activeModel, pick, cfg.poolResetWaitMs, signal)
    }
    if (account === undefined) account = await healStaleModelSnapshot(deps, pool, family, activeModel)
    if (account === undefined) throw unavailableError(pool, family, activeModel, cfg.poolResetWaitMs)
  }

  return { account, family, activeModel }
}
