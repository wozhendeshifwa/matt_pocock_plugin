import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { appendFile, cp, copyFile, link, lstat, mkdir, open, opendir, readFile, realpath, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { TASK_SKILLS } from './orchestration.mjs'
import { replaceProgressSection } from '../../../shared/mattskillsdeck/tracker.mjs'

const executeFile = promisify(execFile)
const tokenPattern = /^[a-f0-9]{64}$/
const absentSkillBackup = 'managed-skill-library:absent\n'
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
const scopeKey = (view, plan) => {
  if (plan.operation.startsWith('local.')) {
    const target = path.resolve(plan.target)
    return digest(`local.target\0${process.platform === 'win32' ? target.toLowerCase() : target}`)
  }
  return digest(`${view.projectId}\0${view.workspace}\0${plan.operation}\0${plan.target}`)
}
const blockedByNodes = relation => Array.isArray(relation.blockedBy?.nodes) ? relation.blockedBy.nodes :
  Array.isArray(relation.blockedBy) ? relation.blockedBy : []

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
    const env = { ...process.env }
    for (const name of Object.keys(env)) if (/^GIT_/i.test(name) || /^(GH_HOST|GH_REPO)$/i.test(name)) delete env[name]
    env.GIT_TERMINAL_PROMPT = '0'
    env.GH_PROMPT_DISABLED = '1'
    const { stdout } = await executeFile(command, argv, {
      cwd, env, shell: false, windowsHide: true, timeout: 15_000, maxBuffer: 2_000_000,
    })
    return stdout
  } catch (error) {
    const missing = command === 'gh' && /HTTP 404/.test(error.stderr ?? '') ? 'HTTP 404' : null
    throw new Error(`${command} failed (${missing ?? (typeof error.code === 'number' ? error.code : 'unavailable')})`)
  }
}

async function repository(view, run) {
  await assertGitRoot(view, run)
  const remote = (await run('git', ['-C', view.workspace, 'remote', 'get-url', 'origin'], view.workspace)).trim()
  const match = remote.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?$/)
  if (!match) throw new Error('Verified GitHub origin required')
  return `${match[1]}/${match[2]}`
}

async function assertGitRoot(view, run) {
  const top = (await run('git', ['rev-parse', '--show-toplevel'], view.workspace)).trim()
  if (await realpath(top) !== view.workspace) throw new Error('Verified workspace is not the Git root')
}

function gitArgs(...argv) {
  return ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=NUL',
    '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', '-c', 'push.followTags=false', '-c', 'push.default=nothing', ...argv]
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

async function localFileExists(file) {
  const info = await lstat(file).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (info && !info.isFile()) throw new Error('Local target is not a file')
  return Boolean(info)
}

function reversibleText(bytes) {
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return Buffer.from(decoded, 'utf8').equals(bytes) ? decoded : null
  } catch (error) {
    if (error instanceof TypeError) return null
    throw error
  }
}

function binaryPreview(bytes) {
  return { type: 'binary', byteLength: bytes.length, sha256: digest(bytes) }
}

async function localSnapshot(file) {
  const exists = await localFileExists(file)
  const bytes = exists ? await readFile(file) : Buffer.alloc(0)
  const decoded = reversibleText(bytes)
  return { exists, bytes, text: decoded ?? bytes.toString('utf8'), preview: decoded ?? binaryPreview(bytes) }
}

function matchesBeforeBytes(plan, bytes) {
  return plan.beforeByteHash === undefined ? digest(bytes.toString('utf8')) === plan.beforeHash :
    bytes.length === plan.beforeByteLength && digest(bytes) === plan.beforeByteHash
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

async function skillTreeHash(directory) {
  if (!(await lstat(directory)).isDirectory()) throw new Error('Skill library is not a directory')
  const files = []
  let totalBytes = 0
  async function visit(current, relative, depth) {
    if (depth > 16) throw new Error('Skill library is too deep')
    const entries = []
    for await (const entry of await opendir(current)) {
      if (files.length + entries.length >= 2_000) throw new Error('Skill library has too many entries')
      entries.push(entry)
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (files.length >= 2_000) throw new Error('Skill library has too many entries')
      const name = relative ? `${relative}/${entry.name}` : entry.name
      const file = path.join(current, entry.name)
      if (entry.isDirectory()) {
        files.push(['directory', name])
        await visit(file, name, depth + 1)
      } else if (entry.isFile()) {
        const info = await lstat(file)
        if (!info.isFile()) throw new Error('Unexpected skill library entry')
        if (totalBytes + info.size > 100_000_000) throw new Error('Skill library is too large')
        const content = await readFile(file)
        totalBytes += content.length
        if (totalBytes > 100_000_000) throw new Error('Skill library is too large')
        files.push(['file', name, digest(content)])
      } else throw new Error('Unexpected skill library entry')
    }
  }
  await visit(directory, '', 0)
  return digest(JSON.stringify(files))
}

async function verifyAbsentSkillRollback(plan, operationId) {
  if (!tokenPattern.test(plan.beforeFullHash ?? '')) throw new Error('Skill rollback preview must be renewed')
  if (await lstat(plan.target).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error })) throw new Error('Skill absence readback mismatch')
  const backup = `${plan.target}.bak-${operationId}`
  if (await skillTreeHash(backup) !== plan.beforeFullHash) throw new Error('Skill removal backup readback mismatch')
  return digest('')
}

async function currentContent(plan, run, workspace) {
  if (plan.command === 'local' || plan.command === 'local-restore-absent') return localContent(plan.target)
  if (plan.command === 'local-clear' || plan.command === 'local-skills' || plan.command === 'local-skills-restore' || plan.command === 'local-skills-restore-absent') return directoryContent(plan.target, plan.command !== 'local-clear')
  if (plan.command === 'gh-publish' || plan.command === 'git-origin') return run('git', ['remote'], workspace)
  if (plan.command === 'git-init') {
    const dotGit = await lstat(path.join(workspace, '.git')).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    const parent = (await run('git', ['rev-parse', '--show-toplevel'], workspace).catch(() => '')).trim()
    return JSON.stringify({ dotGit: Boolean(dotGit), parent })
  }
  if (plan.command === 'git' && plan.remoteUrl) {
    const status = await run('git', plan.inspect, workspace)
    const url = (await run('git', gitArgs('remote', 'get-url', plan.remote), workspace)).trim()
    return JSON.stringify({ status, url })
  }
  if (plan.operation === 'issue.create' || plan.operation === 'map.create') {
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
  const input = { ...(request.input ?? {}) }
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid input')
  let command
  let argv
  let inspect
  let target
  let remoteUrl = null
  let restoreBackup
  if (operation.startsWith('issue.') || operation === 'label.color' || operation === 'map.create') {
    const repo = await repository(view, run)
    command = operation === 'map.create' ? 'gh-map' : 'gh'
    target = repo
    if (operation === 'map.create') {
      const parent = input.parent === undefined ? null : number(input.parent)
      const blockers = input.blockers?.length ? names(input.blockers.map(number), /^\d+$/) : []
      const labels = input.labels?.length ? names(input.labels) : []
      const role = parent ? /^(?:wayfinder:research|wayfinder:prototype|wayfinder:grilling|wayfinder:task)$/ : /^wayfinder:map$/
      const roles = labels.filter(label => label.startsWith('wayfinder:'))
      if (roles.length !== 1 || !role.test(roles[0])) throw new Error('Map role label required')
      argv = ['issue', 'create', '-R', repo, '--title', text(input.title, 512), '--body', text(input.body)]
      inspect = ['api', `repos/${repo}`]
      input.parent = parent
      input.blockers = blockers
      input.labels = labels
    } else if (operation === 'issue.create') {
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
      if (operation === 'issue.progress') {
        if (typeof input.progress !== 'string' || input.progress.length > 65_000 || input.progress.includes('\0')) throw new Error('Invalid progress')
        argv = ['issue', 'edit', issue, '-R', repo, '--body', replaceProgressSection(current.body, input.progress)]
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
      const available = new Set((await readdir(sourceSkills, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name))
      if (TASK_SKILLS.length !== 31 || TASK_SKILLS.some(name => !available.has(name))) throw new Error('Packaged skill catalog incomplete')
      argv = [sourceSkills]
    }
    if (command === 'local-skills-restore') {
      if (!tokenPattern.test(input.backupKey ?? '')) throw new Error('Invalid backup key')
      const backup = `${target}.bak-${input.backupKey}`
      await ensureOwnedPath(base, backup)
      const backupType = await lstat(backup)
      if (backupType.isFile() && await readFile(backup, 'utf8') === absentSkillBackup) command = 'local-skills-restore-absent'
      else if (!backupType.isDirectory()) throw new Error('Skill backup missing')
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
      const backupType = await lstat(backup)
      if (input.kind === 'settings' && backupType.isDirectory()) {
        if ((await readdir(backup)).length) throw new Error('Settings absence backup changed')
        command = 'local-restore-absent'
        argv = [target, backup]
      } else {
        if (!backupType.isFile()) throw new Error('Local backup missing')
        const backupBytes = await readFile(backup)
        const backupText = reversibleText(backupBytes)
        restoreBackup = { path: backup, hash: digest(backupBytes), bytes: backupBytes.toString('base64'), byteLength: backupBytes.length,
          binary: backupText === null }
        argv = [target, backupText]
      }
    } else argv = [target, JSON.stringify(input.value, null, 2) + '\n']
    inspect = [target]
  } else if (operation === 'git.init') {
    const existing = await lstat(path.join(view.workspace, '.git')).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (existing) throw new Error('Git repository already initialized')
    const parentRepository = await run('git', ['rev-parse', '--show-toplevel'], view.workspace).catch(() => '')
    if (parentRepository.trim()) throw new Error('Workspace is already inside a Git repository')
    const branch = input.branch ?? 'main'
    if (!refPattern.test(branch)) throw new Error('Invalid initial branch')
    await run('git', ['check-ref-format', '--branch', branch], view.workspace)
    command = 'git-init'
    target = view.workspace
    inspect = ['rev-parse', '--show-toplevel']
    argv = ['init', '-b', branch]
  } else if (operation === 'git.publishCreate') {
    await assertGitRoot(view, run)
    const repositoryName = text(input.repository, 200)
    if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repositoryName)) throw new Error('Invalid new repository')
    if (input.visibility !== 'private' && input.visibility !== 'public') throw new Error('Explicit visibility required')
    await run('git', gitArgs('rev-parse', '--verify', 'HEAD'), view.workspace)
    if ((await run('git', ['remote'], view.workspace)).split(/\r?\n/).includes('origin')) throw new Error('Origin already exists')
    try {
      await run('gh', ['api', `repos/${repositoryName}`], view.workspace)
      throw new Error('Repository already exists')
    } catch (error) { if (!/gh failed \(HTTP 404\)/.test(error.message)) throw error }
    command = 'gh-publish'
    target = repositoryName
    inspect = ['api', `repos/${repositoryName}`]
    argv = ['repo', 'create', repositoryName, input.visibility === 'private' ? '--private' : '--public']
  } else if (operation === 'git.publishOrigin') {
    await assertGitRoot(view, run)
    const repositoryName = text(input.repository, 200)
    if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repositoryName)) throw new Error('Invalid repository')
    const remoteNames = (await run('git', ['remote'], view.workspace)).split(/\r?\n/)
    if (remoteNames.includes('origin')) throw new Error('Origin already exists; inspect before retry')
    const remoteRepo = JSON.parse(await run('gh', ['api', `repos/${repositoryName}`], view.workspace))
    if (remoteRepo.full_name !== repositoryName) throw new Error('Repository identity changed')
    command = 'git-origin'
    target = `${view.workspace}:origin`
    argv = ['remote', 'add', 'origin', `https://github.com/${repositoryName}.git`]
    inspect = ['remote']
  } else if (operation.startsWith('git.')) {
    await assertGitRoot(view, run)
    command = 'git'
    target = view.workspace
    inspect = gitArgs('status', '--porcelain=v1', '--branch')
    if (operation === 'git.stage' || operation === 'git.unstage') {
      const files = await gitPaths(view.workspace, input.paths)
      argv = gitArgs(...(operation.endsWith('stage') && !operation.endsWith('unstage') ? ['add'] : ['reset', 'HEAD']), '--', ...files)
    }
    if (operation === 'git.commit') argv = gitArgs('commit', '-m', text(input.message, 10_000))
    if (operation === 'git.fetch' || operation === 'git.pull' || operation === 'git.push' || operation === 'git.retryPush' || operation === 'git.publishPush') {
      const remote = input.remote ?? 'origin'
      if (!/^[A-Za-z0-9._-]+$/.test(remote)) throw new Error('Invalid remote')
      if ((operation === 'git.retryPush' || operation === 'git.publishPush') && remote !== 'origin') throw new Error('Origin required for publication')
      remoteUrl = (await run('git', gitArgs('remote', 'get-url', remote), view.workspace)).trim()
      if (!/^(?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\.git)?|git@github\.com:[\w.-]+\/[\w.-]+(?:\.git)?|[A-Za-z]:[\\/].+|\/[^\s]+)$/.test(remoteUrl)) throw new Error('Unsupported remote URL')
      if (operation === 'git.fetch') argv = gitArgs('fetch', remote)
      if (operation === 'git.pull') {
        const branch = input.remoteBranch ?? (await run('git', gitArgs('symbolic-ref', '--short', 'HEAD'), view.workspace)).trim()
        if (!refPattern.test(branch)) throw new Error('Invalid pull branch')
        argv = gitArgs('pull', '--ff-only', remote, branch)
      }
      if (operation === 'git.push' || operation === 'git.retryPush' || operation === 'git.publishPush') {
        const local = text(input.localBranch, 200)
        const branch = input.remoteBranch ?? local
        if (!refPattern.test(local) || !refPattern.test(branch)) throw new Error('Invalid ref')
        argv = gitArgs('push', '--no-follow-tags', remote, `refs/heads/${local}:refs/heads/${branch}`)
        if (operation === 'git.retryPush') {
          if (!tokenPattern.test(input.priorOperationId ?? '')) throw new Error('Prior push operation required')
          const earlier = path.join(root, 'write-blocks', `${scopeKey(view, { operation: 'git.push', target: view.workspace })}.json`)
          const pending = JSON.parse(await readFile(earlier, 'utf8'))
          if (pending.operationId !== input.priorOperationId || pending.view !== digest(identity(view)) ||
              pending.plan.remoteUrl !== remoteUrl || pending.plan.argv.at(-1) !== argv.at(-1)) throw new Error('Prior push target changed')
          const localHead = (await run('git', gitArgs('rev-parse', `refs/heads/${local}`), view.workspace)).trim()
          const remoteHead = (await run('git', gitArgs('ls-remote', remote, `refs/heads/${branch}`), view.workspace)).trim().split(/\s+/)[0]
          if (localHead === remoteHead) throw new Error('Push already visible; reconcile prior operation')
        }
      }
    }
  }
  if (!argv) throw new Error('Unsupported write operation')
  const localBefore = command === 'local' || command === 'local-restore-absent' ? await localSnapshot(target) : null
  const before = localBefore?.text ?? await currentContent({ command, target, inspect, operation, remoteUrl, remote: input.remote ?? 'origin' }, run, view.workspace)
  const beforeExists = localBefore?.exists
  if (command === 'local-restore-absent' && !beforeExists) throw new Error('Settings already absent')
  if (command === 'local-skills-restore-absent' && !before) throw new Error('Skill library already absent')
  const beforeFullHash = command === 'local-skills-restore-absent' ? await skillTreeHash(target) : undefined
  const baselineHead = operation === 'git.commit' || operation === 'git.pull'
    ? (await run('git', gitArgs('rev-parse', 'HEAD'), view.workspace).catch(() => '')).trim() : ''
  const current = command === 'gh' || command === 'gh-map' ? JSON.parse(before) : null
  if ((operation === 'issue.create' || operation === 'map.create') && current.full_name !== target) throw new Error('Repository identity changed')
  const changes = command === 'local-restore-absent' ? {
    before: localBefore?.preview ?? before, after: null, restoreState: 'absent',
    impact: '设置文件将被移除，设置恢复默认值。',
    recovery: '当前设置将在移除前保存为新备份，可从设置页选择恢复。',
  } : command === 'local' ? { before: localBefore?.preview ?? before, after: restoreBackup?.binary ? {
    type: 'binary', byteLength: restoreBackup.byteLength, sha256: restoreBackup.hash,
  } : argv[1], ...(operation === 'local.settings' ? {
    impact: beforeExists ? '现有设置文件将被新设置覆盖。' : '将创建设置文件并启用这些设置。',
    recovery: beforeExists ? '覆盖前会保存现有文件的逐字节备份，可从设置页选择恢复。' :
      '首次创建前会记录原本无设置文件的状态，可从设置页恢复默认设置。',
  } : {}) } :
    operation === 'issue.progress' ? { body: { before: current.body, after: argv.at(-1) } } :
    operation === 'issue.edit' ? { title: input.title === undefined ? undefined : { before: current.title, after: input.title },
      body: input.body === undefined ? undefined : { before: current.body, after: input.body } } :
    operation === 'label.color' ? { color: { before: current.color, after: input.color.toUpperCase() } } :
    operation === 'issue.comment' ? { comment: input.body } :
    operation === 'issue.create' ? { title: input.title, body: input.body } :
    operation === 'map.create' ? { title: input.title, body: input.body, parent: input.parent, blockers: input.blockers, labels: input.labels } :
    operation === 'git.init' ? { workspace: target, branch: argv.at(-1), effect: 'Creates local .git directory' } :
    operation === 'git.publishCreate' ? { repository: target, visibility: input.visibility, effect: 'Creates a GitHub repository' } :
    operation === 'git.publishOrigin' ? { remote: 'origin', url: argv.at(-1) } :
    operation.startsWith('git.') ? { command: argv, status: before } :
    operation === 'local.logClear' || operation === 'skill.maintain' || operation === 'skill.rollback' ?
      { existing: before, restoreFrom: argv[0],
        ...(command === 'local-skills-restore-absent' ? {
          restoreState: 'absent',
          impact: '受管理技能库目录将被移除；其中已安装的任务技能将不可由该目录访问。',
          recovery: '当前技能库将在移除前保存为新备份，可从技能页选择该备份恢复。',
        } : {}) } :
    { action: operation, input }
  return { operation, target, workspace: view.workspace, projectId: view.projectId,
    conversationId: view.conversationId, command, argv, inspect, beforeHash: digest(before), beforeExists,
    beforeByteHash: localBefore ? digest(localBefore.bytes) : undefined, beforeByteLength: localBefore?.bytes.length,
    beforeFullHash, restoreBackup,
    baselineHead, remoteUrl, notBefore: operation === 'git.publishCreate' ? Date.now() : undefined,
    expected: operation === 'issue.progress' ? { body: argv.at(-1) } :
      operation === 'issue.edit' ? { title: input.title, body: input.body } :
      operation === 'issue.comment' ? { body: input.body } :
      operation === 'issue.create' ? { title: input.title, body: input.body } :
      operation === 'map.create' ? { title: input.title, body: input.body, parent: input.parent, blockers: input.blockers, labels: input.labels } :
      operation === 'git.init' ? { branch: argv.at(-1) } :
      operation === 'git.publishCreate' ? { visibility: input.visibility } :
      operation === 'git.publishOrigin' ? { url: argv.at(-1) } :
      operation === 'label.color' ? { color: input.color.toUpperCase() } :
      operation === 'issue.labels.add' || operation === 'issue.labels.remove' ? { labels: input.labels } :
      operation === 'issue.assignees.add' || operation === 'issue.assignees.remove' ? { assignees: input.assignees } :
      operation.startsWith('issue.parent.') ? { parent: operation.endsWith('set') ? number(input.parent) : null } :
      operation.startsWith('issue.dependency.') ? { blocker: number(input.blocker) } : {},
    remote: operation.startsWith('git.') ? input.remote ?? 'origin' : undefined,
    localBranch: ['git.push', 'git.retryPush', 'git.publishPush'].includes(operation) ? input.localBranch : undefined,
    remoteBranch: ['git.push', 'git.retryPush', 'git.publishPush'].includes(operation) ? input.remoteBranch ?? input.localBranch : undefined,
     summary: { operation, target, changes, destructive: command === 'local-restore-absent' || operation === 'local.settings' && beforeExists || ['issue.close', 'git.push', 'git.retryPush', 'git.publishCreate', 'git.publishPush', 'local.logClear', 'skill.rollback'].includes(operation) } }
}

async function verifyOutcome(plan, output, after, run, beforeHead) {
  const operation = plan.operation
  if (operation.startsWith('git.')) {
    if (operation === 'git.commit') {
      const head = (await run('git', gitArgs('rev-parse', 'HEAD'), plan.workspace)).trim()
      if (!head || head === beforeHead) throw new Error('Git commit HEAD readback mismatch')
      const message = (await run('git', gitArgs('log', '-1', '--format=%B'), plan.workspace)).trim()
      if (message !== plan.argv.at(-1).trim()) throw new Error('Git commit message readback mismatch')
    }
    if (operation === 'git.fetch') await run('git', gitArgs('rev-parse', '--verify', 'FETCH_HEAD'), plan.workspace)
    if (operation === 'git.pull') {
      const head = (await run('git', gitArgs('rev-parse', 'HEAD'), plan.workspace)).trim()
      if (!head || (beforeHead && !(await run('git', gitArgs('merge-base', '--is-ancestor', beforeHead, head), plan.workspace) === ''))) throw new Error('Git pull readback mismatch')
    }
    if (operation === 'git.push' || operation === 'git.retryPush' || operation === 'git.publishPush') {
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
    if ((operation === 'issue.edit' || operation === 'issue.progress') && Object.entries(plan.expected).some(([key, value]) => value !== undefined && issue[key] !== value)) throw new Error('Issue edit readback mismatch')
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
        const present = blockedByNodes(relation).some(item => String(item.number) === plan.expected.blocker)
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
  const scoped = scopeKey(view, plan)
  const blockFile = path.join(root, 'write-blocks', `${scoped}.json`)
  const activeFile = path.join(root, 'write-active', `${scoped}.json`)
  const blocked = await readFile(blockFile, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error }) ??
    await readFile(activeFile, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (blocked) {
    const prior = JSON.parse(blocked)
    const sameView = prior.view === digest(identity(view))
    return { status: 'blocked', operationId: sameView ? prior.operationId : null, operation: plan.operation,
      target: plan.target, evidence: sameView ? prior.evidence : null,
      detail: sameView ? 'Prior write requires readback reconciliation' : 'Another bound conversation has an unresolved write' }
  }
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
  const operationId = key
  const scoped = scopeKey(view, plan)
  const activeFile = path.join(root, 'write-active', `${scoped}.json`)
  const blockFile = path.join(root, 'write-blocks', `${scoped}.json`)
  if (await readFile(blockFile, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error })) throw new Error('Prior write requires reconciliation')
  await createExclusive(activeFile, JSON.stringify({ operationId, plan, view: digest(identity(view)), status: 'executing', evidence: null }))
  let status = 'rejected'
  let detail = ''
  let readbackHash = ''
  let backupPath = ''
  let evidence = null
  let attempted = false
  const completed = []
  try {
    const localBefore = plan.beforeByteHash !== undefined ? await localSnapshot(plan.target) : null
    const before = localBefore?.text ?? await currentContent(plan, run, view.workspace)
    if (digest(before) !== plan.beforeHash || localBefore &&
        (digest(localBefore.bytes) !== plan.beforeByteHash || localBefore.bytes.length !== plan.beforeByteLength)) throw new Error('Target changed; preview again')
    if (plan.beforeExists !== undefined && (localBefore?.exists ?? await localFileExists(plan.target)) !== plan.beforeExists) throw new Error('Target changed; preview again')
    if (plan.restoreBackup) {
      await ensureOwnedPath(plan.target.startsWith(view.workspace + path.sep) ? view.workspace : path.dirname(root), plan.restoreBackup.path)
      const backupType = await lstat(plan.restoreBackup.path).catch(error => { if (error.code === 'ENOENT') return null; throw error })
      if (!backupType?.isFile() || digest(await readFile(plan.restoreBackup.path)) !== plan.restoreBackup.hash) throw new Error('Local backup changed; preview again')
    }
    if (plan.command === 'local-restore-absent') {
      await ensureOwnedPath(path.dirname(root), plan.argv[1])
      const backupType = await lstat(plan.argv[1]).catch(error => { if (error.code === 'ENOENT') return null; throw error })
      if (!backupType?.isDirectory() || (await readdir(plan.argv[1])).length) throw new Error('Settings backup changed')
    }
    if (plan.command === 'local-skills-restore-absent' &&
        (!tokenPattern.test(plan.beforeFullHash ?? '') || await skillTreeHash(plan.target) !== plan.beforeFullHash)) throw new Error('Skill library changed; preview again')
    if (plan.command === 'local-skills-restore-absent' && await readFile(plan.argv[0], 'utf8') !== absentSkillBackup) throw new Error('Skill backup changed')
    if (plan.command === 'git-init') {
      attempted = true
      await run('git', plan.argv, view.workspace)
      const top = (await run('git', plan.inspect, view.workspace)).trim()
      const branch = (await run('git', ['symbolic-ref', '--short', 'HEAD'], view.workspace)).trim()
      if (path.resolve(top) !== view.workspace || branch !== plan.expected.branch) throw new Error('Git init readback mismatch')
      evidence = { branch, headExists: false }
      readbackHash = digest(`${top}\0${branch}`)
    } else if (plan.command === 'gh-publish') {
      attempted = true
      await run('gh', plan.argv, view.workspace)
      const repository = JSON.parse(await run('gh', plan.inspect, view.workspace))
      if (repository.full_name !== plan.target || repository.private !== (plan.expected.visibility === 'private') ||
          !Number.isFinite(Date.parse(repository.created_at)) || Date.parse(repository.created_at) < plan.notBefore - 5_000) throw new Error('New repository readback mismatch')
      evidence = { url: repository.html_url }
      readbackHash = digest(JSON.stringify({ name: repository.full_name, private: repository.private }))
    } else if (plan.command === 'git-origin') {
      attempted = true
      await run('git', plan.argv, view.workspace)
      const url = (await run('git', ['remote', 'get-url', 'origin'], view.workspace)).trim()
      if (url !== plan.expected.url) throw new Error('Origin readback mismatch')
      evidence = { url }
      readbackHash = digest(url)
    } else if (plan.command === 'gh-map') {
      attempted = true
      const output = await run('gh', plan.argv, view.workspace)
      const match = output.trim().match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/)
      if (!match || match[1] !== plan.target) throw new Error('Created map issue could not be identified')
      evidence = { url: output.trim(), completed }
      const issue = match[2]
      const endpoint = `repos/${plan.target}/issues/${issue}`
      const created = JSON.parse(await run('gh', ['api', endpoint], view.workspace))
      if (created.title !== plan.expected.title || created.body !== plan.expected.body) throw new Error('Map issue create readback mismatch')
      completed.push('create')
      if (plan.expected.parent) {
        await run('gh', ['issue', 'edit', issue, '-R', plan.target, '--parent', plan.expected.parent], view.workspace)
        const relation = JSON.parse(await run('gh', ['issue', 'view', issue, '-R', plan.target, '--json', 'parent'], view.workspace))
        if (String(relation.parent?.number) !== plan.expected.parent) throw new Error('Map parent readback mismatch')
        completed.push('parent')
      }
      for (const blocker of plan.expected.blockers) {
        await run('gh', ['issue', 'edit', issue, '-R', plan.target, '--add-blocked-by', blocker], view.workspace)
        const relation = JSON.parse(await run('gh', ['issue', 'view', issue, '-R', plan.target, '--json', 'blockedBy'], view.workspace))
        if (!blockedByNodes(relation).some(item => String(item.number) === blocker)) throw new Error('Map dependency readback mismatch')
        completed.push(`blocked-by:${blocker}`)
      }
      if (plan.expected.labels.length) {
        await run('gh', ['issue', 'edit', issue, '-R', plan.target, ...plan.expected.labels.flatMap(label => ['--add-label', label])], view.workspace)
        const updated = JSON.parse(await run('gh', ['api', endpoint], view.workspace))
        if (plan.expected.labels.some(label => !updated.labels?.some(item => item.name === label))) throw new Error('Map labels readback mismatch')
        completed.push('labels')
      }
      readbackHash = digest(await run('gh', ['api', endpoint], view.workspace))
    } else if (plan.command.startsWith('local')) {
      attempted = true
      await ensureOwnedPath(plan.target.startsWith(view.workspace + path.sep) ? view.workspace : path.dirname(root), plan.target)
      await mkdir(path.dirname(plan.target), { recursive: true })
      if (plan.command === 'local') {
        if (before || plan.beforeExists) {
          backupPath = `${plan.target}.bak-${key}`
          await copyFile(plan.target, backupPath, constants.COPYFILE_EXCL)
        } else if (plan.operation === 'local.settings') {
          backupPath = `${plan.target}.bak-${key}`
          await mkdir(backupPath, { mode: 0o700 })
        }
        const temporary = `${plan.target}.tmp-${key}`
        await writeFile(temporary, plan.restoreBackup ? Buffer.from(plan.restoreBackup.bytes, 'base64') : plan.argv[1], { flag: 'wx', mode: 0o600 })
        if (plan.operation === 'local.settings' && plan.beforeExists === false) {
          await link(temporary, plan.target)
          await rm(temporary)
        } else await rename(temporary, plan.target)
        if (plan.restoreBackup && digest(await readFile(plan.target)) !== plan.restoreBackup.hash ||
            !plan.restoreBackup && await localContent(plan.target) !== plan.argv[1]) throw new Error('Local write readback mismatch')
        readbackHash = digest(await readFile(plan.target))
      } else if (plan.command === 'local-restore-absent') {
        backupPath = `${plan.target}.bak-${key}`
        if (await lstat(backupPath).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error })) throw new Error('Settings backup target already exists')
        await rename(plan.target, backupPath)
        const moved = await readFile(backupPath)
        if (await localFileExists(plan.target) || !matchesBeforeBytes(plan, moved)) throw new Error('Settings absence readback mismatch')
        readbackHash = digest('')
      } else {
        if (before) {
          backupPath = `${plan.target}.bak-${key}`
          await rename(plan.target, backupPath)
        } else if (plan.command === 'local-skills') {
          backupPath = `${plan.target}.bak-${key}`
          await createExclusive(backupPath, absentSkillBackup)
        }
        if (plan.command === 'local-skills') {
          await mkdir(plan.target, { recursive: true })
          for (const name of TASK_SKILLS) await cp(path.join(plan.argv[0], name), path.join(plan.target, name), { recursive: true, errorOnExist: true, force: false })
        } else if (plan.command === 'local-skills-restore') await cp(plan.argv[0], plan.target, { recursive: true, errorOnExist: true, force: false })
        else if (plan.command === 'local-skills-restore-absent') {
          readbackHash = await verifyAbsentSkillRollback(plan, operationId)
        }
        else await mkdir(plan.target, { recursive: true })
        if (plan.command !== 'local-clear' && plan.command !== 'local-skills-restore-absent' && (await readdir(plan.target, { withFileTypes: true })).filter(entry => entry.isDirectory()).length !== 31) throw new Error('Skill readback mismatch')
        if (plan.command !== 'local-skills-restore-absent') readbackHash = digest(await currentContent(plan, run, view.workspace))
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
    if (attempted) status = completed.length ? 'partial' : 'unknown'
    detail = error.message
  }
  const audit = { operationId: key, at: new Date(now).toISOString(), operation: plan.operation, target: plan.target,
    projectId: plan.projectId, conversationId: plan.conversationId, planHash, confirmed: true, status, readbackHash }
  if (status === 'unknown' || status === 'partial') {
    await createExclusive(blockFile, JSON.stringify({ operationId, plan, view: digest(identity(view)), status, evidence }))
  }
  await writeAudit(root, audit, now)
  await rm(planFile)
  await rm(activeFile)
  return { status, operationId, operation: plan.operation, target: plan.target, backupPath, evidence,
    completed,
    detail: status === 'verified' ? '' : detail }
}

export async function reconcileWrite({ root, view, operationId, observedUrl, run = defaultRun, now = Date.now() }) {
  if (!tokenPattern.test(operationId ?? '')) throw new Error('Invalid operation ID')
  let pending = null
  let pendingFile = ''
  for (const folder of ['write-blocks', 'write-active']) {
    const directory = path.join(root, folder)
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error })
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/.test(entry.name)) continue
      const file = path.join(directory, entry.name)
      const saved = JSON.parse(await readFile(file, 'utf8'))
      if (saved.operationId === operationId) { pending = saved; pendingFile = file; break }
    }
    if (pending) break
  }
  if (!pending || pending.view !== digest(identity(view)) || pending.plan.workspace !== await realpath(view.workspace)) throw new Error('Operation scope unavailable')
  const plan = pending.plan
  if (pending.status === 'executing' && now - (await stat(pendingFile)).mtimeMs < 300_000) {
    return { status: 'unknown', operationId, operation: plan.operation, target: plan.target,
      evidence: pending.evidence, detail: 'Operation may still be executing; reconcile again later' }
  }
  let status = pending.status === 'partial' ? 'partial' : 'unknown'
  let detail = ''
  const evidence = pending.evidence ?? (observedUrl ? { url: observedUrl } : null)
  let readbackHash = ''
  try {
    if (plan.command === 'git-init') {
      const top = (await run('git', plan.inspect, view.workspace)).trim()
      const branch = (await run('git', ['symbolic-ref', '--short', 'HEAD'], view.workspace)).trim()
      if (path.resolve(top) !== view.workspace || branch !== plan.expected.branch) throw new Error('Git init readback mismatch')
    } else if (plan.operation === 'map.create') {
      const url = evidence?.url ?? ''
      const match = url.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/)
      if (!match || match[1] !== plan.target) throw new Error('Map issue URL required')
      const issue = JSON.parse(await run('gh', ['api', `repos/${plan.target}/issues/${match[2]}`], view.workspace))
      if (issue.title !== plan.expected.title || issue.body !== plan.expected.body ||
          plan.expected.labels.some(label => !issue.labels?.some(item => item.name === label))) throw new Error('Map issue readback mismatch')
      const relation = JSON.parse(await run('gh', ['issue', 'view', match[2], '-R', plan.target, '--json', 'parent,blockedBy'], view.workspace))
      if (String(relation.parent?.number ?? '') !== String(plan.expected.parent ?? '') ||
          plan.expected.blockers.some(blocker => !blockedByNodes(relation).some(item => String(item.number) === blocker))) throw new Error('Map relationship readback mismatch')
      readbackHash = digest(JSON.stringify({ issue, relation }))
      evidence.completed = ['create', ...(plan.expected.parent ? ['parent'] : []),
        ...plan.expected.blockers.map(blocker => `blocked-by:${blocker}`), ...(plan.expected.labels.length ? ['labels'] : [])]
    } else if (plan.command === 'gh-publish') {
      const repository = JSON.parse(await run('gh', plan.inspect, view.workspace))
      if (repository.full_name !== plan.target || repository.private !== (plan.expected.visibility === 'private') ||
          !Number.isFinite(Date.parse(repository.created_at)) || Date.parse(repository.created_at) < plan.notBefore - 5_000) throw new Error('New repository readback mismatch')
      readbackHash = digest(JSON.stringify({ name: repository.full_name, private: repository.private }))
    } else if (plan.command === 'git-origin') {
      const url = (await run('git', ['remote', 'get-url', 'origin'], view.workspace)).trim()
      if (url !== plan.expected.url) throw new Error('Origin readback mismatch')
      readbackHash = digest(url)
    } else if (plan.command === 'local-restore-absent') {
      if (await localFileExists(plan.target)) throw new Error('Settings absence readback mismatch')
      const backup = `${plan.target}.bak-${operationId}`
      await ensureOwnedPath(path.dirname(root), backup)
      const moved = await readFile(backup)
      if (!await localFileExists(backup) || !matchesBeforeBytes(plan, moved)) throw new Error('Settings backup readback mismatch')
      readbackHash = digest('')
    } else if (plan.command === 'local') {
      const content = await localContent(plan.target)
      if (plan.restoreBackup ? digest(await readFile(plan.target)) !== plan.restoreBackup.hash : content !== plan.argv[1]) throw new Error('Local write readback mismatch')
      readbackHash = digest(await readFile(plan.target))
    } else if (plan.command === 'local-clear') {
      if ((await readdir(plan.target)).length) throw new Error('Log clear readback mismatch')
    } else if (plan.command === 'local-skills-restore-absent') {
      readbackHash = await verifyAbsentSkillRollback(plan, operationId)
    } else if (plan.command === 'local-skills' || plan.command === 'local-skills-restore') {
      if ((await readdir(plan.target, { withFileTypes: true })).filter(entry => entry.isDirectory()).length !== 31) throw new Error('Skill readback mismatch')
    } else {
      const after = await currentContent(plan, run, view.workspace)
      await verifyOutcome(plan, evidence?.url ?? '', after, run, plan.baselineHead)
      readbackHash = digest(after)
    }
    status = 'verified'
    const scoped = scopeKey(view, plan)
    await rm(path.join(root, 'write-blocks', `${scoped}.json`), { force: true })
    await rm(path.join(root, 'write-active', `${scoped}.json`), { force: true })
  } catch (error) { detail = error.message }
  await writeAudit(root, { operationId, at: new Date(now).toISOString(), operation: plan.operation,
    target: plan.target, projectId: plan.projectId, conversationId: plan.conversationId,
    planHash: digest(JSON.stringify(plan)), confirmed: true, status, reconciliation: true, readbackHash }, now)
  return { status, operationId, operation: plan.operation, target: plan.target, evidence, detail }
}
