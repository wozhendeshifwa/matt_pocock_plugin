import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'

const client = await readFile(new URL('dist/client.js', import.meta.url), 'utf8')
const row = (number, title, state, extra = {}) => ({ key: String(number), number, title, state, type: 'issue', labels: [], assignees: [], blockedBy: [], effortId: '', url: `https://github.com/owner/repo/issues/${number}`, ...extra })
const ordinary = row(2, 'Closed ordinary', 'CLOSED')
const open = row(1, 'Open ordinary', 'OPEN')
const child = row(3, 'Closed child', 'CLOSED', { parentKey: '4' })
const specChild = row(7, 'Completed spec child', 'CLOSED', { parentKey: '8' })
const spec = row(8, 'Completed spec', 'CLOSED', { parentKey: '4', labels: [{ name: 'spec' }], children: [specChild], childrenRead: { state: 'complete', total: 1 } })
const map = row(4, 'Closed map', 'CLOSED', { type: 'map', labels: [{ name: 'wayfinder:map' }], tickets: [child, spec, specChild] })
const snapshot = { ok: true, workspaceRoot: '/fixture', repoRoot: '/fixture', repository: { backend: 'github', refId: 'owner/repo', name: 'owner/repo', url: 'https://github.com/owner/repo' }, repo: { owner: 'owner', name: 'repo' }, selection: { backendId: 'github' }, backendModules: [{ id: 'github' }], issues: [open, ordinary], maps: [map], labels: [], deck: { stats: {}, counts: { open: 1, closed: 5, total: 6 } } }
const dom = new JSDOM('<main id="root"></main>', { url: 'https://fixture.invalid', runScripts: 'outside-only', pretendToBeVisual: true })
const w = dom.window
w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
const session = { id: 'history', cwd: '/fixture' }
const sessions = { current: session.id, byId: { history: session }, items: [session] }
let pageCalls = 0
w.eval(client)
const dispose = w.MattSkillsCodex.mount(w.document.getElementById('root'), {
  sessions: { list: { getSnapshot: () => sessions, subscribe: () => () => {} }, get: () => session },
  connection: { rpc: { async call(_channel, _endpoint, request) {
    if (['snapshot', 'refresh'].includes(request.method)) return { ok: true, value: snapshot }
    if (request.method === 'cwd') return { ok: true, value: { cwd: '/fixture', workspaceRoot: '/fixture' } }
    if (request.method === 'issuesPage') {
      pageCalls += 1
      return { ok: true, value: { ok: true, items: [map, child, ordinary, spec, specChild], total: 5, nextCursor: null } }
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
  await until(() => pageCalls === 1 && visibleRows(4).length === 1 && visibleRows(3).length === 1 && visibleRows(8).length === 1 && visibleRows(7).length === 1)
  assert.equal(visibleRows(2).length, 1, 'snapshot row and page row do not duplicate')
  assert.match(w.document.querySelector('details summary').textContent, /已加载 5/)
  w.document.querySelector('details summary').click()
  await until(() => w.document.querySelector('details')?.open === false)
  assert.match(w.document.querySelector('details summary').textContent, /已加载 5/, 'loaded count remains accurate after collapsing')
  console.log('PASS closed maps, map children and completed spec children appear once after lazy paging')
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
const dispose2 = window2.MattSkillsCodex.mount(window2.document.getElementById('root'), {
  sessions: { list: { getSnapshot: () => sessions2, subscribe: () => () => {} }, get: () => session2 },
  connection: { rpc: { async call(_channel, _endpoint, request) {
    if (['snapshot', 'refresh'].includes(request.method)) return { ok: true, value: onlyMapSnapshot }
    if (request.method === 'cwd') return { ok: true, value: { cwd: '/fixture', workspaceRoot: '/fixture' } }
    if (request.method === 'issuesPage') { onlyMapCalls += 1; return { ok: true, value: { ok: true, items: [mapOnly, child], total: 2, nextCursor: null } } }
    return { ok: true, value: { ok: false } }
  } } },
}, { sessionId: session2.id, session: session2, useSessions: selector => typeof selector === 'function' ? selector(sessions2) : sessions2 })
try {
  await until(() => window2.document.querySelector('details summary')?.textContent.includes('已关闭 2（已加载 0）'))
  assert.equal(onlyMapCalls, 0)
  window2.document.querySelector('details summary').click()
  await until(() => onlyMapCalls === 1 && [...window2.document.querySelectorAll('[role="button"]')].some(el => el.getAttribute('aria-label')?.startsWith('#3 ')))
  assert.match(window2.document.querySelector('details summary').textContent, /已加载 2/)
} finally {
  dispose2()
  window2.close()
}
