// Antigravity console: the app shell (top bar, nav) and the connect panel.
//
// The page is a single column of sections — no cards inside cards, no pill
// badges stacked next to a title. Everything the panel can change is a row with
// its current value in the control; everything it can report is one line of
// text or one dot.

import { WRITE_TIMEOUT_MS } from '../api.ts';
import type { AccountPoolData } from '../../common/pool-types.ts';
import { type EffortLabels } from '../config-options.ts';
import { effortLabel } from '../../common/reasoning.ts';
import { useAgyTranslation, type LocaleLike, type Translator } from '../hooks/useTranslation.ts';
import { useAccounts } from '../hooks/useAccounts.ts';
import { useAuthFlow } from '../hooks/useAuthFlow.ts';
import { useConfig } from '../hooks/useConfig.ts';
import { agyGlyph } from '../agy-glyph.ts';
import { agyIcon } from '../icons.ts';
import { h, useEffect, useRef, useState } from '../react.ts';
import { acquireOverlaySuspend } from '../scroll-guard.ts';
import { useAgyStatus } from '../status.ts';
import { Button } from '../ui/Button.ts';
import { TextArea, TextField } from '../ui/Field.ts';
import { segGroup } from '../ui/SegGroup.ts';
import { Spinner } from '../ui/Spinner.ts';
import { Toast, type ToastNotice, type ToastType } from '../ui/Toast.ts';
import { renderConsoleNav, renderConsoleTabContent, type ConsoleTabId } from './ConsoleTabs.ts';

let rememberedConsoleTab: ConsoleTabId = 'accounts';

export function resetConsoleTabForTest(): void {
	rememberedConsoleTab = 'accounts';
}

/** Slightly longer than a bounded write, so a normal failure still shows its own toast. */
const BUSY_TIMEOUT_MS = WRITE_TIMEOUT_MS + 5_000;

/** Bound any action busy flag so a stalled fetch never leaves a spinner stuck. */
function useBusyAction(): [string | null, (value: string | null) => void] {
	const [loadingAction, setLoadingAction] = useState<string | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const set = (value: string | null): void => {
		setLoadingAction(value);
		if (timerRef.current !== null) clearTimeout(timerRef.current);
		timerRef.current = value === null ? null : setTimeout(() => {
			timerRef.current = null;
			setLoadingAction(null);
		}, BUSY_TIMEOUT_MS);
	};
	useEffect(() => () => {
		if (timerRef.current !== null) clearTimeout(timerRef.current);
	}, []);
	return [loadingAction, set];
}

function useConsoleToast(): {
	toast: ToastNotice | null;
	clearToast: () => void;
	showToast: (text: string, type?: ToastType) => void;
} {
	const [toast, setToast] = useState<ToastNotice | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => () => {
		// Unmount must not leave a pending timer writing state into a dead
		// component; a second same-text toast also used to be cleared early by the
		// FIRST toast's leftover timer.
		if (timerRef.current !== null) clearTimeout(timerRef.current);
	}, []);
	const showToast = (text: string, type: ToastType = 'info') => {
		setToast({ text, type, id: Date.now() });
		if (timerRef.current !== null) clearTimeout(timerRef.current);
		timerRef.current = setTimeout(() => {
			timerRef.current = null;
			setToast((prev) => (prev !== null && prev.text === text ? null : prev));
		}, 6000);
	};
	return { toast, clearToast: () => setToast(null), showToast };
}

export interface SettingsSectionProps {
	isModal?: boolean;
	onClose?: () => void;
	/** 'card' (default) keeps the settings/plugins-console chrome; 'page' renders
	 * a full sidebar page (top bar, nav, scrollable column). */
	layout?: 'card' | 'page';
	/** Open this tab instead of the remembered one (deep link, preview harness). */
	initialTab?: ConsoleTabId;
}

export function createSettingsSection(locale: LocaleLike): (props?: SettingsSectionProps) => unknown {
	return function AgySettingsSection(_props?: SettingsSectionProps): unknown {
		const layout = _props?.layout ?? 'card';
		const t = useAgyTranslation(locale);
		const { status, refresh } = useAgyStatus();
		const { toast, clearToast, showToast } = useConsoleToast();

		const [loadingAction, setLoadingAction] = useBusyAction();
		const [proxyInputs, setProxyInputs] = useState<Record<string, string>>({});
		const [editingProxyId, setEditingProxyId] = useState<string | null>(null);
		const [aliasInputs, setAliasInputs] = useState<Record<string, string>>({});
		const [editingAliasId, setEditingAliasId] = useState<string | null>(null);
		const [expandedModels, setExpandedModels] = useState<Record<string, boolean>>({});
		const [activeTab, setActiveTabState] = useState<ConsoleTabId>(() => _props?.initialTab ?? rememberedConsoleTab);

		const selectTab = (tab: ConsoleTabId): void => {
			rememberedConsoleTab = tab;
			setActiveTabState(tab);
		};

		useEffect(() => acquireOverlaySuspend(), []);

		// Cooldown expiry and quota countdowns are Date.now()-derived while the
		// payload itself does NOT change when they lapse — tick every 30s.
		const [, setTimeTick] = useState(0);
		useEffect(() => {
			const timer = setInterval(() => setTimeTick((n) => n + 1), 30_000);
			(timer as unknown as { unref?: () => void })?.unref?.();
			return () => clearInterval(timer);
		}, []);

		const auth = useAuthFlow({ status, refresh, showToast, setLoadingAction, t });
		const config = useConfig({ status, refresh, showToast, setLoadingAction, t });
		const accountActions = useAccounts({
			refresh, showToast, setLoadingAction, t,
			proxyInputs, setEditingProxyId, aliasInputs, setEditingAliasId,
		});

		const toggleExpand = (accId: string) => setExpandedModels((prev) => ({ ...prev, [accId]: !prev[accId] }));
		const authPhase = status?.auth?.phase ?? 'unknown';
		const pool = status?.pool;
		const catalogModels = status?.catalogModels ?? [];
		const accounts = pool?.accounts ?? [];

		if (status === null) {
			return h('div', { className: 'agy-empty' }, Spinner(), h('span', null, t('status.loading')));
		}

		const isAuthed = authPhase === 'ok' || accounts.length > 0;
		const refreshAllBusy = loadingAction === 'refresh:all' || (status.quotaRefreshing?.length ?? 0) > 0;
		const addAccount = (): void => {
			selectTab('accounts');
			auth.setAddingAccount(true);
		};
		const tabContent = renderConsoleTabContent({
			t, activeTab, onSelectTab: selectTab, status, pool, accounts,
			accountModels: status.accountModels, catalogModels,
			hiddenModelSet: new Set(status.hiddenModels ?? []),
			selectedModelSet: new Set(status.selectedModels ?? []),
			loadingAction, effortLabels: effortLabels(t),
			addAccountSection: renderConnectPanel(t, auth, pool, loadingAction !== null, loadingAction),
			onAdd: addAccount,
			proxyInputs, setProxyInputs, editingProxyId, setEditingProxyId,
			aliasInputs, setAliasInputs, editingAliasId, setEditingAliasId,
			expandedModels, toggleExpand,
			accountHandlers: { ...accountActions, beginReauth: auth.handleBeginReauth },
			setCfg: config.setCfg, setSelectedModels: config.setSelectedModels,
			setHiddenModels: (ids: ReadonlyArray<string>) => config.setCfg('hiddenModels', [...ids]),
		});
		const nav = renderConsoleNav({ t, activeTab, onSelectTab: selectTab });
		const head = renderHead({
			t, layout, isAuthed,
			isBusy: loadingAction !== null,
			refreshAllBusy,
			onAdd: addAccount,
			onRefreshAll: () => void accountActions.refreshQuota(),
		});

		return h('div', { className: layout === 'page' ? 'agy2-surface' : 'agy2-surface agy2-inline' },
			head,
			nav,
			h(Toast, { toast, onClose: clearToast, t }),
			layout === 'page'
				? h('div', { className: 'agy2-scroll' }, h('div', { className: 'agy2-page' }, tabContent))
				: h('div', { className: 'agy2-page' }, tabContent),
		);
	};
}

/**
 * The app bar: brand, live account health and the two global actions. It is the
 * same row in both layouts — only the surrounding chrome differs.
 */
function renderHead(params: {
	t: Translator;
	layout: 'card' | 'page';
	isAuthed: boolean;
	isBusy: boolean;
	refreshAllBusy: boolean;
	onAdd: () => void;
	onRefreshAll: () => void;
}): unknown {
	const { t, layout, isAuthed, isBusy, refreshAllBusy, onAdd, onRefreshAll } = params;
	return h('div', { className: layout === 'page' ? 'agy2-top' : 'agy2-cardhead' },
		h('div', { className: 'agy2-brand' },
			agyIcon(layout === 'page' ? 18 : 16),
			h('span', { className: 'agy2-brand-name' }, t('section.label')),
		),
		h('div', { className: 'agy2-status' },
			h('span', { className: 'agy-dot', 'data-tone': isAuthed ? 'ok' : 'warn' }),
			isAuthed ? t('status.ready') : t('status.needsAuth'),
		),
		h('div', { className: 'agy2-actions' },
			h(Button, {
				variant: 'icon',
				title: t('header.refreshQuota'),
				'aria-label': t('header.refreshQuota'),
				disabled: isBusy || refreshAllBusy,
				onClick: onRefreshAll,
			}, refreshAllBusy ? Spinner() : agyGlyph('refresh', 14)),
			h(Button, {
				variant: 'icon',
				title: t('account.add'),
				'aria-label': t('account.add'),
				disabled: isBusy,
				onClick: onAdd,
			}, agyGlyph('plus', 14)),
		),
	);
}

function renderConnectFields(
	t: Translator,
	auth: ReturnType<typeof useAuthFlow>,
	pool: AccountPoolData | undefined,
): unknown {
	return h('div', { className: 'agy2-panel-fields' },
		h(TextField, {
			key: 'alias',
			value: auth.aliasInput,
			placeholder: t('account.aliasPlaceholder'),
			ariaLabel: t('aria.aliasInput'),
			onChange: auth.setAliasInput,
		}),
		h(TextField, {
			key: 'proxy',
			value: auth.addProxyInput,
			placeholder: pool?.systemProxy ? `${t('account.proxyPlaceholder')} (${pool.systemProxy})` : t('account.proxyPlaceholder'),
			ariaLabel: t('aria.proxyInput'),
			onChange: auth.setAddProxyInput,
		}),
	);
}

function renderBrowserForm(
	t: Translator,
	auth: ReturnType<typeof useAuthFlow>,
	pool: AccountPoolData | undefined,
	isBusy: boolean,
	loadingAction: string | null,
): unknown {
	const opening = loadingAction === 'account:beginAdd';
	return h('div', { className: 'agy2-panel-fields' },
		renderConnectFields(t, auth, pool),
		h('div', { className: 'agy2-panel-actions' },
			h(Button, {
				variant: 'primary',
				disabled: isBusy,
				onClick: () => void auth.handleBeginAddAccount(),
			}, ...(opening ? [Spinner()] : [agyGlyph('externalLink', 13)]), opening ? t('auth.openingBrowser') : t('auth.openBrowser')),
			h(Button, { variant: 'ghost', onClick: () => void auth.handleCancelAddAccount() }, t('cancel')),
		),
		auth.flowPhase === 'failed'
			? h('div', { className: 'agy-note', 'data-tone': 'danger' },
				h('span', { className: 'agy-note-icon' }, agyGlyph('alert', 12)),
				h('div', { className: 'agy-note-body' }, auth.safeMessage(auth.poolAuth?.code)))
			: null,
	);
}

function renderTokenForm(
	t: Translator,
	auth: ReturnType<typeof useAuthFlow>,
	pool: AccountPoolData | undefined,
	isBusy: boolean,
	loadingAction: string | null,
): unknown {
	const importing = loadingAction === 'account:importToken';
	return h('div', { className: 'agy2-panel-fields' },
		h(TextArea, {
			key: 'token',
			value: auth.tokenInput,
			placeholder: t('auth.tokenPlaceholder'),
			ariaLabel: t('auth.tokenPlaceholder'),
			rows: 4,
			onChange: auth.setTokenInput,
		}),
		renderConnectFields(t, auth, pool),
		h('div', { className: 'agy2-panel-actions' },
			h(Button, {
				variant: 'primary',
				disabled: isBusy || !auth.tokenInput.trim(),
				onClick: () => void auth.handleImportToken(),
			}, ...(importing ? [Spinner()] : [agyGlyph('arrowDown', 13)]), importing ? t('auth.importingToken') : t('auth.importToken')),
			h(Button, { variant: 'ghost', onClick: () => void auth.handleCancelAddAccount() }, t('cancel')),
		),
	);
}

function renderWaitingForm(
	t: Translator,
	auth: ReturnType<typeof useAuthFlow>,
	isBusy: boolean,
	loadingAction: string | null,
): unknown {
	const { flowPhase, poolAuth } = auth;
	const activating = loadingAction === 'account:completeAdd';
	return h('div', { className: 'agy2-panel-fields' },
		h('div', { style: { display: 'flex', alignItems: 'center', gap: '7px', color: 'var(--agy-text-3)', fontSize: '11.5px' } },
			Spinner(),
			flowPhase === 'exchanging' ? t('auth.exchanging') : t('auth.waiting'),
		),
		poolAuth?.url
			? h('a', {
				href: poolAuth.url,
				target: '_blank',
				rel: 'noopener noreferrer',
				style: { display: 'inline-flex', alignItems: 'center', gap: '5px', color: 'var(--agy-accent)', fontSize: '12px', fontWeight: 500 },
			}, agyGlyph('externalLink', 12), t('auth.openManual'))
			: null,
		h('div', { className: 'agy2-panel-actions' },
			h(TextField, {
				key: 'code',
				value: auth.authCodeInput,
				placeholder: t('auth.codePlaceholder'),
				ariaLabel: t('aria.authCodeInput'),
				onChange: auth.setAuthCodeInput,
			}),
			h(Button, {
				variant: 'primary',
				disabled: isBusy || !auth.authCodeInput.trim(),
				onClick: () => void auth.handleCompleteAddAccount(),
			}, ...(activating ? [Spinner()] : []), activating ? t('auth.activating') : t('auth.activate')),
			h(Button, { variant: 'ghost', onClick: () => void auth.handleCancelAddAccount() }, t('cancel')),
		),
	);
}

/** The connect panel: two ways in, one panel, opened from the app bar. */
function renderConnectPanel(
	t: Translator,
	auth: ReturnType<typeof useAuthFlow>,
	pool: AccountPoolData | undefined,
	isBusy: boolean,
	loadingAction: string | null,
): unknown {
	const { addingAccount, flowActive } = auth;
	if (!addingAccount) return null;
	return h('div', { className: 'agy2-panel', role: 'group', 'aria-label': t('account.add') },
		h('div', { className: 'agy2-panel-head' },
			h('span', { className: 'agy2-panel-title' }, t('account.add')),
			h(Button, {
				variant: 'icon',
				size: 'sm',
				title: t('cancel'),
				'aria-label': t('cancel'),
				onClick: () => void auth.handleCancelAddAccount(),
			}, agyGlyph('close', 12)),
		),
		!flowActive
			? segGroup([
				h(Button, {
					key: 'browser',
					variant: !auth.importMode ? 'segActive' : 'seg',
					onClick: () => auth.setImportMode(false),
				}, t('auth.browserTab')),
				h(Button, {
					key: 'token',
					variant: auth.importMode ? 'segActive' : 'seg',
					onClick: () => auth.setImportMode(true),
				}, t('auth.tokenTab')),
			])
			: null,
		!flowActive
			? (auth.importMode
				? renderTokenForm(t, auth, pool, isBusy, loadingAction)
				: renderBrowserForm(t, auth, pool, isBusy, loadingAction))
			: renderWaitingForm(t, auth, isBusy, loadingAction),
	);
}

/**
 * Effort labels for the dropdowns. Localised when the locale defines the id,
 * otherwise agy's own English name (Low/Medium/High/Extra/Max) — the same names
 * the host's model menu shows, so both surfaces read identically.
 */
function effortLabels(t: Translator): EffortLabels {
	return {
		auto: t('config.effortAuto'),
		level: (id: string) => {
			const key = ('effort.' + id) as Parameters<Translator>[0];
			const localised = t(key);
			return localised === key ? effortLabel(id) : localised;
		},
	};
}
