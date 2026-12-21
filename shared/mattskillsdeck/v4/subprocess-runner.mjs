export function commandSignal(signal, lifetime) {
  return signal && lifetime ? AbortSignal.any([signal, lifetime]) : signal ?? lifetime
}

// Cordis timeout(callback, ms) returns a disposer. Its promise overload rejects
// on plugin teardown, so promise-only adapters need both outcomes observed.
export function commandDeadline(timer, ms, signal) {
  let cancelTimer
  let onAbort
  const promise = new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    onAbort = () => reject(signal.reason || new Error('command aborted'))
    signal?.addEventListener('abort', onAbort, { once: true })
    if (typeof timer?.timeout !== 'function') {
      const id = setTimeout(resolve, ms)
      cancelTimer = () => clearTimeout(id)
      return
    }
    const handle = timer.timeout.length === 1 ? timer.timeout(ms) : timer.timeout(resolve, ms)
    if (typeof handle === 'function') cancelTimer = handle
    else {
      handle?.then?.(resolve, reject)
      cancelTimer = () => handle?.cancel?.()
    }
  })
  return {
    promise,
    dispose() {
      if (onAbort) signal?.removeEventListener('abort', onAbort)
      return cancelTimer?.()
    },
  }
}

export function createSubprocessRunner({ subprocess, timer, lifetime, timeoutMs = 120_000 } = {}) {
  if (!subprocess?.resolveExecutable || !subprocess?.spawn) return null
  return async function run(command, args, { cwd, signal } = {}) {
    if (!Array.isArray(args) || args.some(value => typeof value !== 'string')) throw new Error('argv must be strings')
    signal = commandSignal(signal, lifetime)
    signal?.throwIfAborted()
    const executable = await subprocess.resolveExecutable(command, undefined, signal)
    signal?.throwIfAborted()
    const handle = subprocess.spawn({
      argv: [executable, ...args],
      cwd,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: 2 * 1024 * 1024 },
        stderr: { maxBytes: 512 * 1024 },
      },
      graceMs: 2_000,
    })
    const deadline = commandDeadline(timer, timeoutMs, signal)
    try {
      const result = await Promise.race([
        handle.done,
        deadline.promise.then(() => { throw new Error('write command timed out') }),
      ])
      const collected = (stream) => stream?.finalize?.() || stream?.readFrom?.(0) || {}
      const stdout = collected(handle.collected?.stdout).text || ''
      const stderr = collected(handle.collected?.stderr).text || ''
      return { ...result, stdout, stderr }
    } catch (error) {
      try { handle.terminate?.() } catch {}
      throw error
    } finally {
      await deadline.dispose()
    }
  }
}
