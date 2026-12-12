// Quota presentation: one family's windows (5-hour + weekly), the reset
// countdown formatter, and the two explanatory notes a card can carry
// ("quota unavailable", "model paused").
//
// Module-level so every surface that shows quota renders the SAME numbers from
// one implementation. Visuals are class-driven (`agy-bar`, `agy-fam`), so a
// future surface cannot drift by copying inline styles.

import { bindVerificationAccountHint } from '../../common/action-url.ts';
import { effectiveFamilyCooldown, modelFamilyOf, type ManagedAccount } from '../../common/pool-types.ts';
import { isFamilyCooling } from '../../common/quota-bench.ts';
import { computeQuotaPacing } from '../../common/quota-pacing.ts';
import type { AgyLocaleKey } from '../locales.ts';
import { h, useState } from '../react.ts';
import { agyGlyph } from '../agy-glyph.ts';
import { brandIcon, FAMILY_BRAND } from '../icons.ts';
import { Button } from '../ui/Button.ts';
import { Spinner } from '../ui/Spinner.ts';

export interface FamilyBarActions {
	isActive?: boolean;
	clearingCooldown?: boolean;
	onClearCooldown?: () => void;
}

type Translate = (key: AgyLocaleKey, vars?: Record<string, string | number>) => string;

/**
 * Reset timestamp as `16:30 · 2小时 12分钟` (or `12/5 14:18 · 3天` for a weekly
 * window). The absolute time answers "when", the countdown answers "how soon".
 */
export function formatQuotaWindow(t: (key: AgyLocaleKey) => string, resetTimeStr?: string): {
	resetText: string;
	/** resetTime exists but is already in the past (window has rolled over). */
	expired: boolean;
} {
	if (!resetTimeStr) return { resetText: '', expired: false };
	try {
		const d = new Date(resetTimeStr);
		const diffMs = d.getTime() - Date.now();
		// A stale (already passed) resetTime means the window has ROLLED OVER —
		// the backend keeps reporting the previous boundary once the quota is
		// back at 100%, and a countdown into the past would be nonsense. Hide
		// the time but tell the caller so it can say "已重置" instead of a
		// mysterious blank.
		if (Number.isNaN(d.getTime()) || diffMs <= 0) return { resetText: '', expired: true };

		const totalMins = Math.ceil(diffMs / 60000);
		const days = Math.floor(totalMins / 1440);
		const hours = Math.floor((totalMins % 1440) / 60);
		const mins = totalMins % 60;
		const isWeekly = days >= 1;

		const countdown = days > 0
			? `${days}${t('duration.day')} ${hours}${t('duration.hour')}`
			: hours > 0 ? `${hours}${t('duration.hour')} ${mins}${t('duration.minute')}` : `${mins}${t('duration.minute')}`;
		const hh = d.getHours().toString().padStart(2, '0');
		const mm = d.getMinutes().toString().padStart(2, '0');
		const resetText = isWeekly
			? `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm} · ${countdown}`
			: `${hh}:${mm} · ${countdown}`;

		return { resetText, expired: false };
	} catch {
		return { resetText: '', expired: true };
	}
}

/** Severity of a remaining fraction: plenty / caution / critical / unreported. */
function toneOf(pct: number): 'ok' | 'warn' | 'low' | 'none' {
	if (pct < 0) return 'none';
	if (pct <= 20) return 'low';
	if (pct <= 50) return 'warn';
	return 'ok';
}

const FIVE_H_MS = 5 * 3_600_000;
const SEVEN_D_MS = 7 * 24 * 3_600_000;

function describePacing(
	t: Translate,
	windowDurationMs: number,
	resetStr: string,
	rawFraction?: number,
	rawReset?: string,
): { tooltipText: string | undefined; showTimeMarker: boolean; markerLeftPct: number } {
	const pacing = typeof rawFraction === 'number' ? computeQuotaPacing(rawFraction, rawReset, windowDurationMs) : null;
	const paceLabel = pacing === null ? ''
		: pacing.status === 'surplus' ? t('quota.paceSurplus', { pct: Math.round(Math.abs(pacing.surplus) * 100) })
		: pacing.status === 'burning_fast' ? t('quota.paceFast', { pct: Math.round(Math.abs(pacing.surplus) * 100) })
		: pacing.status === 'on_track' ? t('quota.paceOnTrack')
		: pacing.status === 'unactivated' ? t('quota.unactivated')
		: '';
	const tooltipText = typeof rawFraction === 'number'
		? `${(rawFraction * 100).toFixed(1)}%${paceLabel ? ` · ${paceLabel}` : ''}${rawReset ? ` · reset: ${rawReset}` : ''}`
		: resetStr ? `↻ ${resetStr}` : undefined;
	const showTimeMarker = pacing !== null && (pacing.status === 'surplus' || pacing.status === 'on_track' || pacing.status === 'burning_fast');
	const markerLeftPct = showTimeMarker ? Math.max(2, Math.min(98, Math.round(pacing.timeRemainingFraction * 100))) : 0;
	return { tooltipText, showTimeMarker, markerLeftPct };
}

function renderBarRow(
	t: Translate,
	windowName: string,
	percent: number,
	resetNote: string,
	windowDurationMs: number,
	rawFraction?: number,
	rawReset?: string,
	isRefreshing = false,
): unknown {
	const tone = toneOf(percent);
	const { tooltipText, showTimeMarker, markerLeftPct } = describePacing(t, windowDurationMs, resetNote, rawFraction, rawReset);
	return h('div', {
		className: 'agy-bar',
		'data-busy': isRefreshing ? 'true' : 'false',
	},
		h('span', { className: 'agy-bar-label', title: windowName }, windowName),
		h('div', { className: 'agy-bar-track', title: tooltipText },
			h('div', {
				className: 'agy-bar-fill',
				'data-tone': tone,
				style: { width: `${percent < 0 ? 0 : percent}%` },
			}),
			showTimeMarker ? h('span', {
				className: 'agy-bar-marker',
				title: t('quota.timeMarkerTitle'),
				style: { left: `${markerLeftPct}%` },
			}) : null,
		),
		h('span', { className: 'agy-bar-pct', 'data-tone': tone, title: tooltipText }, percent < 0 ? '—' : `${percent}%`),
		h('span', { className: 'agy-bar-reset', title: resetNote || tooltipText }, resetNote),
	);
}

/** `18分钟` / `1小时 4分钟` — the remaining part of a family cooldown. */
function cooldownLeft(t: Translate, cooldownUntil: number, now: number): string {
	const mins = Math.max(1, Math.ceil((cooldownUntil - now) / 60_000));
	const hours = Math.floor(mins / 60);
	const rem = mins % 60;
	return hours > 0 ? `${hours}${t('duration.hour')} ${rem}${t('duration.minute')}` : `${mins}${t('duration.minute')}`;
}

function renderFamilyStatus(
	t: Translate,
	familyKey: 'google' | 'argon' | 'anthropic' | 'openai',
	acc: ManagedAccount,
	now: number,
	familyActions?: FamilyBarActions,
): unknown {
	const cooling = isFamilyCooling(acc, familyKey, now);
	if (cooling) {
		const cd = effectiveFamilyCooldown(acc, familyKey);
		const left = cd && cd.cooldownUntil > now ? cooldownLeft(t, cd.cooldownUntil, now) : '';
		const tip = cd && cd.cooldownUntil > now
			? `${cd.reason} · ${left}`
			: t('status.cooldown');
		return h('span', { className: 'agy-fam-note', 'data-tone': 'warn' },
			agyGlyph('alert', 11),
			h('span', { title: tip }, left === '' ? t('status.cooldown') : `${t('status.cooldown')} ${left}`),
			familyActions?.onClearCooldown ? h(Button, {
				variant: 'ghost',
				size: 'sm',
				title: tip,
				disabled: familyActions.clearingCooldown === true,
				onClick: familyActions.onClearCooldown,
			}, ...(familyActions.clearingCooldown === true ? [Spinner()] : []), t('account.clearCooldown')) : null,
		);
	}
	if (familyActions?.isActive) {
		return h('span', { className: 'agy-fam-note', 'data-tone': 'ok' }, t('status.inUse'));
	}
	return null;
}

/**
 * One family's quota block: brand mark, live family state, and the 5-hour /
 * weekly bars. A weekly-only family (free tier, dedicated Argon bucket) hides
 * the 5-hour row so the block mirrors the real quota structure.
 */
export function renderFamilyQuotaBar(
	t: Translate,
	label: string,
	familyKey: 'google' | 'argon' | 'anthropic' | 'openai',
	acc: ManagedAccount,
	isRefreshing = false,
	familyActions?: FamilyBarActions,
): unknown {
	const info = acc.quotas[familyKey];
	const now = Date.now();

	const has5h = typeof info?.remainingFraction === 'number' && Number.isFinite(info.remainingFraction);
	const pct5h = has5h ? Math.max(0, Math.min(100, Math.round(info!.remainingFraction! * 100))) : -1;
	const w5h = formatQuotaWindow(t, info?.resetTime);

	const hasWeekly = typeof info?.weeklyFraction === 'number' && Number.isFinite(info.weeklyFraction);
	const pctWeekly = hasWeekly ? Math.max(0, Math.min(100, Math.round(info!.weeklyFraction! * 100))) : -1;
	const wWeekly = formatQuotaWindow(t, info?.weeklyResetTime);

	const note5h = w5h.resetText ? w5h.resetText : staleResetNote(t, w5h.expired, has5h, pct5h, info?.updatedAt);
	const noteWeekly = wWeekly.resetText ? wWeekly.resetText : staleResetNote(t, wWeekly.expired, hasWeekly, pctWeekly, info?.updatedAt);

	const status = renderFamilyStatus(t, familyKey, acc, now, familyActions);
	return h('div', { className: 'agy-fam' },
		h('div', { className: 'agy-fam-head' },
			h('span', { className: 'agy-fam-name' }, brandIcon(FAMILY_BRAND[familyKey], 12), h('span', null, label)),
			status,
		),
		(has5h || (!hasWeekly && familyKey !== 'argon'))
			? renderBarRow(t, t('quota.fiveHour'), pct5h, note5h, FIVE_H_MS, info?.remainingFraction, info?.resetTime, isRefreshing)
			: null,
		renderBarRow(t, t('quota.weekly'), pctWeekly, noteWeekly, SEVEN_D_MS, info?.weeklyFraction, info?.weeklyResetTime, isRefreshing),
		renderModelPauses(t, familyKey, acc, now),
	);
}

/**
 * Model buckets paused while the family stays healthy — the image model is the
 * common case (`gemini-3.1-flash-image`). Shown under the family bars so
 * "76% but the image model is out" is legible instead of invisible.
 */
function renderModelPauses(t: Translate, familyKey: 'google' | 'argon' | 'anthropic' | 'openai', acc: ManagedAccount, now: number): unknown {
	const paused = Object.entries(acc.modelCooldowns ?? {})
		// A model bucket belongs to ONE family; a cooldown must not be echoed under
		// every family block of the same account.
		.filter(([model, cd]) => cd.cooldownUntil > now && modelFamilyOf(model) === familyKey)
		.sort(([a], [b]) => a.localeCompare(b));
	if (paused.length === 0) return null;
	const label = paused
		.map(([model, cd]) => `${model} → ${new Date(cd.cooldownUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`)
		.join(' · ');
	return h('div', { className: 'agy-fam-foot' }, `${t('quota.modelPaused')}: ${label}`);
}

/**
 * Note for a quota row whose reset boundary is ALREADY IN THE PAST.
 *
 * A passed boundary means the window rolled over, so the stored fraction
 * describes the PREVIOUS window, not the current one. At 100% that is exactly
 * "reset · available". Below 100% the row must not read as a live figure.
 */
function staleResetNote(
	t: Translate,
	expired: boolean,
	hasValue: boolean,
	percent: number,
	updatedAt?: number,
): string {
	if (!expired || !hasValue) return '';
	if (percent >= 100) return t('quota.windowReset');
	return typeof updatedAt === 'number' && updatedAt > 0
		? t('quota.windowResetStale', { time: formatSnapshotStamp(updatedAt) })
		: '';
}

/** Short absolute stamp for "this data is from …" notes (past tense). */
function formatSnapshotStamp(ms: number): string {
	const d = new Date(ms);
	const hh = d.getHours().toString().padStart(2, '0');
	const mm = d.getMinutes().toString().padStart(2, '0');
	return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function CopyVerifyLinkButton(props: { t: Translate; url: string }): unknown {
	const { t, url } = props;
	const [copied, setCopied] = useState(false);
	const copy = () => {
		const clip = (globalThis as { navigator?: { clipboard?: { writeText(text: string): Promise<void> } } }).navigator?.clipboard;
		if (!clip) return;
		void clip.writeText(url).then(() => {
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		}).catch(() => undefined);
	};
	return h('button', {
		type: 'button',
		onClick: copy,
		title: t('quota.copyVerifyLink'),
		style: {
			background: 'transparent',
			border: '1px solid currentColor',
			borderRadius: '4px',
			color: 'inherit',
			cursor: 'pointer',
			fontSize: '11px',
			fontWeight: 600,
			lineHeight: 1.2,
			marginLeft: '6px',
			padding: '1px 6px',
		},
	}, copied ? t('quota.verifyLinkCopied') : t('quota.copyVerifyLink'));
}

/**
 * One note for an account whose last refresh produced no authoritative
 * snapshot.
 *
 * WHY: `buildFamilyQuotas` deliberately keeps the previous complete value when
 * the summary failed — a partial fallback must never overwrite good data — so a
 * refused account would otherwise render yesterday's percentages with nothing
 * to say they are old. The numbers stay honest; the freshness does not get to
 * hide.
 */
export function renderQuotaUnavailableNote(t: Translate, acc: ManagedAccount): unknown {
	const state = acc.quotaUnavailable;
	if (!state) return null;
	const stamps = Object.values(acc.quotas).map((q) => q?.updatedAt ?? 0).filter((ts) => ts > 0);
	const oldest = stamps.length > 0 ? Math.min(...stamps) : 0;
	// `no_summary_access` only DESCRIBES a free-tier shape when the account has no
	// 5-hour window at all. A paid account that already reported one is being
	// refused transiently; calling it "free-tier" would contradict its own Pro
	// tag and 5h bar in the SAME card.
	//
	// The 5h reading only counts as evidence while it is NEWER than the refusal:
	// a 5h bar frozen from before the account was refused says nothing about the
	// plan it has NOW.
	const has5hEvidence = Object.values(acc.quotas).some(
		(q) => typeof q?.remainingFraction === 'number' && (q?.updatedAt ?? 0) > state.since,
	);
	const reasonKey = state.reason === 'no_summary_access' && has5hEvidence
		? 'quota.unavailable.no_summary_access_paid'
		: `quota.unavailable.${state.reason}`;
	const reason = t(reasonKey as AgyLocaleKey);
	const isCritical = state.reason === 'validation_required' || state.reason === 'tos_violation';
	const rawActionUrl = typeof state.actionUrl === 'string' && state.actionUrl.startsWith('https://') ? state.actionUrl : undefined;
	const actionUrl = rawActionUrl ? bindVerificationAccountHint(rawActionUrl, acc.email) : undefined;
	return h('div', {
		key: 'agy-quota-unavailable',
		className: 'agy-note',
		'data-tone': isCritical ? 'danger' : 'warn',
	},
		h('span', { className: 'agy-note-icon' }, agyGlyph('alert', 12)),
		h('div', { className: 'agy-note-body' },
			`${t('quota.unavailableTitle')} · ${reason}`,
			actionUrl
				? h('a', {
					href: actionUrl,
					target: '_blank',
					rel: 'noopener noreferrer',
					style: { marginLeft: '6px' },
				}, t('quota.verifyNow'))
				: null,
			actionUrl
				? h(CopyVerifyLinkButton, { t, url: actionUrl })
				: null,
			oldest > 0
				? h('span', { style: { marginLeft: '2px' } }, t('quota.unavailableSince', { time: formatSnapshotStamp(oldest) }))
				: null,
		),
	);
}
