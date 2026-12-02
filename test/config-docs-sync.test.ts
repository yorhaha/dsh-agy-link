import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { defaultConfig } from '../src/common/types/config.ts'
import { DEFAULT_FALLBACK_MODELS } from '../src/common/model-lineup.ts'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const doc = readFileSync(join(root, 'docs/CONFIGURATION.md'), 'utf8')
const configSource = readFileSync(join(root, 'src/common/config.ts'), 'utf8')

interface DocRow {
  env: string
  value: string
  description: string
}

function parseRows(): Map<string, DocRow> {
  const rows = new Map<string, DocRow>()
  for (const line of doc.split('\n')) {
    if (!line.startsWith('| `')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    if (cells.length !== 4) continue
    const [rawKey, env, value, description] = cells
    if (!rawKey || !env || !value || !description) continue
    const key = rawKey.replace(/^`|`$/g, '')
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key)) continue
    assert.equal(rows.has(key), false, `duplicate config docs row for ${key}`)
    rows.set(key, { env, value, description })
  }
  return rows
}

/** Parse the leading backticked literal; prose defaults return undefined. */
function parseLiteral(raw: string): unknown {
  const match = raw.match(/^`([^`]*)`/)
  if (!match) return undefined
  const token = match[1] ?? ''
  if (token === "''") return ''
  if (token === 'true') return true
  if (token === 'false') return false
  if (token === '[]') return []
  if (/^-?\d+$/.test(token)) return Number(token)
  return token
}

// Defaults that are intentionally prose, because their value is structural or
// platform-specific. They are checked separately below.
const PROSE_DEFAULTS = new Set(['fallbackModels', 'suppressAgyAutoUpdate'])

test('every PluginConfig key has exactly one row in docs/CONFIGURATION.md', () => {
  const rows = parseRows()
  const defaults = defaultConfig()
  for (const key of Object.keys(defaults)) {
    assert.equal(rows.has(key), true, `docs/CONFIGURATION.md is missing config key "${key}"`)
  }
  for (const key of rows.keys()) {
    assert.equal(key in defaults, true, `docs/CONFIGURATION.md documents unknown config key "${key}"`)
  }
})

test('documented defaults match defaultConfig()', () => {
  const rows = parseRows()
  const defaults = defaultConfig() as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(defaults)) {
    if (PROSE_DEFAULTS.has(key)) continue
    const row = rows.get(key)
    assert.ok(row, `missing docs row for ${key}`)
    const parsed = parseLiteral(row.value)
    assert.notEqual(parsed, undefined, `${key}: default "${row.value}" is neither a literal nor a declared prose default`)
    assert.deepEqual(parsed, value, `${key}: docs say ${row.value}, defaultConfig() says ${JSON.stringify(value)}`)
  }
})

test('prose defaults stay aligned with their implementation', () => {
  const rows = parseRows()
  const defaults = defaultConfig()
  assert.equal(defaults.suppressAgyAutoUpdate, process.platform === 'win32')
  assert.match(rows.get('suppressAgyAutoUpdate')?.value.replaceAll('`', '') ?? '', /true on Windows, false elsewhere/)
  assert.ok(defaults.fallbackModels.length > 0)
  assert.match(rows.get('fallbackModels')?.value ?? '', /lineup/i)
})

/** Env names the resolver reads, in source order. */
function envNamesReadByResolver(): string[] {
  const names = new Set<string>()
  for (const m of configSource.matchAll(/env\.(DSH_AGY_[A-Z0-9_]+)/g)) names.add(m[1]!)
  return [...names]
}

/** Env names this row claims are honoured, from its backticked env cell. */
function documentedEnvNames(): string[] {
  const names: string[] = []
  for (const line of doc.split('\n')) {
    if (!line.startsWith('| `')) continue
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    const env = cells[1] ?? ''
    for (const m of env.matchAll(/`(DSH_AGY_[A-Z0-9_]+)`/g)) names.push(m[1]!)
  }
  return names
}

// The env column is a promise: a row that names `DSH_AGY_X` tells the user that
// variable changes behaviour. Documenting one the resolver never reads (the
// retired `DSH_AGY_REAP_ORPHAN_MCP` did exactly that) is worse than no row.
test('every documented environment variable is actually read', () => {
  const read = new Set(envNamesReadByResolver())
  for (const name of documentedEnvNames()) {
    assert.equal(read.has(name), true, `docs/CONFIGURATION.md documents ${name}, but src/common/config.ts never reads it`)
  }
})

test('every environment variable the resolver reads is documented', () => {
  for (const name of envNamesReadByResolver()) {
    assert.match(doc, new RegExp(name), `${name} is read by src/common/config.ts but not documented in docs/CONFIGURATION.md`)
  }
})

// The offline catalog is prose in the table (its value is an array of objects),
// so nothing type-checks it against the code. List every model or list none.
test('the documented offline lineup matches DEFAULT_FALLBACK_MODELS', () => {
  const row = parseRows().get('fallbackModels')
  assert.ok(row, 'missing fallbackModels row')
  // The roster is the value cell (its default); the description explains when
  // the catalog is used.
  for (const model of DEFAULT_FALLBACK_MODELS) {
    assert.ok(row.value.includes(model.name), `docs/CONFIGURATION.md fallbackModels row omits "${model.name}"`)
  }
})
