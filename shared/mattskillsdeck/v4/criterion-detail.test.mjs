import test from 'node:test'
import assert from 'node:assert/strict'
import {criterionDetail,criterionDisclosure} from './criterion-detail.mjs'
import {filterDispatch,preflight} from './preflight.mjs'
import {applyGate} from './acceptance-gate.mjs'

function render(run,english=true){
  const d=criterionDetail({head:'h'},{run,c:run.criteria[0],state:'pending'})
  return criterionDisclosure((tag,props,...kids)=>kids.filter(Boolean).join('\n'),(zh,en)=>english?en:zh,d)
}

test('preflight uses English notes once while keeping the field, evidence and original requirements',()=>{
  const proof='现场记录 · 请恢复所需环境并重新检查 · DSH.log'
  const check={id:'b',method:'independent',expected:'保留输入',procedure:'Open panel',version:'v2',
    environment:'DSH desktop',role:'reviewer',evidence:'screen capture'}
  const c={id:'i',needs:['test'],plan:{conditions:[{id:'a',requirement:'用户原文',checks:[check]}]}}
  const run={scope:'workflow',target:{kind:'map'},criteria:[c],events:[],available:[],next:[],nextEn:[],
    records:[{section:'preflight',revision:1,head:'h',entry:{criterion:'i',condition:'a',check:'b',available:false,proof}}]}
  filterDispatch(run,'h')
  const gaps=preflight(run,c,'h')
  for(const step of [undefined,{criterion:'i',reason:'preflight',action:'blocked',gaps,next:gaps[0]}]){
    run.schedule={steps:step?[step]:[]}
    const en=render(run)
    assert.match(en,/用户原文.*保留输入/s)
    assert.equal(en.split(proof).length,2)
    assert.equal(en.split('a.b · environment').length,2)
    assert.match(en,/a.b · qualification · Check the plan/)
    assert.doesNotMatch(en,/请现场核对|请核实独立复核人资格/)
    assert.match(render(run,false),/请现场核对.*DSH.log/s)
  }
})

test('acceptance and revalidation translate the generated reason only, including repeated gate reasons',()=>{
  const actual='现场差异 · 缺少原始观察或执行身份'
  const c={id:'i',dependsOn:[],status:'ready',sourceGaps:['spec']}
  const run={scope:'workflow',criteria:[c],next:[],nextEn:[],schedule:{decisions:[],requests:[
    {id:'r1',status:'blocked',receipt:{actual},check:{criteria:['i']}},
    {id:'r2',status:'pending',check:{criteria:['i'],scenario:'原始场景'}}]}}
  applyGate(run,[])
  const issues=run.schedule.gate[0].issues
  const gaps=['原始凭据缺失或内容变化，按原方法复测','i 缺少模块版本 目录/app.js','缺少同项目同任务的完整版本与输入映射']
  run.progressSummary={rows:[{id:'i',issues,impact:{type:'unknown',gaps},
    revalidation:{state:'unknown',reasons:[...gaps,...issues.map(i=>i.reason),'dependency:base']}}]}
  run.schedule.steps=[{criterion:'i',reason:'check',action:'blocked',next:issues[0].reason}]
  const en=render(run)
  assert.equal(en.split(actual).length,2)
  assert.match(en,/Missing.*原始场景/s)
  assert.match(en,/spec.*unverified/i)
  assert.match(en,/original evidence.*module version.*目录\/app.js.*input mapping.*dependency:base/is)
  assert.doesNotMatch(en,/先解除|缺少本轮|当前集成|原始凭据|缺少模块|缺少同项目/)
  assert.match(render(run,false),/原始凭据缺失/)
})

test('blocked signatures specify both current independent reviews, host digests and the targeted role',()=>{
  const run={criteria:[{id:'i',needs:['codex','dsh']}],schedule:{steps:[{criterion:'i',reason:'endorsements',action:'blocked',kinds:['quality']}]}}
  assert.match(render(run),/two independent.*spec.*quality.*current version.*Codex.*DSH.*Review target · quality/is)
  assert.match(render(run,false),/当前版本.*两份独立签署.*Codex.*DSH.*实测摘要.*本轮审查 · quality/s)
  run.criteria[0].needs=['codex']
  assert.match(render(run),/Codex observation/)
  assert.doesNotMatch(render(run,false),/DSH/)
})

test('English checkpoint keeps the original release condition',()=>{
  const note='等待 CI #42 · 审核人核准'
  const run={criteria:[{id:'i',note}],schedule:{steps:[{criterion:'i',reason:'checkpoint',action:'blocked',next:note}]}}
  assert.ok(render(run).includes(note))
})

test('old plans without English notes retain custom findings and localize only generated preflight instructions',()=>{
  const original='i · a.b · environment · 记录原始现象 · 附件 #1'
  const gaps=[original,'i · a.b · environment · 请恢复所需环境并重新检查','j · conditions · 请按原票补齐逐项验证计划']
  const run={criteria:[{id:'i'}],schedule:{steps:[{criterion:'i',action:'blocked',reason:'preflight',gaps}]}}
  const en=render(run)
  assert.ok(en.includes(original))
  assert.match(en,/environment · Restore/)
  assert.match(en,/j · conditions · Complete/)
  assert.doesNotMatch(en,/请恢复|请按原票/)
})

test('recheck steps retain adoption identifiers and unknown observations even without a progress row',()=>{
  const reasons=['i 待核实采纳 project/1/2 宿主范围缺失或冲突，需要核实适用端','用户原文 · 自定义观察']
  const run={criteria:[{id:'i'}],schedule:{steps:[{criterion:'i',action:'revalidate',reason:'unknown',reasons}]}}
  assert.match(render(run),/Verify adoption project\/1\/2 Host scope.*用户原文 · 自定义观察/s)
  assert.match(render(run,false),/待核实采纳 project\/1\/2 宿主范围/)
})
