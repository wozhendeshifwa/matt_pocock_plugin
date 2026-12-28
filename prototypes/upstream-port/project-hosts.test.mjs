import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createProjectHosts} from './project-hosts.mjs'

for (const [method,payload,retry] of [
  ['snapshot',{},true],['__deck_tool_call__',{name:'deck_context'},true],
  ['setupLayout',{layout:'compact'},false],['__deck_tool_call__',{name:'deck_issue_patch'},false],
  ['gitPush',{},false],['unknown',{},false]
]) test('worker exit during '+method+' '+JSON.stringify(payload), async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'restart-'))
  const children=[]
  const hosts=createProjectHosts(dir,()=>{
    const child=new EventEmitter()
    children.push(child)
    child.stderr={resume(){}}
    child.kill=()=>child.emit('exit')
    child.send=({id})=>queueMicrotask(()=>{
      if(child===children[0]) child.emit('exit')
      else child.emit('message',{id,result:'ok'})
    })
    return child
  })
  t.after(async()=>{await hosts.dispose();await rm(dir,{recursive:true,force:true})})
  const call=hosts.call(dir,method,payload)
  if(retry) assert.equal(await call,'ok')
  else await assert.rejects(call,/退出/)
  assert.equal(children.length,retry?2:1)
  assert.equal(await hosts.call(dir,'cwd',{}),'ok')
  children[0].emit('exit')
  assert.equal(await hosts.call(dir,'cwd',{}),'ok')
  assert.equal(children.length,2)
  await hosts.dispose()
  await assert.rejects(hosts.call(dir,'cwd',{}))
})
