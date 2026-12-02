// One inline text editor, shared by every "edit this field on the account"
// flow (alias and proxy differ only in labels, value and handler).

import { h } from '../react.ts';
import { Button } from '../ui/Button.ts';
import { TextField } from '../ui/Field.ts';
import { Spinner } from '../ui/Spinner.ts';

export interface InlineEditorOptions {
	/** Stable key for the row, so the reconciler replaces rather than reuses it. */
	key: string;
	value: string;
	placeholder: string;
	ariaLabel: string;
	saveLabel: string;
	cancelLabel: string;
	/** True while this editor's save is in flight (renders a spinner). */
	busy: boolean;
	onChange: (next: string) => void;
	onSave: () => void;
	onCancel: () => void;
}

export function renderInlineEditor(opts: InlineEditorOptions): unknown {
	return h('div', { key: opts.key, className: 'agy-inline-edit' },
		h(TextField, {
			value: opts.value,
			placeholder: opts.placeholder,
			ariaLabel: opts.ariaLabel,
			onChange: opts.onChange,
		}),
		h(Button, { variant: 'primary', size: 'sm', disabled: opts.busy, onClick: opts.onSave },
			...(opts.busy ? [Spinner()] : []), opts.saveLabel),
		h(Button, { variant: 'ghost', size: 'sm', onClick: opts.onCancel }, opts.cancelLabel),
	);
}
