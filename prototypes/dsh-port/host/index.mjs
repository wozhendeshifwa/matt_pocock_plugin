import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import {
  DSH_PACKAGE_NAME,
  DSH_PACKAGE_VERSION,
} from '../package-identity.mjs'
import { resolveDataRoot } from './data-store.mjs'
import { resumeDesktop } from './desktop-resume.mjs'
import { openPreferredDataStore } from './domain-store.mjs'
import { createHostService } from './service.mjs'
import { createSkillCatalog } from './skill-catalog.mjs'
import { createSubprocessRunner } from './subprocess-runner.mjs'
import { createReadRpc } from './read-rpc.mjs'
import { registerHandoffTool } from './handoff-tool.mjs'
import { registerContextPressure } from './context-pressure.mjs'

export const packageIdentity = Object.freeze({
  name: DSH_PACKAGE_NAME,
  version: DSH_PACKAGE_VERSION,
})

export function apply(ctx = {}, config) {
  return activate(ctx, config)
}

export const inject = ['skills', 'connection', 'subprocess', 'timer', 'workspaceRegistry']

export const Config = await import('@deepseek-ai/schemastery')
  .then(module => module.default.object({
    supplementalSkillsDir: module.default.string(),
    writeTimeoutMs: module.default.natural().min(1000).max(600_000).default(120_000),
  }))
  .catch(() => undefined)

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

function defaultSupplementalSkillsDir(config) {
  if (config.supplementalSkillsDir) return path.resolve(config.supplementalSkillsDir)
  const codexHome = String(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'))
  return path.join(codexHome, 'skills')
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
  const supplementalSkillsDir = defaultSupplementalSkillsDir(config)
  const skillCatalog = createSkillCatalog({ vendorSkillsDir, supplementalSkillsDir })
  const subprocess = ctx.get?.('subprocess')
  const timer = ctx.get?.('timer')
  const lifetime = new AbortController()
  const runner = createSubprocessRunner({ subprocess, timer, lifetime: lifetime.signal, timeoutMs: config.writeTimeoutMs })
  const service = createHostService({
    ctx,
    dataStore,
    skillCatalog,
    run: runner,
    workspaceRegistry: ctx.get?.('workspaceRegistry'),
    dataWarning: data.warning,
  })
  const readRpc = runner
    ? createReadRpc({ ctx, run: runner, logger, service, lifetime: lifetime.signal })
    : { dispose: () => {}, available: false, reason: 'subprocess service is unavailable' }

  // Older Desktop profiles can still use the ordinary board and drafts.
  ctx.inject?.(['tools', 'agents', 'sessions', 'sessionController', 'sessionQuery', 'agentPresets'], injected => {
    const dispose = registerHandoffTool(injected, ctx)
    injected.effect(() => resumeDesktop(injected, dataRoot))
    injected.effect(() => dispose)
    injected.inject(['sessionProjections'], scoped => {
      const stop = registerContextPressure(scoped, ctx)
      scoped.effect(() => stop)
    })
  })

  let disposeSkills
  if (ctx.skills?.registerProvider) {
    disposeSkills = ctx.skills.registerProvider(control => {
      service.setSkillControl(control)
      return skillCatalog
    })
  } else {
    logger?.warn?.('skills-service-unavailable')
  }

  let disposeService
  ctx.effect?.(() => {
    disposeService = ctx.provide?.('mattskillsdeck', service)
    return async () => {
      lifetime.abort(new Error('MattSkillsDeck plugin disposed'))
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
