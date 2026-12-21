import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previousAcceptance } from './aurora-evidence.mjs'
import { runsFrom } from './run.mjs'

const criterion = { id: 'ci', text: 'A verified build', needs: ['test'], dependsOn: [] }
const check = { op: 'counter', criterion: 'ci', caseId: 'stale' }
const log = [
  { op: 'create', title: 'Test', scope: 'workflow', strategy: 'standard', mode: 'interactive', criteria: [criterion] },
  { ...check, action: 'define', input: 'Old head', expected: 'Block merging' },
  { ...check, action: 'verify', actor: 'tester', result: 'pass', actual: 'Blocked the old head', proof: 'logs/stale.txt#L8' },
  ...['test', 'spec', 'quality'].map(kind => ({ op: 'evidence', kind, criterion: 'ci', actor: 'actor-' + kind,
    result: 'pass', proof: 'logs/' + kind + '.txt#L8' })),
  { op: 'pause' },
  { op: 'revise', criteria: [{ ...criterion, text: 'A different requirement' }] },
].map((action, revision) => ({ version: 'v1', at: '2026-12-15T12:00:00Z',
  command: { ...action, map: '5', head: 'v1', revision, requestId: 'cmd' + revision } }))

test('Aurora retains a complete acceptance receipt after head drift, never a partial or revised one', () => {
  const read = (until, head) => runsFrom(log.slice(0, until), head)[0]
  assert.equal(read(5, 'v1').criteria[0].acceptedAtRevision, undefined)
  assert.equal(read(6, 'v1').criteria[0].status, 'accepted')
  const paused = read(7, 'v2')
  assert.equal(paused.status, 'paused')
  assert.equal(paused.criteria[0].status, 'stale')
  assert.equal(previousAcceptance(paused, paused.criteria[0]), undefined)
  const tracked = { ...paused, progressSummary: { rows: [{ id: 'ci', prior: { revision: 6 } }] } }
  assert.equal(previousAcceptance(tracked, paused.criteria[0]), 6)
  assert.equal(previousAcceptance(tracked, { id: 'other' }), undefined)
  assert.equal(paused.criteria[0].evidence.length, 0)
  assert.equal(read(8, 'v2').criteria[0].acceptedAtRevision, undefined)
  const legacy = structuredClone(log.slice(0, 6))
  legacy.forEach(e => { e.format = 1 })
  legacy.at(-1).command.actor = 'actor-test'
  assert.equal(runsFrom(legacy, 'v2')[0].criteria[0].acceptedAtRevision, undefined)
})
