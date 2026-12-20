import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
  const root = await mkdtemp(join(tmpdir(),'schedule-'))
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
  assert.equal(requests(await add(progress))[0].status,'planned')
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
