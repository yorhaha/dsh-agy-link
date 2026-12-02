// The one button primitive.
//
// Variants map 1:1 onto the `.agy-btn[data-variant…]` rules in global-css.ts, so
// a button's appearance lives in CSS and its call site only names intent:
//
//   default  outlined        primary  filled accent       ghost    text only
//   icon     square ghost    danger   destructive text    seg      segmented item
//
// `seg`/`segActive` render as `<button aria-pressed>`; the segmented rail
// (`.agy-seg`) styles its own children, so a segment never carries its own
// size or colour.

import { h } from '../react.ts';

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'icon' | 'danger' | 'seg' | 'segActive';
export type ButtonSize = 'sm' | 'md' | 'lg';

const SEGMENTED: ReadonlySet<ButtonVariant> = new Set<ButtonVariant>(['seg', 'segActive']);

export interface ButtonProps {
	variant?: ButtonVariant;
	size?: ButtonSize;
	children?: unknown;
	/** Extra attributes (`title`, `aria-label`, `disabled`, `onClick`, `ref`, …). */
	[key: string]: unknown;
}

export function Button(props: ButtonProps): unknown {
	const { variant = 'default', size = 'md', children, ...rest } = props;
	const segmented = SEGMENTED.has(variant);
	const attrs: Record<string, unknown> = {
		type: 'button',
		...rest,
		className: 'agy-btn',
		'data-variant': segmented ? 'seg' : variant,
	};
	if (segmented) attrs['aria-pressed'] = variant === 'segActive';
	if (size !== 'md') attrs['data-size'] = size;
	return Array.isArray(children) ? h('button', attrs, ...children) : h('button', attrs, children);
}
