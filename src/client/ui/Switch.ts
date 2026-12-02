// Binary switch. A real `role="switch"` button: the knob position and the
// accessible state are the same fact, so there is no separate "on"/"off" label
// to keep in sync.
import { h } from '../react.ts';

export interface SwitchProps {
	checked: boolean;
	onChange: () => void;
	label: string;
	disabled?: boolean;
	title?: string;
}

export function Switch({ checked, onChange, label, disabled, title }: SwitchProps): unknown {
	return h('button', {
		type: 'button',
		role: 'switch',
		className: 'agy-switch',
		'aria-checked': checked,
		'aria-label': label,
		...(title !== undefined ? { title } : {}),
		...(disabled === true ? { disabled: true } : {}),
		onClick: onChange,
	});
}
