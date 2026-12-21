import '../../shared/mattskillsdeck/v4/github-read.fixture.mjs'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createSidebarServer } from './sidebar-server.mjs'
import { createReadRpc } from '../dsh-port/host/read-rpc.mjs'

test('both host endpoints share a registered project and reject stale identities and misrouted writes', async t => {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'msd-host-rpc-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const projectRoot = join(temp, 'project')
  const other = join(temp, 'other', 'project')
  await mkdir(projectRoot)
  await mkdir(other, {recursive:true})
  const { execFileSync } = await import('node:child_process')
  const git = (...args) => execFileSync('git', args, { cwd: projectRoot, windowsHide: true })
  git('init', '-q')
  git('remote', 'add', 'origin', 'https://github.com/fixture-a/repo.git')
  const project = { threadId: 'thread-A', projectRoot, cwd: projectRoot, projectId: 'local-A' }
  const header = { id: 'session-a', cwd: projectRoot }
  const server = await createSidebarServer({
    resolveProject: async () => ({ ...project }), dataDirectory: join(temp, 'data'), changeDirectory: false,
  })
  t.after(() => server.dispose())
  const tools = (await server.handle({ method: 'tools/list' })).tools
  let expectedBinding
  const codex = async (op, args = {}) => {
    const reply = await server.handle({ method: 'tools/call', params: {
      name: 'deck_factory_' + op, arguments: { expectedThreadId: 'thread-A', expectedBinding, ...args },
    } })
    if (reply.isError) throw new Error(reply.content[0].text)
    return reply.structuredContent
  }
  for (const op of ['read', 'write']) {
    const tool = tools.find(item => item.name === 'deck_factory_' + op)
    assert.equal(tool?.annotations.readOnlyHint, op === 'read')
    assert.deepEqual(tool._meta.ui.visibility, ['app'])
  }
  const workspace = { workspaceId: 'workspace-A', path: projectRoot, sessionIds: ['session-a'] }
  const second = { workspaceId: 'workspace-B', path: other, sessionIds: ['session-b'] }
  const registered = [workspace, second]
  const services = {
    subprocess: { spawn: assert.fail, resolveExecutable: assert.fail }, timer: { timeout: assert.fail },
    connection: { fetch: { register() {} } },
    sessions: { get: id => id === header.id ? { header } : null },
    workspaceRegistry: { list: () => registered },
  }
  const rpc = createReadRpc({ ctx: { get: key => services[key] }, service: {}, run: () => assert.fail('Unexpected shell request') })
  t.after(() => rpc.dispose())
  const dsh = async (method, args = {}) => {
    const response = await rpc.routeFetch(new Request('https://local.invalid/api/dsws', { method: 'POST',
      body: JSON.stringify({ type: 'client-request', rpcId: 'check', payload: {
        method, payload: { sessionId: 'session-a', workspaceId: 'workspace-A', expectedWorkspace: projectRoot, expectedBinding, ...args },
      } }),
    }))
    const { result } = await response.json()
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }
  header.cwd = other
  await assert.rejects(dsh('factoryRead'), /Workspace/)
  header.cwd = projectRoot
  project.cwd = other
  await assert.rejects(codex('read'), /目录/)
  project.cwd = projectRoot
  const snapshot = await codex('read')
  expectedBinding = snapshot.binding
  assert.match(expectedBinding, /^[a-f0-9]{64}$/)
  for (const read of [args => codex('read', args), args => dsh('factoryRead', args)]) {
    for (const knowledge of ['documents', 'changes', 'reviews']) {
      assert.equal((await read({ knowledge })).binding, expectedBinding)
      await assert.rejects(read({ knowledge, expectedBinding: 'stale' }), /binding changed/)
      await assert.rejects(read({ knowledge, verifyTarget: '42' }), /knowledge mode/)
    }
  }
  for (const bad of [undefined, 'old']) {
    await assert.rejects(codex('write',{expectedBinding:bad,command:{op:'pause'}}),/binding/)
    await assert.rejects(dsh('factoryWrite',{expectedBinding:bad,command:{op:'pause'}}),/binding/)
  }
  const { contextPressure: dshUsage, ...dshProject } = await dsh('factoryRead')
  const { contextPressure: codexUsage, ...codexProject } = snapshot
  assert.deepEqual(dshProject, codexProject)
  for (const [usage,host,source] of [[codexUsage,'codex','token_count'],[dshUsage,'dsh','sessionProjections.contextPressure']]) {
    assert.equal(usage.host, host)
    assert.equal(usage.source, source)
    assert.equal(usage.phase, 'unknown')
    assert.equal(usage.percent, null)
    assert.equal(usage.locked, false)
    assert.equal(usage.autonomous, false)
  }
  const create = {
    projectId: snapshot.projectId, revision: 0, requestId: 'create-1', head: snapshot.head,
    map: '42', op: 'create', title: 'Review', strategy: 'standard', mode: 'interactive', scope: 'workflow',
    criteria: [{ id: 'c1', text: 'Open', needs: ['test', 'codex', 'dsh'], dependsOn: [] }],
  }
  await assert.rejects(codex('read', { command: create }))
  await assert.rejects(codex('write', { command: create, projectRoot: other }))
  await assert.rejects(codex('write', { command: create, expectedThreadId: 'wrong' }))
  await assert.rejects(dsh('factoryRead', { command: create }))
  await assert.rejects(dsh('factoryWrite', { command: create, cwd: other }))
  await assert.rejects(dsh('factoryWrite', { command: create, workspaceId: 'workspace-B' }))
  for (const invalid of [{ sessionId: undefined }, { sessionId: '' }, { sessionId: 'session-b' },
    { sessionId: 'unknown' }, { workspaceId: 'workspace-B', expectedWorkspace: other }]) {
    await assert.rejects(dsh('factoryRead', invalid), /Session|Workspace/)
    await assert.rejects(dsh('factoryRead', { ...invalid, revisionOnly: true }), /Session|Workspace/)
    await assert.rejects(dsh('factoryWrite', { ...invalid, command: create }), /Session|Workspace/)
  }
  for (const conflict of [{ ...second, sessionIds: ['session-a'] }, { ...second, workspaceId: 'workspace-A' },
    { ...second, path: projectRoot }]) {
    registered.push(conflict)
    await assert.rejects(dsh('factoryRead'), /Session|Workspace/)
    registered.pop()
  }
  await t.test('a second registration through a directory alias is ambiguous', async sub => {
    const alias = join(temp, 'project-alias')
    try {
      await symlink(projectRoot, alias, 'junction')
    } catch (error) {
      if (process.platform === 'win32' && error.code === 'EPERM') return sub.skip('Junction creation unavailable')
      throw error
    }
    registered.push({ workspaceId: 'alias', path: alias, sessionIds: [] })
    try {
      await assert.rejects(dsh('factoryRead'), /Workspace/)
      await assert.rejects(dsh('factoryRead', { revisionOnly: true }), /Workspace/)
      await assert.rejects(dsh('factoryWrite', { command: create }), /Workspace/)
    } finally {
      registered.pop()
    }
  })
  workspace.sessionIds = undefined
  await assert.rejects(dsh('factoryRead'), /Session|Workspace/)
  workspace.sessionIds = ['session-a']
  assert.deepEqual(await codex('read'), snapshot)
  const prepared = await dsh('factoryWrite', { command: create })
  assert.equal(prepared.runs[0].status, 'prepared')
  assert.ok(!Object.hasOwn(prepared,'contextPressure'))
  assert.deepEqual(await codex('read'), { ...prepared, contextPressure: codexUsage })
  const hint = { projectId: prepared.projectId, revision: 1, binding: expectedBinding }
  assert.deepEqual(await codex('read', { revisionOnly: true }), hint)
  assert.deepEqual(await dsh('factoryRead', { revisionOnly: true }), hint)
  for (const bad of [{ revisionOnly: 'true' }, { revisionOnly: true, command: create }]) {
    await assert.rejects(codex('read', bad))
    await assert.rejects(dsh('factoryRead', bad))
  }
  await assert.rejects(codex('write', { command: create, revisionOnly: true }))
  await assert.rejects(dsh('factoryWrite', { command: create, revisionOnly: true }))
  const update = { projectId: snapshot.projectId, revision: 1, requestId: 'update-2', head: snapshot.head, map: '42' }
  const draft={...update,op:'draft',action:'request',runId:prepared.runs[0].runId,requestId:'request-1'}
  const codexEvent=action=>codex('write',{command:{...draft,action}})
  const dshEvent=action=>dsh('factoryWrite',{command:{...draft,action}})
  for (const read of [verifyTarget=>codex('read',{verifyTarget}),verifyTarget=>dsh('factoryRead',{verifyTarget})]) {
    const result=await read('board:fixture-team/fixture-project:42')
    assert.deepEqual(result.lookup.target,{number:42,kind:'map',parent:null})
    await assert.rejects(read('board:other/repo:42'))
    await assert.rejects(read('board:fixture-team/fixture-project:0'))
  }
  const detail=await codex('read',{verifyTarget:'lookup:map:42:0'})
  assert.equal(detail.lookup.title,'Fixture')
  await codexEvent('preview')
  await codexEvent('request')
  await codexEvent('requested')
  assert.equal((await dsh('factoryRead')).runs[0].activity.pending.mine,false)
  await assert.rejects(dsh('factoryWrite',{command:{...draft,requestId:'concurrent'}}),/待核对/)
  await assert.rejects(dshEvent('checked'),/原聊天/)
  await codexEvent('checked')
  await assert.rejects(codexEvent('request'),/编号重复/)
  draft.requestId='request-2'
  await dshEvent('copy')
  await dshEvent('request')
  await dshEvent('filled')
  const journal=(await codex('read')).runs[0].activity
  assert.equal(journal.pending,null)
  assert.deepEqual(journal.events.map(e=>e.action),['preview','request','requested','checked','copy','request','filled'])
  const report = { ...update, op: 'progress', criterion: 'c1', state: 'running', actor: 'someone', note: 'unverified' }
  await assert.rejects(codex('write', { command: report }))
  await assert.rejects(dsh('factoryWrite', { command: report }))
  await codex('write', { command: { ...update, op: 'pause' } })
  assert.deepEqual(await dsh('factoryRead', { revisionOnly: true }), { ...hint, revision: 2 })
  assert.equal((await dsh('factoryRead')).runs[0].status, 'paused')
  await dsh('factoryWrite', { command: { ...update, op: 'resume', revision: 2, requestId: 'resume' } })
  await dsh('factoryWrite', { command: {
    ...update, op: 'record', section: 'correction', revision: 3, requestId: 'correction',
    entry: { criterion: 'c1', method: 'test', change: 'Keep task visible', proof: 'trace.log:40' },
  } })
  const suggestion = snapshot.projectId + '/42/4'
  const adopt = {
    ...update, op: 'record', section: 'retro', revision: 4, requestId: 'decision',
    entry: { type: 'adopt', suggestion },
  }
  const [created, replayed] = await Promise.all([
    codex('write', { command: adopt }), dsh('factoryWrite', { command: adopt }),
  ])
  assert.deepEqual(replayed, created)
  assert.deepEqual(created.improvements.entries.map(item => [item.id, item.status]), [[suggestion, 'active']])
  const paused = await dsh('factoryWrite', { command: {
    ...adopt, revision: 5, requestId: 'hold', entry: { type: 'pause', suggestion },
  } })
  assert.equal(paused.improvements.entries[0].status, 'paused')
  assert.ok(!Object.hasOwn(paused, 'contextPressure'))
  assert.deepEqual(await codex('read'), { ...paused, contextPressure: codexUsage })
  assert.deepEqual(await dsh('factoryRead'), { ...paused, contextPressure: dshUsage })
  project.cwd = other
  project.projectRoot = other
  await assert.rejects(codex('write', { command: create }), /缺少 Git/)
  execFileSync('git', ['init','-q'], {cwd:other,windowsHide:true})
  await assert.rejects(codex('write', { command: create }), /远端/)
  execFileSync('git', ['remote','add','origin','https://github.com/fixture-b/repo.git'], {cwd:other,windowsHide:true})
  await assert.rejects(codex('write', { command: create }), /project/i)
  expectedBinding = undefined
  assert.equal((await codex('read')).runs.length, 0)
  assert.deepEqual((await codex('read')).improvements.entries, [])
  workspace.path = other
  await assert.rejects(dsh('factoryRead'), /Workspace/)
  await assert.rejects(dsh('factoryRead', { revisionOnly: true }), /Workspace/)
})

test('repository switch during final host check must not publish a factory revision', async t => {
  const { execFileSync } = await import('node:child_process')
  const { boundFactoryOperation } = await import('../../shared/mattskillsdeck/v4/host.mjs')
  const root = await mkdtemp(join(await realpath(tmpdir()), 'msd-binding-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true })
  git('init', '-q')
  git('remote', 'add', 'origin', 'https://github.com/fixture-a/repo.git')
  const read = () => boundFactoryOperation(root, false, {}, async () => {})
  const { projectId, revision, head, binding } = await read()
  const command = { projectId, revision, head, map:'42', requestId:'switch', op:'create',
    title:'Binding', strategy:'standard', mode:'interactive', scope:'workflow',
    criteria:[{id:'c1',text:'Check binding',needs:['test'],dependsOn:[]}] }
  let offlineChecks = 0
  await assert.rejects(boundFactoryOperation(root, true, { command, expectedBinding:binding }, async () => {
    if (++offlineChecks === 2) throw Object.assign(new Error('identity lookup offline'), {code:'ENETUNREACH'})
  }), {code:'ENETUNREACH'})
  assert.equal((await read()).revision, revision)
  let checks = 0
  await assert.rejects(boundFactoryOperation(root, true, { command, expectedBinding:binding }, async () => {
    if (++checks === 2) git('remote', 'set-url', 'origin', 'https://github.com/fixture-b/repo.git')
  }), /远端/)
  const after = await read()
  assert.equal(after.revision, revision)
  assert.notEqual(after.binding, binding)
  assert.notEqual(after.projectId, projectId)
  await assert.rejects(boundFactoryOperation(root,true,{command,expectedBinding:after.binding},async()=>{}), /projectId/)
  await assert.rejects(boundFactoryOperation(root, false, {expectedBinding:binding}, async () => {}), /远端/)
})
