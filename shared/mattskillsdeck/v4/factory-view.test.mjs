import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { createFactoryView } from './factory-view.mjs'

const require = createRequire(new URL('../../../prototypes/upstream-port/package.json', import.meta.url))
const { JSDOM } = require('jsdom')
const React = require('react')
const { act } = React
const base = { projectId: 'project-A', revision: 3, cliPath: 'C:\\My Deck\\cli.mjs', head: 'abc123', runs: [] }
const run = {
  runId:'fixture-42',
  map: '42', title: 'Keep tasks visible', status: 'prepared', mode: 'interactive', strategy: 'parallel', scope: 'workflow',
  criteria: [{ id: 'c1', text: 'Tasks remain visible', status: 'ready', missing: ['test', 'spec', 'quality'] }],
  next: ['Check c1'], events: [], baseline: 'baseline', records: [],
}

async function mount(t, initial = base, extra = {}, extensions) {
  const dom = new JSDOM('<main></main>', { url: 'https://local.invalid', pretendToBeVisual: true })
  const w = dom.window
  const doc = w.document
  Object.assign(globalThis, { window: w, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  const root = require('react-dom/client').createRoot(doc.querySelector('main'))
  t.after(async () => {
    await act(() => root.unmount())
    w.close()
    for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) delete globalThis[key]
  })
  const Factory = createFactoryView(React, extensions)
  const writes = [], drafts = []
  const api = {
    snapshot: initial,
    async read() { return api.snapshot },
    async write(cmd) {
      writes.push(cmd)
      return api.snapshot = { ...api.snapshot, revision: api.snapshot.revision + 1, runs: [run] }
    },
    async prefill(text) { drafts.push(text); return { status: 'requested' } },
    ...extra,
  }
  const render = (props = {}) => act(async () => root.render(React.createElement(Factory, {
    port: api, host: 'codex', active: true, buildId: 'test-build', ...props,
  })))
  await render()
  const get = label => doc.querySelector('[aria-label="' + label + '"]')
  const button = label => [...doc.querySelectorAll('button')].find(b => b.textContent === label)
  const change = (label, value) => act(() => {
    const control = get(label)
    assert.ok(control, label)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, value)
    control.dispatchEvent(new w.Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  const click = label => act(async () => {
    assert.ok(button(label), label)
    button(label).click()
  })
  return { api, writes, drafts, render, change, click, button, get, doc }
}

test('prepare a local map with explicit choices, inspect gaps and request a draft without starting work', async t => {
  const f = await mount(t)
  await f.change('地图编号', '42')
  await f.change('交付目标', run.title)
  await f.change('验收条件 1', run.criteria[0].text)
  await f.change('执行模式', 'interactive')
  await f.change('执行范围', 'workflow')
  await f.change('执行策略', 'parallel')
  await f.click('保存运行')
  assert.equal(f.writes.length, 1)
  const cmd = f.writes[0]
  assert.match(cmd.requestId, /^[\w-]+$/)
  assert.deepEqual(cmd, {
    projectId: 'project-A', requestId: cmd.requestId, revision: 3, head: 'abc123', map: '42', op: 'create', title: run.title,
    mode: 'interactive', scope: 'workflow', strategy: 'parallel',
    criteria: [{ id: 'c1', text: 'Tasks remain visible', needs: ['test'], dependsOn: [] }],
  })
  assert.match(f.doc.body.textContent, /已准备/)
  assert.match(f.doc.body.textContent, /Check c1/)
  assert.match(f.doc.body.textContent, /缺少.*测试.*规格.*质量/)
  assert.equal(f.drafts.length, 0)
  await f.click('填入当前聊天')
  assert.equal(f.drafts.length, 1)
  assert.match(f.drafts[0], /^\$wayfinder/)
  assert.match(f.drafts[0], /并行推进/)
  assert.equal(f.writes.length, 1)
  assert.match(f.doc.body.textContent, /已请求填入.*未发送/)
  assert.match(f.doc.body.textContent, /已准备/)
})

test('select an existing map from the board, read history and pause or resume only the selected run', async t => {
  const waiting = {
    ...run, map: '76', status: 'waiting',
    criteria: [{ ...run.criteria[0], status: 'waiting', actor: 'Agent A', note: 'Waiting for CI',
      evidence: [{ kind: 'test', result: 'fail', proof: 'output.log:72', actor: 'Worker', head: 'abc123' }] }],
    events: [{ op: 'progress', at: '2026-12-14', note: 'tried locally', actor: 'Worker', criterion: 'c1', revision: 2 }],
  }
  const writes = []
  const f = await mount(t, { ...base, runs: [run, waiting] }, {
    async write(cmd) {
      writes.push(cmd)
      const paused = cmd.op === 'pause'
      return this.snapshot = { ...this.snapshot, revision: cmd.revision + 1,
        runs: [run, { ...waiting, paused, status: paused ? 'paused' : 'waiting' }] }
    },
  })
  await f.render({ selection: { map: '76', title: 'Already linked' } })
  assert.equal(f.get('选择运行').value, '76')
  for (const label of ['等待中', 'Agent A', 'Waiting for CI', 'output.log:72', 'Worker', 'baseline', 'abc123', 'tried locally']) {
    assert.ok(f.doc.body.textContent.includes(label), label)
  }
  await f.click('暂停')
  assert.equal(f.button('填入当前聊天').disabled, true)
  await f.click('刷新')
  assert.match(f.doc.body.textContent, /已暂停/)
  await f.click('解除暂停')
  assert.deepEqual(writes.map(x => [x.op, x.revision, x.map]), [['pause', 3, '76'], ['resume', 4, '76']])
  assert.equal(f.drafts.length, 0)
  await f.change('选择运行', '42')
  // The project index retains #76. The selected run must not inherit its evidence.
  const history = f.doc.querySelector('[data-quality-state]')
  assert.ok(history)
  assert.match(history.parentElement.textContent, /#76.*output\.log:72/)
  const selected = f.doc.body.cloneNode(true)
  selected.querySelectorAll('[data-quality-state]').forEach(row=>row.remove())
  assert.doesNotMatch(selected.textContent, /output\.log:72|tried locally/)
  await f.render({ selection: { map: '81', title: 'Prepare from board' } })
  assert.equal(f.get('地图编号').value, '81')
  assert.equal(f.get('交付目标').value, 'Prepare from board')
})

test('recheck changes before prefilling, never trust a different project, and recover after a read failure', async t => {
  const initial = { ...base, runs: [run] }
  const f = await mount(t, initial)
  f.api.snapshot = { ...initial, revision: 4, runs: [{ ...run, paused: true, status: 'paused' }] }
  await f.click('填入当前聊天')
  assert.equal(f.drafts.length, 0)
  assert.match(f.doc.querySelector('[role=alert]').textContent, /已变化/)
  assert.equal(f.button('填入当前聊天').disabled, true)
  f.api.snapshot = { ...initial, projectId: 'project-B', runs: [{ ...run, title: 'B secret' }] }
  await f.click('刷新')
  assert.match(f.doc.querySelector('[role=alert]').textContent, /项目/)
  assert.doesNotMatch(f.doc.body.textContent, /B secret/)
  assert.equal(f.button('暂停').disabled, true)
  f.api.snapshot = initial
  await f.click('刷新')
  assert.equal(f.button('填入当前聊天').disabled, false)
  assert.equal(f.doc.querySelector('[role=alert]'), null)
})

test('rejected writes keep user input and require an explicit refresh, with no retry', async t => {
  let tries = 0
  const f = await mount(t, base, { async write() { tries++; throw new Error('revision conflict') } })
  await f.change('地图编号', '42')
  await f.change('交付目标', 'user input')
  await f.change('验收条件 1', 'unchanged text')
  await f.click('保存运行')
  assert.match(f.doc.querySelector('[role=alert]').textContent, /revision conflict/)
  assert.equal(f.button('保存运行').disabled, true)
  f.api.snapshot = { ...base, revision: 4, runs: [{ ...run, map: '75' }] }
  await f.click('刷新')
  assert.equal(f.get('交付目标').value, 'user input')
  assert.equal(f.get('验收条件 1').value, 'unchanged text')
  assert.equal(tries, 1)
})

test('a new run retains edits at their original head across refresh and run switches until explicitly checked', async t => {
  const f = await mount(t)
  f.api.snapshot = { ...base, head: 'firstHead' }
  await f.click('刷新')
  assert.equal(f.doc.querySelector('[role=alert]'), null, 'an untouched form follows the current head')
  await f.change('地图编号', '42')
  await f.change('交付目标', run.title)
  await f.change('验收条件 1', 'First frame visible')
  f.api.snapshot = { ...base, head: 'newHead', revision: 4, runs: [{ ...run, map: '75' }] }
  await f.click('刷新')
  assert.equal(f.button('保存运行').disabled, true)
  assert.match(f.doc.querySelector('[role=alert]').textContent, /firstHead.*newHead/)
  await f.change('选择运行', '75')
  await f.change('选择运行', '')
  await f.render({ language: 'en' })
  assert.equal(f.get('Criterion 1').value, 'First frame visible')
  await f.change('Goal', 'Revised')
  assert.equal(f.button('Save run').disabled, true)
  await act(() => f.doc.querySelector('form').requestSubmit())
  assert.deepEqual(f.writes, [])
  await f.click('Rechecked plan against current version')
  await f.click('Save run')
  assert.equal(f.writes.length, 1)
  assert.equal(f.writes[0].head, 'newHead')
  assert.equal(f.writes[0].title, 'Revised')
  assert.equal(f.writes[0].criteria[0].text, 'First frame visible')
  await f.change('Select run', '')
  assert.equal(f.get('Criterion 1').value, '')
})

test('an in-flight save locks all new-run inputs and a failed save preserves them for retry', async t => {
  const f = await mount(t)
  await f.change('地图编号', '42')
  await f.change('交付目标', run.title)
  await f.change('验收条件 1', 'Keep the draft')
  const write = f.api.write
  let rejectSave
  f.api.write = () => new Promise((resolve, reject) => { rejectSave = reject })
  await f.click('保存运行')
  for (const control of f.doc.querySelectorAll('form input, form select, form button')) {
    assert.ok(control.matches(':disabled'), control.getAttribute('aria-label') || control.textContent)
  }
  await act(async () => rejectSave(new Error('offline')))
  assert.equal(f.get('验收条件 1').value, 'Keep the draft')
  assert.equal(f.button('保存运行').disabled, true)
  f.api.write = write
  await f.click('刷新')
  assert.ok(!f.get('验收条件 1').matches(':disabled'))
  await f.change('验收条件 1', 'Edited after retry')
  await f.click('保存运行')
  assert.equal(f.writes.length, 1)
  assert.equal(f.writes[0].criteria[0].text, 'Edited after retry')
})

test('multiple criteria retain independent native requirements and prior dependencies', async t => {
  const f = await mount(t)
  await f.change('地图编号', '42')
  await f.change('交付目标', 'Desktop')
  await f.change('验收条件 1', 'Codex')
  await act(() => f.get('c1 Codex').click())
  await f.click('添加验收条件')
  await f.change('验收条件 2', 'DSH')
  await act(() => f.get('c2 DSH').click())
  await act(() => f.get('c2 依赖 c1').click())
  await f.click('保存运行')
  assert.deepEqual(f.writes[0].criteria, [
    { id: 'c1', text: 'Codex', needs: ['test', 'codex'], dependsOn: [] },
    { id: 'c2', text: 'DSH', needs: ['test', 'dsh'], dependsOn: ['c1'] },
  ])
})

test('extensions mount lazily, keep state when hidden and cannot supply trusted envelope fields', async t => {
  const media = React => ({ active, write }) => React.createElement('button', {
    onClick: () => write({ op: 'record', section: 'media', entry: { note: 'before' },
      revision: -1, requestId: 'untrusted', projectId: 'other', map: '12', head: 'stale' }),
  }, active ? 'Save clip' : 'Hidden clip')
  const f = await mount(t, { ...base, runs: [run] }, {}, { media })
  assert.equal(f.button('Hidden clip'), undefined)
  await f.click('录屏')
  await f.click('Save clip')
  assert.deepEqual(f.writes.map(x => [x.projectId, x.revision, x.map, x.head]), [['project-A', 3, '42', 'abc123']])
  assert.notEqual(f.writes[0].requestId, 'untrusted')
  await f.click('验收')
  assert.ok(f.button('Hidden clip'))
})

test('a late read while switching views cannot post or replay an old draft', async t => {
  const initial = { ...base, runs: [run] }
  const f = await mount(t, initial)
  let release
  f.api.read = () => new Promise(resolve => { release = resolve })
  await f.click('填入当前聊天')
  await f.render({ active: false })
  await act(async () => release(initial))
  assert.equal(f.drafts.length, 0)
  f.api.read = async () => initial
  await f.render()
  assert.equal(f.button('填入当前聊天').disabled, false)
  assert.equal(f.drafts.length, 0)
})

test('only a visible panel checks revision hints, disables stale controls and preserves edits until a full refresh', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let checks = 0, reads = 0
  const f = await mount(t, { ...base, runs: [run] }, {
    async read(target) { if (target) assert.equal(target,'42'); else reads++; return this.snapshot },
    async revision() { checks++; return { projectId: base.projectId, revision: this.snapshot.revision } },
  })
  const tick = () => act(async () => t.mock.timers.tick(15000))
  await tick()
  assert.equal(checks, 1)
  assert.equal(reads, 1)
  await f.change('选择运行', '')
  await f.change('地图编号', '70')
  await f.change('交付目标', 'Preserve this')
  f.api.snapshot = { ...base, revision: 4, runs: [{ ...run, paused: true, status: 'paused' }] }
  await tick()
  assert.equal(reads, 1)
  assert.match(f.doc.body.textContent, /新记录.*刷新/)
  assert.equal(f.button('保存运行').disabled, true)
  await f.click('刷新')
  assert.equal(reads, 2)
  assert.equal(f.get('交付目标').value, 'Preserve this')
  await f.change('选择运行', '42')
  assert.equal(f.button('填入当前聊天').disabled, true)
  await f.render({ active: false })
  await tick()
  assert.equal(checks, 2)
  assert.equal(f.writes.length, 0)
})

function withCurrentSummary(value) {
  return {...value, target:{kind:'map',number:Number(value.map),parent:null},
    nodes:['node-42'], head:base.head, schedule:{requests:[]},
    progressSummary:{
      counts:{implemented:0,tasks:value.criteria.length,historical:0,total:value.criteria.length,current:value.criteria.filter(c=>c.status==='accepted').length},
      rows:value.criteria.map(({id,status,blockedBy})=>({id,status,head:base.head,
        revalidation:{state:status==='accepted'?'current':'unaccepted'},
        blocked:blockedBy??[],issues:[],triggers:[]})),
      tasks:value.criteria.map(({id})=>({id,criteria:[id]})),plan:[],removed:[]
    }}
}

test('progress summarizes actual state and keeps all steps and evidence gaps reachable in English', async t => {
  const first = run.criteria[0]
  const current = {
    ...run, status: 'waiting', available: [], next: ['c1 · 核查解除条件 CI #45', 'c2 · 先验收 c1'],
    nextEn: ['c1 · Check CI #45', 'c2 · Accept c1 first'],
    criteria: [
      { ...first, status: 'waiting', actor: 'tester', note: 'CI #45' },
      { ...first, id: 'c2', text: 'Baseline', status: 'blocked', dependsOn: ['c1'], blockedBy: ['c1'] },
    ],
  }
  const f = await mount(t, { ...base, runs: [withCurrentSummary(current)] }, { canPrefill: false })
  assert.match(f.doc.body.textContent, /运行进度.*0\s*\/\s*2/)
  assert.equal(f.doc.querySelector('[role=alert]'), null)
  assert.equal(f.get('下一步').open, false)
  assert.match(f.get('下一步').textContent, /CI #45.*先验收 c1/)
  await f.render({ language: 'en' })
  assert.match(f.get('Next steps').textContent, /c1.*CI #45.*c2.*c1/)
  assert.doesNotMatch(f.doc.body.textContent, /[\u4e00-\u9fff]/u)
})

test('a same-map creation conflict keeps the local goal and criteria available while inspecting the saved run', async t => {
  const f = await mount(t, base, { async write() { throw new Error('revision conflict') } })
  await f.render({ selection: { map: '42', title: 'Linked goal' } })
  await f.change('交付目标', 'My private goal')
  await f.change('验收条件 1', 'Keep these notes')
  await f.click('保存运行')
  f.api.snapshot = { ...base, revision: 4, runs: [run] }
  await f.click('刷新')
  assert.equal(f.get('交付目标').value, 'My private goal')
  assert.equal(f.get('验收条件 1').value, 'Keep these notes')
  assert.equal(f.button('保存运行').disabled, true)
  await f.change('选择运行', '42')
  assert.match(f.doc.body.textContent, /Keep tasks visible/)
  assert.ok(f.button('暂停'))
  await f.change('选择运行', '')
  assert.equal(f.get('验收条件 1').value, 'Keep these notes')
  await f.change('地图编号', '43')
  assert.equal(f.button('保存运行').disabled, false)
})

test('a missing reporter or a failed refresh cannot show an unqualified acceptance or actionable draft', async t => {
  const f = await mount(t, { ...base, cliPath: '', runs: [run] })
  assert.equal(f.button('填入当前聊天').disabled, true)
  assert.match(f.doc.body.textContent, /回报入口/)
  f.api.snapshot = { ...base, runs: [{ ...run, status: 'accepted' }] }
  await f.click('刷新')
  assert.doesNotMatch(f.doc.body.textContent, /已验收/)
  assert.match(f.doc.body.textContent, /待核对/)
  const accepted = withCurrentSummary({...run,status:'accepted',
    criteria:run.criteria.map(c=>({...c,status:'accepted',missing:[]}))})
  const legacy=structuredClone(accepted)
  delete legacy.progressSummary.rows[0].revalidation
  f.api.snapshot = {...base,runs:[legacy]}
  await f.click('刷新')
  assert.doesNotMatch(f.doc.body.textContent,/已验收/)
  f.api.snapshot = {...base,runs:[accepted]}
  await f.click('刷新')
  assert.match(f.doc.body.textContent, /已验收/)
  f.api.read = async () => { throw new Error('offline') }
  await f.click('刷新')
  assert.doesNotMatch(f.doc.body.textContent, /已验收/)
  assert.match(f.doc.body.textContent, /待核对/)
})

test('revoked legacy reports keep the original record but lose the pass label', async t => {
  const history = { op: 'evidence', kind: 'test', actor: 'tester', result: 'pass', unverified: true,
    proof: 'Old observation', revision: 1, criterion: 'c1' }
  const f = await mount(t, { ...base, runs: [{ ...run, events: [history] }] })
  const report = () => f.doc.querySelector('.v4-report .v4-meta')?.textContent
  assert.match(report(), /旧回报未通过复核/)
  assert.doesNotMatch(report(), / · 通过 · /)
  await f.render({ language: 'en' })
  assert.match(report(), /Legacy report unverified/)
  assert.match(f.doc.querySelector('pre').textContent, /"result": "pass"/)
})

test('pause is scoped to the run revision even when work is changing the source head', async t => {
  const f = await mount(t, { ...base, runs: [run] })
  await f.click('暂停')
  assert.equal(f.writes[0].head, undefined)
  assert.equal(f.writes[0].projectId, base.projectId)
  assert.equal(f.writes[0].revision, 3)
})

test('when draft transport is unavailable the user can still inspect an unsent prompt', async t => {
  const f = await mount(t, { ...base, runs: [run] }, { canPrefill: false })
  assert.equal(f.button('填入当前聊天').disabled, true)
  assert.match(f.doc.body.textContent, /草稿接口不可用/)
  assert.match(f.get('接续草稿').value, /^\$wayfinder/)
  assert.equal(f.drafts.length, 0)
})

test('active factory exposes the loaded client and selected project without writes', async t => {
  const f = await mount(t, {...base, runs:[run]})
  for (const host of ['codex','dsh']) {
    await f.render({host, buildId:'ba98cfe71324', selection:{map:'42'}})
    const read = () => f.doc.querySelector('[data-factory-loaded]')
    assert.deepEqual(JSON.parse(read().dataset.factoryLoaded), {
      source:host + ':factory-panel', build:'ba98cfe71324', projectId:base.projectId, map:'42', head:base.head,
    })
    await f.render({host, active:false})
    assert.equal(read(),null)
  }
  assert.deepEqual(f.writes,[])
  assert.deepEqual(f.drafts,[])
})

test('only an explicit refresh captures an outstanding native request on its actual adapter',async t=>{
  const task = { id:'req',head:base.head,fingerprint:'fp',status:'pending',
    check:{stage:'native',host:'codex',runner:'loaded-build',scenario:'重载桌面',expected:'项目与草稿保持一致'} }
  const f=await mount(t,{ ...base,runs:[{...run,schedule:{requests:[task,{...task,id:'other',check:{...task.check,host:'dsh'}}]}}] })
  const marker=()=>f.doc.querySelector('[data-factory-observations]')
  assert.equal(marker(),null)
  await f.click('刷新')
  const rows=JSON.parse(marker().dataset.factoryObservations)
  const report=f.doc.querySelector('[aria-label="原生刷新记录"]')
  assert.equal(report.readOnly,true)
  assert.equal(report.value,marker().dataset.factoryObservations)
  assert.deepEqual(rows.map(row=>row.id),['req'])
  assert.equal(rows[0].loaded.build,'test-build')
  assert.equal(rows[0].loaded.projectId,base.projectId)
  assert.equal(rows[0].result,undefined)
  await f.render({active:false})
  assert.equal(marker(),null)
  assert.deepEqual(f.writes,[])
})

test('a moved child cannot reopen a run attached to its previous parent',async t=>{
  const old = {...run,target:{kind:'child',number:Number(run.map),parent:11}}
  const f = await mount(t,{...base,runs:[old]})
  await f.render({selection:{map:run.map,target:{...old.target,parent:12}}})
  assert.match(f.doc.body.textContent,/所属地图已变化/)
  assert.equal(f.get('接续草稿'),null)
  assert.equal(f.button('填入当前聊天'),undefined)
})

test('board prefill binds each checklist row to its source and closed dependencies', async t=>{
  const f=await mount(t)
  await f.render({selection:{map:'42',title:'更新插件',dependencies:[{number:11}],
    specification:'- [ ] 追加草稿\n- [ ] 恢复草稿'}})
  assert.equal(f.get('验收条件 1').value,'追加草稿')
  assert.equal(f.get('验收条件 2').value,'恢复草稿')
  assert.equal(f.get('c1 · 来源').value,'#42 ← #11')
  for(const host of ['codex','dsh']) assert.ok(f.get('c1 '+(host==='codex'?'Codex':'DSH')).checked)
})

test('a rejected remote verification leaves no copyable draft',async t=>{
  const initial={...base,runs:[{...run,runId:'run-42',nodes:['node']}]}
  const f=await mount(t,initial,{async read(map){if(map) throw Error('依赖变化'); return initial}})
  assert.match(f.doc.body.textContent,/依赖变化/)
  assert.equal(f.get('接续草稿'),null)
  assert.ok(f.button('填入当前聊天').disabled)
})

test('missing run identity cannot produce an implementation draft',async t=>{
  const f=await mount(t,{...base,runs:[{...run,runId:undefined}]})
  assert.equal(f.get('接续草稿'),null)
  assert.match(f.doc.body.textContent,/缺少运行身份/)
})

test('a preview remains bound to the original chat and cannot be used after switching',async t=>{
  let threadId='first'
  const f=await mount(t,{...base,runs:[run]},{captureTarget:()=>({threadId})})
  assert.ok(f.get('接续草稿'))
  threadId='second'
  await f.click('填入当前聊天')
  assert.equal(f.drafts.length,0)
  assert.match(f.doc.body.textContent,/聊天.*切换/)
  assert.equal(f.get('接续草稿'),null)
})

test('refresh cannot replay an uncertain draft until the original composer was checked',async t=>{
  let calls=0
  const f=await mount(t,{...base,runs:[run]},{async prefill(){calls++; throw Error('unknown')}})
  await f.click('填入当前聊天')
  await f.click('刷新')
  assert.ok(f.button('填入当前聊天').disabled)
  assert.equal(calls,1)
  await f.click('已核对原输入框')
  assert.equal(calls,1)
  assert.equal(f.button('填入当前聊天').disabled,false)
})

for(const kind of ['child','standalone']) test('prepare '+kind+' within the factory, without starting work',async t=>{
  const f=await mount(t)
  await f.change('执行对象',kind)
  await f.change('工单编号','42')
  if(kind==='child') await f.change('父图编号','11')
  await f.change('交付目标','保留输入')
  await f.change('验收条件 1','保留已有输入')
  await f.click('保存运行')
  assert.deepEqual(f.writes[0].target,{kind,number:42,parent:kind==='child'?11:null})
  assert.equal(f.writes.length,1)
  assert.equal(f.drafts.length,0)
})

test('verified manual lookup binds the issue plan and keeps other number drafts separate',async t=>{
  const f=await mount(t,base,{async read(key){
    if(!key) return base
    assert.equal(key,'lookup:child:42:11')
    return {...base,lookup:{title:'保留输入',specification:'- [ ] 不丢草稿',dependencies:[41]}}
  }})
  await f.change('执行对象','child')
  await f.change('父图编号','11')
  await f.change('工单编号','42')
  await f.change('c1 · 负例','原始输入')
  await f.click('核对并预填工单')
  await f.click('核对并预填工单')
  assert.equal(f.get('交付目标').value,'保留输入')
  assert.equal(f.get('c1 · 来源').value,'#42 ← #41')
  await f.change('工单编号','43')
  assert.equal(f.get('验收条件 1').value,'')
  await f.change('工单编号','42')
  assert.equal(f.get('验收条件 1').value,'不丢草稿')
  await f.click('恢复预填前的内容')
  assert.equal(f.get('c1 · 负例').value,'原始输入')
  assert.equal(f.writes.length,0)
})
