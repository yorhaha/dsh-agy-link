// The plan badge prefers an explicit pin over inference.
//
// Quota data cannot separate Pro from Ultra (agy 1.5.15 lists Argon inside the
// shared Gemini group for every paid plan, exposes no tier field, and the
// Antigravity licence service is not reachable from the plugin). Inference
// therefore reports the conservative `pro`. The pin (`planTierOverride` in
// `pool.json`) is honoured ahead of inference so an account pinned by an
// earlier release keeps showing its real plan across the hourly quota refresh.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { resolveAccountPlanTier } from '../src/common/plan-tier.ts'
import type { ManagedAccount } from '../src/common/pool-types.ts'

const paidShape = {
  google: { remainingFraction: 0.9, weeklyFraction: 0.8, description: 'Models within this group: Gemini 4 Neon, Gemini 4 Argon' },
} as never

function acc(over: Partial<ManagedAccount> = {}): ManagedAccount {
  return { id: 'a1', alias: 'dao', dir: '/tmp/a1', enabled: true, createdAt: 1, cooldowns: {}, quotas: paidShape, ...over } as ManagedAccount
}

test('a pinned tier outranks the inference, in both directions', () => {
  assert.equal(resolveAccountPlanTier(acc({ planTierOverride: 'ultra' })), 'ultra', 'a real Ultra account can say so')
  assert.equal(resolveAccountPlanTier(acc({ planTierOverride: 'pro' })), 'pro')
  // Free-shaped evidence (no 5h) plus an explicit pin: the pin wins, so a user
  // who knows better is never overruled by a refused summary.
  const freeShape = { google: { weeklyFraction: 0.4 } } as never
  assert.equal(resolveAccountPlanTier(acc({ quotas: freeShape, planTierOverride: 'enterprise' })), 'enterprise')
  assert.equal(resolveAccountPlanTier(acc({ planTierOverride: 'unknown' })), 'pro', 'unknown is not a pin')
  assert.equal(resolveAccountPlanTier(acc({ quotas: freeShape })), 'free', 'no pin: inference still decides')
})
