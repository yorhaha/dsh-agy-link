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
const appCssSrc = readFileSync(join(root, 'src/client/console-app-css.ts'), 'utf8').replace(/\r\n/g, '\n')
const popoverCssSrc = readFileSync(join(root, 'src/client/popover-css.ts'), 'utf8').replace(/\r\n/g, '\n')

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

test('REMOVAL GUARD: the decorative shimmer stays gone', () => {
	// The quota track used to animate a shimmer gradient on every refresh. It is
	// pure decoration over a frequently re-rendered list, and it was the reason
	// this file existed at all — so it must not come back without a review.
	for (const src of [cssSrc, popoverCssSrc, appCssSrc]) {
		assert.equal(/agy-shimmer/.test(src), false, 'the shimmer overlay was removed with the card redesign')
		assert.equal(/@keyframes\s+agy-shimmer/.test(src), false)
	}
	// An in-flight refresh is now a plain opacity pulse on the track.
	assert.match(cssSrc, /\.agy-bar\[data-busy="true"\] \.agy-bar-track/, 'busy quota rows announce themselves with data-busy')
})

test('REGRESSION: scrolling menu/console has no GPU layer promotion traps on quota tracks or hover buttons', async () => {
	// appliable to the whole console sheet: no element may pin a compositing
	// layer, and no hover may repaint through filter/transform.
	for (const src of [cssSrc, popoverCssSrc, appCssSrc]) {
		assert.equal(/will-change\s*:/.test(src), false, 'nothing in the console may pin a layer with will-change')
		assert.equal(/translateZ\(/.test(src), false, 'nothing in the console may force a 3D layer')
		assert.equal(/(?:^|;)\s*contain\s*:\s*(?:paint|content|strict)/.test(src), false, 'containment inside a scrolling list drops backing layers')
	}
	const btnHover = cssRule('.agy-btn:hover:not(:disabled)')
	assert.equal(/transform\s*:/.test(btnHover), false, '.agy-btn:hover must not promote layers mid-scroll')
	assert.equal(/filter\s*:/.test(btnHover), false, '.agy-btn:hover must not apply filter mid-scroll')

	const quotaPanelSrc = readFileSync(join(root, 'src/client/sections/QuotaPanel.ts'), 'utf8')
	assert.equal(/agy-shimmer/.test(quotaPanelSrc), false, 'static unreported bars must never carry an infinite shimmer')
	assert.match(quotaPanelSrc, /'data-busy': isRefreshing \? 'true' : 'false'/, 'the busy state is a data attribute, not an animation layer')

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
	// rewrite it on a mismatch. The constant is FULL_CSS (tokens + primitives +
	// popover + page chrome).
	assert.match(stylesSrc, /existing\.textContent\s*!==\s*(?:FULL_CSS|GLOBAL_CSS)/, 'hot-reloading the plugin must refresh the existing style node')
})

test('REGRESSION: the phone tab strip scrolls instead of crushing its labels', () => {
	// Four tab labels don't fit a phone width; letting the generic segmented-
	// control rule shrink each tab (flex:1 1 0px) made the nowrap text spill
	// over its neighbours ("账号与配额" clipped, badges colliding). The phone
	// override must let the strip scroll horizontally with tabs at natural width.
	// The nav strip lives in the page chrome sheet, and its own base rule already
	// scrolls instead of wrapping, so a narrow pane can never crush a label.
	const navRule = /(\.agy2-nav\s*\{[^}]*\})/s.exec(appCssSrc)
	assert.ok(navRule, 'the nav rule must exist')
	assert.match(navRule[1]!, /overflow-x\s*:\s*auto/, 'the tab strip scrolls horizontally')
	assert.match(navRule[1]!, /scrollbar-width\s*:\s*none/, 'and hides its scrollbar')
	const navItem = /(\.agy2-nav-item\s*\{[^}]*\})/s.exec(appCssSrc)
	assert.ok(navItem, 'the nav item rule must exist')
	assert.match(navItem[1]!, /flex\s*:\s*0\s+0\s+auto/, 'tabs keep their natural width')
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
