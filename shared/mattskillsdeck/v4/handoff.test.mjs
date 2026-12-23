import './github-read.fixture.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { factoryOperation } from './host.mjs'
import { planHandoff } from './handoff.mjs'
import { factoryPrompt } from './factory-prompt.mjs'
import { codexContinuation } from '../factory.mjs'

test('Chinese continuation keeps the approved four lines without a policy or draft', () => {
  const source = '11111111-2222-4333-8444-555555555555'
  const file = '20260101-000000-000-测试双端原生验收.md'
  const digest = 'a'.repeat(64)
  const prompt = codexContinuation(source, file, digest)
  assert.ok(prompt.length < 440)
  assert.match(prompt,/同源同范围连续两次为真自动续做，勿重派/ )
  assert.equal(codexContinuation(source,file,digest,'zh','v3'), [
    `仅完全自主主代理接续。用 read_thread 回查 ${source} 的 create_thread、用户授权和暂停状态。只读核对项目、现场及交接文档，存疑、暂停或已完成即停。`,
    '.scratch/handoff/' + file,
    'SHA-256 ' + digest,
    '认领前 autonomous=false 正常。核验通过后独占新建同名 .md.claim（wx，UTF-8 JSON：id、sessionId、verified、next），冲突即停。回报编号、核验结果和下一步，按原范围继续。每批查 deck_context_pressure。verified、next 必填具体文字，禁用布尔值。认领后复查须为 true。',
  ].join('\n'))
})

const codex = { CODEX_THREAD_ID: 'source-1' }
const desktop = { DSH_SESSION_ID: 'source-2', DSH_PROFILE: 'desktop' }
const run = { map: '42', mode: 'autonomous', strategy: 'parallel', scope: 'stage', status: 'running' }
const snapshot = { projectId: 'p', revision: 2, cliPath: '/bin/cli.mjs', head: 'head-1', runs: [run] }

test('handoff is unavailable for invalid hosts, ambiguity or work which cannot advance', () => {
  for (const env of [{}, { ...codex, ...desktop }, { ...desktop, DSH_PROFILE: 'server' },
    { CODEX_THREAD_ID: 'bad\nsource' }, { ...codex, DSH_PROFILE: 'desktop' }]) {
    assert.throws(() => planHandoff(snapshot, ['42'], env), /host/)
  }
  for (const args of [[], ['42', 'en', 'extra'], ['042'], ['42', 'en '], ['43']]) {
    assert.throws(() => planHandoff(snapshot, args, codex))
  }
  for (const change of [{ mode: 'interactive' }, { paused: true },
    ...['waiting', 'blocked', 'paused', 'accepted', 'unknown'].map(status => ({ status }))]) {
    assert.throws(() => planHandoff({ ...snapshot, runs: [{ ...run, ...change }] }, ['42'], codex), /active autonomous/)
  }
  assert.doesNotMatch(factoryPrompt(snapshot, { ...run, mode: 'interactive' }, { host: 'dsh' }), /handoff|授权 DSH/)
})

test('plans are unique and host-specific and retain planning-only restrictions', () => {
  const a = planHandoff(snapshot, ['42'], codex)
  const b = planHandoff(snapshot, ['42', 'en'], desktop)
  assert.notEqual(a.file, b.file)
  assert.match(a.sender, /deck_handoff_save.*不另存第二份/)
  assert.match(b.sender, /deck_handoff_save.*Never write a second/)
  assert.match(a.file, /^\d{8}-\d{6}-\d{3}-map42-[a-f0-9-]+\.md$/)
  assert.ok(a.prompt.includes('.scratch/handoff/' + a.file))
  assert.match(a.prompt, /read_thread 回查 source-1 的 create_thread/)
  assert.match(a.prompt, /SHA-256 <SHA-256>\n认领前 autonomous=false 正常。核验通过后.*wx.*deck_context_pressure/)
  assert.equal(a.prompt.split('\n').length, 4)
  assert.equal(a.scope, 'stage')
  assert.equal(a.strategy, 'parallel')
  assert.match(a.policy, /create_thread.*read_thread.*wx.*cancelled=true/s)
  assert.doesNotMatch(a.prompt, /scope=|strategy=|cancelled=true|工厂/)
  assert.doesNotMatch(a.prompt, /implement-spec|deck_handoff_start/)
  assert.equal(b.prompt, undefined)
  assert.match(b.policy, /deck_handoff_start.*check:true.*accepted/)
  assert.doesNotMatch(b.policy, /create_thread|Allow DSH/)
})

test('the installed CLI plans a continuation without writing a record, claim or factory event', async t => {
  const cwd = await mkdtemp(join(await realpath(tmpdir()), 'handoff-cli-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  execFileSync('git',['init','-q'],{cwd,windowsHide:true})
  execFileSync('git',['remote','add','origin','https://github.com/fixture-team/fixture-project.git'],{cwd,windowsHide:true})
  const { projectId, revision, head, cliPath } = await factoryOperation(cwd, false)
  await factoryOperation(cwd, true, { projectId, revision, head, op: 'create', map: '42',
    requestId: 'initial', title: 'untrusted-title', strategy: 'persistent', mode: 'autonomous', scope: 'workflow',
    criteria: [{ id: 'test', text: 'untrusted-criterion', needs: ['test'], dependsOn: [] }] })
  const env = { ...process.env, ...codex }
  delete env.DSH_SESSION_ID
  delete env.DSH_PROFILE
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, ['--import',new URL('./github-read.fixture.mjs',import.meta.url).href,cliPath, ...args],
    { cwd, encoding: 'utf8', windowsHide: true, env, stdio: 'pipe' }))
  const before = cli('status')
  const files = await readdir(cwd, { recursive: true })
  const result = cli('handoff', '42', 'en')
  assert.equal(result.scope, 'workflow')
  assert.equal(result.strategy, 'persistent')
  assert.match(result.prompt, /^Autonomous lead only.*read_thread.*source-1/)
  assert.equal(result.prompt.split('\n').length, 4)
  assert.doesNotMatch(JSON.stringify(result), /untrusted-/)
  assert.deepEqual(await readdir(cwd, { recursive: true }), files)
  assert.deepEqual(cli('status'), before)
})
