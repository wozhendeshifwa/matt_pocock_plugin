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
