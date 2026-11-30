import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'

const client = await readFile(new URL('dist/client.js', import.meta.url), 'utf8')
const row = (number, title, state, extra = {}) => ({ key: String(number), number, title, state, type: 'issue', labels: [], assignees: [], blockedBy: [], effortId: '', url: `https://github.com/owner/repo/issues/${number}`, ...extra })
const ordinary = row(2, 'Closed ordinary', 'CLOSED', { labels: [{ name: 'bug' }] })
const open = row(1, 'Open ordinary', 'OPEN')
const child = row(3, 'Closed child', 'CLOSED', { parentKey: '4' })
const specChild = row(7, 'Completed spec child', 'CLOSED', { parentKey: '8' })
const spec = row(8, 'Completed spec', 'CLOSED', { parentKey: '4', labels: [{ name: 'spec' }], children: [specChild], childrenRead: { state: 'complete', total: 1 } })
const map = row(4, 'Closed map', 'CLOSED', { type: 'map', labels: [{ name: 'wayfinder:map' }], tickets: [child, spec, specChild] })
const snapshot = { ok: true, workspaceRoot: '/fixture', repoRoot: '/fixture', repository: { backend: 'github', refId: 'owner/repo', name: 'owner/repo', url: 'https://github.com/owner/repo' }, repo: { owner: 'owner', name: 'repo' }, selection: { backendId: 'github' }, backendModules: [{ id: 'github' }], issues: [open, ordinary], maps: [map], labels: [{ name: 'bug', color: 'ff0000' }], deck: { stats: {}, counts: { open: 1, closed: 5, total: 6 } } }
let currentSnapshot = snapshot
let currentPageItems = [map, child, ordinary, spec, specChild]
const dom = new JSDOM('<main id="root"></main>', { url: 'https://fixture.invalid', runScripts: 'outside-only', pretendToBeVisual: true })
const w = dom.window
w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
const session = { id: 'history', cwd: '/fixture' }
const sessions = { current: session.id, byId: { history: session }, items: [session] }
let pageCalls = 0
let refreshCalls = 0
w.eval(client)
const dispose = w.MattSkillsCodex.mount(w.document.getElementById('root'), {
  sessions: { list: { getSnapshot: () => sessions, subscribe: () => () => {} }, get: () => session },
  connection: { rpc: { async call(_channel, _endpoint, request) {
    if (request.method === 'refresh') { refreshCalls += 1; return { ok: true, value: currentSnapshot } }
    if (request.method === 'snapshot') return { ok: true, value: currentSnapshot }
    if (request.method === 'cwd') return { ok: true, value: { cwd: '/fixture', workspaceRoot: '/fixture' } }
    if (request.method === 'issuesPage') {
      pageCalls += 1
      const labels = request.payload?.labels || []
      const items = labels.length ? currentPageItems.filter(item => item.labels.some(label => labels.includes(label.name))) : currentPageItems
      return { ok: true, value: { ok: true, items, total: items.length, nextCursor: null } }
    }
    return { ok: true, value: { ok: false } }
  } } },
}, { sessionId: 'history', session, useSessions: selector => typeof selector === 'function' ? selector(sessions) : sessions })
const until = async check => { for (let i = 0; i < 150; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)) } assert.fail('UI timeout: ' + w.document.body.textContent.slice(-900)) }
const visibleRows = number => [...w.document.querySelectorAll('[role="button"]')].filter(el => el.getAttribute('aria-label')?.startsWith(`#${number} `))
try {
  await until(() => w.document.querySelector('details summary')?.textContent.includes('已关闭 5（已加载 1）'))
  assert.equal(pageCalls, 0, 'closed history stays lazy before opening the fold')
  assert.equal(visibleRows(4).length, 0)
  assert.equal(visibleRows(3).length, 0)
  assert.equal(visibleRows(8).length, 0)
  assert.equal(visibleRows(7).length, 0)
  w.document.querySelector('details summary').click()
  await until(() => pageCalls === 1 && visibleRows(4).length === 1 && visibleRows(8).length === 1)
  assert.equal(visibleRows(3).length, 0, 'map child remains under its parent')
  assert.equal(visibleRows(7).length, 0, 'spec child remains under its parent')
  assert.equal(visibleRows(2).length, 1, 'snapshot row and page row do not duplicate')
  assert.match(w.document.querySelector('details summary').textContent, /已加载 3/)
  w.document.querySelector('details summary').click()
  await until(() => w.document.querySelector('details')?.open === false)
  assert.match(w.document.querySelector('details summary').textContent, /已加载 3/, 'loaded count remains accurate after collapsing')
  const bugChip = () => [...w.document.querySelectorAll('.dsws-chip')].find(el => el.textContent === 'bug')
  bugChip().click()
  await until(() => w.document.querySelector('details summary')?.textContent.includes('已关闭 ?（已加载 1）'))
  w.document.querySelector('details summary').click()
  await until(() => pageCalls === 2)
  assert.match(w.document.querySelector('details summary').textContent, /已关闭 1（已加载 1）/)
  w.document.querySelector('details summary').click()
  assert.equal(visibleRows(4).length, 0, 'filtered fold excludes unrelated closed maps')
  bugChip().click()
  await until(() => w.document.querySelector('details summary')?.textContent.includes('已关闭 5（已加载 3）'))
  currentSnapshot = { ...snapshot, maps: [], deck: { stats: {}, counts: { open: 1, closed: 2, total: 3 } } }
  currentPageItems = [row(9, 'New closed Issue', 'CLOSED'), ordinary]
  w.document.querySelector('[data-head-refresh]').click()
  await until(() => refreshCalls >= 1 && w.document.querySelector('details summary')?.textContent.includes('已关闭 2'))
  assert.equal(visibleRows(4).length, 0, 'refresh drops old historical pages')
  w.document.querySelector('details summary').click()
  await until(() => pageCalls >= 3 && visibleRows(9).length === 1)
  assert.equal(visibleRows(4).length, 0)
  console.log('PASS closed parent rows and hidden children after lazy paging')
} finally {
  dispose()
  w.close()
}

// The fold must remain reachable even when the initial snapshot has no
// standalone closed Issue at all.
const emptyDom = new JSDOM('<main id="root"></main>', { url: 'https://fixture.invalid', runScripts: 'outside-only', pretendToBeVisual: true })
const window2 = emptyDom.window
window2.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
window2.eval(client)
const session2 = { id: 'only-map-history', cwd: '/fixture' }
const sessions2 = { current: session2.id, byId: { [session2.id]: session2 }, items: [session2] }
const mapOnly = { ...map, tickets: [child] }
const onlyMapSnapshot = { ...snapshot, issues: [open], maps: [mapOnly], deck: { stats: {}, counts: { open: 1, closed: 2, total: 3 } } }
let onlyMapCalls = 0
let onlySnapshotCalls = 0
const dispose2 = window2.MattSkillsCodex.mount(window2.document.getElementById('root'), {
  sessions: { list: { getSnapshot: () => sessions2, subscribe: () => () => {} }, get: () => session2 },
  connection: { rpc: { async call(_channel, _endpoint, request) {
    if (['snapshot', 'refresh'].includes(request.method)) { onlySnapshotCalls += 1; return { ok: true, value: onlyMapSnapshot } }
    if (request.method === 'cwd') return { ok: true, value: { cwd: '/fixture', workspaceRoot: '/fixture' } }
    if (request.method === 'issuesPage') { onlyMapCalls += 1; assert.deepEqual(Array.from(request.payload.labels), ['bug']); return { ok: true, value: { ok: true, items: [{ ...child, labels: [{ name: 'bug' }] }], total: 1, nextCursor: null } } }
    return { ok: true, value: { ok: false } }
  } } },
}, { sessionId: session2.id, session: session2, useSessions: selector => typeof selector === 'function' ? selector(sessions2) : sessions2 })
try {
  await until(() => window2.document.querySelector('details summary')?.textContent.includes('已关闭 2（已加载 0）'))
  await until(() => onlySnapshotCalls >= 3)
  const bug = [...window2.document.querySelectorAll('.dsws-chip')].find(el => el.textContent === 'bug')
  bug.click()
  await until(() => window2.document.querySelector('details summary'))
  assert.equal(onlyMapCalls, 0)
  window2.document.querySelector('details summary').click()
  await until(() => onlyMapCalls === 1)
  assert.equal([...window2.document.querySelectorAll('[role="button"]')].some(el => el.getAttribute('aria-label')?.startsWith('#3 ')), false)
  assert.match(window2.document.querySelector('details summary').textContent, /已加载 0/)
  assert.equal([...window2.document.querySelectorAll('[role="button"]')].some(el => el.getAttribute('aria-label')?.startsWith('#4 ')), false)
} finally {
  dispose2()
  window2.close()
}
