import * as nodeFs from 'node:fs/promises'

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
  load = loadVendorVersionControl,
} = {}) {
  if (typeof target !== 'function') throw new Error('workspace target resolver is required')
  const subprocess = ctx?.get?.('subprocess')
  const timer = ctx?.get?.('timer')
  if (!subprocess?.spawn || !subprocess?.resolveExecutable) {
    throw new Error('subprocess service is required for version control')
  }
  if (!timer?.timeout) throw new Error('timer service is required for version control')

  let instancePromise
  async function instance() {
    if (!instancePromise) {
      instancePromise = load().then(module => {
        if (typeof module?.createVersionControl !== 'function') {
          throw new Error('vendor version-control module is unavailable')
        }
        return module.createVersionControl({
          subprocess,
          timer,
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
      })
    }
    return instancePromise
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
      const versionControl = await instance()
      return versionControl[method](args)
    })
  }

  return Object.freeze({
    gitStatus: payload => invoke('handleGitStatus', payload),
    gitDiff: payload => invoke('handleGitDiff', payload),
    gitLog: payload => invoke('handleGitLog', payload),
  })
}
