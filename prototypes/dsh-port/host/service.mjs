import {
  createConfirmationBroker,
  createWriteExecutor,
  prepareWrite,
  sealPlan,
} from './write-policy.mjs'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { DSH_PACKAGE_NAME } from '../package-identity.mjs'

const shared = new URL(import.meta.url.includes('/prototypes/dsh-port/host/')
  ? '../../../shared/mattskillsdeck/' : '../shared/mattskillsdeck/', import.meta.url)
const completionGate = () => import(new URL('v4/completion.mjs',shared))

const SETTING_KEYS = new Set(['backend', 'layout'])
const SECRET_KEY = /(?:secret|token|password|passwd|credential|api[-_.]?key|authorization|auth|cookie|session|private[-_.]?key)/i

function safeSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('settings patch must be an object')
  const entries = Object.entries(patch)
  if (entries.length === 0 || entries.length > 32) throw new Error('settings patch size is invalid')
  for (const [key, value] of entries) {
    if (!SETTING_KEYS.has(key)) {
      if (SECRET_KEY.test(key)) throw new Error(`secret-like setting '${key}' must use ctx.credentials`)
      throw new Error(`unsupported setting '${key}'`)
    }
    if (key === 'backend' && !['github', 'markdown', 'gitlab', 'other'].includes(value)) throw new Error('unsupported tracker backend')
    if (key === 'layout' && typeof value !== 'string') throw new Error('setting layout must be a string')
    if (typeof value === 'string' && value.length > 256) throw new Error(`setting '${key}' is too long`)
  }
  return Object.fromEntries(entries)
}

function samePath(left, right) {
  const normalize = value => {
    const text = path.resolve(String(value))
    return /^[A-Za-z]:/.test(text) ? text.toLowerCase() : text
  }
  return normalize(left) === normalize(right)
}

function githubRepository(raw) {
  const text = String(raw || '').trim()
  const match = /^(?:https?:\/\/github\.com\/|git@github\.com:)([^/]+)\/([^/]+?)(?:\.git)?$/u.exec(text)
  if (!match) throw new Error('project origin is not a GitHub repository')
  return `${match[1]}/${match[2]}`
}

async function assertCanonicalPath(root, requested) {
  const canonicalRoot = await realpath(root)
  let candidate = path.resolve(canonicalRoot, String(requested))
  while (true) {
    try {
      const canonical = await realpath(candidate)
      const relative = path.relative(canonicalRoot, canonical)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error('write path escapes project root')
      }
      return
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      const parent = path.dirname(candidate)
      if (parent === candidate) throw new Error('write path escapes project root')
      candidate = parent
    }
  }
}

export function createHostService({
  ctx,
  dataStore,
  skillCatalog,
  run,
  workspaceRegistry,
  closeControl,
  dataWarning = null,
  now = () => Date.now(),
} = {}) {
  if (!dataStore) throw new Error('dataStore is required')
  if (!skillCatalog) throw new Error('skillCatalog is required')
  if (run !== undefined && typeof run !== 'function') throw new Error('run must be a function')
  const closure = async()=>closeControl ?? (await completionGate()).completion
  let setup
  const confirmations = createConfirmationBroker({ now })
  const executeWrite = run
    ? createWriteExecutor({
        run, confirmations, audit: dataStore.audit,
        async guardedRun(plan, write) {
          if (plan.operation !== 'issue.close') return write()
          return (await closure()).confirm(plan.projectRoot, plan.targetRepo, Number(plan.argv[2]), plan.approval, write)
        },
        async revalidate(plan) {
          const root = await validateProject(plan.projectRoot, plan.targetRepo)
          if (plan.operation === 'git.push') await (await completionGate()).checkLegacyPublication(root)
          if (!samePath(root, plan.projectRoot)) throw new Error('Workspace changed, prepare a new plan')
        },
      })
    : null
  let skillControl

  async function validateProject(projectRoot, targetRepo) {
    if (!workspaceRegistry || typeof workspaceRegistry.list !== 'function') {
      throw new Error('workspace identity service is unavailable')
    }
    const canonical = await realpath(projectRoot)
    const workspaces = workspaceRegistry.list()
    const allowed = await Promise.all((Array.isArray(workspaces) ? workspaces : []).map(async workspace => {
      try {
        return await realpath(workspace.path)
      } catch {
        return null
      }
    }))
    if (!allowed.some(candidate => candidate && samePath(candidate, canonical))) {
      throw new Error('projectRoot is not a registered Workspace')
    }
    if (targetRepo) {
      if (!run) throw new Error('subprocess service is unavailable')
      const result = await run('git', ['config', '--get', 'remote.origin.url'], { cwd: canonical })
      if (result?.exitCode !== undefined && result.exitCode !== 0) throw new Error('project has no GitHub origin')
      if (githubRepository(result?.stdout) !== targetRepo) throw new Error('repo does not match the project origin')
    }
    return canonical
  }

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
          const entry = bundles?.find?.(bundle => bundle.name === DSH_PACKAGE_NAME)
          update = entry
            ? { status: entry.error ? 'error' : entry.enabled ? 'enabled' : 'disabled', version: entry.version || null, error: entry.error || null }
            : { status: 'not-installed' }
        } catch (error) {
          update = { status: 'unknown', error: String(error?.message || error) }
        }
      }
      return {
        data: {
          ...dataStore.status,
          warning: dataWarning || '',
          storageLabel: 'profile plugin-data/wozhendeshifwa.mattskillsdeck',
          auditLabel: 'write-audit.jsonl',
          logLabel: 'DSH profile diagnostics',
        },
        skills,
        update,
      }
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
    async initPublish(request,signal) {
      if (dataStore.status.status !== 'ready') throw Error('工作区存储不可用。')
      const {createBootstrap} = await import(new URL('v4/bootstrap.mjs',shared))
      setup ??= createBootstrap()
      const root=await validateProject(request.cwd)
      const check=async()=>{
        const matches=workspaceRegistry.list().filter(w=>w.path && samePath(w.path,root))
        if(signal?.aborted || matches.length!==1 || !samePath(root,request.cwd) ||
            !samePath(await validateProject(request.cwd),root)) throw Error('工作区已切换，请重新预览。')
      }
      const log={operation:'initPublish',category:'git-write',projectRoot:root,confirmation:request.phase}
      let result
      try { result=await setup(root,request,check,root) }
      catch (error) { await dataStore.audit({...log,ok:false,errorKind:'bootstrap-failed'});throw error }
      await dataStore.audit({...log,ok:true})
      return result
    },
    async requestWrite(operation, input) {
      if (dataStore.status.status !== 'ready') throw new Error(`data store is ${dataStore.status.status}`)
      input = structuredClone(input)
      if (operation === 'issue.close' && Object.keys(input).some(key=>!['projectRoot','repo','issue'].includes(key)) ||
          operation.startsWith('issue.') && ('close' in input || 'state' in input)) throw Error('请单独提交关闭计划，不能混合修改字段')
      const candidate = prepareWrite(operation, input)
      const targetRepo = candidate.category === 'external-github' ? input.repo : undefined
      const projectRoot = await validateProject(candidate.projectRoot, targetRepo)
      if (Array.isArray(input.paths)) {
        for (const target of input.paths) await assertCanonicalPath(projectRoot, target)
      }
      if (operation === 'git.push') await (await completionGate()).checkLegacyPublication(projectRoot)
      if (operation === 'issue.close') candidate.approval = await (await closure()).prepare(projectRoot, targetRepo, Number(candidate.argv[2]))
      const plan = sealPlan({ ...candidate, projectRoot, ...(targetRepo ? { targetRepo } : {}) })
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
