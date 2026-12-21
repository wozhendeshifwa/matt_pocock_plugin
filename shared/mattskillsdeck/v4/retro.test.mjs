import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { factoryOperation } from './host.mjs'
import { readFactory, writeFactory } from './store.mjs'
import { currentFormat, runsFrom } from './run.mjs'
import { reviewImprovements } from './retro.mjs'

const criterion = { id: 'list', text: '待办可见', needs: ['test', 'codex', 'dsh'], dependsOn: [] }
const create = { op: 'create', title: '项目看板', strategy: 'standard', scope: 'workflow', mode: 'interactive', criteria: [criterion] }
const counter = { op: 'counter', criterion: 'list', caseId: 'flash', actor: 'tester' }
const define = { ...counter, action: 'define', input: '慢加载子票', expected: '首帧至末帧都不闪现' }
const failure = { ...counter, action: 'verify', actual: '首帧闪现', result: 'fail', proof: 'before.webm 100ms' }
const repair = { ...counter, action: 'repair', diagnosis: '任务数据迟到', fix: '等待返回后决定折叠' }
const pass = { ...counter, action: 'verify', actual: '无闪现', result: 'pass', proof: 'after.webm 0-800ms' }

function project(format = currentFormat) {
  const log = []
  const read = (head = 'v1') => ({ projectId: 'project', revision: log.length, head, runs: runsFrom(log, head) })
  function add(action, head = 'v1') {
    const command = { revision: log.length, requestId: 'r' + (log.length + 1), map: '11', head, ...action }
    log.push({ format, version: head, command, at: '2026-12-14T10:00:00.000Z' })
    return reviewImprovements(read(head))
  }
  add(create)
  return { add, read }
}

test('counterexample history shows verified failures, diagnosed rework, missing retests and recovery', () => {
  const { add } = project()
  assert.deepEqual(add(define), [])
  assert.deepEqual(add({ op: 'record', section: 'counter', entry: failure }), [])
  const [first] = add(failure)
  assert.equal(first.state, 'firstFailure')
  assert.match(first.action, /慢加载子票/)
  assert.match(first.action, /首帧至末帧都不闪现/)
  assert.equal(add(repair)[0].state, 'retest')
  assert.equal(add({ ...failure, proof: 'second.webm 60ms' })[0].state, 'failedAgain')
  add({ ...repair, fix: '首帧保持任务占位' })
  const cards = add(pass, 'v2')
  assert.equal(cards.length, 1)
  const [card] = cards
  assert.equal(card.id, first.id)
  assert.equal(card.map, '11')
  assert.equal(card.method, 'counter:flash')
  assert.equal(card.state, 'recovered')
  assert.equal(card.stale, false)
  assert.deepEqual(card.history.map(item => item.revision), [2, 4, 5, 6, 7, 8])
  assert.equal(card.history.at(-2).entry.fix, '首帧保持任务占位')
  assert.equal(card.history.at(-1).entry.proof, 'after.webm 0-800ms')
  assert.equal(card.effect, 'unadopted')
})

const report = (kind, result, proof, map = '11') => ({ op: 'evidence', kind, result, proof, actor: kind, criterion: 'list', map })

test('groups repeated failures by actual method and map, keeping outdated results separate from missing evidence', () => {
  const { add, read } = project()
  add(define)
  const original = report('test', 'fail', 'suite.log:101')
  add(original)
  const [duplicate] = add(original)
  assert.equal(duplicate.state, 'firstFailure')
  const [repeated] = add(report('test', 'fail', 'suite.log:140'))
  assert.equal(repeated.state, 'repeatedFailure')
  assert.match(repeated.action, /待办可见/)
  assert.match(repeated.action, /回归/)
  const [recovered] = add(report('test', 'pass', 'suite.log:211'))
  assert.equal(recovered.state, 'recovered')
  const [expired, native] = add(report('codex', 'fail', 'Codex 120ms 闪现'))
  assert.equal(expired.stale, true)
  assert.equal(native.stale, false)
  assert.match(native.action, /Codex.*原生/)
  add({ ...create, map: '12' })
  const cards = add(report('dsh', 'fail', 'DSH task folded', '12'))
  assert.deepEqual(cards.map(card => [card.map, card.method]), [['11', 'test'], ['11', 'codex'], ['12', 'dsh']])
  assert.match(cards[2].action, /DSH.*原生/)
  assert.ok(reviewImprovements(read('v2')).every(card => card.stale))
  const revised = add({ op: 'revise', confirmed: true, criteria: [{ ...criterion, text: '仅显示审核' }] })
  assert.ok(revised[1].stale)
  const changed = add(report('codex', 'fail', '新目标反例'))
  assert.equal(changed.filter(card => card.map === '11' && card.method === 'codex').length, 2)
  assert.match(changed.find(card => !card.stale && card.map === '11').action, /仅显示审核/)
})

const correction = { op: 'record', section: 'correction', actor: 'reviewer', entry: {
  criterion: 'list', method: 'codex', change: '先核对首帧再验收', proof: '会话 42 的纠正与录屏 0–0.5s',
} }

test('a human correction must cite a real criterion, method and observation before becoming a suggestion', () => {
  const { add } = project()
  add(define)
  for (const bad of [{ change: {} }, { proof: '待验证' }, { proof: '没有证据。' }, { proof: ' no   evidence！' },
    { proof: '等待评审' }, { proof: '审查中' }, { proof: 'awaiting spec review' }, { proof: 'review requested' },
    { criterion: 'missing' }, { method: 'counter:none' }]) {
    assert.deepEqual(add({ ...correction, entry: { ...correction.entry, ...bad } }), [])
  }
  const [first] = add(correction)
  assert.equal(first.state, 'missing')
  assert.match(first.action, /先核对首帧再验收/)
  const again = add({ ...correction, entry: { ...correction.entry, change: ' 先核对首帧再验收  ', proof: '回放 43' } })
  assert.equal(again.length, 1)
  assert.equal(again[0].id, first.id)
  assert.deepEqual(again[0].history.map(r => r.entry.proof), ['会话 42 的纠正与录屏 0–0.5s', '回放 43'])
  assert.equal(add(report('test', 'pass', 'other.log'))[0].state, 'missing')
  const [observed] = add(report('codex', 'pass', 'manual-check.webm 120ms'))
  assert.equal(observed.state, 'observedPass')
  assert.equal(observed.effect, 'unadopted')
})

const decision = (card, type) => ({ op: 'record', section: 'retro', entry: { type, suggestion: card.id } })
function verify(card, decisionId, evidenceId, application = '回放记录 #91 已按纠正逐帧对照') {
  return { op: 'record', section: 'retro', entry: {
    type: 'verify', suggestion: card.id, decisionId, evidenceId, application,
  } }
}

test('only a new same-method observation after adoption and a recorded application can substantiate a follow-up', () => {
  const { add, read } = project(2)
  const [card] = add(correction)
  const before = report('codex', 'pass', 'baseline.webm 100ms')
  add(before)
  const [adopted] = add(decision(card, 'adopt'))
  assert.equal(adopted.decision.requestId, 'r4')
  assert.equal(adopted.effect, 'pending')
  add(verify(card, 'r4', 'r3'))
  add(report('dsh', 'pass', 'wrong host'))
  add(verify(card, 'r4', 'r6'))
  assert.equal(add(before)[0].candidate, undefined)
  const [replay] = add(verify(card, 'r4', 'r8'))
  assert.equal(replay.effect, 'pending')
  assert.deepEqual(replay.checks, [])
  const [after] = add(report('codex', 'pass', 'trace.webm 80ms'))
  assert.equal(after.candidate.requestId, 'r10')
  assert.equal(after.effect, 'pending')
  for (const application of ['待验证', '未实际应用', 'not applied']) {
    assert.equal(add(verify(card, 'r4', 'r10', application))[0].effect, 'pending')
  }
  const [checked] = add(verify(card, 'r4', 'r10'))
  assert.equal(checked.effect, 'observedPass')
  assert.equal(checked.checks[0].evidence.proof, 'trace.webm 80ms')
  assert.equal(checked.candidate, undefined)
  assert.deepEqual(reviewImprovements(read())[0], checked)
  assert.equal(reviewImprovements(read('v2'))[0].effect, 'stale')
  const next = add(report('codex', 'fail', 'trace2.webm 200ms'))
  assert.equal(next.find(item => item.id === card.id).effect, 'stale')
  const failureId = next.find(item => item.id === card.id).candidate.requestId
  const failed = add(verify(card, 'r4', failureId)).find(item => item.id === card.id)
  assert.equal(failed.effect, 'observedFail')
  const rejected = add(decision(card, 'reject')).find(item => item.id === card.id)
  assert.equal(rejected.effect, 'rejected')
  assert.equal(rejected.checks.length, 2)
  assert.equal(rejected.decisions.length, 2)
  add(decision(card, 'adopt'))
  const reset = add(verify(card, 'r4', failureId)).find(item => item.id === card.id)
  assert.equal(reset.effect, 'pending')
  assert.equal(reset.checks.length, 2)
  assert.equal(reviewImprovements({ ...read(), projectId: 'other' }).find(item => item.id === 'other/11/2').decision, undefined)
})

test('repeating the correction reopens follow-up, and reusing a case after revision retires the prior decision', () => {
  const { add } = project(2)
  const [card] = add(correction)
  add(decision(card, 'adopt'))
  add(report('codex', 'pass', 'trace.webm 120ms'))
  assert.equal(add(verify(card, 'r3', 'r4'))[0].effect, 'observedPass')
  const [renewed] = add({ ...correction, entry: { ...correction.entry, proof: '会话 72 的新反馈' } })
  assert.equal(renewed.state, 'missing')
  assert.equal(renewed.effect, 'stale')
  assert.equal(renewed.candidate, undefined)
  assert.equal(add(verify(card, 'r3', 'r4'))[0].effect, 'stale')
  add({ op: 'revise', confirmed: true, criteria: [{ ...criterion, text: '仅审核条目可见' }] })
  const [old, fresh] = add(correction)
  assert.equal(old.retired, true)
  assert.equal(fresh.effect, 'unadopted')
})

test('the review links a recovered counterexample to the actual repair and manual intervention, including earlier failed attempts', () => {
  const { add } = project()
  add(define)
  const [original] = add(failure)
  add(decision(original, 'adopt'))
  add(repair)
  add({ ...failure, proof: 'trace-2.webm 100ms' })
  add({ ...repair, fix: '等待父任务状态' })
  add({ ...failure, proof: 'trace-3.webm 99ms' })
  const manual = { ...repair, diagnosis: '初始布局更新过早', fix: '等待独立任务分类', manualProof: '人工反馈 421' }
  const [pending, request] = add(manual)
  assert.equal(pending.state, 'retest')
  assert.equal(request.state, 'missing')
  const [fixed, corrected] = add(pass, 'v2')
  assert.equal(fixed.failures, 3)
  assert.equal(fixed.repairs, 3)
  assert.equal(fixed.action, original.action)
  assert.equal(fixed.lastRepair.entry.fix, '等待独立任务分类')
  assert.equal(fixed.candidate.entry.result, 'pass')
  assert.equal(corrected.history[1].entry.manualProof, '人工反馈 421')
  assert.equal(corrected.effect, 'unadopted')
  const [checked] = add(verify(original, 'r4', fixed.candidate.requestId), 'v2')
  assert.equal(checked.effect, 'observedPass')
})

test('durable follow-up survives host reads without changing acceptance or crossing project boundaries', async t => {
  async function localProject() {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'msd-retro-'))
    t.after(() => rm(root, { force: true, recursive: true }))
    async function add(action) {
      const { projectId, head, revision } = await readFactory(root)
      const command = { projectId, head, revision, requestId: 'r' + (revision + 1), map: '11', ...action }
      return action.op === 'evidence' ? writeFactory(root, command) : factoryOperation(root, true, command)
    }
    await add(create)
    await add(define)
    await add(correction)
    const read = async () => reviewImprovements(await factoryOperation(root, false))[0]
    return { root, read, add }
  }
  const a = await localProject()
  const b = await localProject()
  const card = await a.read()
  const adopt = decision(card, 'adopt')
  await a.add(adopt)
  await b.add(adopt)
  assert.equal((await b.read()).effect, 'unadopted')
  await a.add(report('codex', 'pass', 'first-frame.webm 80ms'))
  await a.add(verify(card, 'r4', 'r5'))
  assert.equal((await a.read()).effect, 'observedPass')
  assert.notEqual((await readFactory(a.root)).runs[0].status, 'accepted')
  await writeFile(join(a.root, 'app.js'), 'updated version')
  assert.equal((await a.read()).effect, 'stale')
  assert.equal((await b.read()).effect, 'unadopted')
})

test('an explicit absence of evidence cannot become a recovery or authorize a positive follow-up', () => {
  const { add } = project(1)
  const [failed] = add(report('test', 'fail', 'suite.log:111'))
  add(decision(failed, 'adopt'))
  const [unknown] = add(report('test', 'pass', '无'))
  assert.equal(unknown.state, 'missing')
  assert.equal(unknown.candidate, undefined)
  assert.equal(add(verify(failed, 'r3', 'r4'))[0].effect, 'pending')
  const [actual] = add(report('test', 'pass', 'suite.log:220'))
  assert.equal(actual.state, 'recovered')
  const [fresh] = add(verify(failed, 'r3', 'r6', 'no evidence'))
  assert.equal(fresh.effect, 'pending')
  assert.equal(add(verify(failed, 'r3', 'r6'))[0].effect, 'observedPass')
})

test('review after a confirmed expectation change uses the new input without rewriting prior failure history', () => {
  const { add } = project()
  add(define)
  add(failure)
  add({ op: 'revise', confirmed: true, criteria: [criterion], counterChanges: [
    { criterion: 'list', caseId: 'flash', input: '快速加载页面', expected: '标题可见' },
  ] })
  add(repair)
  const [old, fresh] = add({ ...failure, actual: '标题消失', proof: 'new.webm 0.1s' })
  assert.ok(old.retired)
  assert.match(old.action, /慢加载子票/)
  assert.match(fresh.action, /快速加载页面.*标题可见/)
  assert.equal(fresh.history[0].revision, 4)
})

test('a legacy placeholder for mandatory human intervention cannot make a later counterexample look recovered', () => {
  const { add, read } = project(1)
  add(define)
  const [original] = add(failure)
  add(decision(original, 'adopt'))
  add(repair)
  add({ ...failure, proof: 'trace-2.webm 100ms' })
  add(repair)
  add({ ...failure, proof: 'trace-3.webm 100ms' })
  add({ ...repair, manualProof: '没有证据。' })
  const cards = add(pass)
  assert.equal(cards.length, 1)
  assert.equal(cards[0].state, 'missing')
  assert.equal(cards[0].candidate, undefined)
  const [run] = read().runs
  assert.equal(run.status, 'blocked')
  assert.equal(run.criteria[0].counters[0].round, 2)
  assert.equal(run.criteria[0].counters[0].status, 'failed')
  assert.match(run.nextEn.join(' '), /human intervention.*trace-3/)
})

test('a legacy review by a later native witness cannot count as a successful correction', () => {
  const { add, read } = project(1)
  add({ ...correction, entry: { ...correction.entry, method: 'spec' } })
  add(report('test', 'pass', 'suite.log:123'))
  add({ ...report('spec', 'pass', 'spec.md:32'), actor: 'Witness' })
  add({ ...report('codex', 'pass', 'codex.webm:120ms'), actor: 'witness' })
  const [card] = add({ ...report('codex', 'pass', 'codex.webm:240ms'), actor: 'other' })
  assert.equal(card.state, 'missing')
  assert.equal(read().runs[0].events[3].unverified, true)
})
