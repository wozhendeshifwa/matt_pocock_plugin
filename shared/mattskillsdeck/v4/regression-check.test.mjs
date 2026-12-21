import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { createHash } from 'node:crypto'
import { observeWorker, executeRegression, readRegression, runRegressionPlan } from './regression-check.mjs'

async function setup(t) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'regression-'))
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
  assert.deepEqual(await executeRegression(r,options),{...first,recovered:true})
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
  const all = await runRegressionPlan([changed,next[1]],{...options,full:true})
  assert.deepEqual(all.map(x=>x.origin),['measured','measured'])
  assert.deepEqual(all.map(x=>x.status),full.map(x=>x.status))
  await rm(join(options.directory,'regressions',full[1].evidence.key+'.json'))
  assert.equal((await runRegressionPlan([next[1]],options))[0].origin,'measured')
})

test('deadline is recorded separately from mismatch',async t=>{
  const options = await setup(t)
  const result = await executeRegression(request('proof-base'),{...options,timeoutMs:1})
  assert.equal(result.outcome,'timeout')
  assert.equal(result.status,'blocked')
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

test('same request full runs have independent evidence; retry reads the same sealed round',async t=>{
  const options = await setup(t)
  const requests = [request('proof-base')]
  const [first] = await runRegressionPlan(requests,options)
  const [second] = await runRegressionPlan(requests,{...options,full:true})
  assert.notEqual(first.evidence.key,second.evidence.key)
  assert.ok(second.executionId)
  const original = await readRegression(first.evidence,options)
  const next = await readRegression(second.evidence,options)
  assert.notEqual(original.finished,next.finished)
  assert.equal(next.binding.id,original.binding.id)
  const [retry] = await runRegressionPlan(requests,{...options,full:true,executionId:second.executionId})
  assert.equal(retry.origin,'recovered')
  assert.deepEqual(retry.evidence,second.evidence)
  const [again] = await runRegressionPlan(requests,options)
  assert.equal(again.origin,'recovered')
  assert.deepEqual(again.evidence,first.evidence)
})

test('verified resource and counter changes drive actual incremental worker invocations',async t=>{
  const {verificationIndex} = await import('./improvement-version.mjs')
  const options = await setup(t)
  const runners = ['proof-base','proof-variants']
  const root = options.directory
  const files = ['shared.mjs','notes.md']
  for (const file of files) await writeFile(join(root,file),'v1')
  let previous
  async function compare(id, revision, expected) {
    const resources = Object.fromEntries(await Promise.all(files.map(async file =>
      [file,createHash('sha256').update(await readFile(join(root,file))).digest('hex')])))
    const checks = runners.map((runner,i)=>({...request(runner).check,host:'shared',criteria:['gate'],
      originals:[],sources:[{id:runner,revision:i?1:revision,criterion:'gate',method:'counter'}],
      scenario:runner,expected:'deny invalid',evidence:['report']}))
    const run = {map:'175',criteria:[{id:'gate',text:'audit gate',dependsOn:[]}]}
    verificationIndex({projectId:'project',head:id},run,checks,{gate:{modules:[files[0]],resources,config:{},inputDependencies:[]}},[])
    const requests = checks.map((check,i)=>({...request(check.runner,check.fingerprint),check,head:id,
      reuse:previous && {reason:'check previous result',evidence:previous[i].evidence}}))
    const incremental = await runRegressionPlan(requests,{...options,executionId:id})
    const full = await runRegressionPlan(requests,{...options,full:true,executionId:id})
    assert.deepEqual(incremental.map(x=>x.origin),expected)
    assert.deepEqual(full.map(x=>x.origin),['measured','measured'])
    for (const [i,row] of incremental.entries()) {
      const actual = await readRegression(row.evidence,options)
      const reference = await readRegression(full[i].evidence,options)
      assert.notEqual(row.evidence.key,full[i].evidence.key)
      assert.deepEqual(actual.results.map(x=>x.actual),reference.results.map(x=>x.actual))
    }
    previous=incremental
  }
  await compare('initial',1,['measured','measured'])
  await compare('counter',2,['measured','reused'])
  await writeFile(join(root,files[1]),'v2')
  await compare('unrelated',2,['reused','reused'])
  await writeFile(join(root,files[0]),'v2')
  await compare('shared',2,['measured','measured'])
  await rm(join(root,'regressions',previous[1].evidence.key+'.json'))
  await compare('missing',2,['reused','measured'])
})

test('legacy incomplete regressions block execution but only mismatch survives withdrawal as a defect',async t=>{
  const {directory}=await setup(t)
  const {readRecord}=await import('./application.mjs')
  const {applyGate}=await import('./acceptance-gate.mjs')
  const check={...request('proof-base').check,criteria:['c1']}
  for (const outcome of ['timeout','crash','partial','mismatch']) {
    const file=join(directory,outcome+'.json')
    const attempt={id:outcome,revision:1,status:'failed',application:{taskId:'task',check},
      receipt:{outcome,status:'failed',actual:outcome,evidence:{key:outcome}}}
    const record={...attempt,revision:2,history:[attempt]}
    const checksum=createHash('sha256').update(JSON.stringify(record)).digest('hex')
    const sealed=JSON.stringify({record,checksum})
    await writeFile(file,sealed)
    const restored=await readRecord(file,outcome)
    const mismatch=outcome==='mismatch'
    assert.equal(restored.history[0].receipt.status,mismatch?'failed':'blocked')
    const run={scope:'workflow',next:[],nextEn:[],criteria:[{id:'c1',dependsOn:[]}],
      schedule:{taskId:'task',decisions:[],requests:[{...restored,check}]}}
    applyGate(run,[restored])
    assert.equal(run.schedule.gate[0].status,mismatch?'rework':'blocked')
    run.schedule.requests=[]
    applyGate(run,[restored])
    assert.equal(run.schedule.gate[0].status,mismatch?'rework':'passed')
    assert.equal(await readFile(file,'utf8'),sealed)
  }
})
