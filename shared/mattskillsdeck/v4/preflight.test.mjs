import './github-read.fixture.mjs'
import {execFileSync} from 'node:child_process'
import {confirmationGap,preflight} from './preflight.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readFactory,writeFactory} from './store.mjs'
import {requireChecklistPlan,seed} from './acceptance-plan.mjs'

const check={id:'inspect',method:'independent',role:'accessibility reviewer',environment:'Windows',
  evidence:'focus recording',procedure:'tab twice',expected:'focus returns',version:'build-17'}
function ticket(number,goal,changes={}) {
  const item=seed(number,goal,0)
  item.plan.conditions=[{id:'focus',requirement:'Restore focus',checks:[{...check,...changes}]}]
  return item
}

async function factory(t,target,criteria,scope='workflow',withGit=false){
  const base=await mkdtemp(join(await realpath(tmpdir()),'preflight-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'recheck-child-routing')
  await mkdir(join(root,'.scratch'),{recursive:true})
  if(withGit){
    const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],
      {cwd:root,windowsHide:true,encoding:'utf8',stdio:'pipe'}).trim()
    git('init','-q')
    git('remote','add','origin','https://github.com/fixture-team/fixture-project.git')
    await writeFile(join(root,'.gitignore'),'.scratch/\n')
    git('add','.gitignore')
    git('commit','-qm','baseline')
  }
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
for(const [target,dispatch] of [[standalone,start],[map,queue]]){
  test(target.kind+' cannot start with incomplete evidence requirements despite confirmation',async t=>{
    const goal=target===map?'#43 Focus':'Restore focus'
    const item=ticket(target.number,goal,{evidence:'证据要求不全'})
    const {apply,read}=await factory(t,target,[item])
    await apply(confirm(),owner)
    await assert.rejects(apply(dispatch,owner),/focus.inspect · evidence · 请补齐/)
    const run=await read()
    assert.deepEqual(run.available,[])
    assert.ok(run.next.some(line=>line.includes('focus.inspect · evidence · 请补齐')))
    await apply({op:'revise',confirmed:true,criteria:[ticket(target.number,goal)]})
    await assert.rejects(apply(dispatch,owner),/qualification/)
    await apply(confirm(),owner)
    await apply(dispatch,owner)
    assert.equal((await read()).execution.c1.phase,target===map?'queued':'running')
  })
}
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

for(const procedure of ['未指定操作','复核步骤未提供','无复核步骤','操作步骤：待补充','procedure: not specified']){
  test('confirmation cannot replace missing steps: '+procedure,async t=>{
    const {apply,read}=await factory(t,standalone,[ticket(50,'Restore focus',{procedure})])
    await apply(confirm(),owner)
    const run=await read()
    assert.deepEqual(run.available,[])
    assert.ok(run.next.some(line=>line.includes('focus.inspect · procedure · 请写明可重复操作')))
    await assert.rejects(apply(start,owner),/focus.inspect.*procedure/)
  })
}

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
const unmetEnvironment=['测试环境尚未满足','执行环境尚未搭建','环境尚未配置','环境尚未安装','未启动测试环境','尚未配置']
test('negative scenarios in the expected behavior are not availability declarations',async t=>{
  const item=ticket(50,'Restore focus',{
    expected:'环境不可用时应阻止开工，提示测试环境尚未满足、执行环境尚未搭建或复核人尚未到位',
    procedure:'模拟环境尚未配置、环境尚未安装、环境未启用或未启动、未指定执行者、未核实复核人资格和 missing evidence',
  })
  const {apply,read}=await factory(t,standalone,[item])
  await apply(confirm(),owner)
  assert.deepEqual((await read()).available,['c1'])
})
for(const [field,value] of [
  ['proof','Codex 与 DSH 环境已就绪，单阶段计划未启动任务'],
  ['evidence','双端未启动任务的面板原始截图和日志'],
]) test('an inactive task is valid '+field+' when resources are ready',async t=>{
  const item=ticket(50,'Restore focus',field==='evidence'?{evidence:value}:{})
  const {apply,read}=await factory(t,standalone,[item])
  await apply(confirm('c1',field==='proof'?{proof:value}:{}),owner)
  assert.deepEqual((await read()).available,['c1'])
  await apply(start,owner)
})
for(const [field,confirmation,value] of [
  ['role','qualification','复核人尚未到位'],
  ['environment','proof','环境未启用'],
  ['environment','proof','环境未启动'],
]) test('dispatch requires ready resources: '+value,async t=>{
  const {apply,read}=await factory(t,standalone,[ticket(50,'Restore focus',{[field]:value})])
  await assert.rejects(apply(confirm('c1',{[confirmation]:value}),owner),new RegExp(confirmation))
  await apply(confirm(),owner)
  assert.deepEqual((await read()).available,[])
  await assert.rejects(apply(start,owner),new RegExp('focus.inspect.*'+field))
})
test('confirmation does not replace required plan fields',async t=>{
  const {apply,read}=await factory(t,standalone,[ticket(50,'Restore focus')])
  await apply(confirm(),owner)
  const run=await read()
  const item=run.criteria[0],head=run.records.at(-1).head
  const plan=item.plan.conditions[0].checks[0]
  const cases={
    role:['未指定执行者','缺少执行者','未确认执行角色','无复核人','缺执行角色','role: none','unassigned reviewer','no executor',
      '执行者：未指定','执行角色不全','reviewer unavailable','executor not supported'],
    environment:[...unmetEnvironment,'Codex 和 DSH 环境不可用。','未核实测试环境','环境：无','environment unspecified','Windows: not available',
      '测试环境不支持','Codex 环境尚不完整','Windows 环境不支持','Linux 测试环境不完整','macOS environment unavailable','environment is not supported','unsupported environment'],
    evidence:['未指定证据','未提供凭据','证据要求未明确','无证据','证据待补','evidence not specified','proof: N/A','no evidence',
      '证据要求不全','证据不完整','证据要求未齐全','不完整的证据','证据要求：不足','证据要求缺失','证据要求不支持',
      '原始证据不完整','验收证据不全','证据材料不全','原始证据材料不足','raw evidence incomplete','incomplete evidence','evidence requirements incomplete','evidence requirements are not complete','insufficient proof'],
    procedure:['操作步骤','操作：无','复核操作尚未明确','没有可用的操作步骤','无法执行复核','不能复核','无法操作','复核人无法操作',
      '不具备复核能力','review steps: TBD','no steps provided','procedure unavailable','unable to perform review',
      '方法不支持','复核步骤不全','验证方法暂不支持','unsupported procedure','review method not supported'],
    expected:['未指定预期','无可观察结果','预期结果尚未提供','预期行为：待补充','expected: not specified','no expected result','expected outcome missing'],
    version:['未指定版本','无适用版本','适用版本未提供','版本：待补充','version: not specified','no applicable version','build: TBD'],
  }
  for(const [field,values] of Object.entries(cases)){
    const saved=plan[field]
    for(const value of values){
      plan[field]=value
      assert.ok(preflight(run,item,head).some(gap=>gap.includes('focus.inspect · '+field)),value)
    }
    plan[field]=saved
  }
  Object.assign(plan,{
    procedure:'模拟未指定操作并回读错误提示',
    expected:'无可观察结果时应阻止开工并显示“预期结果未提供”',
    version:'当前集成提交及两端实际加载的构建',
  })
  assert.deepEqual(preflight(run,item,head),[])
  Object.assign(plan,{procedure:'Verify that “no steps provided” is shown',expected:'Show “version: not specified”',version:'offline-2026.12'})
  assert.deepEqual(preflight(run,item,head),[])
  Object.assign(plan,{
    procedure:'逐一模拟方法不支持、环境不可用、缺执行角色、证据要求不全',
    expected:'方法不支持时应阻止执行并告知如何修复',
    evidence:'记录证据要求不全和方法不支持时的提示截图',
  })
  assert.deepEqual(preflight(run,item,head),[])
  plan.evidence='Screenshots of the incomplete evidence and unsupported method warnings'
  assert.deepEqual(preflight(run,item,head),[])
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

test('explicitly absent reviewers are not available for independent review',()=>{
  const entry={available:true,proof:'Windows 环境实测 VM17'}
  for(const qualification of ['无独立复核人','没有独立复核人员','暂无独立审查者','no independent reviewer'])
    assert.equal(confirmationGap({...entry,qualification},'independent'),'qualification',qualification)
  assert.equal(confirmationGap({...entry,qualification:'独立复核人员未参与实施，已核对资质'},'independent'),undefined)
})

test('an available flag cannot override unconfirmed qualifications or missing resources',()=>{
  const entry={available:true,proof:'VM-17 ready',qualification:'独立复核人已核实资质，未参与实施'}
  for(const [field,values] of Object.entries({
    qualification:['复核人资格未确认','未核实复核人资格','复核资质：尚未确认。','尚未验证审核人资质','复核人无法操作','无复核能力','reviewer cannot perform review',
      '资格：无，待恢复','复核人资格无效','复核人资格未通过核验','复核人不满足资格要求',
      'reviewer qualifications not yet confirmed','unverified reviewer credentials','reviewer: TBD',
      'reviewer has not been verified','no qualified reviewer','reviewer is not eligible'],
    proof:[...unmetEnvironment,'现场核对，环境不可用，请恢复后重试','Codex 和 DSH 环境不可用。','无可用执行者','登录凭据未核实',
      'VM-17 is offline, retry later','environment not confirmed','no credentials','missing evidence','environment: undefined',
      'VM-17 ready. Evidence requirements incomplete.'],
  })){
    for(const value of values)
      assert.equal(confirmationGap({...entry,[field]:value},'independent'),field,value)
  }
  assert.equal(confirmationGap(entry,'independent'),undefined)
  assert.equal(confirmationGap({...entry,available:false,proof:'环境不可用'},'independent'),undefined)
})

test('a positive preflight requires concrete proof and reviewer eligibility, also on readback',async t=>{
  const {apply,read}=await factory(t,standalone,[ticket(50,'Restore focus')])
  await apply(confirm(),owner)
  const original=await read()
  for(const field of ['proof','qualification']){
    for(const value of ['未指定','待分配','不具备资格','没有复核资格','尚未指定复核人','unqualified','资格：无','Windows VM-17 offline','DSH 窗口不可用',
      '环境已核实，证据要求不全，请补齐','独立复核人资格不完整','复核路径不支持','VM-17 ready; evidence requirements incomplete',
      'reviewer qualifications incomplete','review method unsupported']){
      const run=structuredClone(original)
      run.records.at(-1).entry[field]=value
      assert.ok(preflight(run,run.criteria[0],run.records.at(-1).head).some(line=>line.includes(field)),field+' '+value)
      await assert.rejects(apply(confirm('c1',{[field]:value}),owner),new RegExp(field))
    }
  }
})

test('independent review cannot reserve an automatic predicate but may verify draft digests',async t=>{
  const a=ticket(42,'#43 Focus',{environment:'Codex',expected:'保留原稿并打开新会话'})
  a.needs.push('codex')
  const {apply,read}=await factory(t,map,[a])
  await apply(confirm(),owner)
  const run=await read()
  const item=run.criteria[0],condition=item.plan.conditions[0],head=run.records.at(-1).head
  assert.deepEqual(preflight(run,item,head),[])
  for(const text of ['显示币种','金额保留两位小数','在软件工厂依赖线路节点保留状态图标，常显条件编号、短标题和文字状态']){
    for(const [object,key] of [[condition,'requirement'],[condition.checks[0],'expected']]){
      const saved=object[key]
      object[key]=text
      assert.ok(preflight(run,item,head).some(line=>line.includes('method')),key+' '+text)
      object[key]=saved
    }
  }
})

test('compact tickets need a plan for acceptance sections even without checkboxes',async t=>{
  for(const [target,number,goal,dispatch] of [[standalone,50,'Restore focus',start],[map,43,'#43 Focus',queue]]){
    const {apply,root}=await factory(t,target,[seed(target.number,goal,0)])
    const update=body=>writeFile(join(root,'.scratch/remote.json'),JSON.stringify({[number]:{body}}))
    for(const body of ['## 验收条件\n1. Restore focus\n2. Keep draft','### Acceptance criteria\n1) Restore focus','## 验收标准\n回读工厂记录并对照两处界面。']){
      await update(body)
      await assert.rejects(apply(dispatch,owner),/conditions/)
    }
    await update('## 背景\n1. 旧版缺少实测记录')
    await apply(dispatch,owner)
  }
})

test('delivery and acceptance headings cannot hide numbered requirements in compact plans',()=>{
  const compact=seed(50,'保留草稿',0)
  assert.throws(()=>requireChecklistPlan([compact],'## 交付与验收标准\n1. 保留草稿\n2. 仅打开一次'),/conditions/)
})

test('a partial checklist does not cover the remaining acceptance rows',()=>{
  const item=ticket(50,'保留草稿')
  item.plan.conditions[0].requirement='保留草稿'
  for(const row of ['2. 仅打开一次','2、仅打开一次','- 仅打开一次']){
    assert.throws(()=>requireChecklistPlan([item],'## 验收条件\n- [ ] 保留草稿\n'+row),/仅打开一次/)
  }
  requireChecklistPlan([item],'## 验收条件\n- [ ] 保留草稿\n## 背景\n2. 仅打开一次')
  requireChecklistPlan([item],'## 验收条件\n- [ ] 保留草稿\n```text\n2. 仅打开一次\n```')
  item.plan.conditions.push({id:'once',requirement:'仅打开一次',checks:[check]})
  requireChecklistPlan([item],'## 验收条件\n- [ ] 保留草稿\n2. 仅打开一次')
})

test('a structured test-only ticket reaches acceptance with proofs and two independent reviews',async t=>{
  const item=ticket(50,'Restore focus')
  assert.deepEqual(item.needs,['test'])
  const {apply,read,root}=await factory(t,standalone,[item],'workflow',true)
  await apply(confirm(),owner)
  await apply(start,owner)
  await apply({...start,state:'ready'},owner)
  const proof='.scratch/mattskillsdeck-v6/0000000001.rev/focus.md'
  const actual='焦点失效后连按两次 Tab，返回列表第 3 行'
  await writeFile(join(root,proof),[actual,'焦点恢复回归测试通过 12 项','对照键盘导航要求复核第 3 行的焦点','核查焦点丢失分支与异常路径'].join('\n'))
  await apply({op:'counter',criterion:'c1',caseId:'case',action:'verify',result:'pass',proof:proof+':1',actual},owner)
  for(const [kind,actor,n] of [['test',owner,2],['spec','codex-'+'2'.repeat(64),3],['quality','codex-'+'3'.repeat(64),4]]){
    await apply({op:'evidence',criterion:'c1',kind,result:'pass',proof:proof+':'+n},actor)
  }
  const run=await read()
  assert.deepEqual(run.criteria[0].sourceGaps??[],[])
  assert.equal(run.status,'accepted')
})
