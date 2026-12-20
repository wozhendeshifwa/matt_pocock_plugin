import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createKnowledgeView } from './knowledge-view.mjs'
import { matchesText } from './knowledge-actions.mjs'

const require = createRequire(new URL('../../../prototypes/upstream-port/package.json', import.meta.url))
const { JSDOM } = require('jsdom')
const React = require('react')
const { act } = React
const revision = 'd'.repeat(64)
const sensor = { id: 'sensor', name: 'Sensor', definition: 'Measures <img src="bad">.',
  file: 'Glossary.md', line: 7, avoid: ['Probe'], related: ['storage'] }
const storage = { id: 'storage', number: '0014', title: 'Storage rules', status: 'superseded', date: '2026-12-01',
  summary: 'Preserve the raw reading.', body: 'Private decision text', file: 'docs/adr/0014-storage.md',
  line: 1, related: ['sensor'] }
const documents = { revision, warnings: [], terms: [sensor,
  { ...sensor, id: 'agent', name: 'Agent', definition: 'Collects data', line: 12, avoid: [], related: [] }],
  adrs: [storage, { ...storage, number: '0015', id: 'relay', title: 'Relay', status: 'accepted',
    body: 'Standalone decision', file: 'docs/adr/0015-relay.md', related: [] }] }
const changes = { revision, basis: 'HEAD 123456789abc', warnings: [], changes: [
  { file: storage.file, kind: 'modified', truncated: true, lines: [
    { kind: 'remove', text: 'Old line' }, { kind: 'add', text: '<script>new line</script>' }] },
  { file: 'docs/adr/old.md', kind: 'deleted', truncated: false, lines: [{ kind: 'remove', text: 'Retired' }] },
] }
const reviews = { revision: 4, head: 'a'.repeat(40), total: 3,
  maps: [{ map: '42', title: 'Telemetry' }, { map: '85', title: 'Tracking' }],
  reviews: [
    { map: '42', criterion: 'accept', actor: 'Reviewer', revision: 4, head: 'a'.repeat(40), current: true,
      result: 'pass', finding: 'updated', detail: 'New term added', proof: 'domain: updated | New term added' },
    { map: '85', criterion: 'trace', actor: 'Reader', revision: 2, head: 'b'.repeat(40), current: false,
      result: 'fail', finding: 'missing', detail: '', proof: 'Older report' },
    { map: '85', criterion: 'invalid', revision: 1, head: 'c'.repeat(40), current: false, unverified: true,
      result: 'pass', finding: 'missing', detail: '', proof: 'Discarded' },
  ] }

async function mount(t, { host = 'codex', project = 'project-A', board, ...props } = {}) {
  const dom = new JSDOM('<main></main>', { url: 'https://local.invalid', pretendToBeVisual: true })
  const { window } = dom, { document } = window
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = require('react-dom/client').createRoot(document.querySelector('main'))
  t.after(async () => {
    await act(() => root.unmount())
    window.close()
    for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) delete globalThis[key]
  })
  const View = createKnowledgeView(React)
  const reads = [], fills = [], visits = [], forbidden = []
  const identity = host === 'dsh'
    ? { sessionId: 'current', workspaceId: 'workspace', workspacePath: project, cwd: project }
    : { threadId: 'current', projectId: 'project', projectRoot: project, cwd: project }
  const port = {
    canPrefill: true,
    knowledge(resource) { reads.push(resource); return { documents, changes, reviews }[resource] },
    captureTarget: () => identity,
    prefill(text, target) { fills.push({ text, target }); return { status: 'requested' } },
    write() { forbidden.push('write') }, send() { forbidden.push('send') },
  }
  t.after(() => assert.deepEqual(forbidden, []))
  const current = { factory: { port, project, host }, active: true, language: 'zh', visit: tab => visits.push(tab),
    bridge: { subscribe: () => () => {}, snapshot: () => board }, ...props }
  const render = updates => act(async () => {
    Object.assign(current, updates)
    root.render(React.createElement(View, current))
  })
  await render()
  const find = selector => document.querySelector(selector)
  const all = selector => [...document.querySelectorAll(selector)]
  const button = title => all('button').find(item => item.textContent === title)
  const click = title => act(async () => {
    const element = button(title)
    assert.ok(element, 'Missing button ' + title)
    element.click()
  })
  const change = (selector, value) => act(() => {
    const element = find(selector)
    assert.ok(element, selector)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value)
    element.dispatchEvent(new window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  return { port, identity, reads, fills, visits, render, click, change, find, all, button,
    text: () => document.body.textContent, preview: () => find('textarea[readonly]').value }
}

test('ADR numbers tolerate spaces and zero padding without matching other decisions', () => {
  for (const q of ['ADR-14', 'adr #14', 'ＡＤＲ ００１４']) assert.equal(matchesText(storage, q), true)
  assert.equal(matchesText(storage, 'ADR-1'), false)
})

test('browse bilingual definitions and decisions, search aliases or body, then follow links both ways', async t => {
  const ui = await mount(t)
  assert.deepEqual(ui.reads, ['documents'])
  assert.match(ui.text(), /避免混用 · Probe/)
  assert.match(ui.text(), /Glossary.md · L7/)
  assert.equal(ui.find('img'), null)
  await ui.change('input[type=search]', 'pRoBe')
  assert.equal(ui.all('article').length, 1)
  await ui.click('ADR-0014 · Storage rules · 已被取代')
  assert.match(ui.text(), /勿作为当前已采纳的约束/)
  assert.equal(ui.find('pre').textContent, storage.body)
  await ui.click('Sensor')
  assert.equal(ui.button('Sensor').getAttribute('aria-expanded'), 'true')
  await ui.click('‹ 返回上一条')
  await ui.click('‹ 返回上一条')
  assert.equal(ui.find('input[type=search]').value, 'pRoBe')
  await ui.render({ language: 'en' })
  await ui.click('Decisions')
  assert.match(ui.all('article')[0].textContent, /ADR-0015 · Relay/)
  assert.equal(ui.find('pre').textContent, 'Standalone decision')
  await ui.change('[aria-label="Search knowledge"]', 'Private decision')
  assert.equal(ui.all('article').length, 1)
  await ui.change('[aria-label="Decision status"]', 'accepted')
  assert.match(ui.text(), /No matching entries/)
  await ui.change('[aria-label="Search knowledge"]', '')
  assert.match(ui.text(), /ADR-0015 · Relay/)
  assert.doesNotMatch(ui.text(), /Storage rules/)
  assert.deepEqual(ui.reads, ['documents'])
})

test('filter by the bound issue and require a fresh board reference before navigating back', async t => {
  const calls = []
  let valid = false
  const board = {
    available: true,
    knowledgeRows: () => [{ id: '42@bound', number: 42, map: true, title: 'Device', text: 'Sensor and ADR-14' }],
    visitReference(id) { calls.push(id); return valid },
  }
  const ui = await mount(t, { board, request: { issue: '42@bound' } })
  assert.equal(ui.all('article').length, 1)
  await ui.click('决策记录')
  assert.equal(ui.all('article').length, 1)
  await ui.click('地图 #42 · Device')
  assert.match(ui.find('[role=alert]').textContent, /看板已变化/)
  assert.deepEqual(ui.visits, [])
  valid = true
  await ui.click('地图 #42 · Device')
  assert.deepEqual(ui.visits, ['board'])
  assert.deepEqual(calls, ['42@bound', '42@bound'])
  await ui.render({ request: { issue: '42@foreign' } })
  assert.equal(ui.all('article').length, 0)
  assert.match(ui.text(), /当前工单不可用/)
  await ui.click('查看全部')
  assert.equal(ui.all('article').length, 2)
})

test('an inactive or unbound panel never reads, an empty project is neutral, and malformed data fails closed', async t => {
  const ui = await mount(t, { project: '' })
  assert.deepEqual(ui.reads, [])
  assert.match(ui.find('[role=alert]').textContent, /绑定/)
  const snapshots = [{ revision, terms: [], adrs: [], warnings: [] },
    { revision, terms: [{ name: 'partial' }], adrs: [] },
    { revision, terms: [], adrs: [{ ...storage, status: 'untrusted' }] },
    { revision: 0, reviews: [] }]
  ui.port.knowledge = () => snapshots.shift()
  await ui.render({ active: false, factory: { port: ui.port, project: 'A', host: 'codex' } })
  assert.equal(snapshots.length, 4)
  await ui.render({ active: true })
  assert.match(ui.text(), /无需创建空文档/)
  for (const action of ['刷新', '刷新', '审查']) {
    await ui.click(action)
    assert.ok(ui.find('[role=alert]'), action)
    assert.equal(ui.all('article').length, 0)
  }
  ui.port.knowledge = resource => { ui.reads.push(resource); throw Error('sensitive absolute path') }
  await ui.render({ request: { page: '../../private' } })
  assert.ok(ui.reads.every(resource => ['documents', 'changes', 'reviews'].includes(resource)))
  assert.doesNotMatch(ui.text(), /sensitive absolute path/)
})

test('a delayed response and a failed refresh cannot restore entries from a previous read', async t => {
  const ui = await mount(t)
  const old = Promise.withResolvers()
  ui.port.knowledge = () => old.promise
  await ui.click('刷新')
  assert.ok(ui.find('[role=status]'))
  assert.doesNotMatch(ui.text(), /Sensor/)
  const next = { ...ui.port, knowledge: () => ({ ...documents, terms: [documents.terms[1]] }) }
  await ui.render({ factory: { project: 'B', host: 'codex', port: next } })
  await act(async () => old.resolve(documents))
  assert.match(ui.text(), /Collects data/)
  assert.doesNotMatch(ui.text(), /Sensor/)
  next.knowledge = () => { throw Error('secret') }
  await ui.click('刷新')
  assert.ok(ui.find('[role=alert]'))
  assert.doesNotMatch(ui.text(), /Collects data|secret/)
  assert.equal(ui.button('AI 维护').disabled, true)
})

test('show escaped changes and truncation, skip deleted targets and open the current file', async t => {
  const ui = await mount(t)
  await ui.click('变更')
  assert.match(ui.text(), /HEAD 123456789abc/)
  assert.deepEqual(ui.all('.dk-line').map(row => row.textContent), ['−Old line', '+<script>new line</script>'])
  assert.equal(ui.find('script'), null)
  assert.match(ui.text(), /仅展示部分差异/)
  await ui.click('docs/adr/old.md删除')
  assert.equal(ui.all('article')[1].querySelector('.dk-link'), null)
  await ui.click('查看当前内容')
  assert.equal(ui.find('input[type=search]').value, storage.file)
  assert.equal(ui.all('article').length, 1)
  assert.equal(ui.find('pre').textContent, storage.body)
  assert.deepEqual(ui.reads, ['documents', 'changes', 'documents'])
})

test('reviews honor the incoming map, separate history from current evidence and link to comparison', async t => {
  const ui = await mount(t, { language: 'en' })
  await ui.render({ request: { page: 'reviews', map: 85 } })
  assert.equal(ui.find('[aria-label="Reviews by map"]').value, '85')
  assert.match(ui.text(), /Older report/)
  assert.match(ui.text(), /Historical record only/)
  assert.match(ui.text(), /No separate finding/)
  assert.match(ui.text(), /History · Unverified/)
  assert.doesNotMatch(ui.text(), /History · Pass/)
  assert.doesNotMatch(ui.text(), /New term added/)
  await ui.change('select', '42')
  assert.match(ui.text(), /Current · Pass/)
  assert.match(ui.text(), /domain: updated/)
  assert.doesNotMatch(ui.text(), /Older report/)
  await ui.click('Compare workspace changes')
  assert.match(ui.text(), /View current entries/)
  await ui.render({ request: { page: 'reviews', map: 'unknown' } })
  assert.match(ui.text(), /No matching reviews/)
  assert.equal(ui.all('article').length, 0)
})

test('Codex prefill is explicit, text equals the visible preview and the receipt survives leaving the editor', async t => {
  const board = { available: true, knowledgeRows: () => [
    { id: '99', number: 99, title: 'Sensor board', text: 'private ticket context' },
  ] }
  const ui = await mount(t, { board })
  await ui.click('请 AI 核对这条记录')
  const preview = ui.preview()
  assert.match(preview, /^\$domain-modeling/)
  assert.match(preview, /禁止修改任何文件/)
  assert.doesNotMatch(preview, /仅在授权内按需更新/)
  assert.match(preview, /"file":"Glossary.md","line":7,"name":"Sensor"/)
  assert.doesNotMatch(preview, /private ticket context|Sensor board|img src/)
  assert.deepEqual(ui.fills, [])
  await ui.click('填入当前聊天')
  assert.deepEqual(ui.reads, ['documents', 'documents'])
  assert.deepEqual(ui.fills, [{ text: preview, target: ui.identity }])
  assert.match(ui.find('[role=status]').textContent, /已请求填入，未发送/)
  await ui.click('返回文档')
  assert.equal(ui.button('请 AI 核对这条记录').disabled, true)
  await ui.click('继续草稿')
  assert.equal(ui.preview(), preview)
  assert.equal(ui.button('填入当前聊天').disabled, true)
  await ui.click('清除本页草稿')
  assert.equal(ui.fills.length, 1)
  assert.ok(ui.button('AI 维护'))
})

test('DSH maintenance requires a concrete edit request, keeps local notes and never sends', async t => {
  const ui = await mount(t, { host: 'dsh', language: 'en' })
  ui.port.prefill = (text, target) => { ui.fills.push({ text, target }); return { status: 'filled' } }
  await ui.click('AI review')
  assert.match(ui.preview(), /^\/domain-modeling/)
  for (const task of ['revise', 'merge', 'retire']) {
    await ui.change('select', task)
    await ui.change('textarea:not([readonly])', '   ')
    assert.equal(ui.button('Fill current chat').disabled, true)
  }
  await ui.change('textarea:not([readonly])', 'Retire ADR-0014 in favor of ADR-0015.')
  await ui.click('Back to documents')
  await ui.click('Resume draft')
  const preview = ui.preview()
  assert.match(preview, /Retire ADR-0014 in favor of ADR-0015/)
  assert.match(preview, /deprecate superseded or invalid ADRs/)
  assert.match(preview, /move non-domain details elsewhere/)
  assert.match(preview, /No code or ticket edits/)
  assert.deepEqual(ui.fills, [])
  await ui.click('Fill current chat')
  assert.deepEqual(ui.fills, [{ text: preview, target: ui.identity }])
  assert.match(ui.find('[role=status]').textContent, /Draft filled\. Not sent/)
})

test('missing draft permission, an unbound chat and changed documents block prefill', async t => {
  const ui = await mount(t)
  ui.port.canPrefill = false
  await ui.click('AI 维护')
  assert.equal(ui.button('填入当前聊天').disabled, true)
  assert.match(ui.text(), /复制预览/)
  assert.ok(ui.preview())
  await ui.click('清除本页草稿')
  ui.port.canPrefill = true
  ui.port.captureTarget = () => null
  await ui.click('AI 维护')
  await ui.click('填入当前聊天')
  assert.match(ui.find('[role=alert]').textContent, /绑定|聊天|会话/)
  await ui.click('清除本页草稿')
  ui.port.captureTarget = () => ui.identity
  await ui.click('AI 维护')
  ui.port.knowledge = () => ({ ...documents, revision: 'changed' })
  await ui.click('填入当前聊天')
  assert.match(ui.find('[role=alert]').textContent, /文档已经变化/)
  assert.deepEqual(ui.fills, [])
})

for (const [host, field] of [['codex', 'threadId'], ['dsh', 'sessionId']]) {
  test(host + ' pins the original conversation even when switching chats in the same project', async t => {
    const ui = await mount(t, { host })
    await ui.click('AI 维护')
    await ui.change('textarea:not([readonly])', '保留在原聊天')
    const preview = ui.preview()
    await ui.click('返回文档')
    ui.port.captureTarget = () => ({ ...ui.identity, [field]: 'different-conversation' })
    await ui.click('继续草稿')
    await ui.click('填入当前聊天')
    assert.ok(ui.find('[role=alert]'))
    assert.equal(ui.preview(), preview)
    assert.deepEqual(ui.fills, [])
    ui.port.captureTarget = () => ({ ...ui.identity })
    await ui.click('填入当前聊天')
    assert.deepEqual(ui.fills, [{ text: preview, target: ui.identity }])
  })
}

test('hide the panel during revalidation to invalidate pending work, even after a rapid double click', async t => {
  const ui = await mount(t)
  await ui.click('AI 维护')
  const pending = Promise.withResolvers()
  ui.port.knowledge = resource => { ui.reads.push(resource); return pending.promise }
  await act(async () => {
    const fill = ui.button('填入当前聊天')
    fill.click()
    fill.click()
  })
  assert.deepEqual(ui.reads, ['documents', 'documents'])
  assert.equal(ui.button('正在核对…').disabled, true)
  assert.equal(ui.find('select').disabled, true)
  await ui.render({ active: false })
  await act(async () => pending.resolve(documents))
  assert.deepEqual(ui.fills, [])
})

test('a missing receipt locks the same draft across navigation and never triggers an automatic retry', async t => {
  const ui = await mount(t)
  ui.port.prefill = text => { ui.fills.push(text); return { status: 'unknown' } }
  await ui.click('AI 维护')
  await ui.click('填入当前聊天')
  assert.match(ui.find('[role=alert]').textContent, /结果未知.*勿重复填入/)
  await ui.click('返回文档')
  await ui.click('继续草稿')
  assert.equal(ui.button('填入当前聊天').disabled, true)
  assert.equal(ui.fills.length, 1)
  await ui.change('textarea:not([readonly])', '列出证据')
  assert.equal(ui.button('填入当前聊天').disabled, false)
  assert.equal(ui.fills.length, 1)
})
