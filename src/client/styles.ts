// One stylesheet, injected once.
//
// The tokens, primitives, the floating popover and the page chrome live in
// four template literals (`console-tokens.ts`, `global-css.ts`,
// `popover-css.ts`, `console-app-css.ts`); this module only joins them and
// keeps the mounted <style> node in sync, so a plugin hot-reload repaints
// immediately instead of leaving the previous sheet in the document.

import { APP_CSS } from './console-app-css.ts';
import { TOKENS_CSS } from './console-tokens.ts';
import { GLOBAL_CSS } from './global-css.ts';
import { POPOVER_CSS } from './popover-css.ts';

/** The full stylesheet: tokens, primitives, the floating layer, the chrome. */
const FULL_CSS = [TOKENS_CSS, GLOBAL_CSS, POPOVER_CSS, APP_CSS].join('\n');

export function injectGlobalStyles(): void {
	if (typeof document === 'undefined') return;
	const styleId = 'dsh-agy-link-global-css';
	const existing = document.getElementById(styleId) as { textContent?: string } | null;
	if (existing !== null) {
		if (existing.textContent !== FULL_CSS) existing.textContent = FULL_CSS;
		return;
	}
	const st = document.createElement('style');
	st.id = styleId;
	st.textContent = FULL_CSS;
	const host = document.head ?? document.documentElement;
	if (host) host.appendChild(st);
}
