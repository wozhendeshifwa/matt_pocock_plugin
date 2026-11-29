import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  DSH_PACKAGE_NAME,
  DSH_PACKAGE_VERSION,
} from '../package-identity.mjs'
import { resolveDataRoot } from './data-store.mjs'
import { openPreferredDataStore } from './domain-store.mjs'
import { createHostService } from './service.mjs'
import { createSkillCatalog } from './skill-catalog.mjs'
import { createSubprocessRunner } from './subprocess-runner.mjs'
import { createReadRpc } from './read-rpc.mjs'

export const packageIdentity = Object.freeze({
  name: DSH_PACKAGE_NAME,
  version: DSH_PACKAGE_VERSION,
})

export function apply(ctx = {}, config) {
  return activate(ctx, config)
}

export const inject = ['skills', 'connection', 'subprocess', 'timer']

function validConfig(config = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('plugin config must be an object')
  if (config.supplementalSkillsDir !== undefined && config.supplementalSkillsDir !== null
    && typeof config.supplementalSkillsDir !== 'string') throw new Error('supplementalSkillsDir must be a string')
  if (config.writeTimeoutMs !== undefined && (!Number.isInteger(config.writeTimeoutMs) || config.writeTimeoutMs < 1000 || config.writeTimeoutMs > 600_000)) {
    throw new Error('writeTimeoutMs must be between 1000 and 600000')
  }
  return Object.freeze({
    supplementalSkillsDir: config.supplementalSkillsDir || null,
    writeTimeoutMs: config.writeTimeoutMs || 120_000,
  })
}

async function activate(ctx, rawConfig) {
  const config = validConfig(rawConfig)
  const logger = typeof ctx.logger === 'function' ? ctx.logger(packageIdentity.name) : ctx.logger
  if (typeof ctx.get !== 'function') {
    logger?.debug?.('host-ready-minimal', packageIdentity)
    return null
  }
  const profileContext = ctx.get?.('profileContext')
  if (!profileContext?.home && !profileContext?.dir) throw new Error('profileContext.home is required')

  const dataRoot = await resolveDataRoot(profileContext)
  const data = await openPreferredDataStore({ ctx, root: dataRoot })
  const dataStore = data.store
  if (data.warning) logger?.warn?.('storage-domain-fallback', { reason: data.warning })
  const vendorSkillsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'mattskills-1.8.0-rc.7', 'bundled-skills')
  const supplementalSkillsDir = config.supplementalSkillsDir ? path.resolve(config.supplementalSkillsDir) : null
  const skillCatalog = createSkillCatalog({ vendorSkillsDir, supplementalSkillsDir })
  const subprocess = ctx.get?.('subprocess')
  const timer = ctx.get?.('timer')
  const runner = createSubprocessRunner({ subprocess, timer, timeoutMs: config.writeTimeoutMs })
  const readRpc = runner
    ? createReadRpc({ ctx, run: runner, logger })
    : { dispose: () => {}, available: false, reason: 'subprocess service is unavailable' }

  let disposeSkills
  if (ctx.skills?.registerProvider) {
    disposeSkills = ctx.skills.registerProvider(control => {
      service?.setSkillControl(control)
      return skillCatalog
    })
  } else {
    logger?.warn?.('skills-service-unavailable')
  }

  const service = createHostService({
    ctx,
    dataStore,
    skillCatalog,
    run: runner,
    dataWarning: data.warning,
  })

  let disposeService
  ctx.effect?.(() => {
    disposeService = ctx.provide?.('mattskillsdeck', service)
    return async () => {
      try { disposeService?.() } catch {}
      try { disposeSkills?.() } catch {}
      try { readRpc.dispose?.() } catch {}
      await service.dispose()
    }
  })
  if (!ctx.effect) {
    disposeService = ctx.provide?.('mattskillsdeck', service)
  }
  logger?.info?.('host-ready', {
    ...packageIdentity,
    data: dataStore.status,
    skills: await skillCatalog.summary(),
    readRpc: { available: readRpc.available, reason: readRpc.reason || null },
  })
  return service
}

export default {
  name: packageIdentity.name,
  inject,
  apply,
}
