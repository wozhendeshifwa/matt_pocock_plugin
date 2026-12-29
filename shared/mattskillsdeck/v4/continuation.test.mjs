import './github-read.fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFactory, writeFactory } from './store.mjs'

const targets=[{kind:'map',number:42,parent:null},{kind:'child',number:43,parent:42},
  {kind:'standalone',number:50,parent:null}]
async function fixture(t,target,scope='workflow') {
  const temp=await mkdtemp(join(await realpath(tmpdir()),'route-'))
  t.after(()=>rm(temp,{recursive:true,force:true}))
  const root=join(temp,'child-routing')
  await mkdir(root)
  const read=()=>readFactory(root)
  const send=async (action,who)=>{
    const {projectId,revision,head}=await read()
    const command={projectId,revision,head,map:String(target.number),requestId:'route-'+revision,...action}
    const {runs}=await writeFactory(root,command,undefined,who && (()=>who))
    assert.equal(runs.length,1)
    return runs[0]
  }
  await send({op:'create',title:'工厂恢复验证',mode:'autonomous',strategy:'persistent',target,scope,
    criteria:[{id:'one',text:'#43 验证任务恢复',needs:['test'],dependsOn:[]}]})
  const act=action=>send({criterion:'one',actor:'executor',...action})
  const progress=state=>act({op:'progress',state,note:'执行者核验本轮任务'})
  await act({op:'counter',caseId:'resume',action:'define',input:'登记时中断',expected:'恢复后仅登记一次'})
  return {act,progress,read,send,root}
}
const step=run=>run.schedule.steps[0]
test('failed review must restore counter and test before another review',async t=>{
  const {progress,act}=await fixture(t,targets[0])
  const report=(kind,result)=>act({op:'evidence',kind,actor:kind+'-tester',result,proof:kind+' observed scenario in log line 5'})
  const verify=()=>act({op:'counter',caseId:'resume',action:'verify',result:'pass',actual:'回读日志仅一条登记',proof:'日志第九行记录'})
  await progress('running')
  await progress('ready')
  await verify()
  await report('test','pass')
  assert.equal(step(await report('spec','fail')).action,'repair')
  await progress('running')
  const ready=await progress('ready')
  const restored=await verify()
  const tested=await report('test','pass')
  assert.deepEqual([ready,restored,tested].map(r=>step(r).action),['verify','verify','review'])
  assert.deepEqual(step(ready).redo.map(x=>x.method).sort(),['counter:resume','test'])
  const {routeWork}=await import('./continuation.mjs')
  const request={id:'adopted',check:{originals:[{criterion:'one',method:'counter:resume'}]}}
  ready.schedule.requests.push(request)
  const redo={method:'counter',requestId:request.id,criteria:['one']}
  ready.progressSummary.rows[0].revalidation.redo=[redo]
  routeWork(ready,ready.head,1)
  assert.deepEqual(step(ready).redo,[redo])
  assert.deepEqual(step(restored).redo.map(x=>x.method),['test'])
  assert.equal((await report('spec','pass')).status,'ready')
})

test('resume exposes an unstarted revoked queue only for explicit reassignment',async t=>{
  const {send,read}=await fixture(t,targets[0])
  const queue=()=>send({op:'progress',criterion:'one',state:'waiting',note:'waiting for worker',workerId:'2'.repeat(64)},'codex-'+'1'.repeat(64))
  await queue()
  await send({op:'pause'})
  await send({op:'resume'})
  const [run]=(await read()).runs
  assert.equal(run.execution.one.phase,'revoked')
  assert.deepEqual(run.available,['one'])
  assert.equal(step(run).action,'requeue')
  assert.equal(run.events.filter(e=>e.workerId).length,1)
  assert.equal((await queue()).execution.one.phase,'queued')
})

test('started work still needs a stop receipt after resume',async t=>{
  const {send}=await fixture(t,targets[2])
  const start=()=>send({op:'progress',criterion:'one',state:'running',note:'开始核对回执'},'codex-'+'1'.repeat(64))
  await start()
  await send({op:'pause'})
  const run=await send({op:'resume'})
  assert.equal(step(run).reason,'stopPending')
  assert.deepEqual(run.available,[])
  await assert.rejects(start(),/停止/)
})

test('all exhausted cases take precedence over the first repairable failure',async t=>{
  const {act,read}=await fixture(t,targets[0])
  const counter=(caseId,action,extra)=>act({op:'counter',caseId,action,...extra})
  const fail=id=>counter(id,'verify',{result:'fail',actual:'重复登记两次',proof:'日志第九行记录'})
  for(const id of ['second','third']) await counter(id,'define',{input:id+' 中断',expected:'不重复执行'})
  await fail('resume')
  for(const id of ['second','third']){
    await fail(id)
    for(let round=0;round<2;round++){
      await counter(id,'repair',{diagnosis:'缺少回执校验',fix:'写入前检查回执编号'})
      await fail(id)
    }
  }
  const [run]=(await read()).runs
  assert.equal(step(run).caseId,'second')
  assert.deepEqual(step(run).caseIds,['second','third'])
  assert.match(step(run).next,/manualProof/)
  for(const id of step(run).caseIds) assert.ok(run.next.some(line=>line.includes(id)&&line.includes('manualProof')))
  assert.deepEqual(run.available,[])
})
for(const target of targets) {
  test(target.kind+' stage stops even after explicit resume',async t=>{
    const {progress,send,act}=await fixture(t,target,'stage')
    await progress('ready')
    await send({op:'pause'})
    const resumed=await send({op:'resume'})
    assert.equal(step(resumed).action,'stop')
    assert.equal(step(resumed).reason,'stage')
    assert.notEqual(resumed.status,'accepted')
    await assert.rejects(progress('running'),/planning/i)
    await assert.rejects(act({op:'evidence',kind:'test',result:'pass',proof:'实际观察文件第六行'}),/planning/i)
  })

  test(target.kind+' controlled executor repairs, retests and waits for both independent reviews',async t=>{
    const {progress,act,read,root}=await fixture(t,target)
    const report=(kind,result)=>act({op:'evidence',kind,actor:kind+'-tester',result,proof:kind+' observed scenario in log line 5'})
    assert.equal(step((await read()).runs[0]).action,'implement')
    await progress('running')
    await progress('ready')
    assert.equal(step(await report('test','fail')).action,'repair')
    await progress('running')
    assert.equal(step(await progress('ready')).action,'retest')
    await act({op:'counter',caseId:'resume',action:'verify',result:'pass',actual:'回读日志仅一条登记',proof:'日志第九行记录'})
    const review=await report('test','pass')
    assert.deepEqual(step(review).kinds,['spec','quality'])
    const partial=await report('spec','pass')
    assert.notEqual(partial.status,'accepted')
    assert.deepEqual(step(partial).kinds,['quality'])
    const done=await report('quality','pass')
    assert.equal(done.status,'accepted')
    assert.equal(step(done).action,'stop')
    await writeFile(join(root,'new.js'),'changed')
    const stale=(await read()).runs[0]
    assert.equal(step(stale).action,'revalidate')
    assert.ok(step(stale).redo.length)
  })
}
test('persistent failures stop after two repairs and survive restart and resume',async t=>{
  const {progress,act,send,read}=await fixture(t,targets[0])
  for(let n=0;n<3;n++){
    await progress('running')
    await progress('ready')
    const run=await act({op:'evidence',kind:'test',result:'fail',proof:'actual failure at trace line '+n})
    assert.equal(step(run).action,n<2?'repair':'blocked')
  }
  await send({op:'pause'})
  await send({op:'resume'})
  const snapshot=await read()
  const run=snapshot.runs[0]
  assert.equal(step(run).reason,'repair-limit')
  assert.equal(run.schedule.checkpoint.revision,snapshot.revision)
  assert.deepEqual(run.available,[])
  await assert.rejects(progress('running'),/返工预算/)
  assert.equal((await read()).revision,snapshot.revision)
})
