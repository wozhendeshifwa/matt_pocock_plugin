import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkpoint, deliver, marker } from './host/desktop-resume.mjs'

function fixture(){
  const header={id:'a',cwd:'p',agentPreset:'standard'}
  const user={id:'u',source:{kind:'user'},content:[{text:marker+' read'}]}
  const events=[
    ['agent/inbox/spliced',{inserted:[user]}],['turn/start',{turn:1}],['user/message',user],
    ['tool/call',{name:'read',callId:'c',arguments:'{}'}],
    ['tool/result',{message:{toolCallId:'c',isError:false}}],
    ['turn/end',{turn:1,reason:{kind:'aborted',reason:{kind:'disposed'}}}],
    ['session/end-seed',{}]
  ].map(([type,data],seq)=>({type,data,seq,time:10}))
  const sent=[]
  const agent={id:'a',session:{id:'a',header,ownEvents:()=>events},options:{},
    inbox:{nextStep:[],nextTurn:[]},followup:m=>sent.push(m)}
  const services={agents:new Map([['a',agent]]),workspaceRegistry:{list:()=>[{sessionIds:['a'],path:'p'}],archivedSessionIds:[]},
    agentPresets:{composedPreset:()=>header.agentPreset}}
  const plan={armed:1,expires:180001,offline:11,state:checkpoint(header,events.slice(0,-1),true)}
  const base=join(mkdtempSync(join(tmpdir(),'deck-plan-')),'lease')
  return {events,sent,agent,base,run:(time=12)=>deliver({get:k=>services[k]},plan,base,()=>time)}
}
test('same session, one plugin message, no retry after ambiguous delivery',()=>{
  const f=fixture()
  assert.ok(f.run())
  assert.throws(()=>f.run())
  assert.deepEqual(f.sent.map(m=>m.source.kind),['mattskillsdeck-restart'])
})
for(const [reason,change] of Object.entries({
  pause:f=>f.events[5].data.reason.reason.kind='interrupted',
  complete:f=>f.events[5].data.reason.kind='completed',
  optOut:f=>f.events[2].data.content[0].text='read',
  write:f=>f.events[3].data.name='shell',
  pending:f=>f.events.splice(4,1),
  failed:f=>f.events[4].data.message.isError=true,
  input:f=>f.agent.inbox.nextTurn.push({}),
  superseded:f=>f.events.splice(5,0,f.events[2]),
  changed:f=>f.agent.session.header.cwd='q',
  cancel:f=>writeFileSync(f.base+'.decision','cancelled'),
  expired:()=>{}
})) test('blocks '+reason,()=>{
  const f=fixture()
  change(f)
  assert.throws(()=>f.run(reason==='expired'?180001:12))
  assert.equal(f.sent.length,0)
})
