import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { createHash } from 'node:crypto'
import { observeWorker, executeRegression, readRegression, runRegressionPlan } from './regression-check.mjs'

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'regression-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return { directory }
}
const request = (runner, version = 'v1') => ({
  id: runner + version, taskId: 'task', head:'head', projectId:'project', map:'175', criterion:'c1',
  version, fingerprint:version, check:{ id:runner, runner, method:'counter', stage:'regression',
    fingerprint:version, sources:[{id:'entry',revision:2,action:'private data'}] }
})

test('fixed runners actually replay the isolated gate and DSH lifetime', async t => {
  const options = await setup(t)
  for (const [runner, count] of [['proof-base',11],['proof-variants',4],['host-disposal',3]]) {
    const response = await executeRegression(request(runner), options)
    assert.equal(response.status,'passed',JSON.stringify(response))
    const report = await readRegression(response.evidence, options)
    assert.equal(report.results.length, count)
    assert.ok(report.results.every(row => row.steps.length && row.passed))
    assert.ok(!JSON.stringify(report).includes('private data'))
  }
})

test('recover by identity, preserve old receipts, reject corrupt evidence and untrusted methods', async t => {
  const options = await setup(t)
  const r = request('proof-base')
  const [first,other] = await Promise.all([executeRegression(r, options),executeRegression(r, options)])
  assert.equal(first.status,'passed')
  assert.deepEqual(first,other)
  assert.deepEqual(await executeRegression(r,options),first)
  assert.equal((await executeRegression({...r,head:'stale'},options)).status,'blocked')
  assert.equal((await executeRegression(request('arbitrary'),options)).status,'pending')
  const file = join(options.directory,'regressions',first.evidence.key+'.json')
  await writeFile(file, '{}')
  await assert.rejects(readRegression(first.evidence,options))
  assert.equal((await executeRegression(r,options)).status,'blocked')
})

test('controlled faulty gate is detected; a repaired replay has independent observations',async()=>{
  const { groups,measure } = await import('./regression-cases.mjs')
  const { runsFrom } = await import('./run.mjs')
  const fixture = groups['proof-base'][0]
  const faulty = (events,head) => runsFrom(events.map(e=>e.command.kind==='dsh'
    ? {...e,command:{...e.command,proof:'运行本地回归，12 条通过'}}:e),head)
  const before = await measure('proof-base',fixture,faulty)
  const after = await measure('proof-base',fixture)
  assert.equal(before.actual.unlocked,true)
  assert.equal(before.passed,false)
  assert.equal(after.actual.unlocked,false)
  assert.equal(after.passed,true)
})

test('incremental selection deduplicates and references only readable, matching results',async t=>{
  const options = await setup(t)
  const fresh = [request('proof-base'),request('proof-variants')]
  const full = await runRegressionPlan([...fresh,...fresh], options)
  assert.equal(full.length,2)
  const next = fresh.map((r,i)=>({...r,id:'next'+i,reuse:{evidence:full[i].evidence,reason:'unchanged'}}))
  const reuse = await runRegressionPlan(next,options)
  assert.deepEqual(reuse.map(x=>x.origin),['reused','reused'])
  assert.deepEqual(reuse.map(x=>x.evidence),full.map(x=>x.evidence))
  const changed = {...request('proof-base','v2'),reuse:next[0].reuse}
  assert.deepEqual((await runRegressionPlan([changed,next[1]],options)).map(x=>x.origin),['measured','reused'])
  const all = await runRegressionPlan([changed,next[1]].map((r,i)=>({...r,id:'full'+i})),{...options,full:true})
  assert.deepEqual(all.map(x=>x.origin),['measured','measured'])
  assert.deepEqual(all.map(x=>x.status),full.map(x=>x.status))
  await rm(join(options.directory,'regressions',full[1].evidence.key+'.json'))
  assert.equal((await runRegressionPlan([next[1]],options))[0].origin,'measured')
})

test('deadline is recorded separately from mismatch',async t=>{
  const options = await setup(t)
  const result = await executeRegression(request('proof-base'),{...options,timeoutMs:1})
  assert.equal(result.outcome,'timeout')
  assert.equal((await readRegression(result.evidence,options)).outcome,'timeout')
})

test('worker exit before the final case is distinct from a crash',async()=>{
  for (const [code,expected] of [[0,'partial'],[1,'crash']]) {
    const worker = new Worker(new URL('data:text/javascript,process.exit('+code+')'))
    const report = {binding:{runner:'proof-base'},results:[]}
    assert.equal(await observeWorker(worker,report,async()=>{},5000),expected)
  }
})

test('replay resumes after the last sealed case, retaining prior observations',async t=>{
  const options = await setup(t)
  const input = request('proof-base')
  const first = await executeRegression(input,options)
  const path = join(options.directory,'regressions',first.evidence.key+'.json')
  const {report} = JSON.parse(await readFile(path,'utf8'))
  report.results.length = 4
  delete report.finished
  delete report.outcome
  const digest = createHash('sha256').update(JSON.stringify(report)).digest('hex')
  await writeFile(path,JSON.stringify({report,digest}))
  const resumed = await executeRegression(input,options)
  assert.equal(resumed.status,'passed')
  const updated = await readRegression(resumed.evidence,options)
  assert.equal(updated.results.length,11)
  assert.deepEqual(updated.results.slice(0,4),report.results)
})
