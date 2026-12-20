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
