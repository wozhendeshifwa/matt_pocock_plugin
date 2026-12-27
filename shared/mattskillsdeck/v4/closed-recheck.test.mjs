import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {readFactory,writeFactory} from './store.mjs'

test('a completed prerequisite needs new measurements and both reviews after downstream integration',async t=>{
  const base=await mkdtemp(join(await realpath(tmpdir()),'closed-recheck-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'recheck-child-routing')
  const git=(cwd,...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],
    {cwd,windowsHide:true,encoding:'utf8',stdio:'pipe'}).trim()
  await mkdir(join(root,'.scratch'),{recursive:true})
  git(root,'init','-q')
  git(root,'remote','add','origin','https://github.com/fixture-team/fixture-project.git')
  await writeFile(join(root,'.gitignore'),'.scratch/\n')
  git(root,'add','.gitignore')
  git(root,'commit','-qm','baseline')
  const remote=issues=>writeFile(join(root,'.scratch/remote.json'),JSON.stringify(issues))
  await remote({})
  const [owner,worker,spec,quality,receiver,verifier]=['1','2','3','4','5','6'].map(n=>'codex-'+n.repeat(64))
  let snapshot=await readFactory(root)
  const apply=async (actor,fields,path=root)=>{
    const {projectId,revision,head}=snapshot
    snapshot=await writeFactory(path,{projectId,revision,head,map:'42',requestId:'step-'+revision,...fields},undefined,actor && (()=>actor))
    return snapshot
  }
  await apply(null,{op:'create',title:'Map',mode:'autonomous',strategy:'persistent',scope:'workflow',criteria:[
    {id:'a',text:'#43 check',needs:['test'],dependsOn:[]},{id:'b',text:'#45 next',needs:['test'],dependsOn:['a']}]})
  const counter={op:'counter',caseId:'case'}
  for(const criterion of ['a','b']) await apply(null,{...counter,criterion,action:'define',input:'x',expected:'y'})
  async function integrate(criterion){
    const work=join(base,criterion)
    git(root,'worktree','add','-q','-b',criterion,work)
    const step={op:'progress',criterion,note:'check implementation'}
    await apply(owner,{...step,state:'waiting',workerId:(await readFactory(work)).workerId})
    await apply(worker,{...step,state:'running'},work)
    await writeFile(join(work,criterion),'feature')
    git(work,'add',criterion)
    git(work,'commit','-qm',criterion)
    await apply(worker,{...step,state:'ready'},work)
    const commit=git(work,'rev-parse','HEAD')
    git(root,'merge','--ff-only',commit)
    snapshot=await readFactory(root)
    return commit
  }
  async function measure(criterion,commit){
    const path='.scratch/mattskillsdeck-v6/0000000001.rev/'+criterion+'-'+commit+'.md'
    const rows=['反例输入 x 实测输出 y','回归测试 17 项通过','逐条核对验收目标和实测结果','审查集成差异及错误处理']
      .map(line=>criterion+' '+commit+' '+line)
    await writeFile(join(root,path),rows.join('\n'))
    const verify={...counter,criterion,action:'verify',result:'pass',proof:path+':1',actual:rows[0]}
    const sign=(actor,kind,n)=>apply(actor,{op:'evidence',criterion,kind,result:'pass',proof:path+':'+n})
    return {verify,async accept(){
      await apply(owner,verify)
      await sign(owner,'test',2)
      await sign(spec,'spec',3)
      return sign(quality,'quality',4)
    }}
  }
  const initial=await measure('a',await integrate('a'))
  await remote({43:{state:'CLOSED',stateReason:'COMPLETED',closedAt:new Date().toISOString()}})
  await assert.rejects(apply(owner,initial.verify),/#43/)
  await remote({})
  assert.deepEqual((await initial.accept()).runs[0].available,['b'])
  const closed={state:'CLOSED',stateReason:'COMPLETED',closedAt:new Date().toISOString()}
  t.mock.timers.enable({apis:['Date'],now:Date.parse(closed.closedAt)+60000})
  const dependency={number:43,url:'https://github.com/fixture-team/fixture-project/issues/43',...closed}
  await remote({43:closed,45:{blockedBy:{totalCount:1,nodes:[dependency]}}})
  const commit=await integrate('b')
  const first=await measure('a',commit), next=await measure('b',commit)
  await assert.rejects(apply(owner,next.verify),/dependencies/)
  await assert.rejects(apply(worker,first.verify),/主管/)
  await assert.rejects(apply(owner,initial.verify),/复用/)
  await assert.rejects(apply(owner,{op:'progress',criterion:'a',state:'waiting',workerId:'6'.repeat(64),note:'queue'}),/#43/)
  for(const [change,reason] of [
    [{stateReason:'NOT_PLANNED'},/#43/],
    [{id:'moved'},/身份/],
    [{timelineItems:{totalCount:1,nodes:[{createdAt:closed.closedAt}]}},/重开/],
  ]){
    await remote({43:{...closed,...change}})
    await assert.rejects(apply(owner,first.verify),reason)
  }
  await remote({43:closed,45:{blockedBy:{totalCount:1,nodes:[dependency]}}})
  const checked=await first.accept()
  assert.equal(checked.runs[0].execution.a.integration,commit)
  assert.deepEqual(checked.runs[0].criteria[1].blockedBy,[])
  await next.accept()
  assert.equal((await readFactory(root)).runs[0].status,'accepted')
  // The first closure still predates every subsequent remeasurement.
  await writeFile(join(root,'b'),'later version')
  git(root,'commit','-qam','next integration')
  snapshot=await readFactory(root)
  const later=await measure('a',git(root,'rev-parse','HEAD'))
  const fresh=join(base,'fresh')
  git(root,'worktree','add','-q','--detach',fresh)
  const original=snapshot.runs[0].progressSummary.tasks
  const step={op:'progress',criterion:'a',note:'verify only',reverify:true}
  const queue={...step,state:'waiting',workerId:(await readFactory(fresh)).workerId}
  await assert.rejects(apply(receiver,{...queue,inputs:{modules:['a'],dependencies:[]}}),/#43|复验/)
  await apply(receiver,queue)
  assert.deepEqual(snapshot.runs[0].progressSummary.tasks,original)
  await apply(verifier,{...step,state:'running'},fresh)
  await writeFile(join(fresh,'a'),'different')
  await assert.rejects(apply(verifier,{...step,state:'ready'},fresh),/候选|复验/)
  await apply(null,{op:'pause'})
  await apply(null,{op:'resume'})
  await assert.rejects(apply(verifier,{op:'progress',criterion:'a',state:'blocked',note:'stopped'},fresh),/复验状态/)
  await apply(verifier,{...step,state:'blocked'},fresh)
  await writeFile(join(fresh,'a'),'feature')
  await apply(receiver,queue)
  await apply(verifier,{...step,state:'running'},fresh)
  await apply(verifier,{...step,state:'ready'},fresh)
  await assert.rejects(apply(owner,later.verify),/主管/)
  const pending=await apply(receiver,later.verify)
  assert.equal(pending.runs[0].execution.a.executor,verifier)
  assert.deepEqual(pending.runs[0].progressSummary.tasks,original)
  assert.deepEqual(pending.runs[0].criteria[1].blockedBy,['a'])
})
