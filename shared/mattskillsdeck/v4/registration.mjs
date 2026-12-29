import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { normalizedText } from './observation.mjs'
import { isDeepStrictEqual } from 'node:util'
import { verificationSummary } from './acceptance-plan.mjs'

const hash = text => createHash('sha256').update(text).digest('hex')
const key = id => 'registration-' + hash(id)
const filename = 'intent.json'
const scope = ({runId,ticket,conditions,host}) => ({runId,ticket,conditions,host})

export function checkRegistration(expected,intent) {
  if (expected!==undefined && !isDeepStrictEqual(expected,scope(intent)))
    throw Error('登记目标或宿主不匹配')
}

// Host-only fields are always recomputed, even after an interrupted append.
function input({actor,execution,ticketNode,integration,certification,...request}) {
  return request
}

export function duplicateReport(log, run, command) {
  // A new request ID cannot reverse a verdict on the same sealed line.
  if (command.result==='fail') {
    // Compare references only. Never open a caller-supplied path.
    const line=proof=>posix.normalize(normalizedText(proof).split(/\s/,1)[0].replaceAll('\\','/')).replace(/:0+(?=\d)/,':')
    const target=typeof command.proof==='string' && line(command.proof)
    if (target && run.events.some(e=>e.certification && e.result==='pass' &&
        (line(e.proof)===target || e.observation?.checks.some(r=>typeof r.proof==='string' && line(r.proof)===target))))
      throw Error('登记结论与已封存的凭据冲突，请提供新的实测位置。')
  }
  const last=run.events.findLast(e=>e.criterion===command.criterion &&
    (e.op==='progress' || e.action==='repair' || e.result==='fail' ||
      e.op===command.op && e.kind===command.kind && e.caseId===command.caseId))
  if (!last?.execution || last.actor!==command.actor || last.head!==command.head) return
  const entry=log[last.revision-1]
  const {revision,requestId}=entry.command
  if (!run.events.some(e=>e.revision>last.revision && e.op==='revise') &&
      isDeepStrictEqual(input(entry.command),{...input(command),revision,requestId})) return entry
}

export function registration(run, entry) {
  const { command:c, measurement } = entry
  // Use the plan in force at the time of the report, including after revision.
  const plan=run.events.findLast(e=>e.revision<=c.revision && ['create','revise'].includes(e.op))
  const item=plan.criteria.find(i=>i.id===c.criterion)
  const conditions = item.plan?.conditions?.map(row=>row.id) ?? [item.id]
  const host = ['codex','dsh'].includes(c.kind) ? c.kind : c.actor.split('-')[0]
  return {
    projectId:c.projectId, map:run.map, runId:run.runId, ticket:verificationSummary(run,item).ticket,
    ticketNode:c.ticketNode, criterion:c.criterion, conditions, head:c.head, integration:c.integration,
    host, actor:c.actor, kind:c.kind ?? 'counter:'+c.caseId, result:c.result, proof:c.proof,
    requestId:c.requestId, digest:measurement ?? null, request:input(c), certification:c.certification ?? null
  }
}

async function readIntent(folder,name,{directory,readLocal}) {
  const path=join(folder,name)
  if (!await directory(path)) throw Error('Missing registration')
  const raw=await readLocal(join(path,filename),2*1024**2)
  const {intent,checksum}=JSON.parse(raw)
  if (name!==key(intent.requestId) || checksum!==hash(JSON.stringify(intent))) throw Error('Invalid registration')
  return intent
}

// A pause suspends retry until explicit resume. It grants no new actor
// or assignment. Changes to this criterion invalidate the intent. A passing review
// from the other signer is independent. Admission rechecks both sources.
function canRetry(run,{request,actor,certification},revision) {
  const partner=request.kind==='spec'?'quality':request.kind==='quality'?'spec':null
  const otherHost=request.kind==='codex'?'dsh':request.kind==='dsh'?'codex':null
  return revision>=request.revision && !run.events.some(e=>{
    if(e.revision<=request.revision || e.revision>revision || e.op==='record') return false
    if(e.op==='pause' || e.op==='resume') return false
    if(e.op==='revise') return e.affected.includes(request.criterion)
    if(e.criterion && e.criterion!==request.criterion) return false
    // Both host receipts may be staged before either append. Only commute
    // certified passes for the same signed work. Admission still checks proof.
    if(otherHost && request.op==='evidence' && request.result==='pass' &&
       e.op==='evidence' && e.kind===otherHost && e.result==='pass' && e.execution &&
       e.actor===actor && e.head===request.head && e.criterion===request.criterion &&
       certification?.binding && e.certification?.binding &&
       isDeepStrictEqual({...certification.binding,kind:otherHost},e.certification.binding)) return false
    return !(partner && e.op==='evidence' && e.kind===partner && e.result==='pass' &&
      e.execution && e.actor!==actor && e.head===request.head)
  })
}

function matches(run,saved,current) {
  const revision=current.request.revision
  return canRetry(run,saved,revision) &&
    isDeepStrictEqual({...saved,request:{...saved.request,revision}},current)
}

export async function hasRegistration(folder,intent,io) {
  return io.directory(join(folder,key(intent.requestId)))
}

export async function prepareRegistration(folder, run, intent, io) {
  if (!await io.directory(folder)) throw Error('Missing run directory')
  const name=key(intent.requestId)
  const path=join(folder,name)
  if (!await io.directory(path)) {
    const temp=join(folder,randomUUID()+'.tmp')
    await mkdir(temp,{mode:0o700})
    const data=JSON.stringify({intent,checksum:hash(JSON.stringify(intent))})
    await writeFile(join(temp,filename),data,{flag:'wx',mode:0o600,flush:true})
    // A nonempty directory cannot replace another writer's intent.
    try { await rename(temp,path) } catch (error) {
      if (!await io.directory(path)) throw error
    }
  }
  if (!matches(run,await readIntent(folder,name,io),intent)) throw Error('Conflicting registration requestId')
  // Keep attempt history separate from the immutable input. Never log a
  // host exception (it may include private session or repository data).
  return async step=>{
    if (!await io.directory(path)) throw Error('Missing registration')
    await mkdir(join(path,step+'-'+Date.now()+'-'+randomUUID()),{mode:0o700})
  }
}

export async function registrations(folder, run, log, io) {
  // A provisional create has no revision folder during regression preflight.
  if (!await io.directory(folder)) return []
  const names=(await readdir(folder)).filter(n=>/^registration-[a-f0-9]{64}$/.test(n))
  if (!names.length) return []
  const byRequest=new Map(log.map(entry=>[entry.command.requestId,entry]))
  const rows=[]
  for (const name of names) {
    const intent=await readIntent(folder,name,io)
    const {request,certification,...summary}=intent
    const checks=request.observation?.checks ?? []
    summary.findings=checks.flatMap(row=>row.findings ?? [])
    summary.loaded=checks.map(row=>row.loaded).filter(Boolean)
    const attempts=await readdir(join(folder,name))
    summary.failures=attempts.sort().flatMap(file=>{
      const match=/^(append|readback)-(\d{13})-[a-f0-9-]{36}$/.exec(file)
      return match ? [{step:match[1],at:new Date(Number(match[2])).toISOString()}] : []
    })
    const entry=byRequest.get(intent.requestId)
    if (!entry) {
      const live=canRetry(run,intent,log.length)
      if(live && intent.digest && await io.digest(intent.proof)!==intent.digest){
        rows.push({...summary,status:'invalidated',proofState:'missing-or-changed'})
        continue
      }
      rows.push(live && run.paused ? {...summary,status:'suspended'} :
        live ? {...summary,status:'pending',retry:{...request,revision:log.length,registration:scope(intent)}}
        : {...summary,status:'invalidated'})
      continue
    }
    let status='conflict'
    if (entry.command.execution && ['counter','evidence'].includes(entry.command.op) && entry.command.map===run.map && entry.command.criterion===intent.criterion &&
        matches(run,intent,registration(run,entry))) {
      status=entry.measurement && entry.currentDigest!==entry.measurement ? 'invalidated' : 'registered'
    }
    const proofState=!entry.measurement?'unverified':entry.measurement===entry.currentDigest?'intact':'missing-or-changed'
    rows.push({...summary,status,proofState,revision:entry.command.revision+1})
  }
  return rows
}
