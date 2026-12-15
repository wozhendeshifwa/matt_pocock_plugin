// From the repo root, pipe the captured five-case jsdom comparison.json into
// node shared/mattskillsdeck/v4/verify-experiment-replay.mjs (Node 24.4+).
// Only this entry point creates a disposable project. Importing the adapter is inert.
import assert from 'node:assert/strict'
import { mkdtempDisposable, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareExperiments } from './experiment.mjs'
import { readFactory, writeFactory } from './store.mjs'

const expected = new Map([
  ['loading', 'folded'], ['complete', 'folded'], ['failed', 'folded'],
  ['missing_parent', 'visible'], ['stale_relation', 'visible'],
])

export function comparisonRecords(fixture, criterion, planId) {
  const { baseline, sourceFixture, node, unit, measurements } = fixture
  const hash = /^[a-f0-9]{64}$/
  assert.match(baseline, hash)
  assert.match(sourceFixture, hash)
  assert.equal(measurements.length, 9)
  const names = [...new Set(measurements.map(m => m.rev))]
  assert.equal(names.length, 3)
  const common = {
    baseline, metric: 'Five list loads (jsdom)', unit: 'ms', direction: 'min',
    conditions: [fixture.fixture, unit, node, sourceFixture].join(' · '),
  }
  const action = entry => ({ op: 'record', section: 'experiment', actor: 'local-jsdom', entry })
  const plan = action({
    type: 'plan', ...common, criterion: criterion.id, goal: criterion.text, repeats: 3,
    candidates: names.map(name => ({ name, isolation: 'jsdom-' + name })),
  })
  const trials = measurements.map(({ rev, source, run, results, pass, totalMs }, index) => {
    assert.match(source, hash)
    assert.deepEqual(results.map(row => row[0]), [...expected.keys()])
    const failures = []
    let duration = 0
    for (const [id, shown, , search, result, ms] of results) {
      const correct = shown === expected.get(id) && search === 'searchable'
      assert.equal(result, correct ? 'PASS' : 'FAIL')
      if (!correct) failures.push(id)
      assert.ok(Number.isFinite(ms) && ms >= 0)
      duration += ms
    }
    assert.equal(+duration.toFixed(2), totalMs)
    assert.equal(pass, expected.size - failures.length)
    return action({
      type: 'trial', ...common, planId, candidate: rev, source, attempt: run, value: totalMs,
      result: failures.length ? 'fail' : 'pass',
      proof: 'comparison.json#/measurements/' + index + ' · ' + JSON.stringify(results),
      tradeoffs: (failures.length ? 'Regressions in ' + failures.join(', ') : 'All visibility and search checks passed') +
        '. Local timing only. Memory and maintenance cost not measured.',
    })
  })
  return [plan, ...trials]
}

async function replay(fixture, root) {
  const criterion = { id: 'list', text: 'Fold known children while keeping independent work searchable and visible.',
    needs: ['test'], dependsOn: [] }
  const actions = [
    { op: 'create', title: 'Visibility replay', strategy: 'parallel', scope: 'workflow', mode: 'interactive', criteria: [criterion] },
    ...comparisonRecords(fixture, criterion, 'fixture-1'),
  ]
  let state = await readFactory(root)
  for (const action of actions) {
    const { projectId, revision, head } = state
    state = await writeFactory(root, { ...action, requestId: 'fixture-' + revision, projectId, revision, head, map: '171' })
  }
  const restored = await readFactory(root)
  assert.deepEqual(restored, state)
  assert.equal(restored.runs[0].status, 'prepared')
  const [report] = compareExperiments(restored.runs[0], restored.head)
  assert.equal(report.complete, true)
  assert.deepEqual(report.winners, ['current'])
  assert.deepEqual(report.rows.filter(row => row.reasons.includes('failed')).map(row => row.name).sort(),
    ['f9d4b2d', 'memory-only'])
  return {
    revision: restored.revision, winners: report.winners,
    rows: report.rows.map(({ name, reasons, trials, median }) => ({
      name, reasons, valuesMs: trials.map(trial => trial.entry.value), eligibleMedianMs: median,
    })),
  }
}

if (import.meta.main) {
  let input = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk
  const project = await mkdtempDisposable(join(await realpath(tmpdir()), 'experiment-replay-'))
  try { console.log(JSON.stringify(await replay(JSON.parse(input), project.path), null, 2)) }
  finally { await project.remove() }
}
