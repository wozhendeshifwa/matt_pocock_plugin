import * as nodeFs from 'node:fs/promises'
import { commandDeadline, commandSignal } from './subprocess-runner.mjs'

const VENDOR_URLS = [
  new URL('../vendor/mattskills-1.8.0-rc.7/lib/versionControl.js', import.meta.url),
  new URL('../../../vendor/mattskills-1.8.0-rc.7/lib/versionControl.js', import.meta.url),
]

async function loadVendorVersionControl() {
  let lastError
  for (const url of VENDOR_URLS) {
    try {
      return await import(url.href)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function failure(kind, message) {
  return { ok: false, error: { kind, message: String(message) } }
}

// Frozen runGit starts a command, then sets its watchdog and timeout before
// awaiting the result. Each read gets its own services, including its own cursor.
function gitCommands(subprocess, timer, signal) {
  const pending = new Set()
  let current
  function finish(command) {
    pending.delete(command)
    return Promise.all([...command.timers].map(release => release()))
  }
  return {
    subprocess: {
      spawn(options) {
        const command = { signal: commandSignal(options.signal, signal), timers: new Set() }
        command.signal?.throwIfAborted()
        const handle = subprocess.spawn({ ...options, signal: command.signal })
        pending.add(command)
        current = command
        return {
          done: handle.done.finally(() => finish(command)),
          collected: handle.collected,
          terminate() {
            if (pending.has(command)) handle.terminate()
          },
        }
      },
    },
    timer: {
      timeout(ms) {
        const command = current
        const deadline = commandDeadline(timer, ms, command.signal)
        function release() {
          if (command.timers.delete(release)) return deadline.dispose()
        }
        command.timers.add(release)
        return deadline.promise.finally(release)
      },
    },
    dispose: () => Promise.all([...pending].map(finish)),
  }
}

export function createVersionControlAdapter({
  ctx,
  logger,
  target,
  lifetime,
  load = loadVendorVersionControl,
} = {}) {
  if (typeof target !== 'function') throw new Error('workspace target resolver is required')
  const subprocess = ctx?.get?.('subprocess')
  const timer = ctx?.get?.('timer')
  if (!subprocess?.spawn || !subprocess?.resolveExecutable) {
    throw new Error('subprocess service is required for version control')
  }
  if (!timer?.timeout) throw new Error('timer service is required for version control')

  let modulePromise
  async function instance(commands, signal) {
    const module = await (modulePromise ??= load())
    if (typeof module?.createVersionControl !== 'function') {
      throw new Error('vendor version-control module is unavailable')
    }
    return module.createVersionControl({
      subprocess: commands.subprocess,
      timer: commands.timer,
      fs: nodeFs,
      getPlatform: async () => ({
        resolveExecutable: (command, env) => subprocess.resolveExecutable(command, env, signal),
      }),
      DEFAULT_CWD: '',
      TIMEOUT_MS: 20_000,
      gate: null,
      logCtx: typeof logger?.info === 'function'
        ? {
            fire(level, event, fields) {
              const write = logger[level] || logger.info
              write.call(logger, event, fields)
            },
          }
        : null,
    })
  }

  async function withWorkspace(payload, signal, handler) {
    try {
      signal?.throwIfAborted()
      const requested = String(payload?.cwd || '')
      const resolved = await target(requested, { github: false })
      // Trust the host request, never a signal supplied in the JSON body.
      const result = await handler({ ...payload, cwd: resolved.cwd, signal })
      // The frozen Git lookup maps every rejection to a missing executable.
      signal?.throwIfAborted()
      return result
    } catch (error) {
      if (signal?.aborted) return failure('cancelled', signal.reason?.message || signal.reason)
      return failure('env', error?.message || error)
    }
  }

  async function invoke(method, payload, requestSignal) {
    const signal = commandSignal(requestSignal, lifetime)
    return withWorkspace(payload, signal, async args => {
      const commands = gitCommands(subprocess, timer, signal)
      try {
        signal?.throwIfAborted()
        const versionControl = await instance(commands, signal)
        signal?.throwIfAborted()
        return await versionControl[method](args)
      } finally {
        await commands.dispose()
      }
    })
  }

  return Object.freeze({
    gitStatus: (payload, signal) => invoke('handleGitStatus', payload, signal),
    gitDiff: (payload, signal) => invoke('handleGitDiff', payload, signal),
    gitLog: (payload, signal) => invoke('handleGitLog', payload, signal),
  })
}
