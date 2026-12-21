import test from 'node:test'
import assert from 'node:assert/strict'
import {createHostService} from './host/service.mjs'

function fixture(closeControl) {
  const state = {repo:'example/project', writes:[]}
  const host = createHostService({
    closeControl, dataStore:{status:{status:'ready'},audit:async()=>{}}, skillCatalog:{},
    workspaceRegistry:{list:()=>[{path:process.cwd()}]},
    run:async (cmd,args)=>{
      if(cmd==='git') return {stdout:'https://github.com/'+state.repo+'.git'}
      state.writes.push(args)
      return {exitCode:0}
    },
  })
  return {state,host,request:()=>host.requestWrite('issue.edit',{
    projectRoot:process.cwd(),repo:state.repo,issue:42,title:'original',
  })}
}

test('repository switch consumes confirmation without writing',async()=>{
  const {state,host,request}=fixture()
  const {plan,confirmation}=await request()
  state.repo='other/project'
  await assert.rejects(host.confirmWrite(plan,confirmation.id),/origin/)
  state.repo='example/project'
  await assert.rejects(host.confirmWrite(plan,confirmation.id),/confirmation/)
  assert.deepEqual(state.writes,[])
})

test('confirmation snapshots arguments before async validation and only writes once',async()=>{
  const {state,host,request}=fixture()
  const {plan,confirmation}=structuredClone(await request())
  const first=host.confirmWrite(plan,confirmation.id)
  const duplicate=host.confirmWrite(plan,confirmation.id)
  plan.argv[4]='other/project'
  await Promise.all([first,assert.rejects(duplicate,/confirmation/)])
  assert.deepEqual(state.writes,[['issue','edit','42','--repo','example/project','--title','original']])
})

test('DSH rejects mixed closing fields at preview',async()=>{
  const {host,state}=fixture()
  for(const operation of ['issue.edit','issue.close']) {
    await assert.rejects(host.requestWrite(operation,{projectRoot:process.cwd(),repo:state.repo,issue:42,title:'never',close:true}),/混合/)
  }
  assert.deepEqual(state.writes,[])
})

import {completionControl} from '../../shared/mattskillsdeck/v4/completion.mjs'
test('DSH controlled closure requires a fresh trusted grant independently of confirmation',async()=>{
  let grant='original'
  const calls=[]
  const gate=completionControl({authorize:async()=>grant,available:async()=>{},reserve:async()=>{},
    observe:async(root,repo,number)=>({repo,number,revision:1}),
    readBack:async(root,plan)=>{calls.push([plan.repo,plan.number]);return true}})
  const {state,host}=fixture(gate)
  const request=()=>host.requestWrite('issue.close',{projectRoot:process.cwd(),repo:state.repo,issue:42})
  const old=await request()
  grant=null
  await assert.rejects(host.confirmWrite(old.plan,old.confirmation.id),/撤销/)
  assert.equal(state.writes.length,0)
  grant='fresh'
  const next=await request()
  await host.confirmWrite(next.plan,next.confirmation.id)
  assert.deepEqual(state.writes,[['issue','close','42','--repo','example/project']])
  assert.deepEqual(calls,[['example/project',42]])
})
test('DSH absent trusted authorization refuses closure and unbound push',async()=>{
  const {state,host}=fixture()
  await assert.rejects(host.requestWrite('issue.close',{projectRoot:process.cwd(),repo:state.repo,issue:42}),/授权/)
  await assert.rejects(host.requestWrite('git.push',{projectRoot:process.cwd(),localBranch:'main'}),/旧推送/)
  assert.deepEqual(state.writes,[])
})
