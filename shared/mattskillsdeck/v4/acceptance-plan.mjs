export const fields = [
  ['source','来源','Source'], ['negative','负例','Negative case'],
  ['test','测试步骤','Test procedure'], ['regression','回归安排','Regression checks'],
]

export function goals(body) {
  return [...String(body || '').matchAll(/^\s*[-*] +\[[ xX]\] +(.+)$/gm)].map(m=>m[1].trim())
}

function pluginChange(title) {
  return /MattSkillsDeck|插件|plugin/i.test(title) && !/^(?:docs\b|仅文档|纯文档)/i.test(title)
}

const hosts = [['codex',/\bCodex\b/i],['dsh',/\bDSH\b|DeepSeek Harness/i]]
function requiredHosts(text) {
  const relevant=text
    .replace(/(?:不涉及|不含|无需(?:验证|测试|支持)?|排除|忽略|不测试|不要求|仅作背景|exclude(?:s|d)?|not applicable|no need to test|out of scope)\s*(?:Codex|DSH|DeepSeek Harness)/gi,'')
    .replace(/(?:Codex|DSH|DeepSeek Harness)\s*(?:不涉及|不在范围|无需验证|不适用|out of scope)/gi,'')
  return hosts.filter(([,pattern])=>pattern.test(relevant)).map(([name])=>name)
}

function authoredConditions(body) {
  const blocks = [...String(body).matchAll(/^```verification-plan[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)]
  const markers = String(body).match(/^```verification-plan\b/gm)
  if (!markers) return []
  if (markers.length===1 && blocks.length===1) {
    try {
      const entries = JSON.parse(blocks[0][1])
      const required = goals(body)
      if (coversChecklist(entries,required) &&
          entries.every(c=>typeof c?.id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(c.id))) return entries
    } catch { /* Report malformed ticket data at the save boundary. */ }
  }
  throw Error('请核对 verification-plan JSON、稳定 ID 和逐项对应的原文')
}

// Compare JSON data independent of object key order. Array order is retained.
export function sameConditions(left,right) {
  const encode = value => JSON.stringify(value, (_,entry)=>
    entry && typeof entry==='object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.keys(entry).sort().map(key=>[key,entry[key]])) : entry)
  return encode(left)===encode(right)
}

function coversChecklist(conditions,required) {
  if (!Array.isArray(conditions) || !conditions.length ||
      new Set(conditions.map(c=>c.id)).size!==conditions.length ||
      new Set(conditions.map(c=>c.requirement.trim())).size!==conditions.length) return false
  return conditions.length===required.length &&
    new Set(required).size===required.length &&
    required.every(goal=>conditions.some(c=>c.requirement===goal))
}

export function requireChecklistPlan(items,body){
  // Keep compact records readable. Only a new dispatch needs to resolve
  // acceptance prose or numbered lists into explicit, traceable checks.
  const section=/^(?:#{1,6}\s*)?(?:\*\*)?(?:(?:交付[与和及、])?验收(?:条件|标准|要求|项|清单)?|acceptance(?: criteria| requirements)?)(?:\*\*)?\s*(?:[:：]|$)/i
  const planned=new Set(items.flatMap(item=>item.plan?.conditions?.map(c=>c.requirement)??[]))
  let found=false,inside=false,fence
  for(const line of String(body??'').split(/\r?\n/).map(line=>line.trim())){
    if(fence){
      if(line.startsWith(fence)) fence=undefined
      continue
    }
    fence=line.match(/^(?:\x60{3,}|~{3,})/)?.[0]
    if(section.test(line)){
      found=inside=true
      continue
    }
    if(/^#{1,6}\s/.test(line)) inside=false
    if(!inside) continue
    const row=line.match(/^(?:[-*+]\s+|\d+[.、)）]\s*)(?:\[[ xX]\]\s+)?(.+)$/)
    if(row && !planned.has(row[1])) throw Error('conditions · 请将验收要求列为复选框并补齐验证计划：'+row[1].slice(0,160))
  }
  if(!found && !goals(body).length) return
  const missing=items.find(item=>!item.plan?.conditions)
  if(missing) throw Error(missing.id+' · conditions · 请将原票验收要求列为复选框，并补齐逐项验证计划后再开工')
}

export function checkChildConditions(item,body) {
  const authored=authoredConditions(body)
  const conditions=item.plan?.conditions
  const required=goals(body)
  if (!authored.length && conditions===undefined) return
  if (!coversChecklist(conditions,required) ||
      authored.some(c=>!sameConditions(c,conditions.find(saved=>saved.id===c.id))))
    throw Error('verification-plan 与子票原文不符，请核对 '+item.id)
}

export function seed(number, goal, index, title='', dependencies=[], body='') {
  let condition
  // An invalid remote draft must not break rendering. checkPlan rejects it on save.
  try { condition=authoredConditions(body).find(c=>c.requirement===goal) } catch {}

  const label=title+'\n'+goal
  const plugin = pluginChange(label)
  const needs=['test',...(plugin ? ['codex','dsh'] : requiredHosts(label))]
  return {id:condition?.id ?? 'c'+(index+1), text:goal, dependsOn:[],
    needs,
    plan:{...(condition && {conditions:[condition]}),source:reference(number,dependencies),
      negative:'在前置未满足时复测「'+goal.slice(0,180)+'」，不得误报通过',
      test:'复现「'+goal.slice(0,180)+'」，记录实际结果与预期差异',regression:'auto'}}
}

function reference(number,dependencies) {
  const ids = dependencies.map(d=>Number(d?.number ?? d)).sort((a,b)=>a-b)
  return ['#'+number,...ids.map(id=>'#'+id)].join(' ← ')
}

export function editPlan(h, item, update, disabled, t) {
  return fields.map(([key,zh,en])=>{
    const label = item.id+' · '+t(zh,en)
    return h('label',{key},label,h('input',{
      'aria-label':label, value:item.plan?.[key] ?? '', disabled, maxLength:2000,
      placeholder:key==='regression' ? t('auto 按已采纳改进自动安排','auto to schedule adopted checks') : '',
      onChange:e=>update({plan:{...item.plan,[key]:e.target.value}}),
    }))
  })
}

export function verificationSummary(run,item) {
  const child = run.target.kind==='map' && /^#([1-9]\d*)(?:\s|$)/.exec(item.text.trim())
  const ticket = child ? Number(child[1]) : run.target.number
  const conditions = item.plan?.conditions
  if (!conditions) return {ticket,conditionCount:null,checkCount:null,gaps:['conditions:missing']}
  const gaps = []
  let checkCount = 0
  for (const condition of conditions) {
    checkCount += condition.checks.length
    for (const check of condition.checks) {
      if (check.method==='unsupported') gaps.push(condition.id+'.'+check.id+':unsupported')
    }
  }
  return {ticket,conditionCount:conditions.length,checkCount,gaps}
}

export function describe(item) {
  return item.plan ? fields.map(([key,label])=>label+' '+(item.plan[key] || '待补充')).join(' · ') : ''
}

// The minimal form supplies the expected behavior. Bind its inverse and the
// repeatable paired check to the same criterion, never to a different ticket.
export function compactPlan(run,item) {
  return { source:'#'+run.map, negative:'移除 '+item.id+' 的必要条件，确认不能误判通过',
    test:'按 '+item.id+' 复现预期行为，再用登记反例复测并对照实际结果',regression:'auto' }
}

export function planProblem(run) {
  if (run.scope === 'stage') return ''
  for (const item of run.criteria ?? []) {
    if (!item.plan) continue
    for (const [key,label] of fields) if (!item.plan[key]?.trim()) return item.id+' · 请补齐'+label
    if (item.plan.source.split(' ← ')[0] !== '#'+run.map) return item.id+' · 来源应为 #'+run.map
    if (item.plan.regression !== 'auto') return item.id+' · 请使用 auto 安排适用的历史回归'
  }
  return ''
}

export function checkRegressions(schedule, preparing=false) {
  for (const decision of schedule.decisions) {
    // A pending applicability decision can be saved for correction. The
    // acceptance gate marks it blocked and no execution path may consume it.
    if (decision.status==='excluded' || (preparing && decision.status==='uncertain')) continue
    if (decision.status!=='matched' || !decision.checks.length ||
        decision.checks.some(id=>!schedule.requests.some(request=>request.check.id===id &&
          request.check.criteria.includes(decision.criterion)))) {
      throw Error(decision.criterion+' · 需核对历史回归：'+decision.reason)
    }
  }
}

export function checkPlan(run, issue, repo) {
  if (run.scope === 'stage') return
  if (!issue.title?.trim() || typeof issue.body !== 'string') throw Error('无法读取规格，请刷新工单后重试。')
  const problem = planProblem(run)
  if (problem) throw Error(problem)
  if (!run.criteria?.length || String(issue.number)!==run.map) throw Error('请核对目标并填写验收计划')
  const authored = authoredConditions(issue.body)
  for (const condition of authored) {
    const item=run.criteria.find(c=>c.text.trim()===condition.requirement)
    if (item?.id!==condition.id || !sameConditions(item?.plan?.conditions,[condition]))
      throw Error('verification-plan 与原票不符，请重新核对 '+condition.id)
  }
  const required = goals(issue.body)
  // A map binds its conditions to each child body at dispatch. A single
  // ticket binds each outer item to exactly one goal in this body.
  if (run.target?.kind!=='map' && run.criteria.some(item=>item.plan?.conditions!==undefined)) {
    const conditions=run.criteria.flatMap(item=>item.plan?.conditions ?? [])
    if (!coversChecklist(conditions,required) ||
        run.criteria.some(item=>item.plan?.conditions?.length!==1 ||
          item.plan.conditions[0].requirement!==item.text.trim()))
      throw Error('verification-plan 与原票验收条件未逐项对应，请核对原文与唯一编号')
  }
  const plugin = pluginChange(issue.title) || repo.toLowerCase()==='wozhendeshifwa/matt_pocock_plugin'
  const source = reference(issue.number,issue.blockedBy?.nodes ?? [])
  const remaining = run.criteria.map(item=>item.text.trim())
  for (const item of run.criteria) {
    const fail = message => { throw Error(item.id+' · '+message+'，请调整验收条件后重新核对。') }
    if (!item.text?.trim()) fail('请填写可核查的预期行为')
    if (!item.plan && (required.length || plugin || issue.blockedBy?.nodes.length)) fail('请补齐验收计划')
    const plan=item.plan ?? compactPlan(run,item)
    if (plan.source!==source) fail('请核对来源和已关闭的前置 '+source)
    if (plugin && !['codex','dsh'].every(host=>item.needs.includes(host))) fail('请勾选 Codex 与 DSH 实装及原生验收')
    for (const name of requiredHosts([issue.title,issue.body,item.text].join('\n'))) {
      if (!item.needs.includes(name)) fail('请补齐原生宿主 '+name)
    }
  }
  for (const goal of required) {
    const index=remaining.indexOf(goal)
    if (index<0) throw Error('请按原票逐项补齐预期行为 · '+goal.slice(0,160))
    remaining.splice(index,1)
  }
}
