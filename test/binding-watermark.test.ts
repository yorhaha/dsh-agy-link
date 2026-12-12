// The session binding's `lastMessageCount` is a HIGH-WATER mark for one agy
// conversation (#273).
//
// Two ways it used to be lowered, both fixed here:
//   1. an auxiliary call (session-title / compaction / review / image) shares the
//      main sessionId but carries fewer messages. It is a non-persisting call,
//      yet binding resolution read the main binding anyway — slicing the aux
//      prompt to a delta AND writing the smaller count back;
//   2. a persisting turn whose message list shrank because the host pruned
//      telemetry looked like a compaction and lowered the mark.
//
// Once lowered, the compaction heuristic in prompt.ts can never trip again, so
// an oversized conversation is resumed forever and 403s on every turn.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Message } from '@deepseek-ai/dsh-llm'
import { defaultConfig, type PluginConfig } from '../src/common/types.ts'
import { RunRecording } from '../src/host/recording.ts'
import { SessionStore } from '../src/host/sessions.ts'
import { finalizeAttempt } from '../src/provider/finalize.ts'
import { buildPromptPlan, type PromptPlanDeps } from '../src/provider/prompt.ts'
import { purposePolicy } from '../src/provider/purpose-policy.ts'
import type { CallContext } from '../src/provider/call-context.ts'

const MODEL = 'gemini-4-neon-high'

function msg(role: 'user' | 'assistant', text: string): Message {
  return { role, content: [{ type: 'text', text }] } as unknown as Message
}

function callCtx(purpose: CallContext['purpose'], sessionKey: string, cfg: PluginConfig): CallContext {
  const isTitle = purpose === 'session-title'
  const isCompaction = purpose === 'compaction'
  return {
    cfg,
    bin: 'agy',
    purpose,
    sessionKey,
    workspaceRoot: '/tmp',
    neutralAuxWorkspace: purpose !== 'chat',
    permissionMode: 'auto',
    isCodeMode: purpose === 'chat',
    hasToolSupport: purpose === 'chat',
    isAux: purpose !== 'chat',
    isCompaction,
    isTitle,
    isReview: false,
    isImage: false,
    isCustomAux: false,
  }
}

function planDeps(store: SessionStore): PromptPlanDeps {
  return {
    store,
    getActiveRun: () => undefined,
    recentlyCompactedSessions: new Map<string, number>(),
    deliverContext: async (digest: string) => digest,
  }
}

async function withTempHome<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'agy-watermark-'))
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    return await fn(dir)
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a title call neither adopts nor lowers the main session watermark', async () => {
  await withTempHome(async (dir) => {
    const cfg = defaultConfig()
    const store = new SessionStore(join(dir, 'sessions.json'))
    store.set('sess-1:acc-a', {
      conversationId: 'conv-main',
      lastMessageCount: 40,
      updatedAt: 1,
      model: MODEL,
    })
    const ctx = callCtx('session-title', 'sess-1', cfg)
    const plan = await buildPromptPlan({
      options: { messages: [msg('user', 'name this conversation')], sessionId: 'sess-1' } as never,
      cfg,
      ctx,
      policy: purposePolicy(ctx),
      account: { id: 'acc-a' } as never,
      model: MODEL,
      activeModel: MODEL,
      deps: planDeps(store),
    })

    assert.equal(plan.binding, undefined, 'a non-persisting call must not adopt the main agy conversation')
    const stored = store.get('sess-1:acc-a')
    assert.equal(stored?.conversationId, 'conv-main', 'the main conversation id must survive the title call')
    assert.equal(stored?.lastMessageCount, 40, 'the title call must not shrink the main watermark')
  })
})

test('a one-shot user-only history that borrowed the sessionId is not a compaction', async () => {
  await withTempHome(async (dir) => {
    const cfg = defaultConfig()
    const store = new SessionStore(join(dir, 'sessions.json'))
    store.set('sess-shot:acc-a', {
      conversationId: 'conv-deep',
      lastMessageCount: 40,
      updatedAt: 1,
      model: MODEL,
    })
    const ctx = callCtx('chat', 'sess-shot', cfg)
    const plan = await buildPromptPlan({
      // One hand-built user message against a binding that recorded far more: a
      // third-party one-shot, not a compacted conversation.
      options: { messages: [msg('user', 'write a commit message for these changes')], sessionId: 'sess-shot' } as never,
      cfg,
      ctx,
      policy: purposePolicy(ctx),
      account: { id: 'acc-a' } as never,
      model: MODEL,
      activeModel: MODEL,
      deps: planDeps(store),
    })

    assert.equal(plan.compactionNotice, undefined, 'a borrowed sessionId must not paint a compaction card')
    assert.equal(store.get('sess-shot:acc-a')?.conversationId, 'conv-deep', 'the binding must survive')
    assert.equal(store.get('sess-shot:acc-a')?.lastMessageCount, 40)
    assert.ok(plan.prompt.includes('write a commit message for these changes'))
  })
})

test('a persisting turn whose pruned history is shorter keeps the high-water mark', async () => {
  await withTempHome(async (dir) => {
    const cfg = defaultConfig()
    const store = new SessionStore(join(dir, 'sessions.json'))
    store.set('sess-2:acc-a', {
      conversationId: 'conv-2',
      lastMessageCount: 6,
      updatedAt: 1,
      model: MODEL,
    })
    const ctx = callCtx('chat', 'sess-2', cfg)
    const messages = [
      msg('user', 'one'),
      msg('assistant', 'two'),
      msg('user', 'three'),
      msg('assistant', 'four'),
      msg('user', 'five'),
    ]
    await buildPromptPlan({
      options: { messages, sessionId: 'sess-2' } as never,
      cfg,
      ctx,
      policy: purposePolicy(ctx),
      account: { id: 'acc-a' } as never,
      model: MODEL,
      activeModel: MODEL,
      deps: planDeps(store),
    })

    assert.equal(
      store.get('sess-2:acc-a')?.lastMessageCount,
      6,
      'a shrink that is not a compaction must not lower the mark',
    )
  })
})

test('finalize keeps the mark for the same conversation instead of writing a shorter turn', async () => {
  await withTempHome(async (dir) => {
    const store = new SessionStore(join(dir, 'sessions.json'))
    const binding = { conversationId: 'conv-3', lastMessageCount: 6, updatedAt: 1, model: MODEL }
    store.set('sess-3:acc-a', binding)
    await finalizeAttempt({
      rec: new RunRecording('r-wm'),
      outcome: { code: 0, signal: null, timedOut: false, aborted: false, capped: false, stdout: '', stderrTail: '', durationMs: 10 },
      store,
      family: 'google' as const,
      persistBinding: true,
      sessionAccountKey: 'sess-3:acc-a',
      conversationId: 'conv-3',
      binding,
      cwd: dir,
      messages: [msg('user', 'a'), msg('assistant', 'b'), msg('user', 'c')],
      model: MODEL,
      activeModel: MODEL,
      superseded: false,
      newlySentImageIds: [],
      rawErrText: '',
      runLogText: '',
      silentTimeout: false,
      sessionKey: 'sess-3',
      clearNetworkStreak: () => {},
      dropFailoverBudget: () => {},
      clearRateLimitFailover: () => {},
      sharesSingleEgress: () => false,
      failure: null,
    })

    assert.equal(store.get('sess-3:acc-a')?.lastMessageCount, 6, 'watermark must not drop for the same conversation')
    assert.equal(store.get('sess-3:acc-a')?.conversationId, 'conv-3')
  })
})
