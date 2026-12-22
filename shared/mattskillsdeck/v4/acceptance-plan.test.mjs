import { test } from 'node:test'
import assert from 'node:assert/strict'
import {checkRegressions,checkPlan,goals,seed,planProblem} from './acceptance-plan.mjs'
import {revisionImpact} from './run.mjs'

const issue={number:12,title:'更新插件',body:'## 验收条件\n- [ ] 保留草稿\n- [ ] 恢复选择'}
const items = goals(issue.body).map((goal,i)=>{
  const item=seed(12,goal,i)
  item.needs.push('codex','dsh')
  item.plan.test='追加后关闭面板并重新打开'
  item.plan.negative='切换项目后不允许继续'
  if(i) item.dependsOn=['c1']
  return item
})
const run={scope:'workflow',map:'12',criteria:items}
test('checklist coverage, source, paired hosts and actual regression scheduling are mandatory',()=>{
  const check = value=>checkPlan(value,issue,'owner/repository')
  check(run)
  for(const change of [
    c=>delete c.plan, c=>c.plan.test=' ', c=>c.plan.negative='',
    c=>c.plan.source='#13',c=>c.plan.regression='skip',c=>c.needs.pop(),
    c=>c.text='替换预期',
  ]) {
    const value=structuredClone(run)
    change(value.criteria[0])
    assert.throws(()=>check(value))
    check({...value,scope:'stage'})
  }
  assert.throws(()=>checkPlan(run,{...issue,body:null},'owner/repository'))
  assert.equal(planProblem(run),'')
})
test('test procedure change invalidates this criterion and dependents, retaining the previous version',()=>{
  const next=structuredClone(items)
  next[0].plan.test='在窄栏复测'
  const delta=revisionImpact(items,next,[])
  assert.deepEqual(delta.map(c=>[c.id,c.direct]),[['c1',true],['c2',false]])
  assert.equal(delta[0].before.plan.test,items[0].plan.test)
  assert.equal(delta[0].after.plan.test,next[0].plan.test)
})

test('simple tickets cannot omit named hosts, plugin checks or closed prerequisites',()=>{
  const plain={...issue,title:'更新界面',body:''}
  const minimal={...run,criteria:[{...items[0],text:'Codex 输入框可用',plan:undefined,needs:['test']}]}
  assert.throws(()=>checkPlan(minimal,plain,'team/project'),/codex/)
  minimal.criteria[0].text='显示输入框'
  assert.throws(()=>checkPlan(minimal,{...plain,title:'修复 DSH 输入框'},'team/project'),/dsh/)
  assert.throws(()=>checkPlan(minimal,{...plain,title:'docs 更新插件'},'wozhendeshifwa/matt_pocock_plugin'),/计划/)
  assert.throws(()=>checkPlan(minimal,{...plain,blockedBy:{nodes:[{number:10}]}},'team/project'),/计划/)
  assert.throws(()=>checkPlan(minimal,{...plain,body:'必须在 DSH 原生验证'},'team/project'),/dsh/)
  checkPlan(minimal,plain,'team/project')
  minimal.criteria[0].needs.push('codex')
  checkPlan(minimal,{...plain,body:'仅验证 Codex，不涉及 DSH'},'team/project')
})

test('unresolved applicability stays pending on save and cannot be used for execution',()=>{
  const schedule={decisions:[{status:'uncertain',criterion:'c1',reason:'pending'}],requests:[]}
  checkRegressions(schedule,true)
  assert.throws(()=>checkRegressions(schedule),/pending/)
  Object.assign(schedule.decisions[0],{status:'matched',checks:['must-check']})
  assert.throws(()=>checkRegressions(schedule,true),/pending/)
})
