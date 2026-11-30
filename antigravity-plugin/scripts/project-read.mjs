import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)
const MAX_OUTPUT = 2_000_000

async function run(command, args) {
  const { stdout } = await execFileAsync(command, args, {
    timeout: 8000, maxBuffer: MAX_OUTPUT, windowsHide: true,
    env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
  })
  return stdout
}

async function localGit(root, runner) {
  try {
    const top = (await runner('git', ['-C', root, 'rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '')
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
    remote = (await runner('git', ['-C', root, 'remote', 'get-url', 'origin'])).trim()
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

export async function readProject(view, args, { runner = run, githubClient = github } = {}) {
  const root = view.workspace
  const kind = args.kind
  if (kind === 'binding') return { conversationId: view.conversationId, projectId: view.projectId, workspace: root }
  if (kind === 'git') {
    const repository = await localGit(root, runner)
    if (!repository.initialized) return { ...repository, headExists: false, status: '', log: '' }
    const status = (await runner('git', ['-C', root, 'status', '--short', '--branch'])).trim()
    try {
      await runner('git', ['-C', root, 'rev-parse', '--verify', '--quiet', 'HEAD'])
    } catch (error) {
      if (error.code !== 1) throw error
      return { ...repository, headExists: false, status, log: '' }
    }
    const log = (await runner('git', ['-C', root, 'log', '-5', '--format=%h %s'])).trim()
    return { ...repository, headExists: true, status, log }
  }
  if (kind === 'diff') {
    if (!(await localGit(root, runner)).initialized) return { working: '', staged: '', readUnavailable: '当前工作区没有独立 Git 仓库。' }
    const [working, staged] = await Promise.all([
      runner('git', ['-C', root, 'diff', '--no-ext-diff', '--']),
      runner('git', ['-C', root, 'diff', '--cached', '--no-ext-diff', '--']),
    ])
    return { working, staged }
  }
  if (kind === 'skills') {
    const pluginRoot = process.env.PLUGIN_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    const names = await readdir(path.join(pluginRoot, 'skills')).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return { skills: names.filter(name => /^[a-z0-9-]+$/.test(name)).sort() }
  }
  if (kind === 'settings') {
    if (!process.env.PLUGIN_DATA || !path.isAbsolute(process.env.PLUGIN_DATA)) throw new Error('Plugin data unavailable')
    const settings = await readFile(path.join(process.env.PLUGIN_DATA, 'settings.json'), 'utf8').then(JSON.parse).catch(error => {
      if (error.code === 'ENOENT') return {}
      throw error
    })
    return { locale: settings.locale ?? 'auto', theme: settings.theme ?? 'auto' }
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
    const enriched = await mapLimited(filtered, 4, async issue => {
      if (issue.state !== 'open') return { ...issue, recommendation: '已完成', executable: false }
      const dependencies = await relations(repo, issue.number, githubClient)
      if (!dependencies.known) return { ...issue, dependencies, recommendation: '依赖未核实', executable: false }
      if (dependencies.blockedBy.some(item => item.state !== 'closed')) return { ...issue, dependencies, recommendation: '等待依赖', executable: false }
      if (issue.labels.includes('wontfix')) return { ...issue, dependencies, recommendation: '不处理', executable: false }
      if (issue.labels.includes('needs-info')) return { ...issue, dependencies, recommendation: '等待补充信息', executable: false }
      if (issue.labels.includes('ready-for-human')) return { ...issue, dependencies, recommendation: '需要真人处理', executable: false }
      if (issue.labels.includes('needs-triage')) return { ...issue, dependencies, recommendation: '先分流', executable: false }
      if (!issue.labels.includes('ready-for-agent')) return { ...issue, dependencies, recommendation: '核对可执行状态', executable: false }
      return { ...issue, dependencies, recommendation: issue.assignees.length ? '继续执行' : '可认领执行', executable: true }
    })
    return { repo, page: page(args.page), hasMore: raw.length === 30, filters: { state, label }, issues: enriched,
      frontier: enriched.filter(issue => issue.executable).map(issue => issue.number) }
  }
  if (kind === 'issue') {
    const number = issueNumber(args.number)
    const issue = await githubClient(repo, `issues/${number}`)
    if (issue.pull_request) throw new Error('Number belongs to a pull request')
    const comments = await githubClient(repo, `issues/${number}/comments?per_page=30&page=${page(args.page)}`)
    return { repo, issue: { number, title: issue.title, body: issue.body, state: issue.state,
      url: issue.html_url, labels: issue.labels?.map(label => label.name) ?? [],
      assignees: issue.assignees?.map(user => user.login) ?? [] },
      dependencies: await relations(repo, number, githubClient), comments, page: page(args.page), hasMore: comments.length === 30 }
  }
  if (kind === 'prs') {
    const prs = await githubClient(repo, `pulls?state=all&per_page=30&page=${page(args.page)}`)
    return { repo, page: page(args.page), hasMore: prs.length === 30,
      prs: prs.map(pr => ({ number: pr.number, title: pr.title, state: pr.state, url: pr.html_url, draft: pr.draft })) }
  }
  if (kind === 'pr') {
    const pr = await githubClient(repo, `pulls/${issueNumber(args.number)}`)
    return { repo, pr: { number: pr.number, title: pr.title, body: pr.body, state: pr.state,
      url: pr.html_url, draft: pr.draft, base: pr.base?.ref, head: pr.head?.ref, merged: pr.merged } }
  }
  throw new Error('Unsupported read kind')
}
