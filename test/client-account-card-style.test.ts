// Presentation contract for the account console.
//
// Behaviour tests cannot see a clipped email, a 10px card, or a colour that is
// not in the theme; these assertions read the source of truth directly:
//   * the account's email is never width-capped into an ellipsis;
//   * density lives in the stylesheet (one place), at a readable type size;
//   * every colour is a theme token — no literal palette in component rules;
//   * every `--agy-*` a component consumes is declared (a dangling token
//     silently falls back to nothing and renders black-on-black);
//   * every class the sheets declare still has markup that names it, and no
//     rule lost its last reader when an element was removed.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const accounts = fs.readFileSync(new URL('../src/client/sections/AccountsPanel.ts', import.meta.url), 'utf8')
const quota = fs.readFileSync(new URL('../src/client/sections/QuotaPanel.ts', import.meta.url), 'utf8')
const globalCss = fs.readFileSync(new URL('../src/client/global-css.ts', import.meta.url), 'utf8')
const popoverCss = fs.readFileSync(new URL('../src/client/popover-css.ts', import.meta.url), 'utf8')
const appCss = fs.readFileSync(new URL('../src/client/console-app-css.ts', import.meta.url), 'utf8')
const tokenCss = fs.readFileSync(new URL('../src/client/console-tokens.ts', import.meta.url), 'utf8')
const sheets = [globalCss, popoverCss, appCss]
const allCss = [tokenCss, ...sheets].join('\n')

test('the account email is never width-capped into an ellipsis', () => {
	assert.equal(/maxWidth:\s*'135px'/.test(accounts), false, 'a fixed 135px cap truncates real emails')
	const start = accounts.indexOf('acc.email ? h(')
	assert.ok(start >= 0, 'the email line still exists')
	const block = accounts.slice(start, start + 400)
	assert.equal(/maxWidth:\s*'\d+px'/.test(block), false, 'no fixed width cap on the email')
	assert.ok(block.includes('title: acc.email'), 'the full address stays available as a tooltip')
})

test('account density lives in the stylesheet and stays readable', () => {
	// The card redesign moved padding/hairlines out of inline styles, so this is
	// the one place that can regress a whole list at once.
	const acct = /\.agy-acct\s*\{[^}]*\}/.exec(globalCss)
	assert.ok(acct, 'the account block rule must exist')
	assert.match(acct[0], /padding:\s*16px 0 6px/, 'the account keeps a roomy vertical rhythm')

	const row = /\.agy-row\s*\{[^}]*\}/.exec(globalCss)
	assert.ok(row, 'the settings row rule must exist')
	assert.match(row[0], /min-height:\s*44px/, 'settings rows keep a comfortable tap target')

	// Type scale: nothing in the console drops below the 10.5px legibility floor.
	for (const size of allCss.matchAll(/font-size:\s*([\d.]+)px/g)) {
		assert.ok(Number(size[1]) >= 10.5, `font-size ${size[1]}px is below the console floor`)
	}
})

test('quota rows align their columns with a grid at the shipped type size', () => {
	const bar = /\.agy-bar\s*\{[^}]*\}/.exec(globalCss)
	assert.ok(bar, 'the quota row rule must exist')
	assert.match(bar[0], /display:\s*grid/, 'columns line up because they are a grid, not three flex guesses')
	assert.match(bar[0], /grid-template-columns:\s*40px minmax\(0, 1fr\) 40px auto/, 'label / track / percent / reset')
	assert.match(bar[0], /font-size:\s*11\.5px/, 'the row keeps its full type size')
	assert.match(/\.agy-bar-pct\s*\{[^}]*font-variant-numeric:\s*tabular-nums/.exec(globalCss)?.[0] ?? '', /.+/, 'percentages use tabular figures')

	// The panel renders the bar through the shared primitive, never inline styles.
	assert.ok(quota.includes("className: 'agy-bar'"), 'QuotaPanel renders the shared row primitive')
	assert.equal(/gradient\(90deg/.test(quota), false, 'no gradient fills: severity is one token colour')
})

test('every colour is a theme token, and every consumed token is declared', () => {
	const declared = new Set([...tokenCss.matchAll(/(--agy-[a-z0-9-]+)\s*:/g)].map((m) => m[1]))
	assert.ok(declared.size > 10, 'the token layer exists')

	const used = new Set([...allCss.matchAll(/var\((--agy-[a-z0-9-]+)/g)].map((m) => m[1]))
	for (const name of used) {
		assert.ok(declared.has(name), `${name} is consumed but never declared`)
	}

	// Component rules (everything after the token block) may not paint literals;
	// the switch knob is the single deliberate exception (a white disc on a
	// coloured track in both themes).
	const components = globalCss.slice(globalCss.indexOf('.agy-spinner'))
	const literals = [...components.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0])
	assert.deepEqual([...new Set(literals)], ['#ffffff'], `component rules paint bare hex colours: ${literals.join(', ')}`)
	assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(appCss.replace(/rgba?\([^)]*\)/g, '')), false, 'the page chrome paints only tokens')
})

test('the retired inline-style token table is gone', () => {
	assert.equal(/export const S\b/.test(fs.readFileSync(new URL('../src/client/styles.ts', import.meta.url), 'utf8')), false, 'styling moved into the stylesheet')
	for (const legacy of ['--agy-text-primary', '--agy-bg-card', '--agy-quota-low-bg', '--agy-shadow-card', '--agy-seg-group-bg']) {
		assert.equal(allCss.includes(legacy), false, `${legacy} belonged to the retired palette`)
	}
	// The token layer must stay a pure alias layer: every value comes from the
	// host, with a fallback for shells that do not define it.
	// Type stacks and geometry are not colours: they may name platform values.
	const notColour = new Set(['--agy-font', '--agy-mono', '--agy-radius', '--agy-radius-lg', '--agy-shadow-pop'])
	for (const decl of tokenCss.matchAll(/(--agy-[a-z0-9-]+):\s*([^;]+);/g)) {
		if (notColour.has(decl[1]!)) continue
		assert.match(decl[2]!, /var\(--dsw-/, `${decl[1]} must resolve from a host theme token`)
	}
})

test('every declared class is still named by a module (no orphan rule)', () => {
	// A rule whose element was deleted is invisible in review and in behaviour;
	// it only shows up as a class nothing names. The sheets are the checklist.
	const declared = new Set(
		sheets.flatMap((sheet) => [...sheet.matchAll(/\.(agy[0-9a-z-]*)/g)].map((m) => m[1]!)),
	)
	const dir = new URL('../src/client/', import.meta.url)
	const modules = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })
		.filter((name) => name.endsWith('.ts'))
		.filter((name) => !['global-css.ts', 'popover-css.ts', 'console-app-css.ts'].includes(name.split(/[/\\]/).pop()!))
	const source = modules.map((name) => fs.readFileSync(new URL(name, dir), 'utf8')).join('\n')
	for (const name of declared) {
		assert.ok(
			new RegExp(`(?<![a-zA-Z0-9_-])${name}(?![a-zA-Z0-9_-])`).test(source),
			`.${name} is declared in a sheet but no module names it`,
		)
	}
})

test('the console modules paint theme tokens, never a literal colour', () => {
	// `--agy-*` behind `--dsw-*` is the whole palette contract; a hex that
	// sneaks into a component (the subagent pill used to carry one) re-invents
	// a second palette that dark mode cannot follow.
	for (const dir of ['sections', 'ui']) {
		const base = new URL(`../src/client/${dir}/`, import.meta.url)
		for (const name of fs.readdirSync(base, { recursive: true, encoding: 'utf8' })) {
			if (!name.endsWith('.ts')) continue
			const text = fs.readFileSync(new URL(name, base), 'utf8')
			const literals = [...text.matchAll(/(['"`])#[0-9a-fA-F]{3,8}\1/g)].map((m) => m[0])
			assert.deepEqual(literals, [], `${dir}/${name} paints ${literals.join(', ')}`)
		}
	}
})
