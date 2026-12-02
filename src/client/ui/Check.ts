// Checkbox for list rows (model visibility). Rendered as a button so a row can
// be clickable without nesting interactive labels; the checkbox also stops the
// click from bubbling, so one click is always exactly one write.
import { agyGlyph } from '../agy-glyph.ts';
import { h } from '../react.ts';

export interface CheckProps {
	checked: boolean;
	label: string;
	disabled?: boolean;
	onClick: () => void;
}

export function Check({ checked, label, disabled, onClick }: CheckProps): unknown {
	return h('button', {
		type: 'button',
		role: 'checkbox',
		className: 'agy-check',
		'aria-checked': checked,
		'aria-label': label,
		...(disabled === true ? { disabled: true } : {}),
		onClick: (event: { stopPropagation?: () => void }) => {
			event?.stopPropagation?.();
			onClick();
		},
	}, checked ? agyGlyph('check', 11) : null);
}
