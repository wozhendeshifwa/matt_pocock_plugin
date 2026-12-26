import {checkChildConditions,requireChecklistPlan} from './acceptance-plan.mjs'
import {startsWork} from './preflight.mjs'
import {checkRemoteTarget} from './issue-identity.mjs'

const active = new Set(['queued','running','waiting','blocked','stopPending'])
export const isOccupied = row=>active.has(row.phase)
const identity = actor => /^(codex|dsh)-[0-9a-f]{64}$/.test(actor)
const reject = message => { throw Error(message+' 请刷新软件工厂并核实当前责任方。') }

// Reconstruct only from committed events. A pause revokes dispatch but cannot
// prove that a process already started by a different session has stopped.
export function executionFacts(run) {
  const facts = Object.create(null)
  for (const e of run.events) {
    if (['pause','revise'].includes(e.op)) {
      for (const row of Object.values(facts)) {
        if (row.phase==='queued') row.phase='revoked'
        else if (active.has(row.phase)) row.phase='stopPending'
      }
      continue
    }
    if (e.execution && e.integration && facts[e.criterion]) {
      facts[e.criterion].integration=e.integration
      facts[e.criterion].integratedAt=e.at
    }
    if (!e.execution || e.op!=='progress' || !identity(e.actor)) continue
    const prior = facts[e.criterion]
    const phase = e.workerId ? 'queued' : e.state==='ready' ? 'review' :
      e.state==='blocked' && prior?.phase==='stopPending' ? 'stopped' : e.state
    facts[e.criterion] = {
      phase, at:e.at, revision:e.revision, head:e.head,
      owner:e.sourceWorker ? prior?.owner : e.actor,
      modules:e.inputs?.modules ?? (e.sourceWorker ? prior?.modules : undefined),
      workspace:e.workerId ?? e.sourceWorker,
      executor:e.workerId ? undefined : e.actor,
      commit:e.commit,
      candidate:e.workerHead && phase==='review' ? e.workerHead : undefined
    }
  }
  for (const item of run.criteria) {
    const row=facts[item.id]
    if (row && ['accepted','rework'].includes(item.status)) row.phase=item.status
  }
  return Object.fromEntries(Object.entries(facts).map(([id,row])=>[id,Object.fromEntries(Object.entries(row).filter(([,value])=>value!==undefined))]))
}

export function authorizeExecution(runs,run,event) {
  if (!identity(event.actor) || !run || run.paused || run.scope!=='workflow') reject('无法核实执行会话或运行范围。')
  const item=run.criteria.find(c=>c.id===event.criterion)
  const facts=executionFacts(run)
  const row=Object.hasOwn(facts,event.criterion)?facts[event.criterion]:null
  const stopping = row?.phase==='stopPending' && event.state==='blocked'
  if (!item || !stopping && (item.blockedBy.length || !item.counters.length)) reject('前置或反例未就绪。')
  if (!row && ['running','waiting','blocked'].includes(item.status)) reject('原执行状态未核实。')
  const coordinator=Object.values(facts).find(isOccupied)?.owner
  if (event.op!=='progress') {
    if (!row || !['review','rework'].includes(row.phase)) reject('缺少执行者回报。')
    if (!['spec','quality'].includes(event.kind) && event.actor!==row.owner) reject('仅限主管回填。')
    if (['spec','quality'].includes(event.kind) && [row.owner,row.executor].includes(event.actor)) reject('需要独立审查会话。')
    return
  }
  if (event.sourceWorker) {
    if (!row || row.workspace!==event.sourceWorker || row.owner===event.actor ||
        (!stopping && row.head!==event.head)) reject('隔离工作区或来源变化。')
    if (row.phase==='queued') {
      if (event.state!=='running') reject('执行者尚未确认开始。')
    } else if (row.executor!==event.actor || !stopping && !['running','waiting','blocked'].includes(row.phase)) {
      reject('授权失效或重复回报。')
    }
    if (event.state==='ready' && !event.workerHead) reject('缺少候选版本。')
  } else {
    if (coordinator && coordinator!==event.actor) reject('主管身份不符。')
    if (row?.phase==='stopPending' && (!stopping || row.executor!==event.actor)) reject('先核对停止。')
    if (active.has(row?.phase) && row.workspace) reject('已有独立执行者。')
    if (event.workerId) {
      if (isOccupied(row ?? {})) reject('先确认停止再改派。')
      if (event.state!=='waiting') reject('分配只能排队。')
    } else if (run.target.kind==='map') reject('整图主管不得代替单票执行者。')
    else if (row?.phase==='stopPending' && !stopping || event.state!=='running' && !active.has(row?.phase)) reject('尚未开始。')
  }
  for (const current of runs) {
    for (const [id,other] of Object.entries(executionFacts(current))) {
      if (!active.has(other.phase) || current===run && id===item.id) continue
      if (event.workerId || event.state==='running') {
        const modules=event.sourceWorker ? row.modules : event.inputs?.modules
        if (!modules?.length || !other.modules?.length || modules.some(m=>other.modules.some(n=>m.toLowerCase()===n.toLowerCase())))
          reject('改动范围未知或有冲突，需串行。')
      }
      if (event.workerId && other.workspace===event.workerId ||
          !event.workerId && other.executor===event.actor ||
          !event.workerId && !event.sourceWorker && !other.workspace) reject('工作区或执行会话冲突。')
    }
  }
}


export async function verifyExecutionTicket(root, run, event, acceptedAt) {
  const item = run.criteria.find(c=>c.id===event.criterion)
  const match = c => /^#([1-9]\d*)(?:\s|$)/.exec(c.text.trim())?.[1]
  let target = run.target
  if (target.kind==='map') {
    const ticket=match(item)
    if (!ticket || run.criteria.filter(c=>match(c)===ticket).length!==1) reject('不能唯一定位子票。')
    target={kind:'child',number:Number(ticket),parent:run.target.number}
  }
  const details={}
  const nodes=await checkRemoteTarget(root,target,run.createdAt,run.target.kind==='map'?null:run.nodes,null,details,undefined,acceptedAt)
  if (!details.availableTask || !run.nodes?.length || run.target.kind==='map' && nodes[1]!==run.nodes[0]) reject('工单已分配或不可接。')
  if (run.target.kind==='map') checkChildConditions(item,details.specification)
  if(startsWork(event))
    requireChecklistPlan(run.target.kind==='map' ? [item] : run.criteria,details.specification)
  const first=run.events.find(e=>e.criterion===event.criterion && e.execution)
  if (first && first.ticketNode!==nodes[0]) reject('工单身份已变化。')
  return nodes[0]
}

// Observe an external deployment. This does not create a deployment or approve it.
export async function deliveryFact(root, map, criterion, deploymentId, adapters) {
  const {readFactory}=adapters ?? await import('./store.mjs')
  const {githubRead,githubRepository}=adapters ?? await import('./github-read.mjs')
  const snapshot=await readFactory(root)
  const run=snapshot.runs.find(r=>r.map===map)
  const receipt=run?.execution?.[criterion]
  if (snapshot.workerId || !receipt?.integration || receipt.phase!=='accepted' ||
      run.paused || run.head!==snapshot.head || run.status!=='accepted' ||
      !/^[1-9]\d*$/.test(deploymentId) || !Number.isSafeInteger(Number(deploymentId))) reject('交付来源或验收不完整。')
  const repo=await githubRepository(root)
  if (!repo) reject('仓库不明。')
  const url='repos/'+repo+'/deployments/'+deploymentId
  const get=async path=>JSON.parse((await githubRead(root,['api','--method','GET',path])).stdout)
  const deployment=await get(url)
  const [status]=await get(url+'/statuses?per_page=1')
  if (String(deployment.id)!==deploymentId || deployment.sha!==receipt.integration ||
      status?.state!=='success' || !status.id || !Number.isFinite(Date.parse(status.created_at)) ||
      !status.environment || status.environment!==deployment.environment) reject('没有对应版本和环境的成功交付事实。')
  const latest=await readFactory(root)
  if (latest.projectId!==snapshot.projectId || latest.revision!==snapshot.revision || latest.head!==snapshot.head ||
      latest.runs.find(r=>r.runId===run.runId)?.status!=='accepted') reject('核验期间运行变化。')
  return {runId:run.runId,criterion,revision:snapshot.revision,commit:deployment.sha,environment:status.environment,
    deploymentId,statusId:status.id,at:status.created_at,source:'github-deployment'}
}
