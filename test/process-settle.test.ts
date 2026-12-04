// Settling on 'exit' instead of 'close' loses the tail of a run: Node fires
// 'exit' the moment the child is gone, while stdout/stderr may still be in the
// pipes. The run then settles truncated — and when the lost tail was the
// `result` event the turn surfaced as "agy stream ended without a result event".
//
// (agy's `root agent idle; waiting …` marker is already matched per LINE: the
// console decoder buffers to complete lines, so a pipe boundary cannot split it.)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startAgyProcess } from '../src/runtime/agy/process.ts'

test('a run settles on close, so output still in the pipes is not dropped', async () => {
  // The child exits immediately while a grandchild holds the inherited stdout
  // and writes the last line 100 ms later. Settling on 'exit' would resolve the
  // outcome before that line exists.
  const script = [
    "const { spawn } = require('node:child_process')",
    "const g = spawn(process.execPath, ['-e', \"setTimeout(() => { process.stdout.write('GRANDCHILD-TAIL' + String.fromCharCode(10)); process.exit(0) }, 100)\"], { stdio: ['ignore', 'inherit', 'ignore'] })",
    'g.unref()',
    'setTimeout(() => process.exit(0), 10)',
  ].join('\n')
  const lines: string[] = []
  const proc = startAgyProcess({
    bin: process.execPath,
    args: ['-e', script],
    timeoutMs: 20_000,
    onLine: (line) => lines.push(line),
  })
  const outcome = await proc.outcome
  assert.equal(outcome.code, 0)
  assert.ok(outcome.stdout.includes('GRANDCHILD-TAIL'), `stdout tail must survive the exit (got ${JSON.stringify(outcome.stdout)})`)
  assert.deepEqual(lines, ['GRANDCHILD-TAIL'], 'the last line must reach the parser exactly once')
})
