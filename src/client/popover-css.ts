// The one floating layer the plugin owns: the conversation-header subagent
// list. It sits outside the console (the header slot, not the settings page),
// so it carries its own sheet the way the lightbox and the embed card do.
//
// It is a popover, which is the only case where a shadow is allowed to say
// "this floats above the page"; everything inside it is hairlines and text.

export const POPOVER_CSS = `
/* ---- popover (conversation-header subagent list) ------------------------- */
.agy-popover {
	position: fixed;
	z-index: 2147483000;
	background: var(--agy-surface);
	border: 1px solid var(--agy-line);
	border-radius: var(--agy-radius-lg);
	box-shadow: var(--agy-shadow-pop);
	max-height: 60vh;
	overflow: auto;
}
.agy-popover-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 8px 8px 4px 12px;
}
.agy-popover-title { font-size: 12px; font-weight: 600; color: var(--agy-text); }
.agy-popover-body { display: flex; flex-direction: column; gap: 2px; padding: 0 6px 8px; min-width: 260px; max-width: 340px; }
.agy-popover-label { font-size: 10.5px; font-weight: 600; color: var(--agy-text-3); padding: 4px 6px 0; }
.agy-popover-row { display: flex; align-items: flex-start; gap: 7px; padding: 6px 8px; border-radius: 6px; }
.agy-popover-row:hover { background: var(--agy-fill); }
.agy-popover-empty { font-size: 11.5px; color: var(--agy-text-3); padding: 6px 8px; }

/* A live-subagent row: state dot, name · type, current action, elapsed. */
.agy-popover-row > .agy-dot { margin-top: 6px; }
.agy-sub-main { flex: 1 1 auto; min-width: 0; }
.agy-sub-name {
	display: flex;
	align-items: baseline;
	gap: 5px;
	font-size: 11.5px;
	font-weight: 600;
	color: var(--agy-text);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.agy-sub-role { overflow: hidden; text-overflow: ellipsis; }
.agy-sub-type { font-weight: 400; font-size: 10.5px; color: var(--agy-text-3); }
.agy-sub-action {
	font-size: 10.5px;
	color: var(--agy-text-3);
	margin-top: 1px;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.agy-sub-when {
	font-size: 10.5px;
	color: var(--agy-text-3);
	flex-shrink: 0;
	margin-top: 2px;
	font-variant-numeric: tabular-nums;
}

/* The header count pill: one accent owns the mark and the number. */
.agy-sub-trigger { display: inline-flex; align-items: center; gap: 5px; color: var(--agy-accent); }
.agy-sub-mark { font-size: 10.5px; line-height: 1; }
.agy-sub-count { font-weight: 600; font-variant-numeric: tabular-nums; }
`;
