import './github-read.fixture.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,realpath,rm,access} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {readFactory,writeFactory} from './store.mjs'

test('registered worker reports only to its assigned owner criterion',async t=>{
  const base=await mkdtemp(join(await realpath(tmpdir()),'factory-owner-'))
  const main=join(base,'main')
  await (await import('node:fs/promises')).mkdir(main)
  t.after(()=>rm(base,{recursive:true,force:true}))
  const git=(...args)=>execFileSync('git',args,{cwd:main,windowsHide:true})
  git('init','-q')
  git('remote','add','origin','https://github.com/fixture-team/fixture-project.git')
  git('-c','user.email=fixture@example.invalid','-c','user.name=Fixture','commit','--allow-empty','-qm','initial')
  const worker=join(base,'worker')
  git('worktree','add','-q','--detach',worker)
  const send=async(root,action)=>{
    const {head,revision,projectId}=await readFactory(root)
    return writeFactory(root,{projectId,head,revision,requestId:randomUUID(),map:'42',...action})
  }
  const create={op:'create',title:'owner',strategy:'standard',scope:'workflow',mode:'interactive',
    criteria:['a','b'].map(id=>({id,text:id,needs:['test'],dependsOn:[]}))}
  await send(main,create)
  const view=await readFactory(worker)
  assert.equal(view.revision,1)
  assert.match(view.workerId,/^[a-f0-9]{64}$/)
  await assert.rejects(send(worker,{...create,map:'43'}),/worktree/)
  const report={op:'progress',actor:'worker',criterion:'a',state:'ready',note:'candidate ready'}
  await assert.rejects(send(worker,report),/worktree/)
  await send(main,{...report,state:'running',workerId:view.workerId})
  await assert.rejects(send(worker,{...report,criterion:'b'}),/worktree/)
  await assert.rejects(send(worker,{...report,actor:'other'}),/worktree/)
  await send(worker,report)
  const owner=await readFactory(main)
  assert.equal(owner.revision,3)
  assert.equal(owner.runs[0].events.at(-1).sourceWorker,view.workerId)
  await assert.rejects(send(worker,report),/worktree/)
  await send(main,{op:'pause'})
  await assert.rejects(send(worker,report),/worktree|paused/)
  git('config','extensions.worktreeConfig','true')
  git('-C',worker,'config','--worktree','remote.origin.url','https://github.com/fixture-team/foreign.git')
  await assert.rejects(readFactory(worker),/Foreign worktree/)
  await assert.rejects(access(join(worker,'.scratch','mattskillsdeck-v6')))
})
