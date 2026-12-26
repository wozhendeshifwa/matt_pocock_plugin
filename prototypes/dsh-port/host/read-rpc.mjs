import { lstat, readdir, realpath, mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { createVersionControlAdapter } from './version-control.mjs'
import { VENDOR_SKILL_NAMES, SUPPLEMENTAL_SKILL_NAMES } from './skill-catalog.mjs'
import { commentWindow, parseCommentPage, firstCommentPage } from './github-comments.mjs'
import { dshSkillText } from './skill-invocation.mjs'
import { recordHandoffDraft } from './handoff-tool.mjs'
import { readContextPressure } from './context-pressure.mjs'

export const READ_RPC_ROUTE = '/api/dsws'
const DSH_SKILLS = [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES]

// Keep defaults and eligibility in the shared catalog. Older DSH clients used
// review/full for map mode, before scope and interaction became separate.
function promptOptions(payload) {
  const values = payload?.values
  const mode = payload?.mode ?? values?.mode
  const executionScope = payload?.executionScope ?? values?.executionScope
  if (mode != null && !['review', 'interactive', 'full', 'autonomous'].includes(mode)) throw new Error('unknown prompt mode')
  if (executionScope != null && !['stage', 'workflow'].includes(executionScope)) throw new Error('unknown execution scope')
  return {
    host: 'dsh',
    language: (payload?.language ?? values?.language) === 'en' ? 'en' : 'zh',
    mode: mode === 'review' ? 'interactive' : mode === 'full' ? 'autonomous' : mode,
    executionScope,
  }
}

const RPC_ID = /^[A-Za-z0-9_-]{1,128}$/
const ENDPOINT = /^(boardCache|snapshot|refresh|detect|chain|selection|bindings|registry|cwd|probe|issuesPage|mapTickets|listLabels|setupLayout|openFolder|openPath|logExport|logClear|namingPlan|namingResult|handoffLatest|handoffResolve|focus|issueDetail|issueComments|issueAction|contextRequest|gitRead|gitStatus|gitDiff|gitLog|skillsList|skillsGet|skill\.readDoc|status|settingsGet|settingsUpdate|initPublish|writeRequest|writeConfirm|refreshSkills|factoryRead|factoryWrite|handoffDraft)$/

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

async function registeredDirectory(workspace) {
  const root = workspace?.path
  if (typeof root !== 'string' || !path.isAbsolute(root)) return null
  try {
    return await realpath(root)
  } catch {
    return null
  }
}

function samePath(left, right) {
  const normalize = value => {
    const text = path.resolve(String(value))
    return /^[A-Za-z]:/.test(text) ? text.toLowerCase() : text
  }
  return normalize(left) === normalize(right)
}

// The panel sends a timestamp prefix while the document is being written.
// Match directory entries, never resolve a client-supplied name as a path.
async function handoffFile(cwd, name = '') {
  if (typeof name !== 'string' || name === '*') return null
  const prefix = name.endsWith('*') ? name.slice(0, -1) : ''
  const scratch = path.join(cwd, '.scratch')
  const directory = path.join(scratch, 'handoff')
  let latest = null
  try {
    // Reject symlinks and junctions in either component before listing files.
    if (!(await lstat(scratch)).isDirectory() || !(await lstat(directory)).isDirectory()) return null
    for (const file of await readdir(directory)) {
      if (!/\.md$/i.test(file) || /[\\\x00-\x1f]/.test(file)) continue
      if (prefix ? !file.startsWith(prefix) : name && file !== name) continue
      const info = await lstat(path.join(directory, file))
      if (!info.isFile() || !info.size) continue
      if (!latest || info.mtimeMs > latest.mtimeMs ||
          (info.mtimeMs === latest.mtimeMs && file > latest.file)) {
        latest = { file, mtimeMs: info.mtimeMs }
      }
    }
    return latest?.file ?? null
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  }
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

function chainSnapshot(steps) {
  const firstNotDone = steps.findIndex(step => step.status !== 'done')
  return {
    steps,
    currentIndex: firstNotDone < 0 ? null : firstNotDone,
    doneCount: steps.filter(step => step.status === 'done').length,
    applicableCount: steps.length,
    totalCount: steps.length,
    chainState: firstNotDone < 0 ? 'allDone' : steps[firstNotDone].status === 'pending' ? 'pending' : 'hasCurrent',
    version: 'dsh-v1',
  }
}

function checkStep(id, status, label, desc) {
  return { id, status, show: { label, desc } }
}

function fieldCounts(issues) {
  const counts = { present: 0, empty: 0, missing: 0 }
  const fields = ['author', 'assignees', 'labels', 'milestone', 'customFields', 'reason', 'blockedBy', 'comments', 'closedAt']
  for (const issue of issues) for (const field of fields) {
    const value = issue[field]
    if (value === undefined) counts.missing++
    else if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) counts.empty++
    else counts.present++
  }
  return counts
}

function backendStep(service, language) {
  const backendId = backendIdOf(service)
  return checkStep('backend', backendId === 'github' ? 'done' : 'fail',
    language === 'en' ? 'Tracker backend' : '任务源后端',
    backendId === 'github'
      ? (language === 'en' ? 'GitHub selected' : '已选择 GitHub')
      : (language === 'en' ? `Configured backend: ${backendId}` : `当前后端：${backendId}`))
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

export function createReadRpc({ ctx, run, logger, service, lifetime } = {}) {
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
    const allowed = await Promise.all((Array.isArray(workspaces) ? workspaces : []).map(registeredDirectory))
    if (!allowed.some(candidate => candidate && samePath(candidate, directory))) {
      throw new Error('cwd is not a registered Workspace')
    }
    if (!github) return { repo: null, cwd: directory }
    const remote = parseGithubRemote(output(await read('git', ['config', '--get', 'remote.origin.url'], directory), 'git config'))
    return { repo: remote, cwd: directory }
  }

  const versionControl = createVersionControlAdapter({ ctx, logger, target, lifetime })

  async function handoff(payload, name) {
    const { cwd } = await target(payload.cwd, { github: false })
    return { ok: true, file: await handoffFile(cwd, name) }
  }

  async function factory(payload, write) {
    const allowed = ['sessionId', 'workspaceId', 'expectedWorkspace', 'expectedBinding', ...(write ? ['command'] : ['revisionOnly','verifyTarget','knowledge'])]
    if (Object.keys(payload).some(key => !allowed.includes(key))) {
      throw new Error('Unexpected factory argument')
    }
    const { sessionId, workspaceId, expectedWorkspace, command } = payload
    const { boundFactoryOperation } = await sharedModule('v4/host.mjs')
    const registered = ctx.get('workspaceRegistry')?.list?.()
    const root = await verifyBinding(sessionId, workspaceId, expectedWorkspace, registered)
    const snapshot = await boundFactoryOperation(root, write, payload, async () => {
      await verifyBinding(sessionId, workspaceId, expectedWorkspace, ctx.get('workspaceRegistry')?.list?.())
    })
    if (write || payload.revisionOnly || payload.knowledge !== undefined) return snapshot
    // This is session telemetry, never part of the persisted factory document.
    return { ...snapshot, contextPressure: await readContextPressure(ctx, sessionId) }
  }

  async function verifyBinding(sessionId, workspaceId, expectedWorkspace, registered) {
    // The client checks the active tab. The registry independently supplies
    // Session membership and the only path eligible for project storage.
    if (!Array.isArray(registered) || typeof sessionId !== 'string' || !sessionId.trim() ||
        typeof workspaceId !== 'string' || !workspaceId.trim() ||
        typeof expectedWorkspace !== 'string' || !path.isAbsolute(expectedWorkspace)) {
      throw new Error('Missing Session or Workspace identity')
    }
    const matches = registered.filter(item => String(item?.workspaceId || item?.id || '') === workspaceId)
    // Count aliases too, but never turn a selected link into an eligible root.
    const roots = await Promise.all(registered.map(registeredDirectory))
    const paths = registered.filter((_, index) => roots[index] && samePath(roots[index], expectedWorkspace))
    const owners = registered.filter(item => Array.isArray(item?.sessionIds) && item.sessionIds.includes(sessionId))
    if (matches.length !== 1 || paths.length !== 1 || owners.length !== 1 ||
        matches[0] !== paths[0] || matches[0] !== owners[0]) throw new Error('Session or Workspace unavailable or changed')
    const session = ctx.get('agents')?.get?.(sessionId)?.session ?? ctx.get('sessions')?.get?.(sessionId)
    const header = session?.header
    if (header?.id !== sessionId || !header.cwd || !samePath(header.cwd, expectedWorkspace)) {
      throw new Error('Session or Workspace directory changed')
    }
    return matches[0].path
  }

  // Record a candidate digest only. The server tool must independently check
  // a subsequent owner submission, identity and the exact message contents.
  async function handoffDraft(payload) {
    const { sessionId, workspaceId, expectedWorkspace, text } = payload
    if (Object.keys(payload).some(k => !['sessionId', 'workspaceId', 'expectedWorkspace', 'text'].includes(k)) ||
        typeof text !== 'string' || Buffer.byteLength(text) > 65536) throw new Error('Unexpected handoff draft')
    await verifyBinding(sessionId, workspaceId, expectedWorkspace, ctx.get('workspaceRegistry')?.list?.())
    return recordHandoffDraft(ctx, sessionId, text)
  }

  const boards = new Map()
  async function board(method, payload) {
    const peek = method === 'peek'
    if (!payload?.cwd || backendIdOf(service) !== 'github') return peek ? null : snapshot(payload)
    const { cwd, repo } = await target(payload.cwd)
    const key = createHash('sha256').update(JSON.stringify([cwd, repo])).digest('hex')
    if (!boards.has(key)) {
      const directory = path.join(homedir(), '.dsh', 'cache', 'mattskillsdeck', key)
      try { await mkdir(directory, {recursive:true, mode:0o700}) }
      catch { return peek ? null : snapshot(payload) }
      const { createProjectSnapshotCache } = await sharedModule('board-cache.mjs')
      if (!boards.has(key)) boards.set(key, createProjectSnapshotCache({
        directory, workspaceRoot: cwd,
        async identity() {
          const gh = process.env.GH_CONFIG_DIR || (process.env.APPDATA
            ? path.join(process.env.APPDATA, 'GitHub CLI') : path.join(homedir(), '.config', 'gh'))
          const digest = createHash('sha256').update(JSON.stringify([key, backendIdOf(service),
            process.env.GH_TOKEN, process.env.GITHUB_TOKEN, process.env.GH_HOST, gh]))
          for (const file of ['hosts.yml', 'config.yml']) {
            try { digest.update(await readFile(path.join(gh, file))) }
            catch (error) { if (error.code !== 'ENOENT') throw error }
          }
          return digest.digest('hex')
        },
        async call(_, args) {
          const value = await snapshot(args)
          if (value.repo !== repo) throw new Error('GitHub repository changed during sync')
          return { ok: true, value }
        },
      }))
    }
    const cache = boards.get(key)
    const reply = peek ? await cache.peek() : await cache.read(method, { cwd })
    return reply?.value || null
  }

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
        capabilities: { pullRequests: true, versionControl: true, skills: true, ...fieldCounts([]) },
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
    const [issueResult, pullResult] = await Promise.all([
      read('gh', [
      'issue', 'list', '--repo', repo, '--state', 'all', '--limit', '200',
      '--json', 'number,title,state,body,url,labels,assignees,author,createdAt,updatedAt,closedAt,parent,blockedBy',
      ], cwd),
      read('gh', [
      'pr', 'list', '--repo', repo, '--state', 'all', '--limit', '100',
      '--json', 'number,title,state,body,url,labels,assignees,author,createdAt,updatedAt,closedAt,mergedAt',
      ], cwd),
    ])
    const rawIssues = JSON.parse(output(issueResult, 'gh issue list'))
    const rawPulls = JSON.parse(output(pullResult, 'gh pr list'))
    const tracker = await sharedModule('tracker.mjs')
    const map = await sharedModule('map.mjs')
    const normalizedIssues = rawIssues.map(issue => withIssueNumber(tracker.normalizeIssue(issue), issue))
    const counts = await countsPromise
    const partial = counts.ok !== true || counts.data.total !== normalizedIssues.length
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
      // Only a complete repository snapshot can prove this reverse index
      // contains every child. Later pages can still contribute parent edges.
      issue.childrenRead = partial
        ? { state: 'partial', total: null }
        : { state: 'complete', total: issue.children.length }
    }
    const issueByKey = new Map(normalizedIssues.map(issue => [issue.key, issue]))
    const normalizedPulls = rawPulls.map(pull => ({
      ...withIssueNumber(tracker.normalizeIssue(pull), pull),
      isPullRequest: true,
    }))
    const pullRequests = normalizedPulls.map(viewIssue)
    const maps = []
    const domainMaps = []
    const mapTicketKeys = new Set()
    const mapIssues = normalizedIssues.filter(candidate => candidate.type === 'map')
    const issueByNumber = new Map(rawIssues.map(issue => [Number(issue.number), issue]))
    const { syncMaps } = await sharedModule('board-cache.mjs')
    const details = await syncMaps(mapIssues.map(issue => issueByNumber.get(Number(issue.key))), rawIssues, async changed => {
      const rows = await mapLimit(changed, 3, issue => read('gh', [
        'issue', 'view', String(issue.number), '--repo', repo,
        '--json', 'number,title,state,stateReason,body,url,labels,assignees,author,comments,createdAt,updatedAt,closedAt,subIssues',
      ], cwd))
      return { ok: true, issues: Object.fromEntries(rows.map((row, i) =>
        ['m' + i, JSON.parse(output(row, 'gh issue view'))])) }
    })
    for (let mapIndex = 0; mapIndex < mapIssues.length; mapIndex += 1) {
      const issue = mapIssues[mapIndex]
      const rawMap = details.issues['m' + mapIndex]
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
      domainMaps.push({ ...issue, tickets })
      const viewTickets = tickets.map(ticket => ({
        number: Number(ticket.key),
        state: String(ticket.state).toUpperCase(),
        claimedBy: ticket.assignees?.[0]?.login || '',
        blockedBy: (ticket.blockedBy || []).map(blocker => Number(blocker.key)).filter(Number.isSafeInteger),
      }))
      const grouping = map.groupTickets(viewTickets)
      maps.push({
        ...viewIssue(issue),
        ...parsed,
        number: Number(issue.number || issue.key),
        tickets: tickets.map((ticket, index) => ({
          ...viewIssue(ticket),
          claimedBy: viewTickets[index].claimedBy,
          blockedBy: viewTickets[index].blockedBy,
          level: grouping.levelOf[viewTickets[index].number],
        })),
        grouping,
        stats: grouping,
      })
    }
    const standaloneIssues = normalizedIssues.filter(issue => issue.type !== 'map' && !mapTicketKeys.has(issue.key))
    const deck = tracker.deriveDeck({ maps: domainMaps, issues: standaloneIssues })
    deck.partial = partial
    if (counts.ok === true) deck.counts = counts.data
    else logger?.warn?.('github-counts-unavailable', { kind: counts.error?.kind || 'unknown' })
    const issues = normalizedIssues.map(viewIssue).concat(pullRequests)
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
        ...fieldCounts(issues),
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
    issue.comments = firstCommentPage(parsed.comments, issue.comments)
      ?? await loadComments(repo, cwd, number, commentWindow({ after: null }))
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

  async function loadComments(repo, cwd, number, window) {
    const { page, pageSize } = window
    const path = `repos/${repo}/issues/${number}/comments?per_page=${pageSize}&page=${page}`
    const response = output(await read('gh', ['api', '--method', 'GET', '--include', path], cwd), 'gh api comments')
    const { normalizeIssue } = await sharedModule('tracker.mjs')
    return parseCommentPage(response, window, rows => normalizeIssue({ number, comments: rows }).comments)
  }

  async function issueComments(payload) {
    const { repo, cwd } = await target(payload?.cwd)
    const number = Number(payload?.number)
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error('issue number is required')
    const window = commentWindow(payload)
    const { nodes, pageInfo } = await loadComments(repo, cwd, number, window)
    return { ok: true, nodes, pageInfo, ...window, comments: nodes, hasMore: pageInfo.hasNextPage }
  }

  async function chain(payload) {
    const language = payload?.lang === 'en' ? 'en' : 'zh'
    const en = language === 'en'
    const steps = [backendStep(service, language)]
    let project = null
    try { project = await target(payload?.cwd, { github: false }) } catch (error) {
      steps.push(checkStep('workspace', 'fail', en ? 'Workspace' : '工作区', String(error.message)))
    }
    if (project) {
      steps.push(checkStep('workspace', 'done', en ? 'Workspace' : '工作区', project.cwd))
      try {
        const config = await read('git', ['config', '--get', 'remote.origin.url'], project.cwd)
        if (config.exitCode === 1 && !config.stderr?.trim()) {
          throw Error(en ? 'No origin remote. Link a GitHub repository in this workspace, then recheck.'
            : '未找到远端 origin。请先在此工作区关联 GitHub 仓库，再点“重新检查”。')
        }
        const remote = parseGithubRemote(output(config, 'git config'))
        steps.push(checkStep('gh:remote', 'done', en ? 'GitHub repository' : 'GitHub 仓库', remote))
        project.repo = remote
      } catch (error) {
        steps.push(checkStep('gh:remote', 'fail', en ? 'GitHub repository' : 'GitHub 仓库', String(error.message)))
      }
      try {
        output(await read('gh', ['--version'], project.cwd), 'gh --version')
        steps.push(checkStep('gh:cli', 'done', en ? 'GitHub CLI' : 'GitHub CLI', en ? 'Available' : '已安装'))
      } catch (error) {
        steps.push(checkStep('gh:cli', 'fail', en ? 'GitHub CLI' : 'GitHub CLI', String(error.message)))
      }
      if (steps.some(step => step.id === 'gh:cli' && step.status === 'done')) {
        try {
          output(await read('gh', ['auth', 'status'], project.cwd), 'gh auth status')
          steps.push(checkStep('gh:authed', 'done', en ? 'GitHub sign-in' : 'GitHub 登录', en ? 'Signed in' : '已登录'))
        } catch (error) {
          const detail = String(error.message)
          const unauthenticated = /not logged in|authentication failed|gh auth login|no accounts/i.test(detail)
          steps.push(checkStep('gh:authed', unauthenticated ? 'fail' : 'pending',
            en ? 'GitHub sign-in' : 'GitHub 登录', detail))
        }
      } else {
        steps.push(checkStep('gh:authed', 'pending', en ? 'GitHub sign-in' : 'GitHub 登录', en ? 'CLI unavailable' : 'CLI 不可用'))
      }
      if (project.repo && steps.some(step => step.id === 'gh:authed' && step.status === 'done')) {
        try {
          output(await read('gh', ['api', `repos/${project.repo}`], project.cwd), 'gh api')
          steps.push(checkStep('gh:repoAccess', 'done', en ? 'Repository access' : '仓库访问', project.repo))
        } catch (error) {
          steps.push(checkStep('gh:repoAccess', 'pending', en ? 'Repository access' : '仓库访问', String(error.message)))
        }
      } else {
        steps.push(checkStep('gh:repoAccess', 'pending', en ? 'Repository access' : '仓库访问', !project.repo ? (en ? 'Waiting for a repository' : '等待关联仓库') : (en ? 'Sign-in unverified' : '登录尚未验证')))
      }
    }
    try {
      const skills = await service.skillCatalog.summary()
      steps.push(checkStep('skills', skills.complete ? 'done' : 'fail', en ? 'Skills catalog' : '技能目录',
        skills.complete ? (en ? `${skills.counts.available} available` : `可用 ${skills.counts.available} 项`)
          : (en ? `${skills.missing.length} missing` : `缺少 ${skills.missing.length} 项`)))
    } catch (error) {
      steps.push(checkStep('skills', 'pending', en ? 'Skills catalog' : '技能目录', String(error.message)))
    }
    const fullSnapshot = chainSnapshot(steps)
    return {
      ok: true,
      backendId: backendIdOf(service),
      chain: [],
      resolved: {},
      snapshot: fullSnapshot,
      backendChain: null,
      fullChain: [],
      fullSnapshot,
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
    const page = await sharedModule('issue-page.mjs')
    return page.listIssuePage({ repo, cwd, state: payload?.state, labels: payload?.labels, limit: payload?.limit, cursor: payload?.cursor, run: read })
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
    if (id==='skill') {
      const skill = payload?.values?.skill
      if (typeof skill!=='string' || !DSH_SKILLS.includes(skill.replace(/^[$/]/,''))) throw Error('unknown skill')
    }
    const options = promptOptions(payload)
    return dshSkillText(requests.contextRequest(id, { ...payload?.values, ...options }, options.language), DSH_SKILLS)
  }

  async function issueAction(payload) {
    await target(payload?.cwd, { github: false })
    const actions = await sharedModule('issue-actions.mjs')
    const request = actions.issueActionRequest(payload?.issue || {}, payload?.url || payload?.issue?.url || '', promptOptions(payload))
    return { ...request, goal: dshSkillText(request.goal, DSH_SKILLS), text: dshSkillText(request.text, DSH_SKILLS) }
  }

  async function gitRead(payload, signal) {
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
    const result = await run('git', argv, { cwd, signal })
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

  async function loadSkill(payload, options) {
    const name = payload?.name
    if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error('invalid skill name')
    try {
      const result = await service.skillCatalog.list()
      const candidate = result.candidates.find(item => item.name === name)
      if (!candidate) return null
      const loaded = await service.skillCatalog.get(candidate, options)
      if (loaded) return loaded
    } catch (error) {
      // A file can disappear after discovery. Other filesystem errors are
      // retryable, and must not expose the path in the response or RPC log.
      if (error?.code === 'ENOENT') return null
    }
    throw new Error('skill could not be loaded')
  }

  async function skillsGet(payload) {
    const loaded = await loadSkill(payload)
    if (!loaded) throw new Error('skill not found')
    return {
      name: loaded.name,
      description: loaded.description,
      source: loaded.source,
      provider: loaded.provider,
      metadata: loaded.metadata,
      content: loaded.content,
    }
  }

  // The shared detail dialog reads { ok, md } inside the transport envelope.
  // Never send catalog locators or claim this session executed the skill.
  async function readSkillDoc(payload) {
    const skill = await loadSkill(payload, { includeTranslation: true })
    if (!skill?.content) return { ok: false, missing: true }
    const label = skill.source === 'custom' ? '本机补充技能' : '随包参考'
    const notice = `${label} · 当前会话是否加载此技能尚未核实。\n\n---\n\n`
    return {
      ok: true,
      source: { kind: skill.source, actualLoad: 'unknown' },
      md: notice + skill.content,
      mdZh: skill.contentZh ? notice + skill.contentZh : null,
    }
  }

  const handlers = new Map([
    ['boardCache', payload => board('peek', payload)],
    ['snapshot', payload => board('snapshot', payload)],
    ['refresh', payload => board('refresh', payload)],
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
    ['handoffLatest', payload => handoff(payload)],
    ['handoffResolve', payload => handoff(payload, payload.name)],
    ['focus', async () => ({ ok: true })],
    ['issueDetail', issueDetail],
    ['issueComments', issueComments],
    ['issueAction', issueAction],
    ['contextRequest', contextRequest],
    ['handoffDraft', handoffDraft],
    ['factoryRead', payload => factory(payload, false)],
    ['factoryWrite', payload => factory(payload, true)],
    ['gitRead', gitRead],
    ['gitStatus', versionControl.gitStatus],
    ['gitDiff', versionControl.gitDiff],
    ['gitLog', versionControl.gitLog],
    ['skillsList', skillsList],
    ['skillsGet', skillsGet],
    ['skill.readDoc', readSkillDoc],
    ['status', () => service.status()],
    ['settingsGet', () => service.getSettings()],
    ['settingsUpdate', (payload, signal) => service.updateSettings(payload?.patch, { signal })],
    ['initPublish', (payload,signal) => service.initPublish(payload,signal)],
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
      const invoke = () => handlers.get(endpoint)(call.payload || {}, request.signal)
      if (['initPublish', 'writeConfirm', 'settingsUpdate'].includes(endpoint)) {
        const finishes = []
        try {
          for (const cache of boards.values()) finishes.push(await cache.beginMutation())
          return envelope(rpcId, { ok: true, value: await invoke() })
        } finally { await Promise.allSettled(finishes.map(finish => finish())) }
      }
      return envelope(rpcId, { ok: true, value: await invoke() })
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
