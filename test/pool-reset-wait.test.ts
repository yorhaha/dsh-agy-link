import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { defaultConfig } from '../src/common/types.ts'
import { resolveConfig } from '../src/common/config.ts'
import { selectSessionAccount } from '../src/provider/account-selection.ts'
import { awaitWithNotices, describePoolResetWait } from '../src/provider/notices.ts'
import type { AccountPoolManager } from '../src/host/pool.ts'
import type { SessionStore } from '../src/host/sessions.ts'
import type { ManagedAccount } from '../src/common/pool-types.ts'

const MODEL = 'gemini-4-hydrogen'
const ACCOUNT = { id: 'acc-primary', enabled: true, authRequired: false } as unknown as ManagedAccount
const store = {} as SessionStore

interface FakePoolOptions {
  /** What the pool reports as the earliest reset; `null` = no known reset. */
  countdown: () => number | null
  /** Why every enabled account is ineligible (the two reset-repairable ones by default). */
  reason?: 'quota' | 'cooldown' | 'model-unsupported'
  /** False keeps the account unpickable (the reset is not actually reachable). */
  available?: () => boolean
}

/** A minimal pool double: only the methods account selection actually calls. */
function fakePool(opts: FakePoolOptions): AccountPoolManager {
  return {
    getAccounts: () => [ACCOUNT],
    selectAccount: () => (opts.available?.() === true ? ACCOUNT : null),
    findAccount: () => null,
    explainIneligibility: () => opts.reason ?? 'quota',
    isAccountEligible: () => false,
    getEarliestAvailableCountdown: () => opts.countdown(),
    getEarliestResetCountdown: () => null,
  } as unknown as AccountPoolManager
}

test('a drained account with a finite reset is waited out, then serves the turn', async () => {
  // The single-account case upstream fixed: a 5h window benched well before its
  // reset used to end the whole turn with AGY_ERROR and no assistant output.
  const resetAt = Date.now() + 300
  const notices: Array<[number, number]> = []
  const pool = fakePool({
    countdown: () => Math.max(0, resetAt - Date.now()),
    available: () => Date.now() >= resetAt,
  })
  const cfg = { ...defaultConfig(), poolResetWaitMs: 10_000 }
  const started = Date.now()
  const result = await selectSessionAccount({
    deps: { pool, store, poolWaitNotice: (countdown, cap) => notices.push([countdown, cap]) },
    cfg,
    model: MODEL,
    isAux: false,
    sessionKey: 'sess-wait',
  })
  const elapsed = Date.now() - started
  assert.equal(result.account?.id, 'acc-primary', 'the turn must be served once the reset lands')
  assert.ok(elapsed >= 300, `the wait must last the countdown (elapsed ${elapsed}ms)`)
  assert.equal(notices.length, 1, 'one wait step, announced once')
  assert.equal(notices[0]![1], 10_000, 'the cap is handed to the notice')
  assert.ok(notices[0]![0]! > 0 && notices[0]![0]! <= 300, 'the countdown is handed to the notice')
})

test('poolResetWaitMs: 0 keeps the legacy fail-fast path', async () => {
  const pool = fakePool({ countdown: () => 60_000 })
  const cfg = { ...defaultConfig(), poolResetWaitMs: 0 }
  const started = Date.now()
  await assert.rejects(
    selectSessionAccount({ deps: { pool, store }, cfg, model: MODEL, isAux: false, sessionKey: 's' }),
    (err: Error) => {
      assert.match(err.message, /earliest reset in \d+s/, 'the real state is still reported')
      return true
    },
  )
  assert.ok(Date.now() - started < 1_000, 'cap 0 must not park the turn')
})

test('a reset beyond the cap fails fast and names the cap', async () => {
  const pool = fakePool({ countdown: () => 60_000 })
  const cfg = { ...defaultConfig(), poolResetWaitMs: 5_000 }
  const started = Date.now()
  await assert.rejects(
    selectSessionAccount({ deps: { pool, store }, cfg, model: MODEL, isAux: false, sessionKey: 's' }),
    (err: Error) => {
      // Without the hint this message is indistinguishable from the cap-0 case.
      assert.match(err.message, /beyond the 5s wait cap \(poolResetWaitMs\)/)
      return true
    },
  )
  assert.ok(Date.now() - started < 1_000)
})

test('an abort during the wait rejects instead of parking', async () => {
  const pool = fakePool({ countdown: () => 30_000 })
  const cfg = { ...defaultConfig(), poolResetWaitMs: 60_000 }
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 100)
  const started = Date.now()
  await assert.rejects(
    selectSessionAccount({
      deps: { pool, store },
      cfg,
      model: MODEL,
      isAux: false,
      sessionKey: 's',
      signal: controller.signal,
    }),
    /aborted while waiting for the Antigravity quota reset/,
  )
  assert.ok(Date.now() - started < 2_000, 'the abort must land immediately, not at the reset')
})

test('auxiliary calls never park on a reset', async () => {
  const pool = fakePool({ countdown: () => 30_000 })
  const cfg = { ...defaultConfig(), poolResetWaitMs: 60_000 }
  const started = Date.now()
  await assert.rejects(
    selectSessionAccount({ deps: { pool, store }, cfg, model: MODEL, isAux: true, sessionKey: 's' }),
  )
  assert.ok(Date.now() - started < 1_000, 'a title/compaction call must not inherit the turn latency')
})

test('a model the catalog lacks is not waited out: the reset cannot fix it', async () => {
  let notices = 0
  const pool = fakePool({ countdown: () => 30_000, reason: 'model-unsupported' })
  const cfg = { ...defaultConfig(), poolResetWaitMs: 60_000 }
  const started = Date.now()
  await assert.rejects(
    selectSessionAccount({
      deps: { pool, store, poolWaitNotice: () => { notices += 1 } },
      cfg,
      model: MODEL,
      isAux: false,
      sessionKey: 's',
    }),
    /not in the account's catalog/,
  )
  assert.equal(notices, 0, 'no wait step for a non-reset blocker')
  assert.ok(Date.now() - started < 1_000)
})

test('a snapshot that does not advance ends the wait instead of replaying the cap', async () => {
  let notices = 0
  // The pool keeps reporting the same countdown: a stale snapshot, or a reset
  // that already landed without the account becoming usable.
  const pool = fakePool({ countdown: () => 200 })
  const cfg = { ...defaultConfig(), poolResetWaitMs: 30_000 }
  const started = Date.now()
  await assert.rejects(
    selectSessionAccount({
      deps: { pool, store, poolWaitNotice: () => { notices += 1 } },
      cfg,
      model: MODEL,
      isAux: false,
      sessionKey: 's',
    }),
  )
  assert.equal(notices, 1, 'exactly one sleep, not one per cap window')
  assert.ok(Date.now() - started < 5_000, 'a stale snapshot must not park the turn for the whole cap')
})

test('the wait notice renders both languages and the three numbers', () => {
  const text = describePoolResetWait(65_000, 900_000, 20_000)
  assert.match(text, /剩余约 65s/, 'remaining time in Chinese')
  assert.match(text, /最多等 900s/)
  assert.match(text, /已等 20s/)
  assert.match(text, /~65s left/)
  assert.match(text, /cap 900s/)
  assert.match(text, /waited 20s/)
})

test('a notice that renders nothing puts no empty chunk into the transcript', async () => {
  const collect = async (notice: () => string): Promise<StreamChunk[]> => {
    const out: StreamChunk[] = []
    const gen = awaitWithNotices(new Promise<void>((resolve) => setTimeout(resolve, 60)), { intervalMs: 10, notice })
    for await (const chunk of gen) out.push(chunk)
    return out
  }
  // Aux calls and slow self-heals have no reset wait to report: the cadence must
  // not leak a '\n'-only reasoning delta (a visible empty chunk).
  assert.equal((await collect(() => '')).length, 0)
  const withText = await collect(() => 'waiting')
  assert.ok(withText.length >= 3, 'a real notice emits block-start, deltas, and block-end')
  assert.equal(withText[0]?.type, 'block-start')
  assert.equal(withText[withText.length - 1]?.type, 'block-end')
  const deltas = withText.slice(1, -1)
  assert.ok(deltas.length >= 1 && deltas.every((c) => c.type === 'reasoning-delta' && c.text.trim() !== ''))
})

test('poolResetWaitMs ships at 15 minutes and accepts an env override including 0', () => {
  assert.equal(defaultConfig().poolResetWaitMs, 15 * 60_000)
  assert.equal(resolveConfig(undefined, {}, {}).poolResetWaitMs, 15 * 60_000)
  // 0 is meaningful (fail fast), so it must survive the resolver rather than be
  // swallowed by a truthiness check.
  assert.equal(resolveConfig(undefined, { DSH_AGY_POOL_RESET_WAIT_MS: '0' }, {}).poolResetWaitMs, 0)
  assert.equal(resolveConfig(undefined, { DSH_AGY_POOL_RESET_WAIT_MS: '300000' }, {}).poolResetWaitMs, 300_000)
  assert.equal(resolveConfig({ poolResetWaitMs: 1_000 }, {}, {}).poolResetWaitMs, 1_000)
})
