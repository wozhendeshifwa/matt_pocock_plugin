export function createSubprocessRunner({ subprocess, timer, timeoutMs = 120_000 } = {}) {
  if (!subprocess?.resolveExecutable || !subprocess?.spawn) return null
  return async function run(command, args, { cwd, signal } = {}) {
    if (!Array.isArray(args) || args.some(value => typeof value !== 'string')) throw new Error('argv must be strings')
    signal?.throwIfAborted()
    const executable = await subprocess.resolveExecutable(command)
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
    let timerHandle
    const deadline = new Promise((_, reject) => {
      timerHandle = typeof timer?.timeout === 'function'
        ? timer.timeout(timeoutMs)
        : new Promise(resolve => setTimeout(resolve, timeoutMs))
      Promise.resolve(timerHandle).then(() => reject(new Error('write command timed out')))
    })
    let onAbort
    const aborted = new Promise((_, reject) => {
      if (!signal) return
      onAbort = () => reject(signal.reason || new Error('write command aborted'))
      signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      const result = await Promise.race([handle.done, deadline, aborted])
      const collected = (stream) => stream?.finalize?.() || stream?.readFrom?.(0) || {}
      const stdout = collected(handle.collected?.stdout).text || ''
      const stderr = collected(handle.collected?.stderr).text || ''
      return { ...result, stdout, stderr }
    } catch (error) {
      try { handle.terminate?.() } catch {}
      throw error
    } finally {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      try { timerHandle?.cancel?.() } catch {}
    }
  }
}
