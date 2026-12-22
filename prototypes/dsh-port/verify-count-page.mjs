import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildDshPackage } from './build.mjs'

const cwd = await mkdtemp(path.join(os.tmpdir(), 'msd-count-page-'))
const extractRoot = await mkdtemp(path.join(os.tmpdir(), 'msd-packed-rpc-'))
let registration
let closedTotal = 3
let failCounts = false
let failPage = false
let staleCursor = false
const mapLabel = [{ name: 'wayfinder:map', color: '5319e7' }]
const rows = [
  { number: 5, title: 'Open map', state: 'OPEN', body: '## Destination\nShip', labels: mapLabel, createdAt: '2026-11-01T00:00:00Z' },
  { number: 4, title: 'Closed map', state: 'CLOSED', body: '## Destination\nDone', labels: mapLabel, createdAt: '2026-10-04T00:00:00Z' },
  { number: 3, title: 'Closed child', state: 'CLOSED', body: 'Child', labels: [{ name: 'bug', color: 'ff0000' }],
    repository: { nameWithOwner: 'owner/repo' }, parent: { number: 4, repository: { nameWithOwner: 'owner/repo' } }, createdAt: '2026-10-03T00:00:00Z' },
  { number: 2, title: 'Closed issue', state: 'CLOSED', body: 'Issue', labels: [{ name: 'bug', color: 'ff0000' }], createdAt: '2026-10-02T00:00:00Z' },
  { number: 1, title: 'Open issue', state: 'OPEN', body: 'Issue', labels: [], createdAt: '2026-10-01T00:00:00Z' },
].map(row => ({ url: `https://github.com/owner/repo/issues/${row.number}`, assignees: [], ...row }))
const pull = { number: 9, title: 'PR', state: 'CLOSED', body: 'PR', url: 'https://github.com/owner/repo/pull/9', labels: [], assignees: [], mergedAt: '2026-11-01T00:00:00Z' }

async function run(command, args) {
  if (command === 'git') return { exitCode: 0, stdout: 'https://github.com/owner/repo.git\n' }
  if (args[0] === 'issue' && args[1] === 'list') return { exitCode: 0, stdout: JSON.stringify(rows) }
  if (args[0] === 'pr' && args[1] === 'list') return { exitCode: 0, stdout: JSON.stringify([pull]) }
  if (args[0] === 'issue' && args[1] === 'view') {
    const row = rows.find(item => item.number === Number(args[2]))
    return { exitCode: 0, stdout: JSON.stringify({ ...row, subIssues: { nodes: row.number === 4 ? [{ number: 3 }] : [] } }) }
  }
  if (args[0] === 'api' && args[1] === 'graphql') {
    const query = args.find(arg => arg.startsWith('query=')) || ''
    if (query.includes('openIssues:')) {
      if (failCounts) return { exitCode: 1, stderr: 'network unavailable' }
      const bug = args.includes('labels[]=bug')
      return { exitCode: 0, stdout: JSON.stringify({ data: { repository: { openIssues: { totalCount: bug ? 0 : 2 }, closedIssues: { totalCount: bug ? 2 : closedTotal } } } }) }
    }
    if (failPage) return { exitCode: 1, stderr: 'network unavailable' }
    const closed = args.includes('states[]=CLOSED') && !args.includes('states[]=OPEN')
    const bug = args.includes('labels[]=bug')
    const selected = rows.filter(row => (!closed || row.state === 'CLOSED') && (!bug || row.labels.some(label => label.name === 'bug')))
    const after = args.find(arg => arg.startsWith('after='))?.slice(6) || ''
    if (staleCursor && after) return { exitCode: 0, stdout: JSON.stringify({ errors: [{ message: 'The cursor provided is invalid' }] }) }
    const first = Number(args.find(arg => arg.startsWith('first='))?.slice(6) || 50)
    const start = after === 'page-one' ? 1 : 0
    return { exitCode: 0, stdout: JSON.stringify({ data: { repository: { issues: { totalCount: selected.length, nodes: selected.slice(start, start + first), pageInfo: { hasNextPage: start + first < selected.length, endCursor: 'page-one' } } } } }) }
  }
  throw new Error(`unexpected command ${command} ${args.join(' ')}`)
}

try {
  const built = await buildDshPackage()
  const unpack = spawnSync('tar', ['-xzf', built.artifactPath, '-C', extractRoot], { encoding: 'utf8', windowsHide: true })
  assert.equal(unpack.status, 0, `could not unpack DSH tarball: ${unpack.stderr || unpack.error?.message || ''}`)
  const { createReadRpc } = await import(pathToFileURL(path.join(extractRoot, 'package', 'host', 'read-rpc.mjs')).href)
  createReadRpc({
    ctx: { get(name) {
      if (name === 'workspaceRegistry') return { list: () => [{ path: cwd }] }
      if (name === 'connection') return { fetch: { register(value) { registration = value; return () => {} } } }
      if (name === 'subprocess') return { spawn() {}, resolveExecutable: async command => command }
      if (name === 'timer') return { timeout: () => ({ cancel() {} }) }
      return undefined
    } },
    run,
    service: { getSettings: () => ({ backend: 'github' }) },
  })
  async function rpc(method, payload = {}) {
    const response = await registration.fetch(new Request('http://local/api/dsws', { method: 'POST', body: JSON.stringify({ type: 'client-request', rpcId: 'count-page', method: 'dsws', payload: { method, payload: { cwd, ...payload } } }) }))
    return (await response.json()).result
  }

  // #143: all repository Issues, including maps and children, contribute to counts; PRs do not.
  const snapshot = await rpc('snapshot')
  assert.equal(snapshot.ok, true)
  assert.deepEqual(snapshot.value.deck.counts, { open: 2, closed: 3, total: 5 })
  assert.equal(snapshot.value.deck.partial, false)
  assert.deepEqual(
    snapshot.value.issues.filter(issue => !issue.isPullRequest).map(issue => issue.number),
    [5, 4, 3, 2, 1],
    'the shared Issue pool must include maps and map children',
  )
  // #143: closed history is paged across ordinary Issues, maps and children.
  const first = await rpc('wf.issuesPage', { state: 'closed', limit: 1 })
  assert.equal(first.ok, true)
  assert.deepEqual(first.value.items.map(issue => issue.number), [4])
  assert.equal(first.value.total, 3)
  assert.equal(first.value.nextCursor, 'page-one')
  const second = await rpc('wf.issuesPage', { state: 'closed', limit: 1, cursor: first.value.nextCursor })
  assert.deepEqual(second.value.items.map(issue => issue.number), [3])
  assert.equal(second.value.items[0].parentKey, '4')
  assert.equal(second.value.items[0].parentStatus, 'local')
  assert.equal(second.value.total, 3)
  const filtered = await rpc('wf.issuesPage', { state: 'closed', labels: ['bug'], limit: 10 })
  assert.deepEqual(filtered.value.items.map(issue => issue.number), [3, 2])
  assert.equal(filtered.value.total, 2)
  assert.equal(filtered.value.nextCursor, null)
  assert.equal(filtered.value.items.some(issue => issue.isPullRequest), false)
  const allFiltered = await rpc('wf.issuesPage', { state: 'all', labels: ['bug'], limit: 10 })
  assert.deepEqual(allFiltered.value.items.map(issue => issue.number), [3, 2])
  assert.equal(allFiltered.value.total, 2)
  staleCursor = true
  const stale = await rpc('wf.issuesPage', { state: 'closed', limit: 1, cursor: 'expired' })
  assert.equal(stale.value.ok, false)
  assert.match(stale.value.error.kind, /^(not-found|parse)$/)
  staleCursor = false
  rows.unshift({ number: 6, title: 'New closed issue', state: 'CLOSED', body: 'New', labels: [], createdAt: '2026-11-02T00:00:00Z', url: 'https://github.com/owner/repo/issues/6', assignees: [] })
  closedTotal = 4
  const refreshed = await rpc('wf.refresh')
  assert.deepEqual(refreshed.value.deck.counts, { open: 2, closed: 4, total: 6 })
  const refreshedPage = await rpc('wf.issuesPage', { state: 'closed', limit: 1 })
  assert.deepEqual(refreshedPage.value.items.map(issue => issue.number), [6])
  assert.equal(refreshedPage.value.total, 4)
  failCounts = true
  const degraded = await rpc('snapshot')
  assert.equal(degraded.ok, true)
  assert.equal(degraded.value.deck.partial, true)
  assert.equal(degraded.value.deck.counts, undefined)
  failPage = true
  const failedPage = await rpc('wf.issuesPage', { state: 'closed' })
  assert.equal(failedPage.value.ok, false)
  assert.match(failedPage.value.error.message, /network unavailable/)
  console.log('PASS DSH full-repository counts, history paging, filters, refresh and failures')
} finally {
  await rm(cwd, { recursive: true, force: true })
  await rm(extractRoot, { recursive: true, force: true })
}
