/**
 * Plain timer sleep: resolves after `ms`, and `ms <= 0` still yields one
 * macrotask exactly like the raw `new Promise(setTimeout)` calls this replaces.
 *
 * Abort-aware waits intentionally do NOT live here: their callers must choose
 * the rejection type (attempt failure vs. process abort) and the exact message,
 * and the old copies disagreed on abort behaviour. `abortableDelay` in
 * src/provider/attempt.ts remains the one signal-aware sleep.
 */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Abort-aware timer sleep that resolves early when `signal` aborts. */
export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    timer.unref?.()
    signal?.addEventListener('abort', finish, { once: true })
  })
}
