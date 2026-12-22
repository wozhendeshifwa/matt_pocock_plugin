import assert from 'node:assert/strict'
import test from 'node:test'
import {completionControl} from '../../shared/mattskillsdeck/v4/completion.mjs'
import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createOriginalHost} from './node-host.mjs'
test('Codex rejects a mixed or batch close before resolving or mutating a ticket',async t=>{
  const root=await mkdtemp(join(tmpdir(),'msd-close-'))
  const dataRoot=join(root,'data'),workspaceRoot=join(root,'workspace')
  await mkdir(dataRoot)
  await mkdir(workspaceRoot)

  const cwd=process.cwd()
  process.chdir(dataRoot)
  t.after(()=>{process.chdir(cwd);return rm(root,{force:true,recursive:true})})
  let writes=0,changed=false
  const closeControl=completionControl({authorize:async()=>'host',available:async()=>{},reserve:async()=>{},
    observe:async(root,repo,number)=>({repo,number,revision:changed?2:1}),
    readBack:async(root,p)=>p.number===42 && p.repo==='org/project' && writes===1})
  const closeTransport={
    context:async()=>({data:{backend:{id:'github'},repo:{refId:'org/project'}}}),
    async execute(args,exec,recheck){
      changed=args.key==='43'
      await recheck()
      writes++
      return 'sent'
    },
  }
  const host=await createOriginalHost({dataRoot,workspaceRoot,closeControl,closeTransport})
  try {
    for(const args of [{key:'42',title:'never'},{key:'42',comment:'never'},{key:'42,43'},{key:['42','43']}])
      await assert.rejects(host.callTool('deck_issue_patch',{...args,close:true}),/不能混合/)
    assert.equal(writes,0)
    assert.equal(await host.callTool('deck_issue_patch',{key:'42',close:true}),'sent')
    await assert.rejects(host.callTool('deck_issue_patch',{key:'43',close:true}),/回执未知/)
    assert.equal(writes,1)
    for(const method of ['gitPush','initPublish','retryPush']) await assert.rejects(host.call(method,{}),/旧推送/)
  } finally { host.dispose() }
})
