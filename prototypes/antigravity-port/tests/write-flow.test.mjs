import assert from 'node:assert/strict'
import test from 'node:test'
import { createWriteFlow } from '../ui/write-flow.mjs'
import { writeInput, writeOperations } from '../ui/write-fields.mjs'
import { safeFailureKind } from '../ui/write-panel.mjs'

test('preview diagnostics classify host failures without exposing tool arguments or tokens', () => {
  assert.equal(safeFailureKind(new Error('tool mattskills_app_write_preview is not enabled for server')),
    '宿主未开放此工具')
  assert.equal(safeFailureKind(new Error('MCP_SERVER_STATUS_ERROR: token=secret')),
    'MCP 服务未就绪')
  assert.equal(safeFailureKind(new Error('bridgeToken=secret and arbitrary private data')),
    '请检查宿主工具日志')
})

const scope = { viewToken: 'view-a', conversationId: 'conversation-a', workspace: '/work/a', projectId: 'a' }
const other = { viewToken: 'view-b', conversationId: 'conversation-b', workspace: '/work/b', projectId: 'b' }
const request = { operation: 'issue.comment', input: { issue: 7, body: 'Fixture' } }
const plan = { operation: request.operation, target: 'fixture/repo#7', confirmationToken: 'one-time', planHash: 'hash',
  expiresAt: 100, changes: { comment: 'Fixture' }, destructive: false }

function fixture({ answer, preview = async () => plan, reconcile } = {}) {
  const calls = []
  let now = 0
  const flow = createWriteFlow({
    async callTool(name, args) {
      calls.push({ name, args })
      if (name === 'mattskills_app_write_preview') return preview()
      if (name === 'mattskills_app_write_reconcile') return reconcile?.()
      return answer ? answer() : { status: 'verified', operation: plan.operation, target: plan.target, evidence: { readbackHash: 'readback' } }
    },
    nextToken: () => String(calls.length + 1),
    now: () => now,
  })
  flow.invalidate(scope)
  return { flow, calls, advance: () => { now += 100 } }
}

test('review exposes the server preview and submits one fresh scoped confirmation', async () => {
  const { flow, calls } = fixture()
  assert.deepEqual(await flow.preview(request), {
    status: 'preview', operation: 'issue.comment', target: 'fixture/repo#7',
    changes: { comment: 'Fixture' }, expiresAt: 100, destructive: false,
  })
  assert.deepEqual(calls, [{ name: 'mattskills_app_write_preview', args: { viewToken: 'view-a', requestToken: '1', request } }])
  const submitting = flow.confirm()
  assert.deepEqual(await flow.confirm(), { status: 'stale' })
  assert.equal((await submitting).status, 'verified')
  assert.deepEqual(calls[1], { name: 'mattskills_app_write_confirm', args: {
    viewToken: 'view-a', requestToken: '2', confirmationToken: 'one-time', planHash: 'hash',
  } })
})

test('unbound, cancelled, retargeted and expired previews do not dispatch a write', async () => {
  const { flow, calls, advance } = fixture()
  flow.invalidate(null)
  assert.deepEqual(await flow.preview(request), { status: 'unavailable' })
  flow.invalidate(scope)
  await flow.preview(request)
  flow.invalidate()
  assert.deepEqual(await flow.confirm(), { status: 'stale' })
  await flow.preview(request)
  flow.invalidate(other)
  assert.deepEqual(await flow.confirm(), { status: 'stale' })
  await flow.preview(request)
  advance()
  assert.deepEqual(await flow.confirm(), { status: 'expired' })
  assert.ok(calls.every(call => call.name === 'mattskills_app_write_preview'))
})

test('a preview arriving after navigation cannot arm confirmation', async () => {
  let complete
  const { flow, calls } = fixture({ preview: () => new Promise(resolve => { complete = resolve }) })
  const pending = flow.preview(request)
  flow.invalidate(other)
  complete(plan)
  assert.deepEqual(await pending, { status: 'stale' })
  assert.deepEqual(await flow.confirm(), { status: 'stale' })
  assert.equal(calls.length, 1)
})

test('rejection requires a new preview and does not claim a write took effect', async () => {
  const { flow } = fixture({ answer: () => ({ status: 'rejected', operation: plan.operation, target: plan.target }) })
  await flow.preview(request)
  assert.deepEqual(await flow.confirm(), { status: 'failed', context: scope })
  assert.deepEqual(await flow.confirm(), { status: 'stale' })
  assert.equal(flow.recovery(), null)
})

test('unknown outcome blocks re-preview until reviewed in the matching project', async () => {
  for (const answer of [() => { throw new Error('transport disconnected') },
    () => ({ status: 'unknown', operation: plan.operation, target: plan.target })]) {
    const { flow, calls } = fixture({ answer })
    await flow.preview(request)
    assert.deepEqual(await flow.confirm(), { status: 'unknown', context: scope })
    assert.equal(flow.canPreview(), false)
    assert.deepEqual(await flow.preview(request), { status: 'unavailable' })
    flow.invalidate(other)
    assert.deepEqual(flow.recovery(), { here: false })
    flow.acknowledgeRecovery()
    assert.equal(flow.canPreview(), false)
    flow.invalidate({ ...scope, viewToken: 'renewed' })
    assert.deepEqual(flow.recovery(), { here: true, target: 'fixture/repo#7', operation: 'issue.comment', operationId: undefined, manual: false })
    flow.acknowledgeRecovery()
    assert.equal(flow.canPreview(), false)
    assert.deepEqual(await flow.reconcile(), { status: 'no-record', context: { ...scope, viewToken: 'renewed' } })
    flow.acknowledgeRecovery()
    assert.equal(flow.canPreview(), true)
    assert.equal(calls.length, 3)
  }
})

test('an unknown push can be explicitly retried with its scoped operation ID and then reconciled', async () => {
  const calls = []
  const push = { operation: 'git.push', input: { localBranch: 'main', remoteBranch: 'main' } }
  const flow = createWriteFlow({
    nextToken: () => String(calls.length + 1), now: () => 0,
    async callTool(name, args) {
      calls.push({ name, args })
      if (name === 'mattskills_app_write_preview') return { operation: args.request.operation, target: '/work/a', confirmationToken: 'token', planHash: 'hash', expiresAt: 100, changes: {}, destructive: true }
      if (name === 'mattskills_app_write_reconcile') return { status: 'verified', operation: 'git.push', operationId: 'a'.repeat(64), target: '/work/a' }
      if (args.requestToken === '2') return { status: 'unknown', operation: 'git.push', target: '/work/a', operationId: 'a'.repeat(64) }
      return { status: 'verified', operation: 'git.retryPush', target: '/work/a' }
    },
  })
  flow.invalidate(scope)
  await flow.preview(push)
  assert.equal((await flow.confirm()).status, 'unknown')
  const retry = { operation: 'git.retryPush', input: { ...push.input, priorOperationId: 'a'.repeat(64) } }
  assert.equal(flow.canRetryPush(retry), true)
  assert.equal((await flow.preview(retry)).status, 'preview')
  assert.equal((await flow.confirm()).status, 'verified')
  assert.equal(flow.recovery(), null)
  assert.equal(calls.at(-1).name, 'mattskills_app_write_reconcile')
})

test('contextual entry points constrain issue number, preserve Git paths and omit PR writes', () => {
  const actions = writeOperations('issue', { issue: { number: 7, state: 'open' } })
  assert.equal(actions[0].id, 'issue.close')
  assert.deepEqual(writeInput(actions.find(action => action.id === 'issue.comment'), { body: ' Original text ' }),
    { issue: 7, body: ' Original text ' })
  const stage = writeOperations('git', {})[0]
  assert.deepEqual(writeInput(stage, { paths: ' directory/file.txt\r\nREADME.md\n' }), { paths: [' directory/file.txt', 'README.md'] })
  assert.deepEqual(writeOperations('pr', { pr: { number: 7 } }), [])
})

test('configuration replacement rejects values without named JSON properties', () => {
  const settings = writeOperations('settings', { locale: 'zh', theme: 'dark' })[0]
  assert.throws(() => writeInput(settings, { value: '[]' }), /JSON 对象/)
  assert.deepEqual(writeInput(settings, { value: '{"locale":"zh","theme":"dark"}' }), { value: { locale: 'zh', theme: 'dark' } })
})

test('map creation carries the selected parent and explicit dependency numbers', () => {
  const action = writeOperations('map', { map: { number: 30 } })[0]
  assert.equal(action.id, 'map.create')
  assert.deepEqual(writeInput(action, { title: 'Child issue', body: 'Fixture', blockers: '8\n9', labels: 'wayfinder:task' }),
    { title: 'Child issue', body: 'Fixture', parent: 30, blockers: [8, 9], labels: ['wayfinder:task'] })
  assert.throws(() => writeInput(action, { title: 'Child issue', body: 'Fixture', blockers: '2.5', labels: '' }), /有效/)
})

test('partial compound writes expose completed evidence and keep the retry lock', async () => {
  const completed = ['issue-created', 'parent-set']
  const evidence = { url: 'https://github.com/fixture/repo/issues/7' }
  const { flow } = fixture({ answer: () => ({ status: 'partial', operation: plan.operation, target: plan.target, completed, evidence }) })
  await flow.preview(request)
  assert.deepEqual(await flow.confirm(), { status: 'partial', context: scope, completed, evidence })
  assert.equal(flow.canPreview(), false)
})

test('a fresh panel detects the persistent lock and only a verified readback unlocks it', async () => {
  const receipt = { operationId: 'saved-operation', operation: plan.operation, target: plan.target }
  let status = 'unknown'
  const { flow, calls } = fixture({
    preview: () => ({ ...receipt, status: 'blocked' }),
    reconcile: () => ({ ...receipt, status, evidence: { readbackHash: 'verified-read' } }),
  })
  assert.deepEqual(await flow.preview(request), { status: 'blocked', evidence: undefined })
  assert.equal(flow.canPreview(), false)
  flow.acknowledgeRecovery()
  assert.equal(flow.canPreview(), false)
  assert.equal((await flow.reconcile()).status, 'unknown')
  assert.equal(flow.canPreview(), false)
  status = 'verified'
  assert.equal((await flow.reconcile('https://github.com/fixture/repo/issues/7#issuecomment-8')).status, 'verified')
  assert.equal(flow.canPreview(), true)
  assert.deepEqual(calls.at(-1), { name: 'mattskills_app_write_reconcile', args: {
    viewToken: 'view-a', requestToken: '3', operationId: 'saved-operation',
    observedUrl: 'https://github.com/fixture/repo/issues/7#issuecomment-8',
  } })
  assert.ok(calls.every(call => call.name !== 'mattskills_app_write_confirm'))
})

test('a lock owned by another conversation exposes no receipt or reconciliation controls', async () => {
  const { flow, calls } = fixture({ preview: () => ({
    status: 'blocked', operationId: null, operation: plan.operation, target: plan.target, evidence: null,
  }) })
  assert.deepEqual(await flow.preview(request), { status: 'blocked-elsewhere' })
  assert.equal(flow.recovery(), null)
  assert.deepEqual(await flow.confirm(), { status: 'stale' })
  assert.deepEqual(await flow.reconcile(), { status: 'unavailable' })
  assert.equal(calls.length, 1)
})

test('first publication requires explicit visibility and gives each step its own request', () => {
  const publication = writeOperations('git', {}).filter(action => action.id.startsWith('git.publish'))
  assert.deepEqual(publication.map(action => action.id), ['git.publishCreate', 'git.publishOrigin', 'git.publishPush'])
  assert.throws(() => writeInput(publication[0], { repository: 'fixture/new', visibility: '' }), /仓库可见性/)
  assert.deepEqual(writeInput(publication[0], { repository: 'fixture/new', visibility: 'private' }),
    { repository: 'fixture/new', visibility: 'private' })
  assert.deepEqual(writeInput(publication[1], { repository: 'fixture/new' }), { repository: 'fixture/new' })
  assert.deepEqual(writeInput(publication[2], { localBranch: 'work', remoteBranch: '' }), { localBranch: 'work' })
})

test('Git initialization remains available before a repository exists and publication waits for a commit', () => {
  const [init] = writeOperations('git', { initialized: false, headExists: false })
  assert.equal(init.id, 'git.init')
  assert.deepEqual(writeInput(init, { branch: '' }), {})
  assert.deepEqual(writeOperations('git', { initialized: false, parentRepository: true }), [])
  const unborn = writeOperations('git', { initialized: true, headExists: false })
  assert.equal(unborn.find(action => action.id === 'git.commit').disabled, false)
  assert.ok(unborn.filter(action => action.id.startsWith('git.publish')).every(action => action.disabled))
})
