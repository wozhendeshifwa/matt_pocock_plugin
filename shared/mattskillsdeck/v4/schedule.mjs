import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hasObservation, normalizedText } from './observation.mjs'
import { readRecord } from './application.mjs'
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

  return Object.fromEntries(run.criteria.map(item => {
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

async function dispatch(request, snapshot, {command, folder, root, current}) {
  const directory = join(folder,'checks')
  const info = await inspect(directory)
  if (info && !info.isDirectory()) throw new Error('Unsafe check directory')
  const path = join(directory, request.id+'.json')
  const previous = info && await restore(path,request,directory)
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
  if (command.op === 'evidence' && !reporting && request.receipt) return
  if (request.status === 'passed' && !reporting) return
  if (request.revision === snapshot.revision && request.status !== 'pending') return
  if (request.status === 'pending' && !reporting && !['proof-base','proof-variants','host-disposal'].includes(runner)) return
  // The panel cannot issue any of these commands. Only the executor who
  // already owns this step receives the request; never create a session.
  if (!await current()) return
  if (!info) await mkdir(directory, {mode:0o700,recursive:true})
  if (!(await inspect(directory))?.isDirectory()) throw new Error('Unsafe check directory')
  const actor = command.actor ?? request.actor
  const options = { root, snapshot, command, directory }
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

export async function schedule(snapshot, run, state) {
  const { projectId, head } = snapshot
  const { map } = run
  const taskId = digest([projectId,map,run.events[0].requestId])
  const context = facts(run,state)
  const { decisions, verification } = matchImprovements(snapshot,map,context)
  const requests = []
  const paired = new Set(verification.checks.filter(c => c.runner === 'loaded-build').flatMap(c => c.criteria))
  for (const check of verification.checks) {
    if (!check.sources.length && !(check.stage === 'native' && check.criteria.some(id => paired.has(id)))) continue
    const { fingerprint } = check
    const id = digest([taskId,head,check.id,fingerprint])
    const criterion = check.criteria.includes(state.command?.criterion) ? state.command.criterion :
      check.criteria.find(id => run.criteria.some(item => item.id === id && item.contributors.length && !item.blockedBy.length)) ?? check.criteria[0]
    const request = { id, taskId, projectId, map, head, criterion, check, fingerprint, version:fingerprint, status:'planned' }
    requests.push(request)
    await dispatch(request,snapshot,state)
  }
  return {taskId, decisions, verification, requests}
}
