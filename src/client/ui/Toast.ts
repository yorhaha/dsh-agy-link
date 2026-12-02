// Transient notice. One line, one tone, dismissible; it sits between the nav
// and the scroll area so a save/refresh outcome is visible wherever the user
// was scrolled to. Copy comes from the caller (locale), never hard-coded.

import { agyGlyph, type AgyGlyphName } from '../agy-glyph.ts';
import { h } from '../react.ts';
import { Button } from './Button.ts';

export interface ToastNotice {
	text: string;
	type: 'success' | 'info' | 'warn' | 'error';
	id: number;
}

export type ToastType = ToastNotice['type'];
export type ShowToast = (text: string, type?: ToastType) => void;

const TONE: Record<ToastNotice['type'], string> = {
	success: 'ok',
	info: 'accent',
	warn: 'warn',
	error: 'danger',
};

const ICON: Record<ToastNotice['type'], AgyGlyphName> = {
	success: 'check',
	info: 'sparkle',
	warn: 'alert',
	error: 'alert',
};

export interface ToastProps {
	toast: ToastNotice | null;
	onClose: () => void;
	t: (key: any) => string;
}

export function Toast({ toast, onClose, t }: ToastProps): unknown {
	if (!toast) return null;
	return h('div', { className: 'agy2-toast' },
		h('div', { className: 'agy-note', 'data-tone': TONE[toast.type], role: 'status', 'aria-live': 'polite' },
			h('span', { className: 'agy-note-icon' }, agyGlyph(ICON[toast.type], 13)),
			h('div', { className: 'agy-note-body' }, toast.text),
			h(Button, {
				variant: 'icon',
				size: 'sm',
				'aria-label': t('aria.closeToast'),
				title: t('aria.closeToast'),
				onClick: onClose,
			}, agyGlyph('close', 12)),
		),
	);
}
