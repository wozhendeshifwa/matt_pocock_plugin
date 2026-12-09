import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { authorize, bind, claim, claimAppRead, claimRead, consumeReadClaim, newToken, prepare, revoke } from '../scripts/binding-store.mjs'
import { getConversation } from '../scripts/identity-helper.mjs'
import { checkHook, resolveMcpCall } from '../scripts/pretool-claim.mjs'
import { handle } from '../scripts/mcp-server.mjs'
import { readProject } from '../scripts/project-read.mjs'
import { createPromptSender, readSendBinding } from '../ui/prompt-send.mjs'

async function fixture(run) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'antigravity-binding-'))
  const data = path.join(home, 'data')
  const a = path.join(home, 'project-a')
  const b = path.join(home, 'project-b')
  await Promise.all([mkdir(data), mkdir(a), mkdir(b)])
  try { await run({ home, data, a, b }) } finally { await rm(home, { recursive: true, force: true }) }
}

test('concurrent conversations remain isolated; bridge and hook claim are single use', async () => fixture(async ({ data, a, b }) => {
  const first = await prepare({ root: data, conversationId: 'ca', projectId: 'pa', cwd: a })
  const second = await prepare({ root: data, conversationId: 'cb', projectId: 'pb', cwd: b })
  await assert.rejects(claim({ root: data, token: first.bridgeToken, conversationId: 'cb', projectId: 'pb', workspacePaths: [b], cwd: b, toolCallId: 'wrong' }))
  const [one, two] = await Promise.allSettled([
    claim({ root: data, token: first.bridgeToken, conversationId: 'ca', projectId: 'pa', workspacePaths: [a], cwd: a, toolCallId: 'call-a' }),
    claim({ root: data, token: first.bridgeToken, conversationId: 'ca', projectId: 'pa', workspacePaths: [a], cwd: a, toolCallId: 'call-a-replay' }),
  ])
  assert.deepEqual([one.status, two.status].sort(), ['fulfilled', 'rejected'])
  await claim({ root: data, token: second.bridgeToken, conversationId: 'cb', projectId: 'pb', workspacePaths: [b], cwd: b, toolCallId: 'call-b' })
  const [viewA, viewB] = await Promise.all([
    bind({ root: data, token: first.bridgeToken }), bind({ root: data, token: second.bridgeToken }),
  ])
  assert.equal((await authorize({ root: data, token: viewA.viewToken })).projectId, 'pa')
  assert.equal((await authorize({ root: data, token: viewB.viewToken })).workspace, await realpath(b))
  await assert.rejects(bind({ root: data, token: first.bridgeToken }), /EEXIST/)
  await revoke({ root: data, token: viewA.viewToken })
  await assert.rejects(authorize({ root: data, token: viewA.viewToken }), /revoked/)
  assert.equal((await authorize({ root: data, token: viewB.viewToken })).conversationId, 'cb')
}))

test('missing, expired, and contradictory claims never authorize project reads', async () => fixture(async ({ data, a, b }) => {
  const pending = await prepare({ root: data, conversationId: 'ca', projectId: 'pa', cwd: a, now: 1000 })
  await assert.rejects(bind({ root: data, token: pending.bridgeToken, now: 2000 }))
  await assert.rejects(claim({ root: data, token: pending.bridgeToken, conversationId: 'ca', projectId: 'pa', workspacePaths: [b], cwd: b, toolCallId: 'x', now: 2000 }), /Workspace mismatch/)
  const expired = await prepare({ root: data, conversationId: 'ca', projectId: 'pa', cwd: a, now: 1000 })
  await assert.rejects(claim({ root: data, token: expired.bridgeToken, conversationId: 'ca', projectId: 'pa', workspacePaths: [a], cwd: a, toolCallId: 'x', now: 61_000 }), /expired/)
  const multi = await prepare({ root: data, conversationId: 'ca', projectId: 'pa', cwd: a })
  await assert.rejects(claim({ root: data, token: multi.bridgeToken, conversationId: 'ca', projectId: 'pa', workspacePaths: [a, b], cwd: a, toolCallId: 'x' }), /Incomplete/)
  let reads = 0
  await assert.rejects(handle({ method: 'tools/call', params: { name: 'mattskills_read', arguments: { viewToken: 'forged', kind: 'board' } } },
    { root: data, reader: async () => { reads++; return {} } }))
  assert.equal(reads, 0)
}))

test('helper verifies ConversationService identity; hook denies mismatched binding', async () => fixture(async ({ data, a, b }) => {
  const env = { ANTIGRAVITY_CONVERSATION_ID: 'ca', ANTIGRAVITY_PROJECT_ID: 'pa',
    ANTIGRAVITY_LS_ADDRESS: 'localhost:5387', ANTIGRAVITY_CSRF_TOKEN: 'secret', PLUGIN_DATA: data }
  const fetcher = async (_url, options) => {
    assert.equal(JSON.parse(options.body).conversationId, 'ca')
    return { ok: true, json: async () => ({ id: 'ca', metadata: { projectId: 'pa' } }) }
  }
  assert.deepEqual(await getConversation(env, fetcher), { conversationId: 'ca', projectId: 'pa' })
  await assert.rejects(getConversation(env, async () => ({ ok: true, json: async () => ({ id: 'ca', metadata: { projectId: 'pb' } }) })), /mismatch/)
  const token = (await prepare({ root: path.join(data, 'binding-v1'), conversationId: 'ca', projectId: 'pa', cwd: a })).bridgeToken
  const input = { conversationId: 'ca', workspacePaths: [b], stepIdx: 7,
    toolCall: { name: 'mcp_mattskills-antigravity_deck_binding_open_mattskillsdeck', args: { bridgeToken: token } } }
  assert.equal((await checkHook(input, env, fetcher)).decision, 'deny')
  input.workspacePaths = [a]
  input.projectId = 'pb'
  assert.equal((await checkHook(input, env, fetcher)).decision, 'deny')
  delete input.projectId
  assert.equal((await getConversation({ ...env, ANTIGRAVITY_PROJECT_ID: '' }, fetcher, { conversationId: 'ca', requireEnvProject: false })).projectId, 'pa')
  assert.equal((await checkHook(input, { PLUGIN_DATA: data }, fetcher)).decision, 'allow')
  const withoutStep = { ...input, stepIdx: undefined }
  assert.equal((await checkHook(withoutStep, env, fetcher)).decision, 'deny')
  assert.equal((await checkHook(input, env, fetcher)).decision, 'deny')
  const opened = await handle({ method: 'tools/call', params: { name: 'open_mattskillsdeck', arguments: { bridgeToken: token } } }, { root: path.join(data, 'binding-v1') })
  assert.equal(opened.structuredContent.status, 'bound')
  assert.equal(JSON.stringify(opened.structuredContent).includes('viewToken'), false)
  const viewToken = opened._meta['com.google.antigravity/view-binding'].viewToken
  const requestToken = newToken()
  input.toolCall = { name: 'mcp_mattskills-antigravity_deck_binding_mattskills_read', args: { viewToken, requestToken, kind: 'binding' } }
  assert.equal((await checkHook(input, env, fetcher)).decision, 'allow')
  const read = await handle({ method: 'tools/call', params: { name: 'mattskills_read', arguments: { viewToken, requestToken, kind: 'binding' } } },
    { root: path.join(data, 'binding-v1'), reader: view => ({ projectId: view.projectId }) })
  assert.equal(read.structuredContent.data.projectId, 'pa')
  await assert.rejects(handle({ method: 'tools/call', params: { name: 'mattskills_read', arguments: { viewToken, requestToken, kind: 'binding' } } },
    { root: path.join(data, 'binding-v1'), reader: () => ({}) }), /EEXIST/)
}))

test('call_mcp_tool wrapper claims only this plugin and probe never records token values', async () => fixture(async ({ data, a }) => {
  const env = { PLUGIN_DATA: data }
  const root = path.join(data, 'binding-v1')
  await mkdir(root)
  await writeFile(path.join(root, 'native-probe-enabled'), '')
  const token = (await prepare({ root, conversationId: 'ca', projectId: 'pa', cwd: a })).bridgeToken
  const input = { conversationId: 'ca', workspacePaths: [a], stepIdx: 8,
    toolCall: { name: 'call_mcp_tool', args: {
      ServerName: 'mattskills-antigravity_deck_binding', ToolName: 'open_mattskillsdeck', Arguments: { bridgeToken: token },
    } } }
  const fetcher = async () => ({ ok: true, json: async () => ({ id: 'ca', metadata: { projectId: 'pa' } }) })
  assert.equal(resolveMcpCall(input).action, 'open')
  assert.equal((await checkHook(input, env, fetcher)).decision, 'allow')
  assert.equal(JSON.parse((await readFile(path.join(root, 'diagnostic', 'hook-shape.jsonl'), 'utf8')).split('\n')[0]).hasStepIdx, true)
  assert.equal((await bind({ root, token })).projectId, 'pa')
  const log = await readFile(path.join(root, 'diagnostic', 'hook-shape.jsonl'), 'utf8')
  assert.equal(log.includes(token), false)
  assert.deepEqual(JSON.parse(log).argsShape.Arguments, ['bridgeToken'])
  input.toolCall.args.ServerName = 'other-plugin_server'
  assert.equal(resolveMcpCall(input).action, null)
  assert.equal((await checkHook(input, env, fetcher)).decision, 'allow')
  input.toolCall.args = { server_name: 'mattskills-antigravity_deck_binding', tool_name: 'open_mattskillsdeck', args: JSON.stringify({ bridgeToken: token }) }
  assert.equal(resolveMcpCall(input).action, 'open')
  input.toolCall.args = { ServerName: 'mattskills-antigravity_deck_binding', ToolName: 'open_mattskillsdeck', Arguments: { bridgeToken: token } }
  assert.equal(resolveMcpCall(input).action, 'open')
}))

test('Agent hook rejects App-only tools even when invoked through the MCP wrapper', async () => {
  const names = ['mattskills_app_read', 'app_send_binding',
    'app_write_preview', 'app_write_confirm', 'app_write_reconcile']
  for (const name of names) {
    const direct = { toolCall: { name: `mcp_mattskills-antigravity_deck_binding_${name}`, args: {} } }
    const wrapped = { toolCall: { name: 'call_mcp_tool', args: {
      ServerName: 'mattskills-antigravity_deck_binding', ToolName: name, Arguments: {},
    } } }
    assert.equal(resolveMcpCall(direct).action, 'app-only')
    assert.equal(resolveMcpCall(wrapped).action, 'app-only')
    assert.equal((await checkHook(direct)).decision, 'deny')
    assert.equal((await checkHook(wrapped)).decision, 'deny')
  }
  assert.equal((await checkHook({ toolCall: { name: 'call_mcp_tool', args: {
    ServerName: 'another-plugin', ToolName: names[0], Arguments: {},
  } } })).decision, 'allow')
  for (const name of names) {
    const unrelated = { toolCall: { name: `mcp_another-plugin_server_${name}`, args: {} } }
    assert.equal(resolveMcpCall(unrelated).action, null)
    assert.equal((await checkHook(unrelated)).decision, 'allow')
  }
  const unrelatedOpen = { toolCall: { name: 'mcp_another-plugin_server_open_mattskillsdeck', args: {} } }
  assert.equal(resolveMcpCall(unrelatedOpen).action, null)
  assert.equal((await checkHook(unrelatedOpen)).decision, 'allow')
  const unrelatedRead = { toolCall: { name: 'mcp_another-plugin_server_mattskills_read', args: {} } }
  assert.equal(resolveMcpCall(unrelatedRead).action, null)
  assert.equal((await checkHook(unrelatedRead)).decision, 'allow')
  const hooks = JSON.parse(await readFile(new URL('../hooks.json', import.meta.url)))
  const matcher = new RegExp(hooks['mattskills-binding'].PreToolUse[0].matcher)
  assert.equal(matcher.test('call_mcp_tool'), true)
  assert.equal(matcher.test('mcp_mattskills-antigravity_deck_binding_app_write_preview'), true)
  assert.equal(matcher.test('mcp_another-plugin_server_app_write_preview'), false)
})

test('every namespaced plugin tool fits Antigravity registration limit', async () => {
  const manifest = JSON.parse(await readFile(new URL('../plugin.json', import.meta.url)))
  const config = JSON.parse(await readFile(new URL('../mcp_config.json', import.meta.url)))
  const [server] = Object.keys(config.mcpServers)
  const { tools } = await handle({ method: 'tools/list' })
  for (const tool of tools) {
    const registered = `mcp_${manifest.name}_${server}_${tool.name}`
    assert.match(registered, /^[a-zA-Z0-9_-]{1,64}$/, `${tool.name} becomes ${registered.length} characters`)
  }
})

test('verified opener permits one app-only project read without an Agent PreToolUse event', async () => fixture(async ({ data, a, b }) => {
  const root = path.join(data, 'binding-v1')
  const bridge = await prepare({ root, conversationId: 'ca', projectId: 'pa', cwd: a })
  const hook = await checkHook({ conversationId: 'ca', workspacePaths: [a], stepIdx: 1,
    toolCall: { name: 'call_mcp_tool', args: { ServerName: 'mattskills-antigravity_deck_binding',
      ToolName: 'open_mattskillsdeck', Arguments: { bridgeToken: bridge.bridgeToken } } } }, { PLUGIN_DATA: data })
  assert.equal(hook.decision, 'allow')
  const opened = await handle({ method: 'tools/call', params: { name: 'open_mattskillsdeck', arguments: { bridgeToken: bridge.bridgeToken } } }, { root })
  assert.equal(opened.structuredContent.status, 'bound')
  const viewToken = opened._meta['com.google.antigravity/view-binding'].viewToken
  let reads = 0
  const appRead = (token, requestToken, options = {}) => handle({ method: 'tools/call', params: {
    name: 'mattskills_app_read', arguments: { viewToken: token, requestToken, kind: 'board', ...options },
  } }, { root, reader: (view, _args, readOptions) => {
    reads++
    assert.equal(readOptions.pluginDataRoot, root)
    return { projectId: view.projectId, workspace: view.workspace }
  } })
  const requestToken = newToken()
  const result = await appRead(viewToken, requestToken)
  assert.deepEqual(result.structuredContent.data, { projectId: 'pa', workspace: await realpath(a) })
  await assert.rejects(appRead(viewToken, requestToken), /EEXIST/)
  await assert.rejects(appRead(viewToken, newToken(), { projectId: 'pb', workspace: b }), /scope|argument/i)
  await assert.rejects(appRead(viewToken, newToken(), { kind: 'binding' }), /scope|argument/i)
  await assert.rejects(appRead(undefined, newToken()))
  await assert.rejects(appRead(newToken(), newToken()))
  assert.equal(reads, 1)
  await revoke({ root, token: viewToken })
  await assert.rejects(appRead(viewToken, newToken()), /revoked/)
  assert.equal(reads, 1)
}))

test('a verified App view survives one page backend failure but still rejects an invalid view', async () => fixture(async ({ data, a }) => {
  const bridge = await prepare({ root: data, conversationId: 'ca', projectId: 'pa', cwd: a })
  await claim({ root: data, token: bridge.bridgeToken, conversationId: 'ca', projectId: 'pa',
    workspacePaths: [a], cwd: a, toolCallId: 'open' })
  const { viewToken } = await bind({ root: data, token: bridge.bridgeToken })
  const call = (token, reader) => handle({ method: 'tools/call', params: { name: 'mattskills_app_read',
    arguments: { viewToken: token, requestToken: newToken(), kind: 'board' } } }, { root: data, reader })
  const unavailable = await call(viewToken, () => { throw new Error('temporary backend failure') })
  assert.equal(unavailable.structuredContent.status, 'unavailable')
  assert.doesNotMatch(unavailable.content[0].text, /temporary backend failure/)
  const recovered = await call(viewToken, () => ({ repo: 'owner/repo' }))
  assert.deepEqual(recovered.structuredContent, { status: 'ok', data: { repo: 'owner/repo' } })
  await assert.rejects(call(newToken(), () => ({ repo: 'owner/repo' })))
}))

test('app read proofs reject expired views, cross-project reuse, and hook-only tools', async () => fixture(async ({ data, a, b }) => {
  const now = Date.now()
  const bridge = await prepare({ root: data, conversationId: 'ca', projectId: 'pa', cwd: a, now })
  await claim({ root: data, token: bridge.bridgeToken, conversationId: 'ca', projectId: 'pa', workspacePaths: [a], cwd: a, toolCallId: 'open', now: now + 1 })
  const { viewToken } = await bind({ root: data, token: bridge.bridgeToken, now: now + 2 })
  await assert.rejects(claimAppRead({ root: data, viewToken, requestToken: newToken(), now: now + 600_002 }), /expired/)
  const requestToken = newToken()
  await claimAppRead({ root: data, viewToken, requestToken, now: now + 3 })
  await assert.rejects(consumeReadClaim({ root: data, viewToken, requestToken, now: now + 4 }), /mismatch/)
  const otherBridge = await prepare({ root: data, conversationId: 'cb', projectId: 'pb', cwd: b, now })
  await claim({ root: data, token: otherBridge.bridgeToken, conversationId: 'cb', projectId: 'pb', workspacePaths: [b], cwd: b, toolCallId: 'other-open', now: now + 1 })
  const otherView = (await bind({ root: data, token: otherBridge.bridgeToken, now: now + 2 })).viewToken
  const crossProjectToken = newToken()
  await claimAppRead({ root: data, viewToken, requestToken: crossProjectToken, now: now + 3 })
  await assert.rejects(consumeReadClaim({ root: data, viewToken: otherView, requestToken: crossProjectToken,
    source: 'bound-view', now: now + 4 }), /mismatch/)
  const writeRequestToken = newToken()
  await claimAppRead({ root: data, viewToken, requestToken: writeRequestToken, now: now + 3 })
  await assert.rejects(handle({ method: 'tools/call', params: { name: 'mattskills_write_preview',
    arguments: { viewToken, requestToken: writeRequestToken, request: {} } } }, { root: data }), /mismatch/)
}))

test('a stale view cannot read after conversation or project changes', async () => fixture(async ({ data, a, b }) => {
  const bridge = await prepare({ root: data, conversationId: 'old-conversation', projectId: 'old-project', cwd: a })
  await claim({ root: data, token: bridge.bridgeToken, conversationId: 'old-conversation', projectId: 'old-project', workspacePaths: [a], cwd: a, toolCallId: 'open' })
  const viewToken = (await bind({ root: data, token: bridge.bridgeToken })).viewToken
  for (const [conversationId, projectId, workspace] of [
    ['new-conversation', 'old-project', a], ['old-conversation', 'new-project', b],
  ]) {
    const requestToken = newToken()
    await assert.rejects(claimRead({ root: data, viewToken, requestToken, conversationId, projectId, workspacePaths: [workspace], cwd: workspace, toolCallId: 'read' }), /mismatch/)
    await assert.rejects(consumeReadClaim({ root: data, viewToken, requestToken }))
  }
  await assert.rejects(consumeReadClaim({ root: data, viewToken, requestToken: newToken() }))
  const late = newToken()
  await claimRead({ root: data, viewToken, requestToken: late, conversationId: 'old-conversation', projectId: 'old-project', workspacePaths: [a], cwd: a, toolCallId: 'read', now: Date.now() })
  await assert.rejects(consumeReadClaim({ root: data, viewToken, requestToken: late, now: Date.now() + 6000 }), /mismatch/)
}))

test('an app send revalidates its view without Agent PreToolUse and fails after revocation', async () => fixture(async ({ data, a }) => {
  const root = path.join(data, 'binding-v1')
  const first = { conversationId: 'first-conversation', projectId: 'first-project', workspace: a }
  const pending = await prepare({ root, ...first, cwd: first.workspace })
  const hook = await checkHook({
    conversationId: first.conversationId,
    workspacePaths: [first.workspace],
    stepIdx: 9,
    toolCall: { id: newToken(), name: 'mcp_mattskills-antigravity_deck_binding_open_mattskillsdeck', args: { bridgeToken: pending.bridgeToken } },
  }, {
    PLUGIN_DATA: data,
    ANTIGRAVITY_CONVERSATION_ID: first.conversationId,
    ANTIGRAVITY_PROJECT_ID: first.projectId,
    ANTIGRAVITY_LS_ADDRESS: 'localhost:5387',
    ANTIGRAVITY_CSRF_TOKEN: 'fixture',
  }, async () => ({
    ok: true,
    json: async () => ({ id: first.conversationId, metadata: { projectId: first.projectId } }),
  }))
  assert.equal(hook.decision, 'allow')
  const { structuredContent, _meta } = await handle({
    method: 'tools/call', params: { name: 'open_mattskillsdeck', arguments: { bridgeToken: pending.bridgeToken } },
  }, { root })
  const { viewToken } = _meta['com.google.antigravity/view-binding']
  const toolNames = []
  const app = {
    async callServerTool(params) {
      toolNames.push(params.name)
      return handle({ method: 'tools/call', params }, { root })
    },
  }
  const sent = []
  const sender = createPromptSender({
    verifyBinding: () => readSendBinding(app, viewToken, newToken()),
    canSendText: () => true,
    sendMessage: async params => { sent.push(params); return {} },
  })
  sender.setBinding(structuredContent.binding)
  sender.edit({ text: 'First conversation', target: 'current' })
  assert.ok(sender.preview())
  assert.equal((await sender.confirm()).status, 'sent')
  assert.deepEqual(toolNames, ['app_send_binding'])
  sender.edit({ text: 'Do not send from a revoked panel', target: 'current' })
  assert.ok(sender.preview())
  await revoke({ root, token: viewToken })
  assert.deepEqual(await sender.confirm(), { status: 'unverified' })
  assert.deepEqual(toolNames, ['app_send_binding', 'app_send_binding'])
  assert.deepEqual(sent, [{ role: 'user', content: [{ type: 'text', text: 'First conversation' }] }])
}))

test('app send binding proof is one-use and cannot carry a project or conversation override', async () => fixture(async ({ data, a }) => {
  const root = path.join(data, 'binding-v1')
  const pending = await prepare({ root, conversationId: 'ca', projectId: 'pa', cwd: a })
  await claim({ root, token: pending.bridgeToken, conversationId: 'ca', projectId: 'pa', workspacePaths: [a],
    cwd: a, toolCallId: 'open' })
  const { viewToken } = await bind({ root, token: pending.bridgeToken })
  const call = (token, requestToken, extra = {}) => handle({ method: 'tools/call', params: {
    name: 'app_send_binding', arguments: { viewToken: token, requestToken, ...extra },
  } }, { root })
  const requestToken = newToken()
  const result = await call(viewToken, requestToken)
  assert.deepEqual(result.structuredContent.data, { conversationId: 'ca', projectId: 'pa', workspace: await realpath(a) })
  await assert.rejects(call(viewToken, requestToken), /EEXIST/)
  await assert.rejects(call(viewToken, newToken(), { projectId: 'other' }), /argument/)
  await assert.rejects(call(newToken(), newToken()), /ENOENT|Unbound/)
  await revoke({ root, token: viewToken })
  await assert.rejects(call(viewToken, newToken()), /revoked/)
}))

test('project reads use verified root and fixed read-only GitHub endpoints', async () => fixture(async ({ a }) => {
  const calls = []
  const runner = async (command, args) => {
    calls.push({ command, args })
    if (args.includes('--show-toplevel')) return a
    if (args.includes('get-url')) return 'https://github.com/example/test.git\n'
    return '## test\n'
  }
  const githubClient = async (repo, endpoint) => {
    calls.push({ repo, endpoint })
    if (endpoint.startsWith('issues?')) return [
      { number: 4, title: 'Map', state: 'open', labels: [{ name: 'wayfinder:map' }] },
      { number: 5, title: 'PR', pull_request: { url: 'x' } },
    ]
    if (endpoint === 'issues/4') return { number: 4, title: 'Map', state: 'open', labels: [{ name: 'wayfinder:map' }] }
    if (endpoint.startsWith('issues/4/sub_issues?')) return [{ number: 6, title: 'Task', state: 'open' }]
    if (endpoint.startsWith('issues/6/dependencies/blocked_by?')) return [{ number: 3, title: 'Gate', state: 'open' }]
    throw new Error('Unexpected endpoint')
  }
  const view = { workspace: a, conversationId: 'c', projectId: 'p' }
  const result = await readProject(view, { kind: 'map', page: 2 }, { runner, githubClient })
  assert.equal(result.repo, 'example/test')
  assert.deepEqual(result.issues.map(issue => issue.number), [4])
  assert.deepEqual(calls.map(call => call.endpoint).filter(Boolean), ['issues?state=all&labels=wayfinder%3Amap&per_page=30&page=2'])
  const detail = await readProject(view, { kind: 'map', number: 4 }, { runner, githubClient })
  assert.equal(detail.tickets[0].dependencies.blockedBy[0].number, 3)
  await assert.rejects(readProject(view, { kind: 'issue', number: '../5' }, { runner, githubClient }), /Invalid issue number/)
  await assert.rejects(readProject(view, { kind: 'map', page: -1 }, { runner, githubClient }), /Invalid page/)
}))

test('board frontier excludes unknown and blocked issues; diff uses fixed git arguments', async () => fixture(async ({ a }) => {
  const calls = []
  const runner = async (command, args) => {
    calls.push({ command, args })
    if (args.includes('--show-toplevel')) return a
    return args.includes('get-url') ? 'git@github.com:example/test.git' : 'diff output'
  }
  const githubClient = async (_repo, endpoint) => {
    if (endpoint.startsWith('issues?')) return [
      { number: 1, title: 'Ready', state: 'open', labels: [{ name: 'ready-for-agent' }], assignees: [] },
      { number: 2, title: 'Blocked', state: 'open', labels: [{ name: 'ready-for-agent' }], assignees: [] },
      { number: 3, title: 'Unknown', state: 'open', labels: [{ name: 'ready-for-agent' }], assignees: [] },
    ]
    if (endpoint.includes('issues/1/dependencies')) return []
    if (endpoint.includes('issues/2/dependencies')) return [{ number: 9, title: 'Gate', state: 'open' }]
    throw new Error('Backend dependency unavailable')
  }
  const view = { workspace: a, conversationId: 'c', projectId: 'p' }
  const board = await readProject(view, { kind: 'board', state: 'open' }, { runner, githubClient })
  assert.deepEqual(board.frontier, [1])
  assert.equal(board.issues[2].recommendation, '依赖未核实')
  const diff = await readProject(view, { kind: 'diff' }, { runner, githubClient })
  assert.equal(diff.working, 'diff output')
  assert.equal(diff.staged, 'diff output')
  const safePrefix = ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false',
    '-c', 'core.hooksPath=NUL', '-c', 'core.pager=cat', '-c', 'diff.external=', '-C', a]
  assert.deepEqual(calls.filter(call => call.args.includes('diff')).map(call => call.args), [
    [...safePrefix, 'diff', '--no-ext-diff', '--no-textconv', '--'],
    [...safePrefix, 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--'],
  ])
  await assert.rejects(readProject(view, { kind: 'board', label: '../../secret' }, { runner, githubClient }), /Invalid board filter/)
}))
