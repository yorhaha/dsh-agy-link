import './helpers/client-render.ts'
import { React, renderToStaticMarkup } from './helpers/client-render.ts'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import { defaultConfig } from '../src/common/types/config.ts'
import { defaultPoolData } from '../src/common/pool-types.ts'
import { zh } from '../src/client/locales/zh.ts'
import { en } from '../src/client/locales/en.ts'
import { es } from '../src/client/locales/es.ts'
import { ptBR } from '../src/client/locales/ptBR.ts'
import { renderConsoleNav, renderConsoleTabContent, type ConsoleTabId, type ConsoleTabsProps } from '../src/client/sections/ConsoleTabs.ts'
import { Button } from '../src/client/ui/Button.ts'
import { createSettingsSection, resetConsoleTabForTest } from '../src/client/sections/SettingsSection.ts'
import { disposeStatusPolling, publishStatusSnapshot } from '../src/client/status.ts'
import type { StatusPayload } from '../src/client/status.ts'

const nodeRequire = createRequire(import.meta.url)
const { JSDOM } = nodeRequire('jsdom') as { JSDOM: new (html?: string, opts?: Record<string, unknown>) => any }
const ReactDOMClient = nodeRequire('react-dom/client') as any
const testUtils = nodeRequire('react-dom/test-utils') as any
const createElement = (React as { createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown }).createElement

type El = { type?: unknown; props?: Record<string, unknown> & { className?: string; children?: unknown } };

/** Every `<Button>` element, in document order (its class is set inside Button). */
function collectButtons(node: unknown, out: El[] = []): El[] {
	if (node === null || typeof node !== 'object') return out;
	if (Array.isArray(node)) {
		for (const child of node) collectButtons(child, out);
		return out;
	}
	const el = node as El;
	if (el.type === Button) out.push(el);
	collectButtons(el.props?.children, out);
	return out;
}

function makeTranslator(dict: Record<string, string>) {
	return ((key: string, vars?: Record<string, string | number>) => {
		const raw = dict[key] ?? key
		return vars ? raw.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : raw
	}) as never
}

function baseStatus(): StatusPayload {
	const cfg = defaultConfig()
	return {
		...cfg,
		version: '0.6.76',
		auth: { phase: 'ok' },
		pool: {
			...defaultPoolData(),
			accounts: [
				{
					id: 'acc_primary',
					alias: 'Primary',
					dir: '',
					enabled: true,
					createdAt: 1,
					cooldowns: {},
					quotas: { google: { remainingFraction: 0.9, updatedAt: Date.now() } },
				},
			],
		},
		catalogModels: [
			{ id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] },
			{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] },
			{ id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
		],
		accountModels: {},
		quotaRefreshing: [],
		hiddenModels: [],
		selectedModels: [],
		acpStatus: { activeProcesses: 1, sessions: 1, keys: [] },
	} as unknown as StatusPayload
}

function baseTabProps(tab: ConsoleTabId, dict: Record<string, string> = zh): ConsoleTabsProps {
	const status = baseStatus()
	return {
		t: makeTranslator(dict),
		activeTab: tab,
		onSelectTab: () => {},
		status,
		pool: status.pool,
		accounts: status.pool?.accounts ?? [],
		accountModels: status.accountModels,
		catalogModels: status.catalogModels ?? [],
		hiddenModelSet: new Set(),
		selectedModelSet: new Set(),
		loadingAction: null,
		effortLabels: { auto: 'auto', level: (x) => x },
		addAccountSection: null,
		onAdd: () => {},
		proxyInputs: {},
		setProxyInputs: () => {},
		editingProxyId: null,
		setEditingProxyId: () => {},
		aliasInputs: {},
		setAliasInputs: () => {},
		editingAliasId: null,
		setEditingAliasId: () => {},
		expandedModels: {},
		toggleExpand: () => {},
		accountHandlers: {
			beginReauth: async () => {},
			refreshQuota: async () => {},
			saveProxy: async () => {},
			saveAlias: async () => {},
			clearCooldown: async () => {},
		},
		setCfg: async () => {},
		setSelectedModels: async () => {},
		setHiddenModels: async () => {},
	}
}

test('the console nav is three text tabs, and each tab owns one concern', () => {
	const nav = renderToStaticMarkup(createElement('div', null, renderConsoleNav({
		t: makeTranslator(zh),
		activeTab: 'accounts',
		onSelectTab: () => {},
	})))
	for (const tab of ['accounts', 'models', 'runtime']) {
		assert.ok(nav.includes(`data-tab="${tab}"`), `nav renders the ${tab} tab`)
	}
	assert.equal(nav.includes('data-tab="features"'), false, 'the slash-command legend lives inside Runtime, not in its own tab')
	assert.equal(nav.includes('agy2-tab-count'), false, 'a tab carries no counter; state belongs to the section that owns it')
	assert.match(nav, /aria-selected="true"[^>]*data-tab="accounts"|data-tab="accounts"[^>]*aria-selected="true"/)

	// 1. Accounts: the account block with its families, and none of the other tabs.
	const accountsHtml = renderToStaticMarkup(createElement('div', null, renderConsoleTabContent(baseTabProps('accounts'))))
	assert.ok(accountsHtml.includes('agy-acct'), 'the accounts tab renders account blocks')
	assert.ok(accountsHtml.includes(zh['status.ready']) || accountsHtml.includes('Gemini'), 'the account and its quota are on screen')
	assert.equal(accountsHtml.includes(zh['config.orchestratorPlanner']), false)
	assert.equal(accountsHtml.includes(zh['config.permissionMode']), false)

	// 2. Models: visibility list + thinking/orchestrator rows.
	const modelsHtml = renderToStaticMarkup(createElement('div', null, renderConsoleTabContent(baseTabProps('models'))))
	assert.ok(modelsHtml.includes(zh['section.modelCatalog']))
	assert.ok(modelsHtml.includes('Gemini 4 Neon'))
	assert.ok(modelsHtml.includes(zh['section.thinkingOrchestrator']))
	assert.ok(modelsHtml.includes(zh['config.orchestratorPlanner']))
	assert.equal(modelsHtml.includes(zh['config.permissionMode']), false)

	// 3. Runtime: execution controls and the slash-command legend.
	const runtimeHtml = renderToStaticMarkup(createElement('div', null, renderConsoleTabContent(baseTabProps('runtime'))))
	assert.ok(runtimeHtml.includes(zh['section.execution']))
	assert.ok(runtimeHtml.includes(zh['config.permissionMode']))
	assert.ok(runtimeHtml.includes(zh['config.transport']))
	assert.ok(runtimeHtml.includes(zh['section.slashCommands']))
	assert.ok(runtimeHtml.includes('/aplan'), 'each slash command is its own chip')
	assert.equal(runtimeHtml.includes(zh['section.modelCatalog']), false)

	// 4. All 4 locales define every tab & section key.
	const keys = [
		'tab.accounts', 'tab.models', 'tab.runtime',
		'section.modelCatalog', 'section.thinkingOrchestrator', 'section.execution', 'section.slashCommands',
	] as const
	for (const dict of [zh, en, es, ptBR]) {
		for (const k of keys) {
			assert.ok(typeof dict[k] === 'string' && dict[k].length > 0, `missing locale key ${k}`)
		}
	}
})

test('the bulk action clears the allow-list only, and says so', () => {
	// A selection is the one thing it can undo: clicking it returns the picker to
	// "no restriction" in a single write.
	const writes: Array<ReadonlyArray<string>> = []
	const restricted = {
		...baseTabProps('models'),
		selectedModelSet: new Set(['gemini-4-neon']),
		setSelectedModels: async (ids: ReadonlyArray<string>) => { writes.push(ids) },
	}
	const clear = collectButtons(renderConsoleTabContent(restricted))
		.find((b) => b.props?.children === zh['models.clearSelection'])
	assert.ok(clear, 'a restricted list offers the action')
	;(clear as unknown as { props: { onClick: () => void } }).props.onClick()
	assert.deepEqual(writes, [[]], 'and writes the empty allow-list (host: no restriction)')

	// A deny-list restriction is NOT a selection: `hiddenModels` is the operator
	// escape hatch and wins over any selection, so a bulk write would either wipe
	// it or silently do nothing. The struck row carries its own fix instead.
	const denyOnly = { ...baseTabProps('models'), hiddenModelSet: new Set(['gemini-4-neon']) }
	const denyHtml = renderToStaticMarkup(createElement('div', null, renderConsoleTabContent(denyOnly)))
	assert.equal(denyHtml.includes(zh['models.clearSelection']), false, 'no bulk action for a deny-only restriction')
	assert.ok(denyHtml.includes(zh['models.deniedTag']), 'the row states why it is hidden')
	assert.equal(denyHtml.includes('agy-model-list'), true)
	assert.equal(denyHtml.includes(zh['models.allVisible']), true, 'an empty allow-list still reads as "all available"')
})

test('the empty pool offers the one action that fixes it', () => {
	const status = baseStatus()
	const props = {
		...baseTabProps('accounts'),
		status: { ...status, auth: { phase: 'idle' }, pool: { ...status.pool!, accounts: [] } } as unknown as StatusPayload,
		pool: { ...status.pool!, accounts: [] },
		accounts: [],
	}
	const html = renderToStaticMarkup(createElement('div', null, renderConsoleTabContent(props)))
	assert.ok(html.includes(zh['account.empty']), 'the empty state names what is missing')
	assert.ok(html.includes(zh['account.add']), 'and offers the connect action')
})

test('SettingsSection switches tabs interactively, remembers selection, and jumps to accounts when adding', async () => {
	resetConsoleTabForTest()
	const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
	const prevDoc = (globalThis as any).document
	const prevWin = (globalThis as any).window
	const prevAct = (globalThis as any).IS_REACT_ACT_ENVIRONMENT
	;(globalThis as any).document = dom.window.document
	;(globalThis as any).window = dom.window
	;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
	const prevFetch = globalThis.fetch
	Object.defineProperty(globalThis, 'fetch', {
		configurable: true,
		writable: true,
		value: async (_url: string) => {
			return { ok: true, status: 200, json: async () => baseStatus() }
		},
	})
	publishStatusSnapshot(baseStatus() as never)

	const locale = {
		bind: () => makeTranslator(en),
		subscribe: () => () => {},
	}
	const AgySettingsSection = createSettingsSection(locale as never)
	const container = dom.window.document.createElement('div')
	dom.window.document.body.appendChild(container)
	const root = ReactDOMClient.createRoot(container)
	try {
		await testUtils.act(async () => {
			root.render(createElement(AgySettingsSection as never))
			await new Promise((r) => setTimeout(r, 15))
		})
		const modelsTabBtn = container.querySelector('[data-tab="models"]') as HTMLButtonElement | null
		assert.ok(modelsTabBtn)
		await testUtils.act(async () => { modelsTabBtn.click() })
		assert.equal(modelsTabBtn.getAttribute('aria-selected'), 'true')
		assert.ok((container.textContent ?? '').includes(en['section.thinkingOrchestrator']))

		// Unmount + remount remembers the selected tab
		await testUtils.act(async () => { root.unmount() })
		const root2 = ReactDOMClient.createRoot(container)
		await testUtils.act(async () => {
			root2.render(createElement(AgySettingsSection as never))
			await new Promise((r) => setTimeout(r, 15))
		})
		assert.equal(container.querySelector('[data-tab="models"]')?.getAttribute('aria-selected'), 'true')

		// The app-bar connect action returns to Accounts and opens the panel.
		const addBtn = container.querySelector(`[aria-label="${en['account.add']}"]`) as HTMLButtonElement | null
		assert.ok(addBtn, 'the app bar exposes the connect action by its accessible name')
		await testUtils.act(async () => { addBtn.click() })
		assert.equal(container.querySelector('[data-tab="accounts"]')?.getAttribute('aria-selected'), 'true')
		assert.ok((container.textContent ?? '').includes(en['auth.openBrowser']))
		await testUtils.act(async () => { root2.unmount() })
	} finally {
		disposeStatusPolling()
		resetConsoleTabForTest()
		Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: prevFetch })
		;(globalThis as any).document = prevDoc
		;(globalThis as any).window = prevWin
		;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevAct
		dom.window.close()
	}
})
