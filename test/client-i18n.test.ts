import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { en, es, ptBR, zh } from '../src/client/locales.ts'

const source = fs.readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')

function loadClient(react: Record<string, unknown> = {}): { apply: (ctx: unknown) => void; inject: string[] } {
  let loaded: { factory: (require: (id: string) => unknown) => unknown } | undefined
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(value: typeof loaded) { loaded = value } } },
    globalThis: {},
    setInterval: () => 0,
    clearInterval: () => {},
  }, { filename: 'client.js' })
  assert.ok(loaded)
  return loaded.factory((id) => {
    if (id === 'react') return { createElement() {}, useState() { return [0, () => {}] }, useEffect() {}, useRef() { return { current: false } }, ...react }
    if (id === 'react-dom') return {}
    throw new Error(`unexpected browser dependency: ${id}`)
  }) as { apply: (ctx: unknown) => void; inject: string[] }
}

test('native locale dictionaries retain exact keys and placeholder parity', () => {
  const all = [zh, en, ptBR, es]
  const keys = Object.keys(zh).sort()
  const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
  for (const dictionary of all.slice(1)) {
    assert.deepEqual(Object.keys(dictionary).sort(), keys)
    for (const key of keys) assert.deepEqual(placeholders(dictionary[key as keyof typeof dictionary]), placeholders(zh[key as keyof typeof zh]), `${key} placeholder parity`)
  }
})

test('native-contract locale lifecycle registers, publishes switches, falls back, and cleans up', () => {
  const plugin = loadClient()
  let active = 'en'
  const catalog = new Map([['zh', { id: 'zh' }], ['en', { id: 'en' }]])
  const dictionaries = new Map<string, Record<string, string>>()
  const cleanup: (() => void)[] = []
  const subscribers = new Set<() => void>()
  const registeredSlots: { options: { name?: string; id?: string; key?: string; label?: string | (() => string); locale?: string } }[] = []
  const locale = {
    addLanguage(language: { id: string; label: string; fallback: string }) {
      assert.equal(catalog.has(language.id), false)
      assert.equal(language.fallback, 'en')
      catalog.set(language.id, language)
      return () => { catalog.delete(language.id) }
    },
    register(namespace: string, languageOrDictionaries: string | Record<string, Record<string, string>>, dictionary?: Record<string, string>) {
      const pairs = typeof languageOrDictionaries === 'string' ? [[languageOrDictionaries, dictionary!]] as const : Object.entries(languageOrDictionaries)
      for (const [language, entries] of pairs) dictionaries.set(`${namespace}/${language}`, entries)
      return () => { for (const [language] of pairs) dictionaries.delete(`${namespace}/${language}`) }
    },
    bind(namespace: string) {
      return (key: string, params?: Record<string, unknown>) => {
        const template = dictionaries.get(`${namespace}/${active}`)?.[key] ?? dictionaries.get(`${namespace}/en`)?.[key] ?? key
        return template.replace(/\{(\w+)\}/g, (token: string, name: string) => name in (params ?? {}) ? String(params![name]) : token)
      }
    },
    subscribe(listener: () => void) { subscribers.add(listener); return () => subscribers.delete(listener) },
    setLocale(language: string) { active = language; subscribers.forEach(listener => listener()) },
  }
  const ctx = {
    locale,
    effect(callback: () => (() => void)) { cleanup.push(callback()) },
    slots: {
      inject(_name: string, callback: () => (() => void)) { cleanup.push(callback()) },
      register(options: { name?: string; id?: string; key?: string; label?: string | (() => string); locale?: string }) { registeredSlots.push({ options }); return () => {} },
    },
  }
  // Cordis inject entries are hard deps (issue #24): locale must be listed
  // or accessing ctx.locale throws before any fallback can run.
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])
  plugin.apply(ctx)
  assert.deepEqual([...catalog.keys()], ['zh', 'en', 'pt-BR', 'es'])
  assert.equal(dictionaries.size, 4)
  // conversation.session.header.actions + sidebar.panellist (primary entry)
  // + main (the console page keyed by the panel id) + plugins.bundle.config
  // + plugins.row.config + agy_tool + run_code toolviews
  // + conversation.chat.node(agy-acp-report) + conversation.chat.node(agy-acp-notice)
  // + 9 a-prefix direct commandviews
  assert.equal(registeredSlots.length, 18)
  assert.equal(registeredSlots[0]!.options.locale, 'agy-link')
  assert.equal(registeredSlots[1]!.options.id, 'agy-link')
  assert.equal(registeredSlots[2]!.options.key, 'agy-link')
  assert.equal(registeredSlots[3]!.options.key, 'dsh-agy-link')
  assert.equal(registeredSlots[4]!.options.key, 'dsh-agy-link#agy-link')
  assert.equal(registeredSlots[5]!.options.id, 'agy-tool-view')
  assert.equal(registeredSlots[6]!.options.id, 'agy-run-code-view')
  // ACP channel cards: post-turn narration and channel notices are separate
  // chat-node keys, so the conversation can render each with its own card.
  assert.equal(registeredSlots[7]!.options.name, 'conversation.chat.node')
  assert.equal(registeredSlots[7]!.options.key, 'agy-acp-report')
  assert.equal(registeredSlots[8]!.options.name, 'conversation.chat.node')
  assert.equal(registeredSlots[8]!.options.key, 'agy-acp-notice')
  assert.equal(registeredSlots[9]!.options.name, 'conversation.chat.commandview')
  const t = locale.bind('agy-link')
  locale.setLocale('pt-BR'); assert.equal(t('account.add'), 'Entrar com o Google')
  locale.setLocale('es'); assert.equal(t('account.add'), 'Iniciar sesión con Google')
  delete dictionaries.get('agy-link/es')!['account.add']
  assert.equal(t('account.add'), 'Sign in with Google')
  for (const dispose of cleanup.reverse()) dispose()
  assert.deepEqual([...catalog.keys()], ['zh', 'en'])
  assert.equal(dictionaries.size, 0)
})

test('mounted panel subscribes to locale revisions and exposes localized accessible names', () => {
  const effects: Array<() => void | (() => void)> = []
  let rerenders = 0
  const plugin = loadClient({
    createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) { return { type, props, children } },
    useState(initial: unknown) { return [initial, () => { rerenders++ }] },
    useEffect(effect: () => void | (() => void)) { effects.push(effect) },
    useRef(initial: unknown) { return { current: initial } },
  })
  let active = 'en'
  const dictionaries = new Map<string, Record<string, string>>()
  const listeners = new Set<() => void>()
  let component: ((props?: unknown) => unknown) | undefined
  const locale = {
    addLanguage() { return () => {} },
    register(namespace: string, languageOrDictionaries: string | Record<string, Record<string, string>>, dictionary?: Record<string, string>) {
      const pairs: Array<[string, Record<string, string>]> = typeof languageOrDictionaries === 'string'
        ? [[languageOrDictionaries, dictionary!]]
        : Object.entries(languageOrDictionaries)
      pairs.forEach(([language, entries]) => dictionaries.set(`${namespace}/${language}`, entries))
      return () => {}
    },
    bind(namespace: string) { return (key: string) => dictionaries.get(`${namespace}/${active}`)?.[key] ?? dictionaries.get(`${namespace}/en`)?.[key] ?? key },
    subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener) },
    setLocale(language: string) { active = language; listeners.forEach(listener => listener()) },
  }
  plugin.apply({ locale, effect(callback: () => void) { callback() }, slots: { inject(_name: string, callback: () => void) { callback() }, register(opts: { id?: string; key?: string }, registered: (props?: unknown) => unknown) {
    // The sidebar entry is now just a glyph; the localized page is the `main`
    // panel keyed by the sidebar id, so capture that one.
    if (opts?.key === 'agy-link') component = registered;
    return () => {}
  } } })
  assert.ok(component)
  component!()
  effects.forEach((effect) => effect())
  locale.setLocale('pt-BR')
  assert.equal(rerenders, 1)
  const rendered = component!() as { children: unknown[] }
  const text = JSON.stringify(rendered)
  // The loading line is part of the copy contract; assert against the dictionary
  // so a copy edit cannot silently fall back to English.
  const loading = ptBR['status.loading']
  assert.notEqual(loading, en['status.loading'], 'the pt-BR loading line is a real translation')
  assert.ok(text.includes(JSON.stringify(loading)), `expected the pt-BR loading line, got: ${text.slice(0, 200)}`)
})

test('safe dynamic auth codes and localized duration units have complete dictionaries', () => {
  const codes = ['browser_manual', 'callback_failed', 'no_active_flow', 'invalid_code', 'invalid_state', 'exchange_failed', 'primary_activated', 'account_activated', 'missing_code', 'request_failed']
  for (const dictionary of [zh, en, ptBR, es]) {
    for (const code of codes) assert.ok(dictionary[`auth.code.${code}` as keyof typeof dictionary])
    for (const key of ['duration.day', 'duration.hour', 'duration.minute', 'aria.aliasInput', 'aria.proxyInput', 'aria.authCodeInput']) assert.ok(dictionary[key as keyof typeof dictionary])
  }
})

test('REGRESSION: locale and dictionary registration is idempotent across re-sync and pre-existing catalogs', () => {
  const plugin = loadClient()
  const catalog = new Map([
    ['zh', { id: 'zh' }],
    ['en', { id: 'en' }],
    ['pt-BR', { id: 'pt-BR' }], // simulate pre-existing pt-BR
  ])
  const dictionaries = new Map<string, Record<string, string>>([
    ['agy-link/zh', { 'section.label': 'Antigravity' }],
  ])
  const cleanup: (() => void)[] = []
  const locale = {
    localeList() {
      return Array.from(catalog.values())
    },
    addLanguage(language: { id: string; label: string; fallback: string }) {
      if (catalog.has(language.id)) {
        throw new Error(`locale "${language.id}" is already registered`)
      }
      catalog.set(language.id, language)
      return () => { catalog.delete(language.id) }
    },
    register(namespace: string, languageOrDictionaries: string | Record<string, Record<string, string>>, dictionary?: Record<string, string>) {
      const pairs = typeof languageOrDictionaries === 'string' ? [[languageOrDictionaries, dictionary!]] as const : Object.entries(languageOrDictionaries)
      for (const [language, entries] of pairs) {
        const key = `${namespace}/${language}`
        if (dictionaries.has(key)) {
          throw new Error(`locale namespace "${namespace}" already has locale "${language}"`)
        }
        dictionaries.set(key, entries)
      }
      return () => { for (const [language] of pairs) dictionaries.delete(`${namespace}/${language}`) }
    },
    bind(namespace: string) {
      return (key: string) => dictionaries.get(`${namespace}/en`)?.[key] ?? key
    },
    subscribe() { return () => {} },
  }
  const ctx = {
    locale,
    effect(callback: () => (() => void)) { cleanup.push(callback()) },
    slots: {
      inject(_name: string, callback: () => (() => void)) { cleanup.push(callback()) },
      register() { return () => {} },
    },
  }

  // Must not throw even when pt-BR and agy-link/zh already exist in the catalog
  assert.doesNotThrow(() => plugin.apply(ctx))
  // Re-applying (simulating module reload / retry) must also not throw
  assert.doesNotThrow(() => plugin.apply(ctx))
  // Disposing cleanups must succeed without errors
  for (const dispose of cleanup) {
    if (typeof dispose === 'function') dispose()
  }
})
