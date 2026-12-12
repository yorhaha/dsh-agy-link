// Strict line-anchored parser for agy background task handoff banners
// (upstream v0.6.140). Unanchored prose or file-search outputs mentioning
// "running as a background task" must never arm the background wakeup watcher.

export interface ParsedBackgroundHandoff {
  taskId?: string
  conversationId?: string
}

const ANCHORED_HANDOFF_RE =
  /^(?:(?:(?:this|the)\s+)?command\s+(?:is\s+(?:still\s+)?)?running\s+as\s+a\s+background\s+task(?:\b|$)|running\s+as\s+a\s+background\s+task(?:\b|$)|(?:started\s+)?(?:a\s+)?background\s+task(?:\s+started)?(?:\s+with\s+task\s*id\s*:|\s*:\s*task-\d+|\s*\(task-\d+\)))/i
const TASK_ID_RE = /\b(task-\d+)\b/i
const INLINE_CONVERSATION_RE = /\b(?:conversation[_ ]?id|cid)\s*[:=]\s*([a-z0-9-]{8,})\b/i
const LINE_CONVERSATION_RE = /^(?:conversation[_ ]?id|cid)\s*[:=]\s*([a-z0-9-]{8,})$/i

/**
 * Parse a line-anchored background handoff notice from a background tool's output.
 * Returns `null` if no anchored handoff line is present.
 */
export function parseBackgroundHandoff(output: string): ParsedBackgroundHandoff | null {
  if (!output) return null
  const lines = output.split(/\r?\n/)
  let handoffLine: string | undefined
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line === '') continue
    if (ANCHORED_HANDOFF_RE.test(line)) {
      handoffLine = line
      break
    }
  }
  if (handoffLine === undefined) return null
  const taskMatch = TASK_ID_RE.exec(handoffLine)
  let conversationId = INLINE_CONVERSATION_RE.exec(handoffLine)?.[1]
  if (conversationId === undefined) {
    for (const rawLine of lines) {
      const m = LINE_CONVERSATION_RE.exec(rawLine.trim())
      if (m?.[1]) {
        conversationId = m[1]
        break
      }
    }
  }
  return {
    ...(taskMatch?.[1] ? { taskId: taskMatch[1] } : {}),
    ...(conversationId ? { conversationId } : {}),
  }
}
