import {readFactory} from './store.mjs'
import {writeFile} from 'node:fs/promises'
import {progressView} from './progress-view.mjs'
import {step} from './verify-progress.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('eight checks retain history and scope revalidation to changed inputs',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'progress-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  for(const [phase,count] of [8,2,2,1,8].entries()){
    const run=await step(join(dir,'demo'),phase)
    assert.equal(run.criteria.filter(i=>i.status==='accepted').length,count)
    assert.deepEqual(run.progressSummary.counts,{implemented:8,tasks:8,historical:8,current:count,total:8})
    const {rows,plan}=run.progressSummary
    const render=(tag,props,...children)=>children.join(' ')
    const t=Object.assign(zh=>zh,{term:k=>k})
    const view=progressView(render,t,run,false)
    for(const label of ['历史已验收','已实现','复验计划','当前已验收','原始证据'])assert.ok(view.includes(label))
    assert.deepEqual((await readFactory(join(dir,'demo'))).runs[0].progressSummary,run.progressSummary)
    assert.equal(new Set(plan.flatMap(p=>p.criteria)).size,8-count)
    if(phase===2)assert.equal(rows.find(r=>r.id==='170').impact.type,'unaffected')
    if(phase===0||phase===2){
      const path=join(dir,'demo','.scratch','mattskillsdeck-v4','0000000001.rev','fixture-170-0.log')
      const {readFile}=await import('node:fs/promises')
      const original=await readFile(path)
      await writeFile(path,'changed')
      const [changed]=(await readFactory(join(dir,'demo'))).runs
      assert.equal(changed.progressSummary.counts.current,phase===0?3:1)
      assert.equal(changed.progressSummary.counts.historical,8)
      await writeFile(path,original)
    }
    if(phase===3)assert.equal(rows.find(r=>r.id==='170').impact.type,'direct')
    if(phase===4){
      await writeFile(join(dir,'demo','unknown.txt'),'unmapped')
      const [next]=(await readFactory(join(dir,'demo'))).runs
      assert.equal(next.progressSummary.counts.current,0)
      assert.equal(next.progressSummary.counts.historical,8)
      assert.ok(next.progressSummary.rows.every(r=>r.impact.type==='unknown'))
    }
    assert.equal(run.progressSummary.rows.filter(r=>r.status==='accepted').length,count)
  }
})
test('running assignments share one task without claiming implementation',async t=>{
  const root=await mkdtemp(join(tmpdir(),'mapping-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const {writeFactory}=await import('./store.mjs')
  const {randomUUID}=await import('node:crypto')
  let state=await readFactory(root)
  const add=async command=>{
    const {head,projectId,revision}=state
    state=await writeFactory(root,{map:'82',requestId:randomUUID(),head,projectId,revision,...command})
  }
  await add({op:'create',criteria:['a','b'].map(id=>({id,text:'task '+id,needs:['test'],dependsOn:[]})),
    title:'mapping',mode:'interactive',scope:'workflow',strategy:'parallel'})
  for(const criterion of ['a','b'])await add({op:'progress',criterion,state:'running',task:'same',actor:'worker',note:'检查两项输入'})
  const summary=state.runs[0].progressSummary
  assert.deepEqual(summary.tasks,[{id:'same',criteria:['a','b']}])
  assert.equal(summary.counts.implemented,0)
})
