// Native dropdown, dressed by `.agy-select`. A native control keeps keyboard,
// type-ahead and the platform popup for free; `color-scheme` follows the host
// theme so the popup list matches the shell.

import { h } from '../react.ts';

export interface SelectOption {
	value: string;
	label: string;
}

export interface SelectProps {
	value: string;
	options: ReadonlyArray<SelectOption>;
	onChange: (e: { target?: { value?: string } }) => void;
	ariaLabel?: string;
	title?: string;
	disabled?: boolean;
}

export function Select({ value, options, onChange, ariaLabel, title, disabled }: SelectProps): unknown {
	return h('select', {
		className: 'agy-select',
		...(ariaLabel !== undefined ? { 'aria-label': ariaLabel } : {}),
		...(title !== undefined ? { title } : {}),
		value,
		disabled,
		onChange,
	}, options.map((option) => h('option', { key: option.value, value: option.value }, option.label)));
}
