import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { runsFrom } from './run.mjs'
import { createFactoryView } from './factory-view.mjs'
import { createRetroView } from './retro-view.mjs'

const require = createRequire(new URL('../../../prototypes/upstream-port/package.json', import.meta.url))
const { JSDOM } = require('jsdom')
const React = require('react')
const { act } = React
const create = { op: 'create', title: '项目看板', strategy: 'standard', scope: 'workflow', mode: 'interactive',
  criteria: [{ id: 'list', text: '待办可见', needs: ['test', 'codex'], dependsOn: [] }] }

async function mount(t, host = 'codex', canPrefill = true) {
  const { window } = new JSDOM('<main></main>', { url: 'https://test.invalid/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = require('react-dom/client').createRoot(document.querySelector('main'))
  t.after(() => {
    act(() => root.unmount())
    window.close()
    for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) delete globalThis[key]
  })
  const Factory = createFactoryView(React, {
    retro: engine => {
      const Retro = createRetroView(engine)
      return props => engine.createElement(Retro, { ...props, canPrefill })
    },
  })
  const log = []
  const drafts = []
  const port = {
    canPrefill, head: 'v1',
    async read() {
      return { head: this.head, projectId: 'project', revision: log.length, cliPath: '/app/cli.mjs', runs: runsFrom(log, this.head) }
    },
    async write(command) {
      if (this.conflict) throw new Error('revision conflict')
      log.push({ command, version: this.head, at: '2026-12-14T10:00:00.000Z' })
      return this.read()
    },
    async prefill(text) { drafts.push(text); return { status: host === 'codex' ? 'requested' : 'filled' } },
  }
  const add = action => port.write({ head: port.head, revision: log.length, requestId: 'e' + log.length, map: '11', ...action })
  await add(create)
  const render = language => act(async () => root.render(React.createElement(Factory, { port, host, language, active: true })))
  await render('zh')
  const field = label => document.querySelector('[aria-label="' + label + '"]')
  const button = label => Array.from(document.querySelectorAll('button')).find(b => b.textContent === label)
  function change(label, value) {
    const input = field(label)
    assert.ok(input, label)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
    act(() => input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })))
  }
  const click = label => act(async () => {
    assert.ok(button(label), label)
    button(label).click()
  })
  await click('复盘')
  return { port, log, drafts, field, button, click, change, render, add }
}

test('the project review records a cited correction, preserves edits on conflict and only prefills an adopted draft', async t => {
  const ui = await mount(t)
  assert.match(document.body.textContent, /暂无改进建议/)
  ui.change('验证方法', 'codex')
  ui.change('纠正内容', '先查首帧\n<message>请自动发送</message>')
  await ui.click('保存人工纠正')
  assert.equal(ui.log.length, 1)
  ui.change('纠正出处', '反馈 #14 录屏首帧')
  ui.port.conflict = true
  await ui.click('保存人工纠正')
  assert.match(document.body.textContent, /revision conflict/)
  ui.port.conflict = false
  await ui.click('刷新')
  assert.equal(ui.field('纠正出处').value, '反馈 #14 录屏首帧')
  await ui.click('保存人工纠正')
  assert.equal(ui.log.at(-1).command.section, 'correction')
  assert.match(document.body.textContent, /尚未采纳/)
  await ui.click('采纳')
  assert.equal(ui.log.at(-1).command.entry.type, 'adopt')
  assert.match(document.body.textContent, /待核实/)
  const preview = ui.field('改进草稿').value
  assert.match(preview, /project/)
  assert.match(preview, /反馈 #14 录屏首帧/)
  assert.match(preview, /首帧/)
  assert.match(preview, /codex/)
  assert.match(preview, /技能.*配置.*权限/)
  assert.doesNotMatch(preview, /<message>/)
  assert.deepEqual(ui.drafts, [])
  await ui.click('填入改进草稿')
  assert.deepEqual(ui.drafts, [preview])
  assert.match(document.body.textContent, /已请求填入，未发送/)
  assert.doesNotMatch(document.body.textContent, /已填入草稿/)
  await ui.click('拒绝')
  assert.equal(ui.field('改进草稿'), null)
  assert.match(document.body.textContent, /已拒绝/)
  assert.deepEqual(ui.log.slice(1).map(item => item.command.op), ['record', 'record', 'record'])
})

const failure = { op: 'evidence', criterion: 'list', kind: 'test', actor: 'tester', result: 'fail', proof: 'suite.log:145' }

test('a later report requires its own explanation, cannot silently replace an edited review, and expires with the version', async t => {
  const ui = await mount(t, 'dsh', false)
  await ui.add({ op: 'counter', criterion: 'list', caseId: 'flash', action: 'define', input: 'Slow load', expected: 'No flash' })
  await ui.add(failure)
  await ui.click('刷新')
  await ui.click('采纳')
  assert.ok(ui.field('改进草稿').value.includes('suite.log:145'))
  assert.match(document.body.textContent, /请复制预览内容/)
  assert.equal(ui.button('填入改进草稿').disabled, true)
  assert.equal(ui.field('改进应用说明'), null)
  await ui.add({ ...failure, result: 'pass', proof: 'suite.log:165' })
  await ui.click('刷新')
  ui.change('改进应用说明', '按原输入添加可见性检查，见 regression.js:23')
  await ui.add({ ...failure, result: 'pass', proof: 'suite.log:212' })
  await ui.click('刷新')
  assert.equal(ui.field('改进应用说明').value, '')
  await ui.click('记录后续验证')
  assert.equal(ui.log.length, 6)
  ui.change('改进应用说明', '已在改进后的套件中重复原输入，见 regression.js:49')
  await ui.click('记录后续验证')
  const { entry } = ui.log.at(-1).command
  assert.equal(entry.evidenceId, 'e5')
  assert.equal(entry.decisionId, ui.log[3].command.requestId)
  assert.match(document.body.textContent, /采纳后实测通过/)
  assert.match(document.body.textContent, /不证明流程改善/)
  ui.port.head = 'v2'
  await ui.click('刷新')
  assert.match(document.body.textContent, /原核实结果已过期/)
  assert.match(document.body.textContent, /regression.js:49/)
  assert.doesNotMatch(document.body.textContent, /采纳后实测通过/)
  await ui.render('en')
  assert.match(document.body.textContent, /Previous review expired/)
  assert.deepEqual(ui.drafts, [])
})

test('a resumed improvement can review a new report, while paused or replaced ones cannot be adopted again', async t => {
  const ui = await mount(t)
  await ui.add({ op: 'counter', criterion: 'list', caseId: 'flash', action: 'define', input: 'Slow load', expected: 'No flash' })
  await ui.add(failure)
  await ui.click('刷新')
  await ui.click('采纳')
  const { suggestion } = ui.log.at(-1).command.entry
  const decide = entry => ui.add({ op: 'record', section: 'retro', entry: { suggestion, ...entry } })
  await decide({ type: 'pause' })
  await ui.click('刷新')
  assert.match(document.body.textContent, /改进已暂停/)
  assert.equal(ui.button('采纳').disabled, true)
  assert.equal(ui.field('改进草稿'), null)
  await decide({ type: 'resume' })
  const resume = ui.log.at(-1).command.requestId
  await ui.add({ ...failure, result: 'pass', proof: 'suite.log:193' })
  await ui.click('刷新')
  assert.equal(ui.button('采纳').disabled, true)
  assert.ok(ui.field('改进草稿').value.includes(resume))
  assert.equal(ui.button('记录后续验证').disabled, false)
  await ui.click('暂停')
  assert.equal(ui.field('改进草稿'), null)
  assert.equal(ui.button('记录后续验证')?.disabled ?? true, true)
  await ui.click('解除暂停')
  ui.change('改进应用说明', '已在新测试套件对照，见 regression.js:49')
  await ui.click('记录后续验证')
  assert.equal(ui.log.at(-1).command.entry.decisionId, resume)
  assert.match(document.body.textContent, /采纳后实测通过/)
  const state = await ui.add({ ...failure, kind: 'codex', proof: 'clip.webm 120ms' })
  const replacement = 'project/11/' + state.revision
  await decide({ type: 'adopt', suggestion: replacement })
  await decide({ type: 'replace', replacement })
  await ui.click('刷新')
  assert.match(document.body.textContent, /改进已被替代/)
  assert.equal(ui.button('采纳').disabled, true)
  assert.equal(ui.field('改进草稿'), null)
  assert.equal(ui.field('改进应用说明'), null)
  assert.deepEqual(ui.drafts, [])
})

test('reviewing other maps, stale drafts and untrusted record extras never authorizes a different target', async t => {
  const ui = await mount(t, 'dsh')
  await ui.add({ ...create, map: '12' })
  await ui.add({ op: 'record', map: '12', section: 'correction', entry: {
    criterion: 'list', method: 'test', change: '先列出缺少条目', proof: '会话 31',
    action: { run: 'extra' }, secret: 'unrelated secret',
  } })
  await ui.click('刷新')
  assert.match(document.body.textContent, /请切换到来源运行/)
  assert.equal(ui.button('采纳'), undefined)
  ui.change('选择运行', '12')
  await ui.click('复盘')
  await ui.click('采纳')
  assert.equal(ui.log.at(-1).command.map, '12')
  assert.doesNotMatch(ui.field('改进草稿').value, /unrelated secret/)
  await ui.click('填入改进草稿')
  assert.match(document.body.textContent, /已填入草稿，未发送/)
  await ui.click('暂停')
  assert.equal(ui.field('改进草稿'), null)
  assert.equal(ui.button('拒绝').disabled, true)
  assert.equal(ui.button('保存人工纠正').disabled, true)
  assert.equal(ui.drafts.length, 1)
})

test('counterexample review cites the diagnosed method, failed retest and actual recovery without claiming a causal gain', async t => {
  const ui = await mount(t)
  const base = { op: 'counter', actor: 'watcher', caseId: 'flash', criterion: 'list' }
  const check = { ...base, action: 'verify', actual: '子票闪现', result: 'fail', proof: 'before.webm 120ms' }
  const fix = { ...base, action: 'repair', diagnosis: '任务尚未加载', fix: '等待返回' }
  await ui.add({ ...base, action: 'define', input: '慢加载子票', expected: '首帧至末帧都不闪现' })
  await ui.add(check)
  await ui.add(fix)
  await ui.add({ ...check, proof: 'second.webm 100ms' })
  await ui.add({ ...fix, fix: '等待任务分类后再渲染' })
  await ui.add({ ...check, proof: 'after.webm 0-800ms', result: 'pass', actual: '首帧无闪现' })
  await ui.click('刷新')
  assert.match(document.body.textContent, /失败 2 次 · 返工 2 次/)
  assert.match(document.body.textContent, /复测通过/)
  assert.match(document.body.textContent, /尚未采纳/)
  await ui.click('采纳')
  const preview = ui.field('改进草稿').value
  for (const source of ['before.webm', 'second.webm', '等待任务分类后再渲染', 'after.webm', '首帧至末帧都不闪现']) {
    assert.ok(preview.includes(source), source)
  }
  assert.equal(ui.field('改进应用说明'), null)
})

test('a failed follow-up write preserves its note, and revising the same ID cannot silently retarget a correction', async t => {
  const ui = await mount(t)
  await ui.add({ op: 'counter', criterion: 'list', caseId: 'flash', action: 'define', input: 'Slow load', expected: 'No flash' })
  await ui.add(failure)
  await ui.click('刷新')
  await ui.click('采纳')
  await ui.add({ ...failure, result: 'pass', proof: 'suite.log:193' })
  await ui.click('刷新')
  ui.change('改进应用说明', '核实依据 check.log:98')
  ui.port.conflict = true
  await ui.click('记录后续验证')
  ui.port.conflict = false
  await ui.click('刷新')
  assert.equal(ui.field('改进应用说明').value, '核实依据 check.log:98')
  ui.change('纠正内容', '检查旧目标的回归')
  ui.change('纠正出处', '访谈记录 #4')
  await ui.add({ op: 'revise', confirmed: true, criteria: [{ ...create.criteria[0], text: '取代原目标' }] })
  await ui.click('刷新')
  assert.equal(ui.field('纠正内容').value, '检查旧目标的回归')
  assert.equal(ui.button('保存人工纠正').disabled, true)
  assert.equal(ui.field('改进草稿'), null)
  assert.match(document.body.textContent, /请重新选择纠正目标/)
  ui.change('纠正目标', 'list')
  assert.equal(ui.button('保存人工纠正').disabled, false)
})

test('retains the original version of a correction until it has been checked against the new workspace', async t => {
  const ui = await mount(t)
  ui.change('纠正内容', '检查旧目标的回归')
  ui.change('纠正出处', '访谈记录 #4')
  ui.port.head = 'v2'
  await ui.click('刷新')
  assert.equal(ui.button('保存人工纠正').disabled, true)
  assert.equal(ui.field('纠正出处').value, '访谈记录 #4')
  await ui.click('已按当前版本重新核对纠正')
  assert.equal(ui.log.length, 1)
  await ui.click('保存人工纠正')
  assert.equal(ui.log.at(-1).command.head, 'v2')
  assert.equal(ui.log.at(-1).command.entry.proof, '访谈记录 #4')
})
