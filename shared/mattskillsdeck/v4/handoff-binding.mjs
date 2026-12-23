import {createHash} from 'node:crypto'
import {factoryPrompt} from './factory-prompt.mjs'
import {counterDraft} from './counter-view.mjs'
import {activeExperiment,experimentDraft} from './experiment.mjs'
import {checkDispatchTarget} from './issue-identity.mjs'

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
  if (/^(?:完全自主，仅主代理交接本试验。|Autonomous lead only\. Before starting read the policy from CLI handoff )/.test(normalized)) {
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
  // Queueing belongs to the accepted lead's original workflow. This
  // exception is read-only: initial claims, saves and preflight cannot use it.
  const observingQueue=r=>{
    if (!continuing || sender || !binding.relayOwner || !observation?.reader ||
        r.status!=='waiting' || r.scope!=='workflow') return false
    const rows=pendingRows(r)
    const owner='codex-'+hash(observation.reader)
    return rows.length>0 && rows.every(([id,row])=>row.owner===owner &&
      row.phase==='queued' && r.criteria.some(c=>c.id===id && c.status==='waiting' && !c.blockedBy?.length))
  }
  const active=r=>r?.runId && r.nodes?.length && r.mode==='autonomous' &&
    !r.paused && r.head===snap.head && (['prepared','running','ready','rework'].includes(r.status) || observingQueue(r))
  let run
  if (binding.intakeProject) {
    if (binding.intakeProject!==snap.projectId || !binding.owner) fail()
    const owned=snap.runs.filter(r=>active(r) && r.scope==='workflow' && r.strategy===binding.strategy &&
      pendingRows(r).some(([,row])=>row.owner===binding.owner))
    if (owned.length!==1 || !matchesSubject(owned[0],binding.subjects)) fail()
    run=owned[0]
  } else run=snap.runs.find(r=>r.map===binding.map)
  if (snap.workerId || snap.draftBlocked) fail()
  // A clean fast-forward can temporarily make the whole run stale. Only
  // the already acknowledged coordinator may observe that exact receipt.
  // The factory still verifies the actor, operation, proof and integration.
  // Consume the pinned receipt only when the new lead actually commissions
  // another verification. This also covers later clean integrations.
  const lead=sender || observation?.reader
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
    const issuing=!!(continuing && sender && observation?.forced && !binding.freshReview)
    const receiving=!!(binding.freshReview && !sender)
    const inspecting=!!(continuing && !sender && observation?.reader && !binding.freshReview)
    if (!(inspecting || issuing || receiving) || !binding.relayOwner ||
        !binding.runId || binding.runId!==run?.runId || run.paused || !run.nodes?.length ||
        run.scope!=='workflow' || run.mode!=='autonomous' || run.status!=='stale' ||
        run.head===snap.head) fail()
    const rows=pendingRows(run)
    if (rows.length!==1) fail()
    const [[id,row]]=rows
    const item=run.criteria.find(c=>c.id===id)
    const owner=receiving ? binding.relayOwner : 'codex-'+hash(issuing ? sender : observation.reader)
    if (row.phase!=='review' || row.owner!==owner ||
        !row.workspace || !row.executor || row.owner===row.executor ||
        row.revision!==snap.revision || row.head!==run.head || !row.commit ||
        item?.status!=='stale' || item.blockedBy?.length) fail()
    if (issuing || receiving) {
      if (run.target?.kind!=='map' || Object.keys(binding.narrow??{}).length ||
          !row.candidate || row.integration || !item.counters?.length ||
          snap.runs.some(other=>other!==run && pendingRows(other).some(([,r])=>
            ['queued','running','waiting','blocked','stopPending'].includes(r.phase)))) fail()
      freshReview={criterion:id,commit:row.commit,candidate:row.candidate,workspace:row.workspace,
        executor:row.executor,prior:row.head,revision:row.revision}
      if (receiving && (binding.revision!==snap.revision || binding.head!==snap.head ||
          JSON.stringify(binding.freshReview)!==JSON.stringify(freshReview))) fail()
    }
    const integrated=adapter?.integratedCommit ?? (await import('./workspace.mjs')).integratedCommit
    recheck=async()=>{ if (await integrated(root,row.commit)!==row.commit) fail() }
    await recheck()
  }
  if (observation?.ticket && (run.scope!=='workflow' || !run.criteria.some(c=>
    c.text?.split(/\s/)[0]==='#'+observation.ticket))) fail()
  const narrow=binding.runId ? binding.narrow : binding.intakeProject ? {} : draftScope(binding,snap,run)
  const current={projectId:snap.projectId,map:run.map,runId:run.runId,scope:run.scope,
    strategy:run.strategy,target:run.target,revision:snap.revision,head:snap.head,narrow}
  // Ordinary reads by an accepted successor can see work in progress. New
  // saves and dispatch checks must verify that the active lead has finished
  // all lead-only work, including when this is the second or a later relay.
  if (freshReview) {
    current.relayOwner=sender ? 'codex-'+hash(sender) : binding.relayOwner
    current.freshReview=freshReview
  } else if (binding.intakeProject || binding.relayOwner) {
    let owner=binding.intakeProject ? binding.owner : binding.relayOwner
    if (binding.relayOwner && sender && continuing && relayReady(run,'codex-'+hash(sender)))
      owner='codex-'+hash(sender)
    if ((!continuing || sender) && !relayReady(run,owner)) fail()
    current.relayOwner=owner
  }
  if (narrow.caseId) {
    const item=run.criteria.find(c=>c.id===narrow.criterion)
    const counter=item?.counters.find(c=>c.caseId===narrow.caseId)
    if (!counter || counter.status==='passed' || item.status==='accepted') fail()
  }
  if (binding.runId) {
    const expected=continuing ? {...binding,revision:snap.revision,head:snap.head} : binding
    if (continuing && sender && binding.relayOwner) expected.relayOwner=current.relayOwner
    if (freshReview && sender && continuing) expected.freshReview=freshReview
    if (binding.freshReview && !freshReview) fail()
    if (JSON.stringify(current)!==JSON.stringify(expected)) fail()
    if (narrow.planId && !activeExperiment(snap,run,narrow.planId)) fail()
  }
  await (adapter?.checkDispatchTarget ?? checkDispatchTarget)(root,run)
  const next=await readFactory(root)
  if (next.projectId!==snap.projectId || next.revision!==snap.revision || next.head!==snap.head || next.draftBlocked) fail()
  if (recheck) await recheck()
  return current
}
