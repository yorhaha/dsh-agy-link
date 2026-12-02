// Page chrome for the Antigravity console — the surface the sidebar entry
// opens, plus the compact head the same console renders inside the
// plugins-page card.
//
// Only structure lives here: a 52px top bar, a text nav strip, one column of
// content capped at a readable width, and the inline connect panel. Every
// colour, radius and control comes from the primitives in global-css.ts, so
// this sheet is about composition, not decoration.
//
// Layout reflows off `.agy2-root[data-narrow]` — a measured-width flag from the
// page shell — because the main column can be far narrower than the window.
export const APP_CSS = `
.agy2-root {
	display: flex;
	flex-direction: column;
	height: 100%;
	min-height: 0;
	background: var(--agy-bg);
}

/* The console body: the column between the app bar and the pane edge. It grows
   to fill .agy2-root, which is what gives .agy2-scroll a bounded parent; the
   plugins-page card has no column ancestor, so there it is content-high.
   Type and colour live here rather than on .agy2-root so BOTH layouts render
   the same console instead of inheriting whatever surrounds the card. */
.agy2-surface {
	display: flex;
	flex-direction: column;
	flex: 1 1 auto;
	min-height: 0;
	color: var(--agy-text);
	font-family: var(--agy-font);
	font-size: 13px;
	line-height: 1.5;
	-webkit-font-smoothing: antialiased;
}
.agy2-surface *, .agy2-surface *::before, .agy2-surface *::after { box-sizing: border-box; }

/* ---- top bar ------------------------------------------------------------- */
.agy2-top {
	display: flex;
	align-items: center;
	gap: 10px;
	height: 52px;
	/* The bar is full-bleed so its hairline spans the pane, while its contents
	   share the content column's axis: padding = the column's own gutter. */
	padding: 0 max(24px, calc((100% - 712px) / 2));
	border-bottom: 1px solid var(--agy-line-soft);
	flex: 0 0 auto;
	box-sizing: border-box;
}
.agy2-brand {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}
.agy2-brand-name {
	font-size: 13px;
	font-weight: 600;
	letter-spacing: -0.005em;
	color: var(--agy-text);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.agy2-status {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	margin-left: auto;
	font-size: 11.5px;
	color: var(--agy-text-3);
	white-space: nowrap;
}
.agy2-actions { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; }
.agy2-status + .agy2-actions { margin-left: 6px; }

/* ---- nav ----------------------------------------------------------------- */
.agy2-nav {
	display: flex;
	align-items: stretch;
	gap: 2px;
	padding: 0 max(16px, calc((100% - 728px) / 2));
	border-bottom: 1px solid var(--agy-line-soft);
	flex: 0 0 auto;
	overflow-x: auto;
	overscroll-behavior-x: contain;
	scrollbar-width: none;
	box-sizing: border-box;
}
.agy2-nav::-webkit-scrollbar { display: none; }
.agy2-nav-item {
	position: relative;
	display: inline-flex;
	align-items: center;
	height: 40px;
	padding: 0 10px;
	border: none;
	background: transparent;
	color: var(--agy-text-3);
	font: inherit;
	font-size: 12.5px;
	font-weight: 500;
	cursor: pointer;
	white-space: nowrap;
	flex: 0 0 auto;
	transition: color 0.12s ease;
}
.agy2-nav-item:hover { color: var(--agy-text); }
.agy2-nav-item[aria-selected="true"] { color: var(--agy-text); font-weight: 600; }
.agy2-nav-item[aria-selected="true"]::after {
	content: '';
	position: absolute;
	left: 8px;
	right: 8px;
	bottom: -1px;
	height: 2px;
	border-radius: 2px 2px 0 0;
	background: var(--agy-accent);
}
.agy2-nav-item:focus-visible { outline: 2px solid var(--agy-accent); outline-offset: -4px; }

/* ---- content column ------------------------------------------------------ */
.agy2-scroll {
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
	scrollbar-width: thin;
}
.agy2-page {
	width: 100%;
	max-width: 760px;
	margin: 0 auto;
	padding: 4px 24px 48px;
}
.agy2-section { margin-top: 26px; }
.agy2-section:first-child { margin-top: 10px; }
.agy2-section-head {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 12px;
	margin-bottom: 2px;
}
.agy2-section-title {
	font-size: 11.5px;
	font-weight: 600;
	color: var(--agy-text-3);
	letter-spacing: 0.02em;
}
.agy2-section-meta {
	font-size: 11px;
	color: var(--agy-text-4);
	font-variant-numeric: tabular-nums;
}
/* Meta text and the section's own action share one baseline-right cluster. */
.agy2-section-tail { display: inline-flex; align-items: center; gap: 6px; }

/* Card layout (plugins page): the page provides its own padding and scroll, so
   the console adds none of its own. */
.agy2-inline .agy2-page { max-width: none; padding: 0; }
.agy2-inline .agy2-section:first-child { margin-top: 2px; }

/* Compact head for the plugins-page card (no page chrome around it). */
.agy2-cardhead {
	display: flex;
	align-items: center;
	gap: 10px;
	padding-bottom: 10px;
	margin-bottom: 2px;
	border-bottom: 1px solid var(--agy-line-soft);
}

/* ---- inline connect panel ------------------------------------------------ */
.agy2-panel {
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 14px 16px;
	margin: 14px 0 2px;
	border: 1px solid var(--agy-line);
	border-radius: var(--agy-radius-lg);
	background: var(--agy-surface);
}
.agy2-panel-head { display: flex; align-items: center; gap: 8px; }
.agy2-panel-title { font-size: 12.5px; font-weight: 600; color: var(--agy-text); flex: 1 1 auto; }
.agy2-panel > .agy-seg { align-self: flex-start; }
.agy2-panel-fields { display: flex; flex-direction: column; gap: 8px; }
.agy2-panel-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

/* ---- toast --------------------------------------------------------------- */
.agy2-toast { margin-top: 12px; }

/* ---- narrow (measured width, not viewport) ------------------------------- */
.agy2-root[data-narrow="true"] .agy2-top { padding: 0 14px; height: 48px; gap: 8px; }
.agy2-root[data-narrow="true"] .agy2-status { font-size: 11px; }
.agy2-root[data-narrow="true"] .agy2-nav { padding: 0 6px; }
.agy2-root[data-narrow="true"] .agy2-nav-item { height: 38px; padding: 0 8px; }
.agy2-root[data-narrow="true"] .agy2-page { padding: 2px 14px calc(28px + env(safe-area-inset-bottom, 0px)); }
.agy2-root[data-narrow="true"] .agy2-section { margin-top: 22px; }
.agy2-root[data-narrow="true"] .agy2-panel { padding: 12px; }
`;
