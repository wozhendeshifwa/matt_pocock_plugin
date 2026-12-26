import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hasObservation, normalizedText } from './observation.mjs'
import { verificationIndex } from './improvement-version.mjs'
import { assess, outstandingRepairs } from './acceptance-gate.mjs'
import { readRecord, applicationRecords } from './application.mjs'
import { inspect } from './workspace.mjs'
import { matchImprovements } from './improvement-match.mjs'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const native = () => import('./native-check.mjs')
const regress = () => import('./regression-check.mjs')

// Read workspace digests collected by the same pass that produced head.
// An absent baseline cannot prove independence. No record supplies file paths.
export async function expectedHosts(root) {
  return native().then(m => m.expectedHosts(root)).catch(() => ({}))
}

function facts(run, { inventory, original, hosts }) {
  const modules = original ? [...new Set([...Object.keys(original), ...Object.keys(inventory)])]
    .filter(name => inventory[name] !== original[name]).sort() : []
  const resources = Object.fromEntries(modules.map(name => [name, inventory[name] ?? 'deleted']))

  // Resolve executor-reported names only against our own inventory.
  const mappings = new Map()
  for (const event of run.events) {
    if (event.op==='revise') for (const id of event.affected) mappings.delete(id)
    if (event.op==='progress' && ['ready','running'].includes(event.state)) {
      if (event.inputs) mappings.set(event.criterion,event)
      else mappings.delete(event.criterion)
    }
  }
  const known = new Set([...mappings.values()].flatMap(event=>[...event.inputs.modules,...event.inputs.unrelated??[]]))
  const complete = original && mappings.size===run.criteria.length && modules.every(name=>known.has(name))
  return Object.fromEntries(run.criteria.map(item => {
    const mapped=complete && mappings.get(item.id)
    if (mapped) {
      const { modules, dependencies }=mapped.inputs
      return [item.id,{modules,resources:inventory,hosts,inputDependencies:dependencies,
        config:{mode:run.mode,strategy:run.strategy},changes:[mapped.note]}]
    }
    const progress = run.events.findLast(event => event.op === 'progress' && event.criterion === item.id &&
      event.head === run.head && ['ready','running'].includes(event.state))
    return [item.id, {
      modules, resources, hosts,
      config: { mode:run.mode, strategy:run.strategy },
      changes: progress ? [progress.note] : [],
    }]
  }))
}

function due(run, request, command) {
  if (!command || run.paused || run.scope !== 'workflow') return false
  const item = run.criteria.find(i => i.id === request.criterion)
  if (item.blockedBy.length || ['blocked','waiting'].includes(item.status)) return false
  if (command.op === 'resume') return item.contributors.length > 0 && item.status !== 'accepted'
  if (request.criterion !== command.criterion) return false
  return command.op === 'progress' && ['ready','running'].includes(command.state) ||
    command.op === 'evidence' || command.op === 'counter' && command.action !== 'define'
}

async function restore(path, request, directory) {
  const record = await readRecord(path,request.id)
  if (!record) return
  if (record.receipt?.evidence && request.check.stage === 'regression' && record.status === 'passed') {
    const report = await regress().then(m => m.readRegression(record.receipt.evidence,{directory})).catch(() => null)
    if (report?.outcome !== 'passed' || report.binding?.id !== request.id || report.binding.fingerprint !== request.fingerprint) {
      request.status = 'blocked'
      request.receipt = { status:'blocked', actual:'实测证据缺失或已变动' }
      return record
    }
  }
  const {id,status,actor,receipt,revision} = record
  Object.assign(request,{id,status,actor,receipt,revision})
  return record
}

// A plain check has no built-in runner. Bind measurements to the exact
// adopted requirement, never to the enclosing criterion's overall verdict.
function ordinaryReceipt(request, command, rows, exactCounter) {
  const blocked = actual => ({status:'blocked',actual})
  if (!exactCounter && !rows.length) return {status:'pending',actual:'等待当前执行者核实'}
  if (!exactCounter && rows.length !== 1) return blocked('缺少唯一的本次实测记录')
  const row = exactCounter ? command : rows[0]
  if (row.head !== request.head || (!exactCounter && row.fingerprint !== request.fingerprint)) {
    return blocked('证据版本已过期')
  }
  if (!hasObservation(row.actual,4096) || !hasObservation(row.proof,4096) ||
      normalizedText(row.actual) === normalizedText(row.proof) ||
      normalizedText(row.actual) === normalizedText(request.check.expected)) {
    return blocked('缺少独立的实测结果与凭据')
  }
  if (!['pass','fail'].includes(row.result)) return blocked('缺少逐项结论')
  if (row.result === 'pass' && command.result === 'fail' &&
      !command.observation?.checks.some(other => other.id !== request.id && other.result === 'fail')) {
    return blocked('缺少一致的逐项结论')
  }
  return {
    status:row.result === 'pass' ? 'passed' : 'failed', actor:command.actor,
    actual:row.actual, proof:row.proof, requestId:command.requestId,
    head:request.head, fingerprint:request.fingerprint,
  }
}

async function dispatch(request, snapshot, {command, folder, root, current, sealed, observationSnapshot}) {
  const directory = join(folder,'checks')
  const info = await inspect(directory)
  if (info && !info.isDirectory()) throw new Error('Unsafe check directory')
  const path = join(directory, request.id+'.json')
  let previous = info && await restore(path,request,directory)
  if (previous?.application && previous.application.taskId!==request.taskId) throw new Error('Invalid receipt task')
  const run = snapshot.runs.find(r => r.map === request.map)
  if (!due(run,request,command)) return
  const { stage, runner, host } = request.check
  const ordinary = runner === 'counter' || runner === 'test'
  const kind = ordinary ? 'test' : stage === 'native' ? host : runner
  const exactCounter = runner === 'counter' && command.op === 'counter' && command.action === 'verify' &&
    run.criteria.find(i => i.id === request.criterion).counters.some(c =>
      c.caseId === command.caseId && c.input === request.check.scenario && c.expected === request.check.expected)
  const rows = command.op === 'evidence' && command.kind === kind ?
    command.observation?.checks.filter(row => row.id === request.id) ?? [] : []
  const reporting = exactCounter || rows.length > 0
  if (request.receipt && request.status!=='pending' && rows.some(row=>row.head!==request.head || row.fingerprint!==request.fingerprint)) return
  if (['failed','blocked'].includes(request.status) && !reporting && command.op!=='progress') return
  if (['failed','blocked'].includes(request.status) && !reporting && previous?.application &&
      run.events.find(e=>e.revision===previous.revision)?.note===command.note) return
  if (command.op === 'evidence' && !reporting && request.receipt) return
  if (request.status === 'passed' && !reporting) return
  if (request.revision === snapshot.revision && (request.status !== 'pending' || stage !== 'regression')) return
  if (request.status === 'pending' && !reporting && !['proof-base','proof-variants','host-disposal'].includes(runner)) return
  // The panel cannot issue any of these commands. Only the executor who
  // already owns this step receives the request; never create a session.
  if (!await current()) return
  if (!info) await mkdir(directory, {mode:0o700,recursive:true})
  if (!(await inspect(directory))?.isDirectory()) throw new Error('Unsafe check directory')
  // Resume has no human signer. Attribute only the built-in worker's own run.
  const automated = command.op === 'resume' && stage === 'regression' &&
    ['proof-base','proof-variants','host-disposal'].includes(runner)
  const actor = automated ? 'factory:regression' : command.actor ?? request.actor
  const options = { root, snapshot, command, directory, sealed, observationSnapshot }
  let receipt
  try {
    if (ordinary) receipt = ordinaryReceipt(request,command,rows,exactCounter)
    else {
      const execute = stage === 'regression' ? (await regress()).executeRegression : (await native()).executeNative
      receipt = await execute({...request, actor},options)
    }
    if (!['passed','failed','pending','blocked'].includes(receipt?.status)) throw new Error('Invalid check receipt')
  } catch {
    receipt = { status:'blocked', actual:'检查执行器不可用或回执无效' }
  }
  // A concurrent reader of the runner lock has no observation to publish.
  // Only the owner may seal the result, otherwise a late pending response
  // can overwrite that result or collide with the owner on Windows.
  if (stage === 'regression' && receipt.status === 'pending' && receipt.actual === 'running') {
    request.status = 'pending'
    return
  }
  const {publishCheck} = await regress()
  await publishCheck(directory, request.id, async()=>{
    previous = await restore(path,request,directory)
    if (previous && previous.revision >= snapshot.revision) return
    await publish()
  })
  async function publish() {
    delete request.reuse
    const record = { id:request.id, status:receipt.status, actor, receipt, revision:snapshot.revision }
    const {map,projectId,taskId,criterion,head,check,fingerprint} = request
    record.application = {map,projectId,taskId,criterion,head,check,fingerprint,commandId:command.requestId,op:command.op}
    // Replace the verdict atomically without losing the first observed failure.
    if (previous?.application) {
      const {history = [], ...attempt} = previous
      record.history = [...history,attempt]
    }
    const temp = join(directory,randomUUID()+'.tmp')
    const data = JSON.parse(JSON.stringify(record))
    if (!await current()) return
    await writeFile(temp, JSON.stringify({record:data,checksum:digest(data)}), {flag:'wx',mode:0o600})
    await rename(temp,path)
    Object.assign(request,data)
  }
}

function scopeCheck(shared,id) {
  const criteria=[id]
  const sources=shared.sources.filter(s=>s.criterion===id)
  const originals=shared.originals.filter(o=>o.criterion===id)
  const inputs=Object.fromEntries(Object.entries(shared.inputs).filter(([key])=>
    key.startsWith(id+'/') || !key.includes('/') ||
    key.startsWith('original:'+id+'/') || key.startsWith('source:') && key.endsWith(':'+id)))
  return {...shared,criteria,sources,originals,inputs,fingerprint:digest([id,inputs])}
}

export async function schedule(snapshot, run, state) {
  const { projectId, head } = snapshot
  const { map } = run
  const taskId = digest([projectId,map,run.events[0].requestId])
  const context = facts(run,state)
  const { decisions, verification } = matchImprovements(snapshot,map,context)
  const records = (await applicationRecords(state.folder)).sort((a,b)=>b.revision-a.revision)
  const requests = []
  const paired = new Set(verification.checks.filter(c => c.runner === 'loaded-build').flatMap(c => c.criteria))
  for (const shared of verification.checks) {
    // Only the fixed regression runner produces a reusable measurement
    // across criteria. Executor observations bind to one criterion.
    const fixed=['proof-base','proof-variants','host-disposal'].includes(shared.runner)
    const scopes=fixed || shared.criteria.length===1 ? [shared] : shared.criteria.map(id=>scopeCheck(shared,id))
    for (const check of scopes) {
      if (!check.sources.length && !(check.stage === 'native' && check.criteria.some(id => paired.has(id) || run.execution?.[id]))) continue
      const { fingerprint } = check
      const id = digest([taskId,head,check.id,fingerprint])
      const criterion = check.criteria.includes(state.command?.criterion) ? state.command.criterion :
        check.criteria.find(id => run.criteria.some(item => item.id === id && item.contributors.length && !item.blockedBy.length)) ?? check.criteria[0]
      const request = { id, taskId, projectId, map, head, criterion, check, fingerprint, version:fingerprint, status:'planned' }
      const previous=records.find(r=>r.application.taskId===taskId && r.application.check.id===check.id &&
        r.application.criterion===criterion)
      if (previous) await assess(request,previous,run,state.folder)
      requests.push(request)
      await dispatch(request,snapshot,state.skip?.has(criterion) ? {...state,command:null} : state)
    }
  }
  // A withdrawn rule cannot apply to another target. A defect already
  // witnessed here retains only its exact method and observed scenario.
  for (const {criterion,record} of outstandingRepairs(run,taskId,records,requests,verification)) {
    const prior=record.application.check
    const repairOf=prior.repairOf ?? record.id
    const check={...prior,repairOf,criteria:[criterion],sources:[],originals:[]}
    verificationIndex(snapshot,run,[check],context,decisions)
    const fingerprint=digest([criterion,repairOf,check.fingerprint])
    check.fingerprint=fingerprint
    const id=digest([taskId,head,check.id,fingerprint])
    const request={id,taskId,projectId,map,head,criterion,check,fingerprint,version:fingerprint,
      repairOf,status:'planned'}
    requests.push(request)
    await dispatch(request,snapshot,state.skip?.has(criterion) ? {...state,command:null} : state)
  }
  return {taskId, decisions, verification, requests}
}
