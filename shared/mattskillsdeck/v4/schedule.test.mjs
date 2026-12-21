import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFactory, writeFactory } from './store.mjs'
import { reviewImprovements } from './retro.mjs'
import { factoryOperation } from './host.mjs'

const create = { op:'create', title:'项目看板', strategy:'standard', scope:'workflow', mode:'interactive',
  criteria:[{ id:'list', text:'慢加载子票', needs:['test'], dependsOn:[] }] }
const report = { criterion:'list', actor:'tester' }
const progress = { ...report, op:'progress', state:'running', note:'正在检查加载' }
async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()),'schedule-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const read = () => readFactory(root)
  async function prepare(action,map='12') {
    const { projectId,head,revision } = await read()
    return {projectId,head,revision,map,requestId:randomUUID(),...action}
  }
  const add = async (action,map) => writeFactory(root,await prepare(action,map))
  await add(create,'11')
  const counter = {...report,op:'counter',caseId:'flash'}
  await add({...counter,action:'define',input:'慢加载子票',expected:'首帧至末帧都不闪现'},'11')
  const [card] = reviewImprovements(await add({...counter,action:'verify',actual:'首帧闪现',result:'fail',proof:'before.webm 100ms'},'11'))
  const decision = type => add({op:'record',section:'retro',entry:{type,suggestion:card.id}},'11')
  await decision('adopt')
  return {root,read,add,prepare,decision}
}
const requests = s => s.runs.at(-1).schedule.requests
for (const [mode,strategy] of [['interactive','standard'],['autonomous','parallel'],['autonomous','persistent']]) {
  test('execution attaches adopted checks, never from preview: '+strategy,async t=>{
    const {root,read,add,prepare,decision}=await fixture(t)
    const preview = await add({...create,mode,strategy})
    const [plan] = requests(preview)
    assert.equal(plan.status,'planned')
    assert.equal(plan.check.scenario,'慢加载子票')
    assert.equal(plan.check.expected,'首帧至末帧都不闪现')
    assert.ok(plan.check.evidence.length)
    await assert.rejects(factoryOperation(root,true,await prepare(progress)))
    assert.deepEqual(await read(),preview)
    const cmd = await prepare(progress)
    await Promise.all([writeFactory(root,cmd),writeFactory(root,cmd)])
    const [started] = requests(await read())
    assert.equal(started.taskId,plan.taskId)
    assert.equal(started.status,'pending')
    assert.equal(started.actor,'tester')
    assert.equal(requests(await add(progress))[0].id,started.id)
    await add({op:'pause'})
    await assert.rejects(add(progress),/paused/i)
    assert.equal(requests(await add({op:'resume'}))[0].id,started.id)
    await writeFile(join(root,'app.js'),'updated')
    assert.notEqual(requests(await add(progress))[0].id,started.id)
    assert.deepEqual(requests(await decision('pause')),[])
    assert.equal(requests(await decision('resume'))[0].status,'planned')
    assert.equal(requests(await add(progress))[0].status,'pending')
    assert.deepEqual(requests(await decision('revoke')),[])
  })
}
test('stage plans are read only even after resume',async t=>{
  const {add}=await fixture(t)
  await add({...create,scope:'stage'})
  await add({op:'pause'})
  assert.equal(requests(await add({op:'resume'}))[0].status,'planned')
  await assert.rejects(add(progress),/planning/i)
  assert.equal(requests(await add({...progress,state:'ready'}))[0].status,'planned')
})

const submission = { ...report, op:'evidence', kind:'test', result:'pass', proof:'本次测试日志 run-8.log 的前 24 帧' }
const row = ({id,head,fingerprint}) => ({id,head,fingerprint,result:'pass',
  actual:'在 24 帧采样中均未出现重复子票',proof:'回放记录 frames-8.log 第 1 至 24 帧'})
const defineHere = {...report,op:'counter',action:'define',caseId:'here',input:'慢加载子票',expected:'首帧至末帧都不闪现'}

test('an original verify completes the identical adopted counter and survives a restart',async t=>{
  const {add,read}=await fixture(t)
  await add(create)
  await add(defineHere)
  const [check]=requests(await add(progress))
  await add({...report,op:'counter',action:'verify',caseId:'here',result:'pass',actual:row(check).actual,proof:row(check).proof})
  const [saved]=requests(await read())
  assert.equal(saved.status,'passed')
  assert.equal(saved.receipt.actual,row(check).actual)
})

test('ordinary test and adopted counter complete independently via current test observations',async t=>{
  const {add,read}=await fixture(t)
  const bill={...create,criteria:[{...create.criteria[0],text:'导出账单'}]}
  await add(bill,'13')
  const cards=reviewImprovements(await add({op:'record',section:'correction',entry:{
    criterion:'list',method:'test',change:'金额保留两位小数',proof:'纠正记录 21 的第一项'}},'13'))
  const card=cards.find(c=>c.id.includes('/13/')); await add({op:'record',section:'retro',entry:{type:'adopt',suggestion:card.id}},'13')
  await add(bill)
  await add(defineHere)
  const planned=requests(await add(progress))
  const ordinary=planned.find(r=>r.check.runner==='test')
  const counter=planned.find(r=>r.check.runner==='counter')
  assert.ok(ordinary && counter,JSON.stringify(planned.map(r=>r.check.runner)))
  const billRow={...row(ordinary),actual:'导出的 3 条金额分别为 3.10、2.00 和 0.01'}
  const send=checks=>add({...submission,observation:{checks}})
  const first=requests(await send([billRow])).find(r=>r.id===ordinary.id)
  assert.equal(first.status,'passed')
  const stale=requests(await send([{...row(counter),head:'wrong'}]))
  assert.equal(stale.find(r=>r.id===counter.id).status,'blocked')
  await send([row(counter)])
  const saved=requests(await read())
  assert.equal(saved.find(r=>r.id===ordinary.id).revision,first.revision)
  assert.equal(saved.find(r=>r.id===counter.id).status,'passed')
  await assert.rejects(send([{...billRow,result:'fail'}]),/result/)
  const mixed=requests(await add({...submission,result:'fail',observation:{checks:[billRow,
    {...row(counter),result:'fail',actual:'第 5 帧重复显示子票'}]}}))
  assert.equal(mixed.find(r=>r.id===counter.id).status,'failed')
  assert.equal(mixed.find(r=>r.id===ordinary.id).status,'passed')
})

test('a same-host partial submission does not invalidate previously supplied rows', async t=>{
  const {add,read}=await fixture(t)
  const bill={...create,criteria:[{...create.criteria[0],text:'导出账单',needs:['test','codex']}]}
  for (const [map,change] of [['13','金额保留两位小数'],['14','显示币种']]) {
    await add(bill,map)
    const cards=reviewImprovements(await add({op:'record',section:'correction',entry:{
      criterion:'list',method:'codex',change,proof:'纠正记录 21 的第一项'}},map))
    const card=cards.find(c=>c.id.includes('/'+map+'/'))
    await add({op:'record',section:'retro',entry:{type:'adopt',suggestion:card.id}},map)
  }
  await add(bill)
  await add(defineHere)
  await add(progress)
  const initial=await add(submission)
  const [a,b]=requests(initial).filter(r=>r.check.stage==='native')
  assert.ok(a && b)
  const {expectedHosts}=await import('./native-check.mjs')
  const loaded={...(await expectedHosts()).codex,projectId:a.projectId,map:a.map,head:a.head}
  const {bindObservation}=await import('./native-check.mjs')
  const {refreshObservation}=await import('./native-observation.mjs')
  const submit=check=>{
    const money=check.check.expected.includes('金额')
    const capture={...row(check),...refreshObservation(check,loaded),draftPreserved:true,sent:false}
    const receipt=bindObservation(check,capture,{actor:submission.actor,location:'desktop.png#frame12',
      field:money?'amount':'currency',value:money?'12.34':'USD'})
    return add({...submission,kind:'codex',proof:'report.json#L1',observation:{checks:[receipt]}})
  }
  const first=requests(await submit(a)).find(r=>r.id===a.id)
  assert.equal(first.status,'passed')
  await submit(b)
  const after=requests(await read()).filter(r=>r.check.stage==='native')
  assert.equal(after.find(r=>r.id===a.id).revision,first.revision)
  assert.ok(after.every(r=>r.status==='passed'))
})
test('automatic application counts target tasks once and keeps recurrence after repair',async t=>{
  const {read,add,prepare,root}=await fixture(t)
  for(const map of ['12','13','14']) await add(create,map)
  await add({...create,criteria:[{...create.criteria[0],text:'生成月报'}]},'15')
  const measure=async(map,result)=>{
    const target=(await read()).runs.find(r=>r.map===map).schedule.requests[0]
    const observed={...row(target),result}
    if(result==='fail') Object.assign(observed,{actual:'第八帧闪现子票',proof:'frames-7.log 08'})
    const cmd=await prepare({...submission,result,observation:{checks:[observed]}},map)
    await writeFactory(root,cmd)
    await writeFactory(root,cmd)
  }
  await add(defineHere,'12')
  await add(defineHere,'13')
  await add(progress,'12')
  await measure('12','pass')
  await add(progress,'13')
  await measure('13','fail')
  await measure('13','pass')
  const {applications}=await read()
  const {metrics}=applications
  assert.deepEqual(['applicable','executed','passed','recurred','unexecuted'].map(k=>metrics[k].count),[3,2,2,1,1])
  assert.equal(metrics.recurred.denominator,2)
  assert.equal(metrics.repaired.count,1)
  assert.deepEqual(applications,(await read()).applications)
})

test('application distinguishes dispatch from observation and never revives old evidence',async t=>{
  const {root,add,read,decision}=await fixture(t)
  const preview=await add(create)
  assert.equal(preview.applications.metrics.recurred.notice,'尚无数据')
  await add(defineHere)
  const verify={...report,op:'counter',action:'verify',caseId:'here',result:'pass',
    actual:'连续 32 帧未闪现',proof:'record-12.webm 0-1s'}
  const direct=await add(verify)
  assert.equal(direct.applications.metrics.automatic.count,0)
  assert.equal(direct.applications.metrics.passed.count,1)
  await writeFile(join(root,'list.js'),'changed')
  const changed=(await read()).applications
  assert.equal(changed.metrics.passed.count,0)
  assert.equal(changed.metrics.invalidated.count,1)
  assert.equal(changed.metrics.recurred.denominator,0)
  assert.equal(changed.history[0].origin,'observation')
  assert.equal(changed.rows[0].sourceMap,'11')
  assert.equal(changed.rows[0].map,'12')
  assert.equal(changed.bySource[0].tasks[0].map,'12')
  const paused=(await decision('pause')).applications
  assert.equal(paused.rows.length,0)
  assert.equal(paused.history.length,1)
  assert.equal((await decision('resume')).applications.metrics.passed.count,0)
})
for (const ids of [['list'],['list','other']]) test('base and extension runs retain separate evidence for '+ids.join(','),async t=>{
  const {add,read,root}=await fixture(t)
  for(const [map,input,expected] of [
    ['31','以占位文字充当 DSH 凭据，或将测试者、两名审查人重复登记。另设一条有效对照。',
      '10 条无效记录均不能解锁下游。证据齐备且审查独立的有效对照可以解锁。'],
    ['32','DSH 凭据改成未测、尚未实测、not measured、not yet tested，保留其余无效项和有效对照。',
      '14 条无效输入全部被拦住。有效对照可放行。'],
  ]) {
    await add(create,map)
    await add({...defineHere,input,expected},map)
    const result=await add({...report,op:'counter',action:'verify',caseId:'here',result:'fail',
      actual:'无效凭据通过验收',proof:'failed-check.log line 24'},map)
    const card=reviewImprovements(result).find(c=>c.id.includes('/'+map+'/'))
    await add({op:'record',section:'retro',entry:{type:'adopt',suggestion:card.id}},map)
  }
  const criteria=ids.map(id=>({...create.criteria[0],id,text:'拒绝用缺少实测的验收证明放行后续任务'}))
  await add({...create,criteria})
  await add({...create,criteria},'33')
  await add(progress)
  const snapshot=await read()
  const {groups,history,rows}=snapshot.applications
  const run=snapshot.runs.find(r=>r.map==='12')
  assert.ok(run.schedule.gate.every(g=>g.status==='passed'))
  for(const [runner,map,total] of [['proof-base','31',11],['proof-variants','32',4]]) {
    const target=rows.find(r=>r.map==='12' && r.runner===runner)
    assert.equal(target.sourceMap,map)
    const tasks=groups[runner].tasks.filter(r=>r.map==='12')
    assert.deepEqual(tasks.map(t=>t.criterion),ids)
    assert.ok(tasks.every(t=>t.executed && t.passed && !t.missing))
    assert.ok(groups[runner].tasks.filter(t=>t.map==='33').every(t=>!t.executed && !t.passed))
    assert.equal(history.filter(a=>a.map==='12' && a.runner===runner).length,1)
    assert.ok(rows.filter(r=>r.map==='12' && r.runner===runner).every(r=>r.id===target.id))
    assert.equal(history.find(a=>a.id===target.id).receipt.measured,total)
  }
  await add({op:'pause'})
  await writeFile(join(root,'changed.js'),'new input during pause')
  const resumed=await add({op:'resume'})
  const updated=resumed.runs.find(r=>r.map==='12')
  const checks=updated.schedule.requests.filter(r=>r.check.runner.startsWith('proof-'))
  assert.equal(checks.length,2)
  for(const request of checks){
    assert.equal(request.revision,resumed.revision)
    assert.equal(request.status,'passed')
    assert.equal(request.actor,'factory:regression')
  }
  assert.ok(updated.schedule.gate.every(g=>g.status==='passed'))
  assert.deepEqual((await read()).runs.find(r=>r.map==='12').schedule.gate,updated.schedule.gate)
})
test('gate reuse retains the measured revision and requires identical proof',async()=>{
  const {applicationReport}=await import('./application.mjs')
  const origin={id:'p/1/1',criterion:'list',revision:2,method:'counter:slow'}
  const source={...origin,map:'1',history:[{revision:2}]}
  const check={id:'check',method:'counter',runner:'counter',host:'shared',scenario:'慢加载',expected:'不闪现',sources:[origin],originals:[]}
  const application={map:'2',projectId:'p',criterion:'list',op:'counter',commandId:'command',taskId:'run',head:'before',fingerprint:'same',check}
  const receipt={status:'passed',actual:'没有闪现',proof:'frames.log'}
  const record={application,receipt,id:'old',status:'passed',revision:3}
  const command={...application,requestId:'command',result:'pass',...receipt}
  const reuse={head:'before',id:'old',current:'after',revision:3,proof:'frames.log'}
  const request={...application,id:'new',head:'after',status:'passed',reuse}
  const snapshot={improvements:{entries:[source]},runs:[{schedule:{requests:[request]}}]}
  const report=()=>applicationReport(snapshot,[record],[null,null,{command,version:'before'}])
  assert.equal(report().metrics.passed.count,1)
  assert.equal(report().rows[0].revision,3)
  assert.equal(report().history.length,1)
  snapshot.runs[0].schedule.gate=[{criterion:'list',issues:[{id:'source-counter:slow',status:'blocked'}]}]
  assert.equal(report().metrics.passed.count,0)
  assert.equal(report().rows[0].invalidated,true)
  snapshot.runs[0].schedule.gate=[]
  reuse.proof='unknown'
  assert.equal(report().metrics.passed.count,0)
})

test('missing adopted observation blocks completion and only dependent work across restart',async t=>{
  const {add,read}=await fixture(t)
  const other=(id,dependsOn=[])=>({id,text:'导出账单',needs:['test'],dependsOn})
  await add({...create,criteria:[...create.criteria,other('child',['list']),other('free')]})
  await add({...defineHere,input:'加载空列表'})
  await add(progress)
  await add({...report,op:'counter',action:'verify',caseId:'here',result:'pass',actual:'空列表显示零条',proof:'empty.log:11'})
  const review=async()=>{for(const kind of ['spec','quality']) await add({...submission,kind,actor:kind})}
  await add(submission); await review()
  const result=await read()
  const [check]=requests(result)
  assert.notEqual(result.runs.at(-1).criteria[0].status,'accepted')
  assert.equal(result.runs.at(-1).progressSummary.rows[0].prior,undefined)
  await assert.rejects(add({...progress,criterion:'child'}),/dependenc/i)
  await add({...progress,criterion:'free',note:'导出账单'})
  assert.deepEqual((await read()).runs.at(-1).criteria[1].blockedBy,['list'])
  await add({...submission,observation:{checks:[row(check)]}})
  await add({...report,op:'counter',action:'verify',caseId:'here',result:'pass',actual:'空列表显示零条',proof:'empty.log:15'})
  await review()
  await add({...progress,criterion:'child'})
})
test('impact follows inputs rather than queue order and keeps original evidence for unaffected checks',async t=>{
  const {add,root,read}=await fixture(t)
  for(const name of ['model.js','other.css','readme.txt'])await writeFile(join(root,name),'original')
  await add({...create,criteria:[...create.criteria,{id:'style',text:'导出账单',needs:['test'],dependsOn:[]}]})
  await add({...progress,criterion:'style',note:'导出账单颜色',inputs:{modules:['other.css'],dependencies:[]}})
  await add({...defineHere,input:'空列表'})
  const inputs={modules:['model.js'],dependencies:[],unrelated:['readme.txt']}
  const [check]=requests(await add({...progress,inputs}))
  const original=await add({...submission,observation:{checks:[row(check)]}})
  await writeFile(join(root,'readme.txt'),'copy edit')
  const noChange=await add({...progress,inputs})
  const [retained]=requests(noChange)
  assert.equal(retained.fingerprint,check.fingerprint)
  assert.equal(retained.impact.type,'unaffected')
  assert.equal(retained.reuse.head,original.head)
  assert.equal(noChange.applications.history.length,original.applications.history.length)
  await writeFile(join(root,'other.css'),'changed')
  const [same]=requests(await read())
  assert.equal(same.status,'passed')
  assert.equal(same.reuse.head,original.head)
  assert.equal(same.reuse.proof,row(check).proof)
  await writeFile(join(root,'model.js'),'changed')
  const [changed]=requests(await read())
  assert.notEqual(changed.status,'passed')
  assert.equal(changed.impact.type,'direct')
  await writeFile(join(root,'unknown.js'),'unknown')
  assert.equal(requests(await read())[0].impact.type,'unknown')
})
test('a later stale row cannot overwrite a pass and withdrawal retains witnessed defects',async t=>{
  const {add,decision,read}=await fixture(t)
  await add(create)
  await add({...defineHere,input:'空页面'})
  const [check]=requests(await add(progress))
  const send=(r,result='pass')=>add({...submission,result,observation:{checks:[r]}})
  await send(row(check))
  const pass=requests(await read())[0]
  assert.equal(requests(await send({...row(check),head:'old'}))[0].revision,pass.revision)
  const failure=await send({...row(check),result:'fail',actual:'第八帧出现重复子票'},'fail')
  assert.equal(failure.runs.at(-1).status,'rework')
  const withdrawn=(await decision('revoke')).runs.at(-1)
  assert.equal(withdrawn.status,'rework')
  assert.ok(withdrawn.next.some(line=>line.includes('按原方法复测')))
})
test('actual input dependencies invalidate indirectly and execution reports stay criterion scoped',async t=>{
  const {add,root,read}=await fixture(t)
  for(const name of ['model.js','other.css'])await writeFile(join(root,name),'original')
  await add({...create,criteria:[...create.criteria,{...create.criteria[0],id:'style'}]})
  await add({...progress,criterion:'style',inputs:{modules:['other.css'],dependencies:[]}})
  await add({...defineHere,input:'空列表'})
  const started=await add({...progress,inputs:{modules:['model.js'],dependencies:['style']}})
  const [check]=requests(started).filter(r=>r.criterion==='list')
  const done=requests(await add({...submission,observation:{checks:[row(check)]}}))
  assert.equal(done.length,2)
  assert.notEqual(done.find(r=>r.criterion==='style').status,'passed')
  const {tasks}=(await read()).applications
  assert.ok(tasks.find(t=>t.criterion==='list').passed)
  assert.ok(tasks.find(t=>t.criterion==='style').unexecuted)
  await writeFile(join(root,'other.css'),'changed')
  const changed=requests(await read()).find(r=>r.criterion==='list')
  assert.equal(changed.impact.type,'indirect')
})
test('a withdrawn failed counter can be repaired only through a matching current counter',async t=>{
  const {add,decision,read}=await fixture(t)
  await add(create)
  await add(defineHere)
  const verify={...report,op:'counter',action:'verify',caseId:'here',actual:'第八帧闪现子票',proof:'frames-7.log 08',result:'fail'}
  await add(verify)
  const withdrawn=(await decision('revoke')).runs.at(-1)
  assert.equal(withdrawn.schedule.gate[0].status,'rework')
  await add({...report,op:'counter',action:'repair',caseId:'here',diagnosis:'显示前未过滤重复子票',fix:'首帧合并前校验子票编号'})
  await add({...verify,result:'pass',actual:'连续 32 帧未闪现',proof:'record-12.webm 0-1s'})
  const run=(await read()).runs.at(-1)
  assert.equal(run.schedule.gate[0].status,'passed')
  assert.notEqual(run.status,'accepted')
  const {applyGate}=await import('./acceptance-gate.mjs')
  const check=run.schedule.verification.checks.find(c=>c.runner==='counter')
  const revision=run.records.find(r=>r.entry.result==='fail').revision
  const attempt={revision,status:'failed',application:{taskId:run.schedule.taskId,check}}
  for(const delta of [{runner:'proof-base'},{host:'dsh'},{method:'test'}]){
    const copy=structuredClone(run)
    applyGate(copy,[{...attempt,application:{...attempt.application,check:{...check,...delta}}}])
    assert.equal(copy.schedule.gate[0].status,'rework')
  }
})

test('a revoked check retains the failure when later proof is damaged or from another method',async t=>{
  const {add,decision}=await fixture(t)
  await add(create)
  await add(defineHere)
  const [request]=requests(await add(progress))
  const run=(await decision('revoke')).runs.at(-1)
  const {applyGate}=await import('./acceptance-gate.mjs')
  const {taskId,check}=request
  const failure={revision:1,status:'failed',application:{taskId,check}}
  const pass={revision:2,status:'passed',confirmed:true,application:{taskId,check},
    receipt:{status:'passed',actual:'连续 32 帧未闪现',proof:'record-12.webm 0-1s',evidence:{key:'test'}}}
  for(const [delta,expected] of [[{},'passed'],[{confirmed:false},'rework'],
      [{application:{taskId,check:{...check,method:'test'}}},'rework']]){
    const copy=structuredClone(run)
    applyGate(copy,[failure,{...pass,...delta}])
    assert.equal(copy.schedule.gate[0].status,expected)
  }
})
test('withdrawal leaves one scoped retest for a witnessed test failure, never a new adoption',async t=>{
  const {add,read}=await fixture(t)
  const bill={...create,criteria:[{...create.criteria[0],text:'导出账单'}]}
  await add(bill,'13')
  const cards=reviewImprovements(await add({op:'record',section:'correction',entry:{
    criterion:'list',method:'test',change:'金额保留两位小数',proof:'纠正记录 21 的第一项'}},'13'))
  const card=cards.find(c=>c.id.includes('/13/'))
  const decide=type=>add({op:'record',section:'retro',entry:{type,suggestion:card.id}},'13')
  await decide('adopt')
  await add(bill)
  await add({...defineHere,input:'金额为空'})
  const [request]=requests(await add(progress))
  await add({...submission,result:'fail',observation:{checks:[{...row(request),result:'fail',actual:'导出的金额显示 3.1'}]}})
  const revoked=await decide('revoke')
  const [retry]=requests(revoked)
  assert.ok(retry?.repairOf)
  assert.equal(retry.check.method,'test')
  assert.notEqual(retry.id,request.id)
  assert.equal(revoked.applications.rows.length,0)
  await add({...submission,observation:{checks:[{...row(retry),actual:'导出金额显示为 3.10'}]}})
  const result=await read()
  assert.equal(result.runs.at(-1).schedule.gate[0].status,'passed')
  assert.equal(requests(result).length,0)
  assert.equal(result.applications.rows.length,0)
  assert.equal(result.applications.history.at(-1).status,'passed')
  assert.equal(requests(await add(bill,'14')).length,0)
})
test('legacy history survives an unrelated prior adoption and a changed head',async t=>{
  const {root,add,read}=await fixture(t)
  const criteria=Array.from({length:8},(_,n)=>({id:'goal'+n,text:'导出账单内容 '+n,needs:['test'],dependsOn:[]}))
  await add({...create,criteria,title:'账单明细'})
  for(const {id:criterion} of criteria){
    await add({...defineHere,criterion,input:'导出当月明细',expected:'账单金额相符'})
    await add({...report,criterion,op:'counter',action:'verify',caseId:'here',result:'pass',actual:'账单金额相符',proof:'result.log:11'})
    for(const kind of ['test','spec','quality']){
      const {revision}=await add({...submission,criterion,kind,actor:kind+'-reviewer'})
      if(kind==='quality'){
        const folder=join(root,'.scratch','mattskillsdeck-v6',String(revision).padStart(10,'0')+'.rev')
        await rm(join(folder,'accepted.log'))
      }
    }
  }
  await writeFile(join(root,'other.js'),'other')
  const {counts}= (await read()).runs.at(-1).progressSummary
  assert.equal(counts.current,0)
  assert.equal(counts.historical,8)
})

test('only sealed intermediate adopted reviews survive unrelated changes, never across tasks', async t=>{
  const {bindObservation}=await import('./native-check.mjs')
  const {root,add,read}=await fixture(t)
  const bill={...create,criteria:[{...create.criteria[0],text:'导出账单'}]}
  await add(bill,'13')
  for (const method of ['spec','quality']){
    const state=await add({op:'record',section:'correction',entry:{
      criterion:'list',method,change:'金额保留两位小数',proof:'金额精度纠正记录第 3 行'}},'13')
    const suggestion=reviewImprovements(state).find(c=>c.id.endsWith('/13/'+state.revision)).id
    await add({op:'record',section:'retro',entry:{type:'adopt',suggestion}},'13')
  }
  await writeFile(join(root,'amount.txt'),'3.10')
  await writeFile(join(root,'readme.txt'),'original')
  const initial=await add({...bill,criteria:[...bill.criteria,
    {id:'help',text:'文档排版',needs:['test'],dependsOn:[]}]})
  const base='.scratch/mattskillsdeck-v6/'+String(initial.revision).padStart(10,'0')+'.rev/'
  const inputs={modules:['amount.txt'],unrelated:['readme.txt'],dependencies:[]}
  await writeFile(join(root,'help.txt'),'help')
  await add({...progress,criterion:'help',inputs:{modules:['help.txt'],dependencies:[]},note:'文档排版'})
  await add({...defineHere,criterion:'help',input:'查看帮助',expected:'显示排版'})
  await add({...progress,inputs,note:'导出账单'})
  await add({...defineHere,input:'金额为 3.1',expected:'金额保留两位小数'})
  const proof=async kind=>{
    const path=base+kind+'.md'
    await writeFile(join(root,path),kind+' amount = 3.10')
    return path+':1'
  }
  await add({...report,criterion:'help',op:'counter',action:'verify',caseId:'here',actual:'显示排版',result:'pass',proof:await proof('help')})
  for(const kind of ['test','spec','quality'])await add({...submission,criterion:'help',kind,actor:kind,proof:await proof('help-'+kind)})
  await add({...report,op:'counter',action:'verify',caseId:'here',actual:'金额为 3.10',result:'pass',proof:await proof('amount')})
  let state=await add({...submission,proof:await proof('test')})
  for (const kind of ['spec','quality']){
    const req=requests(state).find(r=>r.check.runner===kind)
    const location=await proof(kind)
    const {id,head,fingerprint}=req
    const observed=bindObservation(req,{id,head,fingerprint,result:'pass'},
      {actor:kind,location,field:'amount',value:'3.10'})
    state=await add({...submission,kind,actor:kind,proof:location,observation:{checks:[observed]}})
    const saved=requests(state).find(r=>r.id===id)
    assert.equal(saved.status,'passed',saved.receipt?.actual)
  }
  assert.equal(state.runs.at(-1).criteria[0].status,'accepted')
  await writeFile(join(root,'readme.txt'),'edited')
  const retained=await read()
  assert.deepEqual(requests(retained).map(r=>[r.check.runner,r.status,r.reuse?.head]).sort(),
    [['quality','passed',state.head],['spec','passed',state.head]])
  assert.equal(retained.applications.history.length,state.applications.history.length)
  assert.deepEqual(retained.applications.rows.filter(r=>r.map==='12').map(r=>[r.runner,r.status,r.reuse?.head]).sort(),
    [['quality','passed',state.head],['spec','passed',state.head]])
  assert.equal(retained.runs.at(-1).criteria[0].status,'accepted')
  assert.ok(retained.runs.at(-1).criteria[0].evidence.every(e=>e.head===state.head&&e.head!==retained.head))
  const fresh=await add(bill,'14')
  assert.equal(requests(fresh).length,2)
  assert.ok(requests(fresh).every(r=>!r.reuse&&r.status==='planned'))
  // A fresh integration task must collect its own reviews in either order.
  for(const [map,kind,missing] of [['14','spec','quality'],['15','quality','spec']]){
    if(map==='15')await add(bill,map)
    await add({...defineHere,input:'金额为 3.1',expected:'金额保留两位小数'},map)
    await add({...report,op:'counter',action:'verify',caseId:'here',actual:'金额为 3.10',result:'pass',proof:'sample.md#L2'},map)
    const current=await add(submission,map)
    const req=requests(current).find(r=>r.check.runner===kind)
    const {id,head,fingerprint}=req
    const location='review.md#L2'
    const observed=bindObservation(req,{id,head,fingerprint,result:'pass'},
      {actor:kind,location,field:'amount',value:'3.10'})
    const reviewed=await add({...submission,kind,actor:kind,proof:location,observation:{checks:[observed]}},map)
    assert.equal(requests(reviewed).find(r=>r.id===id).status,'passed')
    assert.deepEqual(reviewed.runs.at(-1).criteria[0].missing,[missing])
    assert.notEqual(reviewed.runs.at(-1).status,'accepted')
    await assert.rejects(add({...submission,kind:missing,actor:kind},map),/independent/)
  }
  await writeFile(join(root,base+'quality.md'),'corrupted')
  const expired=(await read()).runs.find(r=>r.map==='12')
  assert.notEqual(expired.criteria[0].status,'accepted')
  assert.ok(expired.schedule.requests.every(r=>!r.reuse))
  await writeFile(join(root,base+'quality.md'),'quality amount = 3.10')
  // Keep intermediate reuse visible, but it cannot sign off this integration.
  const currentRun=state=>state.runs.find(r=>r.map==='12')
  assert.notEqual(currentRun(await read()).status,'accepted')
  for(const kind of ['spec','quality']){
    const peer=currentRun(await add({...submission,criterion:'help',kind,actor:kind,proof:await proof('peer-'+kind)}))
    assert.notEqual(peer.status,'accepted')
    assert.match(peer.next.join(' '),/list.*最新集成版本.*spec, quality/)
  }
  for(const kind of ['spec','quality']){
    const req=currentRun(await read()).schedule.requests.find(r=>r.check.runner===kind)
    const {id,head,fingerprint}=req
    const location=await proof('current-'+kind)
    const observed=bindObservation(req,{id,head,fingerprint,result:'pass'},
      {actor:kind,location,field:'amount',value:'3.10'})
    const updated=currentRun(await add({...submission,kind,actor:kind,proof:location,observation:{checks:[observed]}}))
    if(kind==='spec'){
      assert.notEqual(updated.status,'accepted')
      assert.equal(updated.progressSummary.counts.current,2)
      assert.match(updated.next.join(' '),/list.*最新集成版本.*quality/)
    }
    else assert.equal(updated.status,'accepted')
  }
  await writeFile(join(root,'amount.txt'),'3.1')
  const changed=(await read()).runs.find(r=>r.map==='12')
  assert.deepEqual(changed.schedule.requests.map(r=>[r.check.runner,r.impact.type,r.status]).sort(),
    [['quality','direct','planned'],['spec','direct','planned']])
})

for(const count of [0,1,2])test('terminal signoff is independent of adoption count: '+count,async t=>{
  const {bindObservation}=await import('./native-check.mjs')
  const {root,add,read}=await fixture(t)
  const roles=['spec','quality']
  const criteria=['验证输入','导出账单','订单导出'].map((text,i)=>({
    id:['input','bill','order'][i],text,needs:['test'],dependsOn:i===1?['input']:[]
  }))
  for(let i=0;i<count;i++){
    const map=String(50+i)
    await add({...create,criteria:[{...criteria[i+1],dependsOn:[]}]},map)
    const state=await add({op:'record',section:'correction',entry:{criterion:criteria[i+1].id,
      method:roles[i],change:i?'显示币种':'金额保留两位小数',proof:'导出纠正记录第 3 行'}},map)
    const suggestion=reviewImprovements(state).find(c=>c.id.endsWith('/'+map+'/'+state.revision)).id
    await add({op:'record',section:'retro',entry:{type:'adopt',suggestion}},map)
  }
  await writeFile(join(root,'readme.txt'),'initial')
  for(const c of criteria)await writeFile(join(root,c.id+'.txt'),c.text)
  const initial=await add({...create,criteria})
  const base='.scratch/mattskillsdeck-v6/'+String(initial.revision).padStart(10,'0')+'.rev/'
  const proof=async name=>{
    const path=base+name+'.md'
    await writeFile(join(root,path),name+' · 3.10 USD')
    return path+':1'
  }
  const review=async(criterion,kind,round)=>{
    const request=requests(await read()).find(r=>r.criterion===criterion&&r.check.runner===kind)
    const location=await proof(criterion+'-'+kind+'-'+round)
    const command={...submission,criterion,kind,actor:kind,proof:location}
    if(request){
      const {id,head,fingerprint}=request
      const field=criterion==='bill'?'amount':'currency'
      const value=field==='amount'?'3.10':'USD'
      const row=bindObservation(request,{id,head,fingerprint,result:'pass'},{actor:kind,location,field,value})
      command.observation={checks:[row]}
    }
    return (await add(command)).runs.at(-1)
  }
  const start=({id:criterion,text,dependsOn})=>add({...progress,criterion,note:text,
    inputs:{modules:[criterion+'.txt'],dependencies:dependsOn,unrelated:['readme.txt']}})
  await start(criteria[2])
  for(const {id:criterion,text} of criteria){
    if(criterion!=='order')await start(criteria.find(c=>c.id===criterion))
    await add({...defineHere,criterion,input:text,expected:'显示导出值'})
    await add({...report,op:'counter',criterion,action:'verify',caseId:'here',actual:'读取 3.10 USD',result:'pass',proof:await proof(criterion)})
    for(const kind of ['test',...roles])await review(criterion,kind,'old')
  }
  const before=await read()
  assert.deepEqual(requests(before).map(r=>[r.criterion,r.check.runner]).sort(),[['bill','spec'],['order','quality']].slice(0,count))
  assert.equal(before.runs.at(-1).status,'accepted',JSON.stringify(before.runs.at(-1).next))
  await writeFile(join(root,'readme.txt'),'unrelated')
  const split=await review('bill','spec','new')
  assert.notEqual(split.status,'accepted')
  const other=await review('order','quality','new')
  assert.notEqual(other.status,'accepted')
  const peer=await review('order','spec','new')
  assert.notEqual(peer.status,'accepted')
  assert.match(peer.next.join(' '),/bill.*quality/)
  assert.equal(peer.progressSummary.counts.current,3)
  const signed=await review('bill','quality','new')
  assert.equal(signed.status,'accepted')
  const restored=(await read()).runs.at(-1)
  assert.equal(restored.status,'accepted')
  assert.ok(restored.criteria[0].evidence.every(e=>e.head===before.head))
  assert.equal(restored.events.filter(e=>e.op==='evidence'&&e.kind==='test').length,3)
})

for (const [kind,number,parent] of [['map',42,null],['child',43,42],['standalone',53,null]]) {
  test('current adoption is scheduled once and revoked across restart for '+kind,async t=>{
    const {mkdir}=await import('node:fs/promises')
    const base=await mkdtemp(join(await realpath(tmpdir()),'scope-'))
    t.after(()=>rm(base,{recursive:true,force:true}))
    const root=join(base,'child-routing')
    await mkdir(root)
    const add=async (action,map='50')=>{
      const {projectId,head,revision}=await readFactory(root)
      return writeFactory(root,{projectId,head,revision,map,requestId:randomUUID(),...action})
    }
    await add({...create,target:{kind:'standalone',number:50,parent:null}})
    const counter={...report,op:'counter',caseId:'flash'}
    await add({...counter,action:'define',input:'慢加载子票',expected:'首帧至末帧都不闪现'})
    const [card]=reviewImprovements(await add({...counter,action:'verify',actual:'首帧闪现',result:'fail',proof:'before.webm 100ms'}))
    const decide=type=>add({op:'record',section:'retro',entry:{type,suggestion:card.id}})
    await decide('adopt')
    const map=String(number)
    const first=await add({...create,target:{kind,number,parent}},map)
    assert.equal(requests(first).length,1)
    assert.equal(requests(first)[0].check.sources[0].id,card.id)
    await add(progress,map)
    const read=()=>readFactory(root)
    assert.equal(requests(await read()).length,1)
    await decide('revoke')
    assert.equal(requests(await read()).length,0)
    assert.equal((await read()).applications.metrics.passed.count,0)
  })
}
