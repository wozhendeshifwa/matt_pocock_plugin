import './github-read.fixture.mjs'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { factoryOperation } from './host.mjs'
import { reviewImprovements } from './retro.mjs'

// Use the path returned by the host. A fresh process for every report
// exercises restarts and the installed command-line contract.
test('resume a paused rehearsal, repair a counterexample and verify a correction across restarts', async t => {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'factory-flow-'))
  const cwd=join(base,'child-routing')
  await mkdir(cwd)
  const commit=()=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','fixture'],{cwd,windowsHide:true})
  execFileSync('git', ['init','-q'], {cwd:cwd, windowsHide:true})
  execFileSync('git', ['remote','add','origin','https://github.com/fixture-team/fixture-project.git'], {cwd:cwd, windowsHide:true})
  await writeFile(join(cwd,'.gitignore'),'.scratch/\n')
  execFileSync('git',['add','.gitignore'],{cwd,windowsHide:true})
  commit()
  t.after(() => rm(base, { force: true, recursive: true }))
  const initial = await factoryOperation(cwd, false)
  const map = '50'
  const cli = (verb, data) => JSON.parse(execFileSync(process.execPath, ['--import',new URL('./execution-host.fixture.mjs',import.meta.url).href,initial.cliPath, verb], {
    env:{...process.env,CODEX_THREAD_ID:['spec','quality'].includes(data?.kind)?data.kind:'executor',DSH_PROFILE:'',DSH_SESSION_ID:''},
    cwd, encoding: 'utf8', windowsHide: true, input: data && JSON.stringify(data), stdio: 'pipe',
  }))
  const command = action => {
    const { projectId, revision, head } = cli('status')
    return { projectId, revision, head, map, requestId: 'flow-' + revision, ...action }
  }
  const apply = action => cli('apply', command(action))
  const wait = async (revision, seconds, number = map) => JSON.parse((await promisify(execFile)(process.execPath,
    [initial.cliPath, 'wait', number, String(revision), String(seconds)], {
      cwd, windowsHide: true, timeout: 8000, encoding: 'utf8',
    })).stdout)
  const criterion = (id, dependsOn = []) => ({ id, text: id + ' is verified', needs: ['test'], dependsOn })
  await factoryOperation(cwd, true, command({
    op: 'create', target:{kind:'standalone',number:50,parent:null}, strategy: 'persistent', mode: 'interactive', scope: 'workflow', title: 'Release rehearsal',
    criteria: [criterion('ci'), criterion('preview'), criterion('integration', ['ci', 'preview'])],
  }))
  const actor = 'build-worker'
  for (const criterion of ['ci', 'integration']) {
    apply({ op: 'counter', action: 'define', criterion, caseId: 'wrong-head',
      input: 'Successful CI on the previous commit', expected: 'Ignore the stale CI result' })
  }
  const progressFor=(criterion,state)=>apply({op:'progress',criterion,state,note:'confirmed by current session'})
  progressFor('ci','running')
  const waiting = apply({ op: 'progress', actor, criterion: 'ci', state: 'waiting', note: 'Read CI job #7 after it exits' })
  assert.deepEqual(waiting.runs[0].available, ['preview'])
  const timeout = await wait(waiting.revision, 1)
  assert.equal(timeout.wake, 'timeout')
  assert.equal(timeout.runs[0].criteria[0].status, 'waiting')
  assert.equal(timeout.revision, waiting.revision)
  await assert.rejects(wait(waiting.revision, 0), /wait/)
  await assert.rejects(wait(waiting.revision, 121), /wait/)
  await assert.rejects(wait(waiting.revision, 1, '77'), /map/i)
  const waiter = wait(waiting.revision, 5)
  await delay(350)
  await factoryOperation(cwd, true, command({ op: 'pause' }))
  const paused = await waiter
  assert.equal(paused.wake, 'paused')
  assert.equal(paused.runs[0].paused, true)
  assert.equal(cli('status').revision, paused.revision)
  const progress = { op: 'progress', actor, criterion: 'ci', state: 'ready', note: 'Job #7 finished. Check log lines 1–12' }
  assert.throws(() => apply(progress), /paused|运行范围/i)
  await factoryOperation(cwd, true, command({ op: 'resume' }))
  const resumed = await wait(paused.revision, 2)
  assert.equal(resumed.wake, 'changed')
  assert.equal(resumed.runs[0].criteria[0].status, 'waiting')
  progressFor('ci','blocked')
  progressFor('ci','running')
  assert.equal(apply(progress).runs[0].criteria[0].status, 'ready')

  const check = { op: 'counter', criterion: 'preview', caseId: 'without-parent' }
  const record = (section, entry) => factoryOperation(cwd, true, command({ op: 'record', section, entry }))
  const panel = await factoryOperation(cwd, true, command({
    ...check, action: 'define', input: 'Child with absent parent', expected: 'Child remains visible',
  }))
  assert.equal(panel.runs[0].criteria[1].counters.length, 1)
  const verify = { ...check, action: 'verify', actor: 'ui-tester' }
  await assert.rejects(factoryOperation(cwd, true, command({ ...verify, result: 'pass' })), /Unsupported/)
  progressFor('preview','running')
  progressFor('preview','ready')
  const failed = apply({ ...verify, result: 'fail', actual: 'Child was hidden', proof: 'fixture-before.json#case-1' })
  assert.equal(failed.runs[0].status, 'rework')
  const correction = await record('correction', {
    criterion: 'preview', method: 'counter:without-parent', change: 'Retain independent rows', proof: 'fixture feedback #14',
  })
  const card = reviewImprovements(correction).find(item => item.action.includes('Retain independent rows'))
  assert.equal(card.effect, 'unadopted')
  const adopted = await record('retro', { type: 'adopt', suggestion: card.id })
  const decisionId = adopted.runs[0].records.at(-1).requestId
  await writeFile(join(cwd, 'change.txt'), 'Check the parent before hiding a child.\n')
  execFileSync('git',['add','change.txt'],{cwd,windowsHide:true})
  commit()
  const updated = cli('status')
  assert.notEqual(updated.head, failed.head)
  const repaired = apply({ ...check, action: 'repair', actor, diagnosis: 'Every child was hidden',
    fix: 'Check the parent first, as described in change.txt' })
  assert.equal(repaired.runs[0].criteria[1].counters[0].status, 'retest')
  const proof=(criterion,kind)=>'.scratch/mattskillsdeck-v6/0000000001.rev/'+criterion+'-'+kind+'.md:1'
  for(const name of ['preview','ci','integration']){
    for(const kind of ['counter','test','spec','quality']){
      const actual=kind==='counter' ? name==='preview'?'Independent child remains visible':name+' stale CI rejected':
        name+' '+kind+' observed missing parent and stale CI results on current revision'
      await writeFile(join(cwd,proof(name,kind).slice(0,-2)),actual)
    }
  }
  const submission=command({ ...verify, result:'pass', actual:'Independent child remains visible', proof:proof('preview','counter') })
  const staged=cli('apply',{...submission,stageOnly:true})
  assert.equal(staged.revision,submission.revision)
  const before=cli('status').runs[0]
  assert.equal(before.registrations.find(r=>r.result==='fail').status,'registered')
  const route=run=>run.schedule.steps.find(s=>s.criterion==='preview')
  assert.equal(route(before).action,'register')
  assert.ok(!before.available.includes('preview'))
  assert.throws(()=>progressFor('preview','running'),/待登记/)
  const suspended=await factoryOperation(cwd,true,command({op:'pause',requestId:'pause-registration'}))
  assert.equal(route(suspended.runs[0]).reason,'paused')
  assert.ok(!suspended.runs[0].registrations.find(r=>r.requestId===submission.requestId).retry)
  const file=join(cwd,submission.proof.slice(0,-2))
  await writeFile(file,'changed after staging')
  const invalid=(await factoryOperation(cwd,true,command({op:'resume'}))).runs[0]
  const lost=invalid.registrations.find(r=>r.requestId===submission.requestId)
  assert.deepEqual([lost.status,lost.proofState,lost.retry],['invalidated','missing-or-changed',undefined])
  assert.equal(route(invalid).reason,'registration-source')
  await writeFile(file,submission.actual)
  const resumedRun=(await factoryOperation(cwd,false)).runs[0]
  assert.deepEqual(route(resumedRun),route(before))
  const pending=resumedRun.registrations.find(r=>r.status==='pending')
  assert.equal(pending.kind,'counter:without-parent')
  assert.equal(before.criteria[1].counters[0].status,'retest')
  cli('apply',pending.retry)
  const result=cli('apply',pending.retry)
  assert.equal(result.revision,pending.retry.revision+1)
  assert.equal(result.runs[0].events.filter(e=>e.criterion==='preview'&&e.state==='running').length,1)
  assert.equal(route(result.runs[0]).action,'verify')
  assert.equal(result.runs[0].registrations.filter(r=>r.requestId===submission.requestId).length,1)
  const followed = await record('retro', {
    type: 'verify', suggestion: card.id, decisionId, evidenceId: result.runs[0].records.at(-1).requestId,
    application: 'Replayed the missing-parent case after change.txt',
  })
  assert.equal(reviewImprovements(followed).find(item => item.id === card.id).effect, 'observedPass')
  assert.notEqual(followed.runs[0].status, 'accepted')
  const verifyCriterion = criterion => {
    if (criterion !== 'preview') apply({ op: 'counter', action: 'verify', criterion, actor,
      caseId: 'wrong-head', actual: criterion+' stale CI rejected', proof:proof(criterion,'counter'), result: 'pass' })
    let state
    for (const kind of ['test', 'spec', 'quality']) {
      state = apply({ op: 'evidence', criterion, kind, actor: kind + '-reviewer', result: 'pass',
        proof:proof(criterion,kind) })
    }
    return state.runs[0]
  }
  assert.equal(verifyCriterion('ci').available.includes('integration'), false)
  assert.deepEqual(verifyCriterion('preview').available, ['integration'])
  progressFor('integration','running')
  progressFor('integration','ready')
  assert.equal(verifyCriterion('integration').status, 'accepted')
  assert.deepEqual(await factoryOperation(cwd, false), cli('status'))
  await writeFile(join(cwd, 'change.txt'), 'Unreviewed change.\n')
  const changed = cli('status').runs[0]
  assert.equal(changed.status, 'stale')
  assert.ok(changed.criteria.every(c => c.missing.includes('test')))
  assert.ok(changed.events.some(event => event.proof === 'fixture-before.json#case-1'))
})
