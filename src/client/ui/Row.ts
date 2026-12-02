// One settings row: a label/description block and a control cluster.
//
// Callers pass prebuilt nodes, so the copy and the control stay with the
// section that owns them. Consecutive rows in an `.agy-rows` container draw
// their own hairline, which is why a section needs no per-row borders.

import { h } from '../react.ts';

export interface RowProps {
	left: unknown;
	right: unknown;
}

/** Label + one-line description (full text in the tooltip) for a settings row. */
export function rowCaption(title: string, desc?: string): unknown {
	return h('div', { className: 'agy-row-main' },
		h('span', { className: 'agy-row-label' }, title),
		desc !== undefined
			? h('span', { className: 'agy-row-desc', title: desc }, desc)
			: null,
	);
}

export function Row({ left, right }: RowProps): unknown {
	return h('div', { className: 'agy-row' },
		left,
		h('div', { className: 'agy-row-control' },
			...(Array.isArray(right) ? right : [right])),
	);
}
