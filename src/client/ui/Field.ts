// Text inputs. One class (`.agy-field`) carries border, radius, focus ring and
// placeholder colour, so a field never re-declares its own box.
import { h } from '../react.ts';

export interface TextFieldProps {
	value: string;
	onChange: (next: string) => void;
	placeholder?: string;
	ariaLabel: string;
	type?: string;
	mono?: boolean;
}

export function TextField({ value, onChange, placeholder, ariaLabel, type, mono }: TextFieldProps): unknown {
	return h('input', {
		className: mono === true ? 'agy-field agy-mono' : 'agy-field',
		type: type ?? 'text',
		value,
		...(placeholder !== undefined ? { placeholder } : {}),
		'aria-label': ariaLabel,
		onChange: (e: { target?: { value?: string } }) => onChange(e?.target?.value ?? ''),
	});
}

export interface TextAreaProps {
	value: string;
	onChange: (next: string) => void;
	placeholder?: string;
	ariaLabel: string;
	rows?: number;
}

export function TextArea({ value, onChange, placeholder, ariaLabel, rows }: TextAreaProps): unknown {
	return h('textarea', {
		className: 'agy-field agy-mono',
		rows: rows ?? 3,
		value,
		...(placeholder !== undefined ? { placeholder } : {}),
		'aria-label': ariaLabel,
		onChange: (e: { target?: { value?: string } }) => onChange(e?.target?.value ?? ''),
	});
}
