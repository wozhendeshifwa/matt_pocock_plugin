import './github-read.fixture.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {copyFile,mkdir,mkdtemp,realpath,rm,writeFile,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readFactory,writeFactory} from './store.mjs'

import {childPrompt} from './child-prompt.mjs'
import {seed} from './acceptance-plan.mjs'

async function fixture(t,map='50'){
  const dir=await mkdtemp(join(await realpath(tmpdir()),'recheck-'))
  const root=join(dir,'child-routing')
  await mkdir(root)
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const read=async()=> (await readFactory(root)).runs[0]
  const add=async (command,identify)=>{
    const {head,projectId,revision}=await readFactory(root)
    return (await writeFactory(root,{map,head,projectId,revision,requestId:randomUUID(),...command},undefined,identify)).runs[0]
  }
  return {root,read,add}
}

test('head switch and boundary definition leave untouched available work prepared',async t=>{
  const {root,read,add}=await fixture(t)
  await add({op:'create',target:{kind:'standalone',number:50,parent:null},title:'隔离条件',mode:'interactive',scope:'workflow',strategy:'parallel',
    criteria:['a','b'].map(id=>({id,text:'计算 '+id,needs:['test'],dependsOn:[]}))})
  await writeFile(join(root,'change.txt'),'integration')
  await add({op:'counter',criterion:'b',caseId:'boundary',action:'define',input:'空值',expected:'返回零'})
  const run=await read()
  assert.ok(run.available.includes('b'))
  assert.equal(run.criteria[1].status,'prepared')
  assert.equal(run.progressSummary.rows[1].impact,undefined)
  assert.equal(run.progressSummary.counts.historical,0)
})

async function accepted(t){
  const f=await fixture(t)
  const {root,add}=f
  const ids=['base','child','free']
  for(const id of [...ids,'docs'])await writeFile(join(root,id+'.txt'),'original')
  await add({op:'create',target:{kind:'standalone',number:50,parent:null},title:'隔离验收',
    mode:'interactive',scope:'workflow',strategy:'parallel',
    criteria:ids.map(id=>({id,text:'计算 '+id,needs:['test'],dependsOn:id==='child'?['base']:[]}))})
  async function verify(criterion,round){
    const file='.scratch/mattskillsdeck-v6/0000000001.rev/'+criterion+round+'.log'
    await writeFile(join(root,file),'观察结果 '+criterion+' '+round)
    const proof=file+':1'
    await add({op:'counter',criterion,caseId:'boundary',action:'verify',actor:'tester',result:'pass',actual:'观察到返回零',proof})
    for(const kind of ['test','spec','quality']){
      const run=await add({op:'evidence',criterion,kind,actor:'fixture-'+kind,result:'pass',proof})
      if(kind==='spec' && round>1){
        const step=run.schedule.steps.find(s=>s.criterion===criterion)
        assert.deepEqual([step.action,step.kinds],['review',['quality']])
      }
    }
  }
  for(const criterion of ids){
    await add({op:'progress',criterion,state:'ready',actor:'author',note:'实现 '+criterion,
      inputs:{modules:[criterion+'.txt'],dependencies:criterion==='child'?['base']:[],unrelated:['docs.txt']}})
    await add({op:'counter',criterion,caseId:'boundary',action:'define',input:'空值',expected:'返回零'})
    await verify(criterion,1)
  }
  assert.equal((await f.read()).progressSummary.counts.current,3)
  return {...f,verify}
}

test('standalone read locates changed inputs, dependent work and concrete checks after restart',async t=>{
  const {root,read}=await accepted(t)
  await writeFile(join(root,'docs.txt'),'unrelated')
  assert.equal((await read()).progressSummary.counts.current,3)
  await writeFile(join(root,'base.txt'),'changed')
  const {rows,counts}=(await read()).progressSummary
  assert.equal(counts.historical,3)
  assert.equal(counts.current,1)
  assert.deepEqual(rows[0].revalidation.downstream,['child'])
  assert.equal(rows[0].revalidation.state,'recheck')
  assert.ok(rows[0].revalidation.reasons.includes('base/module:base.txt'))
  assert.deepEqual(rows[1].revalidation.redo.map(r=>r.method).sort(),['counter:boundary','quality','spec','test'])
  assert.equal(rows[2].revalidation.state,'current')
  assert.deepEqual((await read()).progressSummary.rows,rows)
})

test('missing independent proof invalidates only its branch and restores counts after fresh proofs',async t=>{
  const {root,read,add,verify}=await accepted(t)
  const before=(await read()).progressSummary
  await unlink(join(root,'.scratch/mattskillsdeck-v6/0000000001.rev/base1.log'))
  const missing=(await read()).progressSummary
  assert.equal(missing.counts.current,1)
  assert.equal(missing.rows[0].revalidation.state,'unknown')
  assert.equal(missing.rows[1].revalidation.redo.length,4)
  await add({op:'evidence',criterion:'base',kind:'test',actor:'tester',result:'fail',proof:'复测实际出现负值'})
  const failed=(await read()).progressSummary
  assert.equal(failed.rows[0].revalidation.state,'failed')
  assert.deepEqual(failed.rows[0].prior,before.rows[0].prior)
  await add({op:'progress',criterion:'base',state:'ready',actor:'author',note:'已修复负值'})
  const repaired=(await read()).progressSummary.rows[0]
  assert.ok(repaired.revalidation.reasons.some(reason=>reason.startsWith('progress:ready@')))
  await verify('base',2)
  await verify('child',2)
  const restored=(await read()).progressSummary
  assert.deepEqual(restored.counts,before.counts)
  assert.deepEqual((await read()).progressSummary,restored)
})

test('unmapped input requires verification and an old file cannot certify the new head',async t=>{
  const {root,read,add}=await accepted(t)
  await writeFile(join(root,'new.txt'),'unclassified')
  const changed=(await read()).progressSummary
  assert.equal(changed.counts.current,0)
  assert.ok(changed.rows.every(r=>r.revalidation.state==='unknown'))
  const folder='.scratch/mattskillsdeck-v6/0000000001.rev/'
  await copyFile(join(root,folder,'free1.log'),join(root,folder,'renamed.log'))
  await assert.rejects(add({op:'counter',criterion:'free',caseId:'boundary',action:'verify',
    actor:'tester',result:'pass',actual:'观察到返回零',proof:folder+'renamed.log:1'}),/旧版本/)
  await assert.rejects(add({op:'counter',criterion:'free',caseId:'boundary',action:'verify',
    actor:'tester',result:'pass',actual:'观察到返回零',proof:'.scratch/mattskillsdeck-v6/0000000001.rev/free1.log:1'}),/旧版本/)
  await unlink(join(root,'.scratch/mattskillsdeck-v6/0000000001.rev/free1.log'))
  await assert.rejects(add({op:'evidence',criterion:'free',kind:'test',actor:'tester',result:'pass',
    proof:'.scratch/mattskillsdeck-v6/0000000001.rev/free1.log:1'}),/旧版本/)
  const after=(await read()).progressSummary
  assert.deepEqual(after.counts,changed.counts)
  assert.match(after.rows[2].revalidation.reasons.join(' '),/原始证据/)
  assert.deepEqual(after.rows.slice(0,2),changed.rows.slice(0,2))
})

test('map child prompt reads the untouched condition on both hosts and still rejects pause',async t=>{
  const {root,read,add}=await fixture(t,'42')
  await writeFile(join(root,'issue.txt'),'- [ ] 仅打开一次')
  const item=seed(42,'#49 Windows',0)
  item.plan.conditions=[{id:'once',requirement:'仅打开一次',checks:[{id:'open',method:'automatic',
    expected:'one window',procedure:'open twice',role:'tester',evidence:'log',version:'build-17',environment:'Windows'}]}]
  await add({op:'create',title:'Windows',mode:'interactive',scope:'workflow',strategy:'parallel',criteria:[item]})
  await writeFile(join(root,'other.txt'),'integration')
  await add({op:'counter',criterion:item.id,caseId:'boundary',action:'define',input:'重复打开',expected:'仅打开一次'})
  assert.deepEqual((await read()).available,[])
  await add({op:'record',section:'preflight',entry:{criterion:item.id,condition:'once',check:'open',
    available:true,proof:'Windows VM-17, window probe log 32'}},()=> 'codex-'+'1'.repeat(64))
  const run=await read()
  assert.deepEqual(run.progressSummary.rows[0].revalidation.conditions,[{id:'once',checks:['open']}])
  assert.deepEqual(run.available,[item.id])
  const prompt=async host=>childPrompt(root,{factoryMap:'42',child:'49',runId:run.runId,
    revision:String((await readFactory(root)).revision)},host)
  for(const host of ['codex','dsh'])assert.equal((await prompt(host)).child,'49')
  await add({op:'pause'})
  await assert.rejects(prompt('codex'))
})
