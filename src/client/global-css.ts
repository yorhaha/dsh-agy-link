// Shared console primitives and the phone rules.
//
// Three rules keep this file honest:
//
//   1. Every colour is an `--agy-*` token from `console-tokens.ts`, which is a
//      thin alias layer over the host's `--dsw-alias-*` theme. Nothing here
//      paints a literal brand colour, so light/dark/themed shells all read
//      correctly and the palette has ONE source of truth.
//   2. These classes are global on purpose: the same components render inside
//      the sidebar page AND inside the plugins-page card, so selectors must not
//      depend on a `.agy2-root` ancestor.
//   3. One primitive per shape. A row is a row, a switch is a switch; no
//      component invents its own padding or radius inline.

import { TOKENS_CSS } from './console-tokens.ts';

export const GLOBAL_CSS = TOKENS_CSS + `
@keyframes agy-spin {
	0% { transform: rotate(0deg); }
	100% { transform: rotate(360deg); }
}

/* ---- atoms -------------------------------------------------------------- */
.agy-spinner {
	display: inline-block;
	width: 11px;
	height: 11px;
	border: 1.5px solid currentColor;
	border-top-color: transparent;
	border-radius: 50%;
	animation: agy-spin 0.75s linear infinite;
	vertical-align: -1px;
	flex-shrink: 0;
}
.agy-dot {
	display: inline-block;
	width: 7px;
	height: 7px;
	border-radius: 50%;
	background: var(--agy-idle);
	flex-shrink: 0;
}
.agy-dot[data-tone="ok"] { background: var(--agy-ok); }
.agy-dot[data-tone="warn"] { background: var(--agy-warn); }
.agy-dot[data-tone="danger"] { background: var(--agy-danger); }

.agy-tag {
	display: inline-flex;
	align-items: center;
	gap: 3px;
	padding: 1px 5px;
	border-radius: 4px;
	background: var(--agy-fill);
	color: var(--agy-text-2);
	font-size: 10.5px;
	font-weight: 600;
	line-height: 1.6;
	white-space: nowrap;
	letter-spacing: 0.01em;
}
.agy-tag[data-tone="accent"] { color: var(--agy-accent); }
.agy-tag[data-tone="warn"] { color: var(--agy-warn); }
.agy-tag[data-tone="danger"] { color: var(--agy-danger); }

.agy-cmd {
	font-family: var(--agy-mono);
	font-size: 11px;
	line-height: 1.6;
	padding: 1px 5px;
	border-radius: 4px;
	background: var(--agy-fill);
	color: var(--agy-text-2);
	white-space: nowrap;
}

/* ---- buttons ------------------------------------------------------------ */
.agy-btn {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	height: 28px;
	padding: 0 10px;
	border: 1px solid transparent;
	border-radius: var(--agy-radius);
	background: transparent;
	color: var(--agy-text);
	font: inherit;
	font-size: 12.5px;
	font-weight: 500;
	line-height: 1;
	white-space: nowrap;
	cursor: pointer;
	user-select: none;
	transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}
.agy-btn:hover:not(:disabled) { background: var(--agy-fill); }
.agy-btn:active:not(:disabled) { background: var(--agy-fill-strong); }
.agy-btn:disabled { opacity: 0.45; cursor: default; }
.agy-btn:focus-visible {
	outline: 2px solid var(--agy-accent);
	outline-offset: 1px;
}

.agy-btn[data-variant="default"] {
	background: var(--agy-surface);
	border-color: var(--agy-line);
}
.agy-btn[data-variant="primary"] {
	background: var(--agy-accent);
	border-color: transparent;
	color: var(--agy-on-accent);
	font-weight: 600;
}
.agy-btn[data-variant="primary"]:hover:not(:disabled) { opacity: 0.9; background: var(--agy-accent); }
.agy-btn[data-variant="ghost"] { color: var(--agy-text-2); padding: 0 8px; }
.agy-btn[data-variant="ghost"]:hover:not(:disabled) { color: var(--agy-text); }
.agy-btn[data-variant="danger"] { color: var(--agy-danger); }
.agy-btn[data-variant="danger"]:hover:not(:disabled) { background: color-mix(in srgb, var(--agy-danger) 10%, transparent); }
.agy-btn[data-variant="icon"] {
	width: 26px;
	height: 26px;
	padding: 0;
	color: var(--agy-text-3);
}
.agy-btn[data-variant="icon"]:hover:not(:disabled) { color: var(--agy-text); }

.agy-btn[data-size="sm"] { height: 24px; padding: 0 8px; font-size: 11.5px; }
.agy-btn[data-size="sm"][data-variant="icon"] { width: 22px; height: 22px; padding: 0; }
.agy-btn[data-size="lg"] { height: 32px; padding: 0 14px; }

/* ---- segmented control --------------------------------------------------- */
.agy-seg {
	display: inline-flex;
	align-items: center;
	gap: 2px;
	padding: 2px;
	border-radius: 7px;
	background: var(--agy-fill);
	max-width: 100%;
	flex-wrap: wrap;
}
.agy-seg > .agy-btn {
	height: 22px;
	padding: 0 8px;
	border: none;
	border-radius: 5px;
	background: transparent;
	color: var(--agy-text-3);
	font-size: 11.5px;
	font-weight: 500;
}
.agy-seg > .agy-btn:hover:not(:disabled) { background: transparent; color: var(--agy-text); }
.agy-seg > .agy-btn[aria-pressed="true"] {
	background: var(--agy-elev);
	color: var(--agy-text);
	font-weight: 600;
	box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.agy-seg > .agy-btn:disabled { opacity: 0.4; }

/* ---- switch -------------------------------------------------------------- */
.agy-switch {
	position: relative;
	width: 34px;
	height: 20px;
	padding: 0;
	border: none;
	border-radius: 999px;
	background: var(--agy-fill-strong);
	box-shadow: inset 0 0 0 1px var(--agy-line);
	cursor: pointer;
	flex-shrink: 0;
	transition: background 0.16s ease;
}
.agy-switch::after {
	content: '';
	position: absolute;
	top: 2px;
	left: 2px;
	width: 16px;
	height: 16px;
	border-radius: 50%;
	background: #ffffff;
	box-shadow: 0 1px 2px rgba(0, 0, 0, 0.24);
	transition: transform 0.16s ease;
}
.agy-switch[aria-checked="true"] { background: var(--agy-accent); box-shadow: none; }
.agy-switch[aria-checked="true"]::after { transform: translateX(14px); }
.agy-switch:disabled { opacity: 0.45; cursor: default; }
.agy-switch:focus-visible { outline: 2px solid var(--agy-accent); outline-offset: 2px; }

/* ---- checkbox ------------------------------------------------------------ */
.agy-check {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 16px;
	height: 16px;
	padding: 0;
	border: 1px solid var(--agy-line-strong);
	border-radius: 4px;
	background: transparent;
	color: transparent;
	cursor: pointer;
	flex-shrink: 0;
	transition: background 0.12s ease, border-color 0.12s ease;
}
.agy-check:hover:not(:disabled) { border-color: var(--agy-text-3); }
.agy-check[aria-checked="true"] {
	background: var(--agy-accent);
	border-color: var(--agy-accent);
	color: var(--agy-on-accent);
}
.agy-check:disabled { opacity: 0.45; cursor: default; }
.agy-check:focus-visible { outline: 2px solid var(--agy-accent); outline-offset: 2px; }

/* ---- fields -------------------------------------------------------------- */
.agy-mono { font-family: var(--agy-mono); font-size: 11.5px; }
.agy-field {
	flex: 1 1 auto;
	min-width: 0;
	height: 28px;
	padding: 0 9px;
	border: 1px solid var(--agy-line);
	border-radius: var(--agy-radius);
	background: var(--agy-surface);
	color: var(--agy-text);
	font: inherit;
	font-size: 12.5px;
	outline: none;
	transition: border-color 0.12s ease;
}
.agy-field:hover { border-color: var(--agy-line-strong); }
.agy-field:focus { border-color: var(--agy-accent); }
.agy-field::placeholder { color: var(--agy-text-4); }
textarea.agy-field { height: auto; padding: 7px 9px; line-height: 1.5; resize: vertical; }

.agy-select {
	appearance: none;
	-webkit-appearance: none;
	height: 28px;
	padding: 0 22px 0 9px;
	border: 1px solid var(--agy-line);
	border-radius: var(--agy-radius);
	background-color: var(--agy-surface);
	color: var(--agy-text);
	font: inherit;
	font-size: 12px;
	font-weight: 500;
	cursor: pointer;
	min-width: 112px;
	max-width: 220px;
	text-overflow: ellipsis;
	background-image:
		linear-gradient(45deg, transparent 50%, var(--agy-text-3) 50%),
		linear-gradient(135deg, var(--agy-text-3) 50%, transparent 50%);
	background-position: calc(100% - 13px) calc(50% + 1px), calc(100% - 9px) calc(50% + 1px);
	background-size: 4px 4px, 4px 4px;
	background-repeat: no-repeat;
	color-scheme: light;
}
body[data-ds-dark-theme] .agy-select { color-scheme: dark; }
.agy-select:focus-visible { outline: 2px solid var(--agy-accent); outline-offset: 1px; }
.agy-select:disabled { opacity: 0.45; cursor: default; }

/* ---- rows ---------------------------------------------------------------- */
.agy-rows { display: flex; flex-direction: column; }
.agy-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px 24px;
	min-height: 44px;
	padding: 10px 0;
	min-width: 0;
}
.agy-rows > .agy-row + .agy-row { border-top: 1px solid var(--agy-line); }
.agy-row-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 auto; }
.agy-row-label { color: var(--agy-text); font-size: 13px; font-weight: 500; }
.agy-row-desc {
	color: var(--agy-text-3);
	font-size: 11.5px;
	line-height: 1.45;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.agy-row-control {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	flex-wrap: wrap;
	gap: 6px;
	flex: 0 0 auto;
	max-width: 100%;
	min-width: 0;
}

/* ---- notes --------------------------------------------------------------- */
.agy-note {
	display: flex;
	align-items: flex-start;
	gap: 7px;
	padding: 7px 9px;
	border: 1px solid transparent;
	border-radius: var(--agy-radius);
	background: var(--agy-fill);
	color: var(--agy-text-2);
	font-size: 11.5px;
	line-height: 1.5;
}
.agy-note[data-tone="warn"] {
	background: color-mix(in srgb, var(--agy-warn) 10%, transparent);
	border-color: color-mix(in srgb, var(--agy-warn) 28%, transparent);
	color: var(--agy-text);
}
.agy-note[data-tone="danger"] {
	background: color-mix(in srgb, var(--agy-danger) 9%, transparent);
	border-color: color-mix(in srgb, var(--agy-danger) 26%, transparent);
	color: var(--agy-text);
}
.agy-note[data-tone="accent"] {
	background: color-mix(in srgb, var(--agy-accent) 9%, transparent);
	border-color: color-mix(in srgb, var(--agy-accent) 26%, transparent);
	color: var(--agy-text);
}
.agy-note[data-tone="ok"] {
	background: color-mix(in srgb, var(--agy-ok) 10%, transparent);
	border-color: color-mix(in srgb, var(--agy-ok) 26%, transparent);
	color: var(--agy-text);
}
.agy-note-icon { flex-shrink: 0; margin-top: 1px; }
.agy-note[data-tone="warn"] .agy-note-icon { color: var(--agy-warn); }
.agy-note[data-tone="danger"] .agy-note-icon { color: var(--agy-danger); }
.agy-note[data-tone="accent"] .agy-note-icon { color: var(--agy-accent); }
.agy-note[data-tone="ok"] .agy-note-icon { color: var(--agy-ok); }
.agy-note-body { min-width: 0; flex: 1 1 auto; }
.agy-note a { color: inherit; font-weight: 600; text-decoration: underline; }

/* ---- account ------------------------------------------------------------- */
.agy-acct { padding: 16px 0 6px; }
.agy-acct + .agy-acct { border-top: 1px solid var(--agy-line); }
.agy-acct-head { display: flex; align-items: flex-start; gap: 9px; min-width: 0; flex-wrap: wrap; }
.agy-acct-head > .agy-dot { margin-top: 7px; }
.agy-acct-ident { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.agy-acct-line { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; min-width: 0; }
.agy-acct-name {
	font-size: 13.5px;
	font-weight: 600;
	color: var(--agy-text);
	padding: 0 2px;
	margin: 0 -2px;
	border-radius: 3px;
	cursor: text;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	max-width: 100%;
}
.agy-acct-name:hover { background: var(--agy-fill); }
.agy-acct-meta {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-wrap: wrap;
	min-width: 0;
	color: var(--agy-text-3);
	font-size: 11.5px;
}
.agy-acct-actions { display: flex; align-items: center; gap: 1px; flex-shrink: 0; margin-left: auto; }
.agy-acct-body { padding-left: 16px; }

/* ---- quota --------------------------------------------------------------- */
.agy-fam { padding: 8px 0 6px; }
.agy-fam + .agy-fam { border-top: 1px solid var(--agy-line-soft); }
.agy-fam-head { display: flex; align-items: center; gap: 6px; margin-bottom: 3px; min-height: 20px; }
.agy-fam-name { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--agy-text); }
.agy-fam-note {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	margin-left: auto;
	font-size: 11px;
	color: var(--agy-text-3);
	white-space: nowrap;
}
.agy-fam-note[data-tone="warn"] { color: var(--agy-warn); }
.agy-fam-note[data-tone="ok"] { color: var(--agy-ok); }

.agy-bar {
	display: grid;
	grid-template-columns: 40px minmax(0, 1fr) 40px auto;
	align-items: center;
	gap: 10px;
	height: 24px;
	font-size: 11.5px;
}
.agy-bar-label {
	color: var(--agy-text-3);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.agy-bar-track {
	position: relative;
	height: 4px;
	border-radius: 999px;
	background: var(--agy-fill);
	overflow: hidden;
}
.agy-bar-fill {
	height: 100%;
	border-radius: 999px;
	background: var(--agy-ok);
	transition: width 0.4s cubic-bezier(0.16, 1, 0.3, 1);
}
.agy-bar-fill[data-tone="warn"] { background: var(--agy-warn); }
.agy-bar-fill[data-tone="low"] { background: var(--agy-danger); }
.agy-bar-fill[data-tone="none"] { background: var(--agy-idle); }
.agy-bar-marker {
	position: absolute;
	top: -3px;
	bottom: -3px;
	width: 1px;
	background: var(--agy-text-3);
	opacity: 0.55;
}
.agy-bar-pct {
	text-align: right;
	color: var(--agy-text-2);
	font-variant-numeric: tabular-nums;
	font-weight: 500;
}
.agy-bar-pct[data-tone="warn"] { color: var(--agy-warn); font-weight: 600; }
.agy-bar-pct[data-tone="low"] { color: var(--agy-danger); font-weight: 600; }
.agy-bar-pct[data-tone="none"] { color: var(--agy-text-4); }
.agy-bar-reset {
	color: var(--agy-text-3);
	font-size: 11px;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	max-width: 160px;
	font-variant-numeric: tabular-nums;
}
.agy-bar[data-busy="true"] .agy-bar-track { animation: agy-pulse 1.6s ease-in-out infinite; }
@keyframes agy-pulse {
	0%, 100% { opacity: 1; }
	50% { opacity: 0.55; }
}

/* Per-model breakdown: a quiet table, no boxes. */
.agy-fam-foot {
	margin-top: 3px;
	font-size: 10.5px;
	color: var(--agy-warn);
	overflow-wrap: anywhere;
}

.agy-models { padding: 2px 0 8px; }
.agy-model-row {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto auto auto;
	align-items: center;
	gap: 10px;
	height: 26px;
	font-size: 11.5px;
	color: var(--agy-text-2);
}
.agy-model-row + .agy-model-row { border-top: 1px solid var(--agy-line-soft); }
.agy-model-row-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agy-model-row-eff { color: var(--agy-text-4); font-size: 10.5px; white-space: nowrap; }
.agy-model-row-pct { font-variant-numeric: tabular-nums; text-align: right; min-width: 34px; }

/* ---- disclosure ---------------------------------------------------------- */
.agy-toggle-row { display: flex; align-items: center; gap: 2px; margin: 4px 0 2px; }
.agy-toggle-row > .agy-btn { color: var(--agy-text-3); }
.agy-chev { display: inline-flex; transition: transform 0.15s ease; }
.agy-chev[data-open="true"] { transform: rotate(90deg); }

/* ---- model visibility list ---------------------------------------------- */
.agy-model-list { display: flex; flex-direction: column; }
.agy-model {
	display: flex;
	align-items: center;
	gap: 12px;
	min-height: 38px;
	padding: 6px 0;
	border-top: 1px solid var(--agy-line-soft);
	cursor: pointer;
}
.agy-model-list > .agy-model:first-child { border-top: none; }
.agy-model:hover .agy-model-name { color: var(--agy-text); }
.agy-model-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.agy-model-name {
	font-size: 12.5px;
	color: var(--agy-text-2);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	transition: color 0.12s ease;
}
.agy-model[data-on="true"] .agy-model-name { color: var(--agy-text); }
.agy-model[data-denied="true"] .agy-model-name { color: var(--agy-text-4); text-decoration: line-through; }

/* ---- inline editors ------------------------------------------------------ */
.agy-inline-edit {
	display: flex;
	align-items: center;
	gap: 6px;
	padding: 8px 0 10px 16px;
}
.agy-inline-edit > .agy-field { flex: 1 1 auto; }

/* ---- command list -------------------------------------------------------- */
.agy-cmdgroup { padding: 8px 0 10px; }
.agy-cmdgroup + .agy-cmdgroup { border-top: 1px solid var(--agy-line-soft); }
.agy-cmdgroup-label { font-size: 11.5px; color: var(--agy-text-3); margin-bottom: 5px; }
.agy-cmdgroup-list { display: flex; flex-wrap: wrap; gap: 5px; }

/* ---- empty state --------------------------------------------------------- */
.agy-empty {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	text-align: center;
	gap: 10px;
	padding: 56px 16px;
	color: var(--agy-text-3);
	font-size: 12.5px;
}
.agy-empty-title { font-size: 13px; font-weight: 500; color: var(--agy-text-2); }

/* ---- phone ---------------------------------------------------------------
   The sidebar page reflows off its own measured width ('.agy2-root'), but the
   plugins-page card has no such flag, so the narrow rules that must reach it
   live here and key off the viewport. */
@media (max-width: 680px) {
	.agy-row { flex-direction: column; align-items: stretch; gap: 8px; min-height: 0; }
	.agy-row-control { justify-content: flex-start; }
	.agy-row-control > .agy-seg { width: 100%; }
	.agy-row-control > .agy-seg > .agy-btn { flex: 1 1 0; min-width: 0; }
	.agy-row-control > .agy-field { flex: 1 1 100%; }
	.agy-select { max-width: none; flex: 1 1 auto; height: 32px; }
	.agy-acct-body { padding-left: 0; }
	.agy-bar {
		grid-template-columns: auto minmax(0, 1fr) auto auto;
		grid-template-areas:
			"label . pct reset"
			"track track track track";
		height: auto;
		row-gap: 3px;
		padding: 2px 0;
	}
	.agy-bar-label { grid-area: label; }
	.agy-bar-track { grid-area: track; }
	.agy-bar-pct { grid-area: pct; }
	.agy-bar-reset { grid-area: reset; max-width: 44vw; }
	.agy-acct-actions .agy-btn { width: 30px; height: 30px; }
	.agy-model-row { grid-template-columns: minmax(0, 1fr) auto; }
	.agy-model-row-eff, .agy-model-row .agy-bar-reset { display: none; }
}
`;
