import { automaticRepairLimit } from './run.mjs'
import { preflight } from './preflight.mjs'
import {missingIntegrationReviews} from './acceptance-gate.mjs'
import { nativeMethod, endorsementGaps } from './native-check.mjs'

export function pendingFor(run,id,head) {
  return (run.registrations ?? []).filter(r=>r.criterion===id && r.head===head && r.status==='pending')
}

// A new progress note, pause or build must not buy another repair attempt.
// Counters have their own repair/manualProof protocol in run.mjs.
export function failureBudget(run,id) {
  const failures=new Map()
  for(const e of run.events) {
    if(e.criterion!==id || e.op!=='evidence' || e.unverified) continue
    if(e.result==='pass') failures.delete(e.kind)
    if(e.result==='fail') failures.set(e.kind,{kind:e.kind,revision:e.revision,proof:e.proof,
      count:(failures.get(e.kind)?.count ?? 0)+1})
  }
  const outstanding=[...failures.values()].sort((a,b)=>b.count-a.count || b.revision-a.revision)
  return {outstanding,exhausted:outstanding.some(f=>f.count>automaticRepairLimit)}
}

function stepFor(run,item,head) {
  const id=item.id
  const step=(action,reason,next,details={})=>({criterion:id,action,reason,next,...details})
  if(run.paused) return step('stop','paused','等待显式恢复')
  if(run.scope!=='workflow') return step('stop','stage','仅交付规划，等待用户确认范围')
  if(item.blockedBy.length) return step('blocked','dependency','先验收 '+item.blockedBy.join(', '))
  const pending=pendingFor(run,id,head)
  if(pending.length) {
    const {actor,requestId,kind,failures}=pending[0]
    const details={actor,requestId,kind}
    if(failures.length>automaticRepairLimit)
      return step('blocked','registration-limit','核查登记失败记录，由原会话人工补登记',details)
    return step('register','pending','仅原会话重试登记并回读，禁止重复派发',details)
  }
  const row=run.progressSummary.rows.find(r=>r.id===id)
  const {redo,state,reasons}=row.revalidation
  if(item.status==='accepted') {
    const missing=run.criteria.some(c=>c.dependsOn.includes(id))?[]:missingIntegrationReviews(item,head)
    if(missing.length && run.status!=='accepted') return step('review','integration','独立复核当前集成版本',{kinds:missing})
    return step('stop','accepted','本项验收完成')
  }
  const phase=run.execution?.[id]?.phase
  const revoked=phase==='revoked' && item.status==='waiting'
  if(['queued','running','stopPending','waiting'].includes(phase) || (!revoked && ['running','waiting'].includes(item.status)))
    return step('stop',phase ?? item.status,'核实原执行者进展与停止回执，不重复派发')
  const failures=item.counters.filter(c=>c.status==='failed')
  const caseIds=failures.filter(c=>c.round>=automaticRepairLimit).map(c=>c.caseId)
  if(caseIds.length) return step('blocked','repair-limit',
    '反例 '+caseIds.join(', ')+' 已耗尽预算，人工处置后逐项登记 manualProof',{caseId:caseIds[0],caseIds})
  const budget=failureBudget(run,id)
  if(budget.exhausted) return step('blocked','repair-limit','连续失败，停止自动返工，人工核查后复测',budget)
  const [failed]=failures
  const gaps=preflight(run,item,head)
  if(gaps.length) return step('blocked','preflight',gaps[0],{gaps})
  if(item.status==='blocked') return step('blocked','checkpoint',item.note ?? '核查解除条件')
  const lost=run.registrations?.find(r=>r.criterion===id && r.head===head && r.status==='invalidated' &&
    !r.revision && r.proofState==='missing-or-changed')
  if(lost)return step('verify','registration-source','暂存原件缺失或已变化，请重新取证并使用新请求登记',
    {kind:lost.kind,actor:lost.actor,requestId:lost.requestId})
  if(!item.counters.length) return step('define','counter','先定义反例')
  if(revoked) {
    if(run.head!==head) return step('blocked','version','版本已变化，核实当前计划和工作区后再排队')
    return step('requeue','revoked','未启动的排队已撤销，主管核实工单和工作区后重新排队')
  }
  if(failed) return step('repair','counter','诊断返工，登记 repair 后按原输入复测',{caseId:failed.caseId})
  const retest=item.counters.find(c=>c.status==='retest')
  if(retest) return step('retest','counter','按原输入复测反例',{caseId:retest.caseId})
  const independent=nativeMethod(item)==='independent'
  const hosts=['codex','dsh']
  const reviews=['spec','quality'].filter(k=>item.missing.includes(k))
  const ready=run.events.findLast(e=>e.criterion===id && e.op==='progress' && e.state==='ready')?.revision ?? 0
  // A repeatedly failing host must not outrank a newer defect or its own prerequisites.
  const failure=budget.outstanding.find(f=>f.revision>ready) ??
    (independent ? budget.outstanding.find(f=>!hosts.includes(f.kind)) : undefined) ?? budget.outstanding[0]
  const review=()=>step('review','independent','由对应的独立审查者分别复核',
    {kinds:independent ? reviews.slice(0,1) : reviews})
  const prerequisite=k=>k==='test' || k.startsWith('counter:')
  const prerequisites=()=>redo.filter(p=>p.requestId ?
    run.schedule.requests.find(r=>r.id===p.requestId)?.check.originals.some(o=>o.criterion===id && prerequisite(o.method)):
    prerequisite(p.method))
  const checkSigns=()=>{
    const test=item.evidence.find(e=>e.kind==='test')
    const binding=test?.certification?.binding
    const kinds=(!binding || test.head!==head || test.revision<=ready || item.sourceGaps?.length) ?
      ['spec','quality'] : endorsementGaps(item,binding)
    if(kinds.length)return step('blocked','endorsements','核对当前版本的两份独立签署和计划指定宿主的实测摘要',{kinds})
  }
  if(failure) {
    const repaired=ready>failure.revision
    const hostRetry=independent && hosts.includes(failure.kind)
    if(repaired && (reviews.includes(failure.kind) || hostRetry)) {
      if(item.missing.some(prerequisite)) return step('verify','review-prerequisites','先复测反例和测试，再独立复审',
        {redo:prerequisites()})
      if(reviews.length && (independent || reviews.length===item.missing.length)) return review()
      if(!hostRetry) return step('verify','missing','先补齐实测结果再独立复审',{redo:redo.filter(p=>!reviews.includes(p.method))})
      const gap=checkSigns()
      if(gap)return gap
    }
    return repaired ? step('retest','repaired','按失败时的方法复测',failure)
      : step('repair','behavior','诊断返工后按原方法复测',failure)
  }
  if(item.status==='rework') return step('repair','check','修复并复测失败场景',{redo})
  const blocked=row.issues.find(i=>i.status==='blocked')
  if(blocked) return step('blocked','check',blocked.reason)
  if(item.status==='prepared') return step('implement','prepared','按当前目标和授权实施')
  if(reviews.length && (reviews.length===item.missing.length || independent && !item.missing.some(prerequisite)))
    return review()
  if(independent && item.missing.some(k=>hosts.includes(k)) && !item.missing.some(prerequisite)){
    const gap=checkSigns()
    if(gap)return gap
  }
  if(['unknown','recheck'].includes(state) || item.status==='stale')
    return step('revalidate',state,'按影响范围复验，依据不足时完整复测',{reasons,redo})
  return step('verify','missing','逐项实测并登记缺失结果',{redo})
}

// The scheduler returns work to the existing executor. A step is neither a
// grant to start a session nor a substitute for evidence or approval.
export function routeWork(run,head,revision) {
  const steps=run.criteria.map(item=>stepFor(run,item,head))
  run.schedule.steps=steps
  run.schedule.checkpoint={runId:run.runId,head,revision}
  for(const step of steps) {
    if(step.action==='requeue') {
      // Only the live projection is eligible for a fresh child prompt.
      // Keep the revoked execution fact until a new explicit assignment.
      run.criteria.find(i=>i.id===step.criterion).status='prepared'
      run.progressSummary.rows.find(i=>i.id===step.criterion).status='prepared'
      if(run.status==='waiting') run.status='ready'
      if(!run.available.includes(step.criterion)) run.available.push(step.criterion)
    } else if(['register','blocked'].includes(step.action)) {
      run.available=run.available.filter(id=>id!==step.criterion)
    }
    if(!['pending','registration-source','repair-limit','registration-limit','revoked'].includes(step.reason)) continue
    const prefix=step.criterion+' · '
    run.next=[...run.next.filter(s=>!s.startsWith(prefix)),prefix+step.next]
    run.nextEn=[...run.nextEn.filter(s=>!s.startsWith(prefix)),prefix+step.reason+' · '+step.action]
  }
}
