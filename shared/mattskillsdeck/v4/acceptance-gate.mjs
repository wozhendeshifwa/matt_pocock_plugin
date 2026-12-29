import { comparable, diffVerification } from './improvement-version.mjs'
import { normalizedText } from './observation.mjs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const who = actor => normalizedText(actor || '').replace(/\s+/gu,'')
const review = request => request.check.stage === 'review'
const sameMethod = (a,b) => ['method','runner','scenario','expected','host','stage'].every(key => a[key] === b[key])

// An execution may be shared by several requirements, but cannot certify
// another criterion unless it is an identical built-in regression.
function problem(item, request, related) {
  const {status,receipt,check,actor,id} = request
  const issue = (status,reason) => ({id,status,reason})
  if (status === 'failed') return issue('rework','定位并修复后按原场景复测 · '+receipt.actual)
  if (status === 'blocked') return issue('blocked','先解除执行障碍或补齐凭据 · '+receipt.actual)
  if (status !== 'passed') return issue('pending','缺少本轮实测 · '+check.scenario)
  if (!receipt?.actual || !receipt.proof || receipt.status !== 'passed' || !who(actor)) {
    return issue('blocked','缺少原始观察或执行身份')
  }
  if (review(request)) {
    if (!item.evidence.some(e=>e.kind===check.runner && e.result==='pass' && who(e.actor)===who(actor))) {
      return issue('pending','当前审查者需重新核实本项')
    }
    const peers = [...item.contributors,...item.trialActors ?? [],
      ...item.evidence.filter(e=>e.kind!==check.runner).map(e=>e.actor),
      ...related.filter(r=>r.status==='passed' && r.check.runner!==check.runner).map(r=>r.actor)]
    if (peers.some(peer=>who(peer)===who(actor))) return issue('blocked','需要独立审查者重新审查')
  }
}

// Match historical failures by measured behavior, not by a mutable decision
// revision. Withdrawing the decision cannot convert a defect into a pass.
function counterRepair(run,item,check,revision) {
  // A pass clears the live counter's failureRevision. The recorded repair
  // and verification retain the original failure link across restarts.
  if (check.runner!=='counter' || check.host==='unknown') return false
  return item.counters.some(counter=>{
    if (counter.status!=='passed' || !run.schedule.verification.checks.some(current=>
      sameMethod(current,check) && current.originals.some(ref=>
        ref.criterion===item.id && ref.method==='counter:'+counter.caseId))) return false
    const entries=run.records.filter(r=>r.op==='counter' && r.criterion===item.id &&
      r.entry.caseId===counter.caseId && !r.unverified)
    const repair=entries.findLast(r=>r.entry.action==='repair' && r.entry.failureRevision>=revision)
    return repair && entries.some(r=>r.revision>repair.revision && r.head===run.head &&
      r.entry.action==='verify' && r.entry.result==='pass' && r.entry.failureRevision===repair.entry.failureRevision)
  })
}

function unresolved(run, item, records, related) {
  const issues=[]
  const seen=[]
  for (const record of records) {
    const check=record.application.check
    if (!check.criteria.includes(item.id) || !['failed','passed'].includes(record.status) ||
        seen.some(other=>sameMethod(other,check))) continue
    if (record.status==='failed' && record.receipt?.evidence && record.receipt.outcome!=='mismatch') continue
    if (record.status==='passed' && (record.confirmed===false ||
        (record.receipt?.evidence && record.confirmed!==true) ||
        record.receipt?.status!=='passed' || !record.receipt.actual || !record.receipt.proof)) continue
    seen.push(check)
    if (record.status !== 'failed' || related.some(r=>sameMethod(r.check,check) && r.status==='failed')) continue
    const repaired=counterRepair(run,item,check,record.revision)
    if (!repaired) issues.push({record,id:record.id,status:'rework',reason:'尚有缺陷，按原方法复测 · '+check.scenario})
  }
  return issues
}

export function outstandingRepairs(run,taskId,history,requests,verification) {
  const records=history.flatMap(r=>[r,...r.history??[]]).filter(r=>r.application?.taskId===taskId)
    .sort((a,b)=>b.revision-a.revision)
  return run.criteria.flatMap(item=>{
    const related=requests.filter(r=>r.check.criteria.includes(item.id))
    return unresolved({...run,schedule:{verification}},item,records,related)
      .filter(({record})=>!related.some(r=>sameMethod(r.check,record.application.check)))
      .map(({record})=>({criterion:item.id,record}))
  })
}

export function missingIntegrationReviews(item,head){
  return ['spec','quality'].filter(kind=>
    !item.evidence.some(e=>e.kind===kind&&e.head===head&&e.result==='pass'&&!e.unverified))
}

export function applyGate(run, history) {
  if (run.scope!=='workflow') return
  const {requests,decisions,taskId}=run.schedule
  const records=history.flatMap(r=>[r,...r.history??[]]).filter(r=>r.application?.taskId===taskId)
    .sort((a,b)=>b.revision-a.revision)
  const gate=run.schedule.gate=[]
  for (const item of run.criteria) {
    const related=requests.filter(r=>r.check.criteria.includes(item.id))
    const issues=related.map(r=>problem(item,r,related)).filter(Boolean)
    for(const kind of item.sourceGaps??[]) issues.push({id:'source-'+kind,status:'blocked',
      reason:kind+' · 当前集成提交、执行身份或实测来源未核实，请重新取证'})
    for (const d of decisions) if (d.criterion===item.id && d.status==='uncertain') {
      issues.push({id:d.id,status:'blocked',reason:d.reason})
    }
    issues.push(...unresolved(run,item,records,related).map(({record,...issue})=>issue))
    const status=['rework','blocked','pending'].find(s=>issues.some(i=>i.status===s)) ?? 'passed'
    gate.push({criterion:item.id,issues,status})
    if (!issues.length) continue
    if (!['blocked','waiting'].includes(item.status)) {
      if (status==='rework') item.status='rework'
      else if (item.status==='accepted') item.status='ready'
    }
    if (!run.paused) for (const issue of issues) {
      run.next.push(item.id+' · '+issue.reason)
      run.nextEn.push(item.id+' · '+issue.status+' · '+issue.id)
    }
  }
  if (!gate.some(g=>g.issues.length)) {
    // Each terminal criterion integrates its own dependency branch. Its
    // built-in spec and quality checks must both cover this head. Earlier
    // criteria retain their verified results, irrespective of adoptions.
    if (run.status!=='accepted') return
    const intermediate=new Set(run.criteria.flatMap(item=>item.dependsOn))
    for (const item of run.criteria) {
      if (intermediate.has(item.id)) continue
      const missing=missingIntegrationReviews(item,run.head)
      if (!missing.length) continue
      run.status='ready'
      run.next.push(item.id+' · 最新集成版本仍需独立审查 · '+missing.join(', '))
      run.nextEn.push(item.id+' · Independent reviews required on the current integration · '+missing.join(', '))
    }
    return
  }
  // Propagate in dependency order even when criteria were entered in reverse.
  const visited=new Set()
  const visit=item=>{
    if (visited.has(item.id)) return
    visited.add(item.id)
    const parents=item.dependsOn.map(id=>run.criteria.find(i=>i.id===id))
    parents.forEach(visit)
    item.blockedBy=parents.filter(i=>i.status!=='accepted').map(i=>i.id)
    if (item.blockedBy.length && item.status!=='waiting') item.status='blocked'
  }
  run.criteria.forEach(visit)
  if (run.paused) return
  run.available=run.criteria.filter(i=>!['accepted','waiting','blocked','running'].includes(i.status)).map(i=>i.id)
  run.next=run.next.filter(line=>!run.criteria.some(i=>i.blockedBy.length && line.startsWith(i.id+' · ')))
  run.nextEn=run.nextEn.filter(line=>!run.criteria.some(i=>i.blockedBy.length && line.startsWith(i.id+' · ')))
  for (const item of run.criteria.filter(i=>i.blockedBy.length)) {
    run.next.push(item.id+' · 先验收 '+item.blockedBy.join(', '))
    run.nextEn.push(item.id+' · Accept '+item.blockedBy.join(', ')+' first')
  }
  if (run.criteria.some(i=>i.status==='rework')) run.status='rework'
  else if (run.status==='accepted') run.status='ready'
}

// Compare the verified check projection, including dependency fingerprints.
// New or missing input boundaries require a fresh execution.
export async function assess(request, previous, run, folder) {
  const {check,head,taskId,criterion}=request
  const {application:a,receipt,revision,status,actor}=previous
  const before=a.check
  const changed=[...new Set([...Object.keys(before.inputs),...Object.keys(check.inputs)])]
    .filter(key=>before.inputs[key]!==check.inputs[key])
  const gaps=[...before.gaps,...check.gaps]
  const paths=changed.filter(k=>k.includes('/dependency:')).map(k=>k.split('/dependency:').reverse())
  const type=gaps.length?'unknown':changed.length ? paths.length===changed.length?'indirect':'direct':'unaffected'
  request.impact={type,changed,paths,gaps,previous:a.head,current:head,
    inputs:changed.map(k=>[k,before.inputs[k]??null,check.inputs[k]??null])}
  if (previous.id===request.id || type!=='unaffected' || status!=='passed' || receipt?.status!=='passed' ||
      a.taskId!==taskId || a.map!==request.map || a.projectId!==request.projectId ||
      a.criterion!==criterion || a.fingerprint!==request.fingerprint ||
      !isDeepStrictEqual(before,check) || !receipt.actual || !receipt.proof ||
      check.stage==='native') return
  const event=run.events.find(e=>e.revision===revision && e.requestId===a.commandId && e.head===a.head)
  if (!event || event.unverified || event.criterion!==criterion) return
  if (review(request)) {
    // Only carry the matching intermediate review already retained by the
    // input tracker after rechecking every sealed proof. Never manufacture
    // a new reviewer signature or a current-head integration report.
    const item=run.criteria.find(i=>i.id===criterion)
    const row=event.observation?.checks.find(r=>r.id===previous.id)
    if (item?.status!=='accepted' || !item.evidence.some(e=>e.revision===revision) ||
        event.op!=='evidence' || event.kind!==check.runner || event.actor!==actor ||
        event.result!=='pass' || event.proof!==receipt.proof || receipt.actor!==actor ||
        row?.result!=='pass' || row.head!==a.head || row.fingerprint!==request.fingerprint ||
        row.actual!==receipt.actual || row.proof!==receipt.proof ||
        !isDeepStrictEqual(row.trace,receipt.trace) || receipt.task?.id!==previous.id) return
  } else if (receipt.evidence) {
    const {readRegression}=await import('./regression-check.mjs')
    const report=await readRegression(receipt.evidence,{directory:join(folder,'checks')}).catch(()=>null)
    if (report?.outcome!=='passed' || report.binding?.id!==previous.id || report.binding.task!==taskId ||
        report.binding.fingerprint!==request.fingerprint) return
  } else {
    const row=event.observation?.checks.find(r=>r.id===previous.id) ??
      (event.op==='counter' && event.action==='verify' && event)
    if (!row || row.result!=='pass' || row.proof!==receipt.proof || row.actual!==receipt.actual ||
        event.actor!==actor || receipt.requestId!==a.commandId || receipt.head!==a.head ||
        receipt.fingerprint!==request.fingerprint) return
  }
  request.reuse={id:previous.id,head:a.head,current:head,revision,proof:receipt.proof,
    reason:'同任务检查、输入、宿主、适用条件及依赖一致，已回读原始证据',
    expires:'任一输入或证据变化、原始证据失效或出现新的检查结果'}
  Object.assign(request,{status,actor,receipt,revision})
}

// A plan describes input impact only. It never grants acceptance. The gate
// separately checks task identity, evidence and independent reviewers.
export function verificationPlan(previous,current) {
  const delta=diffVerification(previous,current)
  const valid=comparable(previous) && comparable(current) &&
    previous.projectId===current.projectId && previous.map===current.map
  const changes=new Map(delta.checks.map(({id,changed})=>[id,changed]))
  const inputs=new Map(delta.features.map(({id,changed})=>[id,changed]))
  const features=new Map(current.features.map(f=>[f.id,f]))
  const levels=new Map()
  function depth(id) {
    if (levels.has(id)) return levels.get(id)
    levels.set(id,0)
    const n=1+Math.max(0,...(features.get(id)?.dependsOn??[]).map(depth))
    levels.set(id,n)
    return n
  }
  function paths(id,seen=new Set()) {
    if (seen.has(id)) return []
    seen.add(id)
    const links=(inputs.get(id)??[]).filter(k=>k.startsWith('dependency:'))
    if (!links.length) return [[id]]
    return links.flatMap(k=>paths(k.slice(11),seen).map(p=>[...p,id]))
  }
  return current.checks.map(check=>{
    const changed=changes.get(check.id)??[]
    const prior=valid && previous.checks.find(c=>c.id===check.id)
    const gaps=valid?[...check.gaps,...prior?.gaps??[]]:[...delta.gaps]
    const indirect=changed.filter(key=>key.includes('/dependency:'))
    const type=!valid || gaps.length?'unknown':!changed.length?'unaffected':
      changed.length===indirect.length?'indirect':'direct'
    return {id:check.id,type,changed,gaps,runner:check.runner,stage:check.stage,host:check.host,
      evidence:check.evidence,criteria:check.criteria,previous:previous?.head,current:current.head,
      level:Math.max(...check.criteria.map(depth)),
      paths:indirect.flatMap(key=>paths(key.split('/')[0]))}
  }).sort((a,b)=>a.level-b.level || (a.type==='direct'?-1:0)-(b.type==='direct'?-1:0))
}
