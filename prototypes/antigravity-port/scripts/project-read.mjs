import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { boardFrontier, classifyBoardIssue } from '../../../shared/mattskillsdeck/board.mjs'

const execFileAsync = promisify(execFile)
const MAX_OUTPUT = 2_000_000
const GIT_READ_OPTIONS = [
  '--no-optional-locks', '--literal-pathspecs',
  '-c', 'core.fsmonitor=false',
  '-c', 'core.hooksPath=NUL',
  '-c', 'core.pager=cat',
  '-c', 'diff.external=',
]

async function run(command, args) {
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (/^GIT_/i.test(name) || /^(GH_HOST|GH_REPO)$/i.test(name)) delete env[name]
  }
  env.GIT_TERMINAL_PROMPT = '0'
  env.GH_PROMPT_DISABLED = '1'
  env.LC_ALL = 'C'
  const { stdout } = await execFileAsync(command, args, {
    timeout: 8000, maxBuffer: MAX_OUTPUT, windowsHide: true,
    env,
  })
  return stdout
}

function gitRead(root, runner, ...args) {
  return runner('git', [...GIT_READ_OPTIONS, '-C', root, ...args])
}

async function localGit(root, runner) {
  try {
    const top = (await gitRead(root, runner, 'rev-parse', '--show-toplevel')).replace(/\r?\n$/, '')
    if (!path.isAbsolute(top)) throw new Error('Git did not return an absolute repository path')
    if (await realpath(top) !== await realpath(root)) return { initialized: false, parentRepository: true }
    return { initialized: true }
  } catch (error) {
    if (error.code !== 128 || !/^fatal: not a git repository\b/i.test(error.stderr ?? '')) throw error
    return { initialized: false }
  }
}

async function repository(root, runner) {
  if (!(await localGit(root, runner)).initialized) return null
  let remote
  try {
    remote = (await gitRead(root, runner, 'remote', 'get-url', 'origin')).trim()
  } catch (error) {
    if (!/No such remote ['"]origin['"]/i.test(error.stderr ?? '')) throw error
    return null
  }
  const match = remote.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/)
  return match ? `${match[1]}/${match[2]}` : null
}

function page(value) {
  const n = Number(value ?? 1)
  if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('Invalid page')
  return n
}

function issueNumber(value) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 1_000_000_000) throw new Error('Invalid issue number')
  return n
}

function filters(args) {
  const state = args.state ?? 'all'
  const label = args.label ?? ''
  if (!['all', 'open', 'closed'].includes(state) || (label && !/^[a-zA-Z0-9:._ -]{1,64}$/.test(label))) throw new Error('Invalid board filter')
  return { state, label }
}

async function github(repo, endpoint) {
  return JSON.parse(await run('gh', ['api', `repos/${repo}/${endpoint}`]))
}

async function managedEntries(root, prefix, directory) {
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  return (await Promise.all(entries.filter(entry => entry.name.startsWith(`${prefix}.bak-`)
    && /^[a-f0-9]{64}$/.test(entry.name.slice(prefix.length + 5))
    && (directory ? entry.isDirectory() || prefix === 'skill-library' && entry.isFile() : entry.isFile() || prefix === 'settings.json' && entry.isDirectory()))
    .map(async entry => {
      const backupPath = path.join(root, entry.name)
      if (prefix === 'skill-library' && entry.isFile() && await readFile(backupPath, 'utf8') !== 'managed-skill-library:absent\n') return null
      const absentSettings = prefix === 'settings.json' && entry.isDirectory() && !(await readdir(backupPath)).length
      if (prefix === 'settings.json' && entry.isDirectory() && !absentSettings) return null
      const state = prefix === 'skill-library' ? entry.isFile() ? 'absent' : 'present'
        : absentSettings ? 'absent' : 'present'
      return { key: entry.name.slice(prefix.length + 5), path: backupPath,
        ...(prefix === 'skill-library' || prefix === 'settings.json' ? { state } : {}) }
    }))).filter(Boolean)
    .sort((a, b) => a.key.localeCompare(b.key))
}

async function packageMetadata(pluginRoot) {
  const [catalog, build, manifest] = await Promise.all([
    readFile(path.join(pluginRoot, 'skill-catalog.json'), 'utf8').then(JSON.parse),
    readFile(path.join(pluginRoot, 'build-info.json'), 'utf8').then(JSON.parse),
    readFile(path.join(pluginRoot, 'plugin.json'), 'utf8').then(JSON.parse),
  ])
  if (!Array.isArray(catalog.taskSkills) || catalog.taskSkills.length !== 31
    || !Array.isArray(catalog.orchestrationProfiles) || catalog.orchestrationProfiles.length !== 7
    || typeof build.sha256 !== 'string' || typeof manifest.version !== 'string') {
    throw new Error('Packaged metadata incomplete')
  }
  return { catalog, build: { sha256: build.sha256, sourceCommit: build.sourceCommit,
    vendorSha256: build.vendorSha256 }, version: manifest.version }
}

async function relations(repo, number, githubClient) {
  try {
    const blockedBy = await githubClient(repo, `issues/${number}/dependencies/blocked_by?per_page=100&page=1`)
    if (!Array.isArray(blockedBy)) throw new Error('Invalid dependency response')
    return { known: true, blockedBy: blockedBy.map(item => ({ number: item.number, title: item.title, state: item.state })) }
  } catch {
    return { known: false, blockedBy: null }
  }
}

async function mapLimited(items, limit, mapper) {
  const result = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      result[index] = await mapper(items[index])
    }
  }))
  return result
}

export async function readProject(view, args, { runner = run, githubClient = github,
  pluginDataRoot = process.env.PLUGIN_DATA,
  packageRoot = process.env.PLUGIN_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') } = {}) {
  const root = view.workspace
  const kind = args.kind
  if (kind === 'binding') return { conversationId: view.conversationId, projectId: view.projectId, workspace: root }
  if (kind === 'git') {
    const repository = await localGit(root, runner)
    if (!repository.initialized) return { ...repository, headExists: false, status: '', log: '' }
    const status = (await gitRead(root, runner, 'status', '--short', '--branch')).trim()
    try {
      await gitRead(root, runner, 'rev-parse', '--verify', '--quiet', 'HEAD')
    } catch (error) {
      if (error.code !== 1) throw error
      return { ...repository, headExists: false, status, log: '' }
    }
    const log = (await gitRead(root, runner, 'log', '-5', '--format=%h %s')).trim()
    return { ...repository, headExists: true, status, log }
  }
  if (kind === 'diff') {
    if (!(await localGit(root, runner)).initialized) return { working: '', staged: '', readUnavailable: '当前工作区没有独立 Git 仓库。' }
    const [working, staged] = await Promise.all([
      gitRead(root, runner, 'diff', '--no-ext-diff', '--no-textconv', '--'),
      gitRead(root, runner, 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--'),
    ])
    return { working, staged }
  }
  if (kind === 'skills') {
    const metadata = await packageMetadata(packageRoot)
    if (!pluginDataRoot || !path.isAbsolute(pluginDataRoot)) throw new Error('Plugin data unavailable')
    const dataRoot = path.dirname(pluginDataRoot)
    const library = path.join(dataRoot, 'skill-library')
    const entries = await readdir(library, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    const installed = entries ? (await Promise.all(entries.filter(entry => entry.isDirectory()).map(async entry => {
      const skill = await readFile(path.join(library, entry.name, 'SKILL.md'), 'utf8').catch(() => null)
      return skill ? entry.name : null
    }))).filter(Boolean) : []
    const expected = metadata.catalog.taskSkills
    return { ...metadata, paths: { pluginRoot: packageRoot, packagedSkills: path.join(packageRoot, 'skills'),
      readme: path.join(packageRoot, 'README.md'), library },
      installation: entries === null ? { status: 'absent', installed: [] }
        : { status: installed.length === expected.length && expected.every(name => installed.includes(name)) ? 'present' : 'incomplete', installed },
      backups: await managedEntries(dataRoot, 'skill-library', true) }
  }
  if (kind === 'settings') {
    if (!pluginDataRoot || !path.isAbsolute(pluginDataRoot)) throw new Error('Plugin data unavailable')
    const dataRoot = path.dirname(pluginDataRoot)
    const settings = await readFile(path.join(dataRoot, 'settings.json'), 'utf8').then(JSON.parse).catch(error => {
      if (error.code === 'ENOENT') return {}
      throw error
    })
    const backups = await managedEntries(dataRoot, 'settings.json', false)
    return { locale: settings.locale ?? 'auto', theme: settings.theme ?? 'auto',
      paths: { dataRoot, settings: path.join(dataRoot, 'settings.json'), logs: path.join(dataRoot, 'logs') }, backups }
  }
  if (kind === 'diagnostics') {
    if (!pluginDataRoot || !path.isAbsolute(pluginDataRoot)) throw new Error('Plugin data unavailable')
    const dataRoot = path.dirname(pluginDataRoot)
    return { build: (await packageMetadata(packageRoot)).build,
      paths: { dataRoot, logs: path.join(dataRoot, 'logs') },
      logBackups: await managedEntries(dataRoot, 'logs', true) }
  }
  const repo = await repository(root, runner)
  if (!repo) return { repo: null, readUnavailable: '当前工作区没有 GitHub origin。可在 Git 页查看仓库状态和首次发布前置。' }
  if (kind === 'map' && args.number !== undefined) {
    const number = issueNumber(args.number)
    const parent = await githubClient(repo, `issues/${number}`)
    if (parent.pull_request || !parent.labels?.some(label => label.name === 'wayfinder:map')) throw new Error('Not a map issue')
    const children = await githubClient(repo, `issues/${number}/sub_issues?per_page=30&page=${page(args.page)}`)
    if (!Array.isArray(children)) throw new Error('Map children unavailable')
    const tickets = await mapLimited(children, 4, async child => ({
      number: child.number, title: child.title, state: child.state, url: child.html_url,
      labels: child.labels?.map(label => label.name) ?? [],
      dependencies: await relations(repo, child.number, githubClient),
    }))
    return { repo, page: page(args.page), hasMore: children.length === 30,
      map: { number, title: parent.title, body: parent.body, url: parent.html_url }, tickets }
  }
  if (kind === 'board' || kind === 'issues' || kind === 'map') {
    const { state, label } = filters(args)
    const requiredLabels = [...(kind === 'map' ? ['wayfinder:map'] : []), ...(label ? [label] : [])]
    const labelQuery = requiredLabels.length ? `&labels=${encodeURIComponent([...new Set(requiredLabels)].join(','))}` : ''
    const raw = await githubClient(repo, `issues?state=${state}${labelQuery}&per_page=30&page=${page(args.page)}`)
    const issues = raw
      .filter(issue => !issue.pull_request)
      .map(issue => ({ number: issue.number, title: issue.title, state: issue.state, url: issue.html_url,
        labels: issue.labels?.map(label => label.name) ?? [], assignees: issue.assignees?.map(user => user.login) ?? [] }))
    const filtered = issues.filter(issue => requiredLabels.every(required => issue.labels.includes(required)))
    if (kind !== 'board') return { repo, page: page(args.page), hasMore: raw.length === 30, filters: { state, label }, issues: filtered }
    const enriched = await mapLimited(filtered, 4, async issue => classifyBoardIssue(issue,
      issue.state === 'open' ? await relations(repo, issue.number, githubClient) : undefined))
    return { repo, page: page(args.page), hasMore: raw.length === 30, filters: { state, label }, issues: enriched,
      frontier: boardFrontier(enriched) }
  }
  if (kind === 'issue') {
    const number = issueNumber(args.number)
    const childrenPage = page(args.childrenPage)
    const issue = await githubClient(repo, `issues/${number}`)
    if (issue.pull_request) throw new Error('Number belongs to a pull request')
    const comments = await githubClient(repo, `issues/${number}/comments?per_page=30&page=${page(args.page)}`)
    const [parentResult, childrenResult] = await Promise.all([
      githubClient(repo, `issues/${number}/parent`).then(value => ({ known: true, value }))
        .catch(error => (/404|not found/i.test(String(error.stderr ?? error.message ?? error))
          ? { known: true, value: null } : { known: false, value: null })),
      githubClient(repo, `issues/${number}/sub_issues?per_page=30&page=${childrenPage}`)
        .then(value => ({ known: Array.isArray(value), value: Array.isArray(value) ? value : [] }))
        .catch(() => ({ known: false, value: [] })),
    ])
    return { repo, issue: { number, title: issue.title, body: issue.body, state: issue.state,
      url: issue.html_url, labels: issue.labels?.map(label => label.name) ?? [],
      assignees: issue.assignees?.map(user => user.login) ?? [] },
      dependencies: await relations(repo, number, githubClient), comments, page: page(args.page), hasMore: comments.length === 30,
      parentKnown: parentResult.known, parent: parentResult.value && {
        number: parentResult.value.number, title: parentResult.value.title,
        state: parentResult.value.state, url: parentResult.value.html_url,
        labels: parentResult.value.labels?.map(label => label.name) ?? [] },
      childrenKnown: childrenResult.known,
      childrenPage,
      childrenHasMore: childrenResult.value.length === 30 && childrenPage < 100,
      childrenCapped: childrenResult.value.length === 30 && childrenPage === 100,
      children: childrenResult.value.map(child => ({
        number: child.number, title: child.title, state: child.state, url: child.html_url,
        labels: child.labels?.map(label => label.name) ?? [],
      })) }
  }
  if (kind === 'prs') {
    const prs = await githubClient(repo, `pulls?state=all&per_page=30&page=${page(args.page)}`)
    return { repo, page: page(args.page), hasMore: prs.length === 30,
      prs: prs.map(pr => ({ number: pr.number, title: pr.title, state: pr.state, url: pr.html_url,
        draft: pr.draft, mergedAt: pr.merged_at, author: pr.user?.login,
        labels: pr.labels?.map(label => ({ name: label.name, color: label.color })) ?? [], updatedAt: pr.updated_at })) }
  }
  if (kind === 'pr') {
    const pr = await githubClient(repo, `pulls/${issueNumber(args.number)}`)
    return { repo, pr: { number: pr.number, title: pr.title, body: pr.body, state: pr.state,
      url: pr.html_url, draft: pr.draft, base: pr.base?.ref, head: pr.head?.ref, merged: pr.merged } }
  }
  throw new Error('Unsupported read kind')
}
