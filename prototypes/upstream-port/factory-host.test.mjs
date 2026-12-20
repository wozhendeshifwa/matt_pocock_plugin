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
  const other = join(temp, 'other')
  await mkdir(projectRoot)
  await mkdir(other)
  const project = { threadId: 'thread-A', projectRoot }
  const server = await createSidebarServer({
    resolveProject: async () => ({ ...project }), dataDirectory: join(temp, 'data'), changeDirectory: false,
  })
  t.after(() => server.dispose())
  const tools = (await server.handle({ method: 'tools/list' })).tools
  const codex = async (op, args = {}) => {
    const reply = await server.handle({ method: 'tools/call', params: {
      name: 'deck_factory_' + op, arguments: { expectedThreadId: 'thread-A', ...args },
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
    workspaceRegistry: { list: () => registered },
  }
  const rpc = createReadRpc({ ctx: { get: key => services[key] }, service: {}, run: () => assert.fail('Unexpected shell request') })
  t.after(() => rpc.dispose())
  const dsh = async (method, args = {}) => {
    const response = await rpc.routeFetch(new Request('https://local.invalid/api/dsws', { method: 'POST',
      body: JSON.stringify({ type: 'client-request', rpcId: 'check', payload: {
        method, payload: { sessionId: 'session-a', workspaceId: 'workspace-A', expectedWorkspace: projectRoot, ...args },
      } }),
    }))
    const { result } = await response.json()
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }
  const snapshot = await codex('read')
  assert.deepEqual(await dsh('factoryRead'), snapshot)
  for (const knowledge of ['documents', 'changes', 'reviews']) {
    const result = await codex('read', { knowledge })
    assert.deepEqual(await dsh('factoryRead', { knowledge }), result)
    assert.deepEqual(result[({ documents: 'terms', changes: 'changes', reviews: 'reviews' })[knowledge]], [])
    assert.equal(Object.hasOwn(result, 'contextPressure'), false)
    for (const invalid of [{ knowledge, revisionOnly: true }, { knowledge, path: other }, { knowledge: {} }]) {
      await assert.rejects(codex('read', invalid))
      await assert.rejects(dsh('factoryRead', invalid))
    }
    await assert.rejects(codex('read', { knowledge, expectedThreadId: 'another' }))
    await assert.rejects(dsh('factoryRead', { knowledge, sessionId: 'session-b' }))
    await assert.rejects(codex('write', { knowledge }))
    await assert.rejects(dsh('factoryWrite', { knowledge }))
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
  assert.deepEqual(await codex('read'), prepared)
  const hint = { projectId: prepared.projectId, revision: 1 }
  assert.deepEqual(await codex('read', { revisionOnly: true }), hint)
  assert.deepEqual(await dsh('factoryRead', { revisionOnly: true }), hint)
  for (const bad of [{ revisionOnly: 'true' }, { revisionOnly: true, command: create }]) {
    await assert.rejects(codex('read', bad))
    await assert.rejects(dsh('factoryRead', bad))
  }
  await assert.rejects(codex('write', { command: create, revisionOnly: true }))
  await assert.rejects(dsh('factoryWrite', { command: create, revisionOnly: true }))
  const update = { projectId: snapshot.projectId, revision: 1, requestId: 'update-2', head: snapshot.head, map: '42' }
  const report = { ...update, op: 'progress', criterion: 'c1', state: 'running', actor: 'someone', note: 'unverified' }
  await assert.rejects(codex('write', { command: report }))
  await assert.rejects(dsh('factoryWrite', { command: report }))
  await codex('write', { command: { ...update, op: 'pause' } })
  assert.deepEqual(await dsh('factoryRead', { revisionOnly: true }), { ...hint, revision: 2 })
  assert.equal((await dsh('factoryRead')).runs[0].status, 'paused')
  project.projectRoot = other
  await assert.rejects(codex('write', { command: create }), /project/i)
  assert.equal((await codex('read')).runs.length, 0)
  workspace.path = other
  await assert.rejects(dsh('factoryRead'), /Workspace/)
  await assert.rejects(dsh('factoryRead', { revisionOnly: true }), /Workspace/)
})
