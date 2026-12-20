import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rename, unlink, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import { isDeepStrictEqual } from 'node:util'
import { groups } from './regression-cases.mjs'

const digest = data => createHash('sha256').update(data).digest('hex')
const failure = reason => ({ status:'blocked', actual:reason })
const inFlight = new Map()
// Stable request identity remains traceable across distinct verification rounds.
const keyOf = r => digest(JSON.stringify([r.projectId,r.taskId,r.id,...(r.execution ? [r.execution] : [])]))
const binding = r => JSON.parse(JSON.stringify({
  execution:r.execution, id:r.id, task:r.taskId, project:r.projectId, map:r.map, head:r.head, version:r.version,
  criterion:r.criterion, check:r.check.id, fingerprint:r.fingerprint, method:r.check.method,
  runner:r.check.runner, round:r.round ?? 0,
  sources:(r.check.sources ?? []).map(({id,revision,criterion,method})=>({id,revision,criterion,method})),
}))

async function folder(directory) {
  const path = join(await realpath(directory),'regressions')
  await mkdir(path,{recursive:true})
  if (await realpath(path) !== resolve(path)) throw new Error('Unsafe evidence directory')
  return path
}

async function snapshot(path, value, exclusive = false) {
  const text = JSON.stringify(value)
  const temp = path + '.' + randomUUID()
  if (exclusive) await mkdir(temp)
  await writeFile(exclusive ? join(temp,'pid') : temp,text,{flag:'wx',mode:0o600,flush:true})
  try {
    await rename(temp,path)
  } finally {
    if (exclusive) await rm(temp,{recursive:true,force:true})
    else await unlink(temp).catch(()=>{})
  }

}

async function load(path) {
  try { return JSON.parse(await readFile(path,'utf8')) }
  catch (e) { if (e.code !== 'ENOENT') throw e }
}

async function reportAt(path) {
  const sealed = await load(path)
  if (!sealed) return
  if (!sealed.report || sealed.digest!==digest(JSON.stringify(sealed.report))) throw new Error('Unreadable evidence')
  return sealed.report
}

export async function readRegression(evidence,{directory}) {
  if (!/^[a-f0-9]{64}$/.test(evidence.key)) throw new Error('Invalid evidence id')
  const file = join(await folder(directory),evidence.key+'.json')
  if (await realpath(file)!==resolve(file)) throw new Error('Unsafe evidence path')
  const data = JSON.stringify(await reportAt(file))
  if (digest(data)!==evidence.digest) throw new Error('Evidence mismatch')
  return JSON.parse(data)
}

function summarize(report,key,hash) {
  const {results,outcome} = report
  const total = groups[report.binding.runner].length
  const passed = results.filter(r=>r.passed).length
  const evidence = {key,digest:hash}
  return {status:outcome==='passed'?'passed':outcome==='mismatch'?'failed':'blocked',outcome,evidence,
    actual:report.binding.runner+' '+outcome+' '+passed+'/'+total,
    proof:'regressions/'+key+'.json sha256 '+hash,
    measured:results.length,passed,total,missing:total-results.length}
}

// Only the fixed worker and a symbolic method cross the execution boundary.
async function collect(report, checkpoint, timeoutMs) {
  const runner = report.binding.runner
  const worker = new Worker(new URL('./regression-worker.mjs',import.meta.url), {
    execArgv:[], workerData:{runner,offset:report.results.length},
  })
  return observeWorker(worker,report,checkpoint,timeoutMs)
}

// The collector only classifies observations. It cannot write factory receipts.
export async function observeWorker(worker,report,checkpoint,timeoutMs) {
  const runner = report.binding.runner
  let writes = Promise.resolve(), timer
  const outcome = await new Promise(resolve => {
    timer = setTimeout(()=>resolve('timeout'),timeoutMs)
    worker.on('message',row=>{
      writes = writes.then(async()=>{
        if (groups[runner][report.results.length]?.id!==row.id) throw new Error('Unexpected order')
        report.results.push({...row,ordinal:report.results.length+1})
        await checkpoint()
      })
      writes.catch(()=>resolve('write-error'))
    })
    worker.once('error',()=>resolve('crash'))
    worker.once('exit',code=>resolve(code?'crash':'complete'))
  })
  clearTimeout(timer)
  await worker.terminate()
  await writes
  if (outcome!=='complete') return outcome
  if (report.results.length!==groups[runner].length) return 'partial'
  return report.results.every(row=>row.passed)?'passed':'mismatch'
}

async function execute(request,{directory,timeoutMs=15000}) {
  const key = keyOf(request)
  const dir = await folder(directory)
  const path = join(dir,key+'.json')
  const lock = path+'.owner'
  const bindingData = binding(request)
  // A dead owner is superseded by a new immutable claim, never by deleting
  // someone else's lock. A live writer may still be between checkpoints.
  for (let generation=0; ; generation++) {
    const claim = lock+generation
    const report = await reportAt(path)
    if (report) {
      if (!isDeepStrictEqual(bindingData,report.binding)) return failure('request-conflict')
      if (report.outcome) {
        return {...summarize(report,key,digest(JSON.stringify(report))),recovered:true}
      }
    }
    try { await snapshot(claim,{pid:process.pid},true) }
    catch (error) {
      if (!['EPERM','EEXIST','ENOTEMPTY'].includes(error.code)) throw error
      const owner = await load(join(claim,'pid'))
      if (!owner) throw error
      if (owner?.pid) {
        try { process.kill(owner.pid,0) }
        catch (e) { if (e.code==='ESRCH') continue; throw e }
        return {status:'pending',actual:'running'}
      }
      continue
    }
    try {
      const previous = await reportAt(path)
      if (previous && !isDeepStrictEqual(bindingData,previous.binding)) return failure('request-conflict')
      const current = previous ?? {binding:bindingData,results:[],started:new Date().toISOString(),
        environment:{node:process.version,platform:process.platform,arch:process.arch}}
      const save = ()=>snapshot(path,{report:current,digest:digest(JSON.stringify(current))})
      const recovered = Boolean(current.outcome)
      if (!current.outcome) {
        await save()
        current.outcome = await collect(current,save,timeoutMs)
        current.finished = new Date().toISOString()
        await save()
      }
      const hash = digest(JSON.stringify(current))

      return {...summarize(current,key,hash),recovered}
    } finally {
      await snapshot(join(claim,'pid'),{released:true})
    }
  }
}

export async function executeRegression(request,options) {
  if (typeof request.check.runner!=='string' || !Object.hasOwn(groups,request.check.runner)) return {status:'pending',actual:'no fixed regression method'}
  if (request.check.stage!=='regression' || request.check.method!=='counter') return failure('unexpected-method')
  if (!request.id || !request.taskId || !request.projectId || !request.fingerprint ||
      request.fingerprint!==request.check.fingerprint) return failure('invalid-input')
  request = structuredClone(request)
  const key = JSON.stringify([options.directory,keyOf(request)])
  const previous = inFlight.get(key)
  if (previous) return isDeepStrictEqual(previous.binding,binding(request)) ? previous.promise : failure('request-conflict')
  const promise = execute(request,options).catch(()=>failure('unreadable')).finally(()=>inFlight.delete(key))
  inFlight.set(key,{binding:binding(request),promise})
  return promise
}

// Selection is supplied by the impact decision, never by a historical record.
// Lost evidence falls through to a fresh request with a new execution id.
export async function runRegressionPlan(requests, options) {
  // Callers can persist executionId before dispatch to resume interrupted full
  // rounds. A new explicit full run never aliases a normal stable request.
  const executionId = options.executionId ?? (options.full ? randomUUID() : undefined)
  if (executionId !== undefined && (typeof executionId !== 'string' || !executionId.trim())) {
    throw new Error('Invalid execution id')
  }
  const unique = new Map()
  for (const r of requests) {
    const key = JSON.stringify([r.projectId,r.taskId,r.check.id,r.fingerprint])
    const item = unique.get(key)
    if (!item) unique.set(key,structuredClone(r))
    else {
      const sources = item.check.sources ??= []
      for (const s of r.check.sources ?? []) {
        if (!sources.some(x=>isDeepStrictEqual(x,s))) sources.push(s)
      }
      if (!isDeepStrictEqual(item.reuse,r.reuse)) delete item.reuse
    }
  }
  const results = []
  for (const r of unique.values()) {
    if (executionId) r.execution = {id:executionId,full:Boolean(options.full)}
    if (!options.full && r.reuse?.reason?.trim()) {
      const {evidence,reason} = r.reuse
      const previous = await readRegression(evidence,options).catch(()=>null)
      const current = binding(r)
      if (previous?.outcome==='passed' && ['project','map','task','check','fingerprint','runner','method','sources']
        .every(k=>isDeepStrictEqual(previous.binding[k],current[k]))) {
        results.push({executionId,origin:'reused',status:'passed',reason,evidence,original:previous.binding,finished:previous.finished})
        continue
      }
    }
    const result = await executeRegression(r,options)
    results.push({...result,executionId,origin:result.recovered?'recovered':result.evidence?'measured':result.status})
  }
  return results
}

// Serialize publication separately from measurement. Identical callers may
// share a worker promise, but only one may replace the application record.
export async function publishCheck(directory,id,publish) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid request id')
  const dir = await realpath(directory)
  const deadline = Date.now()+5000
  for (let generation=0; ; generation++) {
    const claim = join(dir,id+'.publish'+generation)
    try { await snapshot(claim,{pid:process.pid},true) }
    catch (error) {
      if (!['EPERM','EEXIST','ENOTEMPTY'].includes(error.code)) throw error
      // Never discard a newer command because an earlier writer is still
      // committing. Wait only for publication, never for the worker.
      for (;;) {
        const owner = await load(join(claim,'pid'))
        if (await load(join(claim,'released'))) break
        if (!Number.isSafeInteger(owner?.pid) || owner.pid<=0) throw error
        try { process.kill(owner.pid,0) }
        catch (e) { if (e.code==='ESRCH') break; throw e }
        if (Date.now()>=deadline) throw new Error('Regression publication busy; read status before retrying')
        await delay(10)
      }
      continue
    }
    try { return await publish() }
    finally { await snapshot(join(claim,'released'),true) }
  }
}
