import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const LABEL = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,63}$/
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const REMOTE = /^[A-Za-z0-9._-]+$/
const BRANCH = /^(?!-)(?!.*\.\.)(?!.*@\{)[A-Za-z0-9._/-]{1,200}$/

export const WRITE_OPERATIONS = Object.freeze({
  'issue.comment': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.labels.add': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.labels.remove': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.assign': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.edit': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.close': { category: 'external-github', confirmation: 'required', destructive: true },
  'issue.reopen': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.create': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.parent': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.parent.remove': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.dependency.add': { category: 'external-github', confirmation: 'required', destructive: false },
  'issue.dependency.remove': { category: 'external-github', confirmation: 'required', destructive: false },
  'git.stage': { category: 'git-write', confirmation: 'required', destructive: false },
  'git.unstage': { category: 'git-write', confirmation: 'required', destructive: false },
  'git.commit': { category: 'git-write', confirmation: 'required', destructive: false },
  'git.fetch': { category: 'git-write', confirmation: 'required', destructive: false },
  'git.pull': { category: 'git-write', confirmation: 'required', destructive: false },
  'git.push': { category: 'git-write', confirmation: 'required', destructive: true },
})

function record(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object`)
  return value
}

function text(value, name, max = 20_000) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required`)
  if (value.includes('\0')) throw new Error(`${name} contains NUL`)
  if (value.length > max) throw new Error(`${name} is too long`)
  return value
}

function repo(value) {
  const name = text(value, 'repo', 200)
  if (!REPO.test(name)) throw new Error('repo must be owner/name')
  return name
}

function issueNumber(value) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error('issue number must be positive')
  return number
}

function label(value) {
  const name = text(value, 'label', 64)
  if (!LABEL.test(name)) throw new Error('invalid label')
  return name
}

function login(value) {
  const name = text(value, 'assignee', 39)
  if (!LOGIN.test(name)) throw new Error('invalid assignee')
  return name
}

function list(value, validate, max = 20) {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) throw new Error('list size is invalid')
  return [...new Set(value.map(validate))]
}

function canonicalInside(root, value) {
  const base = path.resolve(root)
  const target = path.resolve(base, String(value))
  const relative = path.relative(base, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('path escapes project root')
  return { absolute: target, relative: relative.split(path.sep).join('/') }
}

function paths(root, value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) throw new Error('paths are invalid')
  return value.map(item => canonicalInside(root, item).relative)
}

function branch(value, name) {
  const result = text(value, name, 200)
  if (!BRANCH.test(result) || result.includes('\\') || result.startsWith('/') || result.endsWith('/')) throw new Error(`invalid ${name}`)
  return result
}

function remote(value) {
  const result = text(value, 'remote', 100)
  if (!REMOTE.test(result)) throw new Error('invalid remote')
  return result
}

function hash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function prepareWrite(operation, input = {}) {
  const policy = WRITE_OPERATIONS[operation]
  if (!policy) throw new Error('unsupported write operation')
  const args = record(input, 'input')
  const projectRoot = path.resolve(text(args.projectRoot, 'projectRoot', 4096))
  const common = { projectRoot, operation, category: policy.category, destructive: policy.destructive, confirmation: policy.confirmation }

  if (operation === 'issue.comment') {
    const targetRepo = repo(args.repo)
    const issue = issueNumber(args.issue)
    const body = text(args.body, 'body', 65_000)
    return { ...common, argv: ['api', `repos/${targetRepo}/issues/${issue}/comments`, '--method', 'POST', '-f', `body=${body}`] }
  }
  if (operation === 'issue.labels.add' || operation === 'issue.labels.remove') {
    const targetRepo = repo(args.repo)
    const issue = issueNumber(args.issue)
    const names = list(args.labels, label)
    const flag = operation.endsWith('.add') ? '--add-label' : '--remove-label'
    return { ...common, argv: ['issue', 'edit', String(issue), '--repo', targetRepo, ...names.flatMap(name => [flag, name])] }
  }
  if (operation === 'issue.assign') {
    const targetRepo = repo(args.repo)
    const issue = issueNumber(args.issue)
    const names = list(args.assignees, login)
    return { ...common, argv: ['issue', 'edit', String(issue), '--repo', targetRepo, ...names.flatMap(name => ['--add-assignee', name])] }
  }
  if (operation === 'issue.edit') {
    const targetRepo = repo(args.repo)
    const issue = issueNumber(args.issue)
    const argv = ['issue', 'edit', String(issue), '--repo', targetRepo]
    if (args.title !== undefined) argv.push('--title', text(args.title, 'title', 512))
    if (args.body !== undefined) argv.push('--body', text(args.body, 'body', 65_000))
    if (argv.length === 5) throw new Error('issue edit needs title or body')
    return { ...common, argv }
  }
  if (operation === 'issue.close' || operation === 'issue.reopen') {
    const targetRepo = repo(args.repo)
    const issue = issueNumber(args.issue)
    return { ...common, argv: ['issue', operation === 'issue.close' ? 'close' : 'reopen', String(issue), '--repo', targetRepo] }
  }
  if (operation === 'issue.create') {
    const targetRepo = repo(args.repo)
    const argv = ['issue', 'create', '--repo', targetRepo, '--title', text(args.title, 'title', 512), '--body', text(args.body, 'body', 65_000)]
    if (args.labels !== undefined) argv.push(...list(args.labels, label).flatMap(name => ['--label', name]))
    return { ...common, argv }
  }
  if (operation === 'issue.parent') {
    const targetRepo = repo(args.repo)
    const issue = issueNumber(args.issue)
    const parent = issueNumber(args.parent)
    return { ...common, argv: ['issue', 'edit', String(issue), '--repo', targetRepo, '--parent', String(parent)] }
  }
  if (operation === 'issue.parent.remove') {
    const targetRepo = repo(args.repo)
    const issue = issueNumber(args.issue)
    return { ...common, argv: ['issue', 'edit', String(issue), '--repo', targetRepo, '--remove-parent'] }
  }
  if (operation === 'issue.dependency.add') {
    const targetRepo = repo(args.repo)
    const blocked = issueNumber(args.blockedIssue)
    const blocker = issueNumber(args.blockerIssue)
    return { ...common, argv: ['issue', 'edit', String(blocked), '--repo', targetRepo, '--add-blocked-by', String(blocker)] }
  }
  if (operation === 'issue.dependency.remove') {
    const targetRepo = repo(args.repo)
    const blocked = issueNumber(args.blockedIssue)
    const blocker = issueNumber(args.blockerIssue)
    return {
      ...common,
      argv: ['issue', 'edit', String(blocked), '--repo', targetRepo, '--remove-blocked-by', String(blocker)],
    }
  }
  if (operation === 'git.stage') return { ...common, argv: ['add', '--', ...paths(projectRoot, args.paths)] }
  if (operation === 'git.unstage') return { ...common, argv: ['reset', 'HEAD', '--', ...paths(projectRoot, args.paths)] }
  if (operation === 'git.commit') return { ...common, argv: ['commit', '-m', text(args.message, 'message', 10_000)] }
  if (operation === 'git.fetch') return { ...common, argv: ['fetch', remote(args.remote || 'origin')] }
  if (operation === 'git.pull') return { ...common, argv: ['pull', '--ff-only'] }
  if (operation === 'git.push') {
    const local = branch(args.localBranch, 'local branch')
    const target = branch(args.remoteBranch || local, 'remote branch')
    return { ...common, argv: ['push', '--no-follow-tags', remote(args.remote || 'origin'), `${local}:${target}`] }
  }
  throw new Error('unsupported write operation')
}

export function sealPlan(plan) {
  if (!plan || !Array.isArray(plan.argv) || plan.argv.some(value => typeof value !== 'string')) throw new Error('invalid write plan')
  const frozen = Object.freeze({
    ...plan,
    argv: Object.freeze([...plan.argv]),
    planHash: hash(plan),
  })
  return frozen
}

function verifyPlanHash(plan) {
  const { planHash, ...content } = plan
  if (!planHash || hash(content) !== planHash) throw new Error('write plan was modified after confirmation')
}

export function createConfirmationBroker({ now = () => Date.now(), ttlMs = 120_000 } = {}) {
  const pending = new Map()
  return {
    issue(plan) {
      const id = randomUUID()
      pending.set(id, { planHash: plan.planHash, expiresAt: now() + ttlMs, operation: plan.operation })
      return { id, operation: plan.operation, expiresAt: now() + ttlMs }
    },
    consume(id, plan) {
      const record = pending.get(id)
      pending.delete(id)
      if (!record || record.expiresAt < now() || record.planHash !== plan.planHash || record.operation !== plan.operation) {
        throw new Error('write confirmation is missing, expired, used, or for another plan')
      }
      return true
    },
  }
}

export function createWriteExecutor({
  run,
  confirmations,
  audit,
  revalidate,
  guardedRun = (_,write) => write(),
  command = plan => plan.category === 'git-write' ? 'git' : 'gh',
} = {}) {
  if (typeof run !== 'function') throw new Error('run is required')
  if (!confirmations?.consume) throw new Error('confirmations is required')
  if (typeof audit !== 'function') throw new Error('audit is required')

  return async function execute(plan, { confirmationId, signal } = {}) {
    if (!plan?.planHash) throw new Error('sealed plan is required')
    plan = structuredClone(plan)
    verifyPlanHash(plan)
    confirmations.consume(confirmationId, plan)
    let result
    let failure
    try {
      await revalidate?.(plan)
      result = await guardedRun(plan, () => run(command(plan), plan.argv, {
        cwd: plan.projectRoot,
        signal,
        shell: false,
      }))
      if (result?.exitCode !== undefined && result.exitCode !== 0) throw new Error(`write command exited ${result.exitCode}`)
    } catch (error) {
      failure = error
    }
    let auditFailure
    try {
      await audit({
        operation: plan.operation,
        category: plan.category,
        projectRoot: plan.projectRoot,
        planHash: plan.planHash,
        confirmation: 'confirmed-once',
        ok: !failure,
        errorKind: failure?.code || (failure ? 'command-failed' : ''),
      })
    } catch (auditError) {
      auditFailure = auditError
    }
    if (auditFailure) {
      const outcome = failure ? 'failed' : 'completed'
      throw new Error(`write command ${outcome}, but its audit record could not be persisted; inspect the target before retrying`, {
        cause: auditFailure,
      })
    }
    if (failure) throw failure
    return result
  }
}
