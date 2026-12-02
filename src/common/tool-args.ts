// Normalization of the tool-call payloads agy records.
//
// agy serializes some tool arguments as a JSON string, sometimes double
// encoded (`"\"{...}\""`), and tool results as a `{ content: [...] }` envelope.
// The browser side renders those payloads into cards and the host side feeds
// them to the mirror executor, so both need the SAME unwrapping rules — a
// divergence shows up as a card whose body disagrees with what the model
// actually received.
//
// Pure string work: no disk, no clock, no service state, safe in both bundles
// (that is why it lives in `common/`).

/** Trimmed string; surrounding quotes (a double-encoded payload) are stripped. */
export function cleanString(val: unknown): string {
  if (typeof val !== 'string') return ''
  let s = val.trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim()
  }
  return s
}

/** An MCP meta-tool's inner `Arguments` payload as an object. */
export function parseInnerArgs(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw === 'string') {
    let s = raw.trim()
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      try {
        const unquoted = JSON.parse(s) as unknown
        if (typeof unquoted === 'string') s = unquoted.trim()
      } catch {
        // not a quoted payload; keep the raw text
      }
    }
    try {
      const parsed = JSON.parse(s) as unknown
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
      return { value: parsed }
    } catch {
      return { value: raw }
    }
  }
  return { value: raw }
}

/** Unwrap a `{ content: [{ type: 'text', text }] }` result envelope to its text. */
export function cleanResultText(text: string): string {
  const trimmed = text.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as { content?: unknown }
      if (Array.isArray(obj?.content)) {
        const parts: string[] = []
        for (const item of obj.content) {
          const blk = item as { type?: string; text?: unknown }
          if (blk?.type === 'text' && typeof blk.text === 'string') {
            parts.push(blk.text)
          }
        }
        if (parts.length > 0) return parts.join('\n')
      }
    } catch {
      // not JSON
    }
  }
  return text
}
