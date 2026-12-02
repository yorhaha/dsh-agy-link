// Recorded-tool argument reading and normalization helpers.
//
// MOVED VERBATIM from src/host/mirror-tool.ts (Phase 5h). agy serializes some
// tool args as a JSON string and MCP tools arrive wrapped; every helper here
// normalizes those shapes for the cards and the executor.
//
// The payload normalizers themselves live in `common/tool-args.ts` because the
// browser renders the same recorded payloads into cards.
import { cleanString, parseInnerArgs } from '../../common/tool-args.ts'

export interface UnwrappedToolCall {
  tool: string
  input: Record<string, unknown>
  server?: string
  isMcp: boolean
}

/** agy serializes some tool args as a JSON string; presenters get an object. */
export function toolInput(args: { input?: unknown }): Record<string, unknown> {
  const raw = args.input
  if (raw === undefined || raw === null) return {}
  if (typeof raw === 'object') return raw as Record<string, unknown>
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : { value: parsed }
    } catch {
      return { value: raw }
    }
  }
  return { value: raw }
}

export function unwrapMcpTool(toolName: string, rawArgs: unknown): UnwrappedToolCall {
  const input = toolInput({ input: rawArgs })
  const isMetaMcp = /^(call_mcp_tool|callMcpTool|call_mcp|mcp_call)$/i.test(toolName)
  if (isMetaMcp) {
    const server = cleanString(pick(input, 'ServerName', 'server_name', 'serverName', 'server'))
    const innerTool = cleanString(pick(input, 'ToolName', 'tool_name', 'toolName', 'name', 'tool'))
    const rawInner = input.Arguments ?? input.arguments ?? input.args ?? input.parameters ?? input.params ?? input.input
    const innerInput = parseInnerArgs(rawInner)
    if (innerTool !== '') {
      return {
        tool: innerTool,
        input: innerInput,
        ...(server !== '' ? { server } : {}),
        isMcp: true,
      }
    }
  }

  // agy 1.5.x registers `alwaysLoad` bridged tools as DIRECT-call names with a
  // SINGLE underscore: `mcp_dsh-tools-<port>_<tool>` (issue #200). Unwrapped,
  // the tool keeps its real name (so todo_write / progress_update projections
  // match) and the server stays identifiable without the random port leaking
  // into mirrored step titles.
  const bridge = /^mcp_(dsh-tools(?:-\d+)?)_(.+)$/.exec(toolName)
  if (bridge !== null) {
    return { tool: bridge[2]!, input, server: bridge[1]!, isMcp: true }
  }

  if (toolName.startsWith('mcp__')) {
    const parts = toolName.slice(5).split('__')
    if (parts.length >= 2) {
      const server = parts[0]
      const innerTool = parts.slice(1).join('__')
      return { tool: innerTool, input, ...(server ? { server } : {}), isMcp: true }
    }
  }

  return { tool: toolName, input, isMcp: false }
}

/**
 * agy serializes tool args with PascalCase keys (CommandLine, AbsolutePath,
 * SearchDirectory, TargetFile, TargetContent, ReplacementContent, CodeContent…);
 * pick() accepts all casing spellings so cards always read the real field
 * instead of falling back to raw JSON.
 */
export function pick(input: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = input[k]
    if (typeof v === 'string') return v
    if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  }
  return undefined
}

export function resultText(content: unknown): string {
  const parts: string[] = []
  for (const b of Array.isArray(content) ? content : []) {
    const blk = b as { type?: string; text?: unknown }
    if (blk && blk.type === 'text' && typeof blk.text === 'string') parts.push(blk.text)
  }
  return parts.join('\n')
}

export function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) + '… (+' + (s.length - max) + ' chars)' : s
}