import './github-read.fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, realpath, readFile, readdir, rm, symlink, unlink, utimes, writeFile } from 'node:fs/promises'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { previewId, readFactory, writeFactory } from './store.mjs'
import { seed } from './acceptance-plan.mjs'
import { factoryOperation } from './host.mjs'

async function project(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'msd-v4-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

const criterion = (id, dependsOn = [], needs = ['test']) => ({ id, text: '验收 ' + id, needs, dependsOn })
const create = (criteria = [criterion('a')]) => ({
  op: 'create', title: '显示待办', strategy: 'standard', scope: 'workflow', mode: 'interactive', criteria,
})
const command = ({ projectId, revision }, action) => ({ projectId, revision, requestId: randomUUID(), map: '23', ...action })
const apply = async (root, action) => writeFactory(root, command(await readFactory(root), action))

for (const legacy of [true,false]) test('paused plan repair retains pause and rechecks on resume, legacy='+legacy, async t => {
  const root=join(await project(t),'plan-repair')
  await mkdir(root)
  const body=join(root,'issue.txt')
  await writeFile(body,'')
  await apply(root,{...create(legacy ? [criterion('c1')] : [seed(23,'原目标',0)]),head:(await readFactory(root)).head})
  await apply(root,{op:'pause'})
  await writeFile(body,'- [ ] 新目标')
  const snapshot=await readFactory(root)
  const request=command(snapshot,{op:'revise',head:snapshot.head,confirmed:true,criteria:[seed(23,'新目标',0)]})
  await assert.rejects(writeFactory(root,request),/paused/)
  const confirmed={...request,previewId:previewId(request)}
  const mixed={...request,counterChanges:[]}
  await assert.rejects(writeFactory(root,{...mixed,previewId:previewId(mixed)}),/without counter changes/)
  await assert.rejects(writeFactory(root,{...confirmed,criteria:[seed(23,'篡改',0)]}),/Preview/)
  await assert.rejects(writeFactory(root,{...confirmed,confirmed:false}),/confirm/)
  const saved=await writeFactory(root,confirmed)
  assert.equal(saved.runs[0].paused,true)
  assert.deepEqual(saved.runs[0].available,[])
  const other=command(saved,{op:'revise',head:saved.head,confirmed:true,criteria:[...request.criteria,seed(23,'额外目标',1)]})
  await assert.rejects(writeFactory(root,{...other,previewId:previewId(other)}),/仍有效/)
  await writeFile(body,'- [ ] 再次变化')
  await assert.rejects(apply(root,{op:'resume',head:(await readFactory(root)).head}),/原票/)
  await writeFile(body,'- [ ] 新目标')
  assert.equal((await apply(root,{op:'resume',head:(await readFactory(root)).head})).runs[0].paused,false)
})

test('empty reads leave no files and a prepared map is recoverable only in its own project', async t => {
  const root = await project(t)
  const other = await project(t)
  const initial = await readFactory(root)
  assert.equal(initial.revision, 0)
  assert.deepEqual(initial.runs, [])
  assert.deepEqual(await readdir(root), [])
  const start = command(initial, create())
  await assert.rejects(writeFactory(other, start), /projectId/)
  const saved = await writeFactory(root, start)
  assert.equal(saved.revision, 1)
  assert.equal(saved.runs[0].status, 'prepared')
  assert.equal(saved.runs[0].baseline, initial.head)
  assert.deepEqual(await readFactory(root), saved)
  assert.deepEqual((await readFactory(other)).runs, [])
})

test('concurrent maps cannot overwrite each other and an identical retry is a read', async t => {
  const root = await project(t)
  const initial = await readFactory(root)
  const a = command(initial, create())
  const b = command(initial, { ...create(), map: '42' })
  const writes = await Promise.allSettled([writeFactory(root, a), writeFactory(root, b)])
  assert.equal(writes.filter(w => w.status === 'fulfilled').length, 1)
  assert.match(String(writes.find(w => w.reason).reason), /revision/)
  const [winner, retry] = writes[0].reason ? [b, a] : [a, b]
  const both = await writeFactory(root, { ...retry, revision: 1 })
  assert.equal(both.revision, 2)
  assert.deepEqual(both.runs.map(r => r.map).sort(), ['23', '42'])
  assert.deepEqual(await writeFactory(root, winner), both)
  await assert.rejects(writeFactory(root, { ...winner, title: 'changed' }), /requestId/)
  await assert.rejects(apply(root, create()), /exists/)
  assert.deepEqual(await readFactory(root), both)
})

for (const git of [false, true]) test('handoffs preserve the factory head without hiding other files in ' +
  (git ? 'a Git project' : 'a plain folder'), async t => {
  const root = await project(t)
  const run = (...args) => execFileSync('git', ['-C', root, ...args], { windowsHide: true })
  if (git) run('init', '-q')
  const head = async () => (await readFactory(root)).head
  const initial = await head()
  const id = '20261217-110010-482-map73-01234567-890'
  const folder = join(root, '.scratch', 'handoff')
  await mkdir(folder, { recursive: true })
  const file = join(folder, id + '.md')
  const claim = file + '.claim'
  const doc = [root, id, 'source-task-01'].join('\n')
  await writeFile(file, doc)
  assert.equal(await head(), initial, 'saving the document must not invalidate the plan')
  await writeFile(claim, JSON.stringify({ id, sessionId: 'next', verified: 'active', next: 'check' }))
  assert.equal(await head(), initial, 'accepting the transfer must not invalidate the plan')
  await writeFile(claim, JSON.stringify({ cancelled: true }))
  assert.equal(await head(), initial)
  await writeFile(claim, JSON.stringify({ id: 'wrong' }))
  assert.notEqual(await head(), initial)
  await unlink(claim)
  await writeFile(file, 'user notes')
  assert.notEqual(await head(), initial)
  await writeFile(file, doc)
  assert.equal(await head(), initial)
  const notes = join(folder, 'notes.md')
  await writeFile(notes, doc)
  assert.notEqual(await head(), initial)
  await unlink(notes)
  await writeFile(file + '.js', doc)
  assert.notEqual(await head(), initial)
  await unlink(file + '.js')
  if (git) {
    run('add', '-f', '--', '.scratch/handoff')
    const tracked = await head()
    assert.notEqual(tracked, initial)
    await writeFile(file, doc + '\nchanged')
    assert.notEqual(await head(), tracked)
  }
})

test('version covers HEAD, tracked and untracked bytes even when Git status stays dirty', async t => {
  const root = await project(t)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=local', '-c', 'user.email=local@example.invalid',
    '-c', 'commit.gpgsign=false', ...args], { cwd: root, windowsHide: true, encoding: 'utf8' })
  const source = join(root, 'script.js')
  const current = async () => (await readFactory(root)).head
  const empty = await current()
  await writeFile(source, 'a')
  assert.notEqual(await current(), empty, 'plain folders use content fingerprints')
  git('init', '--quiet')
  const untracked = await current()
  await writeFile(source, 'b')
  assert.notEqual(await current(), untracked)
  git('add', 'script.js')
  git('commit', '--quiet', '-m', 'fixture')
  const clean = await current()
  const saved = await apply(root, create())
  assert.equal(saved.head, clean)
  assert.equal(git('status', '--porcelain'), '')
  git('commit', '--quiet', '--allow-empty', '-m', 'new version')
  assert.notEqual(await current(), clean)
  await writeFile(source, 'x')
  await utimes(source, 1, 1)
  const dirty = await current()
  await writeFile(source, 'y')
  await utimes(source, 1, 1)
  assert.notEqual(await current(), dirty)
  await writeFile(join(root, '.gitignore'), 'ignored.txt\n')
  const beforeIgnored = await current()
  await writeFile(join(root, 'ignored.txt'), 'ignored')
  assert.equal(await current(), beforeIgnored)
})

test('validates the command, strategy and dependency graph before touching storage', async t => {
  const root = await project(t)
  const initial = await readFactory(root)
  const invalid = [
    { map: '../1' }, { map: '1e2' }, { map: 3 }, { op: 'exec' }, { requestId: '' },
    { strategy: 'danger' }, { mode: 'silent' }, { scope: 'everything' }, { title: ' ' },
    { path: 'C:/other' }, { head: 'stale' }, { criteria: [] },
    { criteria: [criterion('a'), criterion('a')] },
    { criteria: [criterion('a', ['missing'])] },
    { criteria: [criterion('a', ['b']), criterion('b', ['a'])] },
    { criteria: [criterion('a', [], ['codex'])] },
    { criteria: [criterion('a', [], ['test', 'unknown'])] },
    { criteria: [criterion('a/b')] },
  ]
  for (const fields of invalid) {
    await assert.rejects(writeFactory(root, command(initial, { ...create(), ...fields })), JSON.stringify(fields))
  }
  assert.deepEqual(await readdir(root), [])
  const prepared = await apply(root, { ...create([criterion('a', ['b']), criterion('b')]),
    mode: 'autonomous', scope: 'workflow', strategy: 'parallel' })
  const [run] = prepared.runs
  assert.equal(run.strategy, 'parallel')
  assert.deepEqual(run.available, ['b'])
  assert.deepEqual(run.criteria[0].missing, ['test', 'spec', 'quality', 'counter'])
  assert.equal(run.criteria[0].status, 'blocked')
  assert.match(run.next.join(' '), /b/)
})

const progress = (criterion, state, note = '复核当前进展', actor = 'worker') => ({
  op: 'progress', criterion, state, actor, note,
})

test('persistent runs preserve waits, blocked work and pauses without replaying tasks', async t => {
  const root = await project(t)
  const plan = [criterion('ci'), criterion('build', ['ci']), criterion('ui')]
  await apply(root, { ...create(plan), strategy: 'persistent' })
  const active = await apply(root, progress('ci', 'running'))
  assert.equal(active.runs[0].status, 'running')
  for (const state of ['running','ready','waiting','blocked']) {
    await assert.rejects(apply(root,progress('ci',state,'duplicate','second-host')),/Already running/)
  }
  await assert.rejects(apply(root, progress('build', 'running')), /depend/)
  await assert.rejects(apply(root, progress('ci', 'waiting', '')), /note/)
  const { runs: [waiting] } = await apply(root, progress('ci', 'waiting', '等待 CI #22 完成后读取结果'))
  assert.deepEqual(waiting.available, ['ui'])
  assert.match(waiting.next.join(' '), /等待 CI #22/)
  assert.match(waiting.nextEn.join(' '), /Check.*等待 CI #22/)
  assert.match(waiting.nextEn.join(' '), /build.*accept ci first/i)
  assert.match(waiting.nextEn.join(' '), /ui.*Missing.*test/)
  assert.match(waiting.next.join(' '), /ui/)
  const blocked = await apply(root, progress('ui', 'blocked', '缺少环境，核实权限'))
  assert.deepEqual(blocked.runs[0].available, [])
  assert.equal(blocked.runs[0].status, 'waiting')
  await apply(root, { op: 'pause' })
  await assert.rejects(apply(root, progress('ui', 'running')), /paused/)
  const { runs: [paused] } = await readFactory(root)
  assert.equal(paused.status, 'paused')
  assert.equal(paused.paused, true)
  assert.match(paused.nextEn.join(' '), /Paused.*resume/)
  assert.deepEqual(paused.available, [])
  const { runs: [resumed] } = await apply(root, { op: 'resume' })
  assert.equal(resumed.criteria[0].status, 'waiting')
  assert.equal(resumed.criteria[2].status, 'blocked')
  assert.equal(resumed.events.at(-1).op, 'resume')
  const ready = await apply(root, progress('ui', 'ready', '环境已恢复'))
  assert.deepEqual(ready.runs[0].available, ['ui'])
  assert.equal(ready.runs[0].status, 'ready')
  await assert.rejects(apply(root, { op: 'resume' }), /paused/)
})

const report = async (root, criterion, kind, actor, result = 'pass', proof = '运行本地回归，12 条通过') => {
  const snapshot = await readFactory(root)
  return writeFactory(root, command(snapshot, { op: 'evidence', head: snapshot.head, criterion, kind, actor, result, proof }))
}

test('history capacity includes measurement and checksum before a revision is published', async t => {
  const root = await project(t)
  let state = await apply(root, create())
  const check = { op: 'counter', caseId: 'flash', criterion: 'a', head: state.head }
  state = await writeFactory(root, command(state, { ...check, action: 'define', input: 'slow load', expected: 'no flash' }))
  while (state.revision < 32) {
    state = await writeFactory(root, command(state, progress('a', 'running', 'step ' + state.revision)))
  }
  const dir = '.scratch/mattskillsdeck-v6'
  const proof = dir + '/0000000001.rev/result.log'
  await writeFile(join(root, proof), 'passed')
  const verify = command(state, { ...check, action: 'verify', actor: 'tester', result: 'pass', actual: '无闪烁', proof: proof + ':1' })
  const digest = '0'.repeat(64)
  const bytes = Buffer.byteLength(JSON.stringify({ format: 8, previous: digest, command: verify,
    version: state.head, at: new Date().toISOString(), measurement: digest, checksum: digest }))
  // JSON whitespace counts on disk without changing checksums. Leave one byte too little.
  for (let i = 1; i <= 32; i++) {
    const path = join(root, dir, String(i).padStart(10, '0') + '.rev', 'command.json')
    const raw = await readFile(path)
    await writeFile(path, Buffer.concat([raw, Buffer.alloc(1024 ** 2 - raw.length - (i === 32 ? bytes - 1 : 0), 32)]))
  }
  await assert.rejects(writeFactory(root, verify), /history limit/)
  assert.equal((await readFactory(root)).revision, 32)
  verify.actual = 'no flash'
  assert.equal((await writeFactory(root, verify)).revision, 33)
  assert.equal((await readFactory(root)).revision, 33)
})

test('a planning run accepts definitions and planning progress, never execution or acceptance reports', async t => {
  const root = await project(t)
  execFileSync('git', ['init','-q'], {cwd:root, windowsHide:true})
  execFileSync('git', ['remote','add','origin','https://github.com/fixture-team/fixture-project.git'], {cwd:root, windowsHide:true})
  const { head } = await apply(root, { ...create(), scope: 'stage' })
  const check = { op: 'counter', criterion: 'a', caseId: 'flash', head }
  await apply(root, { ...check, action: 'define', input: 'slow load', expected: 'no flash' })
  await apply(root, { op: 'record', section: 'experiment', entry: { type: 'plan' } })
  const planning = await apply(root, progress('a', 'ready', 'Plan a slow-load test'))
  await assert.rejects(apply(root, progress('a','running')), /planning/i)
  for (const state of ['running', 'ready', 'waiting', 'blocked']) {
    const disguised = { ...progress('a', state, 'Planning'), head }
    await assert.rejects(apply(root, { ...disguised, task: 'implementation' }), /planning/i)
    await assert.rejects(apply(root, { ...disguised, inputs: { modules: [], dependencies: [] } }), /planning/i)
  }
  assert.equal((await readFactory(root)).revision, planning.revision)
  const trial = { op: 'record', section: 'experiment', entry: { type: 'trial', result: 'pass' } }
  for (const action of [
    { ...check, action: 'verify', actor: 'tester', result: 'pass', actual: 'No flash', proof: 'clip:1' },
    { ...check, action: 'repair', actor: 'tester', diagnosis: 'Slow IO', fix: 'Lazy render' },
    { op: 'record', section: 'retro', entry: { type: 'verify' } }, trial,
  ]) await assert.rejects(apply(root, action), /planning/i)
  for (const result of ['pass', 'fail']) await assert.rejects(report(root, 'a', 'test', 'tester', result), /planning/i)
  const attempt = spawnSync(process.execPath, [planning.cliPath, 'apply'], { cwd: root, windowsHide: true,
    input: JSON.stringify(command(planning, trial)), encoding: 'utf8' })
  assert.notEqual(attempt.status, 0)
  assert.match(attempt.stderr, /planning/i)
  const change = spawnSync(process.execPath, [planning.cliPath, 'apply'], { cwd: root, windowsHide: true,
    input: JSON.stringify(command(planning, { op: 'promote', confirmed: true, head })), encoding: 'utf8' })
  assert.notEqual(change.status, 0)
  assert.match(change.stderr, /panel/i)
  assert.deepEqual(await readFactory(root), planning)
})

test('a pause prevents new run material and excludes historic paused measurements from use', async t => {
  const trial = { op: 'record', section: 'experiment', entry: { type: 'trial', result: 'pass' } }
  const followup = { op: 'record', section: 'retro', entry: { type: 'verify' } }
  const root = await historicalProject(t, [create(), { op: 'pause' }, trial, { ...followup, format: 2 }])
  const paused = await readFactory(root)
  for (const action of [trial, followup, { op: 'record', section: 'correction', entry: {} }]) {
    await assert.rejects(apply(root, action), /paused/i)
  }
  assert.deepEqual(await readFactory(root), paused)
  const { runs: [resumed] } = await apply(root, { op: 'resume' })
  assert.deepEqual(resumed.records.map(r => [r.entry.type, r.unverified]), [['trial', true], ['verify', true]])
  assert.equal((await apply(root, trial)).runs[0].records.at(-1).unverified, undefined)
})

test('workflow acceptance needs a registered and verified counterexample for each goal, failures remain reportable', async t => {
  const root = await project(t)
  const { head, runs: [run] } = await apply(root, create([criterion('a'), criterion('b')]))
  assert.ok(run.criteria[0].missing.includes('counter'))
  assert.match(run.next.join(' '), /登记反例/)
  assert.match(run.nextEn.join(' '), /define a counterexample/i)
  await report(root, 'a', 'test', 'tester', 'fail', 'suite.log:22')
  await assert.rejects(report(root, 'a', 'test', 'tester'), /counter/i)
  const check = { op: 'counter', caseId: 'flash', criterion: 'a', head }
  await apply(root, { ...check, action: 'define', input: 'slow load', expected: 'no flash' })
  await report(root, 'a', 'test', 'tester')
  await assert.rejects(report(root, 'a', 'spec', 'auditor'), /counter/i)
  await apply(root, { ...check, action: 'verify', actor: 'tester', result: 'pass', actual: 'No flash', proof: 'clip:1' })
  await report(root, 'a', 'spec', 'auditor')
  const accepted = await report(root, 'a', 'quality', 'reviewer')
  assert.equal(accepted.runs[0].criteria[0].status, 'accepted')
  await assert.rejects(report(root, 'b', 'test', 'tester'), /counter/i)
  assert.deepEqual((await readFactory(root)).runs[0].available, ['b'])
})

test('only reported current tests, both independent reviews and required native results unlock dependents', async t => {
  const root = await project(t)
  await apply(root, create([criterion('ui', [], ['test', 'codex', 'dsh']), criterion('ship', ['ui'])]))
  await apply(root, progress('ui', 'running', '代码调整', 'author'))
  await verifyBoundary(root, 'ui')
  await assert.rejects(report(root, 'ui', 'spec', 'independent'), /test/)
  await assert.rejects(report(root, 'ship', 'test', 'author'), /depend/)
  await assert.rejects(report(root, 'ui', 'test', 'worker', 'pass', '   '), /proof/)
  await assert.rejects(report(root, 'ui', 'test', 'worker', 'passed'), /result/)
  await assert.rejects(apply(root, { op: 'evidence', criterion: 'ui', kind: 'test', actor: 'worker',
    proof: '12 条通过', result: 'pass' }), /head/)
  await report(root, 'ui', 'test', 'worker')
  await assert.rejects(report(root, 'ui', 'spec', ' Author '), /independent/)
  await assert.rejects(report(root, 'ui', 'quality', 'WORKER'), /independent/)
  await report(root, 'ui', 'spec', 'reviewer')
  await assert.rejects(report(root, 'ui', 'quality', 'Ｒｅｖｉｅｗ\u200ber '), /independent/)
  await assert.rejects(report(root, 'ui', 'quality', 're view er'), /independent/)
  await assert.rejects(report(root, 'ui', 'codex', 'REVIEWER'), /independent/)
  await report(root, 'ui', 'quality', 'quality-reviewer')
  const partial = await report(root, 'ui', 'codex', 'witness')
  assert.deepEqual(partial.runs[0].criteria[0].missing, ['dsh'])
  assert.equal(partial.runs[0].criteria[1].status, 'blocked')
  const { runs: [verified] } = await report(root, 'ui', 'dsh', 'witness')
  assert.equal(verified.criteria[0].status, 'accepted')
  assert.deepEqual(verified.available, ['ship'])
  assert.equal(verified.criteria[0].evidence.length, 5)
  await verifyBoundary(root, 'ship')
  await report(root, 'ship', 'test', 'worker')
  await report(root, 'ship', 'spec', 'reviewer')
  const { runs: [done] } = await report(root, 'ship', 'quality', 'quality-reviewer')
  assert.equal(done.status, 'accepted')
  assert.deepEqual(done.next, [])
  assert.deepEqual(done.nextEn, [])
  assert.equal(done.events.at(-1).head, done.head)
})

test('a witnessed failure revokes approvals in either role order, without excusing self-review on retry', async t => {
  const root = await project(t)
  await apply(root, create([criterion('ui', [], ['test', 'codex', 'dsh']), criterion('ship', ['ui'])]))
  await accept(root, 'ui')
  await report(root, 'ui', 'codex', 'tester')
  await report(root, 'ui', 'dsh', 'tester')
  assert.equal((await accept(root, 'ship')).runs[0].status, 'accepted')
  await assert.rejects(report(root, 'ui', 'codex', 'reviewer', 'fail', '未提供测试证据'), /proof/)
  const failure = await report(root, 'ui', 'codex', 'reviewer', 'fail', 'flash.webm 0.5s')
  assert.deepEqual(await readFactory(root), failure)
  assert.deepEqual(failure.runs[0].criteria.map(item => item.status), ['rework', 'blocked'])
  assert.deepEqual(failure.runs[0].available, ['ui'])
  assert.match(failure.runs[0].next.join(' '), /flash.webm/)
  await verifyBoundary(root, 'ui')
  await report(root, 'ui', 'test', 'tester')
  await assert.rejects(report(root, 'ui', 'spec', 'REVIEWER'), /independent/)
  await report(root, 'ui', 'spec', 'second')
  await report(root, 'ui', 'quality', 'third')
  for (const [kind, actor] of [['test', 'second'], ['dsh', 'fresh-quality'], ['spec', 'tester'], ['quality', 'tester']]) {
    const { runs: [run] } = await report(root, 'ui', kind, actor, 'fail', kind + '.log:21')
    assert.equal(run.status, 'rework')
    assert.equal(run.events.at(-1).actor, actor)
    await report(root, 'ui', 'test', 'tester')
    await verifyBoundary(root, 'ui')
    await assert.rejects(report(root, 'ui', 'spec', actor), /independent/)
    await report(root, 'ui', 'spec', 'fresh-spec')
    await report(root, 'ui', 'quality', kind === 'test' ? 'fresh-quality' : 'other-auditor')
  }
  await report(root, 'ui', 'codex', 'tester')
  assert.deepEqual((await report(root, 'ui', 'dsh', 'tester')).runs[0].available, ['ship'])
})

test('native observations count as testing across both hosts and retests, in either review order', async t => {
  const root = await project(t)
  await apply(root, create([criterion('ui', [], ['test', 'codex', 'dsh'])]))
  await verifyBoundary(root, 'ui')
  await report(root, 'ui', 'codex', 'Native Reviewer')
  await report(root, 'ui', 'dsh', 'Native Reviewer')
  await report(root, 'ui', 'test', 'tester')
  await assert.rejects(report(root, 'ui', 'spec', 'native   reviewer'), /independent/)
  await report(root, 'ui', 'quality', 'auditor')
  await assert.rejects(report(root, 'ui', 'spec', 'AUDITOR'), /independent/)
  await assert.rejects(report(root, 'ui', 'dsh', 'auditor'), /independent/)
  await report(root, 'ui', 'test', 'tester')
  await verifyBoundary(root, 'ui')
  await assert.rejects(report(root, 'ui', 'quality', 'native reviewer'), /independent/)
  await report(root, 'ui', 'spec', 'first')
  await report(root, 'ui', 'quality', 'second')
  await report(root, 'ui', 'codex', 'tester')
  const done = await report(root, 'ui', 'dsh', 'tester')
  assert.equal(done.runs[0].status, 'accepted')
})

async function verifyBoundary(root, criterion) {
  const { head, runs: [run] } = await readFactory(root)
  const check = { op: 'counter', caseId: 'boundary', criterion, head }
  if (!run.criteria.find(item => item.id === criterion).counters.length) {
    await apply(root, { ...check, action: 'define', input: 'Missing parent', expected: 'Keep child visible' })
  }
  await apply(root, { ...check, action: 'verify', actor: 'tester', result: 'pass',
    actual: 'Child remains visible', proof: 'trace.log:8' })
}

async function accept(root, criterion) {
  await verifyBoundary(root, criterion)
  await report(root, criterion, 'test', 'worker')
  await report(root, criterion, 'spec', 'reviewer')
  return report(root, criterion, 'quality', 'quality-reviewer')
}

test('workspace drift invalidates approvals while preserving evidence history and explicit pause', async t => {
  const root = await project(t)
  await apply(root, create([criterion('a'), criterion('b', ['a'])]))
  await accept(root, 'a')
  const before = await accept(root, 'b')
  await apply(root, { op: 'pause' })
  await writeFile(join(root, 'new.ts'), 'changed')
  const paused = await readFactory(root)
  assert.equal(paused.runs[0].status, 'paused')
  assert.deepEqual(paused.runs[0].criteria[0].evidence, [])
  await assert.rejects(report(root, 'a', 'test', 'worker'), /paused/)
  const changed = await apply(root, { op: 'resume' })
  assert.equal(changed.runs[0].status, 'stale')
  assert.equal(changed.runs[0].head, before.head)
  assert.deepEqual(changed.runs[0].available, ['a'])
  assert.deepEqual(changed.runs[0].criteria[0].missing, ['test', 'spec', 'quality', 'counter:boundary'])
  await assert.rejects(apply(root, { op: 'evidence', criterion: 'a', kind: 'test', actor: 'worker',
    proof: '指向旧测试结果', result: 'pass', head: before.head }), /head/)
  const current = await accept(root, 'a')
  assert.equal(current.runs[0].head, current.head)
  assert.equal(current.runs[0].criteria[1].status, 'stale')
  assert.equal(current.runs[0].events.filter(e => e.op === 'evidence').length, 9)
  assert.equal((await accept(root, 'b')).runs[0].status, 'accepted')
})

test('a started dependent can record a wait or blocker after code changes, but cannot proceed until rechecked', async t => {
  const root = await project(t)
  await apply(root, create([criterion('a'), criterion('b', ['a']), criterion('c', ['a'])]))
  await accept(root, 'a')
  await apply(root, progress('b', 'running'))
  await writeFile(join(root, 'b.js'), 'updated')
  await assert.rejects(apply(root, progress('a','running')), /stale head/i)
  const waiting = await apply(root, progress('b', 'waiting', 'CI #21 pending, checkpoint 3'))
  assert.equal(waiting.runs[0].criteria[1].status, 'waiting')
  assert.deepEqual(waiting.runs[0].criteria[1].blockedBy, ['a'])
  assert.match(waiting.runs[0].next.join(' '), /CI #21/)
  assert.match(waiting.runs[0].nextEn.join(' '), /Accept a first/)
  await assert.rejects(apply(root, progress('c', 'waiting')), /depend/)
  await assert.rejects(apply(root, progress('b', 'running')), /depend/)
  await assert.rejects(apply(root, progress('b', 'ready')), /depend/)
  await assert.rejects(report(root, 'b', 'test', 'tester'), /depend/)
  const blocked = await apply(root, progress('b', 'blocked', 'CI #21 needs a worker'))
  assert.deepEqual(await readFactory(root), blocked)
  assert.deepEqual(blocked.runs[0].available, ['a'])
  const restored = await accept(root, 'a')
  assert.equal(restored.runs[0].criteria[1].status, 'blocked')
  assert.match(restored.runs[0].nextEn.join(' '), /CI #21 needs a worker/)
  await apply(root, progress('b', 'ready', 'CI #21 finished'))
  assert.equal((await accept(root, 'b')).runs[0].criteria[1].status, 'accepted')
})

test('a failure reopens only affected work and requires fresh tests and review', async t => {
  const root = await project(t)
  await apply(root, create([criterion('a'), criterion('b', ['a']), criterion('c')]))
  await accept(root, 'a')
  await accept(root, 'b')
  await accept(root, 'c')
  const { runs: [failed] } = await report(root, 'a', 'quality', 'quality-reviewer', 'fail', '展开时出现瞬时闪烁')
  assert.equal(failed.status, 'rework')
  assert.equal(failed.criteria[0].status, 'rework')
  assert.equal(failed.criteria[1].status, 'blocked')
  assert.equal(failed.criteria[2].status, 'accepted')
  assert.match(failed.next.join(' '), /瞬时闪烁/)
  assert.match(failed.nextEn.join(' '), /Diagnose.*瞬时闪烁/)
  await assert.rejects(report(root, 'a', 'quality', 'quality-reviewer'), /test/)
  const fresh = await accept(root, 'a')
  assert.equal(fresh.runs[0].criteria[1].status, 'stale')
  const done = await accept(root, 'b')
  assert.equal(done.runs[0].status, 'accepted')
  const reopen = await apply(root, progress('a', 'running', '修复反例', 'reviewer'))
  assert.equal(reopen.runs[0].criteria[0].evidence.length, 0)
  await report(root, 'a', 'test', 'worker')
  await verifyBoundary(root, 'a')
  await assert.rejects(report(root, 'a', 'spec', 'reviewer'), /independent/)
})

test('a frozen revision keeps unrelated evidence and invalidates transitive dependents', async t => {
  const root = await project(t)
  const criteria = [criterion('a'), criterion('b', ['a']), criterion('c', ['b']), criterion('d')]
  await apply(root, create(criteria))
  for (const c of criteria) await accept(root, c.id)
  await apply(root, { op: 'pause' })
  const changed = [{ ...criteria[0], text: '新的标准' }, ...criteria.slice(1)]
  const revision = { op: 'revise', criteria: changed, confirmed: true, head: (await readFactory(root)).head }
  const { runs: [revised] } = await apply(root, revision)
  assert.equal(revised.status, 'paused')
  assert.deepEqual(revised.criteria.map(c => c.evidence.length), [0, 0, 0, 3])
  assert.deepEqual(revised.events.at(-1).affected, ['a', 'b', 'c'])
  assert.equal(revised.events[0].criteria[0].text, '验收 a')
  const resumed = await apply(root, { op: 'resume' })
  assert.deepEqual(resumed.runs[0].available, ['a'])
  assert.equal(resumed.runs[0].status, 'stale')
  await assert.rejects(apply(root, revision), /unchanged/)
})

test('records are versioned local data, bounded, replayable and never counted as test results', async t => {
  const root = await project(t)
  await apply(root, create())
  const record = entry => ({ op: 'record', section: 'media', entry })
  const entry = { title: 'sample', proof: 'pass', rows: ['clip', 1, true, null], literal: '/outside' }
  const saved = await apply(root, record(entry))
  const run = saved.runs[0]
  assert.equal(run.status, 'prepared')
  assert.equal(run.records[0].requestId, run.events.at(-1).requestId)
  assert.equal(run.records[0].revision, saved.revision)
  assert.equal(run.records[0].head, saved.head)
  assert.deepEqual(run.records[0].entry, entry)
  assert.deepEqual(run.criteria[0].missing, ['test', 'spec', 'quality', 'counter'])
  for (const malformed of [
    null, [], 123, { invalid: undefined }, { invalid: Infinity }, { invalid: new Date() },
    { invalid: JSON.parse('{"__proto__":{}}') }, { invalid: 'x'.repeat(16385) },
    { large: Array(512).fill('x'.repeat(256)) }, { list: Array(513).fill(false) },
    JSON.parse('{"x":'.repeat(14) + 'null' + '}'.repeat(14)),
  ]) await assert.rejects(apply(root, record(malformed)))
  await assert.rejects(apply(root, { ...record(entry), section: 'execute' }))
  assert.deepEqual(await readFactory(root), saved)
})

test('project storage rejects junctions instead of following data through links', async t => {
  const root = await project(t)
  const outside = await project(t)
  const scratch = join(root, '.scratch')
  const dir = join(scratch, 'mattskillsdeck-v6')
  const rev = join(dir, '0000000001.rev')
  const initial = await readFactory(root)
  for (const level of [scratch, dir, rev, join(rev, 'command.json')]) {
    try {
      await symlink(outside, level, 'junction')
    } catch (error) {
      if (error.code !== 'EPERM') throw error
      return t.skip('This sandbox forbids symlink fixtures; verify on a native filesystem')
    }
    await assert.rejects(readFactory(root), /link|directory/)
    await assert.rejects(writeFactory(root, command(initial, create())), /link|directory/)
    assert.deepEqual(await readdir(outside), [])
    await unlink(level)
    await mkdir(level)
  }
})

test('project storage rejects foreign and corrupted history instead of silently restarting', async t => {
  const root = await project(t)
  const outside = await project(t)
  const scratch = join(root, '.scratch')
  const good = await apply(root, create())
  const data = join(scratch, 'mattskillsdeck-v6')
  await cp(scratch, join(outside, '.scratch'), { recursive: true })
  await assert.rejects(readFactory(outside), /projectId/)
  const first = join(data, '0000000001.rev', 'command.json')
  const content = await readFile(first, 'utf8')
  await writeFile(first, content.replace('显示待办', '错误目标'))
  await assert.rejects(readFactory(root), /corrupt|checksum/)
  await assert.rejects(writeFactory(root, command(good, { op: 'pause' })))
  await writeFile(first, content)
  assert.deepEqual(await readFactory(root), good)
  await mkdir(join(data, '0000000003.rev'))
  await assert.rejects(readFactory(root), /revision/)
})

test('CLI receives exactly one JSON command from stdin and can recover a lost reply across processes', async t => {
  const root = await project(t)
  const initial = await readFactory(root)
  const cli = (args, input = '') => spawnSync(process.execPath, ['--import',new URL('./github-read.fixture.mjs',import.meta.url).href,initial.cliPath, ...args],
    { input, encoding: 'utf8', windowsHide: true, cwd: root })
  const help = cli(['help'])
  assert.equal(help.status, 0, help.stderr)
  for (const token of ['projectId', 'revision', 'requestId', 'head', 'pause', 'progress', 'evidence', 'revise', 'record']) {
    assert.ok(help.stdout.includes(token))
  }
  assert.deepEqual(JSON.parse(cli(['status']).stdout), initial)
  const request = JSON.stringify(command(initial, create()))
  for (const [args, input] of [[['apply'], request + '\n' + request], [['apply'], 'not JSON'],
    [['apply'], ' '.repeat(1024 ** 2 + 1)], [['apply', '--root=..'], request], [['exec'], 'whoami']]) {
    const bad = cli(args, input)
    assert.notEqual(bad.status, 0)
    assert.equal(bad.stdout, '')
    assert.match(bad.stderr, /help/)
  }
  assert.deepEqual(await readdir(root), [])
  assert.match(cli(['apply'], request).stderr, /Git/)
  execFileSync('git', ['init','-q'], {cwd:root,windowsHide:true})
  assert.match(cli(['apply'], JSON.stringify(command(await readFactory(root),create()))).stderr, /远端/)
  execFileSync('git', ['remote','add','origin','https://github.com/fixture-team/fixture-project.git'], {cwd:root,windowsHide:true})
  const boundRequest = JSON.stringify(command(await readFactory(root),create()))
  const first = cli(['apply'], boundRequest)
  assert.equal(first.status, 0, first.stderr)
  const saved = JSON.parse(first.stdout)
  assert.equal(saved.revision, 1)
  assert.deepEqual(JSON.parse(cli(['apply'], boundRequest).stdout), saved)
  const waiting = JSON.stringify(command(saved, progress('a', 'waiting', 'CI #23 仍在排队')))
  assert.notEqual(cli(['apply'], waiting).status, 0)
  const resumed = JSON.parse(cli(['status']).stdout)
  assert.deepEqual(resumed,saved)
})

test('project storage rejects Git-tracked paths replaced by a linked ancestor', async t => {
  const root = await project(t)
  const outside = await project(t)
  const nested = join(root, 'nested')
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true })
  git('init', '--quiet')
  await mkdir(nested)
  await writeFile(join(nested, 'source.txt'), 'original')
  git('add', 'nested')
  await rm(nested, { recursive: true })
  await writeFile(join(outside, 'source.txt'), 'unrelated')
  try {
    await symlink(outside, nested, 'junction')
  } catch (error) {
    if (error.code !== 'EPERM') throw error
    return t.skip('This sandbox forbids symlink fixtures; verify on a native filesystem')
  }
  await assert.rejects(readFactory(root), /link|directory/)
})

test('simultaneous initial retries recover one committed event even with an interrupted temp file', async t => {
  const root = await project(t)
  const initial = await readFactory(root)
  const first = command(initial, create())
  const replies = await Promise.all(Array.from({ length: 10 }, () => writeFactory(root, first)))
  for (const reply of replies) assert.deepEqual(reply, replies[0])
  assert.equal(replies[0].revision, 1)
  await mkdir(join(root, '.scratch', 'mattskillsdeck-v6', randomUUID() + '.tmp'))
  const paused = await apply(root, { op: 'pause' })
  assert.equal(paused.revision, 2)
  assert.deepEqual(await writeFactory(root, first), paused)
  assert.deepEqual(await readFactory(root + '/'), paused)
})

test('missing-evidence statements cannot complete acceptance, while short observations and references can', async t => {
  const root = await project(t)
  await apply(root, create([criterion('a'), criterion('b', ['a'])]))
  await verifyBoundary(root, 'a')
  for (const proof of [
    '尚无证据', '未提供测试证据', '无证据，未验证', '尚未取得测试结果', '暂无有效证据', '测试证据尚未提供',
    '无测试证据。还未复测。', '未测试且未验证', 'No test evidence', 'no test evidence available',
    'Not yet verified, no test results.', 'Test evidence not provided', 'No evidence and not yet tested',
    'ＰＡＳＳ： 无证据 / not verified', '测试结果：暂无', 'Evidence: none', '尚未实测，待确认',
    '没测', '未做测试', '没跑测试', '还没测呢', '已跳过，暂无数据', '检查已经跳过了', '测试未做，无结果或资料',
    '没有测试记录，也没有相关资料', '未实际执行过测试', '这次没有进行任何实测', '暂时不测', '未拿到数据',
    'tests skipped', 'no data', 'no results', 'checks were skipped', 'I did not run any tests',
    'We haven’t tested it yet', 'No information available', 'Testing was skipped and results are unavailable.',
    '还没跑，no data / 未验证', '通过了', '已完成', '啊', '呢。', '…🤔！', 'done', 'All tests passed', 'ok, yep',
    '尚未得到测试结果', '测试尚未开始', '测试没有做完', '未验证，暂无可核查的证据。', '未执行完测试',
    'Nothing tested', 'Tests have not been performed', 'nothing to report', 'test not started', 'Not yet validated',
    'ok for now', 'not enough data', 'No tests were carried out', '尚未通过测试', '测试尚未通过',
    '未核实测试', '未核实测试数据', '待核实测量', 'DSH 未核实测试',
  ]) await assert.rejects(report(root, 'a', 'test', 'worker', 'pass', proof), /proof/, proof)
  assert.deepEqual((await readFactory(root)).runs[0].available, ['a'])
  await report(root, 'a', 'test', 'worker', 'pass', '无闪现')
  await report(root, 'a', 'spec', 'reviewer', 'pass', 'No evidence of a flash in frames 1–40')
  const accepted = await report(root, 'a', 'quality', 'auditor', 'pass', 'review.log:42')
  assert.deepEqual(accepted.runs[0].available, ['b'])
})

test('host and review labels with only a status cannot supply the final approval', async t => {
  for (const [missing, placeholders, observation] of [
    ['dsh', ['未验收', '尚未进行原生验收', 'DSH 未实测', 'native acceptance not performed', '原生验收尚未完成',
      '未验收。尚无证据', 'DSH：未实测', 'DSH', 'DeepSeek Harness native checks pending'], '第 5 帧未见闪现'],
    ['codex', ['Codex 尚未验证', 'Codex', 'Ｃｏｄｅｘ：原生验收通过'], 'test.log'],
    ['spec', ['not reviewed', 'review pending', '尚未评审', '验收待定', '规格审查', 'spec review passed'],
      '原生验收记录第 3 行：待办可见'],
    ['quality', ['quality: not reviewed', 'quality', '独立代码质量审查通过', 'Quality review complete'], 'quality.log'],
  ]) {
    const root = await project(t)
    await apply(root, create([criterion('ui', [], ['test', 'codex', 'dsh']), criterion('ship', ['ui'])]))
    await verifyBoundary(root, 'ui')
    for (const kind of ['test', 'spec', 'quality', 'codex', 'dsh']) {
      if (kind !== missing) await report(root, 'ui', kind, kind)
    }
    const pending = await readFactory(root)
    for (const proof of placeholders) await assert.rejects(report(root, 'ui', missing, missing, 'pass', proof), /proof/, proof)
    assert.deepEqual(await readFactory(root), pending)
    assert.deepEqual(pending.runs[0].criteria[0].missing, [missing])
    assert.deepEqual(pending.runs[0].criteria[1].blockedBy, ['ui'])
    const verified = await report(root, 'ui', missing, missing, 'pass', observation)
    assert.deepEqual(verified.runs[0].available, ['ship'])
  }
})

test('passing labels alone and invisible placeholders do not count as evidence', async t => {
  const root = await project(t)
  await apply(root, create())
  await verifyBoundary(root, 'a')
  for (const placeholder of ['未测', '尚未实测', 'not measured', 'not yet tested', 'NOT TESTED YET.', '尚未进行测试',
    '尚 未 测 量。', 'not yet verified', '还未复测', 'unmeasured', 'pass', '  通过 ', 'OK', '待验证', '\u200B', 'N/A', ' no \nevidence. ', '待 验证。', '没有证据', '未知', 'no  evidence.',
    '未提\u200b供！', 'Ｎｏｔ　ｖｅｒｉｆｉｅｄ…', 'Evidence missing', '未测试', '暂 无', 'N / A', 'not tested']) {
    await assert.rejects(report(root, 'a', 'test', 'worker', 'pass', placeholder), /proof/)
  }
  await report(root, 'a', 'test', 'worker', 'pass', 'node --test ui.test.mjs，12/12，内存尚未实测')
  await assert.rejects(report(root, 'a', 'spec', 'wo\u200Brker'), /independent/)
  await assert.rejects(report(root, 'a', 'spec', '\u200B'), /actor/)
})

// Build a pre-upgrade on-disk fixture. All observations below go through the public store.
async function historicalProject(t, actions) {
  const root = await project(t)
  const { projectId, head } = await readFactory(root)
  let previous = projectId
  for (const [revision, { format = 1, ...action }] of actions.entries()) {
    const dir = join(root, '.scratch', 'mattskillsdeck-v6', String(revision + 1).padStart(10, '0') + '.rev')
    await mkdir(dir, { recursive: true })
    const entry = { format, previous, command: command({ projectId, revision }, { head, ...action }),
      version: head, at: '2026-12-14T10:00:00.000Z' }
    previous = createHash('sha256').update(JSON.stringify(entry)).digest('hex')
    await writeFile(join(dir, 'command.json'), JSON.stringify({ ...entry, checksum: previous }))
  }
  return root
}

test('out-of-scope stage measurements stay in history without consuming the future workflow budget', async t => {
  const check = { op: 'counter', caseId: 'boundary', criterion: 'a' }
  const define = { ...check, action: 'define', input: 'slow read', expected: 'no flash' }
  const failure = { ...check, action: 'verify', actor: 'reviewer', result: 'fail', actual: 'flash', proof: 'old.webm:3', format: 2 }
  const repair = { ...check, action: 'repair', actor: 'quality-reviewer', diagnosis: 'late data', fix: 'defer rows', format: 2 }
  const root = await historicalProject(t, [
    { ...create([criterion('a'), criterion('b')]), scope: 'stage' }, define,
    { op: 'evidence', kind: 'test', criterion: 'a', actor: 'other', proof: 'old.log', result: 'fail' },
    failure, repair, failure, { ...progress('b', 'waiting', 'CI #7'), format: 2 },
  ])
  const before = await readFactory(root)
  const { runs: [run] } = await factoryOperation(root, true, command(before, { op: 'promote', confirmed: true, head: before.head }))
  assert.deepEqual(run.records.slice(1).map(r => [r.unverified, r.entry.round]), [[true, 0], [true, 1], [true, 1]])
  assert.equal(run.events[2].unverified, true)
  assert.equal(run.records.at(-1).entry.proof, 'old.webm:3')
  assert.equal(run.criteria[1].note, 'CI #7')
  assert.deepEqual(run.criteria[0].contributors, [])
  assert.deepEqual(run.criteria[0].evidence, [])
  assert.deepEqual(run.criteria[0].counters, [{ caseId: 'boundary', input: 'slow read', expected: 'no flash', round: 0, status: 'pending' }])
  assert.doesNotMatch(run.next.join(' '), /old.webm|返工/)
  const accepted = await accept(root, 'a')
  assert.equal(accepted.runs[0].criteria[0].status, 'accepted')
  assert.deepEqual(await readFactory(root), accepted)

  // The identical fail/repair chain was authorized in a full workflow.
  const workflow = await historicalProject(t, [create(), define, failure, repair, failure])
  const previous = await readFactory(workflow)
  const [counter] = previous.runs[0].criteria[0].counters
  assert.deepEqual([counter.status, counter.round, counter.proof], ['failed', 1, failure.proof])
  await assert.rejects(verifyBoundary(workflow, 'a'), /repair/i)
})

test('replays legacy reports without granting invalid approvals or unlocking their dependents', async t => {
  const claims = (criterion, { proof = 'tests.log:12', quality = 'quality-reviewer' } = {}) => [
    { op: 'evidence', criterion, kind: 'test', result: 'pass', actor: 'tester', proof },
    { op: 'evidence', criterion, kind: 'spec', result: 'pass', actor: 'reviewer', proof: 'spec.md:30' },
    { op: 'evidence', criterion, kind: 'quality', result: 'pass', actor: quality, proof: 'review.md:42' },
  ]
  const actions = [
    create([criterion('a'), criterion('b', ['a']), criterion('c'), criterion('d'), criterion('e'), criterion('f')]),
    ...claims('a', { quality: 'REVIEWER' }), ...claims('b'), ...claims('c', { proof: 'no  evidence.' }),
    { op: 'counter', criterion: 'd', action: 'define', caseId: 'flash', input: 'load', expected: 'no flash' },
    { op: 'counter', criterion: 'd', action: 'verify', caseId: 'flash', actual: 'no flash', proof: 'clip:3', actor: 'tester', result: 'pass' },
    ...claims('d'), ...claims('e', { quality: 'Tes ter' }),
    { op: 'counter', criterion: 'f', action: 'define', caseId: 'flash', input: 'load', expected: 'no flash' },
    { op: 'counter', criterion: 'f', action: 'verify', caseId: 'flash', actual: '未知', proof: 'clip:2', actor: 'tester', result: 'pass' },
    ...claims('f'), { op: 'pause' },
  ]
  const root = await historicalProject(t, actions)
  const old = await readFactory(root)
  const [run] = old.runs
  assert.equal(old.revision, actions.length)
  assert.equal(run.status, 'paused')
  assert.deepEqual(run.criteria.map(c => c.status), ['stale', 'blocked', 'stale', 'accepted', 'stale', 'stale'])
  assert.equal(run.criteria[5].counters[0].status, 'pending')
  assert.equal(run.events.find(e => e.criterion === 'c').proof, 'no  evidence.')
  assert.deepEqual(await readFactory(root), old)
  await apply(root, { op: 'resume' })
  await assert.rejects(report(root, 'b', 'test', 'tester'), /depend/)
  await assert.rejects(report(root, 'a', 'test', 'tester', 'pass', '没有证据'), /proof/)
  await accept(root, 'a')
  const upgraded = await readFactory(root)
  assert.deepEqual(upgraded.runs[0].criteria.map(c => c.status), ['accepted', 'stale', 'stale', 'accepted', 'stale', 'stale'])
})

test('old dependency reports remain readable across both format upgrades, without preserving obsolete approval', async t => {
  const check = { op: 'counter', criterion: 'a', caseId: 'boundary' }
  const actions = [
    create([criterion('a'), criterion('b', ['a'])]),
    { ...check, action: 'define', input: 'Missing parent', expected: 'Keep child visible' },
    { ...check, action: 'verify', actor: 'tester', actual: 'Child remains visible', proof: 'clip:1', result: 'pass' },
    ...['test', 'spec', 'quality'].map(kind => ({ op: 'evidence', criterion: 'a', kind, actor: kind,
      result: 'pass', proof: kind === 'test' ? '尚未实测' : kind + '.log:2' })),
    { ...progress('b', 'running'), format: 2 },
    { ...progress('b', 'waiting', 'CI #42'), format: 2 },
  ]
  const root = await historicalProject(t, actions)
  const old = await readFactory(root)
  assert.equal(old.revision, actions.length)
  assert.equal(old.runs[0].criteria[0].status, 'stale')
  assert.deepEqual(old.runs[0].criteria[1].blockedBy, ['a'])
  assert.equal(old.runs[0].criteria[1].note, 'CI #42')
  await assert.rejects(apply(root, progress('b', 'ready')), /depend/)
  const paused = await apply(root, { op: 'pause' })
  assert.deepEqual(await readFactory(root), paused)
  await apply(root, { op: 'resume' })
  await accept(root, 'a')
  assert.equal((await readFactory(root)).runs[0].criteria[1].status, 'waiting')
})

test('a missing report from format 2 is rechecked only after replaying dependent history', async t => {
  const counter = { op: 'counter', caseId: 'boundary', criterion: 'a' }
  const actions = [
    create([criterion('a'), criterion('b', ['a'])]),
    { ...counter, action: 'define', input: 'load', expected: 'no flash' },
    { ...counter, action: 'verify', actor: 'tester', result: 'pass', actual: 'No flash', proof: 'clip:1' },
    ...['test', 'spec', 'quality'].map(kind => ({ format: 2, op: 'evidence', kind, actor: kind, criterion: 'a',
      result: 'pass', proof: kind === 'test' ? '尚未取得实际测试结果，证据：N/A' : kind + '.log:2' })),
    { ...progress('b', 'running'), format: 2 }, { ...progress('b', 'waiting', 'CI #9'), format: 2 },
  ]
  const root = await historicalProject(t, actions)
  const { runs: [run] } = await readFactory(root)
  assert.equal(run.events[3].unverified, true)
  assert.equal(run.criteria[0].status, 'stale')
  assert.deepEqual(run.criteria[1].blockedBy, ['a'])
  assert.equal(run.criteria[1].note, 'CI #9')
  const fixed = await accept(root, 'a')
  assert.deepEqual(await readFactory(root), fixed)
  assert.equal(fixed.runs[0].criteria[1].status, 'waiting')
})

test('a status-only approval stays in history but cannot authorize dependents after replay through format 4', async t => {
  for (const format of [1, 2, 3, 4]) {
    const counter = { op: 'counter', caseId: 'boundary', criterion: 'a' }
    const actions = [
      create([criterion('a'), criterion('b', ['a'])]),
      { ...counter, action: 'define', input: 'load', expected: 'no flash' },
      { ...counter, action: 'verify', actor: 'tester', result: 'pass', actual: 'No flash', proof: 'clip:1' },
      ...['test', 'spec', 'quality'].map(kind => ({ op: 'evidence', kind, actor: kind, criterion: 'a',
        result: 'pass', proof: kind === 'spec' ? 'review pending' : kind + '.log' })),
    ].map(action => ({ ...action, format }))
    const root = await historicalProject(t, [...actions, { ...progress('b', 'waiting', 'CI #9'), format: 4 }])
    const { runs: [run] } = await readFactory(root)
    assert.equal(run.events[4].unverified, true)
    assert.equal(run.criteria[0].status, 'stale')
    assert.deepEqual(run.criteria[1].blockedBy, ['a'])
    assert.equal(run.criteria[1].note, 'CI #9')
    await assert.rejects(apply(root, progress('b', 'ready')), /depend/)
    const fixed = await accept(root, 'a')
    assert.equal(fixed.runs[0].criteria[1].status, 'waiting')
    assert.deepEqual(await readFactory(root), fixed)
  }
})

test('a previously missed trial conflict revokes only its branch after replaying format 3', async t => {
  const approvals = criterion => [
    { op: 'counter', criterion, caseId: 'boundary', action: 'define', input: 'load', expected: 'no flash' },
    { op: 'counter', criterion, caseId: 'boundary', action: 'verify', result: 'pass', actor: 'tester',
      actual: 'No flash', proof: 'clip:1' },
    ...['test', 'spec', 'quality'].map(kind => ({ op: 'evidence', criterion, kind, actor: kind,
      result: 'pass', proof: kind + '.log:2' })),
  ]
  const controls = { baseline: 'v1', conditions: 'five loads', metric: 'load time', unit: 'ms', direction: 'min' }
  const record = { op: 'record', section: 'experiment' }
  const trial = { ...controls, type: 'trial', planId: 'plan-a', candidate: 'fold', source: 'sha-a', value: 7,
    result: 'pass', proof: 'trace.json:2', tradeoffs: 'uses more memory' }
  const measured = { ...record, actor: 'Ｓ p ec', entry: { ...trial, attempt: 2 } }
  for (const format of [2, 3]) {
    const actions = [
      ...[
        { ...create([criterion('a'), criterion('b', ['a']), criterion('c')]), scope: format === 3 ? 'stage' : 'workflow' },
        ...(format === 3 ? [{ op: 'promote', confirmed: true }] : []),
        { ...record, requestId: 'plan-a', entry: { ...controls, type: 'plan', criterion: 'a', goal: '验收 a', repeats: 2,
          candidates: [{ name: 'fold', isolation: 'A' }, { name: 'check', isolation: 'B' }] } },
        { ...record, actor: 'prior', entry: { ...trial, attempt: 1, proof: 'no data' } },
        ...(format === 3 ? [...approvals('a'), measured] : [measured, ...approvals('a')]),
      ].map(action => ({ ...action, format })),
      ...[...approvals('b'), ...approvals('c'), { op: 'pause' }].map(action => ({ ...action, format: 3 })),
    ]
    const root = await historicalProject(t, actions)
    const { runs: [run] } = await readFactory(root)
    assert.equal(run.events.length, actions.length)
    assert.equal(run.status, 'paused')
    assert.equal(run.scope, 'workflow')
    assert.deepEqual(run.criteria.map(c => c.status), ['stale', 'blocked', 'accepted'])
    assert.deepEqual(run.events.filter(e => e.unverified).map(e => [e.criterion, e.kind]), [['a', 'spec']])
    assert.deepEqual(run.criteria[1].evidence, [])
    await apply(root, { op: 'resume' })
    await verifyBoundary(root, 'a')
    await report(root, 'a', 'test', 'tester')
    await assert.rejects(report(root, 'a', 'spec', 'spec'), /independent/)
    await report(root, 'a', 'spec', 'external')
    const corrected = await report(root, 'a', 'quality', 'quality')
    assert.deepEqual(corrected.runs[0].criteria.map(c => c.status), ['accepted', 'stale', 'accepted'])
    assert.deepEqual(await readFactory(root), corrected)
  }
})

// On-disk compatibility contract with the other host while updating both clients.
async function storedFormat(root, revision) {
  const dir = String(revision).padStart(10, '0') + '.rev'
  const path = join(root, '.scratch', 'mattskillsdeck-v6', dir, 'command.json')
  return JSON.parse(await readFile(path, 'utf8')).format
}

test('ordinary reports still round-trip in format 4 while a newly invalid repair needs a durable upgrade', async t => {
  const root = await project(t)
  await apply(root, create())
  const ordinary = await accept(root, 'a')
  assert.equal(await storedFormat(root, ordinary.revision), 4)
  assert.deepEqual(await readFactory(root), ordinary)

  const counter = { op: 'counter', caseId: 'boundary', criterion: 'a' }
  const verify = { ...counter, action: 'verify', actor: 'tester' }
  const repair = { ...counter, action: 'repair', actor: 'engineer', diagnosis: 'late data', fix: 'delay render' }
  const broken = await historicalProject(t, [
    create(), { ...counter, action: 'define', input: 'load', expected: 'no flash' },
    { ...verify, result: 'fail', actual: 'flash', proof: 'old.webm' },
    { ...repair, fix: 'DSH 未实测' },
    { ...verify, result: 'pass', actual: 'no flash', proof: 'after.webm' },
  ].map(action => ({ ...action, format: 4 })))
  const { runs: [run] } = await readFactory(broken)
  assert.equal(run.criteria[0].counters[0].status, 'failed')
  assert.equal(run.records.at(-1).unverified, true)
  await writeFile(join(broken, 'fixed.js'), 'renderWhenReady()')
  const fixed = await apply(broken, { ...repair, head: (await readFactory(broken)).head })
  assert.equal(fixed.runs[0].criteria[0].counters[0].round, 2)
  assert.equal(await storedFormat(broken, 5), 4)
  assert.equal(await storedFormat(broken, 6), 5)
  assert.deepEqual(await readFactory(broken), fixed)
  const done = await accept(broken, 'a')
  assert.equal(done.runs[0].status, 'accepted')
  assert.equal(await storedFormat(broken, done.revision), 5)
  assert.deepEqual(await readFactory(broken), done)
})

test('trial participation is replayed under the reported format without granting a new status-only claim', async t => {
  const controls = { baseline: 'v1', conditions: 'three loads', metric: 'time', unit: 'ms', direction: 'min' }
  const record = { op: 'record', section: 'experiment' }
  const plan = { ...record, requestId: 'plan', entry: { ...controls, type: 'plan', criterion: 'a', goal: '验收 a',
    repeats: 2, candidates: [{ name: 'fold', isolation: 'A' }, { name: 'check', isolation: 'B' }] } }
  const trial = { ...record, actor: 'reviewer', entry: { ...controls, type: 'trial', planId: 'plan', candidate: 'fold',
    source: 'sha-a', attempt: 1, value: 7, result: 'pass', proof: 'DSH 未实测', tradeoffs: 'higher memory' } }
  const old = await historicalProject(t, [create(), plan, trial].map(action => ({ ...action, format: 4 })))
  await verifyBoundary(old, 'a')
  await report(old, 'a', 'test', 'worker')
  await assert.rejects(report(old, 'a', 'spec', 'reviewer'), /independent/)

  // A new incomplete trial can be kept for diagnosis. Its actor has not
  // submitted a measurement and that decision must survive a restart.
  const root = await project(t)
  await apply(root, create())
  await apply(root, plan)
  const incomplete = await apply(root, trial)
  assert.deepEqual(await readFactory(root), incomplete)
  const done = await accept(root, 'a')
  assert.equal(done.runs[0].status, 'accepted')
  assert.deepEqual(await readFactory(root), done)
})

test('paused controls use format 6 without reinterpreting earlier paused records', async t => {
  const correction = { op: 'record', section: 'correction', entry: {
    criterion: 'a', method: 'test', change: '先查首帧', proof: '反馈 4',
  } }
  const control = { op: 'record', section: 'retro', entry: { type: 'pause', suggestion: 'project/23/2' } }
  for (const format of [1, 2, 3, 4, 5]) {
    const prior = await historicalProject(t, [create(), correction, { op: 'pause' }, { ...control, format }])
    if (format < 3) {
      const state = await readFactory(prior)
      assert.equal(state.improvements.issues[0].reason, 'unverified-record')
    } else await assert.rejects(readFactory(prior), /paused/i)
  }
  const root = await historicalProject(t, [{ ...create(), format: 5 }, { ...correction, format: 5 }])
  const { projectId } = await readFactory(root)
  const suggestion = projectId + '/23/2'
  await apply(root, { ...control, entry: { type: 'adopt', suggestion } })
  await apply(root, { op: 'pause' })
  assert.equal(await storedFormat(root, 4), 5)
  await apply(root, { ...control, entry: { type: 'pause', suggestion } })
  assert.equal(await storedFormat(root, 5), 6)
  const resumed = await apply(root, { op: 'resume' })
  assert.equal(await storedFormat(root, 6), 6)
  assert.deepEqual(await readFactory(root), resumed)
  assert.equal(resumed.improvements.entries[0].status, 'paused')
})

test('cannot return to relaxed legacy validation after a new-format command', async t => {
  for (const format of [2, 3, 4, 5, 6]) {
    const valid = { ...create(), format }
    assert.equal((await readFactory(await historicalProject(t, [valid]))).revision, 1)
    const downgrade = await historicalProject(t, [valid, { op: 'pause', format: format - 1 }])
    await assert.rejects(readFactory(downgrade), /format/i)
  }
})

test('V6 leaves legacy revisions untouched and starts the same map without inherited credit', async t => {
  const root = await project(t)
  const before = await readFactory(root)
  const dir = join(root, '.scratch', 'mattskillsdeck-v4', '0000000001.rev')
  await mkdir(dir, { recursive: true })
  const legacy = join(dir, 'command.json')
  const raw = JSON.stringify({command:{map:'23',op:'pause'},format:4})
  await writeFile(legacy, raw)
  assert.deepEqual(await readFactory(root), before)
  const current = await apply(root, create())
  assert.equal(current.revision, 1)
  assert.equal(current.runs[0].status, 'prepared')
  assert.equal(await readFile(legacy, 'utf8'), raw)
})

test('archive command reads paused legacy runs without importing or mutating them', async t => {
  const root = await project(t)
  const {stat} = await import('node:fs/promises')
  const {dev,ino} = await stat(root)
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const projectId = digest([process.platform==='win32'?root.toLowerCase():root,dev,ino])
  const {cliPath,head} = await readFactory(root)
  let previous = projectId
  for(const [revision,action] of [create(),{op:'pause'}].entries()){
    const folder=join(root,'.scratch','mattskillsdeck-v4',String(revision+1).padStart(10,'0')+'.rev')
    await mkdir(folder,{recursive:true})
    const entry={format:4,previous,command:command({projectId,revision},{head,...action}),version:head,at:'2026-12-14T10:00:00.000Z'}
    previous=digest(entry)
    await writeFile(join(folder,'command.json'),JSON.stringify({...entry,checksum:previous}))
  }
  const read=()=>JSON.parse(execFileSync(process.execPath,[cliPath,'archive'],{cwd:root,windowsHide:true,encoding:'utf8'}))
  const archive=read()
  assert.equal(archive.readOnly,true)
  assert.deepEqual(archive.history.map(item=>item.action),['create','pause'])
  assert.equal(archive.history[0].material.criteria[0].id,'a')
  assert.equal(archive.runs[0].paused,true)
  assert.equal((await readFactory(root)).revision,0)
  await apply(root,create())
  assert.deepEqual(read(),archive)
  const path = join(root,'.scratch','mattskillsdeck-v4','0000000002.rev','command.json')
  const bytes = await readFile(path,'utf8')
  await writeFile(path,bytes.replace('pause','other'))
  const failed = spawnSync(process.execPath,[cliPath,'archive'],{cwd:root,windowsHide:true,encoding:'utf8'})
  assert.notEqual(failed.status,0)
  assert.match(failed.stderr,/corrupt/)
  assert.equal(await readFile(path,'utf8'),bytes.replace('pause','other'))
  await writeFile(path,bytes)
  assert.deepEqual(read(),archive)
  assert.equal((await readFactory(root)).runs[0].paused,false)
})

test('a saved plan survives readback and missing checks, stale progress and promotion fail before append', async t => {
  const root = await project(t)
  const plan = {source:'#23',negative:'缺少依赖不得开工',test:'移除依赖后检查入口',regression:'auto'}
  const item = {...criterion('a'),plan}
  const {head}=await readFactory(root)
  const missing = {...item,plan:{...plan,test:''}}
  await assert.rejects(apply(root,{...create([missing]),head}),/测试步骤/)
  await apply(root,{...create([missing]),head,scope:'stage'})
  await assert.rejects(apply(root,{op:'promote',confirmed:true,head}),/测试步骤/)
  await apply(root,{op:'revise',criteria:[item],confirmed:true,head})
  const planning = await apply(root,{...progress('a','ready','规划建议'),head})
  assert.equal(planning.runs[0].progressSummary.counts.implemented,0)
  const promoted = await apply(root,{op:'promote',confirmed:true,head})
  assert.equal(promoted.runs[0].progressSummary.counts.implemented,0)
  await assert.rejects(apply(root,progress('a','running')),/stale head/i)
  const result=await readFactory(root)
  assert.equal(result.revision,4)
  assert.deepEqual(result.runs[0].criteria[0].plan,plan)
})
test('bound intake creates once, reuses only a matching workflow and respects pause', async t => {
  const root = join(await project(t),'child-routing')
  await mkdir(root)
  const git = (...args) => execFileSync('git',args,{cwd:root,windowsHide:true})
  git('init','-q')
  git('remote','add','origin','https://github.com/fixture-team/fixture-project.git')
  const initial = await readFactory(root)
  const {projectId, head, revision} = initial
  const request = {map:'50',target:{kind:'standalone',number:50,parent:null},head,revision,
    requestId:randomUUID(),title:'Fixture',criteria:[criterion('a')]}
  function intake(body, strategy='persistent', host='codex') {
    return spawnSync(process.execPath,['--import',new URL('./github-read.fixture.mjs',import.meta.url).href,
      initial.cliPath,'intake',projectId,'autonomous',strategy,host,'zh'],
      {input:JSON.stringify(body),encoding:'utf8',windowsHide:true,cwd:root,env:{...process.env,CODEX_THREAD_ID:''}})
  }
  const result = intake(request)
  assert.equal(result.status,0,result.stderr)
  const {runId,prompt} = JSON.parse(result.stdout)
  assert.match(prompt,/mode=autonomous scope=workflow strategy=persistent/)
  assert.notEqual(intake(request).status,0)
  const resume = {map:request.map,target:request.target,revision:1,head,runId}
  const again = intake(resume,'persistent','dsh')
  assert.equal(again.status,0,again.stderr)
  assert.match(JSON.parse(again.stdout).prompt,/deck_factory_report/)
  assert.notEqual(intake(resume,'parallel').status,0)
  assert.notEqual(intake({...resume,runId:'other'}).status,0)
  const saved=await readFactory(root)
  assert.equal(saved.revision,1)
  await writeFactory(root,command(saved,{op:'pause',map:'50'}))
  assert.notEqual(intake({...resume,revision:2}).status,0)
  assert.equal((await readFactory(root)).runs[0].paused,true)
})
