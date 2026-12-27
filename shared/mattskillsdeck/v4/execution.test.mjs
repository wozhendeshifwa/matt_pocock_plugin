import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {authorizeExecution, executionFacts, deliveryFact} from './execution.mjs'

const owner='codex-'+'1'.repeat(64), worker='codex-'+'2'.repeat(64), other='dsh-'+'3'.repeat(64)
const tree='4'.repeat(64)
function fixture(strategy='standard'){
  const run={runId:'project/run',strategy,head:'base',scope:'workflow',target:{kind:'map'},events:[],
    criteria:['a','b','c'].map((id,i)=>({id,text:'#'+(i+2)+' test',counters:[{}],blockedBy:i===2?['a']:[]}))}
  function write(actor,criterion,state,fields={}){
    const event={execution:true,op:'progress',actor,criterion,state,head:'base',revision:run.events.length+1,...(fields.workerId?{inputs:{modules:[criterion+'.mjs']}}:{}),...fields}
    authorizeExecution([run],run,event)
    run.events.push(event)
    return executionFacts(run)
  }
  return {run,write}
}

test('dispatch is queued until separate context acknowledges, only worker can report once',()=>{
  const {write}=fixture()
  assert.equal(write(owner,'a','waiting',{workerId:tree}).a.phase,'queued')
  assert.throws(()=>write(owner,'a','running',{sourceWorker:tree}))
  assert.throws(()=>write(worker,'b','running',{sourceWorker:tree}))
  assert.throws(()=>write(worker,'a','ready',{sourceWorker:tree}))
  assert.equal(write(worker,'a','running',{sourceWorker:tree}).a.phase,'running')
  assert.throws(()=>write(other,'a','ready',{sourceWorker:tree}))
  assert.throws(()=>write(owner,'a','ready'))
  assert.equal(write(worker,'a','ready',{sourceWorker:tree,workerHead:'v'}).a.candidate,'v')
  assert.throws(()=>write(worker,'a','ready',{sourceWorker:tree}))
})

for(const strategy of ['standard','parallel','persistent']) test(strategy+' blocks conflicts but leaves isolated work available',()=>{
  const {write,run}=fixture(strategy)
  write(owner,'a','waiting',{workerId:tree})
  assert.throws(()=>write(owner,'c','waiting',{workerId:'5'.repeat(64)}))
  assert.throws(()=>write(owner,'b','waiting',{workerId:tree}))
  assert.throws(()=>write(other,'b','waiting',{workerId:'6'.repeat(64)}))
  assert.throws(()=>write(owner,'b','waiting',{workerId:'6'.repeat(64),inputs:{modules:['A.mjs']}}))
  write(owner,'b','waiting',{workerId:'6'.repeat(64)})
  write(worker,'a','running',{sourceWorker:tree})
  run.events.push({op:'pause'})
  assert.equal(executionFacts(run).a.phase,'stopPending')
  run.events.push({op:'resume'})
  assert.throws(()=>write(worker,'a','ready',{sourceWorker:tree}))
  assert.throws(()=>write(owner,'a','waiting',{workerId:tree}))
})

test('persisted ownership is derived by the host twice and survives a fresh read',async t=>{
  const {mkdir,mkdtemp,rm,realpath}=await import('node:fs/promises')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const {readFactory,writeFactory}=await import('./store.mjs')
  const base=await mkdtemp(join(await realpath(tmpdir()),'execution-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'child-routing')
  await mkdir(root)
  let state=await readFactory(root)
  const command=fields=>({projectId:state.projectId,revision:state.revision,map:'42',requestId:'request-'+state.revision,head:state.head,...fields})
  state=await writeFactory(root,command({op:'create',title:'Map',mode:'interactive',strategy:'standard',scope:'workflow',
    criteria:[{id:'a',text:'#43 check',needs:['test'],dependsOn:[]}]}))
  state=await writeFactory(root,command({op:'counter',action:'define',caseId:'case',criterion:'a',input:'x',expected:'y'}))
  const queue=command({op:'progress',state:'waiting',criterion:'a',workerId:tree,note:'queue',actor:'fake'})
  let count=0
  await assert.rejects(writeFactory(root,queue,undefined,()=>++count===1?owner:other),/session changed/)
  assert.equal((await readFactory(root)).revision,2)
  await writeFactory(root,queue,undefined,()=>owner)
  const saved=await readFactory(root)
  assert.equal(saved.runs[0].execution.a.owner,owner)
  assert.equal(saved.runs[0].execution.a.phase,'queued')
  await assert.rejects(writeFactory(root,queue,undefined,()=>other),/requestId/)
})

test('linked worktree starts independently and its candidate must belong to the integrated history',async t=>{
  const {mkdir,mkdtemp,rm,realpath,writeFile}=await import('node:fs/promises')
  const {execFileSync}=await import('node:child_process')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const {readFactory,writeFactory}=await import('./store.mjs')
  const base=await mkdtemp(join(await realpath(tmpdir()),'linked-execution-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'child-routing'), work=join(base,'worker')
  await mkdir(root)
  const git=(cwd,...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],
    {cwd,windowsHide:true,encoding:'utf8',stdio:'pipe'}).trim()
  git(root,'init','-q')
  git(root,'remote','add','origin','https://github.com/fixture-team/fixture-project.git')
  await writeFile(join(root,'.gitignore'),'.scratch/\n')
  git(root,'add','.gitignore')
  git(root,'commit','-qm','baseline')
  git(root,'worktree','add','-q','-b','worker',work)
  const apply=async (path,actor,fields)=>{
    const {projectId,revision,head}=await readFactory(path)
    return writeFactory(path,{projectId,revision,head,map:'42',requestId:'step-'+revision,...fields},undefined,actor && (()=>actor))
  }
  await apply(root,null,{op:'create',title:'Map',mode:'interactive',strategy:'standard',scope:'workflow',
    criteria:[{id:'a',text:'#43 草稿保持一致',needs:['test','codex'],dependsOn:[]}]})
  const item={criterion:'a'}
  const check={...item,op:'counter',caseId:'case'}
  await apply(root,null,{...check,action:'define',input:'x',expected:'y'})
  const workerId=(await readFactory(work)).workerId
  assert.ok(workerId)
  const progress={...item,op:'progress',note:'testing'}
  await apply(root,owner,{...progress,state:'waiting',workerId})
  await apply(work,worker,{...progress,state:'running'})
  await assert.rejects(apply(root,null,{op:'retire',confirmed:true,stopReceipt:{actor:'fake',confirmed:true,proof:'text'}}),/停止/)
  await assert.rejects(apply(root,null,{op:'revise',confirmed:true,criteria:[]}),/停止/)
  await writeFile(join(work,'feature'),'sample')
  await assert.rejects(apply(work,worker,{...progress,state:'ready'}),/干净/)
  git(work,'add','feature')
  git(work,'commit','-qm','feature')
  const ready=await apply(work,worker,{...progress,state:'ready'})
  const commit=git(work,'rev-parse','HEAD')
  assert.equal(ready.runs[0].execution.a.commit,commit)
  const verify={...check,action:'verify',result:'pass',actual:'visible',proof:'sample.log:7'}
  await assert.rejects(apply(root,owner,verify),/集成/)
  git(root,'merge','--ff-only',commit)
  await assert.rejects(apply(root,owner,verify),/原始观察/)
  const folder='.scratch/mattskillsdeck-v6/0000000001.rev/'
  const source=folder+'actual.md'
  await writeFile(join(root,source),['反例输入 x 输出 y，未采纳错误实现','回归运行 17 项断言无差异','逐条核实需求 43 的输入和输出','无','核查提交差异后确认未写入工作区外文件'].join('\n'))
  verify.proof=source+':1'
  await assert.rejects(apply(root,owner,verify),/原始观察/)
  verify.actual='反例输入 x 输出 y，未采纳错误实现'
  const {projectId,revision,head}=await readFactory(root)
  const report={projectId,revision,head,map:'42',requestId:'register-case',...verify}
  // Lose the executor immediately before publication. Only a pending intent may survive.
  await assert.rejects(writeFactory(root,report,()=>{throw Error('interrupted')},()=>owner),/interrupted/)
  const pending=await readFactory(root)
  assert.equal(pending.revision,revision)
  const [intent]=pending.runs[0].registrations
  assert.equal(intent.status,'pending')
  assert.equal(intent.failures[0].step,'append')
  assert.equal(intent.runId,pending.runs[0].runId)
  assert.equal(intent.ticket,43)
  assert.deepEqual(intent.conditions,['a'])
  assert.equal(intent.actor,owner)
  // An unrelated note may advance the project revision before the restart.
  await apply(root,null,{op:'record',section:'correction',entry:{
    criterion:'a',method:'counter:case',change:'保留现场验收记录以供复查',proof:'fixture feedback #43'}})
  const retry=(await readFactory(root)).runs[0].registrations[0].retry
  assert.equal(retry.revision,revision+1)
  assert.equal(retry.requestId,report.requestId)
  await assert.rejects(writeFactory(root,retry,undefined,()=>other),/主管|身份/)
  for (const wrong of [{ticket:45},{host:'dsh'},{conditions:['b']},{runId:'another'}]) {
    await assert.rejects(writeFactory(root,{...retry,registration:{...retry.registration,...wrong}},undefined,()=>owner),/登记/)
  }
  await assert.rejects(writeFactory(root,{...retry,head:tree},undefined,()=>owner),/stale/)
  await assert.rejects(writeFactory(root,{...retry,result:'fail'},undefined,()=>owner),/Conflicting/)
  // Discard the response, then replay after a full reload.
  await writeFactory(root,retry,undefined,()=>owner)
  const integrated=await writeFactory(root,retry,undefined,()=>owner)
  assert.equal(integrated.revision,revision+2)
  assert.equal((await apply(root,owner,verify)).revision,revision+2)
  assert.equal(integrated.runs[0].registrations.length,1)
  assert.deepEqual(integrated.runs[0].registrations[0].failures,intent.failures)
  assert.equal(integrated.runs[0].registrations[0].status,'registered')
  assert.equal((await readFactory(root)).runs[0].registrations[0].revision,revision+2)
  assert.equal(integrated.runs[0].execution.a.integration,commit)
  // A legacy report can lack an intent. Restore only the original verified
  // entry, never an additional passing event or a replacement proof.
  const {createHash}=await import('node:crypto')
  const receiptDir=join(root,folder,'registration-'+createHash('sha256').update(report.requestId).digest('hex'))
  const {rename}=await import('node:fs/promises')
  await rename(receiptDir,join(root,folder,'legacy-fixture'))
  assert.equal((await readFactory(root)).runs[0].registrations,undefined)
  const recovered=await apply(root,owner,verify)
  assert.equal(recovered.revision,integrated.revision)
  assert.deepEqual(recovered.runs[0].registrations,[{...integrated.runs[0].registrations[0],failures:[]}])
  await assert.rejects(apply(root,owner,{...verify,result:'fail'}),/冲突/)
  assert.equal((await readFactory(root)).revision,integrated.revision)
  await apply(root,owner,{...verify,result:'fail',actual:'错误实现被采纳',proof:'观察到反例失败，输出错误'})
  await apply(root,owner,{...check,action:'repair',diagnosis:'预期值选择有误',fix:'修正夹具并重跑'})
  await assert.rejects(apply(root,owner,verify),/复用/)
  await writeFile(join(root,folder+'retest.md'),'第 2 轮复测\n'+verify.actual)
  await apply(root,owner,{...verify,proof:folder+'retest.md:2'})
  const sign=(actor,kind,n)=>apply(root,actor,{...item,op:'evidence',kind,result:'pass',proof:source+':'+n})
  const tested=await sign(owner,'test',2)
  const request=tested.runs[0].schedule.requests.find(r=>r.check.host==='codex' && r.check.stage==='native')
  assert.ok(request)
  const {bindObservation,expectedHosts}=await import('./native-check.mjs')
  const {refreshObservation}=await import('./native-observation.mjs')
  const loaded={...(await expectedHosts()).codex,projectId:tested.projectId,map:'42',head:tested.head}
  const row=bindObservation(request,{...refreshObservation(request,loaded),result:'pass',sent:false,draftPreserved:true},
    {actor:owner,field:'draftDigest',before:tree,value:tree,location:'desktop.png#frame7'})
  await writeFile(join(root,folder+'desktop.md'),row.actual)
  await assert.rejects(apply(root,owner,{...item,op:'evidence',kind:'codex',result:'pass',
    proof:folder+'desktop.md:1',observation:{checks:[{...row,host:'dsh'}]}}),/宿主/)
  const reported=await apply(root,owner,{...item,op:'evidence',kind:'codex',result:'pass',
    proof:folder+'desktop.md:1',observation:{checks:[row]}})
  assert.equal(reported.runs[0].schedule.requests.find(r=>r.id===request.id)?.status,'passed')
  const failure={...item,op:'evidence',kind:'codex',result:'fail',proof:'刷新后草稿丢失，未能保存原件'}
  const failedCheck={id:row.id,result:'fail',host:'codex'}
  const failedReport={...failure,projectId,head,map:'42',revision:reported.revision,requestId:'lost-draft'}
  // A second, independently sealed line must not mask a conflicting identity.
  await writeFile(join(root,folder+'another.md'),'复测 '+row.actual)
  const conflicts={
    id:{id:'other-ticket'},
    fingerprint:{fingerprint:'f'.repeat(64)},
    build:{loaded:{...loaded,build:'000000000000'}},
    condition:{findings:[{condition:'another',check:'other',actual:'错票测量数据',location:'wrong.md#L1'}]},
    proof:{proof:'wrong.md#L1'},
    source:{loaded:{...loaded,source:'dsh:factory-panel'}},
    head:{loaded:{...loaded,head:'old'}},
    kind:{trace:{...row.trace,kind:'dsh'}},
    actor:{trace:{...row.trace,actor:worker}},
    traceHead:{trace:{...row.trace,head:'old'}},
    traceId:{trace:{...row.trace,id:'other-ticket'}},
    traceFingerprint:{trace:{...row.trace,fingerprint:tree}},
  }
  for (const [name,conflict] of Object.entries(conflicts)) {
    for (const result of ['fail','pass']) for (const stageOnly of [false,true]) {
      const observation={checks:[{...row,result,...conflict}]}
      const command={...failedReport,result,observation,...(stageOnly && {stageOnly})}
      if (result==='pass') command.proof=folder+'another.md:1'
      await assert.rejects(writeFactory(root,command,undefined,()=>owner),/宿主/,name+' '+result+' stageOnly='+stageOnly)
    }
  }
  for (const conflict of [{host:'dsh'},{head:'old'},{loaded:{source:'dsh:factory-panel'}},
    {loaded:{projectId:'other'}},{loaded:{map:'43'}},{loaded:{head:'old'}},
    {trace:{kind:'dsh'}},{trace:{head:'old'}},{trace:{actor:worker}}]) {
    for (const stageOnly of [false,true]) {
      const observation={checks:[{...failedCheck,...conflict}]}
      await assert.rejects(writeFactory(root,{...failedReport,...(stageOnly && {stageOnly}),observation},undefined,()=>owner),/宿主/)
    }
  }
  await assert.rejects(writeFactory(root,{...failedReport,observation:{checks:[row]}},undefined,()=>owner),/宿主/)
  await assert.rejects(writeFactory(root,{...failedReport,observation:{checks:[failedCheck,failedCheck]}},undefined,()=>owner),/宿主/)
  // A verdict cannot be reversed by editing prose, dropping the trace or
  // spelling the same Windows file differently.
  for (const delta of [{},{actual:row.actual+' '},{actual:'改写原观察'},
      {proof:'DESKTOP.png#frame7',trace:{...row.trace,location:'DESKTOP.png#frame7'}},
      {actual:'另一个结论',proof:'DESKTOP.png#frame7',trace:null}]) {
    const reversal={...failedReport,observation:{checks:[{...row,result:'fail',...delta}]}}
    for (const stageOnly of [false,true])
      await assert.rejects(writeFactory(root,{...reversal,...(stageOnly && {stageOnly})},undefined,()=>owner),/冲突/)
  }
  for (const proof of ['  ./'+folder+'Desktop.md:01 说明',(folder+'desktop.md:1').replaceAll('/','\\'),'DESKTOP.png#frame7'])
    await assert.rejects(writeFactory(root,{...failedReport,proof},undefined,()=>owner),/冲突/)
  const unchanged=await readFactory(root)
  assert.equal(unchanged.revision,reported.revision)
  assert.deepEqual(unchanged.runs[0].registrations,reported.runs[0].registrations)
  assert.equal(unchanged.runs[0].schedule.requests.find(r=>r.id===request.id)?.status,'passed')
  await assert.rejects(sign(other,'spec',2),/复用/)
  const fourth='codex-'+'5'.repeat(64)
  const stage=(actor,kind,n)=>apply(root,actor,{...item,op:'evidence',kind,result:'pass',proof:source+':'+n,
    requestId:'stage-'+kind,stageOnly:true})
  await stage(other,'spec',3)
  const staged=await stage(fourth,'quality',5)
  const waiting=staged.runs[0].registrations.filter(row=>row.status==='pending')
  assert.equal(waiting.length,2)
  const first=await writeFactory(root,waiting.find(row=>row.kind==='spec').retry,undefined,()=>other)
  const second=first.runs[0].registrations.find(row=>row.requestId==='stage-quality')
  assert.equal(second.status,'pending')
  assert.equal(second.retry.revision,first.revision)
  await assert.rejects(sign(fourth,'quality',3),/复用/)
  await assert.rejects(sign(fourth,'quality',4),/原始观察/)
  await assert.rejects(sign(worker,'quality',5),/独立/)
  const passed=await writeFactory(root,second.retry,undefined,()=>fourth)
  assert.equal(passed.runs[0].registrations.find(row=>row.result==='fail').proofState,'unverified')
  assert.equal(passed.runs[0].registrations.find(row=>row.requestId==='stage-quality').status,'registered')
  assert.equal(passed.runs[0].status,'accepted')
  assert.equal(passed.runs[0].criteria[0].acceptance.sources.length,5)
  // Restart the reader with a different reporter build, leaving the target tree untouched.
  const changedBuild=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',`
    import {registerHooks} from 'node:module'
    registerHooks({load(url,context,next){
      if(url.endsWith('/build-factory.mjs'))return {format:'module',shortCircuit:true,
        source:"export async function factoryBuildId(){return 'fedcba987654'}"}
      return next(url,context)
    }})
    const {readFactory}=await import(${JSON.stringify(new URL('./store.mjs',import.meta.url).href)})
    const snapshot=await readFactory(process.argv[1])
    console.log(JSON.stringify(snapshot.runs[0].progressSummary))
  `,root],{windowsHide:true,encoding:'utf8'}))
  assert.equal(changedBuild.counts.historical,1)
  assert.equal(changedBuild.counts.current,0)
  assert.ok(changedBuild.rows[0].revalidation.reasons.includes('a/host:codex:build'))
  assert.ok(changedBuild.rows[0].revalidation.redo.some(p=>p.host==='codex'&&p.requestId))
  const history=passed.runs[0].registrations
  assert.equal(history.length,7)
  assert.ok(history.every(r=>r.status==='registered' && r.ticket===43 && r.integration===commit))
  assert.equal(history.filter(r=>r.result==='fail').length,1)
  assert.equal(history.find(r=>r.kind==='spec').actor,other)
  assert.equal(history.find(r=>r.kind==='quality').actor,fourth)
  assert.equal(history.find(r=>r.kind==='codex').host,'codex')
  await writeFile(join(root,folder+'desktop.md'),'修改后的记录')
  assert.equal((await readFactory(root)).runs[0].registrations.find(r=>r.kind==='codex').status,'invalidated')
  assert.notEqual((await readFactory(root)).runs[0].status,'accepted')
  await writeFile(join(root,folder+'desktop.md'),row.actual)
  assert.equal((await readFactory(root)).runs[0].status,'accepted')
  git(root,'commit','--allow-empty','-qm','same tree')
  const changed=await readFactory(root)
  assert.notEqual(changed.runs[0].status,'accepted')
  assert.notEqual(changed.runs[0].execution.a.phase,'accepted')
  await assert.rejects(apply(root,owner,{...failure,observation:{checks:[failedCheck]}}),/宿主/)
  const current=changed.runs[0].schedule.requests.find(r=>r.check.host==='codex' && r.check.stage==='native')
  const failed=await apply(root,owner,{...failure,observation:{checks:[{...failedCheck,id:current.id}]}})
  assert.equal(failed.runs[0].registrations.find(r=>r.revision===failed.revision)?.proofState,'unverified')
  const noRow=await apply(root,owner,{...failure,proof:'刷新时面板意外退出，未能采集检查记录'})
  assert.equal(noRow.runs[0].criteria[0].status,'rework')
  assert.equal(noRow.runs[0].registrations.find(r=>r.revision===noRow.revision)?.proofState,'unverified')
})

test('a revised condition cannot reuse the earlier observation, whose original binding remains readable',async()=>{
  const {duplicateReport,registration}=await import('./registration.mjs')
  const plan=id=>[{id:'a',text:'#43 draft',plan:{conditions:[{id,checks:[]}]}}]
  const command={op:'evidence',map:'42',revision:1,criterion:'a',execution:true,requestId:'source',actor:owner,
    kind:'test',head:tree,result:'pass',proof:'tests.md:1'}
  const log=[{}, {command}]
  const run={target:{kind:'map'},map:'42',criteria:plan('new'),events:[
    {op:'create',criteria:plan('original'),revision:1},
    {...command,revision:2},
    {op:'revise',criteria:plan('new'),revision:3,affected:['a']}]}
  assert.deepEqual(registration(run,log[1]).conditions,['original'])
  assert.equal(duplicateReport(log,run,{...command,requestId:'reuse',revision:3}),undefined)
})

test('deployment readback needs current acceptance, latest success and exact integration',async()=>{
  const run={map:'42',runId:'r',head:'h',status:'accepted',execution:{a:{phase:'accepted',integration:'abc'}}}
  const deployment={id:7,sha:'abc',environment:'staging'}
  const status={id:8,state:'success',created_at:'2026-01-01T01:00:00Z',environment:'staging'}
  const read=()=>deliveryFact('.',run.map,'a','7',{
    readFactory:async()=>({runs:[run],revision:1,head:'h',projectId:'test'}),
    githubRepository:async()=> 'owner/repo',
    githubRead:async(_,args)=>{
      assert.equal(args[2],'GET')
      return {stdout:JSON.stringify(args.at(-1).includes('statuses')?[status]:deployment)}
    }
  })
  assert.equal((await read()).environment,'staging')
  status.state='pending'
  await assert.rejects(read(),/交付/)
  status.state='success'
  deployment.sha='other'
  await assert.rejects(read(),/交付/)
  run.status='stale'
  await assert.rejects(read(),/验收/)
})

test('a running single ticket must stop before reassignment',()=>{
  const {run,write}=fixture()
  run.target={kind:'standalone'}
  write(owner,'a','running')
  assert.throws(()=>write(owner,'a','waiting',{workerId:tree}),/改派/)
  run.events.push({op:'pause'},{op:'resume'})
  assert.throws(()=>write(other,'a','blocked'))
  assert.equal(write(owner,'a','blocked').a.phase,'stopped')
  assert.equal(write(other,'a','waiting',{workerId:tree}).a.phase,'queued')
})

test('handoff during isolated work observes the original worker then commissions fresh verification', async()=>{
  const {liveHandoff}=await import('./handoff-binding.mjs')
  const {run,write}=fixture()
  const a=run.criteria[0]
  Object.assign(run,{mode:'autonomous',map:'42',nodes:['node'],status:'waiting'})
  const snap={projectId:'project',head:run.head,revision:1,runs:[run]}
  const adapter={readFactory:async()=>snap, checkDispatchTarget:async()=>{}}
  const scope={projectId:snap.projectId,map:run.map,runId:run.runId,scope:run.scope,strategy:run.strategy,
    target:run.target,revision:1,head:run.head,narrow:{},relayOwner:owner}
  run.execution=write(owner,'a','waiting',{workerId:tree})
  a.status='waiting'
  const save=()=>liveHandoff('.',scope,adapter,true,'lead',{forced:true})
  const receipt=await save()
  assert.equal(receipt.continuity.action,'observe')
  assert.deepEqual(await liveHandoff('.',receipt,adapter),receipt)
  run.execution=write(worker,'a','running',{sourceWorker:tree})
  snap.revision++; a.status=run.status='running'
  await assert.rejects(liveHandoff('.',receipt,adapter))
  const accept=()=>liveHandoff('.',receipt,adapter,false,undefined,{reader:'receiver'})
  assert.equal((await accept()).continuity.action,'observe')
  const event=run.events.at(-1)
  for (const delta of [{actor:owner},{sourceWorker:'6'.repeat(64)},{op:'pause'},{revision:4}]) {
    run.events[1]={...event,...delta}
    await assert.rejects(accept)
  }
  run.events[1]=event
  const read=()=>liveHandoff('.',receipt,adapter,true,undefined,{reader:'receiver'})
  assert.equal((await read()).continuity.action,'observe')
  assert.throws(()=>write(other,'a','waiting',{workerId:tree}))
  const live=run.execution.a
  for(const delta of [{workspace:'5'.repeat(64)},{owner:other},{phase:'stopPending'}]){
    run.execution.a={...live,...delta}
    await assert.rejects(read)
  }
  run.execution.a=live
  run.execution=write(worker,'a','ready',{sourceWorker:tree,workerHead:tree,commit:'b'.repeat(40)})
  snap.revision++; a.status=run.status='ready'; a.missing=['test','spec','quality']
  assert.equal((await read()).continuity.action,'reverify')
  assert.equal((await accept()).continuity.action,'reverify')
  assert.throws(()=>authorizeExecution([run],run,{actor:other,criterion:'a',op:'evidence',kind:'test'}))
  a.missing=['quality']; a.counters[0].status='passed'
  assert.equal((await read()).continuity.action,'review')
  a.status='accepted'; run.execution=executionFacts(run); run.available=['b']
  assert.equal((await save()).continuity.action,'next')
  run.status='accepted'
  await assert.rejects(save)
})

test('real forced relay across integration, new worker, fresh counter and next ticket',async t=>{
  const {mkdir,mkdtemp,rm,realpath,writeFile}=await import('node:fs/promises')
  const {execFileSync}=await import('node:child_process')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const {createHash}=await import('node:crypto')
  const {liveHandoff}=await import('./handoff-binding.mjs')
  const {readFactory,writeFactory}=await import('./store.mjs')
  const base=await mkdtemp(join(await realpath(tmpdir()),'factory-handoff-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'child-routing'), work=join(base,'worker'), test=join(base,'verify')
  await mkdir(root)
  const git=(cwd,...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],
    {cwd,windowsHide:true,encoding:'utf8',stdio:'pipe'}).trim()
  git(root,'init','-q')
  git(root,'remote','add','origin','https://github.com/fixture-team/fixture-project.git')
  await writeFile(join(root,'.gitignore'),'.scratch/\n')
  git(root,'add','.gitignore')
  git(root,'commit','-qm','baseline')
  git(root,'worktree','add','-q','-b','worker',work)
  const apply=async (path,actor,fields)=>{
    const {projectId,revision,head}=await readFactory(path)
    return writeFactory(path,{projectId,revision,head,map:'42',requestId:'step-'+revision,...fields},undefined,actor && (()=>actor))
  }
  const who=id=>'codex-'+createHash('sha256').update(id).digest('hex')
  const initial=await apply(root,null,{op:'create',title:'Map',mode:'autonomous',strategy:'persistent',scope:'workflow',
    criteria:[{id:'a',text:'#43 check',needs:['test'],dependsOn:[]},{id:'b',text:'#45 next',needs:['test'],dependsOn:['a']}]})
  const {map,runId,scope,strategy,target}=initial.runs[0]
  const prior={projectId:initial.projectId,map,runId,scope,strategy,target,revision:1,head:initial.head,narrow:{},relayOwner:who('old')}
  const check={criterion:'a',op:'counter',caseId:'case'}
  await apply(root,null,{...check,action:'define',input:'x',expected:'y'})
  const step={op:'progress',criterion:'a',note:'check existing work'}
  const queue=async (path,id)=>apply(root,who(id),{...step,state:'waiting',workerId:(await readFactory(path)).workerId})
  await queue(work,'old')
  await apply(work,worker,{...step,state:'running'})
  await writeFile(join(work,'feature'),'sample')
  git(work,'add','feature')
  git(work,'commit','-qm','feature')
  await apply(work,worker,{...step,state:'ready'})
  git(root,'merge','--ff-only',git(work,'rev-parse','HEAD'))
  const transfer=await liveHandoff(root,prior,null,true,'old',{forced:true})
  assert.equal(transfer.freshReview.commit,git(root,'rev-parse','HEAD'))
  await liveHandoff(root,transfer,null,false,undefined,{reader:'new'})
  const read=()=>liveHandoff(root,transfer,null,true,undefined,{reader:'new'})
  const verify={...check,action:'verify',result:'pass',actual:'反例输入 x 输出 y，已独立重新运行',proof:'.scratch/mattskillsdeck-v6/0000000001.rev/retest.md:1'}
  await assert.rejects(apply(root,who('new'),verify),/主管/)
  git(root,'worktree','add','-q','-b','verify',test)
  await queue(test,'new')
  await read()
  await apply(test,other,{...step,state:'running'})
  await read()
  await apply(test,other,{...step,state:'ready'})
  await read()
  await writeFile(join(root,verify.proof.slice(0,-2)),[verify.actual,'复验树检查 17 项回归均通过','逐条核对需求 43 的输入和输出','已确认本次提交未修改工作区外文件'].join('\n'))
  await assert.rejects(apply(root,who('old'),verify),/主管/)
  await apply(root,who('new'),verify)
  await read()
  const sign=(id,kind,n)=>apply(root,who(id),{op:'evidence',criterion:'a',kind,result:'pass',proof:verify.proof.slice(0,-1)+n})
  await sign('new','test',2)
  await assert.rejects(sign('new','spec',3),/独立/)
  await sign('spec','spec',3)
  await read()
  const done=await sign('quality','quality',4)
  assert.equal(done.runs[0].criteria[0].status,'accepted')
  assert.deepEqual(done.runs[0].available,['b'])
  const gap=await liveHandoff(root,transfer,null,true,'new',{forced:true})
  assert.equal(gap.continuity.action,'next')
  await liveHandoff(root,gap,null,false,undefined,{reader:'third'})
  assert.equal(git(root,'rev-parse','HEAD'),transfer.freshReview.commit)
})

test('parallel, waiting, blocked, stop, rework and exhausted budget have distinct routes',async()=>{
  const {coordination}=await import('./handoff-binding.mjs')
  const {run,write}=fixture('parallel')
  Object.assign(run,{mode:'autonomous',status:'waiting'})
  const plan=()=>coordination(run,[owner])?.action
  write(owner,'a','waiting',{workerId:tree})
  run.execution=write(owner,'b','waiting',{workerId:'5'.repeat(64)})
  const [a,b]=run.criteria
  a.status=b.status='waiting'
  assert.equal(plan(),'observe')
  assert.equal(coordination(run,[owner]).workers.length,2)
  assert.equal(coordination(run,[other]),undefined)
  run.execution=write(worker,'a','running',{sourceWorker:tree})
  run.status=a.status='running'
  assert.equal(plan(),'observe')
  for(const state of ['waiting','blocked']) {
    run.execution=write(worker,'a',state,{sourceWorker:tree})
    run.status=a.status=state
    assert.equal(plan(),'observe')
  }
  run.events.push({op:'pause'})
  run.execution=executionFacts(run)
  assert.equal(plan(),undefined)
  run.execution={a:{owner,phase:'rework'}}
  run.status=a.status='rework'
  a.counters=[{status:'failed',round:1}]
  assert.equal(plan(),'rework')
  a.counters[0].round=2
  assert.equal(plan(),undefined)
  a.counters[0].status='retest'
  assert.equal(plan(),'rework')
  run.paused=true
  assert.equal(plan(),undefined)
})
