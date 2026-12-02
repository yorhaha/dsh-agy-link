// Dev-only: render the Antigravity console page to static HTML for visual review.
//
// The real page lives inside the DSH web shell, which needs a session token to
// open. This harness renders the SAME components (client/ui + client/sections)
// through react-dom/server into a standalone document that carries the host
// design tokens, so every visual review — before/after a redesign, light/dark,
// wide/narrow — is one command away.
//
//   node --experimental-transform-types scripts/preview-console.mts [outDir]
//
// Output: <outDir>/{accounts,models,runtime}-{light,dark}-{wide,narrow}.html
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const nodeRequire = createRequire(import.meta.url)
const React = nodeRequire('react') as Record<string, unknown>
;(globalThis as unknown as { require: (id: string) => unknown }).require = (id: string) =>
  id === 'react' ? React : nodeRequire(id)

const { renderToStaticMarkup } = nodeRequire('react-dom/server') as { renderToStaticMarkup(node: unknown): string }
const { JSDOM } = nodeRequire('jsdom') as { JSDOM: new (html?: string, opts?: Record<string, unknown>) => any }
const ReactDOMClient = nodeRequire('react-dom/client') as any
const testUtils = nodeRequire('react-dom/test-utils') as any
const createElement = (React as { createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown }).createElement

const outDir = resolve(process.argv[2] ?? '/tmp/agy-preview')
const WIDE = 1180
const NARROW = 430

/**
 * The host's design tokens, copied from
 * @deepseek-ai/dsh-client-ui-theme/styles/design-platform.css. Only the static
 * palette and the aliases the console paints with are kept; values are the
 * host's, so a preview colour is the colour the app shows.
 */
const HOST_TOKENS = `
body {
  --dsw-static-amber-100: rgb(254, 245, 231);
  --dsw-static-amber-400: rgb(247, 173, 49);
  --dsw-static-amber-500: rgb(245, 158, 11);
  --dsw-static-amber-600: rgb(221, 134, 41);
  --dsw-static-blue-50: rgb(239, 246, 255);
  --dsw-static-blue-100: rgb(219, 234, 254);
  --dsw-static-blue-300: rgb(147, 197, 253);
  --dsw-static-blue-400: rgb(96, 165, 250);
  --dsw-static-blue-500: rgb(59, 130, 246);
  --dsw-static-blue-600: rgb(37, 99, 235);
  --dsw-static-blue-800: rgb(30, 64, 175);
  --dsw-static-blue-900: rgb(14, 48, 116);
  --dsw-static-deepseek-50: rgb(237, 243, 254);
  --dsw-static-deepseek-100: rgb(228, 237, 253);
  --dsw-static-deepseek-200: rgb(211, 226, 255);
  --dsw-static-deepseek-300: rgb(183, 200, 254);
  --dsw-static-deepseek-400: rgb(122, 170, 255);
  --dsw-static-deepseek-500: rgb(65, 118, 230);
  --dsw-static-deepseek-600: rgb(72, 104, 178);
  --dsw-static-deepseek-800: rgb(52, 65, 91);
  --dsw-static-deepseek-900: rgb(40, 49, 66);
  --dsw-static-green-100: rgb(230, 250, 237);
  --dsw-static-green-400: rgb(78, 209, 126);
  --dsw-static-green-500: rgb(34, 197, 94);
  --dsw-static-green-900: rgb(35, 60, 44);
  --dsw-static-neutral-00: rgb(255, 255, 255);
  --dsw-static-neutral-50: rgb(250, 250, 250);
  --dsw-static-neutral-100: rgb(245, 245, 245);
  --dsw-static-neutral-150: rgb(237, 237, 237);
  --dsw-static-neutral-200: rgb(229, 229, 229);
  --dsw-static-neutral-300: rgb(212, 212, 212);
  --dsw-static-neutral-400: rgb(162, 164, 166);
  --dsw-static-neutral-500: rgb(127, 130, 135);
  --dsw-static-neutral-600: rgb(84, 85, 87);
  --dsw-static-neutral-700: rgb(60, 60, 61);
  --dsw-static-neutral-800: rgb(41, 41, 41);
  --dsw-static-neutral-900: rgb(15, 15, 15);
  --dsw-static-neutral-1000: rgb(0, 0, 0);
  --dsw-static-neutral-bluish-00: rgb(255, 255, 255);
  --dsw-static-neutral-bluish-50: rgb(249, 250, 251);
  --dsw-static-neutral-bluish-55: rgb(245, 247, 250);
  --dsw-static-neutral-bluish-60: rgb(245, 246, 247);
  --dsw-static-neutral-bluish-75: rgb(241, 243, 245);
  --dsw-static-neutral-bluish-90: rgb(237, 240, 244);
  --dsw-static-neutral-bluish-100: rgb(235, 238, 242);
  --dsw-static-neutral-bluish-150: rgb(233, 236, 242);
  --dsw-static-neutral-bluish-200: rgb(225, 229, 238);
  --dsw-static-neutral-bluish-300: rgb(207, 211, 214);
  --dsw-static-neutral-bluish-400: rgb(173, 178, 184);
  --dsw-static-neutral-bluish-500: rgb(151, 157, 166);
  --dsw-static-neutral-bluish-600: rgb(129, 133, 140);
  --dsw-static-neutral-bluish-700: rgb(97, 102, 107);
  --dsw-static-neutral-bluish-750: rgb(67, 69, 74);
  --dsw-static-neutral-bluish-800: rgb(53, 54, 56);
  --dsw-static-neutral-bluish-850: rgb(44, 44, 46);
  --dsw-static-neutral-bluish-875: rgb(35, 35, 36);
  --dsw-static-neutral-bluish-900: rgb(27, 27, 28);
  --dsw-static-neutral-bluish-950: rgb(21, 21, 23);
  --dsw-static-neutral-bluish-1000: rgb(15, 17, 21);
  --dsw-static-red-50: rgb(254, 242, 242);
  --dsw-static-red-100: rgb(254, 226, 226);
  --dsw-static-red-400: rgb(242, 90, 90);
  --dsw-static-red-500: rgb(239, 68, 68);
  --dsw-static-red-600: rgb(236, 19, 19);
  --dsw-static-red-900: rgb(87, 12, 12);
  --dsw-static-violet-400: rgb(167, 139, 250);
  --dsw-static-violet-600: rgb(124, 58, 237);

  --dsw-font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;

  --dsw-alias-bg-base: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-bg-layer-1: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-bg-layer-2: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-bg-layer-3: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-bg-overlay: var(--dsw-static-neutral-bluish-150);
  --dsw-alias-border-l1: rgba(0, 0, 0, 0.04);
  --dsw-alias-border-l2: rgba(0, 0, 0, 0.1);
  --dsw-alias-border-l3: rgba(0, 0, 0, 0.12);
  --dsw-alias-border-l4: rgba(0, 0, 0, 0.16);
  --dsw-alias-brand-primary: var(--dsw-static-neutral-bluish-1000);
  --dsw-alias-brand-text: var(--dsw-static-neutral-bluish-1000);
  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-1000);
  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-700);
  --dsw-alias-label-tertiary: var(--dsw-static-neutral-bluish-600);
  --dsw-alias-label-caption: var(--dsw-static-neutral-bluish-400);
  --dsw-alias-label-on-color: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-state-business-primary: var(--dsw-static-deepseek-500);
  --dsw-alias-state-business-tertiary: var(--dsw-static-deepseek-100);
  --dsw-alias-state-success-primary: var(--dsw-static-green-500);
  --dsw-alias-state-success-secondary: var(--dsw-static-green-400);
  --dsw-alias-state-success-tertiary: var(--dsw-static-green-100);
  --dsw-alias-state-warn-primary: var(--dsw-static-amber-500);
  --dsw-alias-state-warn-secondary: var(--dsw-static-amber-400);
  --dsw-alias-state-error-primary: var(--dsw-static-red-600);
  --dsw-alias-state-error-secondary: var(--dsw-static-red-400);
  --dsw-alias-state-idle-primary: var(--dsw-static-neutral-300);
  --dsw-alias-interactive-bg-hover: rgba(38, 49, 72, 0.06);
  --dsw-alias-interactive-bg-active: rgba(38, 49, 72, 0.1);
  --dsw-alias-interactive-bg-hover-solid: var(--dsw-static-neutral-bluish-75);
  --dsw-alias-button-primary-fill: var(--dsw-alias-brand-primary);
  --dsw-alias-card-fill: var(--dsw-static-neutral-50);
  --dsw-alias-markdown-code-block: var(--dsw-static-neutral-bluish-50);
}

body[data-ds-dark-theme] {
  --dsw-alias-bg-base: var(--dsw-static-neutral-bluish-950);
  --dsw-alias-bg-layer-1: var(--dsw-static-neutral-bluish-875);
  --dsw-alias-bg-layer-2: var(--dsw-static-neutral-bluish-850);
  --dsw-alias-bg-layer-3: var(--dsw-static-neutral-bluish-800);
  --dsw-alias-bg-overlay: var(--dsw-static-neutral-bluish-700);
  --dsw-alias-border-l1: rgba(255, 255, 255, 0.06);
  --dsw-alias-border-l2: rgba(255, 255, 255, 0.12);
  --dsw-alias-border-l3: rgba(255, 255, 255, 0.16);
  --dsw-alias-border-l4: rgba(255, 255, 255, 0.2);
  --dsw-alias-brand-primary: var(--dsw-static-neutral-bluish-1000);
  --dsw-alias-brand-text: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-50);
  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-300);
  --dsw-alias-label-tertiary: var(--dsw-static-neutral-bluish-400);
  --dsw-alias-label-caption: var(--dsw-static-neutral-bluish-600);
  --dsw-alias-label-on-color: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-state-business-primary: var(--dsw-static-deepseek-400);
  --dsw-alias-state-business-tertiary: var(--dsw-static-deepseek-800);
  --dsw-alias-state-success-primary: var(--dsw-static-green-500);
  --dsw-alias-state-success-secondary: var(--dsw-static-green-400);
  --dsw-alias-state-success-tertiary: var(--dsw-static-green-900);
  --dsw-alias-state-warn-primary: var(--dsw-static-amber-500);
  --dsw-alias-state-warn-secondary: var(--dsw-static-amber-400);
  --dsw-alias-state-error-primary: var(--dsw-static-red-400);
  --dsw-alias-state-error-secondary: var(--dsw-static-red-400);
  --dsw-alias-state-idle-primary: var(--dsw-static-neutral-600);
  --dsw-alias-interactive-bg-hover: rgba(255, 255, 255, 0.08);
  --dsw-alias-interactive-bg-active: rgba(255, 255, 255, 0.12);
  --dsw-alias-interactive-bg-hover-solid: var(--dsw-static-neutral-bluish-800);
  --dsw-alias-button-primary-fill: var(--dsw-static-neutral-bluish-1000);
  --dsw-alias-card-fill: var(--dsw-static-neutral-bluish-850);
  --dsw-alias-markdown-code-block: var(--dsw-static-neutral-bluish-900);
}
`

const PREVIEW_BASE = `
html, body { margin: 0; padding: 0; height: 100%; }
body { background: var(--dsw-alias-bg-base); }
`

/** Fixtures: one healthy Ultra account with cooling families, one broken one. */
function statusFixture(options: { accounts?: boolean } = {}): Record<string, unknown> {
  const hour = 3_600_000
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString()
  const catalog = [
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high'] },
    { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', efforts: ['low', 'high'] },
    { id: 'gemini-4-argon', name: 'Gemini 4 Argon', efforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', efforts: ['low', 'medium'] },
    { id: 'gemini-3.1-flash-image', name: 'Gemini 3.1 Flash Image' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', efforts: ['low', 'medium'] },
    { id: 'gpt-oss-120b', name: 'GPT-OSS 120B', efforts: ['low', 'high'] },
    { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
    { id: 'gemini-pro-orchestrator-g1-pro', name: 'Orchestrator (G1 Pro)' },
  ]
  const base: Record<string, any> = {
    bin: '/usr/local/bin/agy',
    version: '1.5.15',
    enabled: true,
    permissionMode: 'auto',
    sandbox: true,
    transport: 'acp',
    backgroundWakeup: false,
    mcpBridge: false,
    agent: '',
    defaultModel: '',
    defaultEffort: 'high',
    orchestratorPlannerModel: 'gemini-4-neon',
    orchestratorPlannerEffort: '',
    orchestratorExecutorModel: '',
    orchestratorExecutorEffort: '',
    auth: { phase: 'ok' },
    acpStatus: { activeProcesses: 2, sessions: 1, keys: [], drainingProcesses: 1, strayProcesses: 0, reapedStrays: 0 },
    catalogModels: catalog,
    accountModels: {
      acc_primary: catalog.filter((m) => !m.id.startsWith('gemini-pro-orchestrator')),
    },
    hiddenModels: ['gemini-3.8-flash'],
    selectedModels: [],
    quotaRefreshing: [],
    pool: {
      version: 1,
      primaryAccountId: 'acc_primary',
      systemProxy: 'http://127.0.0.1:1087',
      accounts: [
        {
          id: 'acc_primary',
          alias: '主账号（系统登录）',
          defaultAlias: true,
          systemHome: true,
          email: 'qiuhaoran.dev@gmail.com',
          dir: '',
          enabled: true,
          createdAt: Date.now() - 86400000 * 30,
          lastUsedAt: Date.now() - 60000,
          planTier: 'ultra',
          proxyUrl: 'http://127.0.0.1:7890',
          cooldowns: {
            anthropic: { cooldownUntil: Date.now() + 18 * 60_000, reason: '429 Rate Limit', consecutiveFailures: 2 },
          },
          modelCooldowns: {
            'gemini-3.1-flash-image': { cooldownUntil: Date.now() + 25 * 60_000, reason: '429', consecutiveFailures: 1 },
          },
          quotas: {
            google: {
              remainingFraction: 0.82,
              resetTime: iso(2 * hour + 12 * 60_000),
              weeklyFraction: 0.61,
              weeklyResetTime: iso(3 * 24 * hour),
              description: 'Gemini Models (includes Gemini 4 Argon)',
              updatedAt: Date.now() - 40_000,
              models: [
                { modelId: 'gemini-4-neon', displayName: 'Neon', remainingFraction: 0.82, resetTime: iso(2 * hour) },
                { modelId: 'gemini-4-carbon', displayName: 'Carbon', remainingFraction: 0.74, resetTime: iso(2 * hour) },
              ],
            },
            anthropic: {
              remainingFraction: 0.12,
              resetTime: iso(40 * 60_000),
              weeklyFraction: 0.88,
              weeklyResetTime: iso(5 * 24 * hour),
              updatedAt: Date.now() - 40_000,
            },
            openai: {
              remainingFraction: 0.45,
              resetTime: iso(63 * 60_000),
              weeklyFraction: 0.38,
              weeklyResetTime: iso(4 * 24 * hour),
              updatedAt: Date.now() - 40_000,
            },
          },
        },
        {
          id: 'acc_backup',
          alias: '备用 Google 账号 2',
          defaultAlias: true,
          dir: '/Users/me/.agy/acc_backup',
          email: 'backup.work@gmail.com',
          enabled: false,
          createdAt: Date.now() - 86400000 * 4,
          planTier: 'free',
          authRequired: true,
          authError: 'invalid_grant: token revoked',
          cooldowns: {},
          quotas: {
            google: { weeklyFraction: 0.03, weeklyResetTime: iso(2 * 24 * hour), updatedAt: Date.now() - 3 * hour },
          },
          quotaUnavailable: { reason: 'validation_required', since: Date.now() - 3 * hour, actionUrl: 'https://accounts.google.com/verify' },
        },
      ],
    },
  }
  if (options.accounts === false) {
    base.pool = { version: 1, primaryAccountId: '', systemAccounts: [], accounts: [] }
    base.auth = { phase: 'idle' }
    base.accountModels = {}
  }
  return base
}

const translator = (dict: Record<string, string>) => (key: string, vars?: Record<string, string | number>) => {
  const raw = dict[key] ?? key
  return vars === undefined ? raw : raw.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ''))
}

async function renderTab(tab: string, theme: 'light' | 'dark', width: number, layout: 'page' | 'card' = 'page'): Promise<{ html: string }> {
  ;(globalThis as unknown as { window: unknown }).window = {
    innerWidth: width,
    addEventListener() {},
    removeEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  }
  const { zh } = await import('../src/client/locales/zh.ts')
  const { publishStatusSnapshot } = await import('../src/client/status.ts')
  const { createSettingsSection } = await import('../src/client/sections/SettingsSection.ts')
  const { GLOBAL_CSS } = await import('../src/client/global-css.ts')
  const { APP_CSS } = await import('../src/client/console-app-css.ts')

  publishStatusSnapshot(statusFixture() as never)
  const locale = { bind: () => translator(zh as unknown as Record<string, string>), subscribe: () => () => {} }
  const Section = createSettingsSection(locale as never)
  // The page shell (ConsolePage) only measures its own box; the surface and the
  // narrow flag are all it adds, so the harness reproduces them for any tab.
  const markup = renderToStaticMarkup(
    (React as any).createElement(
      'div',
      { className: 'agy2-root', 'data-narrow': width < 640 ? 'true' : 'false' },
      (React as any).createElement(Section, { layout, initialTab: tab }),
    ),
  )
  const wrapped = layout === 'card'
    ? `<div style="max-width:860px;margin:24px auto;padding:18px 18px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-2)">${markup}</div>`
    : markup
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>Antigravity console — ${tab} (${theme}, ${width}px)</title>
<style>${HOST_TOKENS}</style>
<style>${PREVIEW_BASE}</style>
<style>${GLOBAL_CSS}</style>
<style>${APP_CSS}</style>
</head>
<body${theme === 'dark' ? ' data-ds-dark-theme' : ''}>
${wrapped}
</body></html>`
  return { html }
}

function pageDocument(markup: string, theme: 'light' | 'dark', title: string): string {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>${title}</title>
<style>${HOST_TOKENS}</style>
<style>${PREVIEW_BASE}</style>
<style>${GLOBAL_CSS_CACHED}</style>
<style>${APP_CSS_CACHED}</style>
</head>
<body${theme === 'dark' ? ' data-ds-dark-theme' : ''}>
${markup}
</body></html>`
}

/**
 * Mount the real component tree in jsdom, run a few real clicks, and serialize
 * the result — the only way to see states (connect panel, expanded details)
 * that no server render can reach.
 */
async function renderInteractive(name: string, options: {
	tab: string
	theme: 'light' | 'dark'
	width: number
	status?: Record<string, unknown>
	/** Selectors clicked in order, each in its own act() so React can flush. */
	clicks?: string[]
}): Promise<void> {
	const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
	const g = globalThis as any
	const prev = { document: g.document, window: g.window, act: g.IS_REACT_ACT_ENVIRONMENT }
	g.document = dom.window.document
	g.window = dom.window
	g.IS_REACT_ACT_ENVIRONMENT = true
	try {
		const { zh } = await import('../src/client/locales/zh.ts')
		const { publishStatusSnapshot } = await import('../src/client/status.ts')
		const { createSettingsSection } = await import('../src/client/sections/SettingsSection.ts')
		publishStatusSnapshot((options.status ?? statusFixture()) as never)
		const locale = { bind: () => translator(zh as unknown as Record<string, string>), subscribe: () => () => {} }
		const Section = createSettingsSection(locale as never)
		const container = dom.window.document.createElement('div')
		dom.window.document.body.appendChild(container)
		const root = ReactDOMClient.createRoot(container)
		await testUtils.act(async () => {
			root.render(createElement('div', { className: 'agy2-root', 'data-narrow': options.width < 640 ? 'true' : 'false' },
				createElement(Section, { layout: 'page', initialTab: options.tab })))
			await new Promise((r) => setTimeout(r, 20))
		})
		for (const selector of options.clicks ?? []) {
			await testUtils.act(async () => {
				const el = dom.window.document.querySelector(selector) as { click?: () => void } | null
				if (!el) throw new Error('preview step: missing ' + selector)
				el.click?.()
				await new Promise((r) => setTimeout(r, 5))
			})
		}
		const file = join(outDir, `${name}.html`)
		writeFileSync(file, pageDocument(dom.window.document.body.innerHTML, options.theme, name))
		console.log('wrote', file)
		await testUtils.act(async () => { root.unmount() })
	} finally {
		g.document = prev.document
		g.window = prev.window
		g.IS_REACT_ACT_ENVIRONMENT = prev.act
		dom.window.close()
	}
}

mkdirSync(outDir, { recursive: true })
const { GLOBAL_CSS: GLOBAL_CSS_CACHED } = await import('../src/client/global-css.ts')
const { APP_CSS: APP_CSS_CACHED } = await import('../src/client/console-app-css.ts')

for (const tab of ['accounts', 'models', 'runtime']) {
  for (const theme of ['light', 'dark'] as const) {
    for (const [label, width] of [['wide', WIDE], ['narrow', NARROW]] as const) {
      const { html } = await renderTab(tab, theme, width)
      const file = join(outDir, `${tab}-${theme}-${label}.html`)
      writeFileSync(file, html)
      console.log('wrote', file)
    }
  }
}

{
  const { html } = await renderTab('accounts', 'light', WIDE, 'card')
  writeFileSync(join(outDir, 'card-light-wide.html'), html)
  console.log('wrote', join(outDir, 'card-light-wide.html'))
}

// States that require interaction (or a different fixture).
const addLabel = await (async () => {
  const { zh } = await import('../src/client/locales/zh.ts')
  return (zh as unknown as Record<string, string>)['account.add']
})()
await renderInteractive('state-connect', { tab: 'accounts', theme: 'light', width: WIDE, clicks: [`[aria-label="${addLabel}"]`] })
await renderInteractive('state-connect-token', {
  tab: 'accounts', theme: 'light', width: WIDE,
  clicks: [`[aria-label="${addLabel}"]`, '.agy2-panel .agy-seg > button:nth-child(2)'],
})
await renderInteractive('state-rename', { tab: 'accounts', theme: 'light', width: WIDE, clicks: ['.agy-acct-name'] })
await renderInteractive('state-expanded', { tab: 'accounts', theme: 'light', width: WIDE, clicks: ['.agy-toggle-row .agy-btn'] })
await renderInteractive('state-expanded-narrow', { tab: 'accounts', theme: 'light', width: NARROW, clicks: ['.agy-toggle-row .agy-btn'] })
await renderInteractive('state-fresh', { tab: 'accounts', theme: 'light', width: WIDE, status: statusFixture({ accounts: false }) })
