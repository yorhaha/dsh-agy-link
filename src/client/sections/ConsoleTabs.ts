// Console navigation and the three tab bodies.
//
// The nav is text only: three names, no icons and no counters. A tab's state
// belongs in its own section header (how many models are visible, which policy
// is set), not in the navigation, so the nav never competes with the content.
//
// Sections own their headings; the panels own their rows. That is the whole
// composition rule for this page.

import { modelMatches } from '../../common/pool-types.ts';
import type { AccountPoolData, ManagedAccount } from '../../common/pool-types.ts';
import { catalogEfforts, type EffortLabels } from '../config-options.ts';
import type { Translator } from '../hooks/useTranslation.ts';
import { h } from '../react.ts';
import type { CatalogModelView, StatusPayload } from '../status.ts';
import { agyGlyph } from '../agy-glyph.ts';
import { agyIcon } from '../icons.ts';
import { Button } from '../ui/Button.ts';
import { Row } from '../ui/Row.ts';
import { segGroup } from '../ui/SegGroup.ts';
import { AccountsPanel, type AccountsPanelHandlers } from './AccountsPanel.ts';
import { ModelsPanel } from './ModelsPanel.ts';
import { renderOrchestratorRows } from './OrchestratorSettingsRows.ts';
import { RuntimeControlsSection } from './RuntimeControlsRows.ts';

export type ConsoleTabId = 'accounts' | 'models' | 'runtime';

export interface ConsoleTabsProps {
	t: Translator;
	activeTab: ConsoleTabId;
	onSelectTab: (tab: ConsoleTabId) => void;
	status: StatusPayload;
	pool: AccountPoolData | undefined;
	accounts: ManagedAccount[];
	accountModels?: Readonly<Record<string, ReadonlyArray<CatalogModelView>>>;
	catalogModels: ReadonlyArray<CatalogModelView>;
	hiddenModelSet: Set<string>;
	selectedModelSet: Set<string>;
	loadingAction: string | null;
	effortLabels: EffortLabels;
	addAccountSection: unknown;
	/** Opens the connect panel (the pageless CTA in the empty state). */
	onAdd: () => void;
	proxyInputs: Record<string, string>;
	setProxyInputs: (next: Record<string, string>) => void;
	editingProxyId: string | null;
	setEditingProxyId: (id: string | null) => void;
	aliasInputs: Record<string, string>;
	setAliasInputs: (next: Record<string, string>) => void;
	editingAliasId: string | null;
	setEditingAliasId: (id: string | null) => void;
	expandedModels: Record<string, boolean>;
	toggleExpand: (accId: string) => void;
	accountHandlers: AccountsPanelHandlers;
	setCfg: (key: string, value: unknown) => Promise<void>;
	setSelectedModels: (ids: ReadonlyArray<string>) => Promise<void>;
	setHiddenModels: (ids: ReadonlyArray<string>) => Promise<void>;
}

const TABS: ReadonlyArray<{ id: ConsoleTabId; label: 'tab.accounts' | 'tab.models' | 'tab.runtime' }> = [
	{ id: 'accounts', label: 'tab.accounts' },
	{ id: 'models', label: 'tab.models' },
	{ id: 'runtime', label: 'tab.runtime' },
];

export function renderConsoleNav(params: {
	t: Translator;
	activeTab: ConsoleTabId;
	onSelectTab: (tab: ConsoleTabId) => void;
}): unknown {
	return h('div', { className: 'agy2-nav', role: 'tablist' },
		...TABS.map((tab) => {
			const active = params.activeTab === tab.id;
			return h('button', {
				key: tab.id,
				type: 'button',
				role: 'tab',
				className: 'agy2-nav-item',
				'aria-selected': active,
				'data-tab': tab.id,
				onClick: () => params.onSelectTab(tab.id),
			}, params.t(tab.label));
		}),
	);
}

function sectionHead(title: string, meta?: string, action?: unknown): unknown {
	if (meta === undefined && action === undefined) {
		return h('div', { className: 'agy2-section-head' }, h('span', { className: 'agy2-section-title' }, title));
	}
	return h('div', { className: 'agy2-section-head' },
		h('span', { className: 'agy2-section-title' }, title),
		h('div', { className: 'agy2-section-tail' },
			meta !== undefined ? h('span', { className: 'agy2-section-meta' }, meta) : null,
			action ?? null,
		),
	);
}

/** Rows the picker actually shows, given both lists. */
function visibleModelCount(
	catalogModels: ReadonlyArray<CatalogModelView>,
	hiddenModelSet: Set<string>,
	selectedModelSet: Set<string>,
): number {
	if (catalogModels.length === 0) return 0;
	const unrestricted = selectedModelSet.size === 0;
	const selected = Array.from(selectedModelSet);
	return catalogModels.filter((m) =>
		!hiddenModelSet.has(m.id) && (unrestricted || selected.some((w) => modelMatches(w, m.id))),
	).length;
}

function renderEmptyAccounts(t: Translator, onAdd: () => void): unknown {
	return h('div', { className: 'agy-empty' },
		h('div', { style: { color: 'var(--agy-text-4)' } }, agyIcon(28)),
		h('span', { className: 'agy-empty-title' }, t('account.empty')),
		h('div', { style: { marginTop: '4px' } },
			h(Button, {
				variant: 'primary',
				onClick: onAdd,
			}, agyGlyph('plus', 13), t('account.add'))),
	);
}

function renderAccountsTab(p: ConsoleTabsProps): unknown {
	return h('div', { className: 'agy2-section' },
		p.addAccountSection,
		p.accounts.length === 0 && p.addAccountSection === null
			? renderEmptyAccounts(p.t, p.onAdd)
			: null,
		h(AccountsPanel, {
			t: p.t,
			pool: p.pool,
			accounts: p.accounts,
			accountModels: p.accountModels,
			loadingAction: p.loadingAction,
			quotaRefreshing: p.status.quotaRefreshing ?? [],
			proxyInputs: p.proxyInputs,
			setProxyInputs: p.setProxyInputs,
			editingProxyId: p.editingProxyId,
			setEditingProxyId: p.setEditingProxyId,
			aliasInputs: p.aliasInputs,
			setAliasInputs: p.setAliasInputs,
			editingAliasId: p.editingAliasId,
			setEditingAliasId: p.setEditingAliasId,
			expandedModels: p.expandedModels,
			toggleExpand: p.toggleExpand,
			handlers: p.accountHandlers,
		}),
	);
}

function renderDefaultEffortRow(p: ConsoleTabsProps): unknown {
	const { t, status, catalogModels, loadingAction, setCfg, effortLabels } = p;
	const value = status.defaultEffort;
	const levels = catalogEfforts(catalogModels);
	const configured = (value ?? '').trim().toLowerCase();
	const shown = configured !== '' && !levels.includes(configured) ? [...levels, configured] : levels;
	return h(Row, {
		key: 'default-effort',
		left: h('div', { className: 'agy-row-main' }, h('span', { className: 'agy-row-label' }, t('config.defaultEffort'))),
		right: segGroup([
			h(Button, {
				key: 'auto',
				variant: value === '' ? 'segActive' : 'seg',
				disabled: loadingAction === 'config:defaultEffort',
				onClick: () => void setCfg('defaultEffort', ''),
			}, t('effort.auto')),
			...shown.map((level) => h(Button, {
				key: level,
				variant: value === level ? 'segActive' : 'seg',
				disabled: loadingAction === 'config:defaultEffort',
				onClick: () => void setCfg('defaultEffort', level),
			}, effortLabels.level(level))),
		]),
	});
}

function renderModelsTab(p: ConsoleTabsProps): unknown {
	const { t, catalogModels, hiddenModelSet, selectedModelSet, setSelectedModels } = p;
	const visible = visibleModelCount(catalogModels, hiddenModelSet, selectedModelSet);
	const restricted = selectedModelSet.size > 0;
	// No allow-list is not "nothing selected and nothing visible": it is the
	// shipped default where every model is available. The header states that in
	// words instead of pre-ticking rows the user never picked.
	const meta = restricted
		? t('models.label', { selected: visible, total: catalogModels.length })
		: t('models.allVisible');
	return h('div', null,
		h('div', { className: 'agy2-section' },
			sectionHead(
				t('section.modelCatalog'),
				meta,
				// Scoped to the allow-list on purpose: it clears the SELECTION, and
				// says so. `hiddenModels` is the operator escape hatch (env can own
				// it) and wins over any selection, so a bulk write here would either
				// wipe a deliberate deny or silently do nothing; a struck row is
				// un-denied by clicking that row itself.
				restricted
					? h(Button, {
						variant: 'ghost',
						size: 'sm',
						disabled: p.loadingAction !== null,
						onClick: () => void setSelectedModels([]),
					}, t('models.clearSelection'))
					: null,
			),
			h(ModelsPanel, {
				t,
				catalogModels,
				hiddenModelSet,
				selectedModelSet,
				loadingAction: p.loadingAction,
				setSelectedModels,
				setHiddenModels: p.setHiddenModels,
			}),
		),
		h('div', { className: 'agy2-section' },
			sectionHead(t('section.thinkingOrchestrator')),
			h('div', { className: 'agy-rows' },
				renderDefaultEffortRow(p),
				...renderOrchestratorRows(t, p.status, catalogModels, p.loadingAction, p.setCfg, p.effortLabels),
			),
		),
	);
}

function renderRuntimeTab(p: ConsoleTabsProps): unknown {
	const { t, status, loadingAction, setCfg } = p;
	return h('div', null,
		h('div', { className: 'agy2-section' },
			sectionHead(t('section.execution')),
			h(RuntimeControlsSection, { t, status, loadingAction, setCfg }),
		),
		h('div', { className: 'agy2-section' },
			sectionHead(t('section.slashCommands')),
			h('div', { className: 'agy-cmdgroup' },
				h('div', { className: 'agy-cmdgroup-label' }, t('slash.directTitle')),
				h('div', { className: 'agy-cmdgroup-list' }, ...t('slash.directList').split(' · ').map((cmd) =>
					h('span', { key: cmd, className: 'agy-cmd' }, cmd))),
			),
			h('div', { className: 'agy-cmdgroup' },
				h('div', { className: 'agy-cmdgroup-label' }, t('slash.metaTitle')),
				h('div', { className: 'agy-cmdgroup-list' }, ...t('slash.metaList').split(' · ').map((cmd) =>
					h('span', { key: cmd, className: 'agy-cmd' }, cmd))),
			),
		),
	);
}

export function renderConsoleTabContent(p: ConsoleTabsProps): unknown {
	return p.activeTab === 'models'
		? renderModelsTab(p)
		: p.activeTab === 'runtime'
			? renderRuntimeTab(p)
			: renderAccountsTab(p);
}
