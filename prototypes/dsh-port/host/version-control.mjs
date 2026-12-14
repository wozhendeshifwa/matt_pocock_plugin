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
  async function instance(deadlines) {
    const module = await (modulePromise ??= load())
    if (typeof module?.createVersionControl !== 'function') {
      throw new Error('vendor version-control module is unavailable')
    }
    return module.createVersionControl({
      subprocess: {
        spawn(options) {
          const signal = commandSignal(options.signal, lifetime)
          signal?.throwIfAborted()
          return subprocess.spawn({ ...options, signal })
        },
      },
      timer: {
        timeout(ms) {
          const deadline = commandDeadline(timer, ms, lifetime)
          deadlines.push(deadline)
          return deadline.promise
        },
      },
      fs: nodeFs,
      getPlatform: async () => subprocess,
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

  async function withWorkspace(payload, handler) {
    try {
      const requested = String(payload?.cwd || '')
      const resolved = await target(requested, { github: false })
      return await handler({ ...(payload || {}), cwd: resolved.cwd })
    } catch (error) {
      return failure('env', error?.message || error)
    }
  }

  async function invoke(method, payload) {
    return withWorkspace(payload, async args => {
      // Each vendor read races multiple commands. Never release another read's timers.
      const deadlines = []
      try {
        lifetime?.throwIfAborted()
        const versionControl = await instance(deadlines)
        return await versionControl[method](args)
      } finally {
        await Promise.all(deadlines.map(deadline => deadline.dispose()))
      }
    })
  }

  return Object.freeze({
    gitStatus: payload => invoke('handleGitStatus', payload),
    gitDiff: payload => invoke('handleGitDiff', payload),
    gitLog: payload => invoke('handleGitLog', payload),
  })
}
