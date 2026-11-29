import { realpath } from 'node:fs/promises'

export const READ_RPC_ROUTE = '/api/dsws'
const RPC_ID = /^[A-Za-z0-9_-]{1,128}$/
const ENDPOINT = /^(snapshot|issueDetail|contextRequest)$/

function failure(message) {
  return { ok: false, error: { code: 'internal', message: String(message) } }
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

export function createReadRpc({ ctx, run, logger } = {}) {
  if (!ctx?.get) throw new Error('ctx is required')
  if (typeof run !== 'function') throw new Error('read runner is required')

  async function read(command, argv, cwd) {
    return run(command, argv, { cwd })
  }

  async function target(cwd) {
    const requested = String(cwd || '')
    if (!requested) throw new Error('cwd is required')
    const directory = await realpath(requested)
    const remote = parseGithubRemote(output(await read('git', ['config', '--get', 'remote.origin.url'], directory), 'git config'))
    return { repo: remote, cwd: directory }
  }

  async function snapshot(payload) {
    const { repo, cwd } = await target(payload?.cwd)
    const issueJson = output(await read('gh', [
      'issue', 'list', '--repo', repo, '--state', 'all', '--limit', '200',
      '--json', 'number,title,state,body,url,labels,assignees,author,createdAt,updatedAt,closedAt',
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
    const pullRequests = rawPulls.map(pull => ({ ...tracker.normalizeIssue(pull), isPullRequest: true }))
    const maps = normalizedIssues.filter(issue => issue.type === 'map').map(issue => {
      const parsed = map.parseMapBody(issue.body)
      return { ...issue, ...parsed, tickets: [] }
    })
    const issues = normalizedIssues.filter(issue => issue.type !== 'map')
    const deck = tracker.deriveDeck({ maps, issues })
    return { ok: true, repo, issues, maps, pullRequests, deck }
  }

  async function issueDetail(payload) {
    const { repo, cwd } = await target(payload?.cwd)
    const number = Number(payload?.number)
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error('issue number is required')
    const raw = output(await read('gh', [
      'issue', 'view', String(number), '--repo', repo,
      '--json', 'number,title,state,stateReason,body,url,labels,assignees,author,comments,createdAt,updatedAt,closedAt',
    ], cwd), 'gh issue view')
    const tracker = await sharedModule('tracker.mjs')
    return { ok: true, value: { issue: tracker.normalizeIssue(JSON.parse(raw)) } }
  }

  async function contextRequest(payload) {
    const requests = await sharedModule('context-requests.mjs')
    const id = String(payload?.id || '')
    if (!requests.CONTEXT_REQUEST_IDS.includes(id)) throw new Error('unknown context request')
    return requests.contextRequest(id, payload?.values || {}, payload?.language === 'en' ? 'en' : 'zh')
  }

  const handlers = new Map([
    ['snapshot', snapshot],
    ['issueDetail', issueDetail],
    ['contextRequest', contextRequest],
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
      return envelope(rpcId, { ok: true, value: await handlers.get(endpoint)(call.payload || {}) })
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
