import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { inspect } from './workspace.mjs'

export async function readRecord(path,id) {
  const file = await inspect(path)
  if (!file) return
  if (!file.isFile() || file.nlink !== 1 || file.size > 8 * 1024 ** 2) throw new Error('Unsafe check receipt')
  const {record,checksum} = JSON.parse(await readFile(path,'utf8'))
  if (record.id !== id || createHash('sha256').update(JSON.stringify(record)).digest('hex') !== checksum) {
    throw new Error('Invalid check receipt')
  }
  // Old runners marked incomplete executions failed. Normalize only
  // after verifying the stored checksum, without rewriting history.
  for (const attempt of [record,...record.history??[]]) {
    const receipt=attempt.receipt
    if (attempt.status==='failed' && receipt?.evidence && receipt.outcome!=='mismatch') {
      attempt.status=receipt.status='blocked'
    }
  }
  return record
}

export async function applicationRecords(folder) {
  const directory = join(folder,'checks')
  const info = await inspect(directory)
  if (!info) return []
  if (!info.isDirectory()) throw new Error('Unsafe check directory')
  const records = []
  for (const name of (await readdir(directory)).sort()) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue
    const record = await readRecord(join(directory,name),name.slice(0,-5))
    if (!record?.application) continue
    for (const attempt of [...(record.history ?? []),record]) {
      if (!attempt.receipt?.evidence) continue
      const report = await import('./regression-check.mjs')
        .then(m=>m.readRegression(attempt.receipt.evidence,{directory})).catch(()=>null)
      const binding = report?.binding
      attempt.confirmed = binding?.id === attempt.id &&
        binding.fingerprint === attempt.application.fingerprint &&
        binding.task === attempt.application.taskId && binding.map === attempt.application.map &&
        binding.project === attempt.application.projectId && binding.runner === attempt.application.check.runner &&
        binding.check === attempt.application.check.id && binding.head === attempt.application.head &&
        binding.method === attempt.application.check.method &&
        isDeepStrictEqual(binding.sources,attempt.application.check.sources) &&
        report.outcome === attempt.receipt.outcome
    }
    records.push(record)
  }
  return records
}

// A task is one criterion in one run. A merged request can carry several
// origins. Keep them on the check, never multiply task counts by origins.
const key = (taskId,criterion) => JSON.stringify([taskId,criterion])
const sameRisk = (a,b) => ['method','scenario','expected','host','runner'].every(k => a[k] === b[k])
const verdict = status => status === 'passed' || status === 'failed'

function summarize(tasks) {
  const count = field => tasks.filter(row => row[field]).length
  const metrics = {}
  for (const field of ['applicable','scheduled','automatic','executed','unexecuted','verified','passed','failed','missing','invalidated','recurred','repaired']) {
    const denominator = field === 'recurred' ? count('comparable') : field === 'repaired' ? count('recurred') : tasks.length
    metrics[field] = {unit:'任务',count:count(field),denominator}
    if (!denominator) metrics[field].notice = '尚无数据'
  }
  return metrics
}

function taskSummary(rows) {
  const executed = rows.some(r => r.executed)
  const passed = rows.every(r => r.status === 'passed')
  const failed = rows.some(r => r.status === 'failed')
  const recurred = rows.some(r => r.recurred)
  const verified = failed || passed
  return {
    map:rows[0].map, criterion:rows[0].criterion, taskId:rows[0].taskId,
    applicable:true,automatic:rows.some(r=>r.automatic),scheduled:rows.some(r => r.scheduled),executed,unexecuted:!executed,
    verified,passed,failed,missing:rows.some(r => !verdict(r.status)),
    invalidated:rows.some(r => r.invalidated),recurred,repaired:recurred && passed,
    comparable:recurred || passed,
  }
}

function rollup(rows) {
  const grouped = new Map()
  for (const row of rows) {
    const id = key(row.taskId,row.criterion)
    if (!grouped.has(id)) grouped.set(id,[])
    grouped.get(id).push(row)
  }
  const tasks = [...grouped.values()].map(taskSummary)
  return {tasks,metrics:summarize(tasks)}
}

function trace(record,log) {
  const {application,revision,status,receipt,id,actor} = record
  const {check,...target} = application
  const entry = log[revision-1]
  const command = entry?.command
  if (!command || command.requestId !== target.commandId || command.op !== target.op ||
      command.projectId !== target.projectId || command.map !== target.map || entry.version !== target.head ||
      (command.op !== 'resume' && command.criterion !== target.criterion)) return []
  const row = command.op === 'counter' ? command : command.observation?.checks?.find(r=>r.id === id)
  const origin = receipt.evidence ? 'runner' : row ? 'observation' : 'dispatch'
  const supported = origin === 'runner' ? record.confirmed && ['passed','mismatch'].includes(receipt.outcome) :
    row && row.actual === receipt.actual && row.proof === receipt.proof &&
    row.result === (status === 'passed' ? 'pass' : 'fail') &&
    (command.op === 'counter' || (row.head === target.head && row.fingerprint === target.fingerprint))
  const measured = supported && verdict(status) && receipt.status === status && receipt.proof && receipt.actual
  // A failed desktop check without a comparable observation is not a recurrence.
  const comparable = measured && (status === 'passed' || !['review','native'].includes(check.stage) ||
    (receipt.input === check.scenario && receipt.trace?.input === check.scenario &&
    receipt.trace?.value && receipt.observed === receipt.trace.value && receipt.trace?.location === receipt.proof))
  // The initiating criterion owns the command. A verified fixed report
  // separately names every criterion covered by this single execution.
  const covered = record.confirmed && origin === 'runner' ? check.sources.map(s=>s.criterion) : [target.criterion]
  return {...target,id,actor,revision,status,receipt,origin,covered,measured:Boolean(measured),comparable:Boolean(comparable),
    checkId:check.id,method:check.method,scenario:check.scenario,expected:check.expected,
    runner:check.runner,host:check.host,sources:check.sources,originals:check.originals}
}

// Project a read-only index. Historical retro verification entries cannot
// manufacture a dispatch, an execution, or a result for a target task.
export function applicationReport(snapshot,records,log) {
  const history = records.flatMap(r => [...(r.history ?? []),r]).flatMap(r=>trace(r,log)).sort((a,b)=>a.revision-b.revision)
  const rows = []
  const sources = new Map(snapshot.improvements.entries.map(s=>[s.id,s]))
  for (const run of snapshot.runs) {
    for (const request of run.schedule.requests) {
      const {id,taskId,map,check,head,fingerprint} = request
      for (const origin of check.sources) {
        const source = sources.get(origin.id)
        const {criterion} = origin
        if (!source || (source.map === map && source.criterion === criterion)) continue
        const attempts = history.filter(a => a.taskId === taskId && a.map === map && a.covered.includes(criterion) &&
          a.sources.some(s => s.id === origin.id && s.criterion === criterion && s.method === origin.method) &&
          sameRisk(a,check) && a.revision > source.history[0].revision)
        // Reuse is authorized by the gate. Keep the original revision and
        // never turn that decision into a newly measured execution.
        const reuse = request.reuse
        const current = attempts.filter(a => (a.id === id && a.head === head ||
          reuse && reuse.current === head && reuse.id === a.id && reuse.head === a.head &&
          reuse.revision === a.revision && reuse.proof === a.receipt.proof) && a.fingerprint === fingerprint &&
          a.revision > origin.revision && a.sources.some(s=>s.id === origin.id && s.revision === origin.revision))
        const last = current.at(-1)
        const issue = run.schedule.gate?.find(g=>g.criterion === criterion)?.issues.find(i=>i.id === id || i.id.startsWith('source-'))
        const valid = last?.measured && request.status === last.status && (!issue || last.status === 'failed')
        const status = valid ? last.status : last ? 'blocked' : 'planned'
        rows.push({sourceId:origin.id,sourceMap:source.map,sourceCriterion:source.criterion,
          decisionRevision:origin.revision,taskId,map,criterion,id,head,fingerprint,
          checkId:check.id,runner:check.runner,method:check.method,host:check.host,
          scenario:check.scenario,expected:check.expected,originals:check.originals,
          scheduled:!!last,automatic:current.some(a=>a.origin !== 'observation'),executed:attempts.some(a=>a.measured),
          recurred:attempts.some(a=>a.comparable && a.status === 'failed'),
          invalidated:attempts.some(a=>verdict(a.status) && (!a.measured || !current.includes(a) || !verdict(status))),
          status,...(reuse && valid ? {reuse} : {}),revisions:attempts.map(a=>a.revision),revision:last?.revision})
      }
    }
  }
  const bySource = [...sources.keys()].map(sourceId=>{
    const selected = rows.filter(r=>r.sourceId === sourceId)
    return {sourceId,...rollup(selected)}
  })
  const groups = {}
  for (const runner of ['proof-base','proof-variants']) groups[runner] = rollup(rows.filter(r=>r.runner === runner))
  return {rows,history,bySource,groups,...rollup(rows),trend:{notice:'尚无数据',reason:'未建立可比的多轮基线'}}
}
