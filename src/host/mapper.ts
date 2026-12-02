// Facade for the event -> StreamChunk mapper. The implementation now lives in
// `src/provider/mapper/` (event mapping, tool-block assembly, usage/thought
// mapping); this module forwards the parts other modules and the tests still
// import (src/provider/span.ts among them).
export { EventMapper } from '../provider/mapper/event-mapper.ts'
export { ToolProjection } from '../provider/mapper/tool-projection.ts'
export {
  consumeToolBinding,
  expirePendingToolCalls,
  rememberToolCallId,
} from '../provider/mapper/tool-calls.ts'
export type { ToolCallState } from '../provider/mapper/tool-calls.ts'
export { usageFromRaw } from '../provider/mapper/usage.ts'
export { normalizeFileLinks, rewriteImageMarkdown, suffixDelta } from '../provider/mapper/text.ts'
