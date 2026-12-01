// Main mirror tool-card component: collapsed row + expandable body.

import { MIRROR_TOOL_RELOAD_NOTICE } from '../../common/mirror-error.ts';
import { isError, isSettled, isTransientMirrorToolNotFound } from './args.ts';
import { mirrorCardModel } from './card-model.ts';
import { CardBody } from './card-bodies.ts';
import { rowLeading, toolCardShell } from './card-shell.ts';
import { cls, diffStat, displaySummary, displayTitle, previewLine, tr } from './format.ts';
import { IconChevronDownOutline14, toolIconFor } from './icons.ts';
import { hx } from './runtime.ts';
import { useToggle } from './toggle.ts';
import type { AgyToolViewProps } from './types.ts';

export function AgyMirrorToolView(props: AgyToolViewProps): unknown {
	const h = hx;
	const { block, cwd, home, openFile, inspect, t, callId } = props;
	const settle = isSettled(block);
	const transientMirrorMiss = isTransientMirrorToolNotFound(block);
	const err = !transientMirrorMiss && isError(block);
	const baseModel = mirrorCardModel(block, cwd, home);
	if (baseModel.kind === 'checklist' && !err) {
		return null;
	}
	const model = transientMirrorMiss
		? { ...baseModel, output: tr(t, 'tv.mirrorReloadSkipped', MIRROR_TOOL_RELOAD_NOTICE) }
		: baseModel;
	const cardKey = callId ? `call:${callId}` : `${model.kind}:${model.tool ?? ''}:${model.title}:${model.path ?? model.command ?? ''}`;
	const defaultOpen = model.kind === 'checklist';
	const [open, setOpen] = useToggle(defaultOpen, cardKey);
	const state: 'ok' | 'err' | 'run' = !settle ? 'run' : err ? 'err' : 'ok';
	const title = displayTitle(model, t);
	const summary = displaySummary(model, cwd, home, t);
	const stat = diffStat(model);
	const preview = !open && model.kind !== 'diff' ? previewLine(model, cwd, home) : undefined;
	const hasFileLink = (model.kind === 'diff' || model.kind === 'read') && model.path && openFile !== undefined;

	const onFileClick = (e: { stopPropagation: () => void }) => {
		e.stopPropagation();
		if (model.path && openFile) {
			if (model.location?.line !== undefined) openFile(model.path, { line: model.location.line });
			else openFile(model.path);
		}
	};

	const summaryNode = hasFileLink
		? h('button', {
			type: 'button',
			className: 'agy-tv-file-link',
			onClick: onFileClick,
			title: model.path,
		}, summary)
		: h('span', {
			className: cls('agy-tv-summary', err && 'agy-tv-summary-err'),
			title: summary,
		}, summary);

	return toolCardShell({
		open,
		setOpen,
		state,
		kind: model.kind,
		leading: rowLeading(open, toolIconFor(model.kind, 14), IconChevronDownOutline14(14)),
		title,
		summary: summaryNode,
		trailing: [
			...(stat !== null ? [h('span', { key: 'stat', className: 'agy-tv-diff-stat' }, stat)] : []),
			...(preview !== undefined ? [h('span', { key: 'prev', className: 'agy-tv-preview', title: preview }, preview)] : []),
		],
		...(inspect !== undefined ? { inspect } : {}),
		...(t !== undefined ? { t } : {}),
		body: h(CardBody, { model, openFile, cwd, home, inspect, t }),
	});
}
