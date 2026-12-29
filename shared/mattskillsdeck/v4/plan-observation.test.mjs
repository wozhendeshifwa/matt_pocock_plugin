import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { refreshObservation } from './native-observation.mjs'
import * as native from './native-check.mjs'
import {readFactory,writeFactory} from './store.mjs'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const actor='codex-'+'1'.repeat(64)
const findings=[
  {condition:'window',check:'view',actual:'桌面窗口数量为 1',location:'windows.md#L12'},
  {condition:'focus',check:'view',actual:'焦点停留在搜索框',location:'windows.md#L13'},
]
function fixture() {
  const loaded={source:'codex:factory-panel',build:'ba98cfe71324',projectId:'project',map:'42',head:'v1'}
  const request={id:'request',fingerprint:'fingerprint',head:'v1',projectId:'project',map:'42',criterion:'c',
    check:{stage:'native',runner:'native',host:'codex',sources:[],originals:[{criterion:'c',method:'codex'}],
      scenario:'窗口管理',expected:'窗口管理',inputs:{'c/host:codex:source':hash(loaded.source),'c/host:codex:build':hash(loaded.build)}}}
  const conditions=['window','focus'].map((id,i)=>({id,requirement:['仅打开一次','保持焦点'][i],
    checks:[{id:'view',method:'independent',role:'独立复核人',environment:'Codex / DSH 实装',
      evidence:'录屏帧号',procedure:'点击后逐帧回放',expected:['一个窗口','搜索栏聚焦'][i],version:'当前构建'}]}))
  const binding={projectId:'project',runId:'project/run',ticket:'ticket',criterion:'c',revision:1,repairRevision:4,
    kind:'test',head:'v1',integration:'commit',actor}
  const item={id:'c',text:'#43 窗口管理',needs:['test','codex','dsh','spec','quality'],plan:{conditions},
    contributors:[actor],evidence:[{op:'evidence',kind:'test',result:'pass',execution:true,actor,head:'v1',revision:6,
      ticketNode:'ticket',integration:'commit',certification:{binding,observation:hash('测试了两个窗口')}}]}
  const run={map:'42',runId:binding.runId,criteria:[item],execution:{c:{owner:actor}}}
  const refresh={...refreshObservation(request,loaded),draftPreserved:true,sent:false,result:'pass'}
  const options={actor,location:'window.png#frame4',findings:structuredClone(findings)}
  return {item,run,request,refresh,options,bind:()=>native.bindPlanObservation(run,request,refresh,options)}
}

test('a current host can prepare one reproducible digest covering each planned finding',()=>{
  const f=fixture()
  const row=f.bind()
  assert.deepEqual(row.findings,findings)
  assert.match(row.trace.value,/^[0-9a-f]{64}$/)
  assert.equal(row.trace.value,fixture().bind().trace.value)
  f.options.findings[0].actual='桌面窗口数量为 2'
  assert.notEqual(row.trace.value,f.bind().trace.value)
})

test('missing coverage, unsupported plans, placeholders and automatic requirements cannot use independent review',()=>{
  for (const change of [
    f=>delete f.item.plan.conditions,
    f=>f.item.plan.conditions[1].checks=[],
    f=>f.item.plan.conditions[0].checks[0].environment='DSH',
    f=>f.item.plan.conditions[0].checks[0].method='automatic',
    f=>f.item.plan.conditions[0].checks[0].method='unsupported',
    f=>f.item.plan.conditions[0].checks[0].role='未提供',
    f=>f.options.findings.pop(),
    f=>f.options.findings.reverse(),
    f=>f.options.findings[1]=f.options.findings[0],
    f=>f.options.findings[0].actual='一个窗口',
    f=>f.options.findings[0].actual='验证通过',
    f=>f.options.findings[0].location='../sample.md#L1',
    f=>f.options.findings[0].result='pass',
    f=>f.request.check.expected='汇率精确到三位小数',
    f=>f.item.plan.conditions[0].checks[0].expected='显示币种',
    f=>f.request.check.expected='保留草稿',
    f=>f.request.check.expected='依赖线路节点保留状态图标，常显条件编号、短标题和文字状态',
    f=>f.request.check.sources.push({id:'adopted'}),
    f=>f.request.check.runner='loaded-build',
    f=>f.refresh.sent=true,
    f=>f.refresh.actual='未刷新',
    f=>f.refresh.loaded.build='aaaaaaaaaaaa',
    f=>f.options.actor='other',
    f=>f.item.evidence[0].head='old',
  ]) {
    const f=fixture()
    change(f)
    assert.throws(f.bind,undefined,String(change))
  }
})

function reviewed(prepare) {
  const f=fixture()
  prepare?.(f)
  const row=f.bind()
  const base=f.item.evidence[0]
  const proof=n=>'.scratch/mattskillsdeck-v6/0000000001.rev/reports.md:'+n
  function report(kind,actor,revision) {
    const binding={...base.certification.binding,kind,actor}
    return {...base,kind,actor,revision,proof:proof(revision),certification:{binding,observation:hash(kind)}}
  }
  const spec=report('spec','codex-'+'2'.repeat(64),7)
  const quality=report('quality','codex-'+'3'.repeat(64),8)
  for (const approval of [spec,quality])
    approval.certification.planHosts={codex:row.trace.value,dsh:hash('DSH 现场')}
  f.item.evidence.push(spec,quality)
  const command={...report('codex',actor,9),map:'42',criterion:'c',revision:8,observation:{checks:[row]}}
  const snapshot={projectId:'project',head:'v1',runs:[f.run]}
  return {...f,row,spec,quality,command,execute:(sealed=true)=>native.executeNative(f.request,{snapshot,command,sealed})}
}

test('only two distinct current signatories can approve exactly this sealed host measurement',async()=>{
  assert.equal((await reviewed().execute()).status,'passed')
  assert.equal((await reviewed().execute(false)).status,'blocked')
  for (const change of [
    f=>f.item.evidence.pop(),
    f=>f.spec.certification.planHosts.codex=hash('另一份材料'),
    f=>f.spec.certification.planHosts.dsh=hash('不同 DSH 材料'),
    f=>f.quality.actor=f.quality.certification.binding.actor=f.spec.actor,
    f=>f.spec.actor=f.spec.certification.binding.actor=actor,
    f=>f.spec.revision=5,
    f=>f.quality.revision=10,
    f=>f.spec.certification.binding.repairRevision++,
    f=>f.spec.certification.binding.ticket='another',
    f=>f.quality.integration='old',
    f=>f.command.execution=false,
    f=>f.row.findings[0].actual='窗口数量变为 3',
    f=>f.row.findings[1].location='other.png#frame2',
    f=>f.row.draftDigests={before:'short',after:'short'},
    f=>f.item.plan.conditions[0].checks[0].procedure='再次点击',
  ]) {
    const f=reviewed()
    change(f)
    assert.equal((await f.execute()).status,'blocked',String(change))
  }
})

function ordinary(expected,field,value,method) {
  const f=fixture()
  f.item.text=f.request.check.scenario=f.request.check.expected=expected
  const [condition]=f.item.plan.conditions
  condition.requirement=expected
  Object.assign(condition.checks[0],{expected,method})
  f.item.plan.conditions=[condition]
  const row=native.bindObservation(f.request,f.refresh,{actor,location:'desktop.png#frame1',field,before:value,value})
  const command={op:'evidence',map:'42',criterion:'c',kind:'codex',actor,proof:'desktop.md#L1',
    result:'pass',observation:{checks:[row]}}
  const snapshot={projectId:'project',head:'v1',runs:[f.run]}
  return {...f,condition,runCheck:async()=>(await native.executeNative(f.request,{snapshot,command})).status}
}

test('the saved method controls currency receipts even when an adoption shares the original',async()=>{
  for (const method of ['unsupported','independent','unknown',undefined,'automatic']) {
    const f=ordinary('显示币种','currency','CNY',method)
    const expected=method==='automatic'?'passed':'blocked'
    assert.equal(await f.runCheck(),expected,method)
    f.request.check.sources=[{id:'additional'}]
    assert.equal(await f.runCheck(),expected,method)
    f.request.check.originals=[]
    assert.equal(await f.runCheck(),'passed','standalone historical regression still runs')
  }
})

test('a simple automatic value must cover the entire requirement and one check per required host',async()=>{
  const draft=text=>ordinary(text,'draftDigest',hash('fixture'),'automatic')
  assert.equal(await draft('保留草稿').runCheck(),'passed')
  assert.equal(await draft('保留草稿并恢复窗口焦点').runCheck(),'blocked')
  assert.equal(await draft('依赖线路节点保留状态图标，常显条件编号、短标题和文字状态。保留草稿').runCheck(),'blocked')
  assert.equal(await ordinary('金额保留两位小数','amount','12.39','automatic').runCheck(),'passed')
  for (const change of [
    f=>f.item.plan.conditions.push({...f.condition,id:'focus',requirement:'恢复焦点'}),
    f=>f.condition.checks.push({...f.condition.checks[0],id:'focus',expected:'恢复焦点'}),
    f=>f.condition.checks[0].expected='同一项目且保留草稿',
    f=>f.condition.requirement='同一项目且保留草稿',
    f=>f.condition.checks[0].environment='Codex',
    f=>f.condition.checks[0].environment='Windows',
    f=>f.item.needs.splice(f.item.needs.indexOf('dsh'),1),
    f=>f.condition.checks[0].evidence='未提供',
    f=>f.condition.checks.push({...f.condition.checks[0],id:'extra',method:'unsupported'}),
    f=>f.condition.checks.push({...f.condition.checks[0],id:'extra',method:'independent'}),
  ]) {
    const f=draft('保留草稿')
    change(f)
    assert.equal(await f.runCheck(),'blocked',String(change))
  }
  const split=draft('保留草稿')
  split.condition.checks[0].environment='Codex'
  split.condition.checks.push({...split.condition.checks[0],id:'second',environment:'DSH'})
  assert.equal(await split.runCheck(),'passed')
  split.condition.checks[1].method='independent'
  assert.equal(await split.runCheck(),'blocked')
})

test('an existing simple draft receipt cannot replace the rest of an independent plan',async()=>{
  const f=reviewed()
  f.request.check.expected='保留草稿和窗口焦点'
  const value=hash('fixture')
  const row=native.bindObservation(f.request,f.refresh,{actor,location:f.row.proof,
    field:'draftDigest',before:value,value})
  f.command.observation.checks=[row]
  assert.equal((await f.execute()).status,'blocked')
})

test('a compound draft requirement needs comparable digests as well as the other observations',()=>{
  const f=fixture()
  f.item.plan.conditions[1].requirement='保留草稿并恢复搜索框焦点'
  const before=hash('fixture')
  assert.throws(f.bind)
  f.refresh.draftDigests={before,after:hash('changed')}
  assert.throws(f.bind)
  f.refresh.draftDigests.after=before
  const row=f.bind()
  f.refresh.draftDigests={before:hash('other'),after:hash('other')}
  assert.notEqual(f.bind().trace.value,row.trace.value)
  f.options.findings.pop()
  assert.throws(f.bind)
})

async function preparedFactory(t) {
  const base=await mkdtemp(join(await realpath(tmpdir()),'plan-observation-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'recheck-child-routing'), work=join(base,'worker')
  await mkdir(join(root,'.scratch'),{recursive:true})
  await writeFile(join(root,'.scratch','remote.json'),JSON.stringify({
    42:{title:'窗口管理',body:'实施票 #43'},
    43:{title:'窗口管理',body:'## 验收条件\n- [ ] 仅打开一次\n- [ ] 保持焦点'}
  }))
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],
    {cwd:root,windowsHide:true,stdio:'pipe'})
  git('init','-q')
  git('remote','add','origin','https://github.com/fixture-team/fixture-project.git')
  await writeFile(join(root,'.gitignore'),'.scratch/\n')
  git('add','.gitignore')
  git('commit','-qm','baseline')
  git('worktree','add','-q','-b','worker',work)
  let snapshot=await readFactory(root)
  const apply=async (who,action,path=root)=>{
    const {projectId,revision,head}=snapshot
    snapshot=await writeFactory(path,{projectId,revision,head,map:'42',requestId:'step-'+revision,...action},
      undefined,who && (()=>who))
  }
  const plan={...fixture().item.plan,source:'#42',test:'窗口回放',negative:'窗口重复',regression:'auto'}
  await apply(null,{op:'create',target:{kind:'map',number:42,parent:null},title:'窗口管理',
    mode:'interactive',strategy:'standard',scope:'workflow',
    criteria:[{id:'c',text:'#43 窗口管理',needs:['test','codex','dsh'],dependsOn:[],plan}]})
  const counter={op:'counter',caseId:'duplicate',criterion:'c'}
  await apply(null,{...counter,action:'define',input:'双击',expected:'单窗口'})
  const step={op:'progress',criterion:'c',note:'窗口管理'}
  const confirm=async (condition,check,available)=>apply(actor,{op:'record',section:'preflight',entry:{
    criterion:'c',condition:condition.id,check:check.id,available,
    qualification:'独立窗口行为规格和质量审查人员',proof:available?'Codex 与 DSH 窗口录屏路径已核对':'DSH 窗口不可用'}})
  for(const condition of plan.conditions) for(const check of condition.checks) await confirm(condition,check,true)
  await apply(actor,{...step,state:'waiting',workerId:(await readFactory(work)).workerId})
  await apply(null,{op:'pause'})
  await apply(null,{op:'resume'})
  assert.equal(snapshot.runs[0].schedule.steps[0].reason,'preflight')
  const {routeWork}=await import('./continuation.mjs')
  const blocked=structuredClone(snapshot.runs[0])
  blocked.registrations=[{criterion:'c',head:snapshot.head,status:'invalidated',proofState:'missing-or-changed'}]
  routeWork(blocked,snapshot.head,snapshot.revision)
  assert.equal(blocked.schedule.steps[0].reason,'preflight')
  assert.match(blocked.next.join(' '),/environment/)
  assert.deepEqual(snapshot.runs[0].available,[])
  for(const condition of plan.conditions) for(const check of condition.checks) await confirm(condition,check,true)
  assert.equal(snapshot.runs[0].schedule.steps[0].action,'requeue')
  assert.deepEqual(snapshot.runs[0].available,['c'])
  assert.equal(snapshot.runs[0].criteria[0].status,'prepared')
  await apply(actor,{...step,state:'waiting',workerId:(await readFactory(work)).workerId})
  const last=plan.conditions.at(-1)
  await confirm(last,last.checks[0],false)
  await assert.rejects(apply('codex-'+'4'.repeat(64),{...step,state:'running'},work),/environment/)
  await confirm(last,last.checks[0],true)
  for (const state of ['running','ready']) await apply('codex-'+'4'.repeat(64),{...step,state},work)
  const folder='.scratch/mattskillsdeck-v6/0000000001.rev/'
  const save=async (key,line)=>{
    await writeFile(join(root,folder+key+'.md'),line)
    return folder+key+'.md:1'
  }
  return {apply,root,work,step,counter,save,current:()=>snapshot}
}

for(const host of ['codex','dsh']) test(host+' failure restores prerequisites before host retest',async t=>{
  const {apply,work,step,counter,save,current}=await preparedFactory(t)
  const evidence={op:'evidence',criterion:'c',result:'pass'}
  const routes=[]
  const capture=()=>routes.push(current().runs[0].schedule.steps[0])
  const builds=await native.expectedHosts()
  for(let round=0;round<=2;round++){
    const actual='双击仅打开一个窗口，轮次 '+round
    await apply(actor,{...counter,action:'verify',actual,proof:await save('counter'+round,actual),result:'pass'})
    await apply(actor,{...evidence,kind:'test',proof:await save('tests'+round,'窗口切换无焦点偏移，轮次 '+round)})
    if(round) capture()
    const [run]=current().runs
    const hosts={}
    let report
    for(const kind of ['codex','dsh']){
      const request=run.schedule.requests.find(r=>r.check.host===kind && r.check.stage==='native')
      const loaded={...builds[kind],projectId:current().projectId,map:'42',head:current().head}
      const row=native.bindPlanObservation(run,request,{
        ...refreshObservation(request,loaded),sent:false,draftPreserved:true,result:'pass'
      },{actor,location:kind+'.png#frame'+(round+2),findings})
      hosts[kind]=row.trace.value
      if(kind===host) report={...evidence,kind,proof:await save(kind+round,JSON.stringify({actual:row.actual,findings:row.findings})),observation:{checks:[row]}}
    }
    for(const [kind,n] of [['spec',2],['quality',3]]){
      if(round) await assert.rejects(apply(actor,report),/签署/)
      if(round===2 && kind==='quality'){
        const generic=await save('generic','仅审阅窗口重入保护，未核实双端观测')
        await apply('codex-'+'5'.repeat(64),{...evidence,kind,proof:generic})
        assert.equal(current().runs[0].schedule.steps[0].reason,'endorsements')
        await assert.rejects(apply(actor,report),/签署/)
      }
      const proof=await save(kind+round,JSON.stringify({planReview:1,kind,actual:kind+' 核查多次点击与焦点，轮次 '+round,hosts}))
      await apply('codex-'+String(n).repeat(64),{...evidence,kind,proof})
      if(round) capture()
    }
    if(round===2){
      await apply(actor,report)
      break
    }
    await apply(actor,{...evidence,kind:host,result:'fail',proof:host+' 重复窗口故障记录第 '+round+' 行'})
    await apply(actor,{...step,state:'waiting',workerId:(await readFactory(work)).workerId})
    for(const state of ['running','ready']) await apply('codex-'+'4'.repeat(64),{...step,state},work)
    capture()
  }
  const expected=[['verify',undefined],['review',['spec']],['review',['quality']],['retest',host]]
  assert.deepEqual(routes.map(s=>[s.action,s.kinds??s.kind]),[...expected,...expected])
  assert.notEqual(current().runs[0].status,'accepted')
})

async function signedHostReports(t){
  const factory=await preparedFactory(t)
  const {root,counter,save}=factory
  let snapshot=factory.current()
  const apply=async (...args)=>{await factory.apply(...args); snapshot=factory.current()}
  const actual='双击仅打开一个窗口'
  await apply(actor,{...counter,action:'verify',actual,proof:await save('counter',actual),result:'pass'})
  const evidence={op:'evidence',criterion:'c',result:'pass'}
  await apply(actor,{...evidence,kind:'test',proof:await save('tests','窗口切换 12 轮无焦点偏移')})
  const [run]=snapshot.runs
  const routes=[run.schedule.steps[0]]
  const builds=await native.expectedHosts()
  const reports={},hosts={}
  for (const kind of ['codex','dsh']) {
    const request=run.schedule.requests.find(r=>r.check.host===kind && r.check.stage==='native')
    const loaded={...builds[kind],projectId:snapshot.projectId,map:'42',head:snapshot.head}
    const row=native.bindPlanObservation(run,request,{
      ...refreshObservation(request,loaded),sent:false,draftPreserved:true,result:'pass'
    },{actor,location:kind+'.png#frame2',findings})
    hosts[kind]=row.trace.value
    const proof=await save(kind,JSON.stringify({actual:row.actual,findings:row.findings}))
    reports[kind]={...evidence,kind,proof,observation:{checks:[row]}}
  }
  await assert.rejects(apply(actor,reports.codex),/签署/)
  const original=reports.codex.observation.checks[0]
  const request=run.schedule.requests.find(r=>r.id===original.id)
  const legacy=native.bindObservation(request,original,{actor,location:original.proof,field:'currency',value:'CNY'})
  const proof=await save('legacy',legacy.actual)
  await assert.rejects(apply(actor,{...reports.codex,proof,observation:{checks:[legacy]}}),/签署/)
  const sign=async (kind,n,actual)=>{
    const proof=await save(kind,JSON.stringify({planReview:1,kind,actual,hosts}))
    await apply('codex-'+String(n).repeat(64),{...evidence,kind,proof})
  }
  await sign('spec',2,'核实多次点击、焦点落点和设计预期相符')
  routes.push(snapshot.runs[0].schedule.steps[0])
  await assert.rejects(apply(actor,reports.codex),/签署/)
  const generic=await save('initial-generic','首次仅审阅窗口重入保护，未核实双端观测')
  await apply('codex-'+'5'.repeat(64),{...evidence,kind:'quality',proof:generic})
  const gap=snapshot.runs[0].schedule.steps[0]
  assert.deepEqual([gap.reason,gap.kinds],['endorsements',['quality']])
  await assert.rejects(apply(actor,reports.codex),/签署/)
  await sign('quality',3,'审阅窗口打开的重入保护和焦点回归')
  routes.push(snapshot.runs[0].schedule.steps[0])
  assert.deepEqual(routes.map(s=>[s.action,s.kinds]),[['review',['spec']],['review',['quality']],['verify',undefined]])
  for (const conflict of [{condition:'foreign'},{check:'unknown'},{location:'../wrong.md#L2'}]) {
    const failure=structuredClone(reports.dsh)
    failure.result=failure.observation.checks[0].result='fail'
    Object.assign(failure.observation.checks[0].findings[0],conflict)
    await assert.rejects(apply(actor,failure),/宿主/)
  }
  const altered=structuredClone(reports.codex)
  const [tampered]=altered.observation.checks
  tampered.findings[0].location='other.md#L9'
  altered.proof=await save('altered',JSON.stringify({actual:tampered.actual,findings:tampered.findings}))
  await assert.rejects(apply(actor,{...altered,stageOnly:true}),/实测|签署|证据/)
  return {apply,root,save,reports,builds,get snapshot(){return snapshot}}
}
for(const first of ['codex','dsh'])test('paired pending host receipts survive the other append, first '+first,async t=>{
  const session=await signedHostReports(t)
  const {apply,root,reports}=session
  for(const kind of ['codex','dsh']){
    await apply(actor,{...reports[kind],stageOnly:true,requestId:'host-'+kind})
  }
  if(first==='dsh'){
    await apply(null,{op:'pause'})
    await apply(null,{op:'resume'})
  }
  for(const kind of [first,first==='codex'?'dsh':'codex']){
    const receipt=session.snapshot.runs[0].registrations.find(r=>r.requestId==='host-'+kind)
    assert.equal(receipt.status,'pending',kind)
    assert.equal(receipt.retry.requestId,'host-'+kind)
    await apply(actor,receipt.retry)
    if(kind===first)assert.notEqual(session.snapshot.runs[0].status,'accepted')
  }
  const confirmed=(await readFactory(root)).runs[0]
  assert.equal(confirmed.status,'accepted')
  for(const kind of ['codex','dsh'])assert.equal(confirmed.registrations.filter(r=>r.requestId==='host-'+kind&&r.status==='registered').length,1)
})
test('factory seals both independent originals before the owner reports either host and audits them on reload', async t=>{
  const session=await signedHostReports(t)
  const {apply,root,save,reports,builds}=session
  await apply(actor,reports.codex)
  const reverse=structuredClone(reports.codex)
  const [copied]=reverse.observation.checks
  reverse.proof='不同的外层说明'
  reverse.result=copied.result='fail'
  copied.actual+=' '
  copied.proof=copied.trace.location='new.png#frame8'
  await assert.rejects(apply(actor,reverse),/冲突/)
  assert.notEqual(session.snapshot.runs[0].status,'accepted')
  await apply(actor,reports.dsh)
  const read=async ()=>(await readFactory(root)).runs[0]
  assert.equal((await read()).status,'accepted',JSON.stringify(session.snapshot.runs[0].schedule.gate))
  const {registrations}=await read()
  assert.equal(registrations.length,7)
  for (const receipt of registrations) {
    assert.equal(receipt.status,'registered')
    assert.deepEqual(receipt.conditions,['window','focus'])
    if (['codex','dsh'].includes(receipt.kind)) {
      assert.equal(receipt.host,receipt.kind)
      assert.deepEqual(receipt.findings,findings)
      assert.equal(receipt.loaded[0].build,builds[receipt.host].build)
    }
  }
  await save('spec','签署后修改')
  assert.notEqual((await read()).status,'accepted')
})
test('only the measured graph schema can be signed',()=>{
  const f=fixture()
  const condition=f.item.plan.conditions[0]
  condition.requirement=condition.checks[0].expected='核对节点编号、状态、摘要、选中详情和阻塞来源'
  Object.assign(f.item,{status:'blocked',blockedBy:['dep']})
  const graph={lang:'zh',nodes:[['c','blocked','受阻',f.item.text]],selected:'c',detail:f.item.text,blockers:['dep']}
  const finding=f.options.findings[0]
  for(const extra of [{draft:'fixture'},{rules:[{draft:'fixture'}]},{layout:{zh:{draft:'fixture'}}},
      {nodes:[[...graph.nodes[0],{draft:'fixture'}]]},{blockers:[{draft:'fixture'}]}]){
    finding.measurement={...graph,...extra}
    assert.throws(f.bind)
  }
})

test('split and English behavioral requirements cannot be signed as text alone',()=>{
  for(const [method,first,second] of [
    ['dependencyLines','核对节点状态','选中详情和阻塞来源'],
    ['dependencyLines','核实依赖图','显示状态和摘要'],
    ['handoff','核实同一项目的交接文件','只打开一次，禁止发送'],
    ['handoff','Open once without sending','Check the handoff file in the same project'],
    ['handoff','仅在同项目打开一个新会话','预填未发送，保留原稿'],
    ['dependencyLines','Check dependency node IDs, statuses, summary and blockers','Keep focus'],
    ['handoff','同项目交接，只打开一次，不自动发送','保持焦点'],
    ['handoff','Open a new conversation in the same project','Prefill without sending'],
  ]){
    const f=fixture()
    f.refresh.draftDigests={before:hash('fixture'),after:hash('fixture')}
    f.item.plan.conditions[0].requirement=first
    f.item.plan.conditions[1].requirement=second
    assert.throws(f.bind,new RegExp('missing .*'+method),first)
  }
})

test('handoff filename validation alone does not claim a window operation',()=>{
  const f=fixture()
  f.item.plan.conditions[0].requirement='交接文件的路径不得含非法字符'
  assert.equal(f.bind().trace.field,'planReview')
})

test('planned graph findings are measured before signing and rechecked on execution',async()=>{
  const f=reviewed(({item,options})=>{
    const condition=item.plan.conditions[0]
    condition.requirement=condition.checks[0].expected='核对节点编号、状态、摘要、选中详情和阻塞来源'
    Object.assign(item,{status:'blocked',blockedBy:['dep']})
    options.findings[0].measurement={lang:'zh',nodes:[['c','blocked','受阻',item.text]],
      selected:'c',detail:item.text,blockers:['dep']}
  })
  assert.equal((await f.execute()).status,'passed')
  f.row.findings[0].measurement.nodes[0][3]=''
  assert.match((await f.execute()).actual,/missing window.view.c.summary/)
  delete f.row.findings[0].measurement
  assert.throws(f.bind,/missing window.view.dependencyLines/)
})

test('unrelated plans distinguish unsupported, missing and contradictory evidence',async()=>{
  const f=reviewed()
  const check=f.item.plan.conditions[1].checks[0]
  check.method='unrecognized'
  assert.match((await f.execute()).actual,/unsupported focus.view/)
  check.method='independent'
  f.row.findings.pop()
  assert.match((await f.execute()).actual,/missing focus.view/)
  const unrelated=ordinary('显示币种','currency','123','automatic')
  assert.equal(await unrelated.runCheck(),'blocked')
})

test('a handoff goal cannot disappear behind unrelated free-text findings',()=>{
  const f=fixture()
  f.request.check.expected=f.item.text='按项目打开交接文件并预填新会话，保留草稿'
  f.refresh.draftDigests={before:hash('sample'),after:hash('sample')}
  assert.throws(f.bind,/missing handoff/)
})

test('handoff review compares host readbacks even if the original draft stayed identical',async()=>{
  for (const ticket of [218,9017]) {
    const f=fixture()
    f.item.text=f.request.check.expected='#'+ticket+' 同项目交接，正确交接文件，仅打开一次，预填未发送，保留草稿'
    const condition=f.item.plan.conditions[0]
    condition.requirement=condition.checks[0].expected=f.item.text
    const file='C:/project/.scratch/handoff/20261226-120000-100-note.md'
    const origin={id:'origin',projectId:'project',projectRoot:'C:/project',draft:'private fixture',sentCount:2}
    const target={id:'new',projectId:'project',draft:'Read handoff record '+file+' (file '+file.split('/').at(-1)+').\n\nProject: C:/project',sentCount:0}
    const finding=f.options.findings[0]
    f.refresh.draftDigests={before:hash(origin.draft),after:hash(origin.draft)}
    assert.throws(f.bind,/missing window.view.handoff/)
    const read=async()=>state
    let state={active:'origin',sessions:[origin],handoffPath:file}
    const finish=await native.observeHandoff(read)
    const measure=async(next=target,old=origin,extra=[])=>{
      state={active:'new',sessions:[old,next,...extra]}
      finding.measurement=await finish()
      assert.ok(!JSON.stringify(finding).includes(origin.draft))
      assert.ok(!JSON.stringify(finding).includes('Read handoff'))
    }
    await measure()
    const valid=f.bind()
    assert.equal(valid.trace.field,'planReview')
    const mixed=fixture()
    const graph=mixed.item.plan.conditions[0]
    graph.requirement=graph.checks[0].expected='核对节点编号、状态、摘要、选中详情和阻塞来源'
    Object.assign(mixed.item,{status:'blocked',blockedBy:[]})
    mixed.options.findings[0].measurement={lang:'zh',nodes:[['c','blocked','受阻',mixed.item.text]],
      selected:'c',detail:mixed.item.text,blockers:[]}
    const handoff=mixed.item.plan.conditions[1]
    handoff.requirement=handoff.checks[0].expected='核对项目、交接文件、新会话数量、预填未发送和原稿保留，草稿摘要相同但项目错误不能通过'
    mixed.options.findings[1].measurement=structuredClone(finding.measurement)
    mixed.item.plan.conditions.push({id:'privacy',requirement:'使用隔离数据，不发送真实消息，不记录草稿原文',
      checks:[{...handoff.checks[0],expected:'隔离数据不会泄露'}]})
    mixed.options.findings.push({condition:'privacy',check:'view',actual:'报告仅包含两个不可逆摘要',location:'review.md#L14'})
    mixed.refresh.draftDigests=f.refresh.draftDigests
    assert.equal(mixed.bind().trace.field,'planReview')
    const signed=reviewed(g=>{
      g.item.plan=f.item.plan
      g.options.findings=structuredClone(f.options.findings)
      g.refresh.draftDigests=f.refresh.draftDigests
    })
    assert.equal((await signed.execute()).status,'passed')
    signed.row.findings[0].measurement.project='wrong'
    assert.match((await signed.execute()).actual,/mismatch window.view.project/)
    signed.row.findings[0].measurement.project='project'
    signed.item.evidence.pop()
    assert.equal((await signed.execute()).status,'blocked')
    for (const [field,change] of [['project',{projectId:'wrong'}],['file',{draft:target.draft.replaceAll('note','wrong')}],
      ['prefill',{draft:''}],['sent',{sentCount:1}]]){
      await measure({...target,...change})
      assert.throws(f.bind,new RegExp('mismatch window.view.'+field))
    }
    await measure(target,origin,[{...target,id:'another'}])
    assert.throws(f.bind,/mismatch window.view.count/)
    await measure(target,{...origin,draft:'changed'})
    assert.throws(f.bind,/mismatch window.view.original/)
    await measure({...target,sentCount:undefined})
    assert.throws(f.bind,/missing window.view.sent/)
    for(const root of ['C:/other','C:/project2','C:/project/../other']){
      state={active:'origin',sessions:[origin],handoffPath:file.replace('C:/project',root)}
      const finishWrong=await native.observeHandoff(read)
      state={active:'new',sessions:[origin,{...target,draft:target.draft.replaceAll('C:/project',root)}]}
      finding.measurement=await finishWrong()
      assert.throws(f.bind,/window.view.file/)
    }
  }
})
