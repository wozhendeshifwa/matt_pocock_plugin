import test from 'node:test'
import assert from 'node:assert/strict'
import { runsFrom } from './run.mjs'

function create(number, target) {
  const map = String(number)
  return {version:'v1',command:{op:'create',projectId:'repo-a',requestId:'start-'+map,map,
    title:'work',mode:'interactive',scope:'stage',strategy:'standard',target,
    criteria:[{id:'check',text:'check',needs:['test'],dependsOn:[]}]}}
}
const parent = create(12,{kind:'map',number:12,parent:null})
const child = create(13,{kind:'child',number:13,parent:12})
test('whole map and child cannot claim each other in either order',()=>{
  for(const log of [[parent,child],[child,parent]]) assert.throws(()=>runsFrom(log,'v1'),/owner #/)
})
test('standalone and child retain explicit immutable target and creation identity',()=>{
  const single = create(15,{kind:'standalone',number:15,parent:null})
  const runs = runsFrom([single,child],'v2')
  for(const row of [single,child]){
    const run = runs.find(item=>item.map===row.command.map)
    assert.deepEqual(run.target,row.command.target)
    assert.equal(run.runId,'repo-a/start-'+row.command.map)
    assert.equal(run.scope,'stage')
  }
})
test('missing, contradictory and self parent identities fail closed',()=>{
  for(const target of [{kind:'child',number:13},{kind:'child',number:13,parent:13},
    {kind:'standalone',number:13,parent:12},{kind:'map',number:14,parent:null},
    {kind:'unknown',number:13,parent:null}]) assert.throws(()=>runsFrom([create(13,target)],'v1'),/target/)
})

test('remote target guard rejects moved, closed, incomplete, foreign and blocked issue data', async()=>{
  const {verifyIssue} = await import('./issue-identity.mjs')
  const url = 'https://github.com/team/project/issues/'
  const issue = {number:13,url:url+13,state:'OPEN',labels:[],parent:{number:12,url:url+12,state:'OPEN'},
    blockedBy:{totalCount:1,nodes:[{state:'CLOSED',url:url+1,number:1}]}}
  const verify = data => verifyIssue('team/project',child.command.target,data)
  verify(issue)
  for (const change of [{state:'CLOSED'}, {url:url+'9'}, {parent:null},{parent:undefined},
    {parent:{...issue.parent,number:14}}, {labels:[{name:'wayfinder:map'}]},
    {blockedBy:{totalCount:2,nodes:issue.blockedBy.nodes}}, {blockedBy:{totalCount:1,nodes:[{state:'OPEN'}]}}])
    assert.throws(()=>verify({...issue,...change}))
})

test('retirement requires explicit owner confirmation and cannot erase a pause or reuse old evidence',()=>{
  const retire={version:'v1',command:{op:'retire',map:'12',projectId:'repo-a',requestId:'stop',
    runId:'repo-a/start-12',confirmed:true,reason:'parent changed',head:'v1'}}
  const paused={version:'v1',command:{op:'pause',map:'12',projectId:'repo-a',requestId:'hold'}}
  assert.throws(()=>runsFrom([parent,paused,retire],'v1'),/paused/)
  assert.throws(()=>runsFrom([parent,{...retire,command:{...retire.command,confirmed:false}}],'v1'),/retirement/)
  const fresh=structuredClone(parent)
  fresh.command.requestId='new-12'
  const [run]=runsFrom([parent,retire,fresh],'v1')
  assert.equal(run.runId,'repo-a/new-12')
  assert.equal(run.events.length,1)
  assert.equal(runsFrom([parent,retire,child],'v1')[0].target.kind,'child')
})

test('explicit stopped receipt releases a transferred paused child without resuming it',()=>{
  const event = action=>({version:'v1',command:{projectId:'repo-a',map:'13',requestId:action.op,...action}})
  const start=event({op:'progress',criterion:'check',state:'running',actor:'worker',note:'working'})
  const stop=event({op:'retire',runId:'repo-a/start-13',head:'v1',confirmed:true,reason:'transferred'})
  assert.throws(()=>runsFrom([child,start,stop],'v1'),/retirement/)
  const log=[child,start,event({op:'pause'})]
  stop.command.stopReceipt={confirmed:true,actor:'owner',proof:'worker stopped and checked at audit.log:8'}
  assert.deepEqual(runsFrom([...log,stop],'v1'),[])
  const next=create(13,{kind:'child',number:13,parent:66})
  next.command.requestId='replacement'
  const [fresh]=runsFrom([...log,stop,next],'v1')
  assert.equal(fresh.events.length,1)
  assert.equal(fresh.target.parent,66)
  assert.equal(fresh.criteria[0].evidence.length,0)
})
