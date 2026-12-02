import './helpers/client-render.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { register as registerStatus } from '../src/transport/http/routes/status.ts'
import { register as registerAccount } from '../src/transport/http/routes/account.ts'
import type { Route } from '../src/transport/http/respond.ts'
import { SubagentTracker } from '../src/features/subagent/tracker.ts'
import { Semaphore, findSessionLogFile, readSessionImage, resolveSessionGoal, resolveSessionPlanMode } from '../src/host/service-helpers.ts'
import { defaultConfig } from '../src/common/types.ts'
import { R } from '../src/client/react.ts'
import { agyIcon, brandIcon, uiIcon } from '../src/client/icons.ts'
import { getJson, postJson, postAccount, win } from '../src/client/api.ts'
import { disposeStatusPolling, ensureStatusPolling, stopStatusPollingIfIdle } from '../src/client/status.ts'
import { Button } from '../src/client/ui/Button.ts'
import { segGroup } from '../src/client/ui/SegGroup.ts'
import { AccountsPanel } from '../src/client/sections/AccountsPanel.ts'
import { renderFamilyQuotaBar } from '../src/client/sections/QuotaPanel.ts'
import { getGitHeadContentAsync } from '../src/provider/mirror/git-head.ts'

function fakeReq(method: string, bodyObj?: unknown, headers: Record<string, string> = {}) {
  const req = new EventEmitter() as EventEmitter & { method: string; headers: Record<string, string> }
  req.method = method
  req.headers = headers
  queueMicrotask(() => {
    if (bodyObj !== undefined) req.emit('data', Buffer.from(JSON.stringify(bodyObj)))
    req.emit('end')
  })
  return req
}

function fakeRes() {
  let statusCode = 0
  let outHeaders: Record<string, string> = {}
  let rawBody = ''
  let doneResolve: (() => void) | null = null
  const done = new Promise<void>((r) => { doneResolve = r })
  return {
    done,
    get status() { return statusCode },
    get headers() { return outHeaders },
    get text() { return rawBody },
    json<T = unknown>() { return JSON.parse(rawBody) as T },
    writeHead(s: number, h: Record<string, string>) {
      statusCode = s
      outHeaders = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]))
    },
    end(b?: unknown) {
      rawBody = typeof b === 'string' ? b : Buffer.isBuffer(b) ? b.toString('utf8') : ''
      doneResolve?.()
    },
  }
}

test('GET /plugins/agy-link/status emits ETag and responds 304 Not Modified on matching If-None-Match', async () => {
  const routes = new Map<string, Route['handler']>()
  registerStatus((r) => routes.set(r.path, r.handler), {
    getConfig: () => defaultConfig(),
    bin: () => '/usr/bin/agy',
    status: { version: '1.5.12', dormantReason: null },
    store: { all: () => ({}) },
    pool: {
      getPoolData: () => ({ accounts: [], primaryAccountId: 'acc_primary' }),
      getAccounts: () => [],
      getActiveAccountId: () => 'acc_primary',
      getAccount: () => undefined,
    },
    catalog: {
      get: () => ({ source: 'discovered', models: [] }),
      getUnion: () => [],
    },
    auth: { status: () => ({ phase: 'ok' }) },
    poolAuth: { status: () => ({ phase: 'idle' }) },
    adapter: { effortUnsupportedModels: () => [] },
    lastRun: null,
  } as never)

  const handler = routes.get('/plugins/agy-link/status')!
  const res1 = fakeRes()
  handler(fakeReq('GET'), res1)
  await res1.done
  assert.equal(res1.status, 200)
  const etag = res1.headers['etag']
  assert.ok(etag && etag.startsWith('W/"'), `expected weak ETag, got ${etag}`)

  const res2 = fakeRes()
  handler(fakeReq('GET', undefined, { 'if-none-match': etag }), res2)
  await res2.done
  assert.equal(res2.status, 304)
  assert.equal(res2.text, '')
})

test('POST /plugins/agy-link/account/begin-add starts the primary re-login and complete/cancel reach the auth flow', async () => {
  const calls: string[] = []
  const routes = new Map<string, Route['handler']>()
  const services = {
    getConfig: () => ({ ...defaultConfig(), proxyUrl: 'http://cfg:7890' }),
    pool: {
      getPrimaryAccount: () => ({ id: 'acc_primary', alias: 'Primary', systemHome: true }),
      getPoolData: () => ({ version: 1, primaryAccountId: 'acc_primary', accounts: [] }),
    },
    poolAuth: {
      beginPrimary: async (proxy?: string) => { calls.push(`primary:${proxy ?? ''}`); return { ok: true, phase: 'waiting' } },
      submitCode: async (code: string) => {
        calls.push(`submit:${code}`)
        return { ok: true, phase: 'done', code: 'primary_activated' }
      },
      cancel: async () => { calls.push('cancel'); return { ok: true, phase: 'idle' } },
    },
  } as never
  registerAccount((r) => routes.set(r.path, r.handler), services)

  // Begin: no accountId is needed — there is only the system-HOME primary.
  const rBegin = fakeRes()
  routes.get('/plugins/agy-link/account/begin-add')!(fakeReq('POST', {}), rBegin)
  await rBegin.done
  assert.equal(rBegin.status, 200)

  // Complete without a pasted code is a 400 the console can render.
  const rMissing = fakeRes()
  routes.get('/plugins/agy-link/account/complete-add')!(fakeReq('POST', {}), rMissing)
  await rMissing.done
  assert.equal(rMissing.status, 400)
  assert.equal((rMissing.json() as { code?: string }).code, 'missing_code')

  // Complete with a code drives the pooled auth flow.
  const rDone = fakeRes()
  routes.get('/plugins/agy-link/account/complete-add')!(fakeReq('POST', { code: '4/valid-code' }), rDone)
  await rDone.done
  assert.equal(rDone.status, 200)
  assert.equal((rDone.json() as { ok?: boolean }).ok, true)

  // Cancel abandons the flow.
  const rCancel = fakeRes()
  routes.get('/plugins/agy-link/account/cancel-add')!(fakeReq('POST', {}), rCancel)
  await rCancel.done
  assert.equal(rCancel.status, 200)

  assert.deepEqual(calls, ['primary:http://cfg:7890', 'submit:4/valid-code', 'cancel'])
})

test('UI primitives & AccountsPanel never pass unkeyed array literals as children, and render 1-click reauth + quota pacing', () => {
  const arrayChildViolations: string[] = []
  const origCreate = R.createElement
  R.createElement = ((type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => {
    if (typeof type === 'string') {
      for (const ch of children) {
        if (Array.isArray(ch)) {
          arrayChildViolations.push(`${type}:${ch.length}`)
        }
      }
    }
    return origCreate(type, props, ...children)
  }) as typeof R.createElement

  try {
    const t = ((k: string) => k) as never
    Button({ variant: 'primary', children: ['icon', 'text'] })
    segGroup([origCreate('span', { key: 'a' }, 'A'), origCreate('span', { key: 'b' }, 'B')])

    const now = Date.now()
    const reauthAcc = {
      id: 'acc_reauth',
      alias: 'Needs Reauth',
      dir: '/tmp/a',
      enabled: true,
      createdAt: 1,
      authRequired: true,
      authError: 'refresh token revoked',
      cooldowns: {},
      quotas: {
        google: {
          remainingFraction: 0.85,
          resetTime: new Date(now + 1 * 3_600_000).toISOString(),
          weeklyFraction: 0.9,
          weeklyResetTime: new Date(now + 2 * 24 * 3_600_000).toISOString(),
        },
      },
    }

    const panelTree = JSON.stringify(AccountsPanel({
      t,
      pool: { accounts: [reauthAcc], primaryAccountId: 'acc_primary' } as never,
      accounts: [reauthAcc] as never,
      loadingAction: null,
      proxyInputs: {},
      setProxyInputs: () => {},
      editingProxyId: null,
      setEditingProxyId: () => {},
      aliasInputs: {},
      setAliasInputs: () => {},
      editingAliasId: null,
      setEditingAliasId: () => {},
      expandedModels: {},
      toggleExpand: () => {},
      handlers: {
        beginReauth: async () => {},
        refreshQuota: async () => {},
        saveProxy: async () => {},
        saveAlias: async () => {},
        clearCooldown: async () => {},
      },
    }))

    assert.equal(arrayChildViolations.length, 0, `unexpected unkeyed array children passed to DOM elements: ${arrayChildViolations.join(', ')}`)
    assert.ok(panelTree.includes('account.reauth'), '1-click reauth button must render on authRequired card')
    assert.equal(panelTree.includes('account.setActive'), false, 'there is no per-family pin to hide or show')

    const quotaTree = JSON.stringify(renderFamilyQuotaBar(t, 'Gemini', 'google', reauthAcc as never, false))
    assert.ok(quotaTree.includes('quota.timeMarkerTitle'), 'quota pacing time benchmark tick should render')

    // Exercise low/medium/expired/unactivated/cooldown branches on QuotaPanel + AccountsPanel
    const lowAcc = {
      ...reauthAcc,
      id: 'acc_low',
      enabled: false,
      authRequired: false,
      cooldowns: { google: { cooldownUntil: now + 60_000, reason: 'rate' } },
      quotas: {
        google: { remainingFraction: 0.1, resetTime: new Date(now + 4.9 * 3_600_000).toISOString(), weeklyFraction: 0.35, weeklyResetTime: new Date(now + 5 * 24 * 3_600_000).toISOString(), models: [{ modelId: 'm1', displayName: 'M1', remainingFraction: 0.1 }] },
        anthropic: { remainingFraction: 1, resetTime: new Date(now - 10_000).toISOString() },
        openai: { remainingFraction: 1 },
      },
    }
    JSON.stringify(AccountsPanel({
      t,
      pool: { accounts: [reauthAcc, lowAcc], primaryAccountId: 'acc_reauth', systemProxy: 'http://sys:8080' } as never,
      accounts: [reauthAcc, lowAcc] as never,
      loadingAction: 'refresh:acc_low',
      proxyInputs: { acc_low: 'http://p:1' },
      setProxyInputs: () => {},
      editingProxyId: 'acc_low',
      setEditingProxyId: () => {},
      aliasInputs: {},
      setAliasInputs: () => {},
      editingAliasId: null,
      setEditingAliasId: () => {},
      expandedModels: { acc_low: true },
      toggleExpand: () => {},
      handlers: {
        refreshQuota: async () => {},
        saveProxy: async () => {},
        saveAlias: async () => {},
        clearCooldown: async () => {},
      },
    }))
    JSON.stringify(renderFamilyQuotaBar(t, 'Argon', 'argon', lowAcc as never, true))
  } finally {
    R.createElement = origCreate
  }
})

test('status polling handles ETag 304, transient failures and idle teardown', async () => {
  // Exercise api.ts + status.ts polling / ETag 304 + hidden skip + focus wake
  let fetchCalls = 0
  const origFetch = win.fetch
  win.fetch = (async (_url: string, init?: Record<string, unknown>) => {
    fetchCalls++
    const headers = (init?.headers ?? {}) as Record<string, string>
    if (headers['If-None-Match'] === 'W/"etag-1"') {
      return { ok: false, status: 304, headers: { get: () => null }, json: async () => ({}) } as never
    }
    if (fetchCalls === 2) {
      return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({ error: 'fail' }) } as never
    }
    return { ok: true, status: 200, headers: { get: () => 'W/"etag-1"' }, json: async () => ({ ok: true, auth: { phase: 'ok' } }) } as never
  }) as never
  try {
    ensureStatusPolling()
    await new Promise((r) => setTimeout(r, 20))
    const failPost = await postJson('/plugins/agy-link/config', { key: 'x', value: 1 })
    assert.equal(failPost.ok, false)
    await postAccount('refresh-quota', {})
    await getJson('/plugins/agy-link/status')
    stopStatusPollingIfIdle()
    disposeStatusPolling()
    assert.ok(fetchCalls >= 2)
  } finally {
    win.fetch = origFetch
    disposeStatusPolling()
  }
})

test('Semaphore enforces bounded concurrency/abort and resolveSessionGoal + readAttachmentBytesFallback handle disk fallbacks', async () => {
  const sem = new Semaphore(() => 1)
  const rel1 = await sem.acquire()
  const ac = new AbortController()
  const pAborted = sem.acquire(ac.signal)
  ac.abort()
  await assert.rejects(pAborted, /aborted/)

  let acquired2 = false
  const p2 = sem.acquire().then((r) => { acquired2 = true; return r })
  assert.equal(acquired2, false)
  rel1()
  const rel2 = await p2
  assert.equal(acquired2, true)
  rel2()

  const dir = mkdtempSync(join(tmpdir(), 'agy-p2-helper-'))
  try {
    const objDir = join(dir, 'attachments', 'v1', 'objects', 'ab')
    mkdirSync(objDir, { recursive: true })
    writeFileSync(join(objDir, 'abcdef'), Buffer.from('hello-bytes'))
    const ctxMock = { get: () => undefined } as never
    const bytes = await readSessionImage(ctxMock, dir, { attachmentId: 'abcdef', mediaType: 'image/png', bytes: 11, width: 1, height: 1 })
    assert.equal(Buffer.from(bytes!).toString('utf8'), 'hello-bytes')
    assert.equal(await readSessionImage(ctxMock, dir, { attachmentId: 'missing', mediaType: 'image/png', bytes: 0, width: 1, height: 1 }), null)
    assert.equal(resolveSessionGoal({ get: () => undefined } as never, 'sess-none'), undefined)
    assert.equal(findSessionLogFile(dir, ''), undefined)
    const bucketDir = join(dir, 'sessions', 'b1', 'session-s1')
    mkdirSync(bucketDir, { recursive: true })
    writeFileSync(join(bucketDir, 'session.1.jsonl.zstd'), 'zstd')
    assert.ok(findSessionLogFile(dir, 's1')?.endsWith('session.1.jsonl.zstd'))
    assert.equal(
      resolveSessionGoal({
        get: (k: string) =>
          k === 'agents' ? { get: () => ({ id: 's1' }) }
            : k === 'goals' ? { get: () => ({ id: 'g1', revision: 2, phase: 'active', activation: 'armed' }) }
              : undefined,
      } as never, 's1')?.goalId,
      'g1',
    )
    assert.equal(
      resolveSessionGoal({
        get: (k: string) =>
          k === 'agents' ? { get: () => ({ id: 's1' }) }
            : k === 'goals' ? { get: () => ({ id: 'g1', phase: 'completed' }) }
              : undefined,
      } as never, 's1'),
      null,
    )

    agyIcon(18)
    brandIcon('gemini', 12)
    brandIcon('claude', 12)
    brandIcon('openai', 12)
    brandIcon('chrome', 12)
    brandIcon('edge', 12)
    uiIcon('check', 12)
    uiIcon('alert', 12)
    uiIcon('star', 12)
    uiIcon('plus', 12)
    uiIcon('trash', 12)
    uiIcon('externalLink', 12)
    uiIcon('globe', 12)
    uiIcon('power', 12)
    uiIcon('refresh', 12)
    uiIcon('flame', 12)
    uiIcon('zap', 12)
    uiIcon('mail', 12)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('getGitHeadContentAsync resolves cached git root, rejects binary/outside paths, and returns null outside repo', async () => {
  const mockExec = async (_bin: string, args: readonly string[]) => {
    if (args[0] === 'rev-parse') return { stdout: '/repo\n' }
    return { stdout: 'const x = 1\n' }
  }
  assert.equal(await getGitHeadContentAsync('/repo/src/a.ts', mockExec), 'const x = 1\n')
  assert.equal(await getGitHeadContentAsync('/other/b.ts', mockExec), null)
  assert.equal(await getGitHeadContentAsync('', mockExec), null)
  const binaryExec = async (_bin: string, args: readonly string[]) =>
    args[0] === 'rev-parse' ? { stdout: '/repo\n' } : { stdout: 'abc\u0000def' }
  assert.equal(await getGitHeadContentAsync('/repo/img.png', binaryExec), null)
})

test('SubagentTracker decodes split multi-byte UTF-8 characters across incremental reads cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-p2-sub-'))
  try {
    const convId = 'conv-utf8'
    const subId = 'sub-utf8'
    const brainRoot = join(dir, '.gemini', 'antigravity-cli', 'brain')
    const brainMain = join(brainRoot, convId)
    const subAgentsDir = join(brainMain, '.system_generated', 'subagents')
    const subLogsDir = join(brainRoot, subId, '.system_generated', 'logs')
    mkdirSync(subAgentsDir, { recursive: true })
    mkdirSync(subLogsDir, { recursive: true })

    writeFileSync(
      join(subAgentsDir, `${subId}.json`),
      JSON.stringify({ conversationId: subId, subagentDescriptor: { role: '中文专员', typeName: 'research' } }),
    )
    const transcriptFile = join(subLogsDir, 'transcript.jsonl')
    const fullLine = JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', content: '已完成深度审计工作' }) + '\n'
    const rawBuf = Buffer.from(fullLine, 'utf8')
    // Split strictly inside a 3-byte Chinese UTF-8 character!
    const splitAt = fullLine.indexOf('深')
    const splitByteIdx = Buffer.byteLength(fullLine.slice(0, splitAt), 'utf8') + 1

    const events: string[] = []
    const tracker = new SubagentTracker({
      conversationId: convId,
      accountHome: dir,
      pollIntervalMs: 60_000,
      onEvent: (ev) => { if (ev.kind === 'step') events.push(ev.text) },
    })

    writeFileSync(transcriptFile, rawBuf.subarray(0, splitByteIdx))
    tracker.start()
    writeFileSync(transcriptFile, rawBuf)
    tracker.poll()
    tracker.stop()

    assert.ok(events.some((t) => t.includes('已完成深度审计工作')), `expected intact UTF-8 line, got: ${JSON.stringify(events)}`)
    assert.equal(events.some((t) => t.includes('\ufffd')), false, 'must contain zero UTF-8 replacement characters')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('resolveSessionGoal tracks edit operations and resolveSessionPlanMode tracks plan state', () => {
  const goalEvents = [
    { type: 'goal/change', data: { kind: 'goal/change', operation: 'set', goal: { id: 'g1', revision: 1, phase: 'active' } } },
    { type: 'goal/change', data: { kind: 'goal/change', operation: 'edit', goal: { id: 'g1', revision: 2, phase: 'paused' } } },
    { type: 'goal/change', data: { kind: 'goal/change', operation: 'resume', goal: { id: 'g1', revision: 3, phase: 'active' } } },
    { type: 'goal/change', data: { kind: 'goal/change', operation: 'edit', goal: { id: 'g1', revision: 4, phase: 'paused' } } },
  ]
  const ctxGoal = {
    get: (k: string) => (k === 'sessions' ? { get: () => ({ snapshotEvents: () => goalEvents }) } : undefined),
  } as never
  // Latest edit had phase: 'paused' -> must NOT report active armed goal from earlier 'resume'
  assert.equal(resolveSessionGoal(ctxGoal, 's1'), null)

  const activeEditEvents = [
    { type: 'goal/change', data: { kind: 'goal/change', operation: 'set', goal: { id: 'g1', revision: 1, phase: 'active' } } },
    { type: 'goal/change', data: { kind: 'goal/change', operation: 'edit', goal: { id: 'g1', revision: 2, phase: 'active' } } },
  ]
  const ctxGoalActive = {
    get: (k: string) => (k === 'sessions' ? { get: () => ({ snapshotEvents: () => activeEditEvents }) } : undefined),
  } as never
  assert.deepEqual(resolveSessionGoal(ctxGoalActive, 's1'), { goalId: 'g1', revision: 2 })

  const planCtx = {
    get: (k: string) => {
      if (k === 'agents') {
        return {
          get: (id: unknown) =>
            id === 'pending-on' || id === 'active-only' || id === 'off' ? { id } : undefined,
        }
      }
      if (k === 'planMode') {
        return {
          get: (agent: { id: string }) =>
            agent.id === 'pending-on'
              ? { active: false, pending: true }
              : agent.id === 'active-only'
                ? { active: true }
                : { active: false, pending: false },
        }
      }
      return undefined
    },
  } as never
  assert.equal(resolveSessionPlanMode(planCtx, 'pending-on'), true)
  assert.equal(resolveSessionPlanMode(planCtx, 'active-only'), true)
  assert.equal(resolveSessionPlanMode(planCtx, 'off'), false)
  assert.equal(resolveSessionPlanMode(planCtx, 'missing'), undefined)
})

test('AccountsPanel shows collapsed cooling hint, host-synced spinners, and explicit-only proxy pill', () => {
  const t = ((k: string, vars?: Record<string, string | number>) =>
    vars ? `${k}:${JSON.stringify(vars)}` : k) as never
  const now = Date.now()
  const baseHandlers = {
    beginReauth: async () => {},
    refreshQuota: async () => {},
    saveProxy: async () => {},
    saveAlias: async () => {},
    clearCooldown: async () => {},
  }

  // 1. Account with only global pool.systemProxy (no acc.proxyUrl) and cooling Claude while collapsed.
  const accInheritedProxy = {
    id: 'acc_inh',
    alias: 'inh',
    dir: '/tmp/inh',
    enabled: true,
    createdAt: 1,
    cooldowns: { anthropic: { cooldownUntil: now + 60_000, reason: '429', consecutiveFailures: 1 } },
    quotas: {
      google: { remainingFraction: 1, resetTime: new Date(now + 60_000).toISOString(), updatedAt: now },
      anthropic: { remainingFraction: 0, resetTime: new Date(now + 60_000).toISOString(), updatedAt: now },
    },
  }
  // 2. Account with explicit per-account proxyUrl and healthy quotas.
  const accExplicitProxy = {
    id: 'acc_exp',
    alias: 'exp',
    dir: '/tmp/exp',
    enabled: true,
    proxyUrl: 'socks5://127.0.0.1:7891',
    createdAt: 2,
    cooldowns: {},
    quotas: {
      google: { remainingFraction: 1, resetTime: new Date(now + 60_000).toISOString(), updatedAt: now },
    },
  }

  const treeNoExplicit = JSON.stringify(AccountsPanel({
    t,
    pool: { accounts: [accInheritedProxy], primaryAccountId: 'acc_inh', systemProxy: 'http://sys:8080' } as never,
    accounts: [accInheritedProxy] as never,
    loadingAction: null,
    quotaRefreshing: ['acc_inh'],
    proxyInputs: {},
    setProxyInputs: () => {},
    editingProxyId: null,
    setEditingProxyId: () => {},
    aliasInputs: {},
    setAliasInputs: () => {},
    editingAliasId: null,
    setEditingAliasId: () => {},
    expandedModels: {},
    toggleExpand: () => {},
    handlers: baseHandlers,
  }))
  assert.ok(treeNoExplicit.includes('account.collapsedCoolingHint'), 'collapsed card must hint when Claude/GPT-OSS is cooling')
  assert.ok(treeNoExplicit.includes('Claude'), 'collapsed hint must name cooling collapsed family')
  assert.equal(treeNoExplicit.includes('status.proxy'), false, 'global systemProxy must not render redundant [status.proxy] badge')
  assert.ok(treeNoExplicit.includes('agy-shimmer-track'), 'quotaRefreshing keeps host-synced spinner/shimmer across modal reopen when loadingAction is null')

  const treeExplicit = JSON.stringify(AccountsPanel({
    t,
    pool: { accounts: [accExplicitProxy], primaryAccountId: 'acc_exp', systemProxy: 'http://sys:8080' } as never,
    accounts: [accExplicitProxy] as never,
    loadingAction: null,
    quotaRefreshing: [],
    proxyInputs: {},
    setProxyInputs: () => {},
    editingProxyId: null,
    setEditingProxyId: () => {},
    aliasInputs: {},
    setAliasInputs: () => {},
    editingAliasId: null,
    setEditingAliasId: () => {},
    expandedModels: {},
    toggleExpand: () => {},
    handlers: baseHandlers,
  }))
  assert.ok(treeExplicit.includes('status.proxy'), 'explicit per-account proxyUrl renders [status.proxy] pill')

})


// Inline rename: the account label IS the affordance — no separate "Rename"
// button — and re-login stays available on a healthy account.
test('AccountsPanel renames by clicking the label itself and always offers re-login', () => {
  const now = Date.now()
  const healthy = {
    id: 'acc_healthy',
    alias: 'healthy',
    dir: '/tmp/h',
    enabled: true,
    createdAt: 1,
    cooldowns: {},
    quotas: {
      google: {
        remainingFraction: 0.7,
        resetTime: new Date(now + 3_600_000).toISOString(),
        weeklyFraction: 0.8,
        weeklyResetTime: new Date(now + 48 * 3_600_000).toISOString(),
      },
    },
  }

  const t = ((k: string) => {
    if (k === 'account.rename') return 'RENAME_LABEL_SENTINEL'
    if (k === 'account.renameTitle') return 'RENAME_TITLE_SENTINEL'
    if (k === 'account.reauth') return 'REAUTH_LABEL_SENTINEL'
    return k
  }) as never

  const edited: Array<string | null> = []
  const panel = AccountsPanel({
    t,
    pool: { accounts: [healthy], primaryAccountId: 'acc_primary' } as never,
    accounts: [healthy] as never,
    loadingAction: null,
    proxyInputs: {},
    setProxyInputs: () => {},
    editingProxyId: null,
    setEditingProxyId: () => {},
    aliasInputs: {},
    setAliasInputs: () => {},
    editingAliasId: null,
    setEditingAliasId: (id: string | null) => { edited.push(id) },
    expandedModels: {},
    toggleExpand: () => {},
    handlers: {
      beginReauth: async () => {},
      refreshQuota: async () => {},
        saveProxy: async () => {},
      saveAlias: async () => {},
      clearCooldown: async () => {},
    },
  })

  const tree = JSON.stringify(panel)
  assert.equal(tree.includes('RENAME_LABEL_SENTINEL'), false, 'no standalone Rename button may render')
  assert.ok(tree.includes('RENAME_TITLE_SENTINEL'), 'the alias span carries the rename hint as its tooltip')
  assert.ok(tree.includes('REAUTH_LABEL_SENTINEL'), 're-login must render on a healthy (non-authRequired) account')

  type El = { props?: { className?: string; onClick?: () => void; children?: unknown } }
  const findAlias = (node: unknown, depth = 0): El | null => {
    if (depth > 12 || node === null || typeof node !== 'object') return null
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findAlias(child, depth + 1)
        if (hit) return hit
      }
      return null
    }
    const el = node as El
    if (typeof el.props?.className === 'string' && el.props.className.includes('agy-card-alias')) return el
    return findAlias(el.props?.children, depth + 1)
  }

  const alias = findAlias(panel)
  assert.ok(alias, 'the account label must render as the inline-rename target')
  assert.equal(typeof alias.props?.onClick, 'function', 'the label must carry a click handler')
  alias.props!.onClick!()
  assert.deepEqual(edited, ['acc_healthy'], 'clicking the label opens that account\'s alias editor')
})

// Access-driven card body (upstream #249 + #251): a family the account cannot
// use has no bar and no expand entry, but a Gemini-only account keeps the
// toggle for its own per-model breakdown instead of losing it.
test('AccountsPanel shows only the quota families an account has access to', () => {
  const now = Date.now()
  const t = ((k: string) => k) as never
  const handlers = {
    moveAccount: async () => {},
    setActiveAccount: async () => {},
    beginReauth: async () => {},
    removeAccount: async () => {},
    toggleAccountEnabled: async () => {},
    refreshQuota: async () => {},
    warmupAccount: async () => {},
    saveProxy: async () => {},
    saveAlias: async () => {},
    clearCooldown: async () => {},
  } as never
  const render = (acc: Record<string, unknown>, expanded: boolean, models?: Array<{ id: string; name: string }>) =>
    JSON.stringify(AccountsPanel({
      t,
      pool: { accounts: [acc], primaryAccountId: acc.id } as never,
      accounts: [acc] as never,
      ...(models ? { accountModels: { [String(acc.id)]: models } as never } : {}),
      loadingAction: null,
      quotaRefreshing: [],
      proxyInputs: {},
      setProxyInputs: () => {},
      editingProxyId: null,
      setEditingProxyId: () => {},
      aliasInputs: {},
      setAliasInputs: () => {},
      editingAliasId: null,
      setEditingAliasId: () => {},
      expandedModels: expanded ? { [String(acc.id)]: true } : {},
      toggleExpand: () => {},
      handlers,
    }))

  const geminiOnly = {
    id: 'acc_gemini_only',
    alias: 'Gemini Only',
    dir: '/tmp/g',
    enabled: true,
    createdAt: 1,
    cooldowns: {},
    quotas: {
      google: { remainingFraction: 0.9, resetTime: new Date(now + 3_600_000).toISOString(), updatedAt: now },
    },
  }

  // No Claude / GPT-OSS access and nothing else to show: no expand entry at all.
  const emptyCollapsed = render(geminiOnly, false)
  assert.equal(emptyCollapsed.includes('account.expandOthers'), false, 'no Claude/GPT-OSS label without access')
  assert.equal(emptyCollapsed.includes('account.expandModels'), false, 'no expand entry when there is nothing to expand')
  const emptyExpanded = render(geminiOnly, true)
  assert.equal(emptyExpanded.includes('Claude'), false, 'no Claude bar without access')
  assert.equal(emptyExpanded.includes('GPT-OSS'), false, 'no GPT-OSS bar without access')

  // Gemini-only WITH discovered model details: keeps the toggle, relabelled.
  const catalog = [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }]
  const catalogCollapsed = render(geminiOnly, false, catalog)
  assert.equal(catalogCollapsed.includes('account.expandOthers'), false, 'must not mention Claude/GPT-OSS')
  assert.ok(catalogCollapsed.includes('account.expandModels'), 'keeps the toggle for model details')
  const catalogExpanded = render(geminiOnly, true, catalog)
  assert.ok(catalogExpanded.includes('account.collapseModels'), 'expanded label follows the same choice')
  assert.ok(catalogExpanded.includes('Gemini 4 Neon'), 'per-model details still render')
  assert.equal(catalogExpanded.includes('Claude'), false, 'still no Claude bar')

  // Claude only: the entry keeps its original wording, and only its own bar renders.
  const claudeOnly = {
    ...geminiOnly,
    id: 'acc_claude_only',
    quotas: {
      google: { remainingFraction: 0.9, updatedAt: now },
      anthropic: { remainingFraction: 0.75, updatedAt: now },
    },
  }
  assert.ok(render(claudeOnly, false).includes('account.expandOthers'), 'Claude access keeps the section')
  const claudeExpanded = render(claudeOnly, true)
  assert.ok(claudeExpanded.includes('Claude'), 'Claude bar renders')
  assert.equal(claudeExpanded.includes('GPT-OSS'), false, 'GPT-OSS bar stays hidden')

  // Both families: both bars.
  const both = {
    ...geminiOnly,
    id: 'acc_both',
    quotas: {
      google: { remainingFraction: 0.9, updatedAt: now },
      anthropic: { remainingFraction: 0.75, updatedAt: now },
      openai: { remainingFraction: 0.5, updatedAt: now },
    },
  }
  const bothExpanded = render(both, true)
  assert.ok(bothExpanded.includes('Claude'), 'Claude bar renders')
  assert.ok(bothExpanded.includes('GPT-OSS'), 'GPT-OSS bar renders')

  // Stale mirrored buckets and a leftover cooldown must not outvote the catalog.
  const staleRevoked = {
    ...both,
    id: 'acc_stale_revoked',
    cooldowns: { anthropic: { cooldownUntil: now + 3_600_000, reason: '429', consecutiveFailures: 1 } },
  }
  const revokedCatalog = [{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }]
  const revokedCollapsed = render(staleRevoked, false, revokedCatalog)
  assert.equal(revokedCollapsed.includes('account.expandOthers'), false, 'catalog without Claude/GPT-OSS wins over stale buckets')
  assert.ok(revokedCollapsed.includes('account.expandModels'), 'model details stay reachable')
  assert.equal(revokedCollapsed.includes('account.collapsedCoolingHint'), false, 'no cooling hint for a family the account cannot use')
  const revokedExpanded = render(staleRevoked, true, revokedCatalog)
  assert.ok(revokedExpanded.includes('Gemini 4 Hydrogen'), 'Gemini details render')
  assert.equal(revokedExpanded.includes('Claude'), false, 'stale Claude bar hidden')
  assert.equal(revokedExpanded.includes('GPT-OSS'), false, 'stale GPT-OSS bar hidden')

  // Catalog knows Claude but not GPT-OSS: the mirrored openai bucket does not win.
  const claudeCatalog = [
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  ]
  const claudeCatalogExpanded = render(both, true, claudeCatalog)
  assert.ok(claudeCatalogExpanded.includes('Claude'), 'Claude bar renders from catalog')
  assert.equal(claudeCatalogExpanded.includes('GPT-OSS'), false, 'GPT-OSS bar hidden when absent from catalog')
})
