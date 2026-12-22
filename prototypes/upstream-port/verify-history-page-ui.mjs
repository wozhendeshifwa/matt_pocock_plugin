import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'

const client = await readFile(process.env.MSD_BOARD_CLIENT || new URL('dist/client.js', import.meta.url), 'utf8')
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
const detailOnly = new Map([
  [15, row(15, 'Returned by detail only', 'CLOSED', {
    labels: [{ name: 'spec' }], subIssues: { totalCount: 1, nodes: [row(16, 'Codex child', 'CLOSED')] },
  })],
  [16, row(16, 'Codex child', 'CLOSED', {
    labels: [{ name: 'spec' }], subIssues: [
      { key: '17', title: 'DSH child', state: 'closed' },
      { key: '18', title: 'External child', state: 'open', url: 'https://github.com/other/repo/issues/18' },
      { key: '19', title: 'Mismatched ID', state: 'open', url: 'https://github.com/owner/repo/issues/20' },
      { key: '20', title: 'Same repository', state: 'closed', url: 'https://github.com/Owner/Repo/issues/20' },
    ],
  })],
])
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
    if (request.method === 'mapTickets') return { ok: true, value: { ok: false, error: { kind: 'unsupported', message: 'not available' } } }
    if (request.method === 'issueDetail') {
      const row = currentPageItems.find(item => item.number === Number(request.payload.number)) || detailOnly.get(Number(request.payload.number))
      return { ok: true, value: { ok: true, issue: { ...row, labels: { nodes: row.labels }, body: 'Detail', comments: { nodes: [] } } } }
    }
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
  await until(() => pageCalls === 1 && visibleRows(4).length === 1)
  assert.equal(visibleRows(8).length, 0, 'nested specification starts under the collapsed map')
  assert.equal(visibleRows(3).length, 0, 'map child remains under its parent')
  assert.equal(visibleRows(7).length, 0, 'spec child remains under its parent')
  assert.equal(visibleRows(2).length, 1, 'snapshot row and page row do not duplicate')
  const toggleMap = () => visibleRows(4)[0].closest('[data-board-item]').querySelector('button[aria-expanded]').click()
  toggleMap()
  await until(() => visibleRows(8).length === 1 && visibleRows(3).length === 1)
  assert.equal(visibleRows(7).length, 0, 'the nested specification remains collapsed')
  toggleMap()
  await until(() => visibleRows(8).length === 0)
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
  currentPageItems = [row(9, 'New closed Issue', 'CLOSED', { parentKey: '166' }), ordinary]
  w.document.querySelector('[data-head-refresh]').click()
  await until(() => refreshCalls >= 1 && w.document.querySelector('details summary')?.textContent.includes('已关闭 2'))
  assert.equal(visibleRows(4).length, 0, 'refresh drops old historical pages')
  w.document.querySelector('details summary').click()
  await until(() => pageCalls >= 3 && visibleRows(9).length === 1)
  assert.equal(visibleRows(4).length, 0)
  assert.equal(visibleRows(9)[0].querySelector('[data-spec-owner]')?.textContent, '所属父票 #166',
    'a child remains identifiable before the next page brings its parent into view')
  assert.equal(visibleRows(2)[0].querySelector('[data-spec-owner]'), null)
  // A page may add an edge missing from an older, richer snapshot.
  const owner = row(10, 'Parent from page', 'CLOSED')
  const mapRow = row(11, 'Historical map', 'CLOSED', { type: 'map', labels: [{ name: 'wayfinder:map' }] })
  const extraChild = row(15, 'Returned by detail only', 'CLOSED', { parentKey: '10' })
  const native = row(21, 'Lazy native map', 'CLOSED', { type: 'map', labels: [{ name: 'wayfinder:map' }] })
  const lazyChild = row(22, 'Native map child', 'CLOSED', { parentKey: '21' })
  const nested = row(24, 'Risky nested task', 'CLOSED', { parentKey: '23', dependenciesRead: { state: 'failed' } })
  const changed = row(25, 'Moved to another repo', 'CLOSED', { parentKey: '23' })
  const rich = row(23, 'Snapshot parent', 'CLOSED', {
    labels: [{ name: 'spec' }], children: [nested, changed], childrenRead: { state: 'complete', total: 2 },
  })
  currentSnapshot = { ...currentSnapshot, issues: [open, ordinary, native, rich], maps: [{ ...native, tickets: [] }],
    thinTickets: [lazyChild], deck: { stats: {}, counts: { open: 1, closed: 9, total: 10 } } }
  currentPageItems = [
    { ...owner, subIssues: { totalCount: 2, nodes: [ordinary, extraChild] } },
    { ...ordinary, parentKey: '10' }, mapRow, row(12, 'Map task', 'CLOSED', { parentKey: '11' }),
    native, lazyChild, row(23, rich.title, 'CLOSED'), row(24, nested.title, 'CLOSED', { parentKey: '23' }),
    { ...changed, parentKey: null, parentStatus: 'external', externalParent: 'other/repo#23' },
  ]
  w.document.querySelector('[data-head-refresh]').click()
  await until(() => w.document.querySelector('details summary')?.textContent.includes('已关闭 9'))
  w.document.querySelector('details summary').click()
  await until(() => visibleRows(10).length === 1 && visibleRows(11).length === 1)
  assert.equal(visibleRows(2).length, 0, 'page adds an owner even for a snapshot duplicate')
  assert.equal(visibleRows(12).length, 0, 'historical map is the entry for its paginated task')
  assert.equal(visibleRows(21).length, 1)
  assert.equal(visibleRows(22).length, 0, 'native closed maps do not prefetch tickets until clicked')
  assert.match(visibleRows(25)[0].textContent, /跨仓父票 other\/repo#23/)
  assert.match(visibleRows(23)[0].querySelector('[data-spec-count]').textContent, /spec \?/)
  assert.ok(visibleRows(10)[0].closest('[data-board-section="issues"]'))
  assert.match(visibleRows(10)[0].closest('article').textContent, /已关票/, 'partial page membership alone does not reopen closed work')
  assert.match(visibleRows(10)[0].textContent, /已读取 1 张.*完成数未知/)
  const search = w.document.querySelector('[data-spec-search]')
  search.value = '#24'
  search.dispatchEvent(new w.Event('input', { bubbles: true }))
  await until(() => visibleRows(24).length === 1)
  assert.ok(visibleRows(24)[0].querySelector('[data-dependencies-unknown]'), 'page duplicates retain nested dependency failures')
  search.value = '#2'
  search.dispatchEvent(new w.Event('input', { bubbles: true }))
  await until(() => visibleRows(2).length === 1)
  assert.match(visibleRows(2)[0].textContent, /所属父票 #10/)
  search.value = ''
  search.dispatchEvent(new w.Event('input', { bubbles: true }))
  await until(() => visibleRows(10).length === 1)
  visibleRows(10)[0].click()
  await until(() => w.document.querySelector('[data-spec-children]'))
  assert.ok(w.document.querySelector('[data-spec-children] [role="button"][aria-label^="#2 "]'), 'a folded child is reachable in parent details')
  assert.ok(w.document.querySelector('[data-spec-children] [aria-label^="#15 "]'), 'retain children returned only with detail')
  assert.equal(w.document.querySelectorAll('[data-spec-children] [aria-label^="#2 "]').length, 1)
  // Drill into a spec that has never been in the snapshot or a page.
  // Codex returns a connection, DSH returns an array with string keys.
  w.document.querySelector('[data-spec-children] [aria-label^="#15 "]').click()
  await until(() => w.document.querySelector('[data-spec-children] [aria-label^="#16 "]'))
  w.document.querySelector('[data-spec-children] [aria-label^="#16 "]').click()
  await until(() => w.document.querySelector('[data-spec-children] [aria-label^="#17 "]'))
  assert.match(w.document.querySelector('[data-spec-children]').textContent, /DSH child.*已关闭/)
  assert.ok(w.document.querySelector('[data-spec-children] [aria-label^="#20 "]'))
  assert.ok(!w.document.querySelector('[data-spec-children] [aria-label^="#18 "]'), 'never navigate a foreign child as local')
  assert.ok(!w.document.querySelector('[data-spec-children] [aria-label^="#19 "]'), 'reject conflicting child identity')
  for (const n of [15, 10]) {
    const back = w.document.querySelector('button[aria-label^="返回"]')
    assert.ok(back, 'back from nested detail to #' + n)
    back.click()
    await until(() => w.document.querySelector('[data-spec-children] [aria-label^="#' + (n === 15 ? 16 : 15) + ' "]'))
  }
  w.document.querySelector('button[aria-label="返回列表"]').click()
  await until(() => visibleRows(11).length === 1)
  visibleRows(11)[0].click()
  await until(() => w.document.querySelector('[data-spec-children] [role="button"][aria-label^="#12 "]'))
  assert.match(w.document.querySelector('[data-spec-children]').textContent, /Map task/)
  w.document.querySelector('button[aria-label="返回列表"]').click()
  await until(() => visibleRows(23).length === 1)
  visibleRows(23)[0].click()
  await until(() => w.document.querySelector('[data-spec-children]'))
  assert.match(w.document.querySelector('[data-spec-children]').textContent, /Risky nested task/)
  assert.doesNotMatch(w.document.querySelector('[data-spec-children]').textContent, /Moved to another repo/)
  w.document.querySelector('button[aria-label="返回列表"]').click()
  await until(() => visibleRows(21).length === 1)
  visibleRows(21)[0].click()
  await until(() => w.document.querySelector('[data-history-children]'))
  const history = w.document.querySelector('[data-history-children]')
  assert.match(history.textContent, /已加载 1 张.*总数待核实/)
  const nativeChild = history.querySelector('button[aria-label^="#22 "]')
  assert.ok(nativeChild, 'folded child remains reachable without a mapTickets method')
  nativeChild.click()
  await until(() => w.document.body.textContent.includes('Detail') && !w.document.querySelector('[data-history-children]'))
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
