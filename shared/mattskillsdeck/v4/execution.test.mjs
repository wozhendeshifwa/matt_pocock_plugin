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
  const integrated=await apply(root,owner,verify)
  assert.equal(integrated.runs[0].execution.a.integration,commit)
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
  const reported=await apply(root,owner,{...item,op:'evidence',kind:'codex',result:'pass',
    proof:folder+'desktop.md:1',observation:{checks:[row]}})
  assert.equal(reported.runs[0].schedule.requests.find(r=>r.id===request.id)?.status,'passed')
  await assert.rejects(sign(other,'spec',2),/复用/)
  await sign(other,'spec',3)
  const fourth='codex-'+'5'.repeat(64)
  await assert.rejects(sign(fourth,'quality',3),/复用/)
  await assert.rejects(sign(fourth,'quality',4),/原始观察/)
  await assert.rejects(sign(worker,'quality',5),/独立/)
  const passed=await sign(fourth,'quality',5)
  assert.equal(passed.runs[0].status,'accepted')
  assert.equal(passed.runs[0].criteria[0].acceptance.sources.length,5)
  await writeFile(join(root,folder+'desktop.md'),'修改后的记录')
  assert.notEqual((await readFactory(root)).runs[0].status,'accepted')
  await writeFile(join(root,folder+'desktop.md'),row.actual)
  assert.equal((await readFactory(root)).runs[0].status,'accepted')
  git(root,'commit','--allow-empty','-qm','same tree')
  const changed=await readFactory(root)
  assert.notEqual(changed.runs[0].status,'accepted')
  assert.notEqual(changed.runs[0].execution.a.phase,'accepted')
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
