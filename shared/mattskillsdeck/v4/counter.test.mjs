import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFactory, writeFactory } from './store.mjs'
import { factoryOperation } from './host.mjs'

const ui = { id: 'ui', text: '待办可见', needs: ['test'], dependsOn: [] }
async function project(t, criteria = [ui]) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'msd-counter-'))
  execFileSync('git', ['init','-q'], {cwd:root, windowsHide:true})
  execFileSync('git', ['remote','add','origin','https://github.com/fixture-team/fixture-project.git'], {cwd:root, windowsHide:true})
  t.after(() => rm(root, { force: true, recursive: true }))
  const read = () => readFactory(root)
  async function apply(action) {
    const { projectId, revision, head } = await read()
    const snapshot = await writeFactory(root, { projectId, revision, head, requestId: randomUUID(), map: '23', ...action })
    return snapshot.runs[0]
  }
  await apply({ op: 'create', title: '项目看板', strategy: 'standard', scope: 'workflow', mode: 'interactive', criteria })
  return { apply, read, root }
}

test('changing required hosts lists exactly the new checks even while paused', async t => {
  const { apply } = await project(t, [{ ...ui, needs: ['test', 'codex'] }])
  await apply({ op: 'pause' })
  const revised = await apply({ op: 'revise', confirmed: true, criteria: [{ ...ui, needs: ['test', 'dsh'] }] })
  assert.equal(revised.status, 'paused')
  assert.deepEqual(revised.criteria[0].missing, ['test', 'dsh', 'spec', 'quality', 'counter'])
})

const counter = { op: 'counter', criterion: 'ui', caseId: 'flash' }
const define = { ...counter, action: 'define', input: '慢加载已完成的子票', expected: '第一帧到最后一帧均不闪现' }
const report = (kind, criterion = 'ui') => ({ op: 'evidence', kind, result: 'pass', actor: kind, criterion, proof: kind + '.log:23 回归成功' })

test('defining a counterexample adds a visible gate that generic reports cannot satisfy', async t => {
  const { apply, read } = await project(t)
  const planned = await apply(define)
  assert.equal(planned.status, 'prepared')
  assert.deepEqual(planned.criteria[0].missing, ['test', 'spec', 'quality', 'counter:flash'])
  const [record] = planned.records
  assert.equal(record.op, 'counter')
  assert.equal(record.section, 'counter')
  assert.equal(record.criterion, 'ui')
  assert.equal(record.head, planned.head)
  assert.equal(record.entry.input, define.input)
  assert.equal(record.entry.expected, define.expected)
  await assert.rejects(apply(define), /duplicate/i)
  await assert.rejects(apply({ ...define, caseId: 'other', expected: '' }), /expected/)
  await assert.rejects(apply({ ...define, caseId: 'other', head: 'old' }), /head/)
  await apply({ op: 'record', section: 'counter', entry: { caseId: 'flash', action: 'verify', result: 'pass' } })
  await apply(report('test'))
  await assert.rejects(apply(report('spec')), /counter/i)
  const { runs: [run] } = await read()
  assert.equal(run.criteria[0].counters[0].status, 'pending')
  assert.match(run.next.join(' '), /flash/)
  assert.notEqual(run.status, 'accepted')
})

const verify = { ...counter, action: 'verify', actor: 'tester', result: 'pass', actual: '全程子票未出现', proof: 'clip-after.webm 0–800 ms' }
const failure = { ...verify, result: 'fail', actual: '展开时先出现再消失', proof: 'clip.webm 120 ms' }
const ship = { ...ui, id: 'ship', dependsOn: ['ui'] }
const other = { ...ui, id: 'other' }

async function accept(apply, id = 'ui') {
  if (id !== 'ui') {
    await apply({ ...define, criterion: id })
    await apply({ ...verify, criterion: id })
  }
  await apply(report('test', id))
  await apply(report('spec', id))
  return apply(report('quality', id))
}

test('a witnessed counterexample reopens accepted work and its dependents, preserving other evidence', async t => {
  const { apply, read, root } = await project(t, [ui, ship, other])
  await apply(define)
  for (const bad of [{ head: undefined }, { actor: '' }, { actual: ' ' }, { proof: '通过' },
    { result: 'unknown' }, { caseId: 'unknown' }, { input: 'changed' }]) {
    const action = { ...verify, ...bad }
    if (bad.head === undefined && Object.hasOwn(bad, 'head')) {
      const { projectId, revision } = await read()
      await assert.rejects(writeFactory(root, { ...verify, projectId, revision, requestId: randomUUID(), map: '23' }), /head/)
    } else await assert.rejects(apply(action))
  }
  await apply(verify)
  await apply(report('test'))
  await assert.rejects(apply({ ...report('quality'), actor: 'TESTER' }), /independent/)
  await apply(report('spec'))
  await apply(report('quality'))
  await accept(apply, ship.id)
  assert.equal((await accept(apply, other.id)).status, 'accepted')
  const failed = await apply(failure)
  assert.equal(failed.status, 'rework')
  assert.deepEqual(failed.criteria.map(item => item.status), ['rework', 'blocked', 'accepted'])
  assert.deepEqual(failed.criteria[0].missing, ['test', 'spec', 'quality', 'counter:flash'])
  assert.match(failed.next.join(' '), /clip.webm/)
  assert.equal(failed.records.at(-1).entry.actual, failure.actual)
  assert.equal(failed.records.at(-1).entry.round, 0)
  assert.equal(failed.records.at(-1).actor, failure.actor)
  await assert.rejects(apply(verify), /repair/i)
  await assert.rejects(apply(report('test')), /repair/i)
  assert.deepEqual((await read()).runs[0], failed)
})

const repair = { ...counter, action: 'repair', actor: 'fixer',
  diagnosis: '任务数据迟于第一帧返回，默认展开', fix: '只在任务数据就绪后决定初始折叠' }

test('a failed check needs a diagnosed repair, a current retest and fresh independent review', async t => {
  const { apply, root, read } = await project(t)
  await apply(define)
  await assert.rejects(apply(repair), /fail/i)
  const failed = await apply(failure)
  const version = failed.head
  await writeFile(join(root, 'ui.js'), 'fixed')
  await assert.rejects(apply(verify), /repair/i)
  for (const bad of [{ head: version }, { diagnosis: '' }, { fix: 'todo' }, { manualProof: 'fake' }]) {
    await assert.rejects(apply({ ...repair, ...bad }))
  }
  const fixed = await apply(repair)
  assert.equal(fixed.records.at(-1).entry.failureRevision, failed.records.at(-1).revision)
  assert.equal(fixed.records.at(-1).entry.diagnosis, repair.diagnosis)
  assert.equal(fixed.records.at(-1).entry.fix, repair.fix)
  assert.equal(fixed.criteria[0].counters[0].status, 'retest')
  assert.match(fixed.next.join(' '), /复测.*flash/)
  await assert.rejects(apply(repair), /fail/i)
  await apply(report('test'))
  await assert.rejects(apply(report('spec')), /counter/i)
  await assert.rejects(apply({ ...verify, head: version }), /head/)
  const retested = await apply(verify)
  assert.equal(retested.records.at(-1).entry.failureRevision, failed.records.at(-1).revision)
  assert.notEqual(retested.records.at(-1).head, version)
  assert.equal(retested.records.at(-1).entry.round, 1)
  await assert.rejects(apply({ ...report('quality'), actor: 'Fixer' }), /independent/)
  await apply(report('spec'))
  const accepted = await apply(report('quality'))
  assert.equal(accepted.status, 'accepted')
  assert.deepEqual((await read()).runs[0], accepted)
  await writeFile(join(root, 'ui.js'), 'new change')
  const stale = (await read()).runs[0]
  assert.equal(stale.status, 'stale')
  assert.equal(stale.criteria[0].counters[0].status, 'pending')
  assert.ok(stale.criteria[0].missing.includes('counter:flash'))
  assert.deepEqual(stale.records, accepted.records)
})

test('a third failure blocks automatic work without consuming an unrelated task or granting a manual pass', async t => {
  const { apply, read } = await project(t, [ui, other])
  await apply(define)
  await apply(failure)
  for (const round of [1, 2]) {
    const fixed = await apply({ ...repair, diagnosis: repair.diagnosis + ' #' + round })
    assert.equal(fixed.records.at(-1).entry.round, round)
    await apply(failure)
  }
  const manual = { ...repair, actor: 'operator', manualProof: '人工核查工单 29 日志和逐帧对照，修正首帧条件' }
  const exhausted = (await read()).runs[0]
  assert.deepEqual(exhausted.available, ['other'])
  assert.match(exhausted.next.join(' '), /预算.*人工/)
  assert.notEqual(exhausted.status, 'accepted')
  await assert.rejects(apply(repair), /budget/i)
  for (const manualProof of ['OK', '未人工处置', '等待人工处理', '无人工操作', 'No manual intervention', 'No human action taken']) {
    await assert.rejects(apply({ ...manual, manualProof }), /manualProof/)
  }
  await assert.rejects(apply({ op: 'progress', criterion: 'ui', actor: 'bot', state: 'running', note: '再试一次' }), /budget/i)
  const paused = await apply({ op: 'pause' })
  for (const action of [manual, verify, { ...define, caseId: 'untested' }]) await assert.rejects(apply(action), /paused/i)
  assert.deepEqual((await read()).runs[0], paused)
  await apply({ op: 'resume' })
  const fixed = await apply(manual)
  assert.equal(fixed.records.at(-1).entry.manualProof, manual.manualProof)
  assert.equal(fixed.records.at(-1).entry.round, 2)
  assert.equal(fixed.criteria[0].counters[0].status, 'retest')
  await apply(verify)
  assert.deepEqual((await accept(apply)).available, ['other'])
  assert.equal((await accept(apply, 'other')).status, 'accepted')
  await apply(failure)
  await assert.rejects(apply(repair), /budget/i)
})

test('the panel can register checks but only the executor can report or repair them', async t => {
  const { root, read, apply } = await project(t)
  async function panel(action) {
    const { projectId, revision, head } = await read()
    return factoryOperation(root, true, { projectId, revision, head, requestId: randomUUID(), map: '23', ...action })
  }
  const saved = await panel(define)
  assert.equal(saved.runs[0].criteria[0].counters[0].status, 'pending')
  await assert.rejects(panel(failure), /panel/)
  await assert.rejects(panel({ ...define, caseId: 'mixed', proof: 'clip.webm', result: 'pass' }), /field/)
  const failed = await apply(failure)
  await assert.rejects(panel(repair), /panel/)
  await assert.rejects(panel(verify), /panel/)
  assert.deepEqual((await read()).runs[0], failed)
})

test('the installed CLI explains and replays counterexample reports without auto-accepting them', async t => {
  const { root, read, apply } = await project(t)
  await apply(define)
  const { cliPath, projectId, revision, head } = await read()
  const cli = (verb, data) => spawnSync(process.execPath, ['--import',new URL('./github-read.fixture.mjs',import.meta.url).href,cliPath, verb], {
    cwd: root, windowsHide: true, encoding: 'utf8', input: JSON.stringify(data),
  })
  const help = cli('help')
  assert.equal(help.status, 0)
  for (const token of ['caseId', 'define', 'expected', 'verify', 'actual', 'repair', 'diagnosis', 'fix', 'manualProof']) {
    assert.ok(help.stdout.includes(token), token)
  }
  const request = { ...failure, projectId, revision, head, requestId: randomUUID(), map: '23' }
  const failed = cli('apply', request)
  assert.equal(failed.status, 0, failed.stderr)
  assert.equal(JSON.parse(failed.stdout).runs[0].status, 'rework')
  assert.deepEqual(JSON.parse(cli('apply', request).stdout), JSON.parse(failed.stdout))
  assert.deepEqual(JSON.parse(cli('status').stdout), JSON.parse(failed.stdout))
})

test('revision previews are read-only and edits need explicit confirmation for the current version', async t => {
  const { root, read } = await project(t, [ui, ship, other])
  const snapshot = await read()
  const { cliPath, projectId, revision, head } = snapshot
  const proposed = { op: 'revise', criteria: [{ ...ui, needs: ['test', 'dsh'] }, ship, other], map: '23',
    projectId, revision, head, requestId: randomUUID() }
  const cli = (verb, data) => spawnSync(process.execPath, ['--import',new URL('./github-read.fixture.mjs',import.meta.url).href,cliPath, verb], {
    cwd: root, windowsHide: true, encoding: 'utf8', input: JSON.stringify(data),
  })
  await assert.rejects(factoryOperation(root, true, proposed), /confirm/i)
  await assert.rejects(writeFactory(root, { ...proposed, confirmed: false }), /confirm/i)
  const { head: _, ...missingVersion } = proposed
  await assert.rejects(writeFactory(root, { ...missingVersion, confirmed: true }), /head/)
  assert.notEqual(cli('apply', proposed).status, 0)
  const preview = cli('preview', proposed)
  assert.equal(preview.status, 0, preview.stderr)
  const { affected, previewId } = JSON.parse(preview.stdout)
  assert.deepEqual(affected, ['ui', 'ship'])
  assert.match(previewId, /^[0-9a-f]{64}$/)
  const confirmed = { ...proposed, confirmed: true, previewId }
  assert.notEqual(cli('apply', { ...confirmed, criteria: [other] }).status, 0)
  assert.deepEqual(await read(), snapshot)
  const accepted = cli('apply', confirmed)
  assert.equal(accepted.status, 0, accepted.stderr)
  assert.deepEqual(JSON.parse(accepted.stdout).runs[0].events.at(-1).affected, affected)
  assert.notEqual(cli('preview', proposed).status, 0)
})

test('revising a counterexample previews both definitions, binds confirmation and keeps failures and repair budgets', async t => {
  const { root, read, apply } = await project(t, [ui, ship, other])
  await apply(define)
  await apply({ ...define, caseId: 'visible', input: '打开待办 A', expected: '显示 A' })
  await apply(failure)
  await apply(repair)
  await apply(failure)
  const verifyVisible = { ...verify, caseId: 'visible', actual: '显示 A' }
  await apply(verifyVisible)
  const before = await apply({ op: 'pause' })
  const { cliPath, projectId, revision, head } = await read()
  const cli = (verb, data) => spawnSync(process.execPath, ['--import',new URL('./github-read.fixture.mjs',import.meta.url).href,cliPath, verb], {
    cwd: root, windowsHide: true, encoding: 'utf8', input: JSON.stringify(data),
  })
  const proposed = { op: 'revise', criteria: [{ ...ui, text: '打开时隐藏 A' }, ship, other],
    counterChanges: [
      { criterion: 'ui', caseId: 'visible', input: '打开待办 A', expected: '隐藏 A' },
      { criterion: 'ui', caseId: 'flash', input: '延迟加载待办', expected: 'A 全程不闪现' },
    ], map: '23', projectId, revision, head, requestId: randomUUID() }
  const output = cli('preview', proposed)
  assert.equal(output.status, 0, output.stderr)
  const { changes, previewId } = JSON.parse(output.stdout)
  assert.deepEqual(changes.map(c => c.id), ['ui', 'ship'])
  assert.equal(changes[0].edits[0].before.expected, '显示 A')
  assert.equal(changes[0].edits[0].after.expected, '隐藏 A')
  assert.equal(changes[0].edits[1].round, 1)
  const confirmed = { ...proposed, previewId, confirmed: true }
  assert.notEqual(cli('apply', { ...confirmed, counterChanges: [] }).status, 0)
  for (const patch of [{ caseId: 'none' }, { criterion: 'other' }, { expected: '' }, { round: 0 }, { status: 'passed' }]) {
    await assert.rejects(apply({ ...proposed, confirmed: true, counterChanges: [{ ...proposed.counterChanges[0], ...patch }] }))
  }
  assert.deepEqual((await read()).runs[0], before)
  const saved = cli('apply', confirmed)
  assert.equal(saved.status, 0, saved.stderr)
  const [run] = (await read()).runs
  assert.equal(run.paused, true)
  const [flash, visible] = run.criteria[0].counters
  assert.deepEqual([flash.status, flash.round, flash.proof], ['failed', 1, failure.proof])
  assert.deepEqual([visible.status, visible.expected], ['pending', '隐藏 A'])
  assert.equal(run.records[1].entry.expected, '显示 A')
  await apply({ op: 'resume' })
  await assert.rejects(apply(verify), /repair/i)
  await apply(repair)
  await apply(verify)
  await apply({ ...verifyVisible, actual: 'A 不再显示' })
  assert.equal((await accept(apply)).criteria[0].status, 'accepted')
})

test('counter results count as progress and reopening requires fresh checks even before ordinary evidence', async t => {
  const { apply } = await project(t)
  await apply(define)
  const verified = await apply(verify)
  assert.equal(verified.status, 'ready')
  const reopened = await apply({ op: 'progress', criterion: 'ui', state: 'running', actor: 'fixer', note: '调整首帧条件' })
  assert.ok(reopened.criteria[0].missing.includes('counter:flash'))
  const failed = await apply(failure)
  assert.equal(failed.status, 'rework')
  const needsRetest = await apply(repair)
  assert.equal(needsRetest.status, 'rework')
  assert.equal((await apply(verify)).status, 'ready')
})

test('the flash and hidden-work checks independently reject wrong render traces at successive versions', async t => {
  const { root, apply } = await project(t)
  await apply(define)
  await apply({ ...define, caseId: 'hidden', input: '父项缺失或关系确认已移除', expected: '独立待办默认可见且可搜' })
  async function checkTrace(frames, search) {
    await writeFile(join(root, 'trace.json'), JSON.stringify({ frames, search }))
    const trials = [
      ['flash', ['open', 'completed'].every(id => frames.every(frame => !frame.includes(id)) && search.includes(id))],
      ['hidden', ['missing-parent', 'removed'].every(id => frames.at(-1).includes(id) && search.includes(id))],
    ]
    let run
    for (const [caseId, pass] of trials) {
      run = await apply({ ...verify, caseId, result: pass ? 'pass' : 'fail',
        actual: '帧序列与搜索结果 ' + JSON.stringify({ frames, search }), proof: 'trace.json 0–' + (frames.length - 1) })
    }
    return run
  }
  const independent = ['missing-parent', 'removed']
  const searchable = ['open', 'completed', ...independent]
  const flashing = await checkTrace([['completed', 'open'], independent], searchable)
  assert.equal(flashing.status, 'rework')
  assert.equal(flashing.criteria[0].counters[0].status, 'failed')
  await apply({ ...repair, fix: '收起所有子票' })
  const hidden = await checkTrace([[], []], searchable)
  assert.notEqual(hidden.head, flashing.head)
  assert.equal(hidden.criteria[0].counters[1].status, 'failed')
  await assert.rejects(apply(report('test')), /repair/i)
  await apply({ ...repair, caseId: 'hidden', diagnosis: '未核对父项与子票关系', fix: '仅折叠父项存在且关系未被移除的子票' })
  const corrected = await checkTrace([independent, independent], searchable)
  assert.notEqual(corrected.head, hidden.head)
  assert.deepEqual(corrected.criteria[0].counters.map(c => c.status), ['passed', 'passed'])
  assert.equal((await accept(apply)).status, 'accepted')
})

test('invisible inputs and explicit missing evidence cannot stand in for observed results', async t => {
  const { apply, read } = await project(t)
  await assert.rejects(apply({ ...define, input: '\u200b' }), /input/)
  await assert.rejects(apply({ ...define, expected: '\u200b' }), /expected/)
  const before = await apply(define)
  for (const proof of ['未实测', '暂无证据', '无证据', '未验证', 'none', 'pending', '   N/A  ',
    'DSH 端未验收', 'Codex 与 DSH 均未验收', 'native acceptance in progress']) {
    await assert.rejects(apply({ ...verify, proof }), /proof/)
    await assert.rejects(apply({ ...verify, actual: proof }), /actual/)
  }
  assert.deepEqual((await read()).runs[0], before)
})
