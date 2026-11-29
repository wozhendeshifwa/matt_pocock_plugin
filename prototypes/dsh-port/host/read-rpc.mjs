import { realpath } from 'node:fs/promises'
import path from 'node:path'

export const READ_RPC_ROUTE = '/api/dsws'
const RPC_ID = /^[A-Za-z0-9_-]{1,128}$/
const ENDPOINT = /^(snapshot|issueDetail|issueComments|issueAction|contextRequest|gitRead|skillsList|skillsGet|status|settingsGet|settingsUpdate|writeRequest|writeConfirm|refreshSkills)$/

function failure(message) {
  return { ok: false, error: { code: 'internal', message: String(message), details: {} } }
}

function envelope(rpcId, result) {
  return Response.json({ type: 'server-response', rpcId, result })
}

async function sharedModule(name) {
  try {
    return await import(new URL(`../shared/mattskillsdeck/${name}`, import.meta.url))
  } catch {
    return import(new URL(`../../../shared/mattskillsdeck/${name}`, import.meta.url))
  }
}

function parseGithubRemote(raw) {
  const value = String(raw || '').trim()
  const match = /^(?:https?:\/\/github\.com\/|git@github\.com:)([^/]+)\/([^/]+?)(?:\.git)?$/u.exec(value)
  if (!match) throw new Error('project origin is not a GitHub repository')
  return `${match[1]}/${match[2]}`
}

function output(result, command) {
  if (result?.exitCode !== undefined && result.exitCode !== 0) {
    throw new Error(`${command} exited ${result.exitCode}: ${String(result.stderr || '').slice(0, 400)}`)
  }
  return String(result?.stdout || '')
}

function samePath(left, right) {
  const normalize = value => {
    const text = path.resolve(String(value))
    return /^[A-Za-z]:/.test(text) ? text.toLowerCase() : text
  }
  return normalize(left) === normalize(right)
}

async function mapLimit(items, limit, operation) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await operation(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

export function createReadRpc({ ctx, run, logger, service } = {}) {
  if (!ctx?.get) throw new Error('ctx is required')
  if (typeof run !== 'function') throw new Error('read runner is required')
  if (!service) throw new Error('host service is required')

  async function read(command, argv, cwd) {
    return run(command, argv, { cwd })
  }

  async function target(cwd, { github = true } = {}) {
    const requested = String(cwd || '')
    if (!requested) throw new Error('cwd is required')
    const directory = await realpath(requested)
    const registry = ctx.get('workspaceRegistry')
    if (!registry || typeof registry.list !== 'function') throw new Error('workspace identity service is unavailable')
    const workspaces = registry.list()
    const allowed = await Promise.all((Array.isArray(workspaces) ? workspaces : []).map(async workspace => {
      try {
        return await realpath(workspace.path)
      } catch {
        return null
      }
    }))
    if (!allowed.some(candidate => candidate && samePath(candidate, directory))) {
      throw new Error('cwd is not a registered Workspace')
    }
    if (!github) return { repo: null, cwd: directory }
    const remote = parseGithubRemote(output(await read('git', ['config', '--get', 'remote.origin.url'], directory), 'git config'))
    return { repo: remote, cwd: directory }
  }

  async function snapshot(payload) {
    const backend = String(service.getSettings()?.backend || 'github')
    if (backend !== 'github') {
      throw new Error(backend === 'markdown'
        ? 'Markdown backend is preview-only in v1'
        : backend === 'gitlab'
          ? 'GitLab backend is not verified in v1'
          : 'Choose GitHub to load the project board')
    }
    const { repo, cwd } = await target(payload?.cwd)
    const issueJson = output(await read('gh', [
      'issue', 'list', '--repo', repo, '--state', 'all', '--limit', '200',
      '--json', 'number,title,state,body,url,labels,assignees,author,createdAt,updatedAt,closedAt,parent,blockedBy',
    ], cwd), 'gh issue list')
    const pullJson = output(await read('gh', [
      'pr', 'list', '--repo', repo, '--state', 'all', '--limit', '100',
      '--json', 'number,title,state,body,url,labels,assignees,author,createdAt,updatedAt,closedAt,mergedAt',
    ], cwd), 'gh pr list')
    const rawIssues = JSON.parse(issueJson)
    const rawPulls = JSON.parse(pullJson)
    const tracker = await sharedModule('tracker.mjs')
    const map = await sharedModule('map.mjs')
    const normalizedIssues = rawIssues.map(issue => tracker.normalizeIssue(issue))
    const issueByKey = new Map(normalizedIssues.map(issue => [issue.key, issue]))
    const pullRequests = rawPulls.map(pull => ({ ...tracker.normalizeIssue(pull), isPullRequest: true }))
    const maps = []
    const mapTicketKeys = new Set()
    const mapIssues = normalizedIssues.filter(candidate => candidate.type === 'map')
    const mapPayloads = await mapLimit(mapIssues, 3, issue => read('gh', [
        'issue', 'view', String(issue.key), '--repo', repo,
        '--json', 'number,title,state,stateReason,body,url,labels,assignees,author,comments,createdAt,updatedAt,closedAt,subIssues',
      ], cwd))
    for (let mapIndex = 0; mapIndex < mapIssues.length; mapIndex += 1) {
      const issue = mapIssues[mapIndex]
      const rawMap = JSON.parse(output(mapPayloads[mapIndex], 'gh issue view'))
      const nodes = rawMap?.subIssues?.nodes || []
      const tickets = []
      for (const node of nodes) {
        const key = String(node.number)
        const ticket = issueByKey.get(key) || tracker.normalizeIssue(JSON.parse(output(await read('gh', [
          'issue', 'view', key, '--repo', repo,
          '--json', 'number,title,state,stateReason,body,url,labels,assignees,author,createdAt,updatedAt,closedAt,blockedBy,parent',
        ], cwd), 'gh issue view')))
        tickets.push(ticket)
        mapTicketKeys.add(ticket.key)
      }
      const parsed = map.parseMapBody(issue.body)
      const viewTickets = tickets.map(ticket => ({
        number: Number(ticket.key),
        state: String(ticket.state).toUpperCase(),
        claimedBy: ticket.assignees?.[0]?.login || '',
        blockedBy: (ticket.blockedBy || []).map(blocker => Number(blocker.key)).filter(Number.isSafeInteger),
      }))
      maps.push({ ...issue, ...parsed, tickets, grouping: map.groupTickets(viewTickets) })
    }
    const issues = normalizedIssues.filter(issue => issue.type !== 'map' && !mapTicketKeys.has(issue.key))
    const deck = tracker.deriveDeck({ maps, issues })
    return { ok: true, repo, issues, maps, pullRequests, deck }
  }

  async function issueDetail(payload) {
    const { repo, cwd } = await target(payload?.cwd)
    const number = Number(payload?.number)
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error('issue number is required')
    const pull = payload?.isPullRequest === true
    const raw = output(await read('gh', pull
      ? [
          'pr', 'view', String(number), '--repo', repo,
          '--json', 'number,title,state,body,url,labels,assignees,author,comments,createdAt,updatedAt,closedAt,mergedAt,isDraft,reviewDecision',
        ]
      : [
          'issue', 'view', String(number), '--repo', repo,
          '--json', 'number,title,state,stateReason,body,url,labels,assignees,author,comments,createdAt,updatedAt,closedAt,subIssues,blockedBy,parent',
        ], cwd), pull ? 'gh pr view' : 'gh issue view')
    const tracker = await sharedModule('tracker.mjs')
    const parsed = JSON.parse(raw)
    const issue = tracker.normalizeIssue(parsed)
    if (Array.isArray(parsed?.subIssues?.nodes)) {
      issue.subIssues = parsed.subIssues.nodes.map(node => ({
        key: String(node.number),
        title: String(node.title || ''),
        state: String(node.state || 'OPEN').toLowerCase(),
        url: String(node.url || ''),
      }))
    }
    return { ok: true, value: { issue: pull ? { ...issue, isPullRequest: true } : issue } }
  }

  async function issueComments(payload) {
    const { repo, cwd } = await target(payload?.cwd)
    const number = Number(payload?.number)
    const page = Number(payload?.page || 1)
    const pageSize = Number(payload?.pageSize || 20)
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error('issue number is required')
    if (!Number.isSafeInteger(page) || page <= 0) throw new Error('comment page is required')
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new Error('comment page size is invalid')
    const raw = JSON.parse(output(await read('gh', [
      'api', `repos/${repo}/issues/${number}/comments`,
      '-f', `per_page=${pageSize + 1}`,
      '-f', `page=${page}`,
    ], cwd), 'gh api comments'))
    return {
      comments: raw.slice(0, pageSize).map(comment => ({
        id: String(comment.id || ''),
        body: String(comment.body || ''),
        author: { login: String(comment.user?.login || ''), ...(comment.user?.avatar_url ? { avatarUrl: comment.user.avatar_url } : {}) },
      })),
      page,
      pageSize,
      hasMore: raw.length > pageSize,
    }
  }

  async function contextRequest(payload) {
    const requests = await sharedModule('context-requests.mjs')
    const id = String(payload?.id || '')
    if (!requests.CONTEXT_REQUEST_IDS.includes(id)) throw new Error('unknown context request')
    return requests.contextRequest(id, payload?.values || {}, payload?.language === 'en' ? 'en' : 'zh')
  }

  async function issueAction(payload) {
    const { cwd } = await target(payload?.cwd, { github: false })
    const actions = await sharedModule('issue-actions.mjs')
    return actions.issueActionRequest(payload?.issue || {}, payload?.url || payload?.issue?.url || '', {
      mode: payload?.mode || payload?.values?.mode || 'autonomous',
    })
  }

  async function gitRead(payload) {
    const { cwd } = await target(payload?.cwd, { github: false })
    const action = String(payload?.action || 'status')
    const outputs = {
      status: ['status', '--short', '--branch'],
      diff: ['diff', '--no-ext-diff', '--no-textconv', '--'],
      log: ['log', '--format=%h %ad %s', '--date=short', '-n', '50', '--'],
      branches: ['branch', '--list', '--format=%(refname:short) %(upstream:short)'],
    }
    const argv = outputs[action]
    if (!argv) throw new Error('unsupported git read action')
    const result = await read('git', argv, cwd)
    return { action, text: output(result, `git ${action}`).slice(0, 500_000) }
  }

  async function skillsList() {
    const [result, summary] = await Promise.all([
      service.skillCatalog.list(),
      service.skillCatalog.summary(),
    ])
    return {
      complete: result.complete === true,
      counts: summary.counts,
      missing: summary.missing,
      candidates: result.candidates.map(candidate => ({
        name: candidate.name,
        description: candidate.description,
        source: candidate.source,
        provider: candidate.provider,
        metadata: candidate.metadata,
      })),
    }
  }

  async function skillsGet(payload) {
    const name = String(payload?.name || '')
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error('invalid skill name')
    const result = await service.skillCatalog.list()
    const candidate = result.candidates.find(item => item.name === name)
    if (!candidate) throw new Error('skill not found')
    const loaded = await service.skillCatalog.get(candidate)
    if (!loaded) throw new Error('skill could not be loaded')
    return {
      name: loaded.name,
      description: loaded.description,
      source: loaded.source,
      provider: loaded.provider,
      metadata: loaded.metadata,
      content: loaded.content,
    }
  }

  const handlers = new Map([
    ['snapshot', snapshot],
    ['issueDetail', issueDetail],
    ['issueComments', issueComments],
    ['issueAction', issueAction],
    ['contextRequest', contextRequest],
    ['gitRead', gitRead],
    ['skillsList', skillsList],
    ['skillsGet', skillsGet],
    ['status', () => service.status()],
    ['settingsGet', () => service.getSettings()],
    ['settingsUpdate', (payload, signal) => service.updateSettings(payload?.patch, { signal })],
    ['writeRequest', payload => service.requestWrite(payload?.operation, payload?.input)],
    ['writeConfirm', (payload, signal) => service.confirmWrite(payload?.plan, payload?.confirmationId, { signal })],
    ['refreshSkills', () => service.refreshSkills()],
  ])

  async function routeFetch(request) {
    if (!request || request.method !== 'POST') return new Response('method not allowed', { status: 405 })
    let body
    try {
      body = await request.json()
    } catch {
      return new Response('body is not JSON', { status: 400 })
    }
    const rpcId = typeof body?.rpcId === 'string' && RPC_ID.test(body.rpcId) ? body.rpcId : 'invalid-request'
    const call = body?.payload
    if (body?.type !== 'client-request' || !call || typeof call !== 'object') {
      return envelope(rpcId, failure('invalid client-request envelope'))
    }
    const endpoint = String(call.method || '').replace(/^wf\./, '')
    if (!ENDPOINT.test(endpoint)) return envelope(rpcId, failure('unknown endpoint'))
    try {
      return envelope(rpcId, { ok: true, value: await handlers.get(endpoint)(call.payload || {}, request.signal) })
    } catch (error) {
      logger?.warn?.('read-rpc-failed', { endpoint, error: String(error?.message || error) })
      return envelope(rpcId, failure(error?.message || error))
    }
  }

  const connection = ctx.get('connection')
  const register = connection?.fetch?.register
  if (typeof register !== 'function') {
    logger?.warn?.('read-rpc-unavailable')
    return { dispose: () => {}, route: READ_RPC_ROUTE, available: false }
  }
  const dispose = register.call(connection.fetch, {
    path: READ_RPC_ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: routeFetch,
  })
  return { dispose: typeof dispose === 'function' ? dispose : () => {}, route: READ_RPC_ROUTE, available: true, routeFetch }
}
