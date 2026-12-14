import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import { renderDshClient } from '../dsh-port/build.mjs'
import { fixtureContext } from '../dsh-port/verify-ui.mjs'

async function client(t, host) {
  const dom = new JSDOM('<main id="root"></main>', { url: 'https://local.invalid', runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  const doc = w.document
  const route = { threadId: 'thread-A', projectId: 'desktop-A', projectRoot: 'C:/Project/Repo', cwd: 'C:/Project/Repo' }
  const issue = { number: 42, key: '42', title: 'First linked map', state: 'OPEN', type: 'issue', labels: ['wayfinder:map'], assignees: [], blockedBy: [] }
  const board = {
    ok: true, workspaceRoot: route.projectRoot, repoRoot: route.projectRoot, repo: { owner: 'fixture', name: 'repo' },
    repository: { name: 'fixture/repo', refId: 'fixture/repo' }, issues: [issue], labels: [], maps: [],
    selection: { backendId: 'github' }, backendModules: [{ id: 'github' }],
  }
  const state = { projectId: 'project-A', head: 'abc', revision: 0, runs: [], cliPath: 'C:\\Deck\\cli.mjs' }
  const messages = [], changes = [], reads = []
  function snapshot(payload, write) {
    if (host === 'codex') assert.equal(payload.expectedThreadId, route.threadId)
    else assert.equal(payload.workspaceId, 'workspace-a')
    if (write) {
      changes.push(payload.command)
      state.revision++
      state.runs = [{ ...payload.command, status: 'prepared', records: [], next: [], events: [],
        criteria: payload.command.criteria.map(item => ({ ...item, status: 'ready', missing: ['test'] })) }]
    } else reads.push(payload)
    return structuredClone(state)
  }
  const upstream = ({ method }) => ({
    ok: true, value: ['snapshot', 'refresh'].includes(method) ? board
      : method === 'issueDetail' ? { ok: true, issue: { ...issue, body: 'Map body', comments: { nodes: [] } } }
      : { ok: true, cwd: route.cwd, workspaceRoot: route.projectRoot },
  })
  let switchProject
  if (host === 'codex') {
    const dir = await mkdtemp(join(tmpdir(), 'msd-factory-client-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    execFileSync(process.execPath, [fileURLToPath(new URL('./build.mjs', import.meta.url)), '--outdir', dir], { windowsHide: true })
    w.eval(await readFile(join(dir, 'client.js'), 'utf8'))
    w.postMessage = request => {
      if (!request.id) return
      const { name, arguments: input } = request.params
      if (request.method === 'ui/message') messages.push(request.params)
      const result = request.method === 'ui/initialize' ? { hostCapabilities: { experimental: { 'openai/message': { draft: {} } } } }
        : name === 'deck_current_project' ? { structuredContent: { ...route } }
        : name === 'deck_factory_read' || name === 'deck_factory_write' ? { structuredContent: snapshot(input, name === 'deck_factory_write') }
        : name === 'deck_upstream_read' ? { structuredContent: upstream(input) } : {}
      queueMicrotask(() => w.dispatchEvent(new w.MessageEvent('message', { source: w, data: { jsonrpc: '2.0', id: request.id, result } })))
    }
    w.eval(await readFile(new URL('sidebar-bridge.js', import.meta.url), 'utf8'))
    switchProject = () => { route.threadId = 'thread-B'; route.projectRoot = 'C:/other' }
    t.after(() => w.dispatchEvent(new w.Event('pagehide')))
  } else {
    const f = fixtureContext()
    for (const store of [f.services.locale, f.services.sessions.list, f.services.workspaces.list]) {
      const stable = store.getSnapshot()
      store.getSnapshot = () => stable
    }
    f.services.sessions.get = () => f.session
    f.services.conversation.input = { requestDraftInitialization(binding, options) {
      messages.push({ sessionId: binding.sessionId, ...options })
      return 'applied'
    } }
    f.services.connection.rpc.call = async (channel, endpoint, request) =>
      ['factoryRead', 'factoryWrite'].includes(request.method)
        ? { ok: true, value: snapshot(request.payload, request.method === 'factoryWrite') }
        : upstream(request)
    w.eval(buildSync({ write: false, bundle: true, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' }, stdin: {
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      contents: 'window.React = require("react"); window.createRoot = require("react-dom/client").createRoot;',
    } }).outputFiles[0].text)
    w.__ModuleLoader__ = { load(plugin) { plugin.factory(() => w.React).apply(f.ctx) } }
    w.eval(await renderDshClient())
    const panel = f.registered.find(entry => entry.name === 'sidebar.right.pane.tab')
    const root = w.createRoot(doc.getElementById('root'))
    const view = f.services.sessions.list.getSnapshot()
    root.render(w.React.createElement(panel.component, { sessionId: f.session.id, session: f.session,
      useSessions: select => typeof select === 'function' ? select(view) : view }))
    switchProject = () => { f.workspace.workspaceId = 'workspace-b' }
    t.after(() => { root.unmount(); f.effects.reverse().forEach(dispose => dispose()) })
  }
  t.after(() => w.close())
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (check()) return
      await new Promise(resolve => setTimeout(resolve, 15))
    }
    assert.fail('Timed out: ' + (doc.querySelector('.msd-v4')?.outerHTML || doc.body.textContent).slice(0, 800))
  }
  return { doc, w, messages, reads, changes, switchProject, until }
}

for (const host of ['codex', 'dsh']) test(host + ' assembled client opens a map, saves locally, appends a draft and refuses a stale target', async t => {
  const { doc, w, messages, reads, changes, switchProject, until } = await client(t, host)
  const button = text => [...doc.querySelectorAll('.msd-v4 button')].find(b => b.textContent === text)
  const field = name => doc.querySelector('.msd-v4 [aria-label="' + name + '"]')
  await until(() => doc.querySelector('[aria-label="#42 First linked map"]'))
  assert.equal(reads.length, 0, 'factory does not inspect the workspace in a hidden tab')
  doc.querySelector('[aria-label="#42 First linked map"]').click()
  await until(() => doc.querySelector('[data-bottom-action-bar] [data-open-factory]'))
  doc.querySelector('[data-bottom-action-bar] [data-open-factory]').click()
  await until(() => field('地图编号'))
  assert.equal(field('地图编号').value, '42')
  assert.equal(field('交付目标').value, 'First linked map')
  assert.equal(doc.querySelector('[data-mattskills-tab="factory"]').getAttribute('aria-selected'), 'true')
  assert.match(doc.querySelector('.msd-v4').textContent, /V4 [0-9a-f]{12}/)
  const control = field('验收条件 1')
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, 'Observe')
  control.dispatchEvent(new w.Event('input', { bubbles: true }))
  button('保存运行').click()
  await until(() => button('填入当前聊天'))
  assert.equal(changes.length, 1)
  assert.equal(changes[0].map, '42')
  assert.equal(messages.length, 0)
  const preview = field('接续草稿').value
  button('填入当前聊天').click()
  await until(() => messages.length === 1 && !button('填入当前聊天').disabled)
  if (host === 'codex') {
    assert.equal(messages[0]._meta['openai/message'].send, false)
    assert.equal(messages[0].content[0].text, preview)
    assert.match(messages[0].content[0].text, /^\$wayfinder/)
  } else {
    assert.equal(messages[0].whenDraftExists, 'append')
    assert.equal(messages[0].prompt, preview)
    assert.equal(messages[0].sessionId, 'session-a')
    assert.match(messages[0].prompt, /^\/wayfinder/)
    assert.doesNotMatch(messages[0].prompt, /\$implement/)
  }
  switchProject()
  button('暂停').click()
  await until(() => doc.querySelector('.msd-v4 [role=alert]'))
  assert.equal(changes.length, 1)
  assert.equal(messages.length, 1)
})
