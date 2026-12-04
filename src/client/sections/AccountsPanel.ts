// The account block: identity, health, actions, quota families and the
// per-model breakdown.
//
// Rendering lives here; async actions come in as handlers from `useAccounts`,
// so busy scoping and host-derived progress survive tab switches and reloads.
//
// Layout is one left-aligned block per account, not a card in a card: identity
// on top, one row per quota family, and a quiet disclosure for model detail.

import { accountHasFamilyAccess, buildAccountModelRows, type AccountModelDisplayItem } from '../../common/account-models.ts';
import { accountHasArgon, argonSharesGoogleGroup, type AccountPlanTier, type AccountPoolData, type ManagedAccount } from '../../common/pool-types.ts';
import { resolveFamilyActiveIds } from './active-account-ids.ts';
import { accountDisplayAlias as aliasOf, type AliasTranslator } from './account-alias.ts';
import { resolveAccountPlanTier } from '../../common/plan-tier.ts';
import {
	accountAuthState,
	isAccountFullyCooling,
	isFamilyCooling,
	type AccountAuthState,
	type QuotaFamily,
} from '../../common/quota-bench.ts';
import { effortLabel } from '../../common/reasoning.ts';
import type { CatalogModelView } from '../status.ts';
import { h } from '../react.ts';
import { agyGlyph } from '../agy-glyph.ts';
import { Button } from '../ui/Button.ts';
import { Spinner } from '../ui/Spinner.ts';
import { renderInlineEditor } from './inline-editor.ts';
import type { Translator } from '../hooks/useTranslation.ts';
import { formatQuotaWindow, renderFamilyQuotaBar, renderQuotaUnavailableNote } from './QuotaPanel.ts';

export interface AccountsPanelHandlers {
	beginReauth?: (acc: ManagedAccount) => Promise<void>;
	refreshQuota: () => Promise<void>;
	saveProxy: (id: string) => Promise<void>;
	saveAlias: (id: string) => Promise<void>;
	clearCooldown: (id?: string, family?: QuotaFamily) => Promise<void>;
}

export interface AccountsPanelProps {
	t: Translator;
	pool: AccountPoolData | undefined;
	accounts: ManagedAccount[];
	accountModels?: Readonly<Record<string, ReadonlyArray<CatalogModelView>>>;
	loadingAction: string | null;
	/** Account ids the HOST reports as refreshing right now (survives tab switches and reloads). */
	quotaRefreshing?: readonly string[];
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
	handlers: AccountsPanelHandlers;
}

/** Everything one account block needs beyond the account record itself. */
interface CardCtx {
	now: number;
	pool: AccountPoolData | undefined;
	activeIds: Partial<Record<QuotaFamily, string>>;
	loadingAction: string | null;
	proxyInputs: Record<string, string>;
	editingProxyId: string | null;
	aliasInputs: Record<string, string>;
	editingAliasId: string | null;
	index: number;
}

/** A family the account cannot use renders nothing at all. */
function visibleFamilies(
	acc: ManagedAccount,
	hasClaude: boolean,
	hasOpenAi: boolean,
	discovered: ReadonlyArray<{ id: string }> | undefined,
): Array<{ label: string; key: 'google' | 'argon' | 'anthropic' | 'openai' }> {
	const out: Array<{ label: string; key: 'google' | 'argon' | 'anthropic' | 'openai' }> = [{ label: 'Gemini', key: 'google' }];
	// Argon is retired from the current line-up: a leftover `cooldowns.argon` from a
	// model this account can never serve is dead state, not a second quota book. A
	// stale cooldown alone must not materialise a phantom "Argon · — · 冷却中" row.
	const hasArgon = accountHasArgon(
		acc,
		undefined,
		discovered !== undefined ? { source: 'discovered', models: discovered } : undefined,
	);
	if (!argonSharesGoogleGroup(acc) && hasArgon) out.push({ label: 'Argon', key: 'argon' });
	if (hasClaude) out.push({ label: 'Claude', key: 'anthropic' });
	if (hasOpenAi) out.push({ label: 'GPT-OSS', key: 'openai' });
	return out;
}

const AUTH_REASONS = new Set(['auth', 'validation_required', 'tos_violation']);

/** Health of the account as one dot: idle / ok / warn / danger. */
function dotTone(acc: ManagedAccount, authState: AccountAuthState, fullyCooling: boolean): string {
	if (!acc.enabled) return 'idle';
	if (authState === 'review') return 'warn';
	if (authState !== 'healthy') return 'danger';
	return fullyCooling ? 'warn' : 'ok';
}

/** The one line that explains a problem, with its fix. */
function renderAuthNote(t: Translator, acc: ManagedAccount, authState: AccountAuthState): unknown {
	if (authState === 'healthy') return null;
	// The note must say which KIND of problem this is: only `relogin`/`tos` mean
	// "your login is gone". `review` is a flag awaiting proof, so it is amber and
	// tells the user the plugin is re-checking instead of begging for a re-login.
	const label = authState === 'tos'
		? t('status.tosBanned')
		: authState === 'validation'
			? t('status.validationRequired')
			: authState === 'review'
				? t('status.authReview')
				: t('status.authRequired');
	// The raw upstream error is machine noise on the visible line; it stays in the
	// tooltip so a support conversation can still quote it.
	const hint = authState === 'review' ? t('status.authReviewHint') : '';
	const actionUrl = extractActionUrl(acc.authError)
		?? (typeof acc.quotaUnavailable?.actionUrl === 'string' && acc.quotaUnavailable.actionUrl.startsWith('https://')
			? acc.quotaUnavailable.actionUrl
			: undefined);
	return h('div', {
		className: 'agy-note',
		'data-tone': authState === 'review' ? 'warn' : 'danger',
	},
		h('span', { className: 'agy-note-icon' }, agyGlyph('alert', 12)),
		h('div', { className: 'agy-note-body', title: acc.authError || label },
			label,
			hint !== '' ? h('span', { style: { marginLeft: '6px', opacity: 0.75 } }, hint) : null,
			actionUrl ? h('a', { href: actionUrl, target: '_blank', rel: 'noopener noreferrer', style: { marginLeft: '6px' } }, t('quota.verifyNow')) : null,
		),
	);
}

function extractActionUrl(text?: string): string | undefined {
	if (!text) return undefined;
	const m = text.match(/https:\/\/[^\s)\]>.,;"']+/);
	return m ? m[0] : undefined;
}

function renderPlanTag(t: Translator, tier: AccountPlanTier | undefined): unknown {
	if (!tier || tier === 'unknown') return null;
	return h('span', { className: 'agy-tag', title: t(`plan.${tier}` as never), 'data-tone': tier === 'ultra' ? 'accent' : undefined }, t(`plan.${tier}` as never));
}

function renderIdentity(t: Translator, acc: ManagedAccount, ctx: CardCtx, isEditingAlias: boolean, setEditingAliasId: (id: string | null) => void): unknown {
	const displayAlias = aliasOf(t as unknown as AliasTranslator, acc, ctx.index);
	// Inline rename: clicking the name itself opens the editor. The label IS the
	// affordance — no separate button, no pencil icon.
	const toggleAlias = (): void => setEditingAliasId(isEditingAlias ? null : acc.id);
	return h('div', { className: 'agy-acct-ident' },
		h('div', { className: 'agy-acct-line' },
			h('span', {
				className: 'agy-acct-name',
				title: `${t('account.renameTitle')} · ${displayAlias}`,
				role: 'button',
				tabIndex: 0,
				onClick: toggleAlias,
				onKeyDown: (e: { key?: string; preventDefault?: () => void }) => {
					if (e.key === 'Enter' || e.key === ' ') {
						e.preventDefault?.();
						toggleAlias();
					}
				},
			}, displayAlias),
			renderPlanTag(t, resolveAccountPlanTier(acc)),
			!acc.enabled ? h('span', { className: 'agy-tag', title: t('status.disabled') }, t('status.disabled')) : null,
		),
		h('div', { className: 'agy-acct-meta' },
			acc.email ? h('span', { title: acc.email }, acc.email) : null,
			// Only a per-account override is worth a label; the global proxy is not
			// this account's property.
			acc.proxyUrl ? h('span', { title: acc.proxyUrl, style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
				agyGlyph('globe', 10), t('status.proxy')) : null,
		),
	);
}

function renderActions(t: Translator, acc: ManagedAccount, ctx: CardCtx, authState: AccountAuthState, isSyncing: boolean, handlers: AccountsPanelHandlers, setEditingProxyId: (id: string | null) => void): unknown {
	const busy = (action: string): boolean => ctx.loadingAction === `${action}:${acc.id}`;
	const isEditingProxy = ctx.editingProxyId === acc.id;
	const effectiveProxy = acc.proxyUrl || ctx.pool?.systemProxy;
	const needsLogin = authState !== 'healthy';
	return h('div', { className: 'agy-acct-actions' },
		h(Button, {
			variant: 'icon',
			title: t('account.syncTitle'),
			'aria-label': t('account.sync'),
			disabled: isSyncing,
			onClick: () => void handlers.refreshQuota(),
		}, isSyncing ? Spinner() : agyGlyph('refresh', 13)),
		// Re-login is ALWAYS available (not only after an auth failure): the user
		// may want to re-authenticate a healthy account, switch its Google
		// identity, or refresh a token that Google revoked server-side.
		handlers.beginReauth ? h(Button, {
			variant: needsLogin ? 'default' : 'icon',
			size: needsLogin ? 'sm' : 'md',
			title: t('account.reauthTitle'),
			'aria-label': t('account.reauth'),
			disabled: busy('reauth'),
			onClick: () => void handlers.beginReauth!(acc),
		}, ...(busy('reauth') ? [Spinner()] : [agyGlyph('key', 13)]), ...(needsLogin ? [t('account.reauth')] : [])) : null,
		h(Button, {
			variant: isEditingProxy ? 'default' : 'icon',
			size: isEditingProxy ? 'sm' : 'md',
			title: effectiveProxy || t('proxy.placeholder'),
			'aria-label': t('proxy.button'),
			disabled: busy('proxy'),
			onClick: () => setEditingProxyId(isEditingProxy ? null : acc.id),
		}, agyGlyph('globe', 13)),
	);
}

function renderChildModels(t: Translator, childModels: readonly AccountModelDisplayItem[]): unknown {
	return h('div', { className: 'agy-models' },
		...childModels.map((model) => {
			const pct = typeof model.remainingFraction === 'number' ? Math.round(model.remainingFraction * 100) : null;
			const w = formatQuotaWindow(t, model.resetTime);
			const effortTag = model.efforts.length > 0 ? model.efforts.map(effortLabel).join(' · ') : '';
			return h('div', { key: `${model.family}-${model.id}`, className: 'agy-model-row' },
				h('span', { className: 'agy-model-row-name', title: `[${model.familyLabel}] ${model.name}` }, model.name),
				h('span', { className: 'agy-model-row-eff' }, effortTag),
				h('span', {
					className: 'agy-model-row-pct',
					'data-tone': pct !== null && pct <= 20 ? 'low' : undefined,
				}, pct === null ? '—' : `${pct}%`),
				h('span', { className: 'agy-bar-reset', title: w.resetText }, w.resetText),
			);
		}),
	);
}

/**
 * One account: head row, the problem line (if any), quota families, and the
 * model breakdown behind a disclosure.
 */
export function AccountsPanel(props: AccountsPanelProps): unknown {
	const {
		t, pool, accounts, accountModels, loadingAction, quotaRefreshing = [],
		proxyInputs, setProxyInputs, editingProxyId, setEditingProxyId, aliasInputs, setAliasInputs,
		editingAliasId, setEditingAliasId, expandedModels, toggleExpand, handlers,
	} = props;

	const now = Date.now();
	const activeIds = resolveFamilyActiveIds(pool);

	return accounts.map((acc: ManagedAccount, index: number) => {
		const authState = accountAuthState(acc);
		const fullyCooling = isAccountFullyCooling(acc, now);
		const isSyncing = loadingAction === `refresh:${acc.id}` || loadingAction === 'refresh:all' || quotaRefreshing.includes(acc.id);
		const hasClaude = accountHasFamilyAccess(acc, 'anthropic', accountModels?.[acc.id], now);
		const hasOpenAi = accountHasFamilyAccess(acc, 'openai', accountModels?.[acc.id], now);
		const childModels = buildAccountModelRows(acc, accountModels?.[acc.id]);
		const isExpanded = expandedModels[acc.id] ?? false;
		const ctx: CardCtx = {
			now, pool, activeIds, loadingAction,
			proxyInputs, editingProxyId, aliasInputs, editingAliasId,
			index,
		};
		const busy = (action: string): boolean => loadingAction === `${action}:${acc.id}`;
		const quotaNote = acc.quotaUnavailable !== undefined
			&& !(authState !== 'healthy' && AUTH_REASONS.has(acc.quotaUnavailable.reason))
			? renderQuotaUnavailableNote(t, acc)
			: null;

		return h('div', { key: acc.id, className: 'agy-acct' },
			h('div', { className: 'agy-acct-head' },
				h('span', { className: 'agy-dot', 'data-tone': dotTone(acc, authState, fullyCooling) }),
				renderIdentity(t, acc, ctx, editingAliasId === acc.id, setEditingAliasId),
				renderActions(t, acc, ctx, authState, isSyncing, handlers, setEditingProxyId),
			),
			// The editor sits right under the line that opened it, never at the
			// bottom of a long account block.
			editingAliasId === acc.id
				? renderAliasEditor(t, acc, ctx, aliasInputs, setAliasInputs, setEditingAliasId, busy, handlers)
				: null,
			editingProxyId === acc.id
				? renderProxyEditor(t, acc, ctx, proxyInputs, setProxyInputs, setEditingProxyId, busy, handlers)
				: null,
			renderAuthNote(t, acc, authState),
			quotaNote,
			h('div', { className: 'agy-acct-body' },
				...visibleFamilies(acc, hasClaude, hasOpenAi, accountModels?.[acc.id]).map(({ label, key }) => {
					const cooling = isFamilyCooling(acc, key, now);
					const isFamActive = Boolean(acc.enabled && authState === 'healthy' && !cooling && activeIds[key] === acc.id);
					return renderFamilyQuotaBar(t, label, key, acc, isSyncing, {
						isActive: isFamActive,
						clearingCooldown: loadingAction === `clearCooldown:${acc.id}:${key}`,
						onClearCooldown: () => void handlers.clearCooldown(acc.id, key),
					});
				}),
				childModels.length > 0 ? h('div', { className: 'agy-toggle-row' },
					h(Button, {
						variant: 'ghost',
						size: 'sm',
						'aria-expanded': isExpanded,
						onClick: () => toggleExpand(acc.id),
					},
						h('span', { className: 'agy-chev', 'data-open': isExpanded ? 'true' : 'false' }, agyGlyph('chevron', 11)),
						t('account.models'),
						h('span', { className: 'agy2-section-meta' }, String(childModels.length)),
					),
				) : null,
				childModels.length > 0 && isExpanded ? renderChildModels(t, childModels) : null,
			),
		);
	});
}

function renderAliasEditor(
	t: Translator,
	acc: ManagedAccount,
	ctx: CardCtx,
	aliasInputs: Record<string, string>,
	setAliasInputs: (next: Record<string, string>) => void,
	setEditingAliasId: (id: string | null) => void,
	busy: (action: string) => boolean,
	handlers: AccountsPanelHandlers,
): unknown {
	return renderInlineEditor({
		key: 'alias-body',
		value: aliasInputs[acc.id] ?? aliasOf(t as unknown as AliasTranslator, acc, ctx.index),
		placeholder: t('account.renamePlaceholder'),
		ariaLabel: t('aria.aliasInput'),
		saveLabel: t('proxy.save'),
		cancelLabel: t('cancel'),
		busy: busy('alias'),
		onChange: (next) => setAliasInputs({ ...aliasInputs, [acc.id]: next }),
		onSave: () => void handlers.saveAlias(acc.id),
		onCancel: () => setEditingAliasId(null),
	});
}

function renderProxyEditor(
	t: Translator,
	acc: ManagedAccount,
	ctx: CardCtx,
	proxyInputs: Record<string, string>,
	setProxyInputs: (next: Record<string, string>) => void,
	setEditingProxyId: (id: string | null) => void,
	busy: (action: string) => boolean,
	handlers: AccountsPanelHandlers,
): unknown {
	return renderInlineEditor({
		key: 'proxy-body',
		value: proxyInputs[acc.id] ?? acc.proxyUrl ?? '',
		placeholder: ctx.pool?.systemProxy ? `${t('proxy.placeholder')} (${ctx.pool.systemProxy})` : t('proxy.placeholder'),
		ariaLabel: t('aria.proxyInput'),
		saveLabel: t('proxy.save'),
		cancelLabel: t('cancel'),
		busy: busy('proxy'),
		onChange: (next) => setProxyInputs({ ...proxyInputs, [acc.id]: next }),
		onSave: () => void handlers.saveProxy(acc.id),
		onCancel: () => setEditingProxyId(null),
	});
}
