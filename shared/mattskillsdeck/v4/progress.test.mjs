import './github-read.fixture.mjs'
import {readFactory} from './store.mjs'
import {writeFile} from 'node:fs/promises'
import {progressView} from './progress-view.mjs'
import {step} from './verify-progress.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('eight checks retain history and scope revalidation to changed inputs',async t=>{
  const dir=await mkdtemp(join(await realpath(tmpdir()),'progress-'))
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
      const path=join(dir,'demo','.scratch','mattskillsdeck-v6','0000000001.rev','fixture-170-0.log')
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
  const root=await mkdtemp(join(await realpath(tmpdir()),'mapping-'))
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

test('incremental rechecks match independent full verification on identical final inputs',async t=>{
  const dir=await mkdtemp(join(await realpath(tmpdir()),'full-control-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const root=join(dir,'incremental')
  const ids=['167','168','169','170','171','172','173','174']
  const retained=[ids,['167','170'],['167','170'],['167'],ids]
  let run
  for(const [phase,expected] of retained.entries()){
    run=await step(root,phase)
    const {rows,plan,tasks}=run.progressSummary
    assert.deepEqual(rows.filter(r=>r.status==='accepted').map(r=>r.id),expected)
    assert.deepEqual(tasks.map(task=>task.proof),ids.map(id=>'已实现隔离功能 '+id))
    for(const method of ['spec','quality','test']){
      assert.deepEqual(plan.filter(p=>p.method===method).flatMap(p=>p.criteria).sort(),ids.filter(id=>!expected.includes(id)))
    }
    if(phase===3) assert.ok(rows.find(r=>r.id==='174').impact.paths.some(path=>path.includes('170')))
  }
  const full=await step(join(dir,'full'),0,{full:true})
  const verdict=r=>r.criteria.map(i=>[i.id,i.status,i.missing,i.counters.map(c=>[c.caseId,c.status])])
  assert.deepEqual(verdict(run),verdict(full))
  assert.equal(full.progressSummary.counts.current,8)
  assert.equal(run.progressSummary.rows[0].head,full.progressSummary.rows[0].head)
  for(const kind of ['test','spec','quality']){
    const receipts=r=>r.events.filter(e=>e.op==='evidence'&&e.kind===kind).map(e=>e.criterion)
    assert.deepEqual(receipts(full),ids)
    assert.deepEqual(receipts(run),[...ids,...ids.slice(1)])
  }
})

for(const [scenario,recheck] of [
  ['shared fault',['shared']],['unknown',['shared','consumer','free']],
  ['unmapped',['shared','consumer','free']],['expired',['free']],['other task',['shared','consumer','free']]
]) test('same-version full control agrees with factory revalidation: '+scenario,async t=>{
  const {writeFactory}=await import('./store.mjs')
  const {randomUUID}=await import('node:crypto')
  const {readFile}=await import('node:fs/promises')
  const root=await mkdtemp(join(await realpath(tmpdir()),'control-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const ids=['shared','consumer','free']
  for(const id of ids)await writeFile(join(root,id+'.txt'),'2')
  let state=await readFactory(root)
  const run=map=>state.runs.find(r=>r.map===map)
  const add=async(map,action)=>{
    const {head,revision,projectId}=state
    state=await writeFactory(root,{map,head,revision,projectId,requestId:randomUUID(),...action})
  }
  async function create(map){
    await add(map,{op:'create',title:'隔离算术',strategy:'parallel',scope:'workflow',mode:'interactive',
      criteria:ids.map(id=>({id,text:'计算 '+id,needs:['test'],dependsOn:id==='consumer'?['shared']:[]}))})
    for(const criterion of ids)await add(map,{op:'counter',criterion,caseId:'arithmetic',action:'define',
      input:'读取当前操作数',expected:'计算结果 4'})
  }
  const executions=[]
  async function measure(map){
    for(const id of ids){
      const item=run(map).criteria.find(c=>c.id===id)
      if(item.status==='accepted'||item.blockedBy.length)continue
      const command={criterion:id,caseId:'arithmetic',op:'counter'}
      if(!run(map).events.some(e=>e.op==='progress'&&e.criterion===id)||item.status==='stale'){
        const inputs={modules:[id+'.txt'],dependencies:item.dependsOn}
        await add(map,{op:'progress',actor:'author',criterion:id,note:'已实现 '+id,state:'ready',
          ...(scenario==='unmapped'&&id==='free'?{}:{inputs})})
      }
      const read=async name=>Number(await readFile(join(root,name+'.txt'),'utf8'))
      const operands=[await read(id),id==='consumer'?await read('shared'):2]
      const value=operands[0]*operands[1]
      const result=value===4?'pass':'fail'
      const path='.scratch/mattskillsdeck-v6/'+String(run(map).events[0].revision).padStart(10,'0')+'.rev/'+id+state.revision+'.md'
      const actual='计算结果 '+value
      executions.push(id)
      // Rechecking a changed head can legitimately give the same product.
      // Record what was measured so this isn't a renamed copy of the old proof.
      await writeFile(join(root,path),actual+'\n'+JSON.stringify({head:state.head,criterion:id,operands}))
      const proof=path+':1'
      await add(map,{...command,action:'verify',actor:'tester',actual,result,proof})
      if(result==='fail')continue
      for(const kind of ['test','spec','quality'])await add(map,{op:'evidence',criterion:id,kind,result,actor:'fixture-'+kind,proof})
    }
  }
  await create('31')
  await measure('31')
  assert.equal(run('31').status,'accepted')
  if(scenario==='shared fault')await writeFile(join(root,'shared.txt'),'3')
  if(scenario==='unknown')await writeFile(join(root,'new.txt'),'new')
  if(scenario==='unmapped')await writeFile(join(root,'free.txt'),'02')
  if(scenario==='expired'){
    const proof=run('31').criteria[2].evidence[0].proof.split(':')[0]
    await writeFile(join(root,proof),'changed')
  }
  state=await readFactory(root)
  const map=scenario==='other task'?'32':'31'
  if(map==='32')await create(map)
  const head=state.head
  executions.length=0
  await measure(map)
  assert.deepEqual(executions,recheck)
  const verdict=map=>[run(map).status,run(map).criteria.map(c=>[c.id,c.status,c.blockedBy,c.counters.map(k=>k.status)])]
  const incremental=verdict(map)
  assert.equal(incremental[0],scenario==='shared fault'?'rework':'accepted')
  if(scenario==='shared fault')assert.deepEqual(incremental[1].map(c=>c[1]),['rework','blocked','accepted'])
  executions.length=0
  await create('33')
  await measure('33')
  assert.equal(state.head,head)
  assert.deepEqual(executions,scenario==='shared fault'?['shared','free']:ids)
  assert.deepEqual(verdict('33'),incremental)
})
