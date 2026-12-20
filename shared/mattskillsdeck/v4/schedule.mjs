import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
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
  const file = await inspect(path)
  if (!file) return
  if (!file.isFile() || file.nlink !== 1 || file.size > 8 * 1024 ** 2) throw new Error('Unsafe check receipt')
  const { record, checksum } = JSON.parse(await readFile(path,'utf8'))
  if (record.id !== request.id || digest(record) !== checksum) throw new Error('Invalid check receipt')
  if (record.receipt?.evidence && request.check.stage === 'regression' && record.status === 'passed') {
    const report = await regress().then(m => m.readRegression(record.receipt.evidence,{directory})).catch(() => null)
    if (report?.outcome !== 'passed' || report.binding?.id !== request.id || report.binding.fingerprint !== request.fingerprint) {
      request.status = 'blocked'
      request.receipt = { status:'blocked', actual:'实测证据缺失或已变动' }
      return
    }
  }
  Object.assign(request,record)
}

async function dispatch(request, snapshot, {command, folder, root, current}) {
  const directory = join(folder,'checks')
  const info = await inspect(directory)
  if (info && !info.isDirectory()) throw new Error('Unsafe check directory')
  const path = join(directory, request.id+'.json')
  if (info) await restore(path,request,directory)
  const run = snapshot.runs.find(r => r.map === request.map)
  if (!due(run,request,command)) return
  const { stage, runner, host } = request.check
  const kind = stage === 'native' ? host : runner
  const reporting = command.op === 'evidence' && command.kind === kind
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
    const execute = ['regression','test'].includes(stage) ?
      (await regress()).executeRegression : (await native()).executeNative
    receipt = await execute({...request, actor},options)
    if (!['passed','failed','pending','blocked'].includes(receipt?.status)) throw new Error('Invalid check receipt')
  } catch (e) {
    receipt = e.code === 'ERR_MODULE_NOT_FOUND' && ['test','counter'].includes(runner) ?
      { status:'pending', actual:'等待当前执行者核实' } :
      { status:'blocked', actual:'检查执行器不可用或回执无效' }
  }
  const record = { id:request.id, status:receipt.status, actor, receipt, revision:snapshot.revision }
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
