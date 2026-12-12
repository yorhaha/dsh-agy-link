// Focused offline regression suite for ported upstream fixes (Parts 1 & 2, v0.6.136 -> v0.6.160).
import './helpers/client-render.ts'
import { renderToStaticMarkup } from './helpers/client-render.ts'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import type { Message } from '@deepseek-ai/dsh-llm'
import {
  bindVerificationAccountHint,
  extractHttpsActionUrlFromText,
  resolveAccountVerificationUrl,
} from '../src/common/action-url.ts'
import { sleepWithAbort } from '../src/common/async.ts'
import { collectPlanTierEvidence, inferAccountPlanTier, isEpochZeroReset } from '../src/common/plan-tier.ts'
import {
  defaultConfig,
  isAgyFailureBanner,
  isThirdPartyQuotaError,
  isTransientUpstreamBanner,
  PROVIDER_ID,
  TrailingBannerTracker,
  transientRetryDelayMs,
  type AgyEvent,
} from '../src/common/types.ts'
import { PoolAdmin } from '../src/domain/accounts/admin.ts'
import {
  foldEfforts,
  isPlaceholderModelName,
  sanitizeCatalogEntries,
} from '../src/domain/models/parse.ts'
import { mergeCatalogWithQuotaModels } from '../src/domain/models/quota-catalog.ts'
import {
  cliGroupsAuthoritativelyOmitAnthropic,
  summaryAuthoritativelyOmitsAnthropic,
  thirdPartyFamiliesForGroup,
} from '../src/domain/quota/buckets.ts'
import { keepDrainedWindows } from '../src/domain/quota/parse.ts'
import { en } from '../src/client/locales.ts'
import { renderQuotaUnavailableNote } from '../src/client/sections/QuotaPanel.ts'
import { agySlashCommandDefinitions } from '../src/host/agy-slash-commands.ts'
import { ModelCatalog } from '../src/host/models.ts'
import { optionalService } from '../src/host/optional-service.ts'
import { RunRecording } from '../src/host/recording.ts'
import { buildPromptFailure } from '../src/features/acp/prompt-failure.ts'
import { acpUpdateToAgyEvents, createAcpStreamState } from '../src/features/acp/protocol.ts'
import {
  AcpSessionHandoffError,
  ClosingSessionGuard,
  confirmSessionClose,
  releaseOtherSessionHolders,
  SessionClaimLock,
} from '../src/features/acp/session-handoff.ts'
import {
  collectAdvertisedModels,
  extractCurrentModelId,
  prefillSessionConfigFromCurrentModel,
} from '../src/features/acp/session-models.ts'
import { applyAcpSessionConfig, type AcpSessionOpsHost } from '../src/features/acp/session-ops.ts'
import {
  applyThinkingOnlyNoReplyFallback,
  recoverAcpPromptResult,
  shouldSelfHealAcpResult,
  THINKING_ONLY_NO_REPLY_NOTICE,
} from '../src/features/acp/settle.ts'
import { parseBackgroundHandoff } from '../src/features/background/handoff-parse.ts'
import { extractAttemptBackgroundSignals, matchesTimerCondition } from '../src/features/background/schedule-parse.ts'
import { resolveCallContext } from '../src/provider/call-context.ts'
import { EventMapper } from '../src/provider/mapper/event-mapper.ts'
import { collectEffectiveSystem } from '../src/provider/prompt.ts'
import { compactionSurface, detectCompaction } from '../src/provider/prompt-binding.ts'
import { writeContextTransferFile } from '../src/provider/prompt-text.ts'
import { purposePolicy } from '../src/provider/purpose-policy.ts'

describe('Step 1: host guards & slash command provider resolution', () => {
  test('optionalService catches ctx.get throws and reads fallback property safely', () => {
    const throwingCtx = {
      get: () => {
        throw new Error('service not mounted')
      },
      sessions: { ok: true },
    } as never
    assert.equal(optionalService<{ ok: boolean }>(throwingCtx, 'sessions')?.ok, true)
    assert.equal(optionalService(throwingCtx, 'missing'), undefined)
  })

  test('validateAgyProvider resolves provider via model.current() and session.requestHeader()', async () => {
    const defs = agySlashCommandDefinitions({
      deps: () => ({ cfg: () => defaultConfig() }) as never,
      armForcedPlan: () => {},
    })
    const agrill = defs.find((d) => d.name === 'agrill')!

    const resModel = await agrill.handler({
      rawInput: 'arch',
      agent: {
        model: { current: () => ({ provider: 'openai' }) },
        followup: () => {
          throw new Error('should not dispatch for foreign provider')
        },
      },
    } as never)
    assert.equal(resModel.kind, 'error')
    if (resModel.kind === 'error') assert.match(resModel.text, /openai/)

    const resHeader = await agrill.handler({
      rawInput: 'arch',
      agent: {
        session: { requestHeader: () => ({ config: { provider: 'anthropic' } }) },
        followup: () => {
          throw new Error('should not dispatch for foreign provider')
        },
      },
    } as never)
    assert.equal(resHeader.kind, 'error')
    if (resHeader.kind === 'error') assert.match(resHeader.text, /anthropic/)

    let forwarded = false
    const resOk = await agrill.handler({
      rawInput: 'arch',
      agent: {
        model: { current: () => ({ provider: PROVIDER_ID }) },
        followup: () => {
          forwarded = true
        },
      },
    } as never)
    assert.equal(resOk.kind, 'success')
    assert.equal(forwarded, true)
  })
})

describe('Step 2: ACP thought delta fragments', () => {
  test('agent_thought_chunk emits fragment: true and EventMapper concatenates chunks', () => {
    const st = createAcpStreamState()
    const evs1 = acpUpdateToAgyEvents('s1', { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'First ' } }, st)
    const evs2 = acpUpdateToAgyEvents('s1', { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Second' } }, st)
    assert.equal((evs1[0] as Extract<AgyEvent, { kind: 'step' }>).fragment, true)
    assert.equal((evs2[0] as Extract<AgyEvent, { kind: 'step' }>).fragment, true)

    const mapper = new EventMapper({ runId: 'r-thought', cutOnTool: false })
    const chunks = [...mapper.map(evs1[0]!, 0), ...mapper.map(evs2[0]!, 1)]
    const reasoningText = chunks
      .filter((c): c is { type: 'reasoning-delta'; index: number; text: string } => c.type === 'reasoning-delta')
      .map((c) => c.text)
      .join('')
    assert.equal(reasoningText, 'First Second')
  })
})

describe('Step 3: custom aux purposes, system folding, deterministic context transfer, compaction watermarks', () => {
  test('unknown CallPurpose becomes isCustomAux with neutral workspace and non-persistent policy', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-custom-aux-'))
    const prevDshHome = process.env.DSH_HOME
    try {
      process.env.DSH_HOME = dir
      const ctx = resolveCallContext({
        options: {
          provider: PROVIDER_ID,
          model: 'gemini-4-hydrogen',
          purpose: 'timeline-report',
          messages: [],
        } as never,
        cfg: defaultConfig(),
        bin: 'agy',
        cwd: '/tmp/user-project',
        warnOnce: () => {},
      })
      assert.equal(ctx.isCustomAux, true)
      assert.equal(ctx.isAux, true)
      assert.equal(purposePolicy(ctx).persistBinding(), false)
      assert.notEqual(ctx.workspaceRoot, '/tmp/user-project')
    } finally {
      if (prevDshHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevDshHome
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('collectEffectiveSystem folds system patches and respects source.reset', () => {
    const msgs = [
      { role: 'system', content: [{ type: 'text', text: 'old-base' }] },
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'system', content: [{ type: 'text', text: 'reset-base' }], source: { reset: true } },
      { role: 'system', content: [{ type: 'text', text: 'extra-rule' }] },
    ] as unknown as Message[]
    assert.equal(collectEffectiveSystem(msgs), 'reset-base\n\nextra-rule')
  })

  test('writeContextTransferFile uses deterministic sha256 path and refreshes mtime', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-ctx-xfer-'))
    const prevDshHome = process.env.DSH_HOME
    try {
      process.env.DSH_HOME = dir
      const p1 = await writeContextTransferFile('sess/a', 'archive body content')
      assert.ok(p1 !== null)
      const firstMtime = statSync(p1!).mtimeMs
      await new Promise((r) => setTimeout(r, 15))
      const p2 = await writeContextTransferFile('sess/a', 'archive body content')
      assert.equal(p2, p1)
      assert.ok(statSync(p2!).mtimeMs >= firstMtime)
    } finally {
      if (prevDshHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevDshHome
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('detectCompaction detects compaction key change and large surface-char drop', () => {
    const text = '<compacted-summary>compact summary</compacted-summary>'
    const msgs = [{ id: 'cmp-2', role: 'user', content: [{ type: 'text', text }] }] as unknown as Message[]
    const surface = compactionSurface(msgs)
    assert.equal(surface.key, `cmp-2:${text.length}`)
    assert.equal(detectCompaction({ conversationId: 'c1', lastMessageCount: 1, updatedAt: 1, model: 'm', lastCompactionKey: 'cmp-1:10' }, msgs), true)
    assert.equal(detectCompaction({ conversationId: 'c1', lastMessageCount: 1, updatedAt: 1, model: 'm', lastSurfaceChars: 10_000 }, msgs), true)
  })
})

describe('Step 4: verification action URLs & QuotaPanel copy button', () => {
  test('extractHttpsActionUrlFromText preserves dots and query params and bindVerificationAccountHint adds authuser', () => {
    const errText = 'PERMISSION_DENIED: verify at https://accounts.google.com/v3/signin/confirm?continue=https://example.com/a.b&foo=1.'
    const extracted = extractHttpsActionUrlFromText(errText)
    assert.equal(extracted, 'https://accounts.google.com/v3/signin/confirm?continue=https://example.com/a.b&foo=1')
    const bound = bindVerificationAccountHint(extracted!, 'user@example.com')
    assert.match(bound, /authuser=user%40example\.com/)
    assert.match(bound, /foo=1/)

    assert.equal(
      resolveAccountVerificationUrl({
        email: 'user@example.com',
        quotaUnavailable: { actionUrl: 'https://accounts.google.com/v3/signin?x=1' },
        authError: 'old https://accounts.google.com/old',
      }),
      'https://accounts.google.com/v3/signin?x=1&authuser=user%40example.com',
    )
  })

  test('QuotaPanel renders CopyVerifyLinkButton with 11px inherit styles', () => {
    const t = ((k: keyof typeof en) => en[k]) as never
    const node = renderQuotaUnavailableNote(t, {
      id: 'primary',
      dir: '',
      email: 'alice@example.com',
      alias: 'Primary',
      enabled: true,
      createdAt: 0,
      cooldowns: {},
      quotas: {},
      quotaUnavailable: {
        reason: 'validation_required',
        since: Date.now(),
        retryAfter: Date.now() + 60_000,
        actionUrl: 'https://accounts.google.com/v3/signin/confirm?continue=1',
      },
    })
    const html = renderToStaticMarkup(node as never)
    assert.match(html, /Copy link|复制链接/)
    assert.match(html, /authuser=alice%40example\.com/)
    assert.match(html, /font-size:\s*11px/i)
    assert.match(html, /color:\s*inherit/i)
  })
})

describe('Step 5: third-party quota isolation & plan-tier freshness', () => {
  test('isThirdPartyQuotaError redirects model-less 3P errors away from google/argon to anthropic+openai', () => {
    const raw = 'Your third-party quota is exhausted. Switch to Gemini models to continue.'
    assert.equal(isThirdPartyQuotaError(raw), true)
    const data = {
      accounts: [{ id: 'primary', email: 'a@b.c', alias: 'p', enabled: true, quotas: {}, cooldowns: {} as Record<string, { cooldownUntil: number }> }],
    }
    const admin = new PoolAdmin({ authStrikes: new Map(), getData: () => data as never, persist: () => {} })
    admin.recordFailure('primary', 'google', raw)
    assert.equal(data.accounts[0]!.cooldowns.google, undefined)
    assert.ok(data.accounts[0]!.cooldowns.anthropic)
    assert.ok(data.accounts[0]!.cooldowns.openai)
  })

  test('thirdPartyFamiliesForGroup & authoritative anthropic omission & keepDrainedWindows', () => {
    assert.deepEqual(thirdPartyFamiliesForGroup('Claude / OpenAI', 'Models within this group: Claude Sonnet 4.6'), ['anthropic'])
    assert.deepEqual(thirdPartyFamiliesForGroup('Claude / OpenAI', 'Models within this group: Claude Sonnet 4.6, GPT-OSS 120B'), ['anthropic', 'openai'])
    assert.deepEqual(thirdPartyFamiliesForGroup('OpenAI', 'Models: GPT-OSS 120B'), ['openai'])
    const omitGroups = [{ displayName: 'Gemini Models', description: 'Gemini 4 Hydrogen', buckets: [{ bucketId: 'b1' }] }]
    assert.equal(cliGroupsAuthoritativelyOmitAnthropic(omitGroups, true), true)
    assert.equal(cliGroupsAuthoritativelyOmitAnthropic(omitGroups, false), false)
    assert.equal(summaryAuthoritativelyOmitsAnthropic({ groups: omitGroups }, omitGroups), true)

    const resetAt = new Date(Date.now() + 60_000).toISOString()
    const merged = keepDrainedWindows(
      { google: { remainingFraction: 0, resetTime: resetAt, weeklyFraction: 0.2, weeklyResetTime: resetAt } },
      { google: { remainingFraction: 0.4, resetTime: resetAt, weeklyFraction: 0.5, weeklyResetTime: resetAt } },
    )
    assert.equal(merged.google?.remainingFraction, 0)
    assert.equal(merged.google?.weeklyFraction, 0.2)
  })

  test('plan-tier ignores epoch-0 resets and resolves Pro vs Free tie via sibling freshness', () => {
    assert.equal(isEpochZeroReset('1970-01-01T00:00:00Z'), true)
    const now = 1_700_000_000_000
    const evEpoch = collectPlanTierEvidence({
      groups: [{ name: 'Gemini Models', description: 'Hydrogen', buckets: [{ resetTime: '1970-01-01T00:00:00Z' }] }],
      now,
    })
    assert.equal(evEpoch.has5h, false)
    assert.equal(
      inferAccountPlanTier({
        quotas: {
          google: { remainingFraction: 0.8, resetTime: new Date(now + 2 * 3600_000).toISOString(), updatedAt: now - 10_000 },
          anthropic: { weeklyFraction: 0.9, updatedAt: now },
        },
        now,
      }),
      'pro',
    )
  })
})

describe('Step 6: model display name hygiene', () => {
  test('isPlaceholderModelName, stripEffortLabel, foldEfforts, sanitizeCatalogEntries, merge & disk repair', () => {
    assert.equal(isPlaceholderModelName('gemini-4-hydrogen', 'gemini-4-hydrogen-'), true)
    assert.equal(isPlaceholderModelName('gemini-4-hydrogen', 'gemini-4-hydrogen-low'), true)
    assert.equal(isPlaceholderModelName('gemini-4-hydrogen', 'Gemini 4 Hydrogen'), false)

    const folded = foldEfforts([
      { slug: 'gemini-4-hydrogen-low', label: 'gemini-4-hydrogen-low' },
      { slug: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
    ])
    assert.equal(folded[0]?.name, 'Gemini 4 Hydrogen')
    assert.equal(sanitizeCatalogEntries([{ id: 'gemini-4-hydrogen', name: 'gemini-4-hydrogen-', efforts: null }]).entries[0]?.name, 'gemini-4-hydrogen')

    const merged = mergeCatalogWithQuotaModels(
      [{ id: 'gemini-4-hydrogen', name: 'gemini-4-hydrogen', efforts: ['low'] }],
      [{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', efforts: ['high'] }],
    )
    assert.equal(merged[0]?.name, 'Gemini 4 Hydrogen')

    const dir = mkdtempSync(join(tmpdir(), 'agy-catalog-repair-'))
    try {
      const cacheFile = join(dir, 'catalog.json')
      writeFileSync(cacheFile, JSON.stringify({
        version: 1,
        current: { source: 'discovered', discoveredAt: 1000, models: [{ id: 'gemini-4-hydrogen', name: 'gemini-4-hydrogen-', efforts: null }] },
        accounts: {},
      }))
      const cat = new ModelCatalog(async () => ({ stdout: '', stderr: '' }), [{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }], 60_000, undefined, { cacheFile })
      assert.equal(cat.getUnion().find((m) => m.id === 'gemini-4-hydrogen')?.name, 'Gemini 4 Hydrogen')
      const disk = JSON.parse(readFileSync(cacheFile, 'utf8')) as { current: { models: Array<{ name: string }> } }
      assert.equal(disk.current.models[0]?.name, 'Gemini 4 Hydrogen')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('ACP session-models extracts rich labels and prefills unchanged model config', () => {
    const res = {
      models: {
        currentModelId: 'gemini-4-hydrogen-high',
        availableModels: [
          { modelId: 'gemini-4-hydrogen-high', displayName: 'Gemini 4 Hydrogen (High)' },
          'claude-sonnet-4-6',
        ],
      },
    }
    assert.deepEqual(collectAdvertisedModels(res), [
      { slug: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
      { slug: 'claude-sonnet-4-6', label: 'claude-sonnet-4-6' },
    ])
    assert.equal(extractCurrentModelId(res), 'gemini-4-hydrogen-high')
    assert.deepEqual(
      prefillSessionConfigFromCurrentModel('gemini-4-hydrogen-high', new Set(['gemini-4-hydrogen-high']), 'gemini-4-hydrogen', 'high'),
      { mode: '', model: 'gemini-4-hydrogen', effort: 'high' },
    )
  })
})

describe('Step 7: ACP banner recovery, post-tool thinking self-heal & plan fail-closed', () => {
  test('banner detection, TrailingBannerTracker, banner-with-cancelled not aborted, post-tool thinking-only & ws hold', async () => {
    const banner = '⚠️ agent executor error: expected pending tool step at index 3'
    assert.equal(isAgyFailureBanner(banner), true)
    assert.equal(isTransientUpstreamBanner(banner), true)
    assert.equal(transientRetryDelayMs(1), 1500)

    const tracker = new TrailingBannerTracker()
    tracker.noteEvent({ kind: 'step', stepKey: 's1', stepKind: 'text', text: banner, state: 'DONE', raw: {} })
    assert.equal(tracker.current, banner)
    tracker.noteEvent({ kind: 'step', stepKey: 's2', stepKind: 'tool', text: '', state: 'DONE', tool: { name: 'read_file' }, raw: {} })
    assert.equal(tracker.current, null)

    // banner-with-"cancelled" must classify as error, never aborted
    const rec = new RunRecording('r-banner')
    const out = buildPromptFailure({
      cfg: defaultConfig(),
      deps: { store: {}, noteNetworkFailure: () => 0 } as never,
      input: { sessionKey: 's', signal: undefined } as never,
      rec,
      err: new Error('ACP prompt ended with upstream error banner: ⚠ request cancelled upstream'),
      failureBanner: '⚠ request cancelled upstream',
      startedAt: Date.now() - 10,
      errText: '',
      logText: '',
      quotaCancelled: false,
      emittedAny: true,
      sawRealOutput: true,
      liveQf: null,
      cooledInLiveFamilies: new Set(),
    })
    assert.equal(out.failure?.kind, 'error')

    // post-tool thinking-only self-heal & fallback notice
    const flags = { sawText: false, sawThinking: true, sawTools: true, sawRealOutput: true, trailingSawText: false, trailingSawThinking: true }
    const okRes = { kind: 'result' as const, ok: true, response: '', conversationId: 'sid', usage: {}, raw: {} }
    assert.equal(shouldSelfHealAcpResult(okRes, flags), true)
    let nudged = 0
    const healed = await recoverAcpPromptResult({
      deps: { log: () => {} } as never,
      input: {} as never,
      sid: 'sid',
      initialResEv: okRes,
      banners: new TrailingBannerTracker(),
      flags,
      canRetryTurn: () => true,
      nudgeAndRefresh: async () => {
        nudged += 1
        return okRes
      },
    })
    assert.equal(nudged, 1)
    const fallback = applyThinkingOnlyNoReplyFallback(rec, healed.resEv, { sid: 'sid', flags })
    assert.equal((fallback as { response: string }).response, THINKING_ONLY_NO_REPLY_NOTICE)

    // EventMapper discards orphaned leading whitespace before tool/thinking
    const mapper = new EventMapper({ runId: 'r-ws', cutOnTool: true })
    const wsChunks = [
      ...mapper.map({ kind: 'step', stepKey: 't1', stepKind: 'text', fragment: true, text: '   \n\n', state: 'ACTIVE', raw: {} }, 0),
      ...mapper.map({ kind: 'step', stepKey: 't2', stepKind: 'thinking', fragment: true, text: 'Thought', state: 'ACTIVE', raw: {} }, 1),
      ...mapper.map({ kind: 'step', stepKey: 't3', stepKind: 'text', fragment: true, text: 'Answer', state: 'DONE', raw: {} }, 2),
    ]
    const texts = wsChunks.filter((c): c is { type: 'text-delta'; index: number; text: string } => c.type === 'text-delta').map((c) => c.text)
    assert.deepEqual(texts, ['Answer'])

    // abort-aware sleep exits quickly
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 15)
    await sleepWithAbort(5_000, ac.signal)
  })

  test('applyAcpSessionConfig fails closed when session/set_mode(plan) rejects', async () => {
    const rpcCalls: string[] = []
    const host: AcpSessionOpsHost = {
      ensureInitialized: async () => ({}),
      request: async (method) => {
        rpcCalls.push(method)
        if (method === 'session/set_mode') throw new Error('mode rejected')
        return {}
      },
      subscribeSession: () => () => {},
      rememberModels: () => {},
      clearTombstone: () => {},
      openSessions: new Set(['s1']),
      rebuiltSessions: new Set(),
      sessionConfigs: new Map(),
      sessionModels: new Map([['s1', new Set(['gemini-4-hydrogen-high'])]]),
      sessionCurrentModels: new Map([['s1', 'gemini-4-hydrogen-high']]),
      defaultPermissionMode: 'accept-edits',
      assertIdentity: async () => {},
    }
    await assert.rejects(
      applyAcpSessionConfig(host, 's1', { mode: 'plan', model: 'gemini-4-hydrogen', effort: 'high' }),
      /session\/set_mode\(plan\) failed/,
    )

    // When mode already matches & currentModelId matches, no set_model/set_config_option RPCs run
    rpcCalls.length = 0
    await applyAcpSessionConfig(host, 's1', { mode: 'skip', model: 'gemini-4-hydrogen', effort: 'high' })
    assert.deepEqual(rpcCalls, [])
  })
})

describe('Step 8: pool-local single-owner ACP resume (PR #316)', () => {
  test('SessionClaimLock, ClosingSessionGuard, confirmSessionClose & releaseOtherSessionHolders', async () => {
    const lock = new SessionClaimLock()
    const order: string[] = []
    await Promise.all([
      lock.run('s1', undefined, async () => {
        order.push('a-start')
        await new Promise((r) => setTimeout(r, 15))
        order.push('a-end')
      }),
      lock.run('s1', undefined, async () => {
        order.push('b-start')
        order.push('b-end')
      }),
    ])
    assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-end'])

    const guard = new ClosingSessionGuard()
    const outcomes: string[] = []
    guard.dispatchApproval('s1', () => new Promise(() => {}), () => 'fallback', 'cancelled', (o) => outcomes.push(o))
    guard.markClosing('s1', () => true)
    assert.equal(guard.isClosing('s1'), true)
    assert.deepEqual(outcomes, ['cancelled'])

    // !isAlive() with hasExited() === false must NOT treat close as confirmed without real exit
    const ee = new EventEmitter()
    let cleared = false
    const notExited = await confirmSessionClose(
      {
        isAlive: () => false,
        hasExited: () => false,
        waitForExit: async () => false,
        hasPendingPromptFor: () => false,
        cancelSession: () => {},
        waitPromptSettled: async () => true,
        requestClose: async () => {},
        clearSessionState: () => { cleared = true },
      },
      's1',
      20,
    )
    assert.equal(notExited, false)
    assert.equal(cleared, false)
    ee.removeAllListeners()

    // Isolated stuck peer is force-terminated and awaited; multi-session stuck peer throws AcpSessionHandoffError
    let killed = false
    let isolatedExited = false
    const released = await releaseOtherSessionHolders(
      [{
        pid: 101,
        sessionCount: 1,
        isAlive: () => !isolatedExited,
        hasExited: () => isolatedExited,
        hasOpenSession: () => true,
        closeSessionConfirmed: async () => false,
        waitForExit: async () => isolatedExited,
      }],
      's1',
      {
        closeTimeoutMs: 20,
        exitTimeoutMs: 50,
        forceTerminate: () => {
          killed = true
          isolatedExited = true
        },
      },
    )
    assert.equal(killed, true)
    assert.equal(released, 1)

    await assert.rejects(
      releaseOtherSessionHolders(
        [{
          pid: 202,
          sessionCount: 2,
          isAlive: () => true,
          hasExited: () => false,
          hasOpenSession: () => true,
          closeSessionConfirmed: async () => false,
        }],
        's1',
        { closeTimeoutMs: 20, forceTerminate: () => {} },
      ),
      (err) => err instanceof AcpSessionHandoffError,
    )
  })
})

describe('Step 9: anchored background handoff & symmetric TimerCondition', () => {
  test('parseBackgroundHandoff matches anchored lines and rejects unanchored prose / foreign tools', () => {
    assert.deepEqual(
      parseBackgroundHandoff('The command is running as a background task with task ID: task-42\nConversation ID: conv-12345678'),
      { taskId: 'task-42', conversationId: 'conv-12345678' },
    )
    assert.equal(parseBackgroundHandoff('121: const RE = /running as a background task/'), null)
    assert.equal(parseBackgroundHandoff('Note that running as a background task requires polling.'), null)

    const rec = new RunRecording()
    rec.append({
      kind: 'step',
      stepKey: 'r1',
      stepKind: 'tool',
      state: 'DONE',
      text: '',
      tool: { name: 'read_file', args: { Path: 'a.ts' }, output: 'The command is running as a background task with task ID: task-9' },
    })
    rec.append({
      kind: 'step',
      stepKey: 'r2',
      stepKind: 'tool',
      state: 'DONE',
      text: '',
      tool: { name: 'run_command', args: { CommandLine: 'echo hi' }, output: 'Discussion about running as a background task in docs.' },
    })
    rec.append({
      kind: 'step',
      stepKey: 'r3',
      stepKind: 'tool',
      state: 'DONE',
      text: '',
      tool: { name: 'run_command', args: { CommandLine: 'npm test' }, output: 'The command is running as a background task with task ID: task-99\nConversation ID: conv-other-123' },
    })
    const sig = extractAttemptBackgroundSignals(rec, Date.now(), 'conv-mine-999')
    assert.equal(sig.backgroundTools.length, 0)

    const recMatch = new RunRecording()
    recMatch.append({
      kind: 'step',
      stepKey: 'r4',
      stepKind: 'tool',
      state: 'DONE',
      text: '',
      tool: { name: 'run_command', args: { CommandLine: 'npm test' }, output: 'The command is running as a background task with task ID: task-55' },
    })
    assert.equal(extractAttemptBackgroundSignals(recMatch, Date.now(), 'conv-mine-999').backgroundTools[0]?.taskId, 'task-55')
  })

  test('matchesTimerCondition matches both parent/child and child/parent and rejects empty sender', () => {
    assert.equal(matchesTimerCondition('conv-1/task-5', 'task-5'), true)
    assert.equal(matchesTimerCondition('task-5', 'conv-1/task-5'), true)
    assert.equal(matchesTimerCondition('task-5', ''), false)
    assert.equal(matchesTimerCondition('task-5', '   '), false)
  })
})
