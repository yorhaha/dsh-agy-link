// What a purpose is allowed to do. Keeping this as data (instead of five
// booleans spread through streamAttempt) is what makes a new purpose a
// one-line addition rather than a five-site edit.
import type { CallContext } from './call-context.ts'

export interface PurposePolicy {
  readonly aux: boolean
  /** Aux background helpers pin effort to 'low'; user-invoked routes do not. */
  readonly pinLowEffort: boolean
  /** Mirror agy tool steps as native DSH tool cards. */
  readonly mirrorTools: boolean
  persistBinding(): boolean
}

const BACKGROUND: PurposePolicy = {
  aux: true,
  pinLowEffort: true,
  mirrorTools: false,
  persistBinding: () => false,
}

const CHAT: PurposePolicy = {
  aux: false,
  pinLowEffort: false,
  mirrorTools: true,
  persistBinding: () => true,
}

const IMAGE: PurposePolicy = {
  aux: true,
  pinLowEffort: false,
  mirrorTools: false,
  persistBinding: () => false,
}

/**
 * A purpose the host declared but this adapter has no dedicated behaviour for
 * (e.g. dsh-timeline's `'timeline-report'`). Background work: no tool cards,
 * no conversation binding, keeps caller reasoning effort (issue #262).
 */
const HOST_AUX: PurposePolicy = {
  aux: true,
  pinLowEffort: false,
  mirrorTools: false,
  persistBinding: () => false,
}

const BY_PURPOSE = new Map<string, PurposePolicy>([
  ['chat', CHAT],
  ['compaction', BACKGROUND],
  ['session-title', BACKGROUND],
  ['image', IMAGE],
])

export function purposePolicy(ctx: Pick<CallContext, 'purpose' | 'isReview'>): PurposePolicy {
  // A review call is a host system-prompt probe, not a chat turn: it must not
  // mirror tools or persist a conversation binding.
  return ctx.isReview ? BACKGROUND : BY_PURPOSE.get(ctx.purpose) ?? HOST_AUX
}
