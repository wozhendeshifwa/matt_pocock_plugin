import { refreshObservation } from './native-observation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { executeNative, bindObservation } from './native-check.mjs'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function fixture(kind = 'codex') {
  const review = ['spec', 'quality'].includes(kind)
  const host = review ? 'shared' : kind
  const loaded = { source: host + ':factory-panel', build: 'ba98cfe71324' }
  const inputs = Object.fromEntries(Object.entries(loaded).map(([k,v]) => ['c/host:' + host + ':' + k, digest(v)]))
  const check = { stage: review ? 'review' : 'native', host, runner: review ? kind : 'loaded-build',
    inputs, scenario:'重载桌面', expected:'项目与草稿保持一致', evidence:['重载观察'], sources:[] }
  const req = { id:'q', map:'175', projectId:'project', head:'sha', fingerprint:'fp', criterion:'c', check, version:'v' }
  const item = { id:'c', contributors:['author'], trialActors:['trial'], evidence:[{kind:'test',actor:'tester',result:'pass'}] }
  const snapshot = { projectId:'project', head:'sha', runs:[{map:'175',criteria:[item]}] }
  const row = { id:'q', fingerprint:'fp', head:'sha', actual:'面板重载后仍显示项目175', proof:'observation.log',
    ...(!review && {host, loaded:{...loaded, projectId:'project', map:'175', head:'sha'}, draftPreserved:true, sent:false}) }
  row.result='pass'
  row.input=check.scenario
  row.observed=check.expected
  row.actual=review ? kind+' · '+row.input+' → '+row.observed : refreshObservation(req,row.loaded).actual
  Object.assign(row,bindObservation(req,row,{actor:'operator',field:'draftDigest',before:digest('sample'),
    value:digest('sample'),location:review?'review.md#L12':'desktop.png#frame12'}))
  const command = { op:'evidence', map:'175', criterion:'c', kind, actor:'operator', proof:'report.json#L1', result:'pass', observation:{checks:[row]} }
  return {req, command, snapshot, item, row, run:()=>executeNative(req,{snapshot,command})}
}
for (const kind of ['codex','dsh','spec','quality']) {
  test(kind + ' binds observed result and proof to one current check', async () => {
    const f = fixture(kind)
    const result = await f.run()
    assert.equal(result.status,'passed')
    assert.equal(result.actor,'operator')
    assert.equal(result.actual,f.row.actual)
    f.row.fingerprint = 'old'
    assert.notEqual((await f.run()).status,'passed')
  })
}
test('old package, stale browser, missing terminal or build logs never prove behavior', async () => {
  for (const change of [{build:'aaaaaaaaaaaa'}, {source:'dsh:factory-panel'}, {build:undefined},{projectId:'other'},{head:'old'},{map:'176'}]) {
    const f = fixture()
    Object.assign(f.row.loaded,change)
    assert.notEqual((await f.run()).status,'passed')
  }
  for (const change of [{host:'dsh'},{loaded:null},{sent:true},{actual:'未验证'},{draftPreserved:false},{head:'old'}]) {
    const f = fixture()
    Object.assign(f.row,change)
    assert.notEqual((await f.run()).status,'passed')
  }
})
test('reviews exclude contributors, trial actors, testers and other approvals in either order',async()=>{
  for(const kind of ['spec','quality']) for(const actor of ['author','trial','tester','ＲＥＶＩＥＷＥＲ']){
    const f = fixture(kind)
    f.item.evidence.push({kind:kind==='spec'?'quality':'spec',actor:'reviewer',result:'pass'})
    f.command.actor=actor
    assert.notEqual((await f.run()).status,'passed')
  }
})

test('pending and unavailable hosts do not complete another stage or prevent recovery', async () => {
  const f = fixture()
  const request = await executeNative(f.req,{snapshot:f.snapshot,command:{op:'progress'}})
  assert.equal(request.status,'pending')
  assert.equal(request.task.scenario,f.req.check.scenario)
  f.command.observation.checks=[]
  assert.equal((await f.run()).status,'blocked')
  f.command.observation.checks=[f.row]
  assert.equal((await f.run()).status,'passed')
  f.snapshot.runs[0].paused=true
  assert.equal((await f.run()).status,'blocked')
})

test('review cannot predate tests and cannot hide missing conclusions',async()=>{
  const f = fixture('quality')
  f.item.evidence=[]
  assert.equal((await f.run()).status,'blocked')
  f.item.evidence.push({kind:'test',actor:'reviewer',result:'pass'})
  f.row.proof='not yet tested'
  assert.equal((await f.run()).status,'blocked')
  f.row.proof='report.md 第4行'
  f.command.result=f.row.result='fail'
  assert.equal((await f.run()).status,'failed')
})

test('a build locator or a copy of the expected text is not an observation',async()=>{
  const f = fixture()
  for(const actual of ['build.log','npm run build','构建成功',f.req.check.expected]){
    f.row.actual=actual
    assert.equal((await f.run()).status,'blocked')
  }
})

test('the same release supplies both host expectations independent of target modules',async()=>{
  const {expectedHosts}=await import('./native-check.mjs')
  const {factoryBuildId}=await import('../../../prototypes/upstream-port/build-factory.mjs')
  const hosts=await expectedHosts()
  assert.equal(hosts.codex.build,await factoryBuildId())
  assert.equal(hosts.dsh.build,hosts.codex.build)
  assert.notEqual(hosts.dsh.source,hosts.codex.source)
})

test('an adopted load check compares each rendered build against the matcher inputs independently',async()=>{
  const { expectedHosts }=await import('./native-check.mjs')
  const { matchImprovements }=await import('./improvement-match.mjs')
  const hosts=await expectedHosts()
  const scenario='安装后加载旧版本'
  const expected='两端草稿与构建保持一致'
  const entry={id:'project/1/1', map:'1', revision:2, scope:'project',status:'active',
    method:'counter:cache', scenario, expected, goal:scenario}
  for(const kind of ['codex','dsh']){
    const f=fixture(kind)
    f.snapshot.improvements={entries:[entry]}
    Object.assign(f.item,{text:scenario,needs:['test','codex','dsh'],counters:[{caseId:'local',input:scenario,expected}]})
    const {verification}=matchImprovements(f.snapshot,'175',{c:{hosts}})
    const pair=verification.checks.filter(c=>c.runner==='loaded-build')
    assert.equal(pair.length,2)
    f.req.check=pair.find(c=>c.host===kind)
    f.req.fingerprint=f.row.fingerprint=f.req.check.fingerprint
    Object.assign(f.row.loaded,hosts[kind])
    f.row.input=f.req.check.scenario
    f.row.observed=f.req.check.expected
    f.row.refresh=refreshObservation(f.req,f.row.loaded).actual
    Object.assign(f.row,bindObservation(f.req,f.row,{...f.row.trace}))
    assert.equal((await f.run()).status,'passed')
    f.row.loaded.build='000000000000'
    assert.equal((await f.run()).status,'blocked')
  }
})

test('reported contradictions and explicit missing desktop observation never pass', async()=>{
  for (const kind of ['codex','spec']) for(const actual of ['本次只完成构建','宿主不可用，仅检查构建产物','未检查实际草稿','npm run build 成功，尚未操作桌面','面板重载后显示错误项目，草稿丢失']){
    const f=fixture(kind)
    f.row.actual=actual
    assert.notEqual((await f.run()).status,'passed',actual)
  }
})
test('a failed sibling does not replace a checked result, a failing row cannot inherit outer pass',async()=>{
  const f=fixture()
  f.row.result='pass'
  f.command.observation.checks.push({...f.row,id:'sibling',result:'fail'})
  f.command.result='fail'
  assert.equal((await f.run()).status,'passed')
  f.row.result='fail'
  f.command.result='pass'
  assert.equal((await f.run()).status,'failed')
  delete f.row.result
  assert.equal((await f.run()).status,'blocked')
})

test('both levels require a locator for actual execution, independently of check kind',async()=>{
  for (const kind of ['codex','dsh','spec','quality']) for(const bad of [
    'npm run build','build.log','构建成功','本次只完成构建','宿主不可用，仅检查构建产物','未检查实际草稿',
    'npm run build 成功，尚未操作桌面','未作独立审查'
  ]) for(const level of ['outer','row','both']){
    const f=fixture(kind)
    if(level!=='outer')f.row.proof=bad
    if(level!=='row')f.command.proof=bad
    assert.notEqual((await f.run()).status,'passed',kind+' '+level+' '+bad)
  }
})
test('expected text and loaded marker alone never prove a check',async()=>{
  for (const kind of ['codex','dsh','spec','quality']){
    const f=fixture(kind)
    delete f.row.trace
    f.row.observed=f.req.check.expected
    assert.notEqual((await f.run()).status,'passed')
  }
})

test('evidence belongs to the reported actor, revision, scenario and measured field',async()=>{
  for (const kind of ['codex','dsh','spec','quality']) {
    for(const patch of [{actor:'someone'}, {head:'old'}, {id:'other'}, {input:'unrelated'}, {field:'amount'}, {before:digest('lost')}]){
      const f=fixture(kind)
      Object.assign(f.row.trace,patch)
      assert.equal((await f.run()).status,'blocked')
    }
    const f=fixture(kind)
    f.req.check.expected='金额保留两位小数'
    for(const [value,status] of [['12.3','blocked'],['金额保留两位小数','blocked'],['12.34','passed']]){
      Object.assign(f.row,bindObservation(f.req,f.row,{actor:'operator',field:'amount',value,location:f.row.proof}))
      assert.equal((await f.run()).status,status)
    }
  }
})

test('sealed local host report still requires a separate frame location',async()=>{
  const f=fixture()
  f.command.proof='.scratch/mattskillsdeck-v6/0000000001.rev/actual.md:7'
  assert.equal((await executeNative(f.req,{...f,sealed:true})).status,'passed')
  assert.equal((await f.run()).status,'blocked')
  f.row.proof=f.command.proof
  assert.equal((await executeNative(f.req,{...f,sealed:true})).status,'blocked')
})

const lineGoal = '依赖线路保留状态图标，常显条件编号、短标题和文字状态。长文可截断，选中可读全文和阻塞来源。'
test('native executor reads the displayed graph and pinpoints each damaged field',async()=>{
  const {createRequire}=await import('node:module')
  const {JSDOM}=createRequire(new URL('../../../prototypes/upstream-port/package.json',import.meta.url))('jsdom')
  const {captureLines}=await import('./native-observation.mjs')
  const f=fixture()
  f.req.status='pending'
  f.req.check.expected=f.item.text=lineGoal
  Object.assign(f.item,{status:'blocked',blockedBy:['a']})
  const doc=new JSDOM(`<div class="au-map"><button class="au-stop" aria-pressed="true">
    <span class="au-stop-meta"><svg><path d="M8 3H16L21 8V16L16 21H8L3 16V8ZM8 12H16"/></svg><b>c</b><span>受阻</span></span>
    <span class="au-stop-title">${lineGoal}</span></button></div>
    <div class="au-inspect"><b>c · 受阻</b><p>${lineGoal}</p><p>等待前置条件 a</p></div>`).window.document
  async function observe(){
    Object.assign(f.row,bindObservation(f.req,f.row,{actor:'operator',location:'panel.md#L2',
      field:'dependencyLines',value:JSON.stringify(captureLines(doc,'zh'))}))
    return f.run()
  }
  assert.equal((await observe()).status,'passed')
  for(const [selector,text,field] of [['.au-stop-meta b','z','id'],['.au-stop-meta span','通过','status'],
    ['.au-stop-title','','summary'],['.au-inspect b','z · 受阻','selected'],['.au-inspect p','短','detail'],
    ['p:last-child','等待前置条件 z','blockers']]){
    const el=doc.querySelector(selector), old=el.textContent
    el.textContent=text
    const result=await observe()
    assert.equal(result.status,'blocked')
    assert.match(result.actual,new RegExp((text?'mismatch':'missing')+'.*'+field))
    el.textContent=old
  }
})
const lineSample = {
  lang:'zh', nodes:[['c','blocked','受阻','依赖线路保留状态图标']], selected:'c',
  detail:lineGoal, blockers:['a']
}
async function lines(changes={}, extra='', kind='codex', before) {
  const f=fixture(kind)
  f.req.check.expected = f.item.text = lineGoal + extra
  Object.assign(f.item,{status:'blocked',blockedBy:['a'],dependsOn:['a'],needs:['test','codex','dsh']})
  Object.assign(f.row,bindObservation(f.req,f.row,{actor:'operator',location:'panel.md#L2',
    field:'dependencyLines',before,value:JSON.stringify({...lineSample,...changes})}))
  return (await f.run()).status
}
test('dependency observations match visible labels, icons, selection and full detail',async()=>{
  for (const kind of ['codex','dsh','spec','quality']) assert.equal(await lines({},'',kind),'passed')
  assert.equal(await lines({lang:'en',nodes:[['c','blocked','Blocked','依赖线路保留状态图标']]}),'passed')
  for(const changes of [
    {nodes:[]},{nodes:[['d','blocked','受阻','依赖线路保留状态图标']]},
    {nodes:[['c','pass','受阻','依赖线路保留状态图标']]},
    {nodes:[['c','blocked','已验收','依赖线路保留状态图标']]},
    {nodes:[['c','blocked','受阻','依']]},{nodes:[['c','blocked','受阻','其他线路条件']]},
    {selected:'d'},{detail:'依赖线路'},{blockers:[]},{lang:'de'}
  ]) assert.equal(await lines(changes),'blocked')
  assert.equal(await lines({},'并支持导出。'),'blocked')
})

test('layout assertions need bilingual narrow keyboard and edge measurements',async()=>{
  const goal='验证并列、串联、缩放、键盘切换、窄栏及中英文，连线不遮挡文字。'
  const sample={running:'上报执行中',blocked:'受阻',waiting:'等待前置条件 a',title:'核实所有前置',full:'核实所有前置 b',idWidth:40,idContent:30,width:300,edges:[['a','b'],['a','c'],['c','d'],['b','d']],selection:['a','b','c','d'],zoom:[72,100,138,180],collisions:0}
  const en={...sample,running:'Reported running',blocked:'Blocked',waiting:'Waiting on a',title:'Verify',full:'Verify b'}
  assert.equal(await lines({detail:lineGoal+goal,layout:{zh:sample,en}},goal),'passed')
  for(const bad of [{draft:'fixture'},{selection:[...en.selection,'extra']},
      {edges:[...en.edges,['a','b',{draft:'fixture'}]]},{zoom:[...en.zoom,{draft:'fixture'}]}])
    assert.equal(await lines({detail:lineGoal+goal,layout:{zh:sample,en:{...en,...bad}}},goal),'blocked')
  for (const bad of [{waiting:''},{running:'上报执行中'},{idWidth:8},{full:''},{width:600},{edges:[]},{selection:['a']},{zoom:[100]},{collisions:1}]) {
    assert.equal(await lines({detail:lineGoal+goal,layout:{zh:sample,en:{...en,...bad}}},goal),'blocked')
  }
})

test('require both host gates and unchanged dependency and evidence rules',async()=>{
  const goal='保持依赖和验收逻辑不变。同步 Codex 和 DSH 并原生验收，不发送测试任务。'
  const rules=[['c',['a'],['test','codex','dsh']]]
  const match=(before,after)=>lines({detail:lineGoal+goal,rules:after},goal,'dsh',JSON.stringify(before))
  assert.equal(await match(rules,rules),'passed')
  assert.equal(await match([],rules),'blocked')
  assert.equal(await match(rules,[]),'blocked')
  assert.equal(await match([],[]),'blocked')
})

test('last native report compares cards before the evidence changes readiness', async () => {
  const f=fixture()
  f.req.check.expected=f.item.text=lineGoal
  Object.assign(f.item,{status:'ready',blockedBy:[]})
  const observationSnapshot=structuredClone(f.snapshot)
  f.item.status='accepted'
  const check=async (icon, label, prior=observationSnapshot)=>{
    const value=JSON.stringify({...lineSample,nodes:[['c',icon,label,'依赖线路保留状态图标']],blockers:[]})
    Object.assign(f.row,bindObservation(f.req,f.row,{actor:'operator',location:'panel.md#L2',field:'dependencyLines',value}))
    return (await executeNative(f.req,{snapshot:f.snapshot,command:f.command,observationSnapshot:prior})).status
  }
  assert.equal(await check('run','可接续'),'passed')
  assert.equal(await check('pass','已验收'),'blocked')
  assert.equal(await check('run','可接续',{...observationSnapshot,head:'old'}),'blocked')
  assert.equal(await check('run','可接续',{...observationSnapshot,projectId:'wrong'}),'blocked')
  assert.equal(await check('run','可接续',{...observationSnapshot,runs:[]}),'blocked')
})
test('draft equality cannot prove compound handoff obligations with arbitrary ticket numbers',async()=>{
  for(const host of ['codex','dsh']){
    const f=fixture(host)
    f.req.check.expected='#998 交接到同项目的新会话并保留草稿'
    assert.match((await f.run()).actual,/unsupported/)
    f.req.check.expected='新建一张发票，保留草稿'
    assert.match((await f.run()).actual,/unsupported/)
    f.req.check.expected='同项目中打开一次新会话，读取正确文件，预填未发送并保留原有草稿'
    assert.match((await f.run()).actual,/unsupported/)
    f.req.check.expected='保留原有草稿'
    assert.equal((await f.run()).status,'passed')
    f.req.check.expected='显示币种'
    Object.assign(f.row,bindObservation(f.req,f.row,{actor:'operator',field:'currency',value:'123',location:'native.md#L2'}))
    assert.match((await f.run()).actual,/mismatch currency/)
  }
})
