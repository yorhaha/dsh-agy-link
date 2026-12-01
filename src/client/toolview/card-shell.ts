// Shared shell for the tool rows that speak the agy card vocabulary.
//
// The mirror card (`mirror-view.ts`) and the run_code card (`run-code-view.ts`)
// differ only in what they put INSIDE a row; the row itself — root/state
// wrapper, the keyboard-and-click expandable header, the right-click inspect
// hook and the body wrapper — was copy-pasted between them. One definition
// keeps the two cards from drifting apart.

import { cls, tr, type Translate } from './format.ts';
import { hx } from './runtime.ts';

export interface ToolCardShellInput {
	open: boolean;
	setOpen: () => void;
	/** Row lifecycle, surfaced as `data-state`. */
	state: 'ok' | 'err' | 'run';
	/** What the card describes, surfaced as `data-kind`. */
	kind: string;
	/** Icon cluster at the row's left edge. */
	leading: unknown;
	title: string;
	/** Rendered summary area of the row. */
	summary: unknown;
	/** Extra row children rendered after the summary (stat, preview, …). */
	trailing?: unknown[];
	t?: Translate;
	inspect?: (() => void) | undefined;
	/** Body, rendered inside the wrapper only while the card is open. */
	body: unknown;
}

export function toolCardShell(input: ToolCardShellInput): unknown {
	const h = hx;
	const { open, setOpen, state, kind, leading, title, summary, trailing, t, inspect, body } = input;

	const header = h('div', {
		className: 'agy-tv-row',
		role: 'button',
		tabIndex: 0,
		'aria-expanded': open,
		onClick: (e: { stopPropagation: () => void }) => {
			e.stopPropagation();
			setOpen();
		},
		onKeyDown: (e: { key: string; preventDefault: () => void }) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				setOpen();
			}
		},
		title: inspect !== undefined
			? (open ? tr(t, 'tv.hint.collapseInspect', 'Click to collapse · right-click to inspect') : tr(t, 'tv.hint.expandInspect', 'Click to expand · right-click to inspect'))
			: (open ? tr(t, 'tv.hint.collapse', 'Click to collapse') : tr(t, 'tv.hint.expand', 'Click to expand')),
		onContextMenu: inspect !== undefined ? (e: { preventDefault: () => void }) => { e.preventDefault(); inspect(); } : undefined,
	},
		leading,
		h('span', { className: 'agy-tv-title' }, title),
		h('span', { className: 'agy-tv-sep', 'aria-hidden': true }),
		summary,
		...(trailing ?? []),
	);

	return h('div', {
		className: cls('agy-tv-root', open && 'agy-tv-open'),
		'data-state': state,
		'data-kind': kind,
	},
		header,
		...(open ? [h('div', { key: 'wrap', className: 'agy-tv-body-wrap' }, body)] : [])
	);
}

/** The chevron/icon cluster every row shows at its left edge. */
export function rowLeading(open: boolean, kindIcon: unknown, chevron: unknown): unknown {
	const h = hx;
	return open
		? h('span', { className: 'agy-tv-chevron-open' }, chevron)
		: h('span', { className: 'agy-tv-leading' },
			h('span', { className: 'agy-tv-icon-idle' }, kindIcon),
			h('span', { className: 'agy-tv-chevron-hover' }, chevron),
		);
}
