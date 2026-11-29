import {
  createConfirmationBroker,
  createWriteExecutor,
  prepareWrite,
  sealPlan,
} from './write-policy.mjs'

const SETTING_KEY = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/
const SECRET_KEY = /(?:secret|token|password|passwd|credential|api[-_.]?key|authorization)/i

function safeSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('settings patch must be an object')
  const entries = Object.entries(patch)
  if (entries.length === 0 || entries.length > 32) throw new Error('settings patch size is invalid')
  for (const [key, value] of entries) {
    if (!SETTING_KEY.test(key)) throw new Error(`invalid setting key '${key}'`)
    if (SECRET_KEY.test(key)) throw new Error(`secret-like setting '${key}' must use ctx.credentials`)
    if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) throw new Error(`setting '${key}' must be scalar`)
    if (typeof value === 'string' && value.length > 4096) throw new Error(`setting '${key}' is too long`)
  }
  return Object.fromEntries(entries)
}

export function createHostService({
  ctx,
  dataStore,
  skillCatalog,
  run,
  dataWarning = null,
  now = () => Date.now(),
} = {}) {
  if (!dataStore) throw new Error('dataStore is required')
  if (!skillCatalog) throw new Error('skillCatalog is required')
  if (run !== undefined && typeof run !== 'function') throw new Error('run must be a function')
  const confirmations = createConfirmationBroker({ now })
  const executeWrite = run
    ? createWriteExecutor({ run, confirmations, audit: dataStore.audit })
    : null
  let skillControl

  return {
    data: dataStore,
    skillCatalog,
    setSkillControl(control) {
      if (control && typeof control.invalidate === 'function') skillControl = control
    },
    async status() {
      const skills = await skillCatalog.summary()
      const manager = ctx?.get?.('pluginManager')
      let update = { status: 'unavailable' }
      if (manager && typeof manager.listBundles === 'function') {
        try {
          const bundles = await manager.listBundles()
          const entry = bundles?.find?.(bundle => bundle.name === 'mattskillsdeck-dsh')
          update = entry
            ? { status: entry.error ? 'error' : entry.enabled ? 'enabled' : 'disabled', version: entry.version || null, error: entry.error || null }
            : { status: 'not-installed' }
        } catch (error) {
          update = { status: 'unknown', error: String(error?.message || error) }
        }
      }
      return { data: { ...dataStore.status, warning: dataWarning || '' }, skills, update }
    },
    getSettings() {
      return structuredClone(dataStore.snapshot()?.settings || {})
    },
    async updateSettings(patch) {
      const safe = safeSettings(patch)
      const next = await dataStore.update(current => ({
        ...current,
        settings: { ...current.settings, ...safe },
      }))
      return structuredClone(next.settings)
    },
    async requestWrite(operation, input) {
      if (dataStore.status.status !== 'ready') throw new Error(`data store is ${dataStore.status.status}`)
      const plan = sealPlan(prepareWrite(operation, input))
      return {
        plan,
        confirmation: confirmations.issue(plan),
        preview: {
          operation,
          category: plan.category,
          destructive: plan.destructive,
          projectRoot: plan.projectRoot,
          argv: [...plan.argv],
        },
      }
    },
    async confirmWrite(plan, confirmationId, { signal } = {}) {
      if (!executeWrite) throw new Error('subprocess service is unavailable')
      return executeWrite(plan, { confirmationId, signal })
    },
    async describeCredential(reference, { signal } = {}) {
      const credentials = ctx?.get?.('credentials')
      if (!credentials || typeof credentials.describe !== 'function') return { available: false, configured: false }
      const result = await credentials.describe(reference, signal ? { signal } : undefined)
      return { available: true, configured: result?.configured === true }
    },
    refreshSkills() {
      skillControl?.invalidate()
      return skillCatalog.summary()
    },
    async dispose() {
      await dataStore.close()
    },
  }
}

export { createConfirmationBroker, createWriteExecutor }
