// Header toolbar contribution: agy's live subagent pill, and nothing else.
//
// The slot also carried the Antigravity status badge (account alias, the
// family-correct quota percentage, and the click target that hosted the console
// dialog, plus its `showHeaderBadge` visibility switch). That surface is gone:
// the header is a conversation toolbar again, and the console is reached from
// the sidebar panel (`sidebar.panellist`, id `agy-link`).
import { h } from '../react.ts';
import { useAgyStatus } from '../status.ts';
import { useAgyTranslation, type LocaleLike } from '../hooks/useTranslation.ts';
import { SubagentControl, type SubagentItem } from './SubagentPanel.ts';

/** One session's live agy subagents, as `/status` publishes them. */
interface SubagentSnapshot {
	session: string
	total: number
	running: number
	items: readonly SubagentItem[]
}

export function createHeaderActions(locale: LocaleLike): (props?: unknown) => unknown {
	return function AgyHeaderActions(props?: unknown): unknown {
		const t = useAgyTranslation(locale);
		const { status } = useAgyStatus();
		const sessionId = (props as { sessionId?: string } | undefined)?.sessionId ?? '';
		const snapshots = (status as { subagents?: readonly SubagentSnapshot[] } | null)?.subagents ?? [];
		// Only THIS session's subagents: the payload aggregates every session that
		// has an agy run in flight.
		const mine = sessionId === '' ? undefined : snapshots.find((s) => s.session === sessionId);
		return h(SubagentControl, { t, items: mine?.items ?? [] });
	};
}
