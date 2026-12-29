import { checkRegistration, duplicateReport, registration, prepareRegistration, registrations, hasRegistration } from './registration.mjs'
import {hasObservation,normalizedText} from './observation.mjs'
import {confirmationGap,preflight,filterDispatch,startsWork} from './preflight.mjs'
import {checkObservationBindings,automaticObservation,nativeMethod,originalHost,reviewedPlan} from './native-check.mjs'
import {isOccupied,authorizeExecution,executionFacts,verifyExecutionTicket} from './execution.mjs'
import {verificationSummary,compactPlan,checkRegressions} from './acceptance-plan.mjs'
import {checkRemoteTarget,checkDispatchTarget} from './issue-identity.mjs'
import {matchImprovements} from './improvement-match.mjs'
import {progressTracker,capture,summarize} from './progress-summary.mjs'
import { applyGate } from './acceptance-gate.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, readdir, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { integratedCommit, fingerprint, inspect, storage, repositoryBinding, ownerRoot, githubRepository } from './workspace.mjs'
import { currentFormat, runsFrom } from './run.mjs'
import { improvementLibrary } from './retro.mjs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applicationRecords, applicationReport } from './application.mjs'
import { schedule, expectedHosts } from './schedule.mjs'
import { routeWork, failureBudget, pendingFor } from './continuation.mjs'
import { isDeepStrictEqual } from 'node:util'

const cliPath = fileURLToPath(new URL('./cli.mjs', import.meta.url))
const hash = text => createHash('sha256').update(text).digest('hex')

export const maxCommandBytes = 1024 ** 2

// Guard every transport, including direct host calls that did not pass through
// JSON.parse. Validate and take ownership before yielding to any filesystem I/O.
function jsonValue(value, depth = 0, budget = { nodes: 20000 }) {
  if (depth > 13 || --budget.nodes < 0) throw new Error('Command too complex')
  if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return
  if (typeof value === 'string' && value.length <= 16384) return
  if (Array.isArray(value)) {
    if (value.length > 512) throw new Error('Array too long')
    for (const item of value) jsonValue(item, depth + 1, budget)
    return
  }
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw new Error('Expected JSON data')
  const keys = Object.keys(value)
  if (keys.length > 256) throw new Error('Too many fields')
  for (const key of keys) {
    if (key.length > 256 || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Unsafe field')
    jsonValue(Object.getOwnPropertyDescriptor(value, key).value, depth + 1, budget)
  }
}

function ownCommand(command) {
  jsonValue(command)
  const bytes = JSON.stringify(command)
  if (Buffer.byteLength(bytes) > maxCommandBytes) throw new Error('Command exceeds 1 MiB')
  return JSON.parse(bytes)
}

const maxHistory = 32 * 1024 ** 2
const maxRevisions = 5000
const revisionName = n => String(n).padStart(10, '0') + '.rev'
const canonical = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)

async function directory(path, create = false) {
  if (create) {
    try {
      await mkdir(path, { mode: 0o700 })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  const stat = await inspect(path)
  if (!stat) return
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe directory or link: ' + path)
  return stat
}

async function project(root, archive = false) {
  if (typeof root !== 'string' || !isAbsolute(root)) throw new Error('Expected absolute project directory')
  const actual = await realpath(root)
  const stat = await directory(root)
  if (!stat || canonical(actual) !== canonical(root)) throw new Error('Unsafe project directory or link')
  const identity = [canonical(actual), stat.dev, stat.ino]
  if (archive) return {root:actual,projectId:hash(JSON.stringify(identity)),dir:join(actual,'.scratch','mattskillsdeck-v4')}
  const owner = await ownerRoot(actual)
  if (canonical(owner) !== canonical(actual)) {
    const [primaryRepo,workerRepo] = await Promise.all([githubRepository(owner),githubRepository(actual)])
    if (!primaryRepo || primaryRepo.toLowerCase() !== workerRepo?.toLowerCase()) throw new Error('Foreign worktree origin')
    const primary = await project(owner)
    const workerId = hash(JSON.stringify([...identity, await repositoryBinding(actual,true)]))
    return {...primary,workerId,workerRoot:actual}
  }
  const projectId = hash(JSON.stringify([...identity, await repositoryBinding(actual)]))
  return { root: actual, projectId, dir: storage(actual) }
}

async function exists(dir, create = false) {
  return await directory(dirname(dir), create) && await directory(dir, create)
}

async function readLocal(path, limit) {
  const stat = await inspect(path)
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error('Missing, oversized or linked file: ' + path)
  return readFile(path, 'utf8')
}

function checkCapacity(count, size) {
  if (count > maxRevisions || size > maxHistory) throw new Error('Factory history limit reached (5000 commands / 32 MiB)')
}

async function revisionsIn(dir) {
  const names = await exists(dir) ? await readdir(dir) : []
  const revisions = []
  for (const name of names) {
    if (name === '.gitignore') {
      const ignore = await inspect(join(dir, name))
      if (!ignore?.isFile() || ignore.nlink !== 1) throw new Error('Unsafe .gitignore link')
    } else if (/^\d{10}\.rev$/.test(name)) revisions.push(name)
    else if (!/^[\da-f-]{36}\.tmp$/.test(name)) throw new Error('Unexpected factory history file')
  }
  checkCapacity(revisions.length, 0)
  revisions.sort()
  if (revisions.some((name, i) => name !== revisionName(i + 1))) throw new Error('Factory revision gap')
  return revisions
}

// A change hint only. It cannot certify a workspace, a report or acceptance.
// One attempt per open ticket incarnation. A crash after reservation requires
// reconciliation, never a blind retry by the second host.
async function completionPath(root, plan) {
  const state=await project(root)
  if(state.workerId || state.projectId!==plan.project || (await revisionsIn(state.dir)).length!==plan.revision ||
     await fingerprint(root)!==plan.head) throw Error('工作区或验收已变化，请重新生成计划。')
  const folder=join(state.dir,revisionName(1))
  if(!await directory(folder)) throw Error('缺少工厂记录。')
  return join(folder,'close-'+hash(JSON.stringify([plan.node,plan.opened]))+'.json')
}

export async function checkCompletionReservation(root,plan) {
  if(await inspect(await completionPath(root,plan))) throw Error('已有关闭尝试，请用 reconcile 核对原票，勿重复写入。')
}

export async function reserveCompletion(root,plan) {
  const path=await completionPath(root,plan)
  try {
    await writeFile(path,JSON.stringify(plan),{flag:'wx',mode:0o600})
  } catch(error) {
    if(error.code==='EEXIST') throw Error('已有关闭尝试，请先核对原票，勿重复写入。')
    throw error
  }
}

export async function readFactoryRevision(root) {
  const { dir, projectId } = await project(root)
  return { projectId, revision: (await revisionsIn(dir)).length }
}

// Never interpret a free-form proof as a path. Only a text file directly
// inside this map's verified creation revision may certify reuse.
async function proofDigest(dir,start,proof,archive=false,observe){
  const prefix=(archive?'.scratch/mattskillsdeck-v4/':'.scratch/mattskillsdeck-v6/')+revisionName(start)+'/'
  if(typeof proof!=='string'||!proof.startsWith(prefix))return null
  const match=/^([a-zA-Z0-9_-]+\.(?:log|txt|md)):(\d+)(?:\s|$)/.exec(proof.slice(prefix.length))
  if(!match)return null
  try{
    const folder=join(dir,revisionName(start))
    if(!await directory(folder))return null
    const text=await readLocal(join(folder,match[1]),1024**2)
    const line=text.split('\n')[Number(match[2])-1]?.trim()
    if(!line)return null
    if(observe)observe(line)
    return hash(text)
  }catch{return null}
}

function criterionRevision(run,item) {
  return run.events.findLast(e=>e.op==='revise' && e.affected?.includes(item.id))?.revision ?? run.events[0].revision
}

// Only a sealed acceptance of this exact implementation can authorize
// remeasurement after closure. It supplies no evidence for the new head.
function priorAcceptance(log,run,command) {
  const id=command.criterion
  if (run.target.kind!=='map' || !(command.op==='evidence' || command.op==='progress' && command.reverify ||
      command.op==='counter' && command.action==='verify') ||
      !run.criteria.some(item=>item.dependsOn.includes(id))) return
  const accepted=run.acceptanceHistory.get(id)
  if (!accepted || accepted.head===command.head) return
  // A new coordinator can commission an isolated measurement, never a
  // second implementation of a closed prerequisite. Follow the entire
  // assignment chain back to the original sealed acceptance.
  const implementation=run.events.findLast(e=>e.op==='progress' && e.criterion===id && !e.reverify)
  if(!implementation?.commit) return
  const start=Math.max(implementation.revision,criterionRevision(run,{id}))
  // The closure follows the first approval, not later remeasurements.
  return run.events.find(e=>{
    if (e.revision<=start || e.revision>accepted.revision || e.criterion!==id ||
        e.op!=='evidence' || !e.execution || !log[e.revision-1].acceptance) return false
    const binding=e.certification?.binding
    return binding?.runId===run.runId && binding.criterion===id &&
      binding.ticket===e.ticketNode && binding.integration===e.integration
  })
}

// Read optional endorsements only from the reviewer's own sealed source.
// A generic review remains valid as a review, never as a host endorsement.
function planEndorsement(item,kind,line) {
  let report
  try { report=JSON.parse(line) } catch { return }
  if (report?.planReview === undefined) return
  const hosts=item.needs.filter(k=>['codex','dsh'].includes(k))
  const values=report.hosts
  if (report.planReview!==1 || report.kind!==kind || Object.keys(report).length!==4 ||
      !hasObservation(report.actual) || !hosts.length || !values || Object.keys(values).length!==hosts.length ||
      !hosts.every(host=>typeof values[host]==='string' && /^[0-9a-f]{64}$/.test(values[host])) ||
      new Set(Object.values(values)).size!==hosts.length)
    throw Error('独立签署必须包含本次审查发现和各宿主的实测摘要。')
  return values
}

// Bind evidence at admission. Never infer a host session from the author's label.
function bindSource(state,run,command,line,measurement) {
  if (!hasObservation(line,4096) ||
      /^(?:构建成功|录屏采样|测试替身|界面预览|人工反馈|npm run build|build (?:passed|succeeded)|preview|mock|screenshot)[。.！!]*$/iu.test(line) ||
      (command.op==='counter' && line!==command.actual) ||
      !command.integration || !command.ticketNode)
    throw Error('缺少当前运行的原始观察，请在创建修订目录记录实测并提供 文件名:行号。')
  const item=run.criteria.find(i=>i.id===command.criterion)
  const kind=command.kind ?? 'counter:'+command.caseId
  const rows=command.observation?.checks
  if (['codex','dsh'].includes(kind) && (!Array.isArray(rows) || !rows.length ||
      rows.some(row=>!hasObservation(row?.actual) || !line.includes(row.actual) || row.host!==kind ||
        row.head!==state.head || row.loaded?.projectId!==state.projectId || row.loaded.map!==run.map ||
        row.sent!==false || row.draftPreserved!==true))) throw Error('缺少当前宿主实测观察或草稿保护记录。')
  const observation=hash(normalizedText(line))
  const counter=item.counters.find(c=>c.caseId===command.caseId)
  const scenario=counter?.input ?? item.text
  const expected=counter?.expected ?? item.plan?.test ?? item.text
  const revision=criterionRevision(run,item)
  const repairRevision=run.events.findLast(e=>e.criterion===item.id &&
    (e.action==='repair' || e.result==='fail' || e.op==='progress'))?.revision ?? 0
  const binding={repairRevision,scenario,expected,projectId:state.projectId,runId:run.runId,ticket:command.ticketNode,
    criterion:item.id,revision,kind,head:state.head,integration:command.integration,actor:command.actor}
  for(const {command:prior,measurement:previousDigest} of state.log) {
    const old=prior.certification
    if(old?.observation===observation && (previousDigest===measurement ||
        old.binding.kind!==kind || old.binding.runId!==run.runId || old.binding.ticket!==command.ticketNode ||
        old.binding.criterion!==item.id || old.binding.actor!==command.actor))
      throw Error('不能跨票、跨版本、跨执行身份或跨检查复用原始观察。')
  }
  if (['spec','quality'].includes(kind)) {
    const prior=reports(run,item).filter(e=>e && !['spec','quality'].includes(e.kind) && e.result==='pass')
    if(prior.some(e=>!e.certification || e.integration!==command.integration || e.head!==state.head ||
        e.certification.binding.revision!==revision || !state.log[e.revision-1].measurement || state.log[e.revision-1].measurement!==state.log[e.revision-1].currentDigest))
      throw Error('集成版本或原始凭据变化，请重新实测。')
    const planHosts=planEndorsement(item,kind,line)
    if (planHosts) return {binding,observation,planHosts}
  }
  const native=['codex','dsh'].includes(kind)
  const method=native && item.needs.includes(kind) ? nativeMethod(item) : 'legacy'
  if (method==='blocked') throw Error('当前验证计划无法完整核实。')
  if (method==='independent') {
    const [row]=rows
    const event={...command,certification:{binding}}
    const intact=item.evidence.every(e=>{
      const entry=state.log[e.revision-1]
      return entry?.measurement && entry.measurement===entry.currentDigest
    })
    if (!intact || rows.length!==1 || row.trace?.field!=='planReview' || !reviewedPlan(item,event,row,command.revision+1))
      throw Error('缺少本轮独立签署或原始凭据已变化。')
    if (line!==JSON.stringify({actual:row.actual,findings:row.findings}))
      throw Error('请逐项封存原生实测与位置。')
  } else if (native && rows.some(row=>row.trace?.field==='planReview')) throw Error('当前计划未指定独立复核。')
  return {binding,observation}
}

// Never let a supplemental regression or an older, less strict receipt stand
// in for the original request when the saved plan requires its own check.
function nativeSource(item,event,requests,method) {
  return requests.some(r=>{
    if (r.check.stage!=='native' || r.check.host!==event.kind || !r.check.criteria.includes(item.id) ||
        r.status!=='passed' || r.actor!==event.actor || r.revision!==event.revision) return false
    if (method==='legacy' || !item.needs.includes(event.kind)) return true
    if (!originalHost(r.check,item.id,event.kind)) return false
    const row=event.observation?.checks?.find(entry=>entry.id===r.id)
    if (!row?.trace) return false
    if (method==='automatic') return automaticObservation(item,r.check,row.trace)
    return method==='independent' && row.trace.field==='planReview' && reviewedPlan(item,event,row,event.revision)
  })
}

function reports(run,item){
  const checks=item.counters.map(c=>run.events.findLast(e=>e.criterion===item.id&&e.caseId===c.caseId&&e.action==='verify'))
  const supplemental=['codex','dsh'].filter(k=>!item.needs.includes(k)).map(kind=>
    run.events.findLast(e=>e.op==='evidence' && e.criterion===item.id && e.kind===kind && e.execution && e.head===run.head))
  return [...checks,...item.evidence,...supplemental.filter(Boolean)]
}

function damaged(log,run,item){
  return reports(run,item).some(e=>{
    const entry=e&&log[e.revision-1]
    return entry?.measurement&&entry.measurement!==entry.currentDigest
  })
}

// Replay the prefix that existed when this criterion passed. A later
// adoption or a withdrawn rule must not rewrite earlier applicability.
function legacyEligible(prefix,entry){
  const {projectId,map,criterion}=entry.command
  const head=entry.version
  const runs=runsFrom([...prefix,entry],head)
  const run=runs.find(r=>r.map===map)
  if(run.criteria.find(i=>i.id===criterion)?.status!=='accepted')return false
  const snapshot={projectId,head,runs}
  snapshot.improvements=improvementLibrary(snapshot)
  const report=run.events.findLast(e=>e.op==='progress'&&e.criterion===criterion&&e.head===head&&['running','ready'].includes(e.state))
  const context=report?{[criterion]:{changes:[report.note],modules:report.inputs?.modules??[]}}:{}
  const {decisions}=matchImprovements(snapshot,map,context)
  return decisions.every(d=>d.criterion!==criterion||d.status==='excluded')
}

function verified(log,run,pending){
  return run.criteria.filter(item=>{
    const latest=run.acceptanceHistory.get(item.id)
    if(!latest||!log[latest.revision-1]?.acceptance)return false
    // Refreshing the last signing role replaces the event that carried
    // the acceptance seal. Only the in-flight re-sign may bridge that
    // replacement until applyGate checks it and writes its own seal.
    const replacing=pending?.op==='evidence' && pending.map===run.map &&
      pending.criterion===item.id && pending.kind===log[latest.revision-1].command.kind &&
      ['spec','quality'].includes(pending.kind) && pending.result==='pass' &&
      item.evidence.some(e=>e.requestId===pending.requestId && e.revision===log.length)
    return (replacing||item.evidence.some(e=>e.revision===latest.revision))&&reports(run,item).every(e=>{
      const entry=e&&log[e.revision-1]
      return entry?.measurement&&entry.measurement===entry.currentDigest&&e.result==='pass'
    })
  }).map(i=>i.id)
}

async function load(root, archive = false) {
  const state = await project(root, archive)
  const { dir, projectId } = state
  const log = []
  const requests = new Set()
  let size = 0
  let previous = projectId
  for (const name of await revisionsIn(dir)) {
    const dirPath = join(dir, name)
    if (!await directory(dirPath)) throw new Error('Missing revision directory')
    const raw = await readLocal(join(dirPath, 'command.json'), maxCommandBytes + 1024)
    size += Buffer.byteLength(raw)
    checkCapacity(log.length + 1, size)
    const { checksum, ...entry } = JSON.parse(raw)
    if (entry.command?.projectId !== projectId) throw new Error('Factory history projectId mismatch')
    if (Object.keys(entry).length !== (5+Number(!!entry.nodes)+Number(!!entry.basis&&entry.format>=8)+Number(!!entry.measurement&&entry.format>=8)) || ![1, 2, 3, 4, 5, 6, 7, 8, currentFormat].includes(entry.format) ||
        entry.command.revision !== log.length || requests.has(entry.command.requestId) ||
        entry.previous !== previous || typeof entry.version !== 'string' || !/^[a-f0-9]{64}$/.test(entry.version) ||
        typeof entry.at !== 'string' || new Date(entry.at).toISOString() !== entry.at ||
        checksum !== hash(JSON.stringify(entry))) throw new Error('Factory history is corrupt or checksum does not match')
    entry.command = ownCommand(entry.command)
    const start=log.findLast(e=>e.command.map===entry.command.map&&e.command.op==='create')
    if(start&&entry.measurement){
      const value=await proofDigest(dir,start.command.revision+1,entry.command.proof,archive)
      Object.defineProperty(entry,'currentDigest',{value})
    }
    if(entry.command.op==='evidence'){
      const path=join(dirPath,'accepted.log')
      const sealed=await readLocal(path,128).catch(()=>null)
      let accepted=sealed===hash('accepted:'+checksum)?true:entry.format>=8?false:undefined
      const length=log.length
      Object.defineProperty(entry,'acceptance',{get(){
        return accepted??=legacyEligible(log.slice(0,length),entry)
      }})
    }
    previous = checksum
    requests.add(entry.command.requestId)
    log.push(entry)
  }
  if (archive) return {log, previous}
  const inventory = Object.create(null)
  return { ...state, head: await fingerprint(state.root, inventory), inventory, log, previous, size }
}

function snapshot({ projectId, head, log, inventory, workerId },pending) {
  const runs = runsFrom(log, head, progressTracker(inventory,run=>verified(log,run,pending),(run,item)=>damaged(log,run,item)))
  for (const run of runs) if (run.events.some(e=>e.execution)) run.execution=executionFacts(run)
  const improvements = improvementLibrary({ projectId, head, runs })
  const retired = log.filter(e=>e.command.op==='retire').map(({command,at})=>({map:command.map,runId:command.runId,at,reason:command.reason,stopReceipt:command.stopReceipt}))
  return { projectId, revision: log.length, head, cliPath, runs, improvements, ...(retired.length ? {retired} : {}), ...(workerId ? {workerId} : {}) }
}

// Publish complete bytes with create-if-absent semantics across host processes.
// Interrupted writes leave only unreferenced temp files, never a lock to break.
async function append(dir, entry, inventory, historySize, verify) {
  const raw = JSON.stringify({ ...entry, checksum: hash(JSON.stringify(entry)) })
  checkCapacity(entry.command.revision + 1, historySize + Buffer.byteLength(raw))
  if (!await exists(dir, true)) throw new Error('Missing storage directory')
  await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch(error => {
    if (error.code !== 'EEXIST') throw error
  })
  if (!await directory(dir) || await readLocal(join(dir, '.gitignore'), 16) !== '*\n') throw new Error('Unsafe .gitignore')
  const temp = join(dir, randomUUID() + '.tmp')
  const target = join(dir, revisionName(entry.command.revision + 1))
  await mkdir(temp, { mode: 0o700 })
  const path = join(temp, 'command.json')
  const file = await open(path, 'wx', 0o600)
  try {
    try {
      await file.writeFile(raw)
      await file.sync()
    } finally {
      await file.close()
    }
    if (entry.command.op === 'create') {
      await writeFile(join(temp, 'baseline.json'), JSON.stringify(inventory), { flag:'wx', mode:0o600 })
    }
    // Nonempty revision directories cannot be replaced by rename.
    if (!await exists(dir)) throw new Error('Missing storage directory')
    if (verify) await verify()
    await rename(temp, target)
  } catch (error) {
    await unlink(join(temp, 'baseline.json')).catch(e => { if (e.code !== 'ENOENT') throw e })
    await unlink(path)
    await rmdir(temp)
    throw error
  }
}

function readRegistrations(state,run,folder){
  return registrations(folder,run,state.log,{directory,readLocal,
    digest:proof=>proofDigest(state.dir,run.events[0].revision,proof)})
}

async function scheduled(state, command) {
  const result = snapshot(state,command)
  const current = async () => (await revisionsIn(state.dir)).length === result.revision &&
    await fingerprint(state.root) === state.head
  const hosts = result.runs.length ? await expectedHosts(state.root) : {}
  const attempts = []
  const integration=result.runs.some(r=>r.execution) ? await integratedCommit(state.root).catch(()=>null) : null
  for (const run of result.runs) {
    const start = state.log.findLast(e => e.command.op === 'create' && e.command.map === run.map)
    const folder = join(state.dir, revisionName(start.command.revision + 1))
    const baseline = join(folder, 'baseline.json')
    const original = await inspect(baseline) ? JSON.parse(await readLocal(baseline, 64 * 1024 ** 2)) : null
    const selected = command?.map === run.map ? command : null
    const entry = selected && state.log.at(-1)
    const receipts=await readRegistrations(state,run,folder)
    if (receipts.length) run.registrations=receipts
    const skip=new Set()
    if (selected?.op==='resume') {
      run.schedule=await schedule(result,run,{root:state.root,folder,hosts,original,inventory:state.inventory,current})
      applyGate(run,await applicationRecords(folder))
      for(const item of run.criteria) {
        if(item.blockedBy.length || pendingFor(run,item.id,state.head).length ||
          preflight(run,item,state.head).length || failureBudget(run,item.id).exhausted ||
          run.execution?.[item.id]?.phase==='revoked' || isOccupied(run.execution?.[item.id] ?? {})) skip.add(item.id)
      }
      const fresh=snapshot(state).runs.find(r=>r.map===run.map)
      Object.assign(run,fresh)
    }
    run.schedule = await schedule(result, run, {
      root:state.root, folder, hosts, original, inventory:state.inventory, current,
      command:selected, skip,
      // The last passing report can provisionally turn ready into accepted.
      // Reconstruct the visible state from the trusted log, never from the report.
      observationSnapshot: selected?.op === 'evidence' && ['codex','dsh'].includes(selected.kind)
        ? await scheduled({...state, log:state.log.slice(0,-1)}) : undefined,
      sealed:!!entry?.measurement && entry.command.requestId===selected.requestId && entry.measurement===entry.currentDigest,
    })
    const records = await applicationRecords(folder)
    if (run.execution) for (const item of run.criteria) {
      const fact=run.execution[item.id]
      const terminal=!run.criteria.some(c=>c.dependsOn.includes(item.id))
      const sources=reports(run,item).filter(e=>e?.result==='pass')
      const method=nativeMethod(item)
      if (method==='blocked' && item.needs.some(k=>k==='codex'||k==='dsh') && sources.length)
        (item.sourceGaps??=[]).push('verification-plan')
      for(const e of sources) {
        const b=e.certification?.binding
        const entry=state.log[e.revision-1]
        const native=['codex','dsh'].includes(e.kind)
        const gap=!fact || !e.execution || !b || !entry.measurement || entry.measurement!==entry.currentDigest ||
          b.projectId!==state.projectId || b.runId!==run.runId || b.ticket!==e.ticketNode ||
          b.revision!==criterionRevision(run,item) || b.criterion!==item.id || b.kind!==(e.kind ?? 'counter:'+e.caseId) || b.actor!==e.actor ||
          b.head!==e.head || b.integration!==e.integration || (terminal && (!integration || integration!==e.integration)) ||
          (native && !nativeSource(item,e,run.schedule.requests,method))
        if(gap) (item.sourceGaps??=[]).push(b?.kind ?? e.kind ?? e.caseId)
      }
    }
    applyGate(run, records)
    if(run.execution) for(const item of run.criteria) {
      const fact=run.execution[item.id]
      if(fact?.phase==='accepted' && item.status!=='accepted') fact.phase='review'
    }
    if(selected?.op==='evidence'&&run.criteria.some(i=>i.id===selected.criterion&&i.status==='accepted')&&await current()){
      const path=join(state.dir,revisionName(result.revision),'accepted.log')
      const seal=hash('accepted:'+hash(JSON.stringify(state.log.at(-1))))
      await writeFile(path,seal,{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e})
    }
    filterDispatch(run,state.head)
    summarize(run,state.head)
    for (const item of run.criteria) {
      item.acceptance = {
        ...item.plan ?? compactPlan(run,item),
        verification:verificationSummary(run,item),
        sources:reports(run,item).filter(e=>e?.certification).map(e=>{
          const entry=state.log[e.revision-1]
          return {...e.certification.binding,proof:e.proof,digest:entry.measurement,
            intact:!!entry.measurement && entry.measurement===entry.currentDigest,
            baseline:run.baseline,loaded:e.observation?.checks?.map(c=>c.loaded).filter(Boolean) ?? []}
        }),
        checks:run.schedule.requests.filter(r=>r.check.criteria.includes(item.id)).map(r=>r.check.id),
      }
    }
    routeWork(run,state.head,result.revision)
    attempts.push(...records)
  }
  result.applications = applicationReport(result,attempts,state.log)
  return result
}

export async function readArchive(root) {
  const {log,previous} = await load(root,true)
  // Never expose a live reporter, draft target or transferable approval.
  const historical=runsFrom(log,log.at(-1)?.version)
  const snapshot={projectId:log[0]?.command.projectId, head:log.at(-1)?.version, runs:historical}
  const {entries,issues}=improvementLibrary(snapshot)
  // The directory identity predates repository binding. Keep these decisions
  // out of the live library, including when issue numbers happen to match.
  const archivedDecisions=entries.map(({status,...entry})=>({...entry,historicalStatus:status,readOnly:true}))
  const runs = historical.map(({map,title,paused,events}) =>
    ({map,title,paused,events:events.length,status:'archived'}))
  const history = log.map(({command,version,at,format,measurement,currentDigest}) => ({
    revision:command.revision+1, map:command.map, version, at, format, action:command.op,
    material:command, proofStatus:measurement ? (measurement===currentDigest?'intact':'missing-or-changed') : 'unverified'
  }))
  return {readOnly:true,revision:log.length,checksum:previous,runs,history,archivedDecisions,archiveIssues:issues}
}

export async function readFactory(root) {
  return scheduled(await load(root))
}

export function previewId({ projectId, map, revision, head, criteria, counterChanges }) {
  return hash(JSON.stringify([projectId, map, revision, head, criteria, counterChanges]))
}

// Older execution logs have no intent directory. Backfill only a current,
// independently rechecked original, without appending another passing event.
async function recoverReceipt(state,run,entry,verify,identify) {
  const {command}=entry
  const folder=join(state.dir,revisionName(run.events[0].revision))
  const io={directory,readLocal}
  const intent=registration(run,entry)
  if(await hasRegistration(folder,intent,io)) return
  const item=run.criteria.find(i=>i.id===command.criterion)
  if(run.paused || !item || command.head!==state.head || command.result!=='pass' ||
     !entry.measurement || entry.measurement!==entry.currentDigest ||
     !command.certification || command.certification.binding.revision!==criterionRevision(run,item) ||
     duplicateReport(state.log,run,command)!==entry ||
     await integratedCommit(state.root)!==command.integration ||
     await verifyExecutionTicket(state.root,run,command)!==command.ticketNode)
    throw Error('无法补登记，需重新核实原始凭据和当前版本。')
  if (command.observation) {
    const live=(await scheduled(state)).runs.find(r=>r.runId===run.runId)
    checkObservationBindings(live,command)
  }
  if(verify) await verify()
  if(await identify()!==command.actor) throw Error('Execution session changed')
  await prepareRegistration(folder,run,intent,io)
}

export async function writeFactory(root, command, verify, identify) {
  const original = ownCommand(command)
  command = {...original}
  const preview = command.previewId
  if (command.op === 'revise') {
    if (preview !== undefined && preview !== previewId(command)) throw Error('Preview the exact revision before confirming')
    delete command.previewId
  }
  const state = await load(root)
  if (command.projectId !== state.projectId) throw new Error('projectId mismatch')
  if (command.sourceWorker !== undefined || command.workerHead !== undefined) throw new Error('Reserved worktree fields')
  if (command.certification!==undefined || command.execution!==undefined || command.ticketNode!==undefined || command.commit!==undefined || command.integration!==undefined) throw Error('Reserved execution identity')
  const checking=command.op==='record' && command.section==='preflight'
  if(checking && !identify) throw Error('Missing verified session')
  if (identify) {
    command.actor=await identify()
    if(!checking) command.execution=true
  }
  if (state.workerId) {
    if (command.op !== 'progress' || command.workerId || command.inputs || command.task ||
      !['ready','waiting','blocked'].includes(command.state) && !(identify && command.state==='running')) throw new Error('Restricted worktree operation')
    command.sourceWorker = state.workerId
    command.workerHead = await fingerprint(state.workerRoot)
  }
  const reporting=identify && (command.op==='evidence' || command.op==='counter' && command.action==='verify')
  const expected=command.registration
  const stageOnly=reporting && command.stageOnly===true
  if (stageOnly) delete command.stageOnly
  if (reporting) delete command.registration
  const previous = state.log.find(e => e.command.requestId === command.requestId)
  if (previous) {
    if (identify) for (const key of ['ticketNode','commit','integration','certification']) if(previous.command[key]) command[key]=previous.command[key]
    if (!isDeepStrictEqual(previous.command, command)) throw new Error('requestId was used for another command')
    if (reporting && previous.measurement!==previous.currentDigest) throw Error('原始凭据变化')
    if (reporting) {
      const run=snapshot(state).runs.find(r=>r.map===command.map)
      checkRegistration(expected,registration(run,previous))
      await recoverReceipt(state,run,previous,verify,identify)
    }
    return scheduled(state, command.revision + 1 === state.log.length && previous.version === state.head ? command : null)
  }
  if (command.revision !== state.log.length) throw new Error('revision conflict; read status before retrying')
  if (command.op==='progress' && [command.inputs?.modules,command.inputs?.unrelated].some(paths=>paths?.some?.(name=>!Object.hasOwn(state.inventory,name)))) {
    throw new Error('Unknown input module')
  }
  // Replay remains immutable. Recheck live receipts before allowing a
  // downstream action, even when the caller bypassed the panel.
  if (command.criterion && !(command.op==='counter' && command.action==='define') &&
      !(command.op==='progress' && ['waiting','blocked'].includes(command.state))) {
    const run=snapshot(state).runs.find(r=>r.map===command.map)
    if (run?.criteria.find(i=>i.id===command.criterion)?.dependsOn.length) {
      const current=(await scheduled(state)).runs.find(r=>r.map===command.map)
      if (current.criteria.find(i=>i.id===command.criterion).blockedBy.length) throw new Error('Resolve dependencies first')
    }
  }
  // Enforce confirmation on new writes without invalidating older history.
  if (command.op === 'revise') {
    if (command.head !== state.head) throw new Error('Missing or stale head; preview again')
    if (command.confirmed !== true) throw new Error('Preview and explicitly confirm changes first (confirmed: true)')
  }
  const runs=snapshot(state).runs
  const prior=runs.find(r=>r.map===command.map)
  if(prior && startsWork(command)){
    const folder=join(state.dir,revisionName(prior.events[0].revision))
    prior.registrations=await readRegistrations(state,prior,folder)
    if(pendingFor(prior,command.criterion,state.head).length) throw Error('实测待登记，仅原会话重试登记，禁止重新派发。')
    if(failureBudget(prior,command.criterion).exhausted) throw Error('连续失败，自动返工预算耗尽，请人工核查并提交复测结果。')
    const gaps=preflight(prior,prior.criteria.find(item=>item.id===command.criterion),state.head)
    if(gaps.length) throw Error(gaps.join('\n'))
  }
  if (reporting && prior && !prior.paused && command.head===state.head) {
    const duplicate=duplicateReport(state.log,prior,command)
    if (duplicate) {
      checkRegistration(expected,registration(prior,duplicate))
      if (duplicate.measurement!==duplicate.currentDigest) throw Error('原始凭据变化')
      await recoverReceipt(state,prior,duplicate,verify,identify)
      const result=await scheduled(state,duplicate===state.log.at(-1) ? duplicate.command : null)
      return {...result,registeredRequestId:duplicate.command.requestId}
    }
  }
  if (['revise','retire'].includes(command.op) && Object.values(prior?.execution ?? {}).some(isOccupied))
    throw Error('先暂停并由执行者确认停止，不能替在途任务签收。')
  if(checking){
    if(command.head!==state.head) throw Error('Missing or stale head')
    const entry=command.entry
    const condition=prior?.criteria.find(i=>i.id===entry?.criterion)?.plan?.conditions?.find(c=>c.id===entry.condition)
    const gap=confirmationGap(entry,condition?.checks.find(check=>check.id===entry.check)?.method)
    if(gap) throw Error('Missing preflight '+gap)
  } else if (identify) {
    if (command.head!==state.head) throw Error('Missing or stale head')
    // A stale integration can be re-measured without impersonating a new executor.
    if (command.op!=='progress' && prior?.execution?.[command.criterion]?.phase==='accepted') {
      const live=(await scheduled(state)).runs.find(r=>r.runId===prior.runId)
      if(live.criteria.find(i=>i.id===command.criterion)?.status!=='accepted')
        prior.criteria.find(i=>i.id===command.criterion).status='ready'
    }
    authorizeExecution(runs,prior,command)
    if (command.op==='evidence' && command.observation) {
      const live=(await scheduled(state)).runs.find(r=>r.runId===prior.runId)
      checkObservationBindings(live,command)
    }
    const accepted=priorAcceptance(state.log,prior,command)
    const stopping=prior.execution?.[command.criterion]?.phase==='stopPending' && command.state==='blocked'
    if(command.op==='progress'){
      const last=prior.events.findLast(e=>e.op==='progress' && e.criterion===command.criterion)
      if(command.sourceWorker && Boolean(last?.reverify)!==Boolean(command.reverify))
        throw Error('复验状态与排队记录不符。')
      if(command.reverify && ((!stopping && !accepted) || command.inputs || command.task))
        throw Error('隔离复验需要已有验收记录，不得替换实施输入。')
    }
    if (stopping) command.ticketNode=prior.events.find(e=>e.criterion===command.criterion && e.execution)?.ticketNode
    else command.ticketNode=await verifyExecutionTicket(state.root,prior,command,accepted?.at)
    if (command.state==='ready') command.commit=await integratedCommit(root)
    if(accepted && command.op==='progress' && !stopping){
      const integrated=await integratedCommit(state.root,accepted.integration)
      if(command.sourceWorker && await integratedCommit(root)!==integrated)
        throw Error('隔离复验必须使用当前集成版本。')
    }
    if (command.op!=='progress') {
      const receipt=prior.execution?.[command.criterion]
      if (!receipt?.commit) throw Error('缺少实施提交。')
      command.integration=await integratedCommit(state.root,receipt.commit)
      if (accepted && await integratedCommit(state.root,accepted.integration)!==command.integration)
        throw Error('复验期间集成版本变化。')
    }
  } else if (prior?.execution && (['progress','evidence'].includes(command.op) || command.op==='counter' && command.action!=='define')) throw Error('Missing verified session')
  if (command.op === 'revise' && prior?.criteria.some(item =>
      item.counters.some(c=>c.round || c.failureRevision || c.status==='failed') &&
      !command.criteria?.some(next=>next.id===item.id))) {
    throw Error('Retain failed criteria and their original IDs when revising')
  }
  // Planning notes remain valid. Never bind execution inputs or assign a task
  // before promotion, even on a waiting or blocked checkpoint.
  if (prior?.scope === 'stage' && command.op === 'progress' &&
      (command.state === 'running' || command.task !== undefined || command.inputs !== undefined || command.workerId !== undefined)) {
    throw new Error('Planning only: confirm workflow scope before assigning tasks or binding execution inputs')
  }
  const bindingWork = command.task !== undefined || command.inputs !== undefined || command.workerId !== undefined
  const assigned=prior?.criteria.find(item=>item.id===command.criterion)
  if (!identify && command.op==='progress' && ['running','waiting','blocked'].includes(assigned?.status) &&
      assigned.actor && assigned.actor!==command.actor) throw Error('Already running. Verify the current worktree assignment before taking over.')
  const explicitPlan = Array.isArray(command.criteria) ? command.criteria.some(item=>item?.plan) :
    prior?.criteria.some(item=>item.plan)
  const requireHead = bindingWork || (command.op==='progress' && ['running','ready'].includes(command.state) && prior?.head!==state.head) ||
    (explicitPlan && ['progress','create','resume'].includes(command.op))
  if (requireHead && command.head !== state.head) throw Error('Missing or stale head; refresh before execution')
  const repair = prior?.paused && command.op === 'revise' && (explicitPlan || prior.criteria.some(item=>item.plan))
  if (repair && (!preview || command.counterChanges || !command.criteria?.every(item=>item.plan)))
    throw Error('Map is paused. Preview a complete plan repair without counter changes.')
  if (command.workerId !== undefined && (command.op !== 'progress' || command.state !== (identify?'waiting':'running') ||
      !/^[a-f0-9]{64}$/.test(command.workerId) || !prior || prior.scope !== 'workflow')) throw new Error('Invalid worktree assignment')
  if (state.workerId && !identify) {
    const grant = prior?.events.findLast(e => e.criterion === command.criterion || ['pause','resume','revise'].includes(e.op))
    if (!grant || grant.workerId !== state.workerId || grant.actor !== command.actor || prior.paused ||
        grant.head !== state.head || command.head !== state.head) throw new Error('No current worktree assignment')
  }
  const entry = { format: currentFormat, previous: state.previous, command, version: state.head, at: new Date().toISOString() }
  const moved=prior&&prior.head!==state.head&&['progress','counter','evidence'].includes(command.op)&&prior.events.some(e=>e.inputs)
  if(moved)entry.basis={...capture(prior,state.inventory),approved:verified(state.log,prior)}
  if(prior&&['evidence','counter'].includes(command.op)&&command.result==='pass'){
    let line
    const value=await proofDigest(state.dir,prior.events[0].revision,command.proof,false,text=>{line=text})
    // Old unbound callers do not have a certification. Do not let them
    // relabel the same archived file as a fresh measurement after drift.
    if(!identify && typeof command.proof==='string' &&
        /^\.scratch\/mattskillsdeck-v6\//i.test(command.proof.trim().replaceAll('\\','/'))){
      if(!value || prior.events.some(e=>e.head!==state.head &&
          state.log[e.revision-1]?.measurement===value))
        throw Error('原始凭据缺失或属于旧版本，请重新取证。')
    }
    if(identify)command.certification=bindSource(state,prior,command,line,value)
    if(value){
      entry.measurement=value
      Object.defineProperty(entry,'currentDigest',{value})
    }
  }
  state.log.push(entry)
  const result = snapshot(state)
  if(command.inputs || moved){
    if(!moved)entry.basis=capture(result.runs.find(r=>r.map===command.map),state.inventory)
    const bytes=Buffer.byteLength(JSON.stringify(entry))
    if(bytes>maxCommandBytes)throw Error('Input mapping too large')
  }
  // Keep the earliest compatible on-disk format. Older hosts cannot replay
  // project controls on paused runs, so require a format boundary for them.
  const pausedControl = command.op === 'record' && result.runs.find(run => run.map === command.map).paused
  if (pausedControl && result.improvements.issues.some(issue => issue.revision === result.revision)) {
    throw new Error('Map is paused. Expected a valid project decision on an existing adoption')
  }
  const needsProofGate = result.runs.some(run => run.events.some(event => event.rejectedAtFormat === 5))
  entry.format = Math.max(state.log.at(-2)?.format ?? 1, checking ? 9 : entry.basis||entry.measurement||command.task ? 8 : pausedControl ? 6 : needsProofGate ? 5 : 4)
  let recordFailure
  try {
    if (!['pause','retire'].includes(command.op) && command.result !== 'fail' && (explicitPlan || bindingWork || !['waiting','blocked'].includes(command.state))) {
      const run = result.runs.find(item => item.map === command.map)
      const implementation = ['create','promote','revise','resume','progress','evidence'].includes(command.op) ||
        (command.op==='counter' && command.action!=='define') ||
        (command.op==='record' && command.section==='experiment' && command.entry?.type!=='plan')
      if (implementation && run.scope==='workflow' && result.improvements.entries.some(entry=>entry.status==='active')) {
        const planned = (await scheduled(state)).runs.find(r=>r.map===command.map)
        checkRegressions(planned.schedule,['create','revise'].includes(command.op))
      }
      const nodes = await checkRemoteTarget(state.root,run.target,run.createdAt,run.nodes,run,undefined,repair ? prior : undefined)
      if (!run.nodes) entry.nodes = nodes
    }
    if (reporting) {
      const folder=join(state.dir,revisionName(prior.events[0].revision))
      const intent=registration(prior,entry)
      checkRegistration(expected,intent)
      if (stageOnly) {
        if (verify) await verify()
        if (await identify()!==command.actor) throw Error('Execution session changed')
      }
      recordFailure=await prepareRegistration(folder,prior,intent,{directory,readLocal})
      if (stageOnly) return readFactory(root)
    }
    await append(state.dir, entry, state.inventory, state.size, async () => {

      if (command.certification && (await proofDigest(state.dir,prior.events[0].revision,command.proof)!==entry.measurement ||
          await integratedCommit(state.root)!==command.integration)) throw Error('集成版本或原始凭据变化。')
      if (verify) await verify()
      if (identify && await identify()!==command.actor) throw Error('Execution session changed')
      const current = await project(root)
      if (current.workerId !== state.workerId || (state.workerId && command.workerHead !== await fingerprint(state.workerRoot))) throw new Error('Changed worktree')
      if (command.op!=='pause' && await fingerprint(current.root)!==state.head) throw Error('Workspace changed while verifying plan')
      if (current.projectId !== state.projectId) throw new Error('Factory projectId changed')
    })
  } catch (error) {
    if (recordFailure) await recordFailure('append')
    if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(error.code) ||
        (await load(root)).log.length <= command.revision) throw error
    if (state.workerId) throw new Error('Concurrent worktree report, read status')
    return writeFactory(root, original, verify, identify)
  }
  if (reporting) {
    try {
      const fresh=await load(root)
      const saved=fresh.log[command.revision]
      if (!isDeepStrictEqual(saved,entry) || saved.measurement!==saved.currentDigest)
        throw Error('Registration readback mismatch')
      const current=fresh.log.length===command.revision+1 && fresh.head===command.head
      const view=await scheduled(fresh,current ? saved.command : null)
      const receipt=view.runs.find(r=>r.runId===prior.runId)?.registrations?.find(r=>r.requestId===command.requestId)
      if (receipt?.status!=='registered') throw Error('Registration not confirmed')
      return view
    } catch (error) {
      await recordFailure('readback')
      throw error
    }
  }
  if (['evidence', 'counter', 'revise', 'promote'].includes(command.op)) {
    const now = await fingerprint(state.root)
    if (now !== state.head) return readFactory(root)
  }
  return scheduled(state, command)
}

// Keep draft receipts separate from the business revision. A preview cannot
// advance a task, invalidate its version or act as an execution receipt.
export async function draftJournal(root,snapshot,run,source,command,verify) {
  const state=await project(root)
  const dir=join(state.dir,revisionName(run.events[0].revision),'drafts')
  const owner=hash(source)
  const events=[]
  let pending
  for (const name of await revisionsIn(dir)) {
    if (!await directory(join(dir,name))) throw Error('Missing draft journal entry')
    const {checksum,...entry}=JSON.parse(await readLocal(join(dir,name,'command.json'),4096))
    const e=entry.command
    if (hash(JSON.stringify(entry))!==checksum || e.runId!==run.runId || e.revision!==events.length)
      throw Error('草稿记录不完整，请核对原聊天。')
    if (e.action==='request') pending=e
    if (['filled','checked'].includes(e.action)) pending=null
    events.push(e)
  }
  if (command) {
    const {action,requestId}=command
    const close=['filled','checked'].includes(action)
    if (state.workerId || state.projectId!==command.projectId || snapshot.revision!==command.revision ||
        snapshot.head!==command.head || command.map!==run.map || command.runId!==run.runId ||
        !['preview','copy','request','filled','checked','requested'].includes(action) ||
        typeof requestId!=='string' || !/^[a-z0-9-]{1,80}$/i.test(requestId) || source.endsWith('/undefined'))
      throw Error('草稿身份或版本已变化。')
    if (action==='request' && (events.length>maxRevisions-3 ||
        events.some(e=>e.action==='request' && e.requestId===requestId))) {
      throw Error('草稿请求编号重复或记录空间不足，请核对。')
    }
    if (action==='requested' && events.at(-1)?.action!=='request') throw Error('重复回执')
    if (close || action==='requested') {
      if (pending?.source!==owner || pending?.requestId!==requestId) throw Error('请在原聊天核对草稿。')
    } else {
      if (pending || run.paused || run.status==='accepted' || run.head!==snapshot.head)
        throw Error('草稿待核对或运行已变化。')
      if (action!=='preview') {
        if (run.scope==='workflow') checkRegressions(run.schedule)
        await checkDispatchTarget(root,run)
      }
    }
    const e={op:'draft',action,requestId,source:owner,runId:run.runId,revision:events.length,
      version:snapshot.head,at:new Date().toISOString()}
    await append(dir,{command:e},null,events.length*1024,async()=>{
      await verify()
      if ((await revisionsIn(state.dir)).length!==snapshot.revision || await fingerprint(state.root)!==snapshot.head)
        throw Error('草稿核验期间运行变化。')
    })
    events.push(e)
    if (action==='request') pending=e
    if (close) pending=null
  }
  return {events:events.slice(-30).map(({action,at})=>({action,at})),
    pending:pending ? {mine:pending.source===owner,requestId:pending.requestId} : null}
}
