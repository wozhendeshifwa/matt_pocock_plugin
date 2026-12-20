import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeExperiment, compareExperiments, experimentDraft } from './experiment.mjs'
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

function reviewScenario() {
  const start = { op: 'create', title: 'List', mode: 'autonomous', scope: 'workflow', strategy: 'parallel',
    criteria: [...criteria, { ...criteria[0], id: 'other', text: 'Other item' }] }
  const register = { op: 'record', section: 'experiment', entry: plan }
  const check = { op: 'counter', caseId: 'child', head: 'current' }
  const required = criterion => [
    { ...check, criterion, action: 'define', input: 'Missing parent', expected: 'Visible' },
    { ...check, criterion, action: 'verify', actor: 'checker', actual: 'Visible', proof: 'clip:1', result: 'pass' },
    { op: 'evidence', criterion, head: 'current', kind: 'test', result: 'pass', actor: 'tester', proof: 'suite.log:1' },
  ]
  const review = { op: 'evidence', criterion: 'list', head: 'current', kind: 'spec', result: 'pass',
    actor: 'M easurer', proof: 'review.log:4' }
  const reports = ['fold', 'check'].flatMap(name => [1, 2].map(n => ({
    ...register, actor: 'measurer', entry: trial(name, n, name === 'fold' ? 1 : 5),
  })))
  const read = actions => runsFrom([start, register, ...actions].map(({ format, version = 'current', ...action }, revision) => ({
    command: { ...action, revision, requestId: 'r' + revision, map: '11' }, version, format,
  })), 'current')[0]
  return { required, review, reports, read }
}

test('handoff requires the precise current incomplete plan with no blocked or invalid observations', () => {
  const { read, reports } = reviewScenario()
  const state = (run, head = 'current') => ({
    head, projectId: 'fixture', cliPath: '/artifact/cli.mjs', runs: [run], revision: run.events.length,
  })
  const selected = (run, head) => activeExperiment(state(run, head), run, 'r1')
  const fresh = read([])
  const record = selected(fresh)
  assert.equal(record, fresh.records[0])
  assert.ok(selected(read([reports[0]])))
  assert.equal(selected(read(reports)), undefined)
  assert.equal(selected(read([reports[0], reports[0]])), undefined)
  assert.equal(selected(read([{ ...reports[0], entry: { ...reports[0].entry, unit: 'seconds' } }])), undefined)
  assert.equal(selected(fresh, 'other-head'), undefined)
  for (const status of ['paused', 'blocked', 'waiting', 'accepted', 'stale', 'unknown']) {
    assert.equal(selected({ ...fresh, status }), undefined)
    assert.equal(selected({ ...fresh, criteria: [{ ...fresh.criteria[0], status }] }), undefined)
  }
  assert.equal(selected({ ...fresh, paused: true }), undefined)
  assert.equal(selected({ ...fresh, mode: 'interactive' }), undefined)
  assert.equal(selected({ ...fresh, records: [{ ...record, unverified: true }] }), undefined)
  assert.equal(activeExperiment(state(fresh), fresh, 'not-selected'), undefined)
  assert.equal(activeExperiment(state(fresh), read([]), 'r1'), undefined)
  const t = (zh, en) => en
  assert.equal(experimentDraft(state(fresh), fresh, { ...record, requestId: 'r2' }, t, 'dsh'), null)
  assert.equal(experimentDraft(state(fresh), fresh, record, t, 'unknown'), null)
  assert.match(experimentDraft(state(fresh), fresh, record, t, 'dsh'), /^\/wayfinder #11 · experiment r1\n/)
})

test('a measured trial excludes its actor from signing the same criterion in either order', () => {
  const { required, review, reports, read } = reviewScenario()
  const experiment = read(reports)
  assert.equal(experiment.status, 'prepared')
  assert.deepEqual(experiment.criteria[0].evidence, [])
  const ready = [...reports, ...required('list')]
  const run = read(ready)
  assert.deepEqual(compareExperiments(run, 'current')[0].winners, ['fold'])
  assert.deepEqual(run.criteria[0].missing, ['spec', 'quality'])
  for (const kind of ['spec', 'quality']) {
    assert.throws(() => read([...ready, { ...review, kind }]), /independent/)
    assert.throws(() => read([...required('list'), { ...review, kind }, reports[0]]), /independent/)
  }
  const isolated = read([...ready, ...required('other'), { ...review, criterion: 'other' }])
  assert.deepEqual(isolated.criteria[1].missing, ['quality'])
  for (const entry of [{}, { type: 'trial' }, ...[
    { planId: 'unknown' }, { candidate: 'missing' }, { attempt: 3 }, { proof: 'no data' }, { conditions: 'changed' },
  ].map(patch => ({ ...reports[0].entry, ...patch }))]) {
    const unrelated = read([{ ...reports[0], entry }, ...required('list'), review])
    assert.deepEqual(unrelated.criteria[0].missing, ['quality'])
  }
})

test('a witnessed failure counts as participation, an obsolete or unsupported measurement does not', () => {
  const { required, review, reports: [first], read } = reviewScenario()
  const failed = { ...first, entry: { ...first.entry, result: 'fail', value: null } }
  const sign = [...required('list'), review]
  assert.throws(() => read([failed, ...sign]), /independent/)
  const revise = { op: 'revise', criteria: [{ ...criteria[0], text: 'Different goal' }] }
  for (const actions of [
    [{ ...failed, version: 'other' }],
    [revise, { ...revise, criteria }, first],
    [{ ...failed, entry: { ...failed.entry, proof: 'no data' } }],
  ]) {
    const run = read([...actions, ...sign])
    assert.deepEqual(run.criteria[0].missing, ['quality'])
    assert.deepEqual(compareExperiments(run, 'current')[0].winners, [])
  }
})

test('a valid measurement still excludes its reviewer when the series cannot be compared', () => {
  const { required, review, reports: [first, second, ...others], read } = reviewScenario()
  for (const change of [{ conditions: 'warm cache' }, { proof: 'no data' }, { attempt: 7 }, { source: 'v3' },
    { attempt: 2 }]) {
    const earlier = { ...first, actor: 'earlier', entry: { ...first.entry, ...change } }
    const setup = [...required('list'), earlier]
    const quality = { ...review, kind: 'quality', actor: 'auditor' }
    const control = read([...setup, second, ...others, { ...review, actor: 'external' }, quality])
    assert.equal(control.criteria[0].status, 'accepted')
    assert.deepEqual(compareExperiments(control, 'current')[0].winners, [])
    assert.throws(() => read([...setup, second, review]), /independent/)
    assert.throws(() => read([...setup, review, second]), /independent/)
  }
})

test('a legacy experiment self-review remains readable through both upgrades but cannot authorize dependents', () => {
  const check = { op: 'counter', criterion: 'list', caseId: 'child', head: 'current' }
  const commands = [
    { op: 'create', title: 'List', mode: 'autonomous', scope: 'workflow', strategy: 'parallel',
      criteria: [...criteria, { ...criteria[0], id: 'next', dependsOn: ['list'] }] },
    { op: 'record', section: 'experiment', entry: plan },
    { op: 'record', section: 'experiment', entry: trial('fold', 1, 1), actor: 'spec' },
    { ...check, action: 'define', input: 'Missing parent', expected: 'Visible' },
    { ...check, action: 'verify', actor: 'checker', actual: 'Visible', proof: 'clip:1', result: 'pass' },
    ...['test', 'spec', 'quality'].map(kind => ({ op: 'evidence', kind, actor: kind, head: 'current',
      criterion: 'list', result: 'pass', proof: kind + '.log:2' })),
    { op: 'progress', criterion: 'next', actor: 'worker', state: 'waiting', note: 'CI #12', format: 2 },
    { op: 'pause', format: 3 },
  ]
  const [run] = runsFrom(commands.map(({ format = 1, ...action }, revision) => ({
    command: { ...action, revision, requestId: 'r' + revision, map: '11' }, version: 'current', format,
  })), 'current')
  assert.equal(run.paused, true)
  assert.equal(run.events.find(e => e.kind === 'spec').unverified, true)
  assert.equal(run.criteria[0].status, 'stale')
  assert.deepEqual(run.criteria[1].blockedBy, ['list'])
  assert.equal(run.criteria[1].note, 'CI #12')
})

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
    '没有跑测试', '先跳过测试吧', '资料没有提供', '尚无结果', '已完成测试', '未测，没结果，也没证据',
    'No data yet / tests skipped', 'Skipped all tests', "Didn't run tests", 'n o d a t a', '😕', 'SUCCESS',
    '原生验收进行中', 'native acceptance not conducted', 'DSH 未实测', '双端原生验收均通过',
    '未进行试验', '未实际跑过基准测试', 'No benchmark data', 'trials pending',
  ]) {
    const result = compare(proof)
    assert.deepEqual(result.winners, [], proof)
    assert.deepEqual(result.rows[0].reasons, ['proof'], proof)
  }
  for (const proof of ['No evidence of a flash in frames 1–40', 'No flash', '1 ms', 'test.log', '12/12', '可见', '无闪现', '0 错误',
    '第 30 帧未见白块', '没有闪现，见 after.webm 0.5s', '未测内存，但用时 8 ms', 'no data in row 3']) {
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
    ['source', 'fold-v1'], ['source', ''], ['source', '未提供基准'], ['tradeoffs', '未进行试验'],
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
    { baseline: '未进行基准测试' }, { conditions: 'no benchmark conditions' },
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
