// Regression guards for the plugin's overlays and scrolling surfaces.
//
// History: opening the old full-screen console dialog used to flash the page
// behind it (2026-10-28 → 2026-11-04). The dialog is gone with the header
// status badge, but the lessons it taught still apply to every surface that
// composites over the conversation (the image lightbox, the settings block) and
// to scrolling lists in general:
//
//   * never filter the full viewport (`backdrop-filter`) behind a fixed overlay;
//   * never pin a compositing layer with `will-change`/`translateZ(0)` on a
//     decorative or frequently re-rendered element;
//   * never mix paint containment with an inner scroller;
//   * while an overlay owns the screen, suspend the plugin's own DOM scanners.
//
// The modal-specific rules (backdrop shell, scroll lock, wheel blocker) are
// asserted as *absent* here: the header badge and its dialog were removed on
// 2026-12-01, and this file fails if the shell is resurrected by accident.

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const cssSrc = readFileSync(join(root, 'src/client/global-css.ts'), 'utf8').replace(/\r\n/g, '\n')

/** Extract the body of a CSS rule by its selector from the GLOBAL_CSS literal. */
function cssRule(selector: string): string {
	const start = cssSrc.indexOf(selector + ' {')
	assert.ok(start > 0, `CSS rule not found: ${selector}`)
	const end = cssSrc.indexOf('}', start)
	assert.ok(end > start, `CSS rule not closed: ${selector}`)
	// Comments carry the reasoning and sometimes name the very property we ban
	// (e.g. "no contain: content here"); strip them before asserting.
	return cssSrc.slice(start, end + 1).replace(/\/\*[\s\S]*?\*\//g, '')
}

test('GUARDRAIL: no full-viewport backdrop-filter anywhere in the plugin CSS', () => {
	// The whole class of flicker comes from filtering the full viewport. Keep the
	// invariant global so a future overlay (or the lightbox) cannot reintroduce it.
	for (const rel of ['src/client/global-css.ts', 'src/client/images.ts', 'src/client/images/styles.ts']) {
		const text = readFileSync(join(root, rel), 'utf8')
		assert.equal(
			/backdrop-filter\s*:/.test(text),
			false,
			`${rel}: full-viewport backdrop-filter must not be reintroduced (it re-samples the page every frame behind a fixed overlay)`,
		)
	}
})

test('REGRESSION: the decorative shimmer does not pin a layer', () => {
	const rule = cssRule('.agy-shimmer-track::after')
	assert.equal(/will-change\s*:/.test(rule), false, 'will-change pins a compositing layer for an infinite decorative loop')
})

test('REGRESSION: scrolling menu/console has no GPU layer promotion traps on quota tracks or hover buttons', async () => {
	const shimmerTrack = cssRule('.agy-shimmer-track')
	assert.equal(/[^-]contain\s*:/.test(shimmerTrack), false, '.agy-shimmer-track must not use contain: paint inside scrolling menus')
	assert.equal(/transform\s*:/.test(shimmerTrack), false, '.agy-shimmer-track must not force translateZ(0)')
	const btnHover = cssRule('.agy-btn:hover:not(:disabled)')
	assert.equal(/transform\s*:/.test(btnHover), false, '.agy-btn:hover must not promote layers mid-scroll')
	assert.equal(/filter\s*:/.test(btnHover), false, '.agy-btn:hover must not apply filter mid-scroll')

	const quotaPanelSrc = readFileSync(join(root, 'src/client/sections/QuotaPanel.ts'), 'utf8')
	assert.match(quotaPanelSrc, /const isShimmer = isRefreshing\b/, 'static unreported bars must not shimmer infinitely')

	const { acquireOverlaySuspend, isOverlaySuspended } = await import('../src/client/scroll-guard.ts')
	assert.equal(isOverlaySuspended(), false)
	const release1 = acquireOverlaySuspend()
	const release2 = acquireOverlaySuspend()
	assert.equal(isOverlaySuspended(), true)
	release1()
	assert.equal(isOverlaySuspended(), true, 'ref-counted until all mounted settings views unmount')
	release2()
	assert.equal(isOverlaySuspended(), false)
})

test('REGRESSION: injected stylesheet hot-reloads when the built sheet changes', () => {
	const stylesSrc = readFileSync(join(root, 'src/client/styles.ts'), 'utf8')
	// Hot reload must compare the freshly-built sheet against the mounted node and
	// rewrite it on a mismatch. The constant is FULL_CSS (GLOBAL_CSS + APP_CSS).
	assert.match(stylesSrc, /existing\.textContent\s*!==\s*(?:FULL_CSS|GLOBAL_CSS)/, 'hot-reloading the plugin must refresh the existing style node')
})

test('REGRESSION: the phone tab strip scrolls instead of crushing its labels', () => {
	// Four tab labels don't fit a phone width; letting the generic segmented-
	// control rule shrink each tab (flex:1 1 0px) made the nowrap text spill
	// over its neighbours ("账号与配额" clipped, badges colliding). The phone
	// override must let the strip scroll horizontally with tabs at natural width.
	const mediaIdx = cssSrc.indexOf('@media (max-width: 680px)')
	assert.ok(mediaIdx > 0, 'the phone media block must exist')
	const block = cssSrc.slice(mediaIdx)
	assert.match(block, /\.agy-console-tabs\s*\{[^}]*overflow-x\s*:\s*auto/, 'the tab strip scrolls horizontally on phone')
	assert.match(block, /\.agy-console-tabs\s*\{[^}]*flex-wrap\s*:\s*nowrap/, 'the tab strip must not wrap on phone')
	assert.match(
		block,
		/\.agy-console-tabs\s*>\s*button\s*\{[^}]*flex\s*:\s*0\s+0\s+auto\s*!important/,
		'tabs keep natural width instead of being crushed by the segmented-group flex rule',
	)
})

test('REMOVAL GUARD: the header status badge (and its console dialog) stays removed', () => {
	// CSS shell, scroll lock and phone rules went with the dialog.
	assert.equal(/\.agy-modal-/.test(cssSrc), false, 'the modal shell CSS must not come back without the dialog')
	assert.equal(/agy-modal-open/.test(cssSrc), false, 'the overlay scroll-lock class went with the dialog')
	assert.equal(/agy-session-status/.test(cssSrc), false, 'the header badge CSS went with the badge')

	// Source: no dialog module, no badge component, no visibility row.
	assert.equal(existsSync(join(root, 'src/client/ui/Modal.ts')), false, 'ui/Modal.ts was removed')
	assert.equal(existsSync(join(root, 'src/client/sections/SessionStatus.ts')), false, 'SessionStatus.ts was removed')
	assert.equal(existsSync(join(root, 'src/client/sections/VisibilityRows.ts')), false, 'VisibilityRows.ts was removed')

	// The header slot survives for the subagent pill only.
	const indexSrc = readFileSync(join(root, 'src/client/index.ts'), 'utf8')
	assert.match(indexSrc, /id:\s*'agy-link-subagents'/, 'the header slot is registered for the subagent pill')
	assert.equal(/'agy-link-status'/.test(indexSrc), false, 'the old badge entry id must not come back')
	assert.equal(/createSessionStatus/.test(indexSrc), false, 'the badge factory is gone')

	// Config surface: the key, its env var and its status field are gone.
	const configSrc = readFileSync(join(root, 'src/common/types/config.ts'), 'utf8')
	assert.equal(/showHeaderBadge/.test(configSrc), false, 'the showHeaderBadge config key must stay deleted')
	const envSrc = readFileSync(join(root, 'src/common/config.ts'), 'utf8')
	assert.equal(/SHOW_HEADER_BADGE/.test(envSrc), false, 'the DSH_AGY_SHOW_HEADER_BADGE env override must stay deleted')
	const statusRoute = readFileSync(join(root, 'src/transport/http/routes/status.ts'), 'utf8')
	assert.equal(/showHeaderBadge/.test(statusRoute), false, 'the /status field must stay deleted')

	// Locales: no dictionary ships the strings that only the badge used.
	for (const lang of ['zh', 'en', 'es', 'ptBR']) {
		const dict = readFileSync(join(root, `src/client/locales/${lang}.ts`), 'utf8')
		for (const key of ['config.showHeaderBadge', 'header.badgeTitle', 'header.badgeLoading', 'section.uiDisplay', 'console.title']) {
			assert.equal(dict.includes(`'${key}'`), false, `${lang} must not ship ${key}`)
		}
	}
})
