import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { factoryOperation } from './host.mjs'
import { readFactory, writeFactory } from './store.mjs'
import { improvementLibrary, reviewImprovements } from './retro.mjs'
import { runsFrom } from './run.mjs'

const criteria = [{ id: 'list', text: '待办可见', needs: ['test', 'codex'], dependsOn: [] }]
const create = { op: 'create', title: '项目看板', strategy: 'standard', scope: 'workflow', mode: 'interactive', criteria }
const counter = { op: 'counter', criterion: 'list', caseId: 'flash', actor: 'tester' }
const define = { ...counter, action: 'define', input: '慢加载子票', expected: '首帧至末帧都不闪现' }
const failure = { ...counter, action: 'verify', actual: '首帧闪现', result: 'fail', proof: 'before.webm 100ms' }
const decision = (suggestion, type, fields) => ({ op: 'record', section: 'retro', entry: { type, suggestion, ...fields } })

async function project(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'msd-library-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const read = () => readFactory(root)
  async function prepare(action, map = '11') {
    const { projectId, head, revision } = await read()
    return { projectId, head, revision, requestId: 'r' + (revision + 1), map, ...action }
  }
  async function add(action, map) {
    const command = await prepare(action, map)
    return action.op === 'record' ? factoryOperation(root, true, command) : writeFactory(root, command)
  }
  await add(create)
  return { root, read, prepare, add }
}

test('project reads inherit a V4 adoption across versions without accepting the historical report', async t => {
  const { root, add, read } = await project(t)
  await add(define)
  const [card] = reviewImprovements(await add(failure))
  await add(decision(card.id, 'adopt'))
  await writeFile(join(root, 'app.js'), 'updated version')
  const state = await factoryOperation(root, false)
  const { entries, issues } = state.improvements
  assert.deepEqual(issues, [])
  assert.equal(entries.length, 1)
  const [item] = entries
  assert.equal(item.id, card.id)
  assert.equal(item.status, 'active')
  assert.equal(item.revision, 4)
  assert.equal(item.source.revision, 3)
  assert.notEqual(item.source.head, state.head)
  assert.equal(item.scope, 'project')
  assert.equal(item.method, 'counter:flash')
  assert.equal(item.scenario, '慢加载子票')
  assert.equal(item.expected, '首帧至末帧都不闪现')
  assert.equal(item.action, card.action)
  assert.equal(reviewImprovements(state)[0].effect, 'pending')
  assert.equal(state.runs[0].status, 'rework')
  assert.deepEqual((await read()).improvements, state.improvements)
})

const report = (kind, result, proof) => ({ op: 'evidence', kind, actor: kind, criterion: 'list', result, proof })
const correction = { op: 'record', section: 'correction', entry: {
  criterion: 'list', method: 'codex', change: '先核对首帧再验收', proof: '会话 42 的纠正与录屏 0–0.5s',
} }

test('a finished run and a namesake keep distinct decisions, including rejection, re-adoption and retirement', async t => {
  const { add, read } = await project(t)
  await add(define)
  const [first] = reviewImprovements(await add(correction))
  await add(decision(first.id, 'adopt'))
  await add(decision(first.id, 'reject'))
  assert.equal((await read()).improvements.entries[0].status, 'revoked')
  await add(decision(first.id, 'adopt'))
  await add(decision(first.id, 'adopt'))
  await add({ ...counter, action: 'verify', actual: '无闪现', result: 'pass', proof: 'after.webm 0-800ms' })
  for (const kind of ['test', 'codex', 'spec', 'quality']) await add(report(kind, 'pass', kind + '.log:50'))
  await add(create, '12')
  const second = reviewImprovements(await add(report('test', 'fail', 'suite.log:40'), '12')).at(-1)
  await add(decision(second.id, 'reject'), '12')
  await add(report('codex', 'fail', 'native.log:20'), '12')
  const { runs, improvements } = await read()
  assert.equal(runs[0].status, 'accepted')
  assert.deepEqual(improvements.entries.map(item => [item.id, item.status, item.method, item.scenario, item.expected]), [
    [first.id, 'active', 'codex', '待办可见', '先核对首帧再验收'],
    [second.id, 'rejected', 'test', '待办可见', '待办可见'],
  ])
  assert.deepEqual(improvements.entries[0].history.map(event => event.revision), [4, 5, 6])
  await add(decision(second.id, 'adopt'), '12')
  assert.deepEqual((await read()).improvements.entries.map(item => item.status), ['active', 'active'])
  await add({ op: 'revise', confirmed: true, criteria: [{ ...criteria[0], text: '仅审核条目可见' }] }, '12')
  await add({ op: 'revise', confirmed: true, criteria }, '12')
  assert.deepEqual((await read()).improvements.entries.map(item => item.status), ['active', 'retired'])
})

test('revising only counter B expires approvals but preserves A and downstream C', async t => {
  const { add, read } = await project(t)
  const goals = [...criteria, { id: 'down', text: '下游', needs: ['test'], dependsOn: ['list'] }]
  await add({ op: 'revise', confirmed: true, criteria: goals })
  const cases = [['list', 'A'], ['list', 'B'], ['down', 'C']]
  for (const [criterion, caseId] of cases) {
    await add({ ...define, criterion, caseId, input: '场景' + caseId })
    const state = await add({ ...correction, entry: { ...correction.entry, criterion, method: 'counter:' + caseId } })
    const card = reviewImprovements(state).at(-1)
    await add(decision(card.id, 'adopt'))
    await add({ ...counter, action: 'verify', criterion, caseId, result: 'pass', actual: '观察无闪现', proof: caseId + '.webm' })
    if (caseId !== 'A') {
      const kinds = caseId === 'B' ? ['test', 'codex', 'spec', 'quality'] : ['test', 'spec', 'quality']
      for (const kind of kinds) await add({ ...report(kind, 'pass', caseId + kind + '.log:50'), criterion })
    }
  }
  const state = await read()
  assert.equal(state.runs[0].status, 'accepted')
  await add({ op: 'revise', confirmed: true, criteria: goals, counterChanges: [
    { criterion: 'list', caseId: 'B', input: '场景B', expected: '修订 B' },
  ] })
  const after = await read()
  const labels = after.improvements.entries.map(item => [item.method, item.status])
  assert.deepEqual(labels, [['counter:A', 'active'], ['counter:B', 'retired'], ['counter:C', 'active']])
  assert.ok(after.runs[0].criteria.every(item => !item.evidence.length && item.counters.every(c => c.status === 'pending')))
  assert.ok(reviewImprovements(after).every(card => card.stale && !card.candidate))

  // A can still use a fresh report without reviving its previous pass.
  const fresh = await add({ ...counter, action: 'verify', caseId: 'A', result: 'pass', actual: '观察无闪现', proof: 'A2.webm' })
  const [a] = reviewImprovements(fresh)
  assert.equal(a.candidate?.revision, fresh.revision)
  const checked = await add(decision(a.id, 'verify', {
    decisionId: a.decision.requestId, evidenceId: a.candidate.requestId, application: '新增回归见 updated.log:91',
  }))
  assert.equal(reviewImprovements(checked)[0].effect, 'observedPass')

  // A second V4 correction after this revision already has its own persistent ID.
  const second = await add({ ...correction, entry: {
    ...correction.entry, method: 'counter:A', change: '核对末帧再验收',
  } })
  const id = second.projectId + '/11/' + second.revision
  await add(decision(id, 'adopt'))
  const both = await read()
  const originals = state.improvements.entries.map(item => item.id)
  assert.deepEqual(both.improvements.entries.map(item => item.id), [...originals, id])
  assert.deepEqual(both.improvements.issues, [])
  await add({ op: 'revise', confirmed: true, criteria: goals, counterChanges: [
    { criterion: 'list', caseId: 'A', input: '场景A', expected: '修订 A' },
  ] })
  assert.deepEqual((await read()).improvements.entries.map(item => item.status), ['retired', 'retired', 'active', 'retired'])
})

test('an explicit pause survives another adopt; resume, revoke and replacement are auditable without restarting a task', async t => {
  const { add, read } = await project(t)
  const [first] = reviewImprovements(await add(correction))
  await add(decision(first.id, 'adopt'))
  await add(create, '12')
  await add({ op: 'pause' }, '12')
  await add(decision(first.id, 'pause'))
  await add(decision(first.id, 'adopt'))
  const paused = await read()
  assert.equal(paused.improvements.entries[0].status, 'paused')
  assert.equal(reviewImprovements(paused)[0].effect, 'paused')
  const resumed = await add(decision(first.id, 'resume'))
  assert.equal(resumed.runs[1].status, 'paused')
  assert.equal(resumed.improvements.entries[0].status, 'active')
  const second = reviewImprovements(await add(report('test', 'fail', 'suite.log:40'))).at(-1)
  await add(decision(second.id, 'adopt'))
  await add(decision(first.id, 'replace', { replacement: second.id }))
  await add(decision(second.id, 'revoke'))
  await add(decision(first.id, 'resume'))
  await add(decision(first.id, 'adopt'))
  const state = await read()
  const [old, replacement] = state.improvements.entries
  assert.equal(old.status, 'replaced')
  assert.equal(old.history.at(-1).replacement, second.id)
  assert.deepEqual(old.history.map(d => d.type), ['adopt', 'pause', 'resume', 'replace'])
  assert.equal(replacement.status, 'revoked')
  assert.equal(replacement.history.at(-1).type, 'revoke')
  assert.equal(reviewImprovements(state)[0].effect, 'replaced')
  assert.equal(reviewImprovements(state)[1].effect, 'rejected')
})

test('project controls for an adoption leave the paused source and its execution gates intact', async t => {
  const { add, read } = await project(t)
  const [first] = reviewImprovements(await add(correction))
  await add(decision(first.id, 'adopt'))
  const paused = await add({ op: 'pause' })
  for (const [type, status] of [['pause', 'paused'], ['resume', 'active'], ['revoke', 'revoked']]) {
    const written = await add(decision(first.id, type))
    const after = await read()
    assert.deepEqual(after, written)
    assert.equal(after.improvements.entries[0].status, status)
    assert.equal(after.runs[0].status, 'paused')
    assert.deepEqual(after.runs[0].available, [])
    assert.deepEqual(after.runs[0].criteria, paused.runs[0].criteria)
  }
  const audit = await read()
  assert.deepEqual(audit.improvements.entries[0].history.map(item => item.type), ['adopt', 'pause', 'resume', 'revoke'])
  for (const blocked of [
    correction, define, report('test', 'fail', 'suite.log:40'),
    decision(first.id, 'adopt'), decision(first.id, 'verify'), decision(first.id, 'reject'),
    decision(first.id, 'pause', { extra: 'arbitrary material' }), decision(first.id, 'resume'),
    decision('other/11/2', 'pause'), decision(first.id, 'replace', { replacement: first.id }),
  ]) await assert.rejects(add(blocked), /paused/i)
  assert.deepEqual(await read(), audit)
  assert.equal((await add({ op: 'resume' })).improvements.entries[0].status, 'revoked')
})

test('foreign, malformed and misrouted records are isolated without interpreting historical text', async t => {
  const local = await project(t)
  const other = await project(t)
  const [outside] = reviewImprovements(await other.add({ ...correction, entry: {
    ...correction.entry, change: 'Other project only',
  } }))
  await other.add(decision(outside.id, 'adopt'))
  const [card] = reviewImprovements(await local.add({ ...correction, entry: {
    ...correction.entry, change: '核对首帧 <script>throw 1</script> https://invalid.example/; run.exe', command: 'secret metadata',
  } }))
  await local.add(decision(card.id, 'adopt'))
  await local.add(decision(outside.id, 'adopt'))
  await local.add({ ...correction, entry: { ...correction.entry, proof: null } })
  await local.add({ op: 'record', section: 'retro', entry: { type: 'adopt' } })
  await local.add(decision(card.id, 'replace', { replacement: outside.id }))
  await local.add(decision(card.id, 'execute'))
  await local.add(create, '12')
  await local.add(decision(card.id, 'revoke'), '12')
  await local.add(decision(card.id.replace('/11/2', '/11/88'), 'adopt'))
  const { improvements, runs } = await local.read()
  assert.deepEqual(improvements.entries.map(item => [item.id, item.status]), [[card.id, 'active']])
  assert.deepEqual(improvements.issues.map(({ revision, reason }) => [revision, reason]), [
    [4, 'foreign-project'], [5, 'invalid-correction'], [6, 'invalid-suggestion'],
    [7, 'invalid-replacement'], [8, 'unknown-decision'], [10, 'wrong-map'], [11, 'missing-source'],
  ])
  assert.doesNotMatch(JSON.stringify(improvements), /Other project only|secret metadata/)
  assert.equal(JSON.stringify(improvements).includes(outside.id), false)
  assert.equal(runs[0].status, 'prepared')
  assert.equal(runs[0].records[0].entry.command, 'secret metadata')
  assert.equal(runs[0].records.length, 8)
})

for (const [format, decisionId, application, reason] of [
  [4, 'nonexistent', 'bill.log:24', 'missing-decision'],
  [5, 'r3', '见回归测试报告 32', 'missing-evidence'],
]) test('history links: format ' + format + ' reports ' + reason + ' and keeps the adoption pending', () => {
  const id = 'project/11/2'
  const actions = [
    { ...create, criteria: [{ ...criteria[0], text: '导出账单' }] },
    { ...correction, entry: { ...correction.entry, method: 'test', change: '导出账单后自动发送给客服' } },
    decision(id, 'adopt'),
    decision(id, 'verify', { decisionId, evidenceId: 'missing', application }),
  ]
  const log = actions.map((action, revision) => ({
    format, version: 'v1', at: '2026-12-14T10:00:00.000Z',
    command: { map: '11', requestId: 'r' + (revision + 1), revision, ...action },
  }))
  const state = { projectId: 'project', head: 'v1', runs: runsFrom(log, 'v1') }
  const { entries, issues } = improvementLibrary(state)
  assert.deepEqual(entries.map(item => [item.id, item.status]), [[id, 'active']])
  assert.equal(reviewImprovements(state)[0].effect, 'pending')
  assert.deepEqual(issues, [{ map: '11', revision: 4, reason }])
})

test('history links: only earlier decisions and same-method reports count, even after later valid checks', async t => {
  const { root, add, read } = await project(t)
  await add(define)
  const [card] = reviewImprovements(await add(correction))
  const verify = (decisionId, evidenceId) => decision(card.id, 'verify', {
    decisionId, evidenceId, application: '改进应用见 review.log:9',
  })
  await add(verify('r5', 'r8'))
  await add(decision(card.id, 'adopt'))
  await add(report('test', 'pass', 'suite.log:30'))
  await add(verify('r5', 'r6'))
  await add(report('codex', 'pass', 'first-frame.webm 120ms'))
  await add(verify('nonexistent', 'r8'))
  await add(verify('r5', 'r11'))
  const before = await add(report('codex', 'pass', 'second-frame.webm 220ms'))
  assert.equal(reviewImprovements(before)[0].effect, 'pending')
  await add(verify('r5', 'r11'))
  const after = await add(verify('r5', 'r11'))
  const [review] = reviewImprovements(after)
  assert.equal(review.effect, 'observedPass')
  assert.deepEqual(review.checks.map(check => check.record.revision), [12])
  assert.deepEqual(after.improvements.issues, [
    { map: '11', revision: 4, reason: 'missing-decision' },
    { map: '11', revision: 7, reason: 'missing-evidence' },
    { map: '11', revision: 9, reason: 'missing-decision' },
    { map: '11', revision: 10, reason: 'missing-evidence' },
  ])
  await writeFile(join(root, 'app.js'), 'new version')
  const rebuilt = await read()
  assert.deepEqual(rebuilt.improvements, after.improvements)
  assert.equal(reviewImprovements(rebuilt)[0].effect, 'stale')
})

test('isolates incomplete verifications without changing a valid adoption or its later review', async t => {
  const { add, read } = await project(t)
  await add(define)
  const [first] = reviewImprovements(await add(correction))
  await add(decision(first.id, 'adopt'))
  await add(report('codex', 'pass', 'first-frame.webm 120ms'))
  const valid = { decisionId: 'r4', evidenceId: 'r5', application: '改进应用见 review.log:9' }
  for (const fields of [{}, { ...valid, application: '待验证' }, { ...valid, decisionId: '' }, { ...valid, evidenceId: 5 }]) {
    await add(decision(first.id, 'verify', fields))
  }
  await add(decision(first.id, 'verify', valid))
  const state = await read()
  assert.equal(state.improvements.entries[0].status, 'active')
  assert.deepEqual(state.improvements.issues, [6, 7, 8, 9].map(revision => ({
    map: '11', revision, reason: 'invalid-verification',
  })))
  assert.equal(reviewImprovements(state)[0].effect, 'observedPass')
})

test('interrupted publication and two clients retrying one decision preserve the original records and one revision', async t => {
  const { root, read, add, prepare } = await project(t)
  const [first] = reviewImprovements(await add(correction))
  const original = await read()
  const command = await prepare(decision(first.id, 'adopt'))
  const interrupted = join(root, '.scratch', 'mattskillsdeck-v6', randomUUID() + '.tmp')
  await mkdir(interrupted)
  await writeFile(join(interrupted, 'command.json'), '{"format":4,')
  assert.deepEqual(await read(), original)
  const [a, b] = await Promise.all([factoryOperation(root, true, command), writeFactory(root, command)])
  assert.deepEqual(a, b)
  const [c, d] = await Promise.all([read(), factoryOperation(root, false)])
  assert.deepEqual(c, a)
  assert.deepEqual(d, a)
  assert.deepEqual(c.runs[0].records.slice(0, -1), original.runs[0].records)
  assert.equal(c.revision, 3)
  assert.deepEqual(c.improvements.entries[0].history.map(change => change.requestId), [command.requestId])
  await assert.rejects(writeFactory(root, { ...command, ...decision(first.id, 'revoke') }), /requestId/)
  const paused = await add(decision(first.id, 'pause'))
  assert.deepEqual(await writeFactory(root, command), paused)
  assert.deepEqual((await read()).improvements.entries[0].history.map(change => change.type), ['adopt', 'pause'])
})

test('V5 adoption stays auditable without entering same-number current work',async t=>{
  const {stat}=await import('node:fs/promises')
  const {createHash}=await import('node:crypto')
  const {readArchive}=await import('./store.mjs')
  const {root,read,add}=await project(t)
  const {dev,ino}=await stat(root)
  const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const projectId=digest([process.platform==='win32'?root.toLowerCase():root,dev,ino])
  const {head}=await read()
  let previous=projectId
  for(const [revision,action] of [create,define,failure,decision(projectId+'/11/3','adopt')].entries()){
    const path=join(root,'.scratch','mattskillsdeck-v4',String(revision+1).padStart(10,'0')+'.rev')
    await mkdir(path,{recursive:true})
    const command={projectId,head,revision,map:'11',requestId:'old-'+revision,...action}
    const entry={format:8,previous,command,version:head,at:'2026-12-14T10:00:00.000Z'}
    previous=digest(entry)
    await writeFile(join(path,'command.json'),JSON.stringify({...entry,checksum:previous}))
  }
  const before=await readArchive(root)
  assert.equal(before.archivedDecisions[0].historicalStatus,'active')
  assert.equal(before.archivedDecisions[0].scenario,define.input)
  assert.equal(before.archivedDecisions[0].status,undefined)
  assert.deepEqual((await read()).improvements.entries,[])
  await add(define)
  const [card]=reviewImprovements(await add(failure))
  await add(decision(card.id,'adopt'))
  assert.notEqual(card.id,before.archivedDecisions[0].id)
  assert.equal((await read()).improvements.entries.length,1)
  assert.deepEqual(await readArchive(root),before)
})
