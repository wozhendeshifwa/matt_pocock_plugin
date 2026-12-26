import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readFactory,writeFactory} from './store.mjs'
import {checkPlan,goals,seed} from './acceptance-plan.mjs'
import {compactSkillPrefix,contextRequest} from '../context-requests.mjs'
import {verifyExecutionTicket} from './execution.mjs'
import {revisionImpact} from './run.mjs'

const automatic={id:'open',method:'automatic',role:'tester',environment:'Windows',evidence:'test log',
  procedure:'open twice',expected:'one window',version:'build-17'}
const conditions=[
  {id:'once',requirement:'仅打开一次',checks:[automatic,{...automatic,id:'review',method:'independent',
    role:'reviewer',evidence:'recording',procedure:'count visible windows'}]},
  {id:'draft',requirement:'保留草稿',checks:[{...automatic,method:'unsupported',procedure:'no draft probe',expected:'draft unchanged'}]},
]

async function save(t,target,item,body){
  const base=await mkdtemp(join(await realpath(tmpdir()),'verification-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,body?'recheck-child-routing':'child-routing')
  await mkdir(join(root,'.scratch'),{recursive:true})
  if (body) await writeFile(join(root,'.scratch','remote.json'),JSON.stringify({[target.number]:{body}}))
  const {projectId,revision,head}=await readFactory(root)
  await writeFactory(root,{op:'create',projectId,revision,head,map:String(target.number),target,
    requestId:'start',title:'Windows',mode:'interactive',strategy:'standard',scope:'workflow',criteria:Array.isArray(item)?item:[item]})
  return (await readFactory(root)).runs[0]
}

test('one map task retains two child conditions and three checks across factory reload',async t=>{
  const item=seed(42,'#43 Windows',0)
  item.plan.conditions=structuredClone(conditions)
  const run=await save(t,{kind:'map',number:42,parent:null},item)
  assert.equal(run.criteria.length,1)
  const [saved]=run.criteria
  assert.deepEqual(saved.plan.conditions,conditions)
  assert.deepEqual(saved.acceptance.verification,{ticket:43,conditionCount:2,checkCount:3,gaps:['draft.open:unsupported']})
  assert.notEqual(saved.status,'accepted')
  item.plan.conditions[0].checks[0].version='build-18'
  assert.equal(revisionImpact(run.criteria,[item],[])[0].direct,true)
})

test('split prompt and standalone prefill preserve authored IDs despite checklist reorder',async t=>{
  for(const prompt of [compactSkillPrefix('to-tickets','codex'),contextRequest('to-tickets',{project:'repo'})])
    assert.match(prompt,/verification-plan/)
  const body=['- [ ] 保留草稿','- [ ] 仅打开一次','```verification-plan',JSON.stringify(conditions),'```'].join('\r\n')
  const issue={number:50,title:'Windows',body}
  const items=goals(body).map((goal,i)=>seed(50,goal,i,issue.title,[],body))
  assert.deepEqual(items.map(c=>c.id),['draft','once'])
  const run=await save(t,{kind:'standalone',number:50,parent:null},items,body)
  assert.deepEqual(run.criteria[1].plan.conditions,[conditions[0]])
  assert.equal(run.criteria[1].acceptance.verification.ticket,50)
  checkPlan(run,issue,'team/project')
  assert.throws(()=>checkPlan(run,{...issue,body:body.replace('build-17','build-18')},'team/project'),/verification-plan/)
})

test('a standalone checklist binds each item once even without a verification-plan fence',()=>{
  const issue={number:50,title:'Windows',body:'- [ ] 保留草稿\n- [ ] 仅打开一次'}
  const criteria=conditions.map((c,i)=>{
    const item=seed(50,c.requirement,i)
    item.plan.conditions=[structuredClone(c)]
    return item
  })
  const check=(items,body=issue.body)=>checkPlan({target:{kind:'standalone'},map:'50',criteria:items},
    {...issue,body},'team/project')
  check(criteria)
  assert.throws(()=>check(criteria,''),/verification-plan/)
  assert.throws(()=>check(criteria,'保留草稿，且仅打开一次'),/verification-plan/)
  check([seed(50,'旧简票',0)],'')
  const saved=structuredClone(criteria)
  saved[0].plan.test=issue.body
  assert.throws(()=>check(saved,''),/verification-plan/)
  assert.throws(()=>check(criteria,'- [ ] 保留草稿'),/verification-plan/)
  for (const change of [
    ([a])=>delete a.plan.conditions,
    ([a,b])=>a.plan.conditions[0].id=b.plan.conditions[0].id,
    ([a,b])=>[a.plan.conditions,b.plan.conditions]=[b.plan.conditions,a.plan.conditions],
    items=>items.push({...structuredClone(items[0]),id:'extra'}),
    ([a,b])=>a.plan.conditions.push(...b.plan.conditions),
  ]) {
    const items=structuredClone(criteria)
    change(items)
    assert.throws(()=>check(items),/verification-plan/)
  }
})

test('legacy plan stays intact with unknown verification coverage',async t=>{
  const item=seed(43,'old goal',0)
  delete item.plan.conditions
  const run=await save(t,{kind:'child',number:43,parent:42},item)
  assert.deepEqual(run.criteria[0].plan,item.plan)
  assert.deepEqual(run.criteria[0].acceptance.verification,{ticket:43,conditionCount:null,checkCount:null,gaps:['conditions:missing']})
  assert.notEqual(run.criteria[0].status,'accepted')
})

test('map execution rechecks the child requirements against the live verification-plan',async t=>{
  const base=await mkdtemp(join(await realpath(tmpdir()),'mapping-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'child-routing')
  await mkdir(root)
  const authored=[{id:'window',requirement:'one window',checks:[automatic]}]
  await writeFile(join(root,'issue.txt'),['- [ ] one window','```verification-plan',JSON.stringify(authored),'```'].join('\n'))
  const item=seed(42,'#49 Windows',0)
  const run={target:{kind:'map',number:42},nodes:['id42'],criteria:[item],events:[]}
  const verify=()=>verifyExecutionTicket(root,run,{criterion:item.id})
  await assert.rejects(verify(),/verification-plan/)
  item.plan.conditions=[{id:'window',requirement:'one window',checks:[automatic]}]
  assert.equal(await verify(),'id49')
  item.plan.conditions[0].requirement='other'
  await assert.rejects(verify(),/verification-plan/)

  // Plain child checklists have one outer map item and one condition per goal.
  item.plan.conditions=structuredClone(conditions)
  const body='- [x] 保留草稿\n- [ ] 仅打开一次'
  item.plan.test='按验证步骤复测窗口状态'
  await writeFile(join(root,'issue.txt'),body)
  assert.equal(await verify(),'id49')
  for (const changed of ['',body.replace('保留草稿','恢复焦点'),body+'\n- [ ] 新要求',body.split('\n')[0]]) {
    await writeFile(join(root,'issue.txt'),changed)
    await assert.rejects(verify(),/verification-plan/)
  }
})

test('invalid checks cannot smuggle results, duplicate IDs or omit evidence',()=>{
  for(const change of [c=>c.checks.push(automatic),c=>delete c.checks[0].version,
      c=>c.checks[0].passed=true,c=>c.checks[0].method='pass',c=>c.checks[0].evidence=' ']){
    const item=seed(42,'#43 Windows',0)
    item.plan.conditions=structuredClone(conditions)
    change(item.plan.conditions[0])
    assert.throws(()=>revisionImpact([seed(42,'#43 Windows',0)],[item],[]))
  }
})

test('duplicate fences and malformed IDs cannot become a trusted prefill',()=>{
  const block=['```verification-plan',JSON.stringify(conditions),'```'].join('\n')
  for(const invalid of [block+'\n```verification-plan',block.replace('"once"','{}')]){
    const body='- [ ] 仅打开一次\n- [ ] 保留草稿\n'+invalid
    const criteria=goals(body).map((goal,i)=>seed(50,goal,i,'Windows',[],body))
    assert.equal(criteria[0].id,'c1')
    assert.throws(()=>checkPlan({map:'50',criteria},{number:50,title:'Windows',body},'team/project'),/verification-plan/)
  }
})
