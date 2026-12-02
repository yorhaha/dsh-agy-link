// Model visibility: one row per model. A ticked row is an id in the
// `selectedModels` allow-list.
//
// Semantics that matter (host side: `provider/model-resolution.ts`):
//   - an EMPTY allow-list is the shipped default and means "no restriction":
//     every model shows. The panel therefore starts with NOTHING ticked — a
//     tick is an explicit choice, never a mirror of the default — and the
//     section header states the effective truth ("all available").
//   - a non-empty allow-list restricts the picker to exactly the ticked rows;
//     clearing the last tick returns to "all available".
//   - a model can also be denied outright by the legacy `hiddenModels`
//     deny-list (config/env escape hatch). Such a row is struck through and
//     explains why in its tooltip; clicking it removes the denial.

import { h } from '../react.ts';
import { Check } from '../ui/Check.ts';
import type { Translator } from '../hooks/useTranslation.ts';
import { modelMatches } from '../../common/pool-types.ts';
import type { CatalogModelView } from '../status.ts';

export interface ModelsPanelProps {
	t: Translator;
	catalogModels: ReadonlyArray<CatalogModelView>;
	hiddenModelSet: Set<string>;
	/** Empty set = no allow-list, i.e. nothing chosen and everything available. */
	selectedModelSet: Set<string>;
	loadingAction: string | null;
	setSelectedModels: (ids: ReadonlyArray<string>) => Promise<void>;
	/** Rewrite the legacy `hiddenModels` deny-list (used to un-deny a model). */
	setHiddenModels?: (ids: ReadonlyArray<string>) => Promise<void>;
}

/** What one row click writes: a new allow-list, a new deny-list, or both. */
export interface ChipClickPlan {
	selected?: string[];
	hidden?: string[];
}

/**
 * Pure click planner for one model row.
 *
 * A row denied by `hiddenModels` used to be a dead end: older builds wrote that
 * deny-list from their own visibility toggles, the current panel only edits the
 * allow-list, and the deny-list wins on a conflict. Clicking a denied row now
 * means "show it": its deny-list entries (including effort variants such as
 * `claude-opus-5-5-high`) are dropped, and it joins the allow-list only when one
 * already restricts the picker. On an unrestricted account, un-denying is the
 * whole change — it becomes available like every other model.
 */
export function planChipClick(params: {
	id: string;
	hidden: ReadonlyArray<string>;
	selected: ReadonlyArray<string>;
}): ChipClickPlan {
	const { id, hidden, selected } = params;
	const ticked = selected.some((want) => modelMatches(want, id));

	if (hidden.some((denied) => modelMatches(denied, id))) {
		const plan: ChipClickPlan = { hidden: hidden.filter((denied) => !modelMatches(denied, id)) };
		if (!ticked && selected.length > 0) plan.selected = [...selected, id];
		return plan;
	}
	// Unticking removes the id; removing the last one leaves `[]`, which the host
	// reads as "no restriction" — that is why the header switches back to
	// "all available" instead of showing an empty picker.
	if (ticked) return { selected: selected.filter((want) => !modelMatches(want, id)) };
	return { selected: [...selected, id] };
}

export function ModelsPanel({ t, catalogModels, hiddenModelSet, selectedModelSet, loadingAction, setSelectedModels, setHiddenModels }: ModelsPanelProps): unknown {
	// Match the host's rule, not a plain set lookup: a stored selection can name
	// an effort variant that has since folded into its base row. The host still
	// treats that row as selected via modelMatches, so the row has to agree.
	const selected = Array.from(selectedModelSet);
	const isTicked = (id: string): boolean => selected.some((want) => modelMatches(want, id));
	const busy = loadingAction === 'config:selectedModels' || loadingAction === 'config:hiddenModels';

	if (catalogModels.length === 0) {
		return h('div', { className: 'agy-empty' }, h('span', { className: 'agy-empty-title' }, t('models.empty')));
	}

	const onRowClick = (id: string): void => {
		const plan = planChipClick({ id, hidden: Array.from(hiddenModelSet), selected });
		void (async () => {
			if (plan.hidden !== undefined && setHiddenModels !== undefined) await setHiddenModels(plan.hidden);
			if (plan.selected !== undefined) await setSelectedModels(plan.selected);
		})();
	};

	return h('div', { className: 'agy-model-list' },
		catalogModels.map((m) => {
			const denied = hiddenModelSet.has(m.id);
			// The tick shows EFFECTIVE visibility: a model that is both selected and
			// denied is not in the picker, so it must not read as chosen.
			const on = !denied && isTicked(m.id);
			const title = denied ? `${m.id}\n${t('models.deniedHint')}` : m.id;
			return h('div', {
				key: m.id,
				className: 'agy-model',
				'data-on': on ? 'true' : 'false',
				'data-denied': denied ? 'true' : 'false',
				title,
				onClick: () => { if (!busy) onRowClick(m.id); },
			},
				h('div', { className: 'agy-model-main' },
					h('span', { className: 'agy-model-name' }, m.name),
				),
				denied ? h('span', { className: 'agy-tag' }, t('models.deniedTag')) : null,
				h(Check, {
					checked: on,
					label: m.name,
					disabled: busy,
					onClick: () => onRowClick(m.id),
				}),
			);
		}),
	);
}
