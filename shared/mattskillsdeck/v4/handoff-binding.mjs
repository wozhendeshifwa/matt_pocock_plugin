import {automaticRepairLimit} from './run.mjs'
import {isOccupied} from './execution.mjs'
import {createHash} from 'node:crypto'
import {factoryPrompt} from './factory-prompt.mjs'
import {counterDraft} from './counter-view.mjs'
import {activeExperiment,experimentDraft} from './experiment.mjs'
import {checkDispatchTarget,checkRemoteTarget} from './issue-identity.mjs'

const hash = text=>createHash('sha256').update(text.trim()).digest('hex')
const fail = ()=>{throw Error('无法核实交接目标、修订或授权，停止派发。')}

export function draftBinding(text) {
  const normalized=text.replaceAll('\r\n','\n').trim()
  const map=/^\$(?:wayfinder|implement) #(\d+) · /.exec(normalized)?.[1]
  const hashValue=hash(normalized)
  if (map) {
    const version=/^revision=(\d+) head=([\w.-]+)$/m.exec(normalized)
    if (!version) fail()
    return {map,hash:hashValue,revision:Number(version[1]),head:version[2]}
  }
  if (/^(?:完全自主，仅处理本试验。|Autonomous, this experiment only\.|完全自主，仅主代理交接本试验。|Autonomous lead only\. Before starting read the policy from CLI handoff )/.test(normalized)) {
    const {map,revision,head,planId}=JSON.parse(normalized.split('\n').find(line=>line.startsWith('{"projectId":')))
    return {map,revision,head,planId,hash:hashValue}
  }
}

function draftScope(binding,snapshot,run) {
  if (!Number.isSafeInteger(binding.revision) || binding.revision<run.events[0].revision ||
      binding.revision>snapshot.revision) fail()
  const initial={...snapshot,revision:binding.revision,head:binding.head}
  const original={...run,head:binding.head}
  for (const language of ['zh','en']) {
    const t=(zh,en)=>language==='zh'?zh:en
    const options={host:'codex',language}
    const matches=text=>text && hash(text)===binding.hash
    if (binding.planId) {
      const plan=activeExperiment(snapshot,run,binding.planId)
      if (plan && binding.head===snapshot.head && matches(experimentDraft(initial,original,plan,t,'codex')))
        return {planId:binding.planId,criterion:plan.entry.criterion}
    } else {
      if (matches(factoryPrompt(initial,original,options))) return {}
      for (const item of run.criteria) for (const counter of item.counters) {
        const prior=run.records?.findLast(r=>r.section==='counter' && r.criterion===item.id &&
          r.entry.caseId===counter.caseId && r.revision<=binding.revision)?.entry
        const draft=prior ? {...counter,round:prior.round,status:prior.action==='define'?'pending':
          prior.action==='repair'?'retest':prior.result==='fail'?'failed':'passed'} : counter
        if (matches(counterDraft({...options,snapshot:initial,run:original},item,draft,t)))
          return {criterion:item.id,caseId:counter.caseId}
      }
    }
  }
  fail()
}

// A claimant has a new host identity. Never transfer occupied work or ask
// the next lead to attest another lead's tests, integration or counters.
// Reviewers can independently sign a ready item. Rework can be reassigned.
const pendingRows=run=>Object.entries(run.execution??{}).filter(([,row])=>
  !['accepted','revoked','stopped'].includes(row.phase))

// A direct request names a map, not a global grant over any runnable project.
// Recheck on both sampling and dispatch, since a worker can stop in between.
export function ownsRequestedMap(snap,binding) {
  const matches=snap.runs.filter(r=>r.map===binding.map)
  if (matches.length!==1 || snap.workerId || snap.draftBlocked) return false
  const [run]=matches
  if (binding.manualRun && binding.manualRun!==run.runId) return false
  if (!Number.isFinite(binding.authorizedAt) || !Array.isArray(run.events) ||
      run.events.some(e=>e.op==='pause' && !(Date.parse(e.at)<binding.authorizedAt))) return false
  if (run.target?.kind!=='map' || String(run.target.number)!==binding.map ||
      !run.runId || !run.nodes?.length || run.paused || run.scope!=='workflow' ||
      run.mode!=='autonomous' || run.status==='accepted' || !run.criteria.length) return false
  if (binding.child && run.criteria.filter(c=>c.text.trim().split(/\s/)[0]==='#'+binding.child).length!==1) return false
  const pending=pendingRows(run)
  return pending.length ? pending.every(([,r])=>r.owner===binding.owner) :
    Object.values(run.execution??{}).some(r=>r.phase==='accepted' && r.owner===binding.owner)
}

// A new host build invalidates native evidence before its replacement can
// be commissioned. Only a forced lead transfer may carry that repair queue.
// Every blocked row must trace to a completed integration needing host proof.
function hostRecheck(run,owner) {
  if (run.target?.kind!=='map' || !run.preflightBlocked || !actor(owner) ||
      run.scope!=='workflow' || run.paused || run.mode!=='autonomous') return
  const rows=pendingRows(run)
  const roots=new Set()
  for (const [id,row] of rows) {
    const c=run.criteria.find(item=>item.id===id)
    if (row.owner!==owner || !['review','rework'].includes(row.phase) || c?.status!=='blocked' ||
        !Array.isArray(c.blockedBy) || !c.counters?.length || !actor(row.executor) || row.executor===owner ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(row.commit) || !/^[a-f0-9]{64}$/.test(row.candidate) ||
        !/^[a-f0-9]{64}$/.test(row.workspace) || c.counters.some(k=>k.status==='failed' &&
          (!Number.isSafeInteger(k.round) || k.round>=automaticRepairLimit))) return
    if (c.sourceGaps?.some(g=>!['codex','dsh'].includes(g))) return
    if (c.blockedBy.length) continue
    if (row.phase!=='review' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(row.integration) ||
        !c.sourceGaps?.length || c.missing?.length!==0 || !c.counters.every(k=>k.status==='passed')) return
    roots.add(id)
  }
  if (!roots.size) return
  const traced=new Set(roots)
  for (let before=-1;before!==traced.size;) {
    before=traced.size
    for (const [id] of rows) {
      const deps=run.criteria.find(c=>c.id===id).blockedBy
      if (deps.length && deps.every(dep=>traced.has(dep))) traced.add(id)
    }
  }
  if (traced.size===rows.length) return {action:'reverify',hostGaps:[...roots].sort()}
}

function relayReady(run,owner) {
  const rows=pendingRows(run)
  if (!rows.length || run.scope!=='workflow') return false
  return rows.every(([id,row])=>{
    if (row.owner!==owner) return false
    const item=run.criteria?.find(c=>c.id===id)
    if (!item || item.blockedBy?.length) return false
    if (row.phase==='rework') return item.status==='rework'
    return row.phase==='review' && item.status==='ready' && item.missing?.length &&
      item.missing.every(kind=>['spec','quality'].includes(kind)) &&
      item.counters?.length && item.counters.every(c=>c.status==='passed')
  })
}

// A continuation moves coordination only. Derive the permissions again from
// the committed execution rows, never from a handoff summary or a draft.
const actor=id=>/^(codex|dsh)-[a-f0-9]{64}$/.test(id)
export function coordination(run,owners,prior) {
  if (!run || run.paused || run.mode!=='autonomous' || run.scope!=='workflow' ||
      !['prepared','ready','running','waiting','blocked','rework','stale'].includes(run.status)) return
  const rows=pendingRows(run)
  if (!rows.length) {
    if (!run.available?.some(id=>run.criteria.some(c=>c.id===id && !c.blockedBy?.length &&
        !['accepted','blocked','waiting','running'].includes(c.status)))) return
    return {action:'next'}
  }
  const workers=[]
  let action='review'
  for(const [id,row] of rows) {
    const c=run.criteria.find(c=>c.id===id)
    if (!c || !owners.includes(row.owner) || !actor(row.owner) || c.blockedBy?.length ||
        (!c.counters?.length && row.phase!=='rework') || c.counters?.some(k=>k.status==='failed' && k.round>=automaticRepairLimit)) return
    const before=prior?.workers?.find(w=>w.id===id)
    if (before && row.owner===before.owner && (!Number.isSafeInteger(row.revision) || row.workspace!==before.workspace ||
        row.revision<before.revision || before.executor && row.executor!==before.executor)) return
    if (isOccupied(row)) {
      if (row.phase==='stopPending' || row.head!==run.head || !/^[a-f0-9]{64}$/.test(row.workspace) ||
          !Number.isSafeInteger(row.revision) || row.revision<1 || row.owner===row.executor ||
          (row.phase==='queued' ? row.executor || c.status!=='waiting' : !actor(row.executor) || c.status!==row.phase)) return
      workers.push({id,owner:row.owner,workspace:row.workspace,revision:row.revision,...(row.executor && {executor:row.executor})})
      continue
    }
    if (row.phase==='rework' && c.status==='rework') {action='rework';continue}
    if (row.phase!=='review' || c.status!=='ready') return
    if (c.missing?.length && c.missing.every(k=>['spec','quality'].includes(k)) &&
        c.counters.every(k=>k.status==='passed')) continue
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(row.commit) || !actor(row.executor) ||
        row.workspace && (!row.candidate || row.owner===row.executor) ||
        !row.workspace && run.target.kind==='map') return
    if (action!=='rework') action='reverify'
  }
  if (workers.length) return {action:'observe',workers}
  if (['waiting','blocked'].includes(run.status)) return
  return {action}
}

// Between verified dispatch and receipt, an assigned worker can legitimately
// report. Only allow a contiguous suffix of reports on the exact pinned jobs.
// Never use this exception for save/preflight, other maps or a new assignment.
export function workerAdvance(run,prior,from,to) {
  if (prior?.action!=='observe' || run.paused || !Number.isSafeInteger(from) ||
      !Number.isSafeInteger(to) || from>=to || !run.events?.length) return false
  const pending=new Map(prior.workers.map(w=>[w.id,{...w}]))
  for (const event of run.events) {
    if (event.revision<=from) continue
    const slot=pending.get(event.criterion)
    if (!slot || event.revision!==++from || !event.execution || event.op!=='progress' ||
        event.workerId || event.sourceWorker!==slot.workspace || event.head!==run.head ||
        !actor(event.actor) || event.actor===slot.owner ||
        !['running','waiting','blocked','ready'].includes(event.state)) return false
    if (!slot.executor && event.state==='running') slot.executor=event.actor
    if (slot.executor!==event.actor) return false
    if (event.state==='ready') pending.delete(event.criterion)
  }
  return from===to
}

export function coordinationNotice(plan) {
  if (plan?.hostGaps) return '仅接手复验协调。先核对版本和开工条件，重新安排独立双端取证。保留原执行者、验收门槛与失败记录，不得代签。'
  return ({
    observe:'只读跟踪原工作区。用 CLI wait 等待回报，变更后重新查 deck_context_pressure，按新状态继续。勿重复派工、改派或代签。',
    reverify:'按原范围核实提交和集成，另行独立复验。整图由新主管安排独立执行者重新取证，不重复实施、不沿用旧签字。',
    review:'仅补齐缺失的独立审查，不能代签。',
    rework:'保留失败记录和返工预算，按原反例修复复测，禁止代签。',
    next:'重读依赖和可接项，仅继续原范围内未完成的工作。'
  })[plan?.action] ?? ''
}

// The only allowed head drift is a clean fast-forward to the one worker
// commit. The caller verifies the Git result again after the remote read.
export async function pinnedIntegration(root,snap,run,owners,adapter) {
  const rows=pendingRows(run)
  if (run.paused || run.scope!=='workflow' || run.mode!=='autonomous' || !run.nodes?.length ||
      run.target?.kind!=='map' || run.status!=='stale' || run.head===snap.head || rows.length!==1 ||
      snap.runs.some(other=>other!==run && pendingRows(other).some(([,row])=>isOccupied(row)))) fail()
  const [[id,row]]=rows
  const item=run.criteria.find(c=>c.id===id)
  if (!owners.includes(row.owner) || !actor(row.owner) || !actor(row.executor) || row.owner===row.executor ||
      row.phase!=='review' || row.revision!==snap.revision || row.head!==run.head || row.integration ||
      !row.commit || !row.workspace || !row.candidate || item?.status!=='stale' ||
      item.blockedBy?.length || !item.counters?.length) fail()
  const integrated=adapter?.integratedCommit ?? (await import('./workspace.mjs')).integratedCommit
  const recheck=async()=>{ if (await integrated(root,row.commit)!==row.commit) fail() }
  await recheck()
  return {recheck,receipt:{criterion:id,commit:row.commit,candidate:row.candidate,workspace:row.workspace,
    executor:row.executor,prior:row.head,revision:row.revision}}
}

function matchesSubject(run,subjects=[]) {
  const title=run.title?.replace(/\s/g,'')??''
  return subjects.every(({size,sha})=>{
    for (let i=0;i+size<=title.length;i++) {
      if (/[a-z0-9]{2}/i.test(title.slice(Math.max(0,i-1),i+1)) ||
          /[a-z0-9]{2}/i.test(title.slice(i+size-1,i+size+1))) continue
      if (hash(title.slice(i,i+size))===sha) return true
    }
    return false
  })
}

export async function liveHandoff(root,binding,adapter,continuing=false,sender,observation) {
  if (!binding) return
  const {readFactory}=adapter ?? await import('./store.mjs')
  const snap=await readFactory(root)
  // Older receipts may lack worker metadata. Keep the queue visible to
  // the existing coordinator but never use that exception to transfer it.
  const observingQueue=r=>{
    if (!continuing || sender || !binding.relayOwner || !observation?.reader ||
        r.status!=='waiting' || r.scope!=='workflow') return false
    const rows=pendingRows(r)
    const owner='codex-'+hash(observation.reader)
    return rows.length>0 && rows.every(([id,row])=>row.owner===owner &&
      row.phase==='queued' && r.criteria.some(c=>c.id===id && c.status==='waiting' && !c.blockedBy?.length))
  }
  const eligible=r=>{
    if (!r || !['waiting','blocked'].includes(r.status) || !binding.relayOwner && !binding.intakeProject && !binding.continuity && !sender) return false
    if (r.status==='blocked' && (binding.continuity?.hostGaps || binding.directMap && observation?.forced) &&
        hostRecheck(r,binding.owner ?? binding.relayOwner)) return true
    const owners=[binding.relayOwner,binding.owner,continuing && observation?.reader && 'codex-'+hash(observation.reader),
      sender && 'codex-'+hash(sender)]
    return coordination(r,owners,binding.continuity)?.action==='observe'
  }
  // A prior integration invalidates future criteria too. A stale next item
  // needs new evidence, but does not mean the current checkout drifted.
  const betweenTickets=r=>r.status==='stale' && r.available?.length && !pendingRows(r).length &&
    r.scope==='workflow' && Object.entries(r.execution??{}).some(([id,row])=>row.phase==='accepted' &&
      r.criteria.some(c=>c.id===id && c.status==='accepted'))
  const active=r=>r?.runId && r.nodes?.length && r.mode==='autonomous' &&
    !r.paused && r.head===snap.head && (['prepared','running','ready','rework'].includes(r.status) || observingQueue(r) || eligible(r) || betweenTickets(r))
  let run
  if (binding.directMap) {
    if (!ownsRequestedMap(snap,binding)) fail()
    binding={...binding,intakeProject:snap.projectId,strategy:snap.runs.find(r=>r.map===binding.map).strategy}
  }
  if (binding.intakeProject) {
    if (binding.intakeProject!==snap.projectId || !binding.owner) fail()
    const owned=snap.runs.filter(r=>(!binding.directMap || r.map===binding.map) &&
      (active(r) || observation?.forced && r.status==='stale' && r.mode==='autonomous' && !r.paused) && r.scope==='workflow' && r.strategy===binding.strategy &&
      (pendingRows(r).some(([,row])=>row.owner===binding.owner) ||
        !pendingRows(r).length && Object.values(r.execution??{}).some(row=>row.owner===binding.owner && row.phase==='accepted')))
    if (owned.length!==1 || !matchesSubject(owned[0],binding.subjects)) fail()
    run=owned[0]
  } else run=snap.runs.find(r=>r.map===binding.map)
  if (binding.intakeProject && sender && binding.owner!=='codex-'+hash(sender)) fail()
  if (!run || snap.workerId || snap.draftBlocked || binding.runId && snap.revision<binding.revision) fail()
  // Consume the pinned receipt only when the new lead actually commissions
  // another verification. This also covers later clean integrations.
  const lead=sender || observation?.reader
  const advanced=!continuing && !sender && observation?.reader && binding.head===snap.head &&
    workerAdvance(run,binding.continuity,binding.revision,snap.revision)
  if (binding.freshReview && snap.revision>binding.revision) {
    const row=run?.execution?.[binding.freshReview.criterion]
    if (!continuing || !lead || !row || row.owner!=='codex-'+hash(lead) ||
        !Number.isSafeInteger(row.revision) || row.revision<=binding.revision) fail()
    binding={...binding}
    delete binding.freshReview
  }
  let recheck, freshReview
  if (!active(run)) {
    // In a forced relay, the next coordinator may commission fresh verification.
    // Nothing here conveys the former owner's right to certify any evidence.
    const issuing=!!(sender && observation?.forced && !binding.freshReview && (!binding.owner || binding.owner==='codex-'+hash(sender)))
    const receiving=!!(binding.freshReview && !sender)
    const inspecting=!!(continuing && !sender && observation?.reader && !binding.freshReview)
    if (!(inspecting || issuing || receiving) || binding.runId && binding.runId!==run.runId ||
        Object.keys(binding.runId ? binding.narrow : binding.intakeProject ? {} : draftScope(binding,snap,run)).length) fail()
    const owner=receiving ? binding.relayOwner : 'codex-'+hash(lead)
    const owners=[owner]
    if (receiving && binding.freshReview.priorOwner) owners.push(binding.freshReview.priorOwner)
    if (binding.continuity?.action==='observe') {
      const [entry]=pendingRows(run)
      const prior=binding.continuity.workers.find(w=>w.id===entry?.[0])
      if (prior && entry[1].workspace===prior.workspace && (!prior.executor || entry[1].executor===prior.executor) &&
          entry[1].revision>=prior.revision) owners.push(prior.owner)
    }
    const pinned=await pinnedIntegration(root,snap,run,owners,adapter)
    recheck=pinned.recheck
    if (issuing || receiving) {
      freshReview=pinned.receipt
      if (receiving && binding.freshReview.priorOwner) freshReview.priorOwner=run.execution[freshReview.criterion].owner
      if (receiving && (binding.revision!==snap.revision || binding.head!==snap.head ||
          JSON.stringify(binding.freshReview)!==JSON.stringify(freshReview))) fail()
      if (issuing && run.execution[freshReview.criterion].owner!==owner)
        freshReview.priorOwner=run.execution[freshReview.criterion].owner
    }
  }
  if (observation?.ticket && (run.scope!=='workflow' || !run.criteria.some(c=>
    c.text?.split(/\s/)[0]==='#'+observation.ticket))) fail()
  const narrow=binding.runId ? binding.narrow : binding.intakeProject ? {} : draftScope(binding,snap,run)
  const current={projectId:snap.projectId,map:run.map,runId:run.runId,scope:run.scope,
    strategy:run.strategy,target:run.target,revision:snap.revision,head:snap.head,narrow}
  if (sender && binding.continuity?.hostGaps &&
      (!observation?.forced || binding.relayOwner!=='codex-'+hash(sender))) fail()
  const repair=(binding.continuity?.hostGaps || sender && observation?.forced && binding.directMap) &&
    hostRecheck(run,binding.owner ?? binding.relayOwner)
  // An observer inherits neither execution nor certification. Keep holding
  // the original identities until the assigned workers report.
  if (freshReview) {
    current.relayOwner=sender ? 'codex-'+hash(sender) : binding.relayOwner
    current.freshReview=freshReview
  } else if (binding.intakeProject || binding.relayOwner || binding.continuity ||
      (sender && run.scope==='workflow' && !Object.keys(narrow).length && pendingRows(run).length)) {
    const original=binding.owner ?? binding.relayOwner ?? 'codex-'+hash(sender)
    const caller=lead && 'codex-'+hash(lead)
    const owners=[original]
    if (continuing && caller) owners.push(caller)
    const plan=repair || coordination(run,owners,binding.continuity)
    const transferring=!continuing || !!sender
    if (transferring || binding.continuity?.action==='observe') {
      const rows=pendingRows(run)
      const nextOwner=sender && rows.length && rows.every(([,r])=>r.owner===caller) ? caller : original
      if (sender && rows.some(([,r])=>r.owner!==nextOwner)) fail()
      if (!plan) fail()
      if (plan.action==='observe' && sender && !observation?.forced) fail()
      current.relayOwner=nextOwner
      if (!relayReady(run,nextOwner) || binding.continuity?.action==='observe') current.continuity=plan
    } else {
      current.relayOwner=original
      if (binding.continuity) current.continuity=binding.continuity
    }
    if (observation?.reader && plan && (plan.action!=='observe' ||
        binding.continuity?.action==='observe' && plan.workers.some(w=>w.owner!==caller))) observation.plan=plan
  }
  if (narrow.caseId) {
    const item=run.criteria.find(c=>c.id===narrow.criterion)
    const counter=item?.counters.find(c=>c.caseId===narrow.caseId)
    if (!counter || counter.status==='passed' || item.status==='accepted') fail()
  }
  if (binding.runId) {
    const expected=continuing || advanced ? {...binding,revision:snap.revision,head:snap.head} : binding
    if (continuing && sender && current.relayOwner) expected.relayOwner=current.relayOwner
    if ((continuing || advanced) && (sender || current.continuity)) {
      delete expected.continuity
      if (current.continuity) expected.continuity=current.continuity
    }
    // Old receipts only carried relayOwner. Preserve their strict admission.
    if (!continuing && binding.relayOwner && !binding.continuity && !binding.freshReview) {
      if (!relayReady(run,binding.relayOwner)) fail()
      delete current.continuity
    }
    if (freshReview && sender && continuing) expected.freshReview=freshReview
    if (binding.freshReview && !freshReview) fail()
    if (JSON.stringify(current)!==JSON.stringify(expected)) fail()
    if (narrow.planId && !activeExperiment(snap,run,narrow.planId)) fail()
  }
  if (repair) {
    // This verifies the map identity only. Work itself still requires the
    // normal checkDispatchTarget and the factory's per-criterion preflight.
    await (adapter?.checkRemoteTarget ?? checkRemoteTarget)(root,run.target,run.createdAt,run.nodes,run)
  } else await (adapter?.checkDispatchTarget ?? checkDispatchTarget)(root,run)
  const next=await readFactory(root)
  if (next.workerId || next.projectId!==snap.projectId || next.revision!==snap.revision || next.head!==snap.head || next.draftBlocked) fail()
  const latest=next.runs.find(r=>r.map===run.map)
  if (!latest || latest.runId!==run.runId || latest.paused || latest.status!==run.status ||
      JSON.stringify(latest.execution)!==JSON.stringify(run.execution)) fail()
  if (recheck) await recheck()
  if (observation?.reader && latest.execution) {
    const last=latest.events?.at(-1)
    observation.handoff={map:latest.map,revision:next.revision,head:next.head,paused:latest.paused===true,
      lastCompleted:last && {revision:last.revision,op:last.op,section:last.section,kind:last.kind,
        result:last.result,criterion:last.criterion,at:last.at},
      unresolvedRegistrations:latest.registrations?.filter(r=>['pending','conflict'].includes(r.status))
        .map(({criterion,kind,status})=>({criterion,kind,status})),
      activeWorkers:pendingRows(latest).filter(([,row])=>isOccupied(row)).map(([id])=>id),
      pending:pendingRows(latest).map(([id,row])=>({id,phase:row.phase})),
      coordination:observation.plan, guidance:coordinationNotice(observation.plan)}
  }
  return current
}
