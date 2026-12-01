// A read step's stream result is EMPTY on stdout: the body only lives in agy's
// conversation DB (field 140.2.1), so the mirror card used to say "(no output)".
// This covers the two halves of that fix end to end — the DB read and the
// cleaned recovery the mirror tool hands to the card (upstream v0.6.105).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { __setAgyDbDirForTest, clearAgyDbCache, readFullToolResult } from '../src/host/agy-db.ts'
import { recoverRecordedResult } from '../src/provider/mirror/result-recovery.ts'

function encodeVarint(n: number): Buffer {
  const bytes: number[] = []
  let val = n
  while (val > 127) {
    bytes.push((val & 0x7f) | 0x80)
    val >>>= 7
  }
  bytes.push(val & 0x7f)
  return Buffer.from(bytes)
}

/** One length-delimited protobuf field (tag << 3 | 2). */
function fieldDelimited(tag: number, payload: Buffer): Buffer {
  return Buffer.concat([encodeVarint((tag << 3) | 2), encodeVarint(payload.length), payload])
}

/** Outer field 5 wraps inner {f1 callId, f2 name, f3 argsJSON} — a tool step. */
function buildToolStepPayload(toolName: string, args: Record<string, unknown>): Buffer {
  const inner = Buffer.concat([
    fieldDelimited(1, Buffer.from('call_test123', 'utf-8')),
    fieldDelimited(2, Buffer.from(toolName, 'utf-8')),
    fieldDelimited(3, Buffer.from(JSON.stringify(args), 'utf-8')),
  ])
  return Buffer.concat([Buffer.from([0x08, 0x01, 0x20, 0x02]), fieldDelimited(5, inner)])
}

/** step_payload → 140 (result container) → 2 (ToolResult) → 1 (rendered text). */
function withResult(payload: Buffer, text: string): Buffer {
  const container = Buffer.concat([
    fieldDelimited(1, Buffer.from('status', 'utf-8')),
    fieldDelimited(2, fieldDelimited(1, Buffer.from(text, 'utf-8'))),
  ])
  return Buffer.concat([payload, fieldDelimited(140, container)])
}

test('an empty read result is recovered from the DB and shown clean', async (t) => {
  let Database: new (path: string) => { prepare(sql: string): { run(...p: unknown[]): unknown }; close(): void }
  try {
    ({ DatabaseSync: Database } = await import('node:sqlite') as {
      DatabaseSync: new (path: string) => { prepare(sql: string): { run(...p: unknown[]): unknown }; close(): void }
    })
  } catch {
    return t.skip('node:sqlite unavailable')
  }
  const root = await mkdtemp(join(tmpdir(), 'agy-db-result-'))
  t.after(async () => {
    clearAgyDbCache()
    __setAgyDbDirForTest(join(tmpdir(), 'agy-db-result-unset'))
    await rm(root, { recursive: true, force: true })
  })
  const conversationId = 'conv-result-1'
  const dbPath = join(root, `${conversationId}.db`)

  // Verbatim shape agy stores: the envelope + read header + line-number gutter.
  const rendered = [
    'Created At: 2026-11-26T19:35:34+08:00',
    'Completed At: 2026-11-26T19:35:36+08:00',
    'Showing lines 1-3 of 3',
    '1: # Title',
    '2: body',
    '3: tail',
  ].join('\n')
  const payload = withResult(buildToolStepPayload('read_file', { Path: '/tmp/a.md' }), rendered)

  const db = new Database(dbPath)
  try {
    db.prepare('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB);').run()
    db.prepare(`INSERT INTO steps (idx,step_type,status,step_payload) VALUES (23,5,3,X'${payload.toString('hex')}');`).run()
  } finally {
    db.close()
  }

  __setAgyDbDirForTest(root)
  clearAgyDbCache()

  assert.equal(await readFullToolResult(conversationId, 23), rendered, 'the DB holds the rendered result')

  const rec = {
    conversationId,
    accountHome: undefined,
    eventAt: () => ({ kind: 'step', stepKind: 'tool', stepKey: '23' }),
  } as unknown as Parameters<typeof recoverRecordedResult>[0]
  assert.equal(
    await recoverRecordedResult(rec, 0, 'read_file'),
    '# Title\nbody\ntail',
    'envelope, read header and gutter are stripped before the card sees it',
  )

  // A step without a recorded result stays null instead of inventing one.
  assert.equal(await readFullToolResult(conversationId, 24), null)
})
