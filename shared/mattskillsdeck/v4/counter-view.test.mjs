import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readFactory, writeFactory } from './store.mjs'
import { factoryOperation } from './host.mjs'
import { createFactoryView } from './factory-view.mjs'
import { createCounterView } from './counter-view.mjs'

const require = createRequire(new URL('../../../prototypes/upstream-port/package.json', import.meta.url))
const { JSDOM } = require('jsdom')
const React = require('react')
const { act } = React

async function mount(t, host = 'codex', canPrefill = true, scope = 'workflow') {
  const project = await mkdtemp(join(await realpath(tmpdir()), 'msd-counter-view-'))
  const read = () => readFactory(project)
  async function apply(action) {
    const { projectId, revision, head } = await read()
    return writeFactory(project, { projectId, revision, head, requestId: randomUUID(), map: '23', ...action })
  }
  await apply({
    op: 'create', title: '项目看板', strategy: 'parallel', scope, mode: 'interactive',
    criteria: [
      { id: 'ui', text: '待办可见', needs: ['test'], dependsOn: [] },
      { id: 'build', text: '打包', needs: ['test'], dependsOn: ['ui'] },
      { id: 'ship', text: '验收', needs: ['test', 'codex'], dependsOn: ['build'] },
      { id: 'other', text: '无关任务', needs: ['test'], dependsOn: [] },
    ],
  })
  const window = new JSDOM('<main/>', { url: 'https://local.invalid' }).window
  const doc = window.document
  Object.assign(globalThis, { window, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  const root = require('react-dom/client').createRoot(doc.querySelector('main'))
  t.after(async () => {
    await act(() => root.unmount())
    window.close()
    for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) delete globalThis[key]
    await rm(project, { recursive: true, force: true })
  })
  const Factory = createFactoryView(React, {
    counter(React) {
      const Counter = createCounterView(React)
      return props => React.createElement(Counter, { ...props, canPrefill })
    },
  })
  const drafts = []
  let pending
  const port = {
    read() { return pending = read() },
    write(cmd) { return pending = factoryOperation(project, true, cmd) },
    async prefill(text) { drafts.push(text); return { status: 'requested' } },
  }
  async function settle() {
    // Reading a local snapshot may trigger one remote plan verification.
    const first=pending
    await act(async () => { await first?.catch(() => {}) })
    if (pending!==first) await act(async () => { await pending?.catch(() => {}) })
  }
  const get = label => doc.querySelector('[aria-label="' + label + '"]')
  const button = label => [...doc.querySelectorAll('button')].find(e => e.textContent === label) ?? null
  async function click(label) {
    const control = button(label) || get(label)
    assert.ok(control, label)
    assert.ok(!control.disabled, label)
    await act(async () => { control.click() })
    await settle()
  }
  async function change(label, value) {
    const el = get(label)
    assert.ok(el, label)
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
      el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
  }
  const render = language => act(async () => root.render(React.createElement(Factory, { port, host, language, active: true, buildId: 'test' })))
  await render('zh')
  await settle()
  await click('反例与修订')
  return { apply, read, port, drafts, click, change, button, get, doc, render }
}

test('preset checks distinguish a loading flash from a blanket collapse that hides actionable work', async t => {
  const f = await mount(t)
  await f.change('反例模板', 'flash')
  assert.match(f.get('输入与操作').value, /待办.*已完成.*加载.*失败/)
  assert.match(f.get('预期行为').value, /默认折叠.*帧.*搜索/)
  await f.click('登记反例')
  await f.change('反例模板', 'hidden')
  assert.match(f.get('输入与操作').value, /父项缺失.*确认.*移除/)
  assert.match(f.get('预期行为').value, /独立待办.*可见.*搜索/)
  await f.click('登记反例')
  const before = await f.read()
  const run = before.runs[0]
  assert.deepEqual(run.criteria[0].counters.map(c => c.caseId), ['flash', 'hidden'])
  assert.equal(run.status, 'prepared')
  assert.equal(f.drafts.length, 0)
  const expected = f.get('反例草稿 flash').value
  await f.click('填入反例草稿 flash')
  assert.deepEqual(f.drafts, [expected])
  assert.match(expected, /^\$wayfinder/)
  assert.equal(expected.match(/head=/g).length, 1)
  assert.equal(expected.match(/manualProof/g).length, 1)
  assert.ok(expected.length < 1000)
  for (const token of ['cli.mjs', 'status', 'apply', 'verify', 'repair', 'actual', 'proof', 'flash', before.projectId]) {
    assert.ok(expected.includes(token), token)
  }
  assert.match(f.doc.body.textContent, /已请求填入.*未发送/)
  await f.render('en')
  await f.change('Counterexample template', 'flash')
  assert.match(f.get('Input and actions').value, /open and completed.*loading.*failure/i)
  assert.match(f.get('Expected behavior').value, /folded by default.*frame.*search/i)
  await f.change('Counterexample template', 'hidden')
  assert.match(f.get('Input and actions').value, /missing parent.*confirmed.*remov/i)
  assert.match(f.get('Expected behavior').value, /independent.*visible.*search/i)
  assert.deepEqual(await f.read(), before)
})

test('DSH keeps custom inputs as data and presents evidence and repair history in order', async t => {
  const f = await mount(t, 'dsh')
  const literal = 'do-not-inject $wayfinder & <script>1</script>'
  await f.change('输入与操作', literal)
  await f.change('预期行为', '可见任务仍可执行')
  await f.click('登记反例')
  const report = { op: 'counter', criterion: 'ui', caseId: 'custom', actor: 'tester' }
  const failed = await f.apply({ ...report, action: 'verify', actual: '待办任务消失', proof: 'demo.webm 0.1s', result: 'fail' })
  await f.click('刷新')
  await f.click('填入返工草稿 custom')
  assert.match(f.drafts[0], /^\/wayfinder/)
  assert.match(f.drafts[0], /action="repair"/)
  assert.ok(!f.drafts[0].includes(literal))
  assert.equal(f.doc.querySelector('script'), null)
  assert.match(f.doc.body.textContent, /待办任务消失/)
  assert.ok(f.doc.body.textContent.includes(failed.head))
  const fixed = await f.apply({ ...report, action: 'repair', diagnosis: '未核对父项是否存在', fix: '保留缺少父项的独立待办' })
  await f.click('刷新')
  assert.match(f.doc.body.textContent, /未核对父项是否存在.*保留缺少父项的独立待办/)
  await f.click('填入复测草稿 custom')
  assert.match(f.drafts[1], /复测.*1 \/ 2/)
  assert.equal((await f.read()).revision, fixed.revision)
  await f.apply({ ...report, action: 'verify', actual: '待办可见', proof: 'demo2.webm 0.2s', result: 'pass' })
  await f.click('刷新')
  assert.match(f.doc.body.textContent, /demo.webm 0.1s.*保留缺少父项的独立待办.*demo2.webm 0.2s/)
  await f.click('暂停')
  assert.equal(f.button('登记反例').disabled, true)
  assert.equal(f.get('反例草稿 custom'), null)
})

test('a pending revision cannot be cancelled or switched before its receipt', async t => {
  const f = await mount(t)
  await f.click('调整验收条件')
  await f.change('修订验收条件', '独立待办可见')
  await f.click('预览影响')
  const gate = Promise.withResolvers()
  f.port.write = () => gate.promise
  await f.click('确认修订')
  assert.equal(f.get('修订验收条件').disabled, true)
  assert.equal(f.get('选择修订条目').disabled, true)
  assert.equal(f.button('取消修订').disabled, true)
  assert.equal(f.button('刷新').disabled, true)
  await act(async () => gate.reject(new Error('offline')))
  assert.equal(f.get('修订验收条件').value, '独立待办可见')
  await f.click('刷新')
  assert.equal(f.get('选择修订条目').disabled, false)
  assert.equal(f.button('取消修订').disabled, false)
})

test('paused edits show direct changes, transitive rechecks and exact native needs before confirmation', async t => {
  const f = await mount(t)
  await f.change('反例模板', 'flash')
  await f.click('登记反例')
  await f.click('暂停')
  const before = await f.read()
  await f.click('调整验收条件')
  await f.change('修订验收条件', '待办首次加载也可见')
  await f.click('ui DSH')
  await f.click('ui 依赖 other')
  assert.equal(f.button('确认修订'), null)
  await f.click('预览影响')
  const preview = f.get('重验清单').textContent
  assert.match(preview, /直接变更 · ui/)
  assert.match(preview, /待办可见.*待办首次加载也可见/)
  assert.match(preview, /DSH.*flash/)
  assert.match(preview, /连带重验 · build.*连带重验 · ship/)
  assert.doesNotMatch(preview, /连带重验 · other/)
  assert.ok(f.button('确认修订'))
  await f.change('修订验收条件', '待办和未认领任务均可见')
  assert.equal(f.button('确认修订'), null)
  await f.click('预览影响')
  assert.deepEqual(await f.read(), before)
  await f.click('确认修订')
  const saved = await f.read()
  assert.equal(saved.revision, before.revision + 1)
  const [run] = saved.runs
  assert.equal(run.status, 'paused')
  assert.deepEqual(run.events.at(-1).affected, ['ui', 'build', 'ship'])
  assert.deepEqual(run.criteria[0].dependsOn, ['other'])
  assert.deepEqual(run.criteria[0].missing, ['test', 'dsh', 'spec', 'quality', 'counter:flash'])
  assert.equal(run.criteria[0].text, '待办和未认领任务均可见')
  assert.equal(f.drafts.length, 0)
})

test('a revised target can reverse one expectation without removing the other checks or hiding the old definition', async t => {
  const ui = await mount(t)
  for (const template of ['flash', 'hidden']) {
    await ui.change('反例模板', template)
    await ui.click('登记反例')
  }
  const original = (await ui.read()).runs[0].criteria[0].counters[1]
  await ui.click('调整验收条件')
  await ui.change('修订验收条件', '默认隐藏指定待办 A')
  await ui.change('修订反例输入 hidden', '打开带有待办 A 和 B 的看板')
  await ui.change('修订反例预期 hidden', '只隐藏 A')
  await ui.click('预览影响')
  assert.match(ui.get('重验清单').textContent, /复测反例 · flash, hidden/)
  assert.ok(ui.get('重验清单').textContent.includes(original.expected))
  assert.match(ui.get('重验清单').textContent, /只隐藏 A/)
  await ui.change('修订反例预期 hidden', '隐藏 A，保留 B')
  assert.equal(ui.button('确认修订'), null)
  await ui.click('预览影响')
  await ui.click('确认修订')
  const saved = (await ui.read()).runs[0]
  assert.deepEqual(saved.events.at(-1).affected, ['ui', 'build', 'ship'])
  assert.equal(saved.criteria[0].counters[1].expected, '隐藏 A，保留 B')
  assert.ok(ui.doc.body.textContent.includes(original.expected))
  assert.ok(ui.doc.body.textContent.includes('隐藏 A，保留 B'))
  assert.deepEqual(ui.drafts, [])
})

test('refresh cannot confirm a superseded preview and a dependency cycle offers no submit action', async t => {
  const f = await mount(t)
  await f.click('调整验收条件')
  await f.click('ui 依赖 ship')
  await f.click('预览影响')
  assert.equal(f.button('确认修订'), null)
  assert.ok(f.doc.querySelector('[role=alert]'))
  await f.click('ui 依赖 ship')
  await f.change('修订验收条件', '待办可见，实测不闪烁')
  await f.click('预览影响')
  assert.ok(f.button('确认修订'))
  await f.apply({ op: 'pause' })
  await f.click('刷新')
  assert.equal(f.button('确认修订'), null)
  assert.equal(f.get('修订验收条件').value, '待办可见，实测不闪烁')
  await f.click('取消修订')
  const snapshot = await f.read()
  assert.equal(snapshot.revision, 2)
  assert.equal(snapshot.runs[0].status, 'paused')
  assert.equal(snapshot.runs[0].criteria[0].text, '待办可见')
})

test('a missing draft transport still gives a copyable preview without any send or run claim', async t => {
  const f = await mount(t, 'codex', false)
  await f.change('反例模板', 'hidden')
  await f.click('登记反例')
  assert.match(f.doc.body.textContent, /手动复制/)
  assert.equal(f.button('填入反例草稿 hidden').disabled, true)
  assert.equal(f.get('反例草稿 hidden').readOnly, true)
  assert.match(f.get('反例草稿 hidden').value, /caseId="hidden"/)
  assert.equal(f.drafts.length, 0)
  assert.equal((await f.read()).runs[0].status, 'prepared')
})

test('refresh cannot attach an edited counterexample to a revised criterion without rechecking', async t => {
  const f = await mount(t)
  await f.change('反例模板', 'flash')
  const original = f.get('输入与操作').value
  const criteria = (await f.read()).runs[0].events[0].criteria
  const revise = text => f.apply({ op: 'revise', confirmed: true, criteria: [{ ...criteria[0], text }, ...criteria.slice(1)] })
  await revise('新目标')
  await f.click('刷新')
  assert.equal(f.button('登记反例').disabled, true)
  assert.equal(f.get('输入与操作').value, original)
  await f.change('预期行为', '按修订条件核对首帧')
  assert.equal(f.button('登记反例').disabled, true)
  await revise(criteria[0].text)
  await f.click('刷新')
  assert.equal(f.button('登记反例').disabled, true)
  await f.click('已按当前条件重新核对反例')
  assert.equal((await f.read()).runs[0].records.length, 0)
  await f.click('登记反例')
  assert.equal((await f.read()).runs[0].records[0].entry.expected, '按修订条件核对首帧')
  assert.deepEqual(f.drafts, [])
})

test('an accepted map keeps counterexample history without offering a continuation draft', async t => {
  const f = await mount(t)
  const [ui] = (await f.read()).runs[0].events[0].criteria
  await f.apply({ op: 'revise', confirmed: true, criteria: [ui] })
  await f.click('刷新')
  await f.change('反例模板', 'flash')
  await f.click('登记反例')
  const check = { op: 'counter', criterion: 'ui', caseId: 'flash', action: 'verify', actor: 'tester' }
  await f.apply({ ...check, result: 'pass', actual: 'No flash', proof: 'demo.webm 0–0.5s' })
  for (const kind of ['test', 'spec', 'quality']) {
    await f.apply({ op: 'evidence', criterion: 'ui', kind, actor: kind, result: 'pass', proof: kind + '.log:4' })
  }
  await f.click('刷新')
  assert.equal((await f.read()).runs[0].status, 'accepted')
  assert.equal(f.button('填入当前聊天').disabled, true)
  assert.equal(f.button('填入反例草稿 flash').disabled, true)
  assert.equal(f.get('反例草稿 flash'), null)
  assert.match(f.doc.body.textContent, /demo.webm 0–0.5s/)
  assert.deepEqual(f.drafts, [])
  await f.apply({ ...check, result: 'fail', actual: 'Flash seen', proof: 'other.webm 0.4s' })
  await f.click('刷新')
  assert.equal(f.button('填入返工草稿 flash').disabled, false)
  assert.ok(f.get('反例草稿 flash'))
})

test('a planning-only counterexample draft never directs repair or test execution in either language', async t => {
  const ui = await mount(t, 'dsh', true, 'stage')
  await ui.change('反例模板', 'flash')
  await ui.click('登记反例')
  await assert.rejects(ui.apply({ op: 'counter', criterion: 'ui', caseId: 'flash', actor: 'tester',
    action: 'verify', actual: '待办任务消失', proof: 'demo.webm 0.1s', result: 'fail' }), /planning/i)
  await ui.click('刷新')
  const zh = ui.get('反例草稿 flash').value
  assert.doesNotMatch(zh, /完成局部修复后|action="repair"|action="verify"|失败，需诊断返工/)
  assert.match(zh, /仅规划反例/)
  await ui.render('en')
  const en = ui.get('Check draft flash').value
  assert.doesNotMatch(en, /After fixing|action="repair"|action="verify"|investigate and repair/)
  assert.match(en, /Plan counterexamples only/)
  await ui.click('Fill check plan flash')
  assert.deepEqual(ui.drafts, [en])
  assert.equal((await ui.read()).revision, 2)
})

test('only an explicit local scope confirmation prepares the same map for the full workflow', async t => {
  const ui = await mount(t, 'codex', true, 'stage')
  await ui.change('反例模板', 'flash')
  await ui.click('登记反例')
  await ui.click('核对全流程范围')
  assert.match(ui.doc.body.textContent, /单阶段 → 全流程.*不授予.*不派发/)
  assert.equal((await ui.read()).runs[0].scope, 'stage')
  await ui.click('暂停')
  assert.equal(ui.button('确认转入全流程'), null)
  await assert.rejects(ui.apply({ op: 'promote', confirmed: true }), /paused/i)
  await ui.click('解除暂停')
  await assert.rejects(ui.apply({ op: 'promote' }), /confirm/i)
  await assert.rejects(ui.apply({ op: 'promote', confirmed: true, head: 'old' }), /head/i)
  await ui.click('核对全流程范围')
  await ui.click('确认转入全流程')
  const { runs: [run] } = await ui.read()
  assert.deepEqual([run.map, run.scope, run.status, run.mode, run.strategy], ['23', 'workflow', 'prepared', 'interactive', 'parallel'])
  assert.deepEqual(run.criteria[0].counters.map(c => c.caseId), ['flash'])
  assert.equal(run.events.at(-1).op, 'promote')
  assert.equal(run.events.at(-1).confirmed, true)
  assert.equal(ui.button('核对全流程范围'), null)
  assert.match(ui.get('接续草稿').value, /scope=workflow/)
  assert.deepEqual(ui.drafts, [])
})
