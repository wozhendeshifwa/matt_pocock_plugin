import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)
const MAX_OUTPUT = 2_000_000

async function run(command, args) {
  const { stdout } = await execFileAsync(command, args, { timeout: 8000, maxBuffer: MAX_OUTPUT, windowsHide: true })
  return stdout
}

async function repository(root) {
  const remote = (await run('git', ['-C', root, 'remote', 'get-url', 'origin'])).trim()
  const match = remote.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/)
  if (!match) throw new Error('GitHub origin unavailable')
  return `${match[1]}/${match[2]}`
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

async function github(repo, endpoint) {
  return JSON.parse(await run('gh', ['api', `repos/${repo}/${endpoint}`]))
}

export async function readProject(view, args, { runner = run } = {}) {
  const root = view.workspace
  const kind = args.kind
  if (kind === 'binding') return { conversationId: view.conversationId, projectId: view.projectId, workspace: root }
  if (kind === 'git') {
    const [status, log] = await Promise.all([
      runner('git', ['-C', root, 'status', '--short', '--branch']),
      runner('git', ['-C', root, 'log', '-5', '--format=%h %s']),
    ])
    return { status: status.trim(), log: log.trim() }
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
  const repo = await repository(root)
  if (kind === 'board' || kind === 'issues' || kind === 'map') {
    const issues = (await github(repo, `issues?state=all&per_page=30&page=${page(args.page)}`))
      .filter(issue => !issue.pull_request)
      .map(issue => ({ number: issue.number, title: issue.title, state: issue.state, url: issue.html_url,
        labels: issue.labels?.map(label => label.name) ?? [], assignees: issue.assignees?.map(user => user.login) ?? [] }))
    return { repo, page: page(args.page), issues: kind === 'map' ? issues.filter(issue => issue.labels.includes('wayfinder:map')) : issues }
  }
  if (kind === 'issue') {
    const number = issueNumber(args.number)
    const issue = await github(repo, `issues/${number}`)
    if (issue.pull_request) throw new Error('Number belongs to a pull request')
    const comments = await github(repo, `issues/${number}/comments?per_page=30&page=${page(args.page)}`)
    return { repo, issue: { number, title: issue.title, body: issue.body, state: issue.state,
      url: issue.html_url, labels: issue.labels?.map(label => label.name) ?? [],
      assignees: issue.assignees?.map(user => user.login) ?? [] }, comments, page: page(args.page) }
  }
  if (kind === 'prs') {
    const prs = await github(repo, `pulls?state=all&per_page=30&page=${page(args.page)}`)
    return { repo, page: page(args.page), prs: prs.map(pr => ({ number: pr.number, title: pr.title, state: pr.state, url: pr.html_url, draft: pr.draft })) }
  }
  if (kind === 'pr') {
    const pr = await github(repo, `pulls/${issueNumber(args.number)}`)
    return { repo, pr: { number: pr.number, title: pr.title, body: pr.body, state: pr.state,
      url: pr.html_url, draft: pr.draft, base: pr.base?.ref, head: pr.head?.ref, merged: pr.merged } }
  }
  throw new Error('Unsupported read kind')
}
