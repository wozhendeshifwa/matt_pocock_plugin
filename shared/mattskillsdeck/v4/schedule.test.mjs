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

