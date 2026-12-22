import test from 'node:test'
import assert from 'node:assert/strict'
import {checkCompletion,completionControl} from './completion.mjs'

const item={id:'a',text:'#42 example',status:'accepted',dependsOn:[],contributors:['builder'],
  evidence:['spec','quality'].map(kind=>({kind,actor:kind,result:'pass'}))}
const run={scope:'workflow',runId:'r',head:'h',nodes:['node'],target:{kind:'map',number:10},criteria:[item],
  execution:{a:{phase:'accepted',integration:'sha'}}}
const state={projectId:'p',head:'h',revision:1,runs:[run]}

test('child acceptance does not sign the whole map',()=>{
  assert.equal(checkCompletion(state,42,'sha').child,true)
  assert.throws(()=>checkCompletion(state,10,'sha'))
})
for(const [name,mutate] of Object.entries({
  paused:r=>r.paused=true, stale:r=>r.head='old', dependency:r=>r.criteria[0].dependsOn=['missing'],
  rework:r=>r.criteria[0].status='rework', commit:r=>r.execution.a.integration='old',
  missing:r=>r.criteria[0].evidence.pop(), duplicate:r=>r.criteria[0].evidence[0].actor='quality',
  builder:r=>r.criteria[0].evidence[0].actor='builder', identity:r=>r.nodes=[],
})) test('deny '+name,()=>{
  const copy=structuredClone(state)
  mutate(copy.runs[0])
  assert.throws(()=>checkCompletion(copy,42,'sha'))
})

test('revision change prevents submission before first field',async()=>{
  let revision=1
  const gate=completionControl({authorize:async()=>'host',available:async()=>{},reserve:async()=>{},observe:async()=>({revision}),readBack:async()=>true})
  const target=['root','org/repo',42]
  const token=await gate.prepare(...target)
  revision++
  let writes=0
  await assert.rejects(gate.confirm(...target,token,()=>writes++),/过期/)
  assert.equal(writes,0)
})

test('concurrent and uncertain writes reconcile original target without retry',async()=>{
  let writes=0
  const target=['root','org/repo',42]
  const seen=[]
  const gate=completionControl({authorize:async()=>'host',available:async()=>{},reserve:async()=>{},observe:async(root,repo,number)=>({repo,number}),
    readBack:async(root,p)=>{seen.push([root,p.repo,p.number]);return false}})
  const token=await gate.prepare(...target)
  const attempt=()=>gate.confirm(...target,token,()=>{writes++;throw Error('timeout')})
  await Promise.all([assert.rejects(attempt(),/回执未知/),assert.rejects(attempt(),/已有写入/)])
  await assert.rejects(attempt(),/已有写入/)
  assert.equal(writes,1)
  assert.deepEqual(seen,[target])
})
import {completionPreview,remoteOutcome,checkLegacyPublication} from './completion.mjs'
import {readFactory,reserveCompletion} from './store.mjs'
import {storage} from './workspace.mjs'
import {mkdir,mkdtemp,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('PR drift and draft do not approve external writes',async()=>{
  const repo='org/repo'
  const data={number:9,url:'https://github.com/org/repo/pull/9',state:'OPEN',isDraft:false,headRefOid:'a'.repeat(40),baseRefOid:'b'.repeat(40)}
  const probe=async(change)=>{
    let calls=0
    return completionPreview('.',42,9,{repository:async()=>repo,observe:async()=>({commit:data.headRefOid}),
      read:async()=>({stdout:JSON.stringify({...data,...(++calls===2?change:{})})})})
  }
  assert.equal((await probe({})).writeAuthorized,false)
  for(const change of [{baseRefOid:'c'.repeat(40)},{headRefOid:'d'.repeat(40)},{isDraft:true},{state:'MERGED'}]) await assert.rejects(probe(change))
})
test('remote administrative reasons never issue acceptance',()=>{
  const result=remoteOutcome({state:'CLOSED',stateReason:'NOT_PLANNED'})
  assert.equal(result.reason,'NOT_PLANNED')
  assert.equal(result.administrative,true)
  assert.equal(result.accepted,false)
  assert.equal(remoteOutcome({state:'CLOSED',stateReason:'COMPLETED'}).accepted,false)
})
test('concurrent callers share a durable reservation across fresh reads',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'msd-complete-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const {projectId,head}=await readFactory(root)
  await mkdir(join(storage(root),'0000000001.rev'),{recursive:true})
  const plan={project:projectId,head,revision:1,node:'ticket',opened:0}
  await assert.rejects(checkLegacyPublication(root),/旧推送/)
  const results=await Promise.allSettled([reserveCompletion(root,plan),reserveCompletion(root,plan)])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  await assert.rejects(reserveCompletion(root,{...plan,updated:2}),/已有关闭/)
})

test('pause while obtaining exclusive reservation invalidates the plan',async()=>{
  let revision=1,writes=0
  const gate=completionControl({observe:async()=>({revision}),authorize:async()=>'grant',
    available:async()=>{},reserve:async()=>{revision++}})
  const target=['root','org/repo',42]
  await assert.rejects(gate.confirm(...target,await gate.prepare(...target),()=>writes++),/暂停/)
  assert.equal(writes,0)
})
