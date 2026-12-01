import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { conversationsDirFor, diffConversations, snapshotConversations } from '../src/host/discovery.ts'

/** A throwaway conversations dir, empty and ready for db files. */
function makeDir(): { dir: string; cleanup: () => void } {
  const home = mkdtempSync(join(tmpdir(), 'agy-discovery-'))
  const dir = conversationsDirFor(home)
  mkdirSync(dir, { recursive: true })
  return { dir, cleanup: () => rmSync(home, { recursive: true, force: true }) }
}

test('no new db names no conversation and is not ambiguous', () => {
  const { dir, cleanup } = makeDir()
  try {
    writeFileSync(join(dir, 'conv-old.db'), 'x')
    const outcome = diffConversations(snapshotConversations(dir), dir)
    assert.equal(outcome.conversationId, null)
    assert.equal(outcome.ambiguous, false)
  } finally {
    cleanup()
  }
})

test('exactly one new db names this run conversation', () => {
  const { dir, cleanup } = makeDir()
  try {
    const before = snapshotConversations(dir)
    writeFileSync(join(dir, 'conv-abc.db'), 'x')
    const outcome = diffConversations(before, dir)
    assert.equal(outcome.conversationId, 'conv-abc')
    assert.equal(outcome.ambiguous, false)
  } finally {
    cleanup()
  }
})

test('several new dbs are never guessed: the id stays null (upstream v0.6.115 / #215)', () => {
  const { dir, cleanup } = makeDir()
  try {
    const before = snapshotConversations(dir)
    writeFileSync(join(dir, 'conv-neighbour.db'), 'x')
    writeFileSync(join(dir, 'conv-ours.db'), 'x')
    writeFileSync(join(dir, 'conv-third.db'), 'x')
    const outcome = diffConversations(before, dir)
    // The newest-by-mtime guess used to hand back another session's db; a run
    // that cannot be attributed must fall back to its other discovery paths.
    assert.equal(outcome.conversationId, null, 'must not pick one of several new dbs')
    assert.equal(outcome.ambiguous, true)
  } finally {
    cleanup()
  }
})

test('two new dbs is already ambiguous, not a preference for the newest', () => {
  const { dir, cleanup } = makeDir()
  try {
    const before = snapshotConversations(dir)
    writeFileSync(join(dir, 'conv-a.db'), 'x')
    writeFileSync(join(dir, 'conv-b.db'), 'x')
    const outcome = diffConversations(before, dir)
    assert.equal(outcome.conversationId, null)
    assert.equal(outcome.ambiguous, true)
  } finally {
    cleanup()
  }
})

test('an isolated account HOME is watched instead of the system one', () => {
  const { dir, cleanup } = makeDir()
  try {
    assert.equal(dir.endsWith(join('.gemini', 'antigravity-cli', 'conversations')), true)
    const before = snapshotConversations(dir)
    writeFileSync(join(dir, 'conv-isolated.db'), 'x')
    assert.equal(diffConversations(before, dir).conversationId, 'conv-isolated')
  } finally {
    cleanup()
  }
})
