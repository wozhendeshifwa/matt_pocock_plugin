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

export async function liveHandoff(root,binding,adapter,continuing=false) {
  if (!binding) return
  const {readFactory}=adapter ?? await import('./store.mjs')
  const snap=await readFactory(root)
  const run=snap.runs.find(r=>r.map===binding.map)
  if (!run?.runId || !run.nodes?.length || snap.workerId || snap.draftBlocked ||
      run.mode!=='autonomous' || run.paused || run.head!==snap.head ||
      !['prepared','running','ready','rework'].includes(run.status)) fail()
  const narrow=binding.runId ? binding.narrow : draftScope(binding,snap,run)
  const current={projectId:snap.projectId,map:run.map,runId:run.runId,scope:run.scope,
    strategy:run.strategy,target:run.target,revision:snap.revision,head:snap.head,narrow}
  if (narrow.caseId) {
    const item=run.criteria.find(c=>c.id===narrow.criterion)
    const counter=item?.counters.find(c=>c.caseId===narrow.caseId)
    if (!counter || counter.status==='passed' || item.status==='accepted') fail()
  }
  if (binding.runId) {
    const expected=continuing ? {...binding,revision:snap.revision,head:snap.head} : binding
    if (JSON.stringify(current)!==JSON.stringify(expected)) fail()
    if (narrow.planId && !activeExperiment(snap,run,narrow.planId)) fail()
  }
  await (adapter?.checkDispatchTarget ?? checkDispatchTarget)(root,run)
  const next=await readFactory(root)
  if (next.projectId!==snap.projectId || next.revision!==snap.revision || next.head!==snap.head || next.draftBlocked) fail()
  return current
}
