import { automaticRepairLimit } from './run.mjs'
import { preflight } from './preflight.mjs'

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
    const missing=['spec','quality'].filter(kind=>!run.criteria.some(c=>c.dependsOn.includes(id)) &&
      !item.evidence.some(e=>e.kind===kind && e.head===head && e.result==='pass' && !e.unverified))
    if(missing.length && run.status!=='accepted') return step('review','integration','独立复核当前集成版本',{kinds:missing})
    return step('stop','accepted','本项验收完成')
  }
  const phase=run.execution?.[id]?.phase
  if(['queued','running','stopPending','waiting'].includes(phase) || ['running','waiting'].includes(item.status))
    return step('stop',phase ?? item.status,'核实原执行者进展与停止回执，不重复派发')
  const budget=failureBudget(run,id)
  if(budget.exhausted) return step('blocked','repair-limit','连续失败，停止自动返工，人工核查后复测',budget)
  const failed=item.counters.find(c=>c.status==='failed')
  if(failed?.round>=automaticRepairLimit) return step('blocked','repair-limit','人工处置后登记 manualProof',{caseId:failed.caseId})
  const gaps=preflight(run,item,head)
  if(gaps.length) return step('blocked','preflight',gaps[0],{gaps})
  if(item.status==='blocked') return step('blocked','checkpoint',item.note ?? '核查解除条件')
  if(!item.counters.length) return step('define','counter','先定义反例')
  if(failed) return step('repair','counter','诊断返工，登记 repair 后按原输入复测',{caseId:failed.caseId})
  const retest=item.counters.find(c=>c.status==='retest')
  if(retest) return step('retest','counter','按原输入复测反例',{caseId:retest.caseId})
  const failure=budget.outstanding[0]
  if(failure) {
    const repaired=run.events.some(e=>e.criterion===id && e.op==='progress' && e.state==='ready' && e.revision>failure.revision)
    return repaired ? step('retest','repaired','按失败时的方法复测',failure)
      : step('repair','behavior','诊断返工后按原方法复测',failure)
  }
  if(item.status==='rework') return step('repair','check','修复并复测失败场景',{redo})
  if(['unknown','recheck'].includes(state) || item.status==='stale')
    return step('revalidate',state,'按影响范围复验，依据不足时完整复测',{reasons,redo})
  const blocked=row.issues.find(i=>i.status==='blocked')
  if(blocked) return step('blocked','check',blocked.reason)
  if(item.status==='prepared') return step('implement','prepared','按当前目标和授权实施')
  const reviews=item.missing.filter(k=>['spec','quality'].includes(k))
  if(reviews.length && reviews.length===item.missing.length)
    return step('review','independent','由对应的独立审查者分别复核',{kinds:reviews})
  return step('verify','missing','逐项实测并登记缺失结果',{redo})
}

// The scheduler returns work to the existing executor. A step is neither a
// grant to start a session nor a substitute for evidence or approval.
export function routeWork(run,head,revision) {
  const steps=run.criteria.map(item=>stepFor(run,item,head))
  run.schedule.steps=steps
  run.schedule.checkpoint={runId:run.runId,head,revision}
  for(const step of steps) {
    if(!['register','blocked'].includes(step.action)) continue
    run.available=run.available.filter(id=>id!==step.criterion)
    if(!['pending','repair-limit','registration-limit'].includes(step.reason)) continue
    const prefix=step.criterion+' · '
    run.next=[...run.next.filter(s=>!s.startsWith(prefix)),prefix+step.next]
    run.nextEn=[...run.nextEn.filter(s=>!s.startsWith(prefix)),prefix+step.reason+' · '+step.action]
  }
}
