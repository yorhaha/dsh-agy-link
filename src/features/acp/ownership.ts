// Ownership of the `agy acp` processes this plugin spawns.
//
// WHY
//   "A direct child of the DSH host" is NOT proof that a process is ours. Every
//   plugin running inside the same host spawns its own `agy acp` from that same
//   process, so a sibling plugin's server matched the stray reaper's pattern and
//   was killed as a stray. Measured upstream on 2026-12-04: a sibling plugin's
//   Antigravity backend was killed every ~15 s (the status observe window) and
//   every ~60 s (the idle sweep) until its restart budget ran out.
//
// HOW
//   Every `agy acp` this plugin spawns carries `--log-file <path>` pointing into
//   `<state>/agy-link/logs` (spawn.ts: `resolveAcpLogFile`). That marker proves
//   OWNERSHIP — "this process is mine" — and is used for nothing else. It never
//   identifies somebody else's process, so a hand-started terminal `agy acp`, a
//   second DSH instance and every sibling plugin are left alone.
//
//   The value is parsed as an ARGUMENT, not substring-matched: the path may be
//   quoted, and a sibling could otherwise name its own file `.../agy-link/...`
//   by coincidence.
import { join } from 'node:path'
import { stateDir } from '../../common/config.ts'

/** The `--log-file` argument every ACP spawn of ours carries. */
export const ACP_LOG_FILE_FLAG = '--log-file'

const FLAG_ARG_RE = /(?:^|\s)--log-file\s+(?:"([^"]*)"|'([^']*)'|(\S+))/

/** Value of `--log-file` in a command line, or `undefined` when absent/empty. */
export function parseAcpLogFileArg(commandLine: string): string | undefined {
  const m = FLAG_ARG_RE.exec(commandLine)
  if (m === null) return undefined
  const value = m[1] ?? m[2] ?? m[3] ?? ''
  return value === '' ? undefined : value
}

/** The directory this plugin writes its own `acp-*.log` files into. */
export function ownedAcpLogDir(): string {
  return join(stateDir(), 'logs')
}

function normalize(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

/**
 * True when `commandLine` names an `agy acp` this plugin spawned.
 *
 * One-directional on purpose: it proves ownership. A process that fails the
 * check is simply not ours to kill — never evidence that it belongs to someone
 * else.
 */
export function isOwnedAcpCommandLine(commandLine: string, logDir: string = ownedAcpLogDir()): boolean {
  const logFile = parseAcpLogFileArg(commandLine)
  if (logFile === undefined) return false
  return normalize(logFile).startsWith(`${normalize(logDir)}/`)
}
