import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { createVersionControlAdapter } from './version-control.mjs'

export const READ_RPC_ROUTE = '/api/dsws'
const RPC_ID = /^[A-Za-z0-9_-]{1,128}$/
const ENDPOINT = /^(snapshot|refresh|detect|chain|selection|bindings|registry|cwd|probe|issuesPage|mapTickets|listLabels|setupLayout|openFolder|openPath|logExport|logClear|namingPlan|namingResult|handoffLatest|handoffResolve|focus|issueDetail|issueComments|issueAction|contextRequest|gitRead|gitStatus|gitDiff|gitLog|skillsList|skillsGet|status|settingsGet|settingsUpdate|writeRequest|writeConfirm|refreshSkills)$/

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

async function githubModule(name) {
  try {
    return await import(new URL(`../vendor/mattskills-1.8.0-rc.7/lib/tracker/backends/github/${name}`, import.meta.url))
  } catch {
    return import(new URL(`../../../vendor/mattskills-1.8.0-rc.7/lib/tracker/backends/github/${name}`, import.meta.url))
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

function backendIdOf(service) {
  return String(service.getSettings()?.backend || 'github')
}

function selectionOf(service) {
  return {
    backendId: backendIdOf(service),
    source: 'explicit',
    pending: false,
    userPicked: true,
  }
}

function repositoryRef(repo) {
  return {
    backend: 'github',
    refId: String(repo || ''),
    name: String(repo || ''),
    url: repo ? `https://github.com/${repo}` : '',
  }
}

function withIssueNumber(issue, raw) {
  const rawNumber = Number(raw?.number)
  const keyNumber = Number(issue?.key)
  const number = Number.isSafeInteger(rawNumber) && rawNumber > 0
    ? rawNumber
    : (Number.isSafeInteger(keyNumber) && keyNumber > 0 ? keyNumber : null)
  return number === null ? issue : { ...issue, number }
}

function viewIssue(issue) {
  return {
    ...issue,
    state: String(issue?.state || '').toUpperCase(),
  }
}

function detectionResult(service, repository = null, cwd = '') {
  const backendId = backendIdOf(service)
  const selection = {
    ...selectionOf(service),
    ...(repository ? { ref: repository } : {}),
  }
  return {
    selection,
    rev: 1,
    preflights: [],
    repoHandle: repository ? { cwd, refId: repository.refId } : null,
    skillProbes: [],
    explicit: { backendId, parsed: { explicitBackendId: backendId } },
    multiHit: [],
    at: Date.now(),
  }
}

function chainSnapshot(service, language) {
  const backendId = backendIdOf(service)
  const steps = [
    {
      id: 'backend',
      status: backendId === 'github' ? 'done' : 'fail',
      show: {
        label: language === 'en' ? 'Tracker backend' : '任务源后端',
        desc: backendId === 'github'
          ? (language === 'en' ? 'GitHub is ready' : 'GitHub 已就绪')
          : (language === 'en' ? `Configured backend: ${backendId}` : `当前后端：${backendId}`),
      },
    },
  ]
  return {
    steps,
    currentIndex: steps.some(step => step.status !== 'done') ? 0 : null,
    doneCount: steps.filter(step => step.status === 'done').length,
    applicableCount: steps.length,
    totalCount: steps.length,
    chainState: steps.every(step => step.status === 'done') ? 'allDone' : 'hasCurrent',
    version: 'dsh-v1',
  }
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

  function githubContext(cwd) {
    return {
      cwd,
      platform: { resolveExecutable: async command => command },
      exec: async (command, argv, options) => {
        const result = await run(command, argv, { cwd: options?.cwd || cwd, signal: options?.signal })
        return { code: result?.exitCode, stdout: result?.stdout, stderr: result?.stderr }
      },
    }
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

  const versionControl = createVersionControlAdapter({ ctx, logger, target })

  async function snapshot(payload) {
    if (!String(payload?.cwd || '').trim()) {
      return {
        ok: true,
        repo: '',
        workspaceRoot: '',
        generatedMs: Date.now(),
        revision: 0,
        version: `dsh-empty-${Date.now()}`,
        selection: selectionOf(service),
        rev: 1,
        issues: [],
        maps: [],
        pullRequests: [],
        deck: { stats: { open: 0, closed: 0, frontier: 0, claimed: 0, blocked: 0 } },
      }
    }
    const backend = String(service.getSettings()?.backend || 'github')
    if (backend !== 'github') {
      throw new Error(backend === 'markdown'
        ? 'Markdown backend is preview-only in v1'
        : backend === 'gitlab'
          ? 'GitLab backend is not verified in v1'
          : 'Choose GitHub to load the project board')
    }
    const { repo, cwd } = await target(payload?.cwd)
    const countsPromise = githubModule('counts.js').then(module =>
      module.countIssues(repositoryRef(repo), {}, githubContext(cwd)))
      .catch(error => ({ ok: false, error: { kind: 'internal', message: String(error?.message || error) } }))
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
    const normalizedIssues = rawIssues.map(issue => withIssueNumber(tracker.normalizeIssue(issue), issue))
    const childrenByParent = new Map()
    for (const issue of normalizedIssues) {
      const parent = String(issue.parentKey || '')
      if (!parent) continue
      if (!childrenByParent.has(parent)) childrenByParent.set(parent, [])
      childrenByParent.get(parent).push(issue)
    }
    for (const issue of normalizedIssues) {
      const childIssues = childrenByParent.get(String(issue.key)) || []
      issue.children = childIssues.map(child => ({
        key: String(child.key),
        number: Number(child.number || child.key),
        effortId: '',
        title: String(child.title || ''),
        state: String(child.state || '').toUpperCase(),
        blockedBy: child.blockedBy || [],
        dependenciesRead: child.dependenciesRead || null,
      }))
      issue.childrenRead = {
        state: 'complete',
        total: issue.children.length,
      }
    }
    const issueByKey = new Map(normalizedIssues.map(issue => [issue.key, issue]))
    const normalizedPulls = rawPulls.map(pull => ({
      ...withIssueNumber(tracker.normalizeIssue(pull), pull),
      isPullRequest: true,
    }))
    const pullRequests = normalizedPulls.map(viewIssue)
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
        let ticket = issueByKey.get(key)
        if (!ticket) {
          const rawTicket = JSON.parse(output(await read('gh', [
            'issue', 'view', key, '--repo', repo,
            '--json', 'number,title,state,stateReason,body,url,labels,assignees,author,createdAt,updatedAt,closedAt,blockedBy,parent',
          ], cwd), 'gh issue view'))
          ticket = withIssueNumber(tracker.normalizeIssue(rawTicket), rawTicket)
        }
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
      maps.push({
        ...viewIssue(issue),
        ...parsed,
        number: Number(issue.number || issue.key),
        tickets,
        grouping: map.groupTickets(viewTickets),
      })
    }
    const standaloneIssues = normalizedIssues.filter(issue => issue.type !== 'map' && !mapTicketKeys.has(issue.key))
    const deck = tracker.deriveDeck({ maps, issues: standaloneIssues })
    const counts = await countsPromise
    deck.partial = counts.ok !== true || counts.data.total !== normalizedIssues.length
    if (counts.ok === true) deck.counts = counts.data
    else logger?.warn?.('github-counts-unavailable', { kind: counts.error?.kind || 'unknown' })
    const issues = standaloneIssues.map(viewIssue).concat(pullRequests)
    const repository = repositoryRef(repo)
    const thinTickets = normalizedIssues.concat(normalizedPulls).map(issue => ({
      key: String(issue.key),
      number: Number(issue.number || issue.key),
      effortId: '',
      title: String(issue.title || ''),
      state: String(issue.state || '').toUpperCase(),
      isMap: issue.type === 'map',
    }))
    return {
      ok: true,
      repo,
      repoRoot: cwd,
      workspaceRoot: cwd,
      generatedMs: Date.now(),
      revision: 1,
      version: `dsh-${Date.now()}`,
      selection: { ...selectionOf(service), ref: repository },
      repository,
      backendModules: [{
        id: 'github',
        label: 'GitHub',
        available: true,
        capabilities: {
          pullRequests: true,
          versionControl: true,
          skills: true,
        },
      }],
      capabilities: {
        pullRequests: true,
        versionControl: true,
        skills: true,
      },
      thinTickets,
      rev: 1,
      issues,
      maps,
      pullRequests,
      deck,
    }
  }

  async function issueDetail(payload) {
    const { repo, cwd } = await target(payload?.cwd)
    const number = Number(payload?.number)
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error('issue number is required')
    const requestedPull = payload?.isPullRequest === true
    const pullFields = 'number,title,state,body,url,labels,assignees,author,comments,createdAt,updatedAt,closedAt,mergedAt,isDraft,reviewDecision'
    let raw = output(await read('gh', requestedPull
      ? [
          'pr', 'view', String(number), '--repo', repo,
          '--json', pullFields,
        ]
      : [
          'issue', 'view', String(number), '--repo', repo,
          '--json', 'number,title,state,stateReason,body,url,labels,assignees,author,comments,createdAt,updatedAt,closedAt,subIssues,blockedBy,parent',
        ], cwd), requestedPull ? 'gh pr view' : 'gh issue view')
    const tracker = await sharedModule('tracker.mjs')
    let parsed = JSON.parse(raw)
    const pull = requestedPull
      || /\/pull\/\d+(?:[/?#]|$)/.test(String(parsed?.url || ''))
      || String(parsed?.state || '').toUpperCase() === 'MERGED'
    if (!requestedPull && pull) {
      raw = output(await read('gh', [
        'pr', 'view', String(number), '--repo', repo,
        '--json', pullFields,
      ], cwd), 'gh pr view')
      parsed = JSON.parse(raw)
    }
    const issue = viewIssue(withIssueNumber(tracker.normalizeIssue(parsed), parsed))
    if (Array.isArray(parsed?.subIssues?.nodes)) {
      issue.subIssues = parsed.subIssues.nodes.map(node => ({
        key: String(node.number),
        title: String(node.title || ''),
        state: String(node.state || 'OPEN').toLowerCase(),
        url: String(node.url || ''),
      }))
    }
    return {
      ok: true,
      issue: pull ? { ...issue, isPullRequest: true } : issue,
      value: { issue: pull ? { ...issue, isPullRequest: true } : issue },
    }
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
    const comments = raw.slice(0, pageSize).map(comment => ({
        id: String(comment.id || ''),
        body: String(comment.body || ''),
        author: { login: String(comment.user?.login || ''), ...(comment.user?.avatar_url ? { avatarUrl: comment.user.avatar_url } : {}) },
      }))
    return {
      comments,
      nodes: comments,
      page,
      pageSize,
      hasMore: raw.length > pageSize,
      pageInfo: {
        hasNextPage: raw.length > pageSize,
        endCursor: String(page * pageSize + comments.length),
      },
    }
  }

  async function chain(payload) {
    const language = payload?.lang === 'en' ? 'en' : 'zh'
    return {
      ok: true,
      backendId: backendIdOf(service),
      chain: [],
      resolved: {},
      snapshot: chainSnapshot(service, language),
      backendChain: null,
      fullChain: [],
      fullSnapshot: chainSnapshot(service, language),
      chainSource: 'background',
    }
  }

  async function detect(payload) {
    let repository = null
    let cwd = ''
    if (String(payload?.cwd || '').trim()) {
      const project = await target(payload.cwd)
      repository = repositoryRef(project.repo)
      cwd = project.cwd
    }
    return { ok: true, ...detectionResult(service, repository, cwd) }
  }

  async function selection() {
    const settings = service.getSettings()
    const selected = {
      ...selectionOf(service),
      ...(settings?.repo ? { ref: repositoryRef(settings.repo) } : {}),
    }
    return {
      ok: true,
      selection: selected,
      rev: 1,
    }
  }

  async function registry() {
    const backendId = backendIdOf(service)
    return {
      ok: true,
      modules: [{
        id: backendId,
        label: backendId === 'github' ? 'GitHub' : backendId,
        status: backendId === 'github' ? 'ready' : 'preview',
        capabilities: {
          pullRequests: backendId === 'github',
          versionControl: backendId === 'github',
          skills: backendId === 'github',
        },
      }],
      selection: selectionOf(service),
    }
  }

  async function issuesPage(payload) {
    const { repo, cwd } = await target(payload?.cwd)
    const state = String(payload?.state || '').toLowerCase()
    const labels = [...new Set((Array.isArray(payload?.labels) ? payload.labels : []).filter(label => typeof label === 'string').map(label => label.trim()).filter(Boolean))]
    const limit = Number.isInteger(payload?.limit) && payload.limit > 0 ? Math.min(payload.limit, 200) : 50
    const cursor = typeof payload?.cursor === 'string' ? payload.cursor.trim() : ''
    const states = state === 'open' ? ['OPEN'] : state === 'closed' ? ['CLOSED'] : ['OPEN', 'CLOSED']
    const queries = await githubModule('queries.js')
    // The shared listPage query defines ordering, filters and cursor semantics.
    // DSH also needs the native parent edge so paged child rows retain their relationship.
    const baseQuery = labels.length ? queries.LIST_PAGE_QUERY_WITH_LABELS : queries.LIST_PAGE_QUERY
    const needle = `nodes{ ${queries.PAGE_ISSUE_FRAGMENT} }`
    if (!baseQuery.includes(needle)) throw new Error('GitHub page query shape changed')
    const query = baseQuery.replace(needle, `nodes{ ${queries.PAGE_ISSUE_FRAGMENT} parent{number} }`)
    const [owner, name] = repo.split('/')
    const args = ['api', 'graphql', '-f', `query=${query}`, '-F', `owner=${owner}`, '-F', `name=${name}`, '-F', `first=${limit}`, '-F', `after=${cursor}`]
    for (const item of states) args.push('-F', `states[]=${item}`)
    for (const label of labels) args.push('-F', `labels[]=${label}`)
    const data = JSON.parse(output(await read('gh', args, cwd), 'gh api graphql'))
    if (data?.errors) throw new Error(`GitHub page query failed: ${JSON.stringify(data.errors).slice(0, 400)}`)
    const connection = data?.data?.repository?.issues
    if (!Array.isArray(connection?.nodes) || !Number.isSafeInteger(connection.totalCount) || connection.totalCount < 0) {
      throw new Error('GitHub page response is incomplete')
    }
    const nextCursor = connection.pageInfo?.hasNextPage === true ? connection.pageInfo.endCursor : null
    if (connection.pageInfo?.hasNextPage === true && (typeof nextCursor !== 'string' || !nextCursor)) {
      throw new Error('GitHub page response has no next cursor')
    }
    const tracker = await sharedModule('tracker.mjs')
    const items = connection.nodes.map(row => viewIssue(withIssueNumber(tracker.normalizeIssue(row), row)))
    return {
      ok: true,
      items,
      total: connection.totalCount,
      nextCursor,
    }
  }

  async function mapTickets(payload) {
    const snapshotValue = await snapshot(payload)
    const key = String(payload?.key || '')
    const map = (snapshotValue.maps || []).find(item => String(item.key || item.number || '') === key)
    if (!map) return { ok: false, error: { kind: 'notFound', message: `map #${key} was not found` } }
    const items = Array.isArray(map.tickets) ? map.tickets : []
    return {
      ok: true,
      items,
      stats: map.grouping || null,
      total: items.length,
      fetched: items.length,
      capped: false,
      missing: 0,
    }
  }

  async function listLabels(payload) {
    const { repo, cwd } = await target(payload?.cwd)
    const raw = JSON.parse(output(await read('gh', [
      'label', 'list', '--repo', repo, '--limit', '1000',
      '--json', 'name,color,description',
    ], cwd), 'gh label list'))
    return {
      ok: true,
      data: raw.map(label => ({
        name: String(label.name || ''),
        color: String(label.color || ''),
        description: String(label.description || ''),
      })),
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
    ['refresh', snapshot],
    ['detect', detect],
    ['chain', chain],
    ['selection', selection],
    ['bindings', async () => ({ ok: true, bindings: [] })],
    ['registry', registry],
    ['cwd', async payload => ({ ok: true, cwd: (await target(payload?.cwd, { github: false })).cwd })],
    ['probe', async () => ({ ok: true, changed: true, at: Date.now() })],
    ['issuesPage', issuesPage],
    ['mapTickets', mapTickets],
    ['listLabels', listLabels],
    ['setupLayout', async payload => {
      await service.updateSettings({ layout: String(payload?.layout || '') })
      return { ok: true }
    }],
    ['openFolder', async () => ({ ok: false, error: { kind: 'unsupported', message: 'Use the DSH workspace actions to open folders' } })],
    ['openPath', async () => ({ ok: false, error: { kind: 'unsupported', message: 'Open paths through DSH' } })],
    ['logExport', async () => ({ ok: true, dir: '' })],
    ['logClear', async () => ({ ok: true })],
    ['namingPlan', async () => ({ ok: true, plans: [] })],
    ['namingResult', async () => ({ ok: true })],
    ['handoffLatest', async () => ({ ok: false, file: null })],
    ['handoffResolve', async () => ({ ok: false, file: null })],
    ['focus', async () => ({ ok: true })],
    ['issueDetail', issueDetail],
    ['issueComments', issueComments],
    ['issueAction', issueAction],
    ['contextRequest', contextRequest],
    ['gitRead', gitRead],
    ['gitStatus', payload => versionControl.gitStatus(payload)],
    ['gitDiff', payload => versionControl.gitDiff(payload)],
    ['gitLog', payload => versionControl.gitLog(payload)],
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
