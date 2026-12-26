import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readFactory,writeFactory} from './store.mjs'
import {seed} from './acceptance-plan.mjs'

const check={id:'inspect',method:'independent',role:'accessibility reviewer',environment:'Windows',
  evidence:'focus recording',procedure:'tab twice',expected:'focus returns',version:'build-17'}
function ticket(number,goal,changes={}) {
  const item=seed(number,goal,0)
  item.plan.conditions=[{id:'focus',requirement:'Restore focus',checks:[{...check,...changes}]}]
  return item
}

async function factory(t,target,criteria,scope='workflow'){
  const base=await mkdtemp(join(await realpath(tmpdir()),'preflight-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'recheck-child-routing')
  await mkdir(join(root,'.scratch'),{recursive:true})
  const issue={body:target.kind==='map' ? '- [ ] Restore focus' : criteria.map(i=>'- [ ] '+i.text).join('\n')}
  await writeFile(join(root,'.scratch/remote.json'),JSON.stringify({43:issue,45:issue,50:issue}))
  const read=async()=>(await readFactory(root)).runs[0]
  async function apply(fields,actor){
    const {projectId,revision,head}=await readFactory(root)
    return writeFactory(root,{projectId,revision,head,map:String(target.number),requestId:'step-'+revision,...fields},
      undefined,actor && (()=>actor))
  }
  await apply({op:'create',target,title:'Focus',mode:'autonomous',strategy:'standard',scope,criteria})
  for(const {id:criterion} of criteria) await apply({op:'counter',criterion,caseId:'case',action:'define',input:'tab',expected:'blur'})
  return {apply,read,root}
}

const standalone={kind:'standalone',number:50,parent:null}
const map={kind:'map',number:42,parent:null}
const start={op:'progress',state:'running',criterion:'c1',note:'implement'}
const queue={...start,state:'waiting',workerId:'2'.repeat(64)}
const owner='codex-'+'1'.repeat(64)
test('standalone reports actionable per-check gaps and refuses actual execution',async t=>{
  for(const [field,value] of [['method','unsupported'],['environment','不可用'],['role','未提供'],['evidence','TBD']]){
    const {apply,read}=await factory(t,standalone,[ticket(50,'Restore focus',{[field]:value})])
    await assert.rejects(apply(start,owner),new RegExp('focus.inspect.*'+field))
    const run=await read()
    assert.deepEqual(run.available,[])
    assert.ok(run.next.some(line=>line.includes('focus.inspect') && line.includes(field) && line.includes('请')))
  }
})

const confirm=(criterion='c1',changes={})=>({op:'record',section:'preflight',entry:{
  criterion,condition:'focus',check:'inspect',available:true,proof:'Windows VM-17, focus probe log 32',
  qualification:'keyboard accessibility specialist outside implementation',...changes}})
test('independent path requires verified, version-bound confirmation and can be withdrawn',async t=>{
  const {read,apply,root}=await factory(t,standalone,[ticket(50,'Restore focus')])
  await assert.rejects(apply(start,owner),/qualification/)
  await assert.rejects(apply(confirm()),/session/)
  await assert.rejects(apply(confirm('c1',{qualification:'TBD'}),owner),/qualification/)
  await apply(confirm(),owner)
  assert.deepEqual((await read()).available,['c1'])
  await apply(confirm('c1',{available:false,proof:'Windows VM-17 offline'}),owner)
  await assert.rejects(apply(start,owner),/environment/)
  await apply(confirm(),owner)
  await writeFile(join(root,'version.txt'),'new build')
  await assert.rejects(apply(start,owner),/qualification/)
  await apply(confirm(),owner)
  await apply(start,owner)
  assert.equal((await read()).execution.c1.phase,'running')
})

test('one missing condition blocks the entire single ticket even when the selected check is ready',async t=>{
  const a=ticket(50,'Restore focus')
  const b={...ticket(50,'Keep draft'),id:'draft'}
  Object.assign(b.plan.conditions[0],{id:'preserve',requirement:'Keep draft'})
  const {apply,read}=await factory(t,standalone,[a,b])
  await apply(confirm(),owner)
  await assert.rejects(apply(start,owner),/draft · preserve.inspect/)
  assert.equal((await read()).preflightBlocked,true)
  await apply(confirm('draft',{condition:'preserve'}),owner)
  assert.deepEqual((await read()).available,['c1','draft'])
})
test('negative scenarios in the expected behavior are not availability declarations',async t=>{
  const item=ticket(50,'Restore focus',{expected:'环境不可用时应阻止开工',procedure:'移除证据并检查缺失提示'})
  const {apply,read}=await factory(t,standalone,[item])
  await apply(confirm(),owner)
  assert.deepEqual((await read()).available,['c1'])
})
test('a structured map cannot omit one ticket plan or confirm an unsupported method into service',async t=>{
  const a=ticket(42,'#43 Focus',{method:'unsupported'})
  const b=seed(42,'#45 Focus',1)
  const {apply,read}=await factory(t,map,[a,b])
  await apply(confirm(),owner)
  await assert.rejects(apply(queue,owner),/method/)
  await assert.rejects(apply({...queue,criterion:'c2'},owner),/conditions/)
  assert.deepEqual((await read()).available,[])
})

test('switching unsupported to independent requires fresh confirmation without losing unrelated checks',async t=>{
  const a=ticket(42,'#43 Focus',{method:'unsupported'})
  const b={...ticket(42,'#45 Focus'),id:'b'}
  const {apply,read}=await factory(t,map,[a,b])
  await apply(confirm(),owner)
  await apply(confirm('b'),owner)
  a.plan.conditions[0].checks[0].method='independent'
  await apply({op:'revise',confirmed:true,criteria:[a,b]})
  assert.deepEqual((await read()).available,['b'])
  await assert.rejects(apply(queue,owner),/qualification/)
  await apply(confirm(),owner)
  await apply(queue,owner)
  assert.equal((await read()).execution.c1.phase,'queued')
})
test('compact plans cannot bypass a live ticket checklist',async t=>{
  const one=await factory(t,standalone,[seed(50,'Restore focus',0)])
  await assert.rejects(one.apply(start,owner),/conditions/)
  const many=await factory(t,map,[seed(42,'#43 Focus',0)])
  await assert.rejects(many.apply(queue,owner),/conditions/)
})
test('map keeps unrelated work available and rechecks actual assignments after recovery',async t=>{
  const a=ticket(42,'#43 Focus')
  const b={...ticket(42,'#45 Focus',{method:'automatic'}),id:'b'}
  const c={...ticket(42,'#46 Focus'),id:'c',dependsOn:['c1']}
  const {apply,read}=await factory(t,map,[a,b,c])
  const dsh='dsh-'+'3'.repeat(64)
  await apply(confirm('b'),dsh)
  await apply(confirm('c'),dsh)
  await apply(confirm('c1',{available:false,proof:'VM-17 offline'}),dsh)
  const run=await read()
  assert.deepEqual(run.available,['b'])
  assert.equal(run.criteria[0].status,'blocked')
  assert.deepEqual(run.criteria[2].blockedBy,['c1'])
  await assert.rejects(apply(queue,owner),/focus.inspect.*environment/)
  await apply(confirm(),dsh)
  assert.deepEqual((await read()).available,['c1','b'])
  await apply(queue,owner)
  assert.equal((await read()).execution.c1.phase,'queued')
})
test('stage plans do not start work or confirm capacity',async t=>{
  const {apply,read}=await factory(t,map,[ticket(42,'#43 Focus')],'stage')
  await assert.rejects(apply(confirm(),owner),/preflight/)
  await assert.rejects(apply(queue,owner),/范围|Planning/)
  assert.equal((await read()).execution,undefined)
})
