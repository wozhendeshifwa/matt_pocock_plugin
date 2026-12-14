import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareExperiments, experimentDraft } from './experiment.mjs'
import { runsFrom } from './run.mjs'

const criteria = [{ id: 'list', text: 'Keep independent rows visible', needs: ['test'], dependsOn: [] }]
const benchmark = { baseline: 'v1', conditions: 'five initial loads in jsdom', metric: 'load time', unit: 'ms', direction: 'min' }
const plan = {
  type: 'plan', criterion: 'list', goal: criteria[0].text, ...benchmark, repeats: 2,
  candidates: [{ name: 'fold', isolation: 'workspace A' }, { name: 'check', isolation: 'workspace B' }],
}

function trial(candidate, attempt, value, changes) {
  return {
    type: 'trial', planId: 'r1', candidate, attempt, value, ...benchmark, result: 'pass',
    proof: 'trace.json#' + candidate + '-' + attempt, tradeoffs: 'memory unmeasured', source: candidate + '-v2', ...changes,
  }
}

function replay(entries, { head = 'current', extra = [], trialVersion = 'current' } = {}) {
  const commands = [
    { op: 'create', title: 'List', mode: 'autonomous', scope: 'workflow', strategy: 'parallel', criteria },
    ...entries.map(entry => ({ op: 'record', section: 'experiment', actor: 'tester', entry })),
    ...extra,
  ]
  const [run] = runsFrom(commands.map((action, revision) => ({
    command: { ...action, requestId: 'r' + revision, revision, map: '11' },
    version: action.entry?.type === 'trial' ? trialVersion : 'current',
  })), head)
  return compareExperiments(run, head)[0]
}

test('historic trials during a pause or planning stage cannot produce a recommendation after resume', () => {
  for (const scope of ['stage', 'workflow']) {
    const commands = [
      { op: 'create', title: 'List', mode: 'autonomous', scope, strategy: 'parallel', criteria },
      { op: 'record', section: 'experiment', entry: plan },
      ...(scope === 'workflow' ? [{ op: 'pause' }] : []),
      ...['fold', 'check'].flatMap(name => [1, 2].map(n => ({
        op: 'record', section: 'experiment', actor: 'tester', entry: trial(name, n, name === 'fold' ? 1 : 5),
      }))),
      ...(scope === 'workflow' ? [{ op: 'resume' }] : []),
    ]
    const [run] = runsFrom(commands.map((action, revision) => ({
      command: { ...action, requestId: 'r' + revision, revision, map: '11' }, version: 'current', format: 2,
    })), 'current')
    assert.equal(run.records.length, 5)
    const [result] = compareExperiments(run, 'current')
    assert.equal(result.complete, false)
    assert.deepEqual(result.winners, [])
  }
})

test('even one incorrect result rules out a faster candidate across the entire experiment', () => {
  const result = replay([plan, trial('fold', 1, 4), trial('fold', 2, 2, { result: 'fail' }),
    trial('check', 2, 18), trial('check', 1, 10)])
  assert.deepEqual(result.winners, ['check'])
  assert.deepEqual(result.rows[0].reasons, ['failed'])
  assert.equal(result.rows[1].median, 14)
  assert.equal(result.rows[0].trials[1].entry.proof, 'trace.json#fold-2')
})

test('ranks the median using the planned direction and reports ties without a tiebreaker', () => {
  function compare(direction, last) {
    const runs = [trial('check', 2, 8), trial('fold', 2, last), trial('check', 1, 6), trial('fold', 1, 2)]
    return replay([{ ...plan, direction }, ...runs.map(run => ({ ...run, direction }))]).winners
  }
  assert.deepEqual(compare('min', 16), ['check'])
  assert.deepEqual(compare('max', 16), ['fold'])
  assert.deepEqual(compare('max', 12), ['fold', 'check'])
})

test('a faster candidate needs specific evidence even when its metric and result look good', () => {
  const compare = proof => replay([plan, trial('fold', 1, 1, { proof }), trial('fold', 2, 2),
    trial('check', 1, 3), trial('check', 2, 4)])
  for (const proof of [
    '尚无证据', '未提供测试证据', '无证据，未验证', '尚未取得测试结果', '暂无有效证据', '未能提供任何可核实的测试证据',
    'No test evidence', 'No test evidence available', 'Test results not yet available', 'No evidence of testing',
    'Test evidence has not yet been provided', 'Not yet verified / pending', 'n o t y e t t e s t e d',
  ]) {
    const result = compare(proof)
    assert.deepEqual(result.winners, [], proof)
    assert.deepEqual(result.rows[0].reasons, ['proof'], proof)
  }
  for (const proof of ['No evidence of a flash in frames 1–40', 'No flash', '1 ms', 'test.log', '12/12', '可见', '无闪现', '0 错误']) {
    assert.deepEqual(compare(proof).winners, ['fold'], proof)
  }
})

test('requires comparable conditions, measured results, evidence and distinct repetitions from one source', () => {
  const entries = [plan, trial('fold', 2, 1), trial('check', 1, 100), trial('check', 2, 120)]
  const waiting = replay(entries)
  assert.deepEqual(waiting.winners, [])
  assert.equal(waiting.complete, false)
  assert.ok(waiting.rows[0].reasons.includes('missing'))
  for (const [field, value] of [
    ['baseline', 'v0'], ['metric', 'peak memory'], ['conditions', 'warm cache'], ['direction', 'max'],
    ['unit', 's'], ['proof', '   '], ['proof', 'PASS'], ['proof', 'Ｐ\u200bＡＳＳ'], ['proof', '无证据'],
    ['proof', '没有证据。'], ['proof', ' Ｎｏ　ｅｖｉｄｅｎｃｅ！'], ['proof', '待 验证'], ['proof', '未实测'],
    ['proof', '未测'], ['proof', '尚未实测'], ['proof', 'Not measured.'], ['proof', 'not yet tested'],
    ['source', 'fold-v1'], ['source', ''],
    ['attempt', 2], ['attempt', 3], ['result', 'unknown'], ['value', '0'], ['value', null], ['tradeoffs', ''],
  ]) {
    const comparison = replay([...entries, trial('fold', 1, 0, { [field]: value })])
    assert.deepEqual(comparison.winners, [], field)
    assert.equal(comparison.complete, false, field)
    assert.ok(comparison.rows[0].reasons.includes(field), field)
    assert.equal(comparison.rows[0].median, null)
  }
  const bothFailed = replay([plan, ...['fold', 'check'].flatMap(name =>
    [1, 2].map(n => trial(name, n, null, { result: 'fail' })))])
  assert.equal(bothFailed.complete, true)
  assert.deepEqual(bothFailed.winners, [])
})

test('a different checkout or a revised criterion leaves only historical observations, even after reverting the goal', () => {
  const valid = [plan, ...['fold', 'check'].flatMap(name => [1, 2].map(n => trial(name, n, 8)))]
  const revise = { op: 'revise', criteria: [{ ...criteria[0], text: 'Change list behavior' }] }
  for (const options of [{ head: 'next' }, { trialVersion: 'next' }, { extra: [revise] },
    { extra: [revise, { op: 'revise', criteria }] }]) {
    const result = replay(valid, options)
    assert.deepEqual(result.winners, [])
    assert.equal(result.complete, false)
    assert.equal(result.rows[0].trials.length, 2)
    assert.ok(result.stale || result.rows[0].reasons.includes('version'))
  }
})

test('requires a fixed metric, at least two isolated candidates and a bounded repeat count in a saved plan', () => {
  const [a, b] = plan.candidates
  for (const change of [
    { candidates: {} }, { candidates: [a] }, { candidates: [a, null] },
    { candidates: [a, { ...b, isolation: 'Workspace A ' }] }, { candidates: [a, { ...b, name: 'FOLD' }] },
    { direction: 'auto' }, { repeats: 1 }, { repeats: 30000 }, { unit: '' }, { conditions: ' ' }, { baseline: '' },
  ]) assert.equal(replay([{ ...plan, ...change }]), undefined)
  const invalid = trial('other', 2, 0)
  const comparison = replay([plan, invalid, ...['fold', 'check'].flatMap(name => [1, 2].map(n => trial(name, n, 8)))])
  assert.deepEqual(comparison.winners, [])
  assert.equal(comparison.unmatched.length, 1)
})

test('planning a candidate comparison never authorizes development or reporting, regardless of parallel strategy', () => {
  const snapshot = { projectId: 'local', head: 'v1', cliPath: '/local/cli.mjs' }
  const task = { map: '11', mode: 'interactive', strategy: 'parallel', scope: 'stage' }
  const draft = (options, t) => experimentDraft(snapshot, { ...task, ...options }, { entry: plan, requestId: 'plan' }, t)
  const zh = draft({}, text => text)
  const en = draft({}, (_, text) => text)
  assert.doesNotMatch(zh, /并行研发|串行回报|逐一处理|cliPath> apply/)
  assert.match(zh, /只规划试验/)
  assert.doesNotMatch(en, /develop in parallel|reports one trial|cliPath> apply/)
  assert.match(en, /Plan the experiment only/)
  const workflow = draft({ scope: 'workflow' }, (_, text) => text)
  assert.match(workflow, /develop in parallel/)
  assert.match(workflow, /cliPath> apply/)
  const standard = draft({ scope: 'workflow', strategy: 'standard' }, (_, text) => text)
  assert.doesNotMatch(standard, /develop in parallel/)
  assert.match(standard, /sequentially/)
})
