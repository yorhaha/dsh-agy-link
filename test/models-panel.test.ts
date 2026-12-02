// Model visibility is an allow-list, and the panel is the allow-list's face:
//   - the shipped default (no allow-list) means "no restriction", so the panel
//     starts with NOTHING ticked and says "all available" in words;
//   - a tick is an explicit choice: it adds that id, and clearing the last tick
//     returns to the unrestricted default (an empty picker is never a state);
//   - a hiddenModels entry wins, is labelled, and one click removes the denial.
// Plus the interaction contract of the rows: one click is exactly one write,
// whether it lands on the row or on its checkbox.
import './helpers/client-render.ts';
import { React, renderToStaticMarkup } from './helpers/client-render.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelsPanel, planChipClick } from '../src/client/sections/ModelsPanel.ts';
import { Check } from '../src/client/ui/Check.ts';

const createElement = (React as { createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown }).createElement;

const MODELS = [
	{ id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'high'] },
	{ id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', efforts: ['low'] },
	{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: [] },
];

type El = { type?: unknown; props?: Record<string, unknown> & { className?: string; onClick?: () => void; children?: unknown } };

/** Every element carrying `className`, in document order. */
function collect(node: unknown, className: string, out: El[] = []): El[] {
	if (node === null || typeof node !== 'object') return out;
	if (Array.isArray(node)) {
		for (const child of node) collect(child, className, out);
		return out;
	}
	const el = node as El;
	if (el.props?.className === className) out.push(el);
	collect(el.props?.children, className, out);
	return out;
}

/** The checkbox elements: `<Check>` carries the state, its render builds the DOM. */
function collectChecks(node: unknown, out: El[] = []): El[] {
	if (node === null || typeof node !== 'object') return out;
	if (Array.isArray(node)) {
		for (const child of node) collectChecks(child, out);
		return out;
	}
	const el = node as El;
	if (el.type === Check) out.push(el);
	collectChecks(el.props?.children, out);
	return out;
}

function render(opts: {
	hidden?: string[]
	selected?: string[]
	loadingAction?: string | null
} = {}) {
	const selectedWrites: Array<ReadonlyArray<string>> = [];
	const hiddenWrites: Array<ReadonlyArray<string>> = [];
	const el = ModelsPanel({
		t: ((key: string) => key) as never,
		catalogModels: MODELS,
		hiddenModelSet: new Set(opts.hidden ?? []),
		selectedModelSet: new Set(opts.selected ?? []),
		loadingAction: opts.loadingAction ?? null,
		setSelectedModels: async (ids) => { selectedWrites.push(ids) },
		setHiddenModels: async (ids) => { hiddenWrites.push(ids) },
	});
	return { el, rows: collect(el, 'agy-model'), checks: collectChecks(el), selectedWrites, hiddenWrites };
}

test('the shipped default ticks nothing and lists no effort levels', () => {
	const { el, rows, checks } = render();
	assert.deepEqual(rows.map((r) => r.props?.['data-on']), ['false', 'false', 'false'], 'no allow-list means nothing is chosen');
	assert.deepEqual(checks.map((c) => c.props?.checked), [false, false, false]);
	const html = renderToStaticMarkup(createElement('div', null, el));
	assert.equal((html.match(/aria-checked="true"/g) ?? []).length, 0, 'no row reads as selected by default');
	assert.match(html, /Gemini 4 Neon/);
	// Effort levels are folded into the model upstream; the visibility list is
	// about which models exist in the picker, not about their thinking levels.
	assert.equal(/Low|High|Medium|Extra/i.test(html), false, 'the row must not list effort levels');
});

test('ticking one model selects exactly that model', () => {
	const { checks, selectedWrites } = render();
	checks[0]!.props!.onClick!();
	assert.deepEqual(selectedWrites, [['gemini-4-neon']], 'an allow-list is created from the one chosen id');
});

test('a restricted selection ticks only the chosen models and toggles one id per click', () => {
	const { rows, checks, selectedWrites } = render({ selected: ['gemini-4-neon'] });
	assert.deepEqual(rows.map((r) => r.props?.['data-on']), ['true', 'false', 'false']);
	assert.deepEqual(checks.map((c) => c.props?.checked), [true, false, false]);

	checks[1]!.props!.onClick!();
	assert.deepEqual(selectedWrites.at(-1), ['gemini-4-neon', 'gemini-3.8-flash'], 'ticking appends without dropping the rest');

	// Unticking is computed against the CURRENT allow-list (the parent rewrites it
	// after each write, so re-render with the new value).
	const after = render({ selected: ['gemini-4-neon', 'gemini-3.8-flash'] });
	after.checks[0]!.props!.onClick!();
	assert.deepEqual(after.selectedWrites, [['gemini-3.8-flash']], 'unticking removes just that id');
	assert.deepEqual(render({ selected: ['gemini-4-neon'] }).checks.map((c) => c.props?.checked), [true, false, false]);
});

test('clearing the last tick returns to the unrestricted default', () => {
	const { checks, selectedWrites } = render({ selected: ['gemini-4-neon'] });
	checks[0]!.props!.onClick!();
	assert.deepEqual(selectedWrites, [[]], 'an empty allow-list is the host value for "no restriction"');
});

test('hiddenModels wins over the allow-list and the row says why', () => {
	const { rows, checks, selectedWrites, hiddenWrites } = render({ hidden: ['gemini-4-neon'], selected: ['gemini-4-neon'] });
	assert.equal(rows[0]!.props?.['data-on'], 'false', 'a denied model is never shown as selected');
	assert.equal(rows[0]!.props?.['data-denied'], 'true');
	assert.match(String(rows[0]!.props?.title), /models\.deniedHint/);
	assert.doesNotMatch(String(rows[1]!.props?.title), /models\.deniedHint/);
	assert.equal(checks[0]!.props?.checked, false);

	// Clicking a denied row removes the denial; a restrictive allow-list also
	// gains the id, so the click is not a no-op on screen.
	rows[0]!.props!.onClick!();
	assert.deepEqual(hiddenWrites, [[]], 'the denied id leaves the deny-list');
	assert.deepEqual(selectedWrites, [], 'it was already in the allow-list, so only the denial changes');
});

test('un-denying on an unrestricted account changes only the deny-list', () => {
	const { rows, selectedWrites, hiddenWrites } = render({ hidden: ['claude-opus-5-5', 'claude-opus-5-5-high', 'gemini-3.5-flash'] });
	rows[2]!.props!.onClick!();
	assert.deepEqual(hiddenWrites, [['gemini-3.5-flash']], 'the model and its effort variants leave the deny-list; others stay');
	assert.deepEqual(selectedWrites, [], 'nothing is selected: "all available" already covers it');
});

test('an in-flight write disables every checkbox', () => {
	const busy = render({ loadingAction: 'config:selectedModels' });
	assert.equal(busy.checks.every((c) => c.props?.disabled === true), true);
	assert.equal(render().checks[0]!.props?.disabled, false, 'an unrelated action does not lock the list');
});

test('an empty catalog renders the empty-state hint instead of rows', () => {
	const el = ModelsPanel({
		t: ((key: string) => key) as never,
		catalogModels: [],
		hiddenModelSet: new Set(),
		selectedModelSet: new Set(),
		loadingAction: null,
		setSelectedModels: async () => {},
	});
	const html = renderToStaticMarkup(createElement('div', null, el));
	assert.match(html, /models\.empty/);
	assert.equal(html.includes('agy-model"'), false);
});

test('the whole row is a click target and the checkbox acts exactly once', async () => {
	const { rows, checks, selectedWrites } = render();
	assert.equal(checks.length, 3, 'every row carries its own checkbox');
	rows[1]!.props!.onClick!();
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(selectedWrites, [['gemini-3.8-flash']], 'one row click is one write');

	selectedWrites.length = 0;
	(checks[1]!.props!.onClick as () => void)();
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(selectedWrites, [['gemini-3.8-flash']]);
});

test('the checkbox primitive stops its click from reaching the row', () => {
	let writes = 0;
	const el = Check({ checked: true, label: 'x', onClick: () => { writes += 1 } }) as El;
	let stopped = false;
	(el.props!.onClick as unknown as (e: unknown) => void)({ stopPropagation: () => { stopped = true } });
	assert.equal(stopped, true, 'the checkbox stops propagation, so a row handler never runs twice');
	assert.equal(writes, 1);
});

test('planChipClick: add, remove, un-deny, and the deny overrides the allow-list', () => {
	assert.deepEqual(planChipClick({ id: 'gemini-4-neon', hidden: [], selected: [] }), { selected: ['gemini-4-neon'] });
	assert.deepEqual(
		planChipClick({ id: 'gemini-4-neon', hidden: [], selected: ['gemini-4-neon', 'claude-opus-5-5'] }),
		{ selected: ['claude-opus-5-5'] },
	);
	assert.deepEqual(planChipClick({ id: 'claude-opus-5-5', hidden: ['claude-opus-5-5'], selected: ['claude-opus-5-5'] }), { hidden: [] });
	assert.deepEqual(
		planChipClick({ id: 'claude-opus-5-5', hidden: ['claude-opus-5-5', 'claude-opus-5-5-high'], selected: ['gemini-4-neon'] }),
		{ hidden: [], selected: ['gemini-4-neon', 'claude-opus-5-5'] },
	);
});
