import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFile, cp, copyFile, lstat, mkdir, open, readFile, realpath, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)
const tokenPattern = /^[a-f0-9]{64}$/
const labelPattern = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,63}$/
const refPattern = /^(?!-)(?!.*\.\.)(?!.*@\{)[A-Za-z0-9._/-]{1,200}$/
const number = value => {
  const result = Number(value)
  if (!Number.isSafeInteger(result) || result < 1) throw new Error('Invalid issue number')
  return String(result)
}
const text = (value, limit = 65_000) => {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0')) throw new Error('Invalid text')
  return value
}
const token = () => randomBytes(32).toString('hex')
const digest = value => createHash('sha256').update(value).digest('hex')
const identity = view => `${view.conversationId}\0${view.projectId}\0${view.workspace}`

function names(values, pattern = labelPattern) {
  if (!Array.isArray(values) || !values.length || values.length > 20 || values.some(value => typeof value !== 'string' || !pattern.test(value))) throw new Error('Invalid names')
  return values
}

async function gitPaths(workspace, values) {
  if (!Array.isArray(values) || !values.length || values.length > 50) throw new Error('Invalid paths')
  const result = []
  for (const value of values) {
    if (typeof value !== 'string' || !value || path.isAbsolute(value) || value.includes('\0')) throw new Error('Invalid path')
    const candidate = path.resolve(workspace, value)
    const relative = path.relative(workspace, candidate)
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Path leaves project')
    const parent = await realpath(path.dirname(candidate))
    const parentRelative = path.relative(workspace, parent)
    if (parentRelative === '..' || parentRelative.startsWith(`..${path.sep}`) || path.isAbsolute(parentRelative)) throw new Error('Path resolves outside project')
    result.push(relative)
  }
  return result
}

export async function defaultRun(command, argv, cwd) {
  try {
    const { stdout } = await executeFile(command, argv, {
      cwd, shell: false, windowsHide: true, timeout: 15_000, maxBuffer: 2_000_000,
    })
    return stdout
  } catch (error) {
    throw new Error(`${command} failed (${typeof error.code === 'number' ? error.code : 'unavailable'})`)
  }
}

async function repository(view, run) {
  const remote = (await run('git', ['-C', view.workspace, 'remote', 'get-url', 'origin'], view.workspace)).trim()
  const match = remote.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?$/)
  if (!match) throw new Error('Verified GitHub origin required')
  return `${match[1]}/${match[2]}`
}

function gitArgs(...argv) {
  return ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'push.followTags=false', '-c', 'push.default=nothing', ...argv]
}

async function ensureOwnedPath(owner, target) {
  let directory = path.dirname(target)
  while (true) {
    try {
      const resolved = await realpath(directory)
      const relative = path.relative(owner, resolved)
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Local path leaves its allowed root')
      try {
        if ((await lstat(target)).isSymbolicLink()) throw new Error('Local target is a symbolic link')
      } catch (error) { if (error.code !== 'ENOENT') throw error }
      return
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const parent = path.dirname(directory)
      if (parent === directory) throw error
      directory = parent
    }
  }
}

async function localContent(file) {
  try { return await readFile(file, 'utf8') } catch (error) { if (error.code === 'ENOENT') return ''; throw error }
}

async function directoryContent(directory, skills = false) {
  let entries
  try { entries = await readdir(directory, { withFileTypes: true }) } catch (error) { if (error.code === 'ENOENT') return ''; throw error }
  if (entries.length > 100 || entries.some(entry => skills ? !entry.isDirectory() && !entry.isFile() : !entry.isFile())) throw new Error('Unexpected managed directory contents')
  const files = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(directory, entry.name, ...(skills && entry.isDirectory() ? ['SKILL.md'] : []))
    files.push([entry.name, digest(await readFile(file))])
  }
  return JSON.stringify(files)
}

async function currentContent(plan, run, workspace) {
  if (plan.command === 'local') return localContent(plan.target)
  if (plan.command === 'local-clear' || plan.command === 'local-skills' || plan.command === 'local-skills-restore') return directoryContent(plan.target, plan.command !== 'local-clear')
  if (plan.operation === 'issue.create') {
    const object = JSON.parse(await run('gh', plan.inspect, workspace))
    return JSON.stringify({ full_name: object.full_name })
  }
  if (plan.command === 'gh' && (plan.operation?.startsWith('issue.parent.') || plan.operation?.startsWith('issue.dependency.'))) {
    const issue = JSON.parse(await run('gh', plan.inspect, workspace))
    const [repo, issueNumber] = plan.target.split('#')
    issue._relations = JSON.parse(await run('gh', ['issue', 'view', issueNumber, '-R', repo, '--json', 'parent,blockedBy'], workspace))
    return JSON.stringify(issue)
  }
  return run(plan.command, plan.inspect, workspace)
}

export async function writePlan(view, request, run = defaultRun, root = null) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid write request')
  if (await realpath(view.workspace) !== view.workspace) throw new Error('Project changed')
  const operation = text(request.operation, 80)
  const input = request.input ?? {}
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid input')
  let command
  let argv
  let inspect
  let target
  if (operation.startsWith('issue.') || operation === 'label.color') {
    const repo = await repository(view, run)
    command = 'gh'
    target = repo
    if (operation === 'issue.create') {
      argv = ['issue', 'create', '-R', repo, '--title', text(input.title, 512), '--body', text(input.body)]
      inspect = ['api', `repos/${repo}`]
    } else if (operation === 'label.color') {
      const label = text(input.label, 64)
      if (!labelPattern.test(label) || !/^[a-fA-F0-9]{6}$/.test(input.color ?? '')) throw new Error('Invalid label color')
      argv = ['label', 'edit', label, '-R', repo, '--color', input.color.toUpperCase()]
      inspect = ['api', `repos/${repo}/labels/${encodeURIComponent(label)}`]
      target += `:label:${label}`
    } else {
      const issue = number(input.issue)
      inspect = ['api', `repos/${repo}/issues/${issue}`]
      target += `#${issue}`
      const current = JSON.parse(await run('gh', inspect, view.workspace))
      if (current.pull_request) throw new Error('PR writes are unsupported')
      if (operation === 'issue.comment') argv = ['issue', 'comment', issue, '-R', repo, '--body', text(input.body)]
      if (operation === 'issue.labels.add' || operation === 'issue.labels.remove') {
        const flag = operation.endsWith('add') ? '--add-label' : '--remove-label'
        argv = ['issue', 'edit', issue, '-R', repo, ...names(input.labels).flatMap(label => [flag, label])]
      }
      if (operation === 'issue.assignees.add' || operation === 'issue.assignees.remove') {
        const flag = operation.endsWith('add') ? '--add-assignee' : '--remove-assignee'
        argv = ['issue', 'edit', issue, '-R', repo, ...names(input.assignees, /^[A-Za-z0-9-]{1,39}$/).flatMap(login => [flag, login])]
      }
      if (operation === 'issue.edit') {
        argv = ['issue', 'edit', issue, '-R', repo]
        if (input.title !== undefined) argv.push('--title', text(input.title, 512))
        if (input.body !== undefined) argv.push('--body', text(input.body))
        if (argv.length === 5) throw new Error('Issue edit requires a change')
      }
      if (operation === 'issue.close' || operation === 'issue.reopen') argv = ['issue', operation.endsWith('close') ? 'close' : 'reopen', issue, '-R', repo]
      if (operation === 'issue.parent.set') argv = ['issue', 'edit', issue, '-R', repo, '--parent', number(input.parent)]
      if (operation === 'issue.parent.remove') argv = ['issue', 'edit', issue, '-R', repo, '--remove-parent']
      if (operation === 'issue.dependency.add' || operation === 'issue.dependency.remove') {
        const flag = operation.endsWith('add') ? '--add-blocked-by' : '--remove-blocked-by'
        argv = ['issue', 'edit', issue, '-R', repo, flag, number(input.blocker)]
      }
    }
  } else if (operation === 'local.logClear' || operation === 'skill.maintain' || operation === 'skill.rollback') {
    if (!root) throw new Error('Plugin data root required')
    const base = path.dirname(root)
    target = path.join(base, operation === 'local.logClear' ? 'logs' : 'skill-library')
    command = operation === 'local.logClear' ? 'local-clear' : operation === 'skill.rollback' ? 'local-skills-restore' : 'local-skills'
    argv = []
    inspect = [target]
    if (command === 'local-skills') {
      const sourceSkills = fileURLToPath(new URL('../skills/', import.meta.url))
      if ((await readdir(sourceSkills, { withFileTypes: true })).filter(entry => entry.isDirectory()).length !== 31) throw new Error('Packaged skill catalog incomplete')
      argv = [sourceSkills]
    }
    if (command === 'local-skills-restore') {
      if (!tokenPattern.test(input.backupKey ?? '')) throw new Error('Invalid backup key')
      const backup = `${target}.bak-${input.backupKey}`
      await ensureOwnedPath(base, backup)
      if (!(await lstat(backup)).isDirectory()) throw new Error('Skill backup missing')
      argv = [backup]
    }
    await ensureOwnedPath(base, target)
  } else if (operation.startsWith('local.')) {
    if (!root) throw new Error('Plugin data root required')
    const base = path.dirname(root)
    const files = {
      'local.settings': path.join(base, 'settings.json'),
      'local.logSwitch': path.join(base, 'log-switch.json'),
      'local.handoff': path.join(base, 'handoff.json'),
      'local.workspaceBinding': path.join(view.workspace, 'docs/agents/workspace.json'),
      'local.labelColors': path.join(view.workspace, 'docs/agents/label-colors.json'),
    }
    target = operation === 'local.restore' ? files[`local.${input.kind}`] : files[operation]
    if (!target) throw new Error('Unsupported local write')
    if (operation !== 'local.restore' && (!input.value || typeof input.value !== 'object' || Array.isArray(input.value))) throw new Error('Local value must be an object')
    await ensureOwnedPath(target.startsWith(view.workspace + path.sep) ? view.workspace : base, target)
    command = 'local'
    if (operation === 'local.restore') {
      if (!tokenPattern.test(input.backupKey ?? '')) throw new Error('Invalid backup key')
      const backup = `${target}.bak-${input.backupKey}`
      await ensureOwnedPath(target.startsWith(view.workspace + path.sep) ? view.workspace : base, backup)
      if (!(await lstat(backup)).isFile()) throw new Error('Local backup missing')
      argv = [target, await readFile(backup, 'utf8')]
    } else argv = [target, JSON.stringify(input.value, null, 2) + '\n']
    inspect = [target]
  } else if (operation.startsWith('git.')) {
    command = 'git'
    target = view.workspace
    inspect = gitArgs('status', '--porcelain=v1', '--branch')
    if (operation === 'git.stage' || operation === 'git.unstage') {
      const files = await gitPaths(view.workspace, input.paths)
      argv = gitArgs(...(operation.endsWith('stage') && !operation.endsWith('unstage') ? ['add'] : ['reset', 'HEAD']), '--', ...files)
    }
    if (operation === 'git.commit') argv = gitArgs('-c', 'core.hooksPath=NUL', 'commit', '-m', text(input.message, 10_000))
    if (operation === 'git.fetch' || operation === 'git.pull' || operation === 'git.push' || operation === 'git.retryPush') {
      const remote = input.remote ?? 'origin'
      if (!/^[A-Za-z0-9._-]+$/.test(remote)) throw new Error('Invalid remote')
      const remoteUrl = (await run('git', gitArgs('remote', 'get-url', remote), view.workspace)).trim()
      if (!/^(?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\.git)?|git@github\.com:[\w.-]+\/[\w.-]+(?:\.git)?|[A-Za-z]:[\\/].+|\/[^\s]+)$/.test(remoteUrl)) throw new Error('Unsupported remote URL')
      if (operation === 'git.fetch') argv = gitArgs('fetch', remote)
      if (operation === 'git.pull') argv = gitArgs('pull', '--ff-only', remote)
      if (operation === 'git.push' || operation === 'git.retryPush') {
        const local = text(input.localBranch, 200)
        const branch = input.remoteBranch ?? local
        if (!refPattern.test(local) || !refPattern.test(branch)) throw new Error('Invalid ref')
        argv = gitArgs('push', '--no-follow-tags', remote, `refs/heads/${local}:refs/heads/${branch}`)
      }
    }
  }
  if (!argv) throw new Error('Unsupported write operation')
  const before = await currentContent({ command, target, inspect, operation }, run, view.workspace)
  const current = command === 'gh' ? JSON.parse(before) : null
  if (operation === 'issue.create' && current.full_name !== target) throw new Error('Repository identity changed')
  const changes = command === 'local' ? { before, after: argv[1] } :
    operation === 'issue.edit' ? { title: input.title === undefined ? undefined : { before: current.title, after: input.title },
      body: input.body === undefined ? undefined : { before: current.body, after: input.body } } :
    operation === 'label.color' ? { color: { before: current.color, after: input.color.toUpperCase() } } :
    operation === 'issue.comment' ? { comment: input.body } :
    operation === 'issue.create' ? { title: input.title, body: input.body } :
      operation.startsWith('git.') ? { command: argv, status: before } :
    operation === 'local.logClear' || operation === 'skill.maintain' || operation === 'skill.rollback' ? { existing: before, restoreFrom: argv[0] } :
    { action: operation, input }
  return { operation, target, workspace: view.workspace, projectId: view.projectId,
    conversationId: view.conversationId, command, argv, inspect, beforeHash: digest(before),
    expected: operation === 'issue.edit' ? { title: input.title, body: input.body } :
      operation === 'issue.comment' ? { body: input.body } :
      operation === 'issue.create' ? { title: input.title, body: input.body } :
      operation === 'label.color' ? { color: input.color.toUpperCase() } :
      operation === 'issue.labels.add' || operation === 'issue.labels.remove' ? { labels: input.labels } :
      operation === 'issue.assignees.add' || operation === 'issue.assignees.remove' ? { assignees: input.assignees } :
      operation.startsWith('issue.parent.') ? { parent: operation.endsWith('set') ? number(input.parent) : null } :
      operation.startsWith('issue.dependency.') ? { blocker: number(input.blocker) } : {},
    remote: operation.startsWith('git.') ? input.remote ?? 'origin' : undefined,
    localBranch: operation === 'git.push' || operation === 'git.retryPush' ? input.localBranch : undefined,
    remoteBranch: operation === 'git.push' || operation === 'git.retryPush' ? input.remoteBranch ?? input.localBranch : undefined,
    summary: { operation, target, changes, destructive: ['issue.close', 'git.push', 'git.retryPush', 'local.logClear'].includes(operation) } }
}

async function verifyOutcome(plan, output, after, run, beforeHead) {
  const operation = plan.operation
  if (operation.startsWith('git.')) {
    if (operation === 'git.commit') {
      const head = (await run('git', gitArgs('rev-parse', 'HEAD'), plan.workspace)).trim()
      if (!head || head === beforeHead) throw new Error('Git commit HEAD readback mismatch')
    }
    if (operation === 'git.fetch') await run('git', gitArgs('rev-parse', '--verify', 'FETCH_HEAD'), plan.workspace)
    if (operation === 'git.pull') {
      const head = (await run('git', gitArgs('rev-parse', 'HEAD'), plan.workspace)).trim()
      if (!head || (beforeHead && !(await run('git', gitArgs('merge-base', '--is-ancestor', beforeHead, head), plan.workspace) === ''))) throw new Error('Git pull readback mismatch')
    }
    if (operation === 'git.push' || operation === 'git.retryPush') {
      const local = (await run('git', gitArgs('rev-parse', `refs/heads/${plan.localBranch}`), plan.workspace)).trim()
      const remote = (await run('git', gitArgs('ls-remote', plan.remote, `refs/heads/${plan.remoteBranch}`), plan.workspace)).trim().split(/\s+/)[0]
      if (!local || local !== remote) throw new Error('Git push remote readback mismatch')
    }
    return { readbackHash: digest(after) }
  }
  if (operation === 'issue.create' || operation === 'issue.comment') {
    const url = output.trim()
    const match = operation === 'issue.create'
      ? url.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/)
      : url.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)#issuecomment-(\d+)$/)
    if (!match || (operation === 'issue.create' ? match[1] !== plan.target : `${match[1]}#${match[2]}` !== plan.target)) throw new Error('Created object could not be identified')
    const endpoint = operation === 'issue.create' ? `issues/${match[2]}` : `issues/comments/${match[3]}`
    const object = JSON.parse(await run('gh', ['api', `repos/${match[1]}/${endpoint}`], plan.workspace))
    if (operation === 'issue.create' && (object.title !== plan.expected.title || object.body !== plan.expected.body)) throw new Error('Created issue differs from plan')
    if (operation === 'issue.comment' && object.body !== plan.expected.body) throw new Error('Created comment differs from plan')
    return { url }
  }
  if (operation.startsWith('issue.')) {
    const issue = JSON.parse(after)
    if (operation === 'issue.edit' && Object.entries(plan.expected).some(([key, value]) => value !== undefined && issue[key] !== value)) throw new Error('Issue edit readback mismatch')
    if (operation === 'issue.close' && issue.state !== 'closed') throw new Error('Issue remains open')
    if (operation === 'issue.reopen' && issue.state !== 'open') throw new Error('Issue remains closed')
    if (operation.startsWith('issue.labels.')) {
      const labels = new Set(issue.labels?.map(item => item.name))
      const expected = operation.endsWith('add')
      if (plan.expected.labels.some(label => labels.has(label) !== expected)) throw new Error('Issue labels readback mismatch')
    }
    if (operation.startsWith('issue.assignees.')) {
      const assignees = new Set(issue.assignees?.map(item => item.login))
      const expected = operation.endsWith('add')
      if (plan.expected.assignees.some(login => assignees.has(login) !== expected)) throw new Error('Issue assignees readback mismatch')
    }
    if (operation.startsWith('issue.parent.') || operation.startsWith('issue.dependency.')) {
      const issueNumber = Number(plan.target.split('#').at(-1))
      const repo = plan.target.split('#')[0]
      const relation = JSON.parse(await run('gh', ['issue', 'view', String(issueNumber), '-R', repo, '--json', 'parent,blockedBy'], plan.workspace))
      if (operation.startsWith('issue.parent.') && String(relation.parent?.number ?? '') !== String(plan.expected.parent ?? '')) throw new Error('Issue parent readback mismatch')
      if (operation.startsWith('issue.dependency.')) {
        const present = relation.blockedBy?.some(item => String(item.number) === plan.expected.blocker)
        if (present !== operation.endsWith('add')) throw new Error('Issue dependency readback mismatch')
      }
    }
  }
  if (operation === 'label.color' && JSON.parse(after).color?.toUpperCase() !== plan.expected.color) throw new Error('Label color readback mismatch')
  return { readbackHash: digest(after) }
}

async function createExclusive(file, content) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const handle = await open(file, 'wx', 0o600)
  try { await handle.writeFile(content) } finally { await handle.close() }
}

async function writeAudit(root, record, now) {
  const directory = path.join(root, 'audit')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const active = path.join(directory, 'write-audit.jsonl')
  const existing = await stat(active).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (existing && existing.size >= 1_000_000) await rename(active, path.join(directory, `write-audit-${now}.jsonl`))
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!/^write-audit-\d+\.jsonl$/.test(entry.name) || !entry.isFile()) continue
    const file = path.join(directory, entry.name)
    if (now - (await stat(file)).mtimeMs > 30 * 24 * 60 * 60 * 1000) await rm(file)
  }
  await appendFile(active, JSON.stringify(record) + '\n', { mode: 0o600 })
}

async function prunePlans(root, now) {
  for (const [folder, age] of [['write-plans', 120_000], ['write-claimed', 30 * 24 * 60 * 60 * 1000]]) {
    const directory = path.join(root, folder)
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const entry of entries) {
      if (!/^[a-f0-9]{64}\.json$/.test(entry.name) || !entry.isFile()) continue
      const file = path.join(directory, entry.name)
      if (now - (await stat(file)).mtimeMs > age) await rm(file)
    }
  }
}

export async function previewWrite({ root, view, request, run = defaultRun, now = Date.now() }) {
  await prunePlans(root, now)
  const plan = await writePlan(view, request, run, root)
  const confirmationToken = token()
  const planHash = digest(JSON.stringify(plan))
  const expiresAt = now + 120_000
  await createExclusive(path.join(root, 'write-plans', `${digest(confirmationToken)}.json`), JSON.stringify({ plan, planHash, expiresAt, view: digest(identity(view)) }))
  return { confirmationToken, planHash, expiresAt, ...plan.summary }
}

export async function confirmWrite({ root, view, confirmationToken, planHash, run = defaultRun, now = Date.now() }) {
  if (!tokenPattern.test(confirmationToken ?? '')) throw new Error('Invalid confirmation')
  const key = digest(confirmationToken)
  await createExclusive(path.join(root, 'write-claimed', `${key}.json`), JSON.stringify({ at: now }))
  const planFile = path.join(root, 'write-plans', `${key}.json`)
  const saved = JSON.parse(await readFile(planFile, 'utf8'))
  if (saved.expiresAt <= now || saved.view !== digest(identity(view)) || saved.planHash !== planHash ||
      digest(JSON.stringify(saved.plan)) !== planHash || saved.plan.workspace !== await realpath(view.workspace)) throw new Error('Confirmation expired or scope changed')
  const plan = saved.plan
  let status = 'rejected'
  let detail = ''
  let readbackHash = ''
  let backupPath = ''
  let evidence = null
  let attempted = false
  try {
    const before = await currentContent(plan, run, view.workspace)
    if (digest(before) !== plan.beforeHash) throw new Error('Target changed; preview again')
    if (plan.command.startsWith('local')) {
      attempted = true
      await ensureOwnedPath(plan.target.startsWith(view.workspace + path.sep) ? view.workspace : path.dirname(root), plan.target)
      await mkdir(path.dirname(plan.target), { recursive: true })
      if (plan.command === 'local') {
        if (before) {
          backupPath = `${plan.target}.bak-${key}`
          await copyFile(plan.target, backupPath)
        }
        const temporary = `${plan.target}.tmp-${key}`
        await writeFile(temporary, plan.argv[1], { flag: 'wx', mode: 0o600 })
        await rename(temporary, plan.target)
        if (await localContent(plan.target) !== plan.argv[1]) throw new Error('Local write readback mismatch')
        readbackHash = digest(await localContent(plan.target))
      } else {
        if (before) {
          backupPath = `${plan.target}.bak-${key}`
          await rename(plan.target, backupPath)
        }
        if (plan.command === 'local-skills' || plan.command === 'local-skills-restore') await cp(plan.argv[0], plan.target, { recursive: true, errorOnExist: true, force: false })
        else await mkdir(plan.target, { recursive: true })
        if (plan.command !== 'local-clear' && (await readdir(plan.target, { withFileTypes: true })).filter(entry => entry.isDirectory()).length !== 31) throw new Error('Skill readback mismatch')
        readbackHash = digest(await currentContent(plan, run, view.workspace))
      }
    } else {
      const beforeHead = plan.operation === 'git.commit' || plan.operation === 'git.pull'
        ? (await run('git', gitArgs('rev-parse', 'HEAD'), view.workspace).catch(() => '')).trim() : ''
      attempted = true
      const output = await run(plan.command, plan.argv, view.workspace)
      const after = await currentContent(plan, run, view.workspace)
      readbackHash = digest(after)
      evidence = await verifyOutcome(plan, output, after, run, beforeHead)
    }
    status = 'verified'
  } catch (error) {
    if (attempted) status = 'unknown'
    detail = error.message
  }
  const audit = { operationId: key, at: new Date(now).toISOString(), operation: plan.operation, target: plan.target,
    projectId: plan.projectId, conversationId: plan.conversationId, planHash, confirmed: true, status, readbackHash }
  await writeAudit(root, audit, now)
  await rm(planFile)
  return { status, operation: plan.operation, target: plan.target, backupPath, evidence,
    detail: status === 'verified' ? '' : detail }
}
