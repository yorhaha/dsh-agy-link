// The console's token layer: one semantic name per role, every value a host
// theme token.
//
// Components never read `--dsw-*` directly, and this file never paints a
// literal brand colour (the host owns the palette and switches it for dark
// mode). Keeping the layer separate means a component sheet can be read as
// structure only, and the palette can be audited in one place.

export const TOKENS_CSS = `
body {
	--agy-font: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
	--agy-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;

	/* Surfaces. 'fill' is a translucent ink wash that works on white and on a
	   dark base; 'surface'/'elev' are the host's raised layers. */
	--agy-bg: var(--dsw-alias-bg-base, #ffffff);
	--agy-surface: var(--dsw-alias-bg-layer-2, #ffffff);
	--agy-elev: var(--dsw-alias-bg-layer-3, #ffffff);
	--agy-fill: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
	--agy-fill-strong: var(--dsw-alias-interactive-bg-active, rgba(38, 49, 72, 0.1));

	/* Lines. 'soft' is the hairline between rows; 'line' is a control outline. */
	--agy-line: var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
	--agy-line-soft: var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.04));
	--agy-line-strong: var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.12));

	/* Text: primary → caption, four steps, no more. */
	--agy-text: var(--dsw-alias-label-primary, #0f1115);
	--agy-text-2: var(--dsw-alias-label-secondary, #61666b);
	--agy-text-3: var(--dsw-alias-label-tertiary, #81858c);
	--agy-text-4: var(--dsw-alias-label-caption, #adb2b8);
	--agy-on-accent: var(--dsw-alias-label-on-color, #ffffff);

	/* State. Quota bars, notices and health dots read these and nothing else. */
	--agy-accent: var(--dsw-alias-state-business-primary, #4176e6);
	--agy-ok: var(--dsw-alias-state-success-primary, #22c55e);
	--agy-warn: var(--dsw-alias-state-warn-primary, #f59e0b);
	--agy-danger: var(--dsw-alias-state-error-primary, #ec1313);
	--agy-idle: var(--dsw-alias-state-idle-primary, #d4d4d4);

	--agy-radius: 6px;
	--agy-radius-lg: 10px;
	/* Shadows are for floating layers only (popovers, dialogs). */
	--agy-shadow-pop: 0 8px 24px rgba(15, 17, 21, 0.12);
}

body[data-ds-dark-theme] {
	--agy-shadow-pop: 0 8px 24px rgba(0, 0, 0, 0.55);
}
`;
