// The decision to repair a turn that stopped on an in-progress announcement.
//
// Split out of watcher.ts to keep both files inside the module size budget: the
// watcher owns timers and transport, this owns one policy.
//
// Observed 2026-11-23 00:46 (`session-e778203d`): agy answered
// "正在运行 Windows Vulkan RTX 2080 Ti 实机多场景截帧…，完成后立即审图与精修。"
// and finished the turn with `stop`. Nothing was left running — no live tool
// step, no background task, no timer — so every existing wake path stayed
// silent and the session sat idle for 16 hours. The user's next message was
// literally "好了吗".
//
// Contract: at most one nudge per turn generation, at most three per session,
// only when the turn had already executed tools, and only when nothing is
// actually outstanding (a real background task belongs to the wake path).
import {
  buildAnnouncementNudgeText,
  finalAssistantText,
  hasToolActivity,
  isInProgressAnnouncement,
} from '../../common/announcement.ts'
import type { BackgroundAttemptSettledInfo } from '../../common/background-types.ts'
import { extractAttemptBackgroundSignals } from './schedule-parse.ts'
import { hasStandingBackgroundWork, type SessionWatchState } from './watch-state.ts'

export interface AnnouncementNudgeLimits {
  /** The plugin is switched off: nothing may wake a session. */
  readonly disabled: boolean
  /** The session was archived or superseded, or the attempt failed. */
  readonly ineligible: boolean
  /** Lifetime cap per session. */
  readonly perSessionLimit: number
  /** Nudges already spent process-wide. */
  readonly nudgesSoFar: number
  readonly maxNudges: number
}

/**
 * The text to nudge with, or null when this turn is not a stopped announcement
 * worth continuing. The caller owns the counters and the timer.
 */
export function planAnnouncementNudge(
  st: SessionWatchState,
  info: BackgroundAttemptSettledInfo,
  limits: AnnouncementNudgeLimits,
): string | null {
  if (limits.disabled || limits.ineligible) return null
  if (info.superseded || info.failure !== null) return null
  if (st.announcementNudges >= limits.perSessionLimit) return null
  if (limits.nudgesSoFar >= limits.maxNudges) return null
  if (st.announcementTurn === st.generation) return null

  const text = finalAssistantText(info.recording)
  if (!isInProgressAnnouncement(text)) return null
  if (!hasToolActivity(info.recording)) return null

  // Something really is still running: the background wake path owns that
  // turn, and a second continuation here would double-drive the same work.
  const signals = extractAttemptBackgroundSignals(info.recording, Date.now(), info.conversationId)
  if (signals.backgroundTools.length > 0 || signals.schedules.length > 0) return null
  if (info.transport === 'acp' && signals.recurringCrons.length > 0) return null
  if (st.acpOutstanding.size > 0 || hasStandingBackgroundWork(st)) return null

  return buildAnnouncementNudgeText(text)
}
