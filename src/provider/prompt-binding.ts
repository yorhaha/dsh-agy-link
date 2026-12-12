// Binding resolution, compaction detection, and watermark tracking (issue #273 / #275 / #286).
import type { Message } from '@deepseek-ai/dsh-llm'
import type { CompactionNotice } from '../common/compaction.ts'
import type { ManagedAccount } from '../common/pool-types.ts'
import type { PluginConfig } from '../common/types.ts'
import { resolveModelSlug } from '../host/models.ts'
import type { SessionBinding, SessionStore } from '../host/sessions.ts'
import type { CallContext } from './call-context.ts'
import { textOf } from './prompt-text.ts'

export interface ActiveRunView {
  isSettled: boolean
  conversationId: string | null
  accountHome?: string
}

export interface BindingResolveDeps {
  store: SessionStore
  getActiveRun: (sessionKey: string) => ActiveRunView | undefined
  recentlyCompactedSessions: Map<string, number>
}

export interface ResolveBindingInput {
  cfg: PluginConfig
  ctx: CallContext
  account: ManagedAccount | undefined
  activeModel: string
  currentModel: string
  persistBinding: boolean
  bindingKey: string
  sessionAccountKey: string
  messages: readonly Message[]
  lastAssistantIdx: number
  deps: BindingResolveDeps
}

const COMPACTION_ARTIFACT_RE = /<compacted-summary>|compact-checkpoint/i

export interface CompactionSurface {
  /** Total characters of every message text DSH handed us this turn. */
  chars: number
  /** Identity of the newest compaction artifact, when the list carries one. */
  key?: string
}

/**
 * The two shape-independent compaction signals (issue #286).
 * `chars` catches DSH pruning tool results in place; `key` catches a small
 * compaction that replaces one summary and drops a couple of nodes.
 */
export function compactionSurface(messages: readonly Message[]): CompactionSurface {
  let chars = 0
  let key: string | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (!m) continue
    const text = textOf(m)
    chars += text.length
    if (key === undefined && COMPACTION_ARTIFACT_RE.test(text)) {
      const id = (m as { id?: unknown }).id
      key = `${typeof id === 'string' ? id : '#' + i}:${text.length}`
    }
  }
  return { chars, ...(key === undefined ? {} : { key }) }
}

/**
 * A count drop is only one of three shapes a compaction takes (issue #286):
 *  - the artifact identity rotated,
 *  - the surface shrank materially (>= 4000 baseline, >= 400 drop, > 8% shrink),
 *  - or the message list itself dropped.
 * Legacy bindings carry neither new watermark and are adopted rather than reset.
 */
export function detectCompaction(binding: SessionBinding, messages: readonly Message[]): boolean {
  const surface = compactionSurface(messages)
  if (binding.lastCompactionKey !== undefined && surface.key !== undefined &&
    binding.lastCompactionKey !== surface.key) return true
  const before = binding.lastSurfaceChars
  // Below this floor a percentage is meaningless (keeps issue #273 small-fixture invariant).
  if (typeof before === 'number' && before >= 4_000 && before - surface.chars >= 400 &&
    surface.chars < before * 0.92) return true
  return (messages.length <= 4 && binding.lastMessageCount >= 5) ||
    (binding.lastMessageCount > 10 && messages.length < Math.floor(binding.lastMessageCount * 0.8)) ||
    (binding.lastMessageCount <= 10 && messages.length < binding.lastMessageCount - 2)
}

/** Watermarks a binding writer must persist for `detectCompaction` on the next turn (#286). */
export function bindingWatermarks(
  messages: readonly Message[],
  binding: SessionBinding | undefined,
): Pick<SessionBinding, 'lastSurfaceChars' | 'lastCompactionKey'> {
  const surface = compactionSurface(messages)
  const key = surface.key ?? binding?.lastCompactionKey
  return {
    lastSurfaceChars: surface.chars,
    ...(key === undefined ? {} : { lastCompactionKey: key }),
  }
}

/**
 * Evidence that the history was really compacted: a non-user message or an
 * explicit `<compacted-summary>` / `compact-checkpoint` artifact. A list of only
 * user messages is a one-shot borrowing `sessionId` (#275).
 */
export function hasCompactionArtifact(messages: readonly Message[]): boolean {
  return messages.some((m) => {
    const role = (m as { role?: string }).role
    return (role !== undefined && role !== 'user') || COMPACTION_ARTIFACT_RE.test(textOf(m))
  })
}

function buildCompactionNotice(binding: SessionBinding, messages: readonly Message[]): CompactionNotice {
  const beforeTokens = typeof binding.lastInputTokens === 'number' && binding.lastInputTokens > 0
    ? binding.lastInputTokens
    : Math.round(binding.lastMessageCount * 750)
  const items = Math.max(1, binding.lastMessageCount - messages.length)
  let extractedSummary: string | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (!msg) continue
    const m = /<compacted-summary>([\s\S]*?)<\/compacted-summary>/i.exec(textOf(msg))
    if (m?.[1]) {
      extractedSummary = m[1].trim()
      break
    }
  }
  return { beforeTokens, afterTokens: 0, items, ...(extractedSummary ? { summary: extractedSummary } : {}) }
}

/**
 * Look up (or adopt) the agy conversation binding for this session, then apply
 * model-switch and compaction invalidation.
 */
export function resolvePromptBinding(input: ResolveBindingInput): {
  binding: SessionBinding | undefined
  compactionNotice: CompactionNotice | undefined
} {
  const { cfg, ctx, account, activeModel, currentModel, persistBinding, bindingKey, sessionAccountKey, messages, lastAssistantIdx, deps } = input
  const { sessionKey, isAux } = ctx
  if (!persistBinding) return { binding: undefined, compactionNotice: undefined }

  let binding = sessionAccountKey !== '' ? deps.store.get(sessionAccountKey) : undefined
  if (binding === undefined && bindingKey !== '') {
    binding = deps.store.get(bindingKey)
    if (binding === undefined && account === undefined) {
      for (const [k, b] of Object.entries(deps.store.all())) {
        if (k.startsWith(`${bindingKey}:`)) { binding = b; break }
      }
    }
  }
  if (binding === undefined && !isAux && sessionKey !== '') {
    const live = deps.getActiveRun(sessionKey)
    const liveCid = live !== undefined && !live.isSettled && (live.accountHome ?? '') === (account?.dir ?? '')
      ? live.conversationId
      : null
    if (liveCid) {
      binding = {
        conversationId: liveCid,
        lastMessageCount: Math.max(0, lastAssistantIdx + 1),
        updatedAt: Date.now(),
        model: activeModel === '' ? cfg.defaultModel : activeModel,
      }
    }
  }
  if (binding !== undefined && binding.model && resolveModelSlug(binding.model) !== resolveModelSlug(currentModel)) {
    if (sessionAccountKey !== '') deps.store.delete(sessionAccountKey)
    binding = undefined
  }
  const lastCompactedAt = sessionKey ? deps.recentlyCompactedSessions.get(sessionKey) : undefined
  const now = Date.now()
  const isCompacted = binding !== undefined && hasCompactionArtifact(messages)
    && (!lastCompactedAt || now - lastCompactedAt > 60_000)
    && detectCompaction(binding, messages)
  let compactionNotice: CompactionNotice | undefined
  if (binding !== undefined && isCompacted) {
    compactionNotice = buildCompactionNotice(binding, messages)
    if (sessionKey) {
      deps.recentlyCompactedSessions.set(sessionKey, now)
      if (deps.recentlyCompactedSessions.size > 200) {
        for (const [k, t] of deps.recentlyCompactedSessions) if (now - t > 120_000) deps.recentlyCompactedSessions.delete(k)
      }
      for (const k of Object.keys(deps.store.all())) {
        if (k === sessionKey || k.startsWith(sessionKey + ':')) deps.store.delete(k)
      }
    } else if (sessionAccountKey !== '') {
      deps.store.delete(sessionAccountKey)
    }
    binding = undefined
  }
  return { binding, compactionNotice }
}
