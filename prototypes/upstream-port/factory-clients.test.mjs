import {overviewRows} from '../../shared/mattskillsdeck/v4/quality.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { WRITE_ENDPOINTS } from './rpc-endpoints.mjs'
import { createReadRpc } from '../dsh-port/host/read-rpc.mjs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import { renderDshClient } from '../dsh-port/build.mjs'
import { fixtureContext } from '../dsh-port/verify-ui.mjs'
import { runsFrom } from '../../shared/mattskillsdeck/v4/run.mjs'
import { inspectBuild } from './install.mjs'
import { observeHandoff } from '../../shared/mattskillsdeck/v4/native-check.mjs'

test('both packaged clients have the same bytes from the repository root and adapter working directories', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'msd-factory-build-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const digest = data => createHash('sha256').update(data).digest('hex')
  const root = new URL('../../', import.meta.url)
  const output = async cwd => {
    execFileSync(process.execPath, [fileURLToPath(new URL('./build.mjs', import.meta.url)), '--outdir', dir], { cwd, windowsHide: true })
    const codex = await readFile(join(dir, 'client.js'), 'utf8')
    const script = 'import {renderDshClient} from ' + JSON.stringify(new URL('../dsh-port/build.mjs', import.meta.url)) +
      ';process.stdout.write(await renderDshClient())'
    const dsh = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    })
    for (const source of [codex, dsh]) {
      assert.ok(!source.includes(fileURLToPath(root).replaceAll('\\', '/')))
      assert.ok(!source.includes('\r\n'), 'generated clients use LF even on Windows checkouts')
    }
    return { codex: digest(codex), dsh: digest(dsh) }
  }
  assert.deepEqual(await output(root), await output(new URL('.', import.meta.url)))
  const manifestPath = join(dir, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath))
  assert.match(manifest.factoryBuildId, /^[0-9a-f]{12}$/)
  assert.equal(manifest.clientSha256LF, digest(await readFile(join(dir, 'client.js'))))
  assert.equal((await inspectBuild(dir)).built, true)
  await writeFile(manifestPath, JSON.stringify({ ...manifest, factoryBuildId: 'stale' }))
  assert.equal((await inspectBuild(dir)).built, false)
  await writeFile(manifestPath, JSON.stringify(manifest))
  await writeFile(join(dir, 'client.js'), 'old cached client')
  assert.equal((await inspectBuild(dir)).built, false)
})

async function boardClient(...args) {
  const result = await client(...args)
  const {doc, until} = result
  await until(() => doc.querySelector('[data-aurora-view=home]'))
  await until(() => result.reads.length === 1)
  doc.querySelector('[data-mattskills-tab=board]').click()
  await until(() => !doc.querySelector('[data-mattskills-panel=board]').hidden)
  return result
}


async function client(t, host, draftsAvailable = true, delayedSnapshots, extra = [], offline = false, setup, reload) {
  const dom = new JSDOM('<main id="root"></main>', { url: 'https://local.invalid', runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  if (reload) Object.assign(w.localStorage, reload.storage)
  if(reload?.english)w.document.documentElement.lang='en'
  w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  const doc = w.document
  const route = { repo: 'fixture-binding', threadId: 'thread-A', projectId: 'desktop-A', projectRoot: 'C:/Project/Repo', cwd: 'C:/Project/Repo' }
  const issue = { number: 42, key: '42', title: 'First linked map', state: 'OPEN', type: 'issue', labels: ['wayfinder:map'], assignees: [], blockedBy: [] }
  const board = {
    ok: true, workspaceRoot: route.projectRoot, repoRoot: route.projectRoot, repo: { owner: 'fixture', name: 'repo' },
    repository: { name: 'fixture/repo', refId: 'fixture/repo' }, issues: [issue,...extra], labels: [], maps: [],
    selection: { backendId: 'github' }, backendModules: [{ id: 'github' }],
  }
  const state = { projectId: 'project-A', head: 'abc', revision: 0, runs: [], cliPath: 'C:\\Deck\\cli.mjs' }
  if(reload?.runs)state.runs=reload.runs
  const messages = [], changes = [], reads = [], boardRequests = []
  function snapshot(payload, write) {
    if (host === 'codex') assert.equal(payload.expectedThreadId, route.threadId)
    else {
      assert.equal(payload.sessionId, 'session-a')
      assert.equal(payload.workspaceId, 'workspace-a')
      assert.equal(payload.expectedWorkspace, 'c:/project/repo')
    }
    if (payload.knowledge === 'documents') {
      assert.equal(write, false)
      reads.push(payload)
      return { binding:'test-project', revision: 'd'.repeat(64), terms: ['linked', 'unrelated'].map(name => ({
        name, id: name, definition: name + ' definition', avoid: [], related: [], file: 'GLOSSARY.md', line: 7,
      })), adrs: [], warnings: [] }
    }
    if(payload.verifyTarget==='overview:fixture/repo'){
      boardRequests.push('overview')
      if(offline)throw Error('offline')
      if(reload?.runs)return {binding:'test-project',overview:{repo:'fixture/repo',at:'2026-12-21',
        revision:state.revision,rows:overviewRows(state)}}
      return {binding:'test-project',overview:{repo:'fixture/repo',at:'2026-12-21',rows:[{number:42,parent:null,
        counts:{tasks:2,implemented:2,total:2,historical:2,current:1},blocked:1}]}}
    }
    if (payload.verifyTarget?.startsWith('board:fixture/repo:') && extra.length && !(reload?.runs && payload.verifyTarget==='board:fixture/repo:42')) {
      const number = Number(payload.verifyTarget.split(':').at(-1))
      const row = extra.find(item=>item.number===number)
      if(row?.focus)return {binding:'test-project',lookup:{target:{number,parent:42,kind:'child'},title:row.title,
        status:{projectId:state.projectId,revision:0,head:state.head,repo:'fixture/repo',at:'2026-12-21',lines:['待核验'],
          focus:{runId:'map-run',map:'42',criterion:'i51',current:false}}}}
      if (row?.denied) return {binding:'test-project'}
      const parent = row?.actualParent ?? null
      return {binding:'test-project',lookup:{target:{number,parent,kind:parent===null?'standalone':'child'},title:row.title}}
    }
    if (payload.verifyTarget === 'board:fixture/repo:42') return {binding:'test-project',
      lookup:{status:{current:reload?.remote,children:reload?.children,projectId:state.projectId,revision:state.revision,head:state.head,repo:'fixture/repo',at:'2026-12-20',lines:['关闭 2/2 · 本地验收 0/2']},target:{number:42,kind:'map',parent:null},title:issue.title,specification:'Map body'}}
    if (write) {
      changes.push(payload.command)
      state.revision++
      state.runs = runsFrom(changes.map(command => ({ command, version: state.head, at: '2026-12-14T10:00:00.000Z' })), state.head)
    } else reads.push(payload)
    return { ...structuredClone(state), binding: 'test-project' }
  }
  const handoff = { file: reload?.file ?? null, opens: [], queries: [], routes: [] }
  function readHandoff(method, payload) {
    handoff.onRead?.()
    handoff.queries.push({ method, payload })
    return { ok: true, value: { ok: true, file: handoff.file } }
  }
  const upstream = ({ method, payload }) => method === 'skill.prepare' && state.skillOffline
    ? (boardRequests.push(method), {ok:true, value:{status:'attention', bindings:[{status:'install-failed-no-usable-source', usable:false}]}})
    : ['handoffLatest', 'handoffResolve'].includes(method)
    ? readHandoff(method, payload)
    : setup && ['chain','initPublish'].includes(method) ? setup(method,payload) : ({
    ok: true, value: method==='refresh' ? {...board} : method==='snapshot' ? board
      : method === 'issueDetail' ? { ok: true, issue: { ...issue, body: 'Map body', comments: { nodes: [] } } }
      : { ok: true, cwd: route.cwd, workspaceRoot: route.projectRoot },
  })
  let switchProject, roundTrip
  if (host === 'codex') {
    const dir = await mkdtemp(join(tmpdir(), 'msd-factory-client-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    execFileSync(process.execPath, [fileURLToPath(new URL('./build.mjs', import.meta.url)), '--outdir', dir], { windowsHide: true })
    w.eval(await readFile(join(dir, 'client.js'), 'utf8'))
    w.postMessage = request => {
      if (!request.id) return
      const { name, arguments: input } = request.params
      if (['handoffLatest','handoffResolve'].includes(input?.method)) handoff.routes.push([input.method, name])
      if (request.method === 'ui/open-link') {
        handoff.opens.push(new URL(request.params.url))
        if (handoff.loseReceipt) throw new Error('receipt lost')
      }
      if (request.method === 'ui/message') messages.push(request.params)
      if (name === 'deck_upstream_read') boardRequests.push(input.method)
      else if (name && !['deck_current_project','deck_factory_read','deck_factory_write'].includes(name)) boardRequests.push(name)
      // The bridge first rechecks the lookup reply, then the draft transport reads identity.
      const failIdentity = name === 'deck_current_project' && handoff.identityCountdown &&
        --handoff.identityCountdown === 0
      const result = failIdentity ? { isError: true } : request.method === 'ui/initialize' ? { hostCapabilities: draftsAvailable ? { openLinks: {}, experimental: { 'openai/message': { draft: {} } } } : {} }
        : name === 'deck_current_project' ? { structuredContent: { ...route } }
        : name === 'deck_factory_read' || name === 'deck_factory_write' ? { structuredContent: (w.encodeFactory ?? (v => v))(snapshot(input, name === 'deck_factory_write')) }
        : name === 'deck_upstream_read' || name === 'deck_upstream_write' ? { structuredContent: upstream(input) } : {}
      const reply = () => w.dispatchEvent(new w.MessageEvent('message', { source: w, data: { jsonrpc: '2.0', id: request.id, result } }))
      if (delayedSnapshots && name === 'deck_upstream_read' && input.method === 'snapshot') delayedSnapshots.push(reply)
      else queueMicrotask(reply)
    }
    w.__DECK_WRITE_METHODS__ = [...WRITE_ENDPOINTS]
    w.eval(await readFile(new URL('sidebar-bridge.js', import.meta.url), 'utf8'))
    switchProject = () => { route.threadId = 'thread-B'; route.projectRoot = 'C:/other' }
    t.after(() => w.dispatchEvent(new w.Event('pagehide')))
  } else {
    const f = fixtureContext()
    if(reload?.english){
      f.services.locale.getSnapshot=()=>({active:'en',locales:[],revision:0})
      f.services.locale.bind=ns=>key=>f.localeRegistrations.find(l=>l.namespace===ns)?.dictionaries.en?.[key]||key
    }
    const listeners = new Set()
    f.services.sessions.list.subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
    roundTrip = () => {
      const original = f.session.cwd
      for (const cwd of ['C:/other', original]) {
        f.session.cwd = cwd
        for (const fn of listeners) fn()
      }
    }
    for (const store of [f.services.locale, f.services.sessions.list, f.services.workspaces.list]) {
      const stable = store.getSnapshot()
      store.getSnapshot = () => stable
    }
    f.services.sessions.get = () => f.session
    const connect = async (...args) => {
      handoff.opens.push(args)
      if (handoff.loseReceipt) throw new Error('receipt lost')
      return 'new-session'
    }
    handoff.setAvailable = available => { f.services.uiWorkspace.connectWorkspace = available ? connect : undefined }
    handoff.setAvailable(true)
    const retain = f.services.sessions.retain
    f.services.sessions.retain = sessionId => {
      const reference = retain(sessionId)
      return {...reference, binding:{...reference.binding,sessionId}}
    }
    f.services.conversation.input = draftsAvailable ? { requestDraftInitialization(binding, options) {
      messages.push({ sessionId: binding.sessionId, ...options })
      return 'applied'
    } } : undefined
    f.services.connection.rpc.call = async (channel, endpoint, request) =>
      delayedSnapshots && request.method === 'factoryRead' && !request.payload.revisionOnly
        ? new Promise(resolve => delayedSnapshots.push(() => resolve({ok:false,error:{message:'STALE-SESSION-A'}})))
        :
      ['factoryRead', 'factoryWrite'].includes(request.method)
        ? { ok: true, value: snapshot(request.payload, request.method === 'factoryWrite') }
        : (boardRequests.push(request.method), upstream(request))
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
    assert.fail('Timed out: ' + (doc.querySelector('.msd-v4')?.outerHTML || doc.body.textContent).slice(-2000))
  }
  return { handoff, doc, w, messages, reads, changes, switchProject, roundTrip, until, state, boardRequests }
}

test('handoff scans exclude empty Markdown files and directories on both hosts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'handoff-files-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const project = join(root, 'project')
  const folder = join(project, '.scratch', 'handoff')
  await mkdir(join(folder, 'directory.md'), { recursive: true })
  await writeFile(join(folder, 'empty.md'), '')
  const services = {
    subprocess: { spawn: assert.fail, resolveExecutable: assert.fail }, timer: { timeout: assert.fail },
    connection: { fetch: { register() {} } }, workspaceRegistry: { list: () => [{ path: project }] },
  }
  const rpc = createReadRpc({ ctx: { get: name => services[name] }, run: assert.fail, service: {} })
  const { createOriginalHost } = await import('./node-host.mjs')
  const previous = process.cwd()
  let codex
  process.chdir(root)
  try {
    codex = await createOriginalHost({ workspaceRoot: project, dataRoot: root })
    t.after(() => codex.dispose())
  } finally { process.chdir(previous) }
  for (const name of ['', 'empty*', 'directory.md', 'valid*']) {
    if (name === 'valid*') await writeFile(join(folder, 'valid.md'), 'ready')
    const method = name ? 'handoffResolve' : 'handoffLatest'
    const payload = { cwd: project, name }
    const response = await rpc.routeFetch(new Request('https://example.test/api/dsws', {
      method: 'POST', body: JSON.stringify({ type: 'client-request', rpcId: 'scan', payload: { method, payload } }),
    }))
    for (const result of [(await response.json()).result, await codex.call(method, payload)]) {
      assert.equal(result.value.ok, true)
      assert.equal(result.value.file, name === 'valid*' ? 'valid.md' : null)
    }
  }
})

for (const host of ['codex', 'dsh']) test(host + ' handoff retries only before dispatch and locks on lost receipt', async t => {
  const { doc, handoff, until, messages } = await client(t, host)
  handoff.file = 'retry.md'
  const accept = () => doc.querySelector('[data-draft-toolbar] button:last-child')
  await until(() => accept()?.disabled === false)
  if (host === 'codex') handoff.onRead = () => { handoff.identityCountdown = 2 }
  else handoff.setAvailable(false)
  const count = handoff.queries.length
  accept().click()
  await until(() => handoff.queries.length > count && !accept().previousElementSibling.disabled &&
    (host !== 'codex' || handoff.identityCountdown === 0))
  assert.equal(accept().disabled, false)
  assert.deepEqual(handoff.opens, [])
  handoff.onRead = null
  handoff.setAvailable?.(true)
  handoff.loseReceipt = true
  accept().click()
  await until(() => handoff.opens.length === 1 && !accept().previousElementSibling.disabled)
  assert.ok(accept().disabled)
  accept().click()
  assert.equal(handoff.opens.length, 1)
  assert.deepEqual(messages, [])
})

for (const host of ['codex', 'dsh']) test(host + ' handoff reload keeps the timestamp and prevents another open', async t => {
  const reload = (previous, file) => boardClient(t, host, true, null, [], false, null,
    { storage: { ...previous.w.localStorage }, file })
  const accept = f => f.doc.querySelector('[data-draft-toolbar] button:last-child')
  const first = await boardClient(t, host)
  await first.until(() => accept(first))
  accept(first).previousElementSibling.click()
  await first.until(() => first.handoff.queries.at(-1)?.method === 'handoffResolve')
  const prefix = first.handoff.queries.at(-1).payload.name
  const pending = await reload(first, 'old.md')
  await pending.until(() => pending.handoff.queries.length && accept(pending))
  assert.ok(pending.handoff.queries.every(q => q.payload.name === prefix))
  assert.ok(accept(pending).disabled)
  const file = prefix.slice(0, -1) + '-ready.md'
  const ready = await reload(pending, file)
  await ready.until(() => accept(ready)?.disabled === false)
  accept(ready).click()
  await ready.until(() => ready.handoff.opens.length === 1)
  const again = await reload(ready, file)
  await again.until(() => again.handoff.queries.length && accept(again))
  await new Promise(resolve => again.w.requestAnimationFrame(resolve))
  assert.ok(accept(again).disabled)
  accept(again).click()
  assert.deepEqual(again.handoff.opens, [])
})

for (const host of ['codex', 'dsh']) test(host + ' board handoff fills only the active chat draft', async t => {
  const { doc, messages, until, changes } = await boardClient(t, host)
  await until(() => doc.querySelector('[data-draft-toolbar]'))
  const buttons = doc.querySelectorAll('[data-draft-toolbar] button')
  assert.equal(buttons.length, 5)
  const handoff = buttons[3]
  assert.equal(handoff.textContent, '交接')
  assert.equal(handoff.type, 'button')
  handoff.focus()
  assert.ok(doc.activeElement === handoff)
  handoff.click()
  await until(() => messages.length === 1)
  const [draft] = messages
  const prompt = host === 'codex' ? draft.content[0].text : draft.prompt
  assert.ok(prompt.startsWith(host === 'codex' ? '$handoff' : '/handoff'))
  assert.match(prompt, /\.scratch\/handoff\/\d{8}-\d{6}-\d{3}-<短标题>\.md/)
  assert.ok(prompt.includes(host === 'codex' ? 'thread-A' : 'session-a'))
  if (host === 'codex') assert.equal(draft._meta['openai/message'].send, false)
  else {
    assert.equal(draft.sessionId, 'session-a')
    assert.equal(draft.whenDraftExists, 'append')
  }
  assert.deepEqual(changes, [])
})

for (const host of ['codex', 'dsh']) test(host + ' accepts handoff only after rechecking the current project file', async t => {
  const { doc, handoff, messages, until } = await boardClient(t, host)
  const old = handoff.file = '20261220-120000-000-old.md'
  const accept = () => doc.querySelector('[data-draft-toolbar] button:last-child')
  const reopen = async () => {
    doc.querySelector('[data-mattskills-tab="factory"]').click()
    await until(() => doc.querySelector('[data-mattskills-panel="board"]').hidden)
    doc.querySelector('[data-mattskills-tab="board"]').click()
    await until(() => !doc.querySelector('[data-mattskills-panel="board"]').hidden)
  }
  await until(() => accept()?.textContent === '接受交接' && !accept().disabled)
  handoff.file = null
  const count = handoff.queries.length
  accept().click()
  await until(() => handoff.queries.length > count && accept().disabled)
  assert.equal(handoff.opens.length, 0)
  handoff.file = old
  await reopen()
  await until(() => !accept().disabled)
  accept().previousElementSibling.click()
  await until(() => messages.length === 1 && handoff.queries.at(-1)?.method === 'handoffResolve')
  const draft = host === 'codex' ? messages[0].content[0].text : messages[0].prompt
  const ts = draft.match(/\d{8}-\d{6}-\d{3}/)[0]
  assert.equal(handoff.queries.at(-1).payload.name, ts + '*')
  if (host === 'codex') {
    assert.deepEqual(handoff.routes[0], ['handoffLatest', 'deck_upstream_read'])
    assert.deepEqual(handoff.routes.at(-1), ['handoffResolve', 'deck_upstream_write'])
  }
  assert.ok(accept().disabled)
  handoff.file = ts + '-actual.md'
  await reopen()
  await until(() => !accept().disabled)
  assert.equal(accept().dataset.handoffFile,handoff.file)
  const source={id:'original',projectId:host==='codex'?'desktop-A':'workspace-a',projectRoot:'C:/Project/Repo',draft,sentCount:0}
  const finish=await observeHandoff(async()=>({
    active:handoff.opens.length?'new-session':'original',
    handoffPath:(host==='codex'?'C:/Project/Repo':'c:/project/repo')+'/.scratch/handoff/'+accept().dataset.handoffFile,
    sessions:[source,...handoff.opens.map(link=>({
      id:'new-session',projectId:host==='codex'?link.searchParams.get('projectId'):link[0],
      draft:host==='codex'?link.searchParams.get('prompt'):messages[1]?.prompt,sentCount:0
    }))]
  }))
  accept().focus()
  assert.ok(doc.activeElement === accept())
  accept().click()
  accept().click()
  await until(() => handoff.opens.length && (host === 'codex' || messages.length === 2))
  const link = handoff.opens[0]
  if (host === 'codex') {
    assert.equal(link.host, 'new')
    assert.equal(link.searchParams.get('projectId'), 'desktop-A')
    assert.equal(link.searchParams.get('path'), 'C:/Project/Repo')
    assert.equal(messages.length, 1)
  } else {
    assert.equal(link[0], 'workspace-a')
    assert.equal(messages[1].sessionId, 'new-session')
    assert.equal(messages[1].whenDraftExists, 'append')
  }
  const prompt = host === 'codex' ? link.searchParams.get('prompt') : messages[1].prompt
  assert.ok(prompt.replaceAll('\\','/').includes('/.scratch/handoff/' + handoff.file))
  assert.ok(!prompt.includes(old))
  const measured=await finish()
  assert.equal(measured.project,source.projectId)
  assert.equal(measured.count,1)
  assert.ok(measured.file,'missing document digest')
  assert.equal(measured.expected,measured.file)
  assert.equal(measured.before,measured.after)
  assert.ok(!JSON.stringify(measured).includes(prompt))
  await until(() => !accept().previousElementSibling.disabled)
  assert.ok(accept().disabled)
  assert.equal(handoff.opens.length, 1)
})

for (const host of ['codex', 'dsh']) test(host + ' accepts handoff only while the original project stays bound', async t => {
  const { doc, handoff, messages, until, switchProject } = await boardClient(t, host)
  handoff.file = '20261220-120000-000-existing.md'
  const accept = () => doc.querySelector('[data-draft-toolbar] button:last-child')
  await until(() => accept()?.disabled === false)
  let switched = false
  handoff.onRead = () => { switchProject(); switched = true }
  accept().click()
  await until(() => switched && !accept().previousElementSibling.disabled)
  assert.deepEqual(handoff.opens, [])
  assert.deepEqual(messages, [])
})

test('Codex discards a delayed board snapshot after pagehide without an unhandled rejection', async t => {
  const delayed = []
  const { doc, w, until, reads, messages, changes, boardRequests } = await client(t, 'codex', true, delayed)
  const tab = () => doc.querySelector('[data-mattskills-tab="factory"]')
  await until(() => delayed.length && tab())
  tab().click()
  await until(() => reads.length && doc.querySelector('.msd-v4 form'))
  // The second initialization reads the chain immediately after reusing the
  // in-flight snapshot. Wait for that host request, not just the factory tab.
  await until(() => delayed.length >= 2 && boardRequests.filter(method => method === 'chain').length >= 2)
  w.dispatchEvent(new w.Event('pagehide'))
  for (const reply of delayed) reply()
  // Let the RPC handlers and the test runner's unhandled-rejection check run.
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(tab(), null)
  assert.doesNotMatch(doc.body.textContent, /First linked map/)
  assert.deepEqual([messages, changes], [[], []])
})

test('Codex opens a factory larger than the 16 MiB MCP line limit without dropping history', async t => {
  const { encodeFactory } = await import('./sidebar-server.mjs')
  const { gunzipSync } = await import('node:zlib')
  const { doc, state, until } = await client(t, 'codex')
  const history = '历史记录'.repeat(1500000)
  const small = { revision: 393 }
  assert.deepEqual(encodeFactory(small), small)
  const w = doc.defaultView
  Object.assign(w, { Blob, Response, DecompressionStream })
  let packed = false
  w.encodeFactory = value => {
    if (!value.runs) return value
    const wire = encodeFactory({ ...value, history })
    assert.ok(Buffer.byteLength(JSON.stringify(wire)) < 16 * 1024 * 1024)
    const restored = JSON.parse(gunzipSync(Buffer.from(wire.factoryGzip, 'base64')))
    assert.equal(restored.history === history, true)
    packed = true
    return wire
  }
  state.revision = 393
  state.runs = runsFrom([{ version: state.head, command: {
    map: '42', requestId: 'large', revision: 0, op: 'create', title: 'Compressed history',
    strategy: 'standard', mode: 'interactive', scope: 'workflow',
    criteria: [{ id: 'list', text: 'Preserved data', needs: ['test'], dependsOn: [] }],
  } }], state.head)
  await until(() => doc.querySelector('[data-mattskills-tab="factory"]'))
  doc.querySelector('[data-mattskills-tab="factory"]').click()
  await until(() => packed && doc.querySelector('.msd-v4')?.textContent.includes('Compressed history'))
})

for (const host of ['codex', 'dsh']) test(host + ' keeps previews and local editing available without a composer', async t => {
  const { doc, state, until, messages, changes } = await client(t, host, false)
  const button = text => [...doc.querySelectorAll('.msd-v4 button')].find(b => b.textContent === text)
  state.revision = 1
  state.runs = runsFrom([{ version: state.head, command: {
    map: '42', requestId: 'earlier', revision: 0, op: 'create', title: 'Preview',
    strategy: 'standard', mode: 'interactive', scope: 'workflow',
    criteria: [{ id: 'list', text: 'Independent rows visible', needs: ['test'], dependsOn: [] }],
  } }], state.head)
  await until(() => doc.querySelector('[data-mattskills-tab="factory"]'))
  doc.querySelector('[data-mattskills-tab="factory"]').click()
  await until(() => doc.querySelector('[aria-label="接续草稿"]'))
  assert.equal(button('填入当前聊天').disabled, true)
  assert.match(doc.querySelector('[aria-label="接续草稿"]').value, /wayfinder/)
  button('录屏').click()
  await until(() => button('预览录屏草稿'))
  assert.equal(button('填入草稿').disabled, true)
  assert.equal(button('预览录屏草稿').disabled, false)
  assert.equal(button('保存片段记录').disabled, false)
  assert.equal(doc.querySelector('.msd-v4 [role=alert]'), null)
  assert.equal(changes.length, 0)
  assert.equal(messages.length, 0)
})

function assertBoardReads(requests) {
  const permitted = new Set(['overview','bindings','chain','cwd','deck_host_context_probe','deck_sandbox_read','focus','handoffLatest',
    'issueDetail','listLabels','logBatch','logGetSwitch','namingPlan','portSnapshotCache','boardCache','registry','selection','snapshot','updateStatus'])
  assert.deepEqual(requests.filter(method=>!permitted.has(method)),[])
}

for (const host of ['codex','dsh']) test(host + ' board searches, checks parent and refuses mismatched or unreadable targets', async t => {
  const extra = [51,52,53,54].map(number=>({number,key:String(number),title:'Target '+number,state:'OPEN',type:'issue',
    labels:['ready-for-agent'],assignees:[],blockedBy:[],parentKey:number===52?'42':null,
    actualParent:[52,53].includes(number)?42:null,denied:number===54}))
  const {doc,w,messages,changes,boardRequests,until} = await boardClient(t,host,true,undefined,extra)
  await until(()=>doc.querySelector('[data-spec-search]'))
  const search = doc.querySelector('[data-spec-search]')
  const board = doc.querySelector('[data-mattskills-panel="board"]')
  for (const number of [51,52,53,54]) {
    search.value='Target '+number
    search.dispatchEvent(new w.Event('input',{bubbles:true}))
    const selector='[aria-label="#'+number+' Target '+number+'"]'
    await until(()=>doc.querySelector(selector+' [data-open-acceptance]'))
    const row=doc.querySelector(selector)
    const link=row.querySelector('[data-open-acceptance]')
    board.scrollTop=75
    link.click()
    if (number>52) {
      await until(()=>doc.querySelector('[data-factory-loading] [role="alert"]'))
      assert.ok(board.hidden)
      assert.ok(doc.querySelector('[data-mattskills-panel="factory"]').hidden)
      doc.querySelector('[data-mattskills-tab="board"]').click()
      await until(()=>!board.hidden && doc.activeElement===link)
    } else {
      await until(()=>board.hidden && doc.querySelector('.msd-v4')?.textContent.includes('暂无验收记录'))
      doc.querySelector('[data-mattskills-tab="board"]').click()
      await until(()=>doc.activeElement===link)
      assert.equal(board.scrollTop,75)
      assert.equal(search.value,'Target '+number)
    }
  }
  assert.deepEqual(messages,[])
  assert.deepEqual(changes,[])
  assertBoardReads(boardRequests)
})

for (const host of ['codex','dsh']) test(host + ' board opens read-only acceptance and restores detail focus', async t => {
  const { doc, w, messages, changes, until, boardRequests } = await boardClient(t,host)
  const row = '[aria-label="#42 First linked map"]'
  await until(()=>doc.querySelector(row))
  doc.querySelector(row).click()
  const selector = '[data-bottom-action-bar] [data-open-acceptance]'
  await until(()=>doc.querySelector(selector))
  const origin = doc.querySelector(selector)
  const board = doc.querySelector('[data-mattskills-panel="board"]')
  assert.equal(board.querySelector('[data-board-action],[data-issue-direct-actions],[data-architecture-action],.cd-abtn.label'),null)
  assert.equal(board.querySelector('textarea'), null)
  origin.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true}))
  origin.focus()
  origin.click()
  await until(()=>doc.querySelector('.msd-v4')?.textContent.includes('暂无验收记录'))
  assert.equal(doc.querySelector('.msd-v4 textarea'),null)
  assert.match(doc.querySelector('.msd-v4').textContent,/关闭 2\/2 · 本地验收 0\/2/)
  doc.querySelector('[data-mattskills-tab="board"]').click()
  await until(()=>!board.hidden && doc.activeElement===origin)
  const skills = [...board.querySelectorAll('button')].find(button=>button.textContent.trim()==='技能')
  skills.click()
  await until(()=>board.querySelector('.pixel-skillrow'))
  assert.equal(board.querySelector('[data-skill-auto]'),null)
  assert.ok(![...board.querySelectorAll('.pixel-skillrow button')].some(b=>b.textContent.trim()==='加载'))
  assert.deepEqual(messages,[])
  assert.deepEqual(changes,[])
  assertBoardReads(boardRequests)
})

for (const host of ['codex', 'dsh']) test(host + ' assembled client opens a map, saves locally, appends a draft and refuses a stale target', async t => {
  const { doc, w, messages, reads, changes, switchProject, roundTrip, until } = await boardClient(t, host)
  const button = text => [...doc.querySelectorAll('.msd-v4 button')].find(b => b.textContent === text)
  const field = name => doc.querySelector('.msd-v4 [aria-label="' + name + '"]')
  await until(() => doc.querySelector('[aria-label="#42 First linked map"]'))
  assert.equal(reads.length, 1, 'only Aurora home reads the summary')
  doc.querySelector('[aria-label="#42 First linked map"]').click()
  await until(() => doc.querySelector('[data-bottom-action-bar] [data-open-factory]'))
  assert.match(doc.querySelector('[data-open-factory]').title, /运行进度.*验收中心.*试验/)
  doc.querySelector('[data-bottom-action-bar] [data-open-factory]').click()
  await until(() => field('地图编号'))
  assert.equal(field('地图编号').value, '42')
  assert.equal(field('交付目标').value, 'First linked map')
  assert.equal(doc.querySelector('[data-mattskills-tab="factory"]').getAttribute('aria-selected'), 'true')
  assert.match(doc.querySelector('.msd-v4').textContent, /V4 [0-9a-f]{12}/)
  const enter = (label, value) => {
    const control = field(label)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, value)
    control.dispatchEvent(new w.Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  }
  enter('验收条件 1', 'Observe')
  enter('执行策略', 'parallel')
  button('保存运行').click()
  await until(() => button('填入当前聊天'))
  assert.equal(changes.length, 1)
  assert.equal(changes[0].map, '42')
  assert.equal(changes[0].strategy, 'parallel')
  assert.equal(messages.length, 0)
  doc.querySelector('[data-mattskills-tab="board"]').click()
  await until(()=>!doc.querySelector('[data-mattskills-panel="board"]').hidden)
  doc.querySelector('[data-bottom-action-bar] [data-open-acceptance]').click()
  await until(()=>button('前往工厂') && doc.querySelector('.msd-v4 article'))
  assert.equal(field('接续草稿'),null)
  assert.equal(button('填入当前聊天'),undefined)
  assert.equal(messages.length,0)
  assert.equal(changes.length,1)
  button('前往工厂').click()
  await until(()=>button('填入当前聊天') && !button('填入当前聊天').disabled)
  for (const [view, name] of [['反例与修订', '输入与操作'], ['录屏', '素材位置'], ['试验', '试验条件'], ['复盘', '纠正内容']]) {
    assert.ok(button(view), view)
    button(view).click()
    await until(() => field(name))
    assert.equal(field(name).closest('[hidden]')?.className, undefined, name)
    assert.equal(field(name).disabled, false)
  }
  button('验收').click()
  await until(() => doc.querySelector('.msd-v4 article'))
  await until(() => field('接续草稿'))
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
  const data = '记录原话 $implement、$wayfinder 与 /research'
  async function fill(name, label) {
    await until(() => field(name) && button(label)?.disabled === false)
    const text = field(name).value
    assert.ok(text.includes(data), label)
    const count = messages.length
    button(label).click()
    await until(() => messages.length === count + 1 && !button(label).disabled)
    const result = messages.at(-1)
    assert.equal(host === 'codex' ? result.content[0].text : result.prompt, text)
    if (host === 'codex') assert.equal(result._meta['openai/message'].send, false)
    else assert.equal(result.whenDraftExists, 'append')
  }
  button('录屏').click()
  await until(() => !field('素材位置').disabled)
  enter('素材位置', 'clips/board.mp4')
  enter('起点（秒）', '0')
  enter('终点（秒）', '1')
  enter('口述原话或备注', data)
  button('预览录屏草稿').click()
  await fill('录屏草稿', '填入草稿')
  button('试验').click()
  await until(() => !button('保存试验计划').disabled)
  enter('试验条件', data)
  enter('候选 1', 'Filter')
  enter('候选 2', 'Collapse')
  enter('隔离标识 1', 'filter-tree')
  enter('隔离标识 2', 'collapse-tree')
  button('保存试验计划').click()
  await fill('并行试验草稿', '填入并行试验草稿')
  button('复盘').click()
  await until(() => !field('纠正内容').disabled)
  enter('纠正内容', data)
  enter('纠正出处', '模拟反馈记录 #14')
  button('保存人工纠正').click()
  await until(() => button('采纳') && !button('采纳').disabled)
  button('采纳').click()
  await fill('改进草稿', '填入改进草稿')
  button('录屏').click()
  await until(() => !field('素材位置').disabled)
  assert.equal(field('口述原话或备注').value, data)
  button('暂停').click()
  await until(() => button('解除暂停'))
  assert.equal(button('填入草稿').disabled, true)
  assert.equal(button('保存片段记录').disabled, true)
  button('解除暂停').click()
  await until(() => button('暂停') && !button('填入草稿').disabled)
  const writes = changes.length
  switchProject()
  button('暂停').click()
  await until(() => doc.querySelector('.msd-v4 [role=alert]'))
  assert.equal(button('填入草稿').disabled, true)
  assert.equal(changes.length, writes)
  assert.equal(messages.length, 4)
})

test('DSH discards a late factory response after leaving and returning to a session directory', async t => {
  const delayed = []
  const {doc, until, roundTrip, messages, changes} = await client(t, 'dsh', true, delayed)
  const tab = () => doc.querySelector('[data-mattskills-tab="factory"]')
  await until(tab)
  tab().click()
  await until(() => delayed.length)
  roundTrip()
  delayed.shift()()
  await new Promise(resolve => setImmediate(resolve))
  assert.doesNotMatch(doc.body.textContent, /STALE-SESSION-A/)
  assert.deepEqual([messages, changes], [[], []])
})

for(const host of ['codex','dsh'])test(host+' compact board preserves search paths and separates local quality',async t=>{
  const rows=[51,52,53].map(number=>({number,key:String(number),title:'Target '+number,state:'OPEN',type:'issue',
    labels:['ready-for-agent'],assignees:[],blockedBy:[],parentKey:number===51?'42':number===53?'999':null}))
  const {doc,w,until,boardRequests,messages,changes}=await boardClient(t,host,true,undefined,rows)
  const item=n=>doc.querySelector('[data-board-item="'+n+'"]')
  await until(()=>item(42)?.textContent.includes('当前验收 1/2'))
  assert.deepEqual([...doc.querySelectorAll('[data-board-section] h3')].map(el=>el.textContent),['规格地图','独立工单'])
  assert.match(item(42).textContent,/已实现 2\/2.*历史验收 2\/2.*当前验收 1\/2/)
  assert.ok(!item(51)&&item(52)&&!item(53))
  const search=doc.querySelector('[data-spec-search]')
  const find=value=>{search.value=value;search.dispatchEvent(new w.Event('input',{bubbles:true}))}
  find('Target 51')
  await until(()=>item(42)?.contains(item(51)))
  find('')
  await until(()=>!item(51))
  item(42).querySelector('button[aria-expanded]').click()
  await until(()=>item(51))
  find('Target 52')
  await until(()=>!item(42))
  find('')
  await until(()=>item(51))
  assert.equal(boardRequests.filter(m=>m==='overview').length,1)
  assert.deepEqual([messages,changes],[[],[]])
  assertBoardReads(boardRequests)
})

for(const host of ['codex','dsh'])test(host+' deep path, conflicting ownership, map criterion focus and closed sibling filter',async t=>{
  const rows=[51,52,53,54,55].map(number=>({number,key:String(number),title:'Node '+number,state:number===52?'CLOSED':'OPEN',
    type:'issue',labels:[],assignees:[],blockedBy:[],parentKey:number===53?'51':'42',focus:number===51}))
  rows[3].children=[{...rows[4]}]
  const {doc,w,until,state,messages,changes,boardRequests}=await boardClient(t,host,true,undefined,rows)
  const item=n=>doc.querySelector('[data-board-item="'+n+'"]')
  const search=()=>doc.querySelector('[data-spec-search]')
  const find=value=>{search().value=value;search().dispatchEvent(new w.Event('input',{bubbles:true}))}
  await until(()=>item(42))
  find('Node 53')
  await until(()=>item(51)?.contains(item(53)))
  assert.ok(!item(52))
  find('')
  await until(()=>!item(51))
  item(42).querySelector('button[aria-expanded]').click()
  await until(()=>item(51))
  assert.ok(!item(55))
  const disputed=doc.querySelector('[data-pending-parent] [aria-label^="#55 "]')
  assert.ok(disputed)
  disputed.querySelector('[data-open-factory]').click()
  await until(()=>doc.querySelector('[data-factory-loading] [role="alert"]'))
  assert.ok(doc.querySelector('[data-mattskills-panel="factory"]').hidden)
  doc.querySelector('[data-mattskills-tab="board"]').click()
  await until(()=>!doc.querySelector('[data-mattskills-panel="board"]').hidden)
  assert.deepEqual([messages,changes],[[],[]])
  assertBoardReads(boardRequests)
  state.runs=[{runId:'map-run',map:'42',target:{kind:'map',number:42},status:'waiting',title:'Parent',events:[],
    criteria:[{id:'i51',text:'#51 Child proof',status:'waiting',missing:['test'],evidence:[]},
      {id:'i52',text:'#52 Other proof',status:'waiting',missing:[],evidence:[]}]}]
  const origin=item(51).querySelector('[data-open-acceptance]')
  origin.click()
  await until(()=>doc.querySelector('.msd-v4')?.textContent.includes('Child proof'))
  assert.doesNotMatch(doc.querySelector('.msd-v4').textContent,/Other proof|暂无验收记录/)
  doc.querySelector('[data-mattskills-tab="board"]').click()
  await until(()=>doc.activeElement===origin)
  const closed=[...doc.querySelectorAll('.dsws-chip')].find(el=>el.textContent.trim()==='已关闭')
  closed.click()
  await until(()=>item(52)&&!item(51))
  assert.deepEqual([messages,changes],[[],[]])
})

for(const host of ['codex','dsh'])test(host+' quality filters survive refresh and locate a recheck without dispatch',async t=>{
  const {doc,w,until,state,messages,changes}=await boardClient(t,host)
  const item={id:'i51',text:'#51 Missing quality',missing:['quality'],status:'ready',evidence:[],counters:[],dependsOn:[],needs:['quality']}
  const summary={rows:[{id:'i51',status:'ready',blocked:[],issues:[],triggers:[]}],tasks:[],removed:[],
    plan:[{level:1,criteria:['i51'],method:'quality',blocked:[],host:'shared'}],
    counts:{tasks:1,implemented:1,historical:1,total:1,current:0}}
  const run={runId:'local',nodes:['map'],map:'42',target:{kind:'map',number:42,parent:null},strategy:'standard',
    mode:'interactive',scope:'workflow',head:'abc',title:'Parent',status:'waiting',events:[{criterion:'i51',ticketNode:'ticket'}],
    records:[],schedule:{requests:[]},progressSummary:summary,criteria:[item],next:[]}
  state.runs=[run]
  await until(()=>doc.querySelector('[data-board-item="42"] [data-open-acceptance]'))
  doc.querySelector('[data-board-item="42"] [data-open-acceptance]').click()
  const center=()=>doc.querySelector('[data-quality-center]')
  await until(()=>center()?.querySelector('[data-quality-state="pending"]'))
  center().open=true
  const choose=(name,value)=>{
    const el=center().querySelector('[aria-label="'+name+'"]')
    el.value=value
    el.dispatchEvent(new w.Event('change',{bubbles:true}))
  }
  choose('全部地图','42')
  choose('全部票据','51')
  choose('全部状态','failed')
  await until(()=>center().textContent.includes('没有匹配记录'))
  choose('全部状态','pending')
  await until(()=>center().querySelector('button'))
  center().querySelector('button').click()
  await until(()=>doc.querySelector('[data-recheck-plan]')?.textContent.includes('quality'))
  assert.match(doc.querySelector('[data-recheck-plan]').textContent,/i51/)
  const back=[...doc.querySelectorAll('.msd-v4 button')].find(b=>b.textContent==='返回原验收')
  back.click()
  await until(()=>!doc.querySelector('[data-recheck-plan]')&&center()?.querySelector('[data-quality-state="pending"]'))
  assert.equal(center().querySelector('[aria-label="全部票据"]').value,'51')
  Object.assign(item,{missing:[],status:'accepted'})
  summary.rows[0].status='accepted'
  summary.rows[0].revalidation={state:'current'}
  summary.counts.current=1
  state.revision++
  const refresh=()=>[...doc.querySelectorAll('.msd-v4 button')].find(b=>b.textContent==='刷新').click()
  refresh()
  await until(()=>doc.querySelector('.msd-v4')?.textContent.includes('r1'))
  assert.equal(center().querySelector('[aria-label="全部票据"]').value,'51')
  choose('全部状态','passed')
  await until(()=>center().querySelector('[data-quality-state="passed"]'))
  assert.deepEqual([messages,changes],[[],[]])
})

for(const host of ['codex','dsh'])test(host+' unavailable overview and incomplete parent remain visible without dispatch',async t=>{
  const orphan={number:67,key:'67',title:'Unresolved',type:'issue',labels:[],state:'OPEN',parentKey:'999'}
  const {doc,until,boardRequests,messages,changes}=await boardClient(t,host,true,undefined,[orphan],true)
  await until(()=>boardRequests.includes('overview')&&doc.querySelector('[data-compact-board]'))
  const board=doc.querySelector('[data-compact-board]')
  assert.match(board.textContent,/本地进度未知/)
  assert.match(board.textContent,/部分父票待核实/)
  assert.match(board.querySelector('[data-pending-parent]').textContent,/Unresolved/)
  assert.match(board.textContent,/当前验收 —\/—/)
  assert.equal(board.querySelector('[data-board-item="67"]'),null)
  const pending=board.querySelector('[data-pending-parent]')
  pending.querySelector('[data-open-acceptance]').click()
  await until(()=>doc.querySelector('[data-factory-loading] [role="alert"]'))
  assert.ok(doc.querySelector('[data-mattskills-panel="factory"]').hidden)
  doc.querySelector('[data-mattskills-tab="board"]').click()
  await until(()=>!doc.querySelector('[data-mattskills-panel="board"]').hidden)
  assert.deepEqual([messages,changes],[[],[]])
  assertBoardReads(boardRequests)
})

for (const host of ['codex', 'dsh']) test(host + ' project knowledge follows a map and only fills a verified preview', async t => {
  const { doc, reads, messages, changes, until } = await client(t, host)
  const q = selector => doc.querySelector(selector)
  const button = text => [...doc.querySelectorAll('.dk button')].find(b => b.textContent === text)
  await until(() => q('[aria-label="#42 First linked map"]'))
  assert.equal(q('.mattskills-tabs,[data-aurora-action="aurora"]'), null)
  await until(() => q('[data-aurora-view="home"]'))
  q('[data-mattskills-tab="board"]').click()
  await until(() => !q('[data-mattskills-panel="board"]').hidden)
  q('[aria-label="#42 First linked map"]').click()
  await until(() => q('[aria-label="相关术语与决策"]'))
  q('[aria-label="相关术语与决策"]').click()
  await until(() => button('查看全部') && button('请 AI 核对这条记录'))
  assert.equal(doc.querySelectorAll('.dk article').length, 1)
  assert.match(q('.dk').textContent, /linked definition/)
  assert.doesNotMatch(q('.dk').textContent, /unrelated/)
  button('请 AI 核对这条记录').click()
  await until(() => q('.dk-draft'))
  const preview = q('.dk-draft').value
  assert.match(preview, /严格只读/)
  assert.ok(preview.startsWith(host === 'codex' ? '$domain-modeling' : '/domain-modeling'))
  assert.equal(messages.length, 0)
  button('填入当前聊天').click()
  await until(() => messages.length === 1)
  const result = messages[0]
  assert.equal(host === 'codex' ? result.content[0].text : result.prompt, preview)
  if (host === 'codex') assert.equal(result._meta['openai/message'].send, false)
  else assert.equal(result.whenDraftExists, 'append')
  assert.equal(reads.filter(x => x.knowledge === 'documents').length, 2)
  await until(() => !button('返回文档').disabled)
  button('返回文档').click()
  await until(() => button('地图 #42 · First linked map') || button('工单 #42 · First linked map'))
  q('.dk summary').click()
  ;(button('地图 #42 · First linked map') || button('工单 #42 · First linked map')).click()
  await until(() => !q('[data-mattskills-panel="board"]').hidden)
  assert.equal(messages.length, 1)
  assert.deepEqual(changes, [])
})

for (const host of ['codex', 'dsh']) test(host + ' Aurora uses live navigation, keeps the board mounted and never dispatches work', async t => {
  const { doc, w, state, until, reads, changes, messages } = await client(t, host)
  const q = selector => doc.querySelector(selector)
  const tab = id => q('[data-mattskills-tab="' + id + '"]')
  const action = id => q('[data-aurora-action="' + id + '"]')
  const home = () => q('[data-aurora-view="home"]')
  await until(() => q('[aria-label="#42 First linked map"]'))
  assert.equal(q('.mattskills-tabs,[data-aurora-action="aurora"]'), null)
  await until(() => q('[data-aurora-view="home"]'))
  assert.ok(home())
  await until(() => home().textContent.includes('First linked map'))
  assert.match(home().textContent, /暂无运行记录/)
  assert.equal(home().querySelectorAll('[data-aurora-actor]').length, 0)
  assert.ok(q('[data-mattskills-panel="board"]').hidden)
  assert.equal(reads.length, 1)
  const original = q('[aria-label="#42 First linked map"]')
  tab('board').click()
  await until(() => !q('[data-mattskills-panel="board"]').hidden)
  assert.equal(original, q('[aria-label="#42 First linked map"]'))
  assert.equal(reads.length, 1, 'board does not read the hidden factory')
  action('menu').click()
  await until(() => q('[data-aurora-view=menu]'))
  assert.equal(action('classic'), null)
  assert.equal(doc.querySelectorAll('[data-aurora-route]').length, 20)
  assert.match(q('[data-aurora-route="knowledge"]').textContent, /项目知识/)
  tab('board').click()
  await until(() => !q('[data-aurora-view=menu]'))
  assert.equal(original, q('[aria-label="#42 First linked map"]'))
  assert.equal(tab('board').getAttribute('aria-selected'), 'true')
  assert.deepEqual([changes, messages], [[], []])
})
for (const host of ['codex','dsh']) test(host+' environment creates only after preview and confirmation', async t=>{
  const calls=[]
  const steps=[{id:'gh:remote',status:'fail',show:{label:'Repository',desc:'No remote'}}]
  const {doc,until,messages,boardRequests}=await client(t,host,true,null,[],false,(method,payload)=>{
    if (method==='chain') return {ok:true,value:{ok:true,snapshot:{steps},fullSnapshot:{steps},resolved:{}}}
    calls.push(payload)
    return {ok:true,value:payload.phase==='preview'
      ? {token:'once',repo:'owner/repo',visibility:payload.visibility,files:['README.md']}
      : {ok:true,repo:'owner/repo',oid:'abc'}}
  })
  const button=name=>[...doc.querySelectorAll('button')].find(b=>b.textContent.trim()===name)
  await until(()=>button('环境检查'))
  button('环境检查').click()
  await until(()=>button('创建并发布'))
  assert.match(doc.body.textContent,/已有 Git 仓库请先关联 GitHub 远端 origin/)
  assert.equal(calls.length,0)
  button('创建并发布').click()
  await until(()=>button('预览首次推送'))
  button('预览首次推送').click()
  await until(()=>button('确认创建并推送'))
  assert.equal(calls[0].visibility,'private')
  assert.ok(calls[0].cwd)
  button('取消').click()
  await until(()=>button('创建并发布'))
  assert.equal(calls.length,1)
  button('创建并发布').click()
  await until(()=>button('预览首次推送'))
  doc.querySelectorAll('[data-repository-setup] input[type=radio]')[1].click()
  await until(()=>doc.querySelectorAll('[data-repository-setup] input[type=radio]')[1].checked)
  button('预览首次推送').click()
  await until(()=>button('确认创建并推送'))
  assert.equal(calls[1].visibility,'public')
  assert.match(doc.querySelector('[data-repository-setup]').textContent,/README.md/)
  button('确认创建并推送').click()
  await until(()=>calls.length===3)
  assert.equal(calls[2].token,'once')
  assert.equal(calls[2].phase,'confirm')
  if(host==='codex') assert.ok(boardRequests.includes('deck_upstream_write'))
  assert.deepEqual(messages,[])
})
for (const host of ['codex','dsh']) test(host+' offline requirement drafts preserve project, scope and unsent delivery', async t => {
  const {doc, state, messages, changes, until, handoff, boardRequests} = await client(t,host)
  state.skillOffline = true
  state.projectId = 'a'.repeat(64)
  const button = label => [...doc.querySelectorAll('button')].find(b=>b.textContent===label)
  await until(()=>button('+ 需求'))
  button('+ 需求').click()
  await until(()=>doc.querySelector('input[value=newWayfinder]'))
  doc.querySelector('input[value=newWayfinder]').click()
  await until(()=>doc.querySelector('input[value=workflow]'))
  doc.querySelector('input[value=autonomous]').click()
  doc.querySelector('input[value=workflow]').click()
  await until(()=>doc.querySelector('[data-requirement-dialog] select'))
  button('填入新聊天').click()
  await until(()=>handoff.opens.length || boardRequests.includes('skill.prepare'))
  assert.ok(!boardRequests.includes('skill.prepare'))
  const draft = async index => {
    await until(()=>!doc.querySelector('[data-requirement-dialog]'))
    assert.equal(handoff.opens.length,index+1)
    if(host==='dsh'){
      assert.equal(messages.length,index+1)
      assert.equal(messages[index].sessionId,'new-session')
      return messages[index].prompt
    }
    const link=handoff.opens[index]
    assert.equal(link.protocol,'codex:')
    assert.equal(link.hostname,'new')
    assert.equal(link.searchParams.get('projectId'),'desktop-A')
    assert.equal(link.searchParams.get('path'),'C:/Project/Repo')
    assert.equal(link.searchParams.has('send'),false)
    assert.deepEqual(messages,[])
    return link.searchParams.get('prompt')
  }
  assert.ok((await draft(0)).includes('intake '+state.projectId+' autonomous standard '+host+' zh'))
  for (const [index,label,choice] of [[1,'+ 需求','newRequirementDiscussion'],[2,'+ Bug'],[3,'+ 架构优化']]) {
    button(label).click()
    await until(()=>doc.querySelector('[data-requirement-dialog]'))
    if(choice)doc.querySelector('input[value='+choice+']').click()
    await until(()=>!button('填入新聊天').disabled)
    button('填入新聊天').click()
    const prompt=await draft(index)
    assert.ok(prompt.length>80)
    if(choice){
      assert.match(prompt,/grill-with-docs/)
      assert.match(prompt,/需求描述：$/)
      assert.doesNotMatch(prompt,/ intake /)
    }
  }
  assert.ok(!boardRequests.includes('skill.prepare'))
  assert.deepEqual(changes,[])
})

for (const host of ['codex','dsh']) test(host+' preflight blocks drafting without breaking the factory panel',async t=>{
  const {doc,state,until,messages,changes,reads,w}=await client(t,host)
  const button=text=>[...doc.querySelectorAll('.msd-v4 button')].find(b=>b.textContent===text)
  const preview=()=>doc.querySelector('[aria-label="接续草稿"]')
  const blocked=()=>[...doc.querySelectorAll('.msd-v4 [role=status]')].some(el=>el.textContent.includes('开工检查') && el.textContent.includes('下一步'))
  const checks=()=>reads.filter(r=>r.verifyTarget==='42').length
  state.revision=1
  state.runs=runsFrom([{version:state.head,command:{
    map:'42',requestId:'earlier',revision:0,op:'create',title:'Preview',
    strategy:'standard',mode:'interactive',scope:'workflow',
    criteria:[{id:'list',text:'Independent rows visible',needs:['test'],dependsOn:[]}],
  }}],state.head)
  const run=state.runs[0]
  run.preflightBlocked=true
  run.next=['list · c1.check · environment · 请现场核对方法']
  await until(()=>doc.querySelector('[data-mattskills-tab="factory"]'))
  doc.querySelector('[data-mattskills-tab="factory"]').click()
  await until(()=>button('填入当前聊天'))
  assert.ok(blocked())
  assert.equal(checks(),0)
  assert.equal(preview(),null)
  assert.ok(button('填入当前聊天').disabled)
  assert.match(doc.querySelector('.msd-v4 [aria-label="下一步"]').textContent,/c1.check/)
  delete run.preflightBlocked
  state.revision++
  button('刷新').click()
  await until(()=>preview() && !button('填入当前聊天').disabled)
  assert.ok(!blocked())
  const verified=checks()
  assert.ok(verified>0)
  run.preflightBlocked=true
  run.head='f'.repeat(64)
  state.revision++
  button('刷新').click()
  await until(blocked)
  assert.match(doc.querySelector('.msd-v4').textContent,/版本已变化，请重新核对计划/)
  assert.equal(checks(),verified)
  assert.equal(preview(),null)
  assert.ok(button('填入当前聊天').disabled)
  assert.equal(doc.querySelector('.msd-v4 [role=alert]'),null)
  if (host==='codex') {
    w.dispatchEvent(new w.MessageEvent('message',{source:w,data:{
      jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params:{locale:'en'},
    }}))
    await until(()=>doc.querySelector('.msd-v4')?.textContent.includes('Open Next steps under Progress'))
    assert.ok(button('Fill current chat').disabled)
    assert.equal(checks(),verified)
  }
  assert.equal(changes.length+messages.length,0)
})

for(const host of ['codex','dsh'])for(const english of [false,true])
test(host+' gapHistory narrow '+(english?'en':'zh')+' board and center read the same checks',async t=>{
  const states=['prepared','running','waiting','blocked','ready','rework','stale','accepted']
  const criteria=states.map((status,i)=>({
    id:'i'+i,text:'#'+(51+i)+' task',status,counters:[],dependsOn:[],needs:['quality'],evidence:[],
    missing:i===6?['quality','spec','test']:i===4?['quality']:[],
    plan:{conditions:[{id:'v'+i,requirement:'condition '+i,checks:[{id:'sample',method:i===3?'unsupported':'independent'}]}]}
  }))
  const rows=criteria.map(({id,status},i)=>({id,status,revalidation:{state:i===7?'current':i===6?'recheck':'unaccepted'},issues:[],triggers:[],blocked:[],
    prior:i>=6?{head:'prior-build',revision:9,proofs:[{kind:'test',proof:'old.log'}]}:undefined}))
  const tasks=criteria.map(({id},i)=>({id,criteria:[id],proof:i>=4?'done':undefined}))
  const run={runId:'local',nodes:['map'],map:'42',target:{kind:'map',number:42,parent:null},strategy:'standard',
    mode:'autonomous',scope:'workflow',head:'abc',title:'Parent',status:'waiting',
    events:criteria.map(({id},i)=>({criterion:id,ticketNode:'ticket'+i,revision:i})),
    registrations:[2,6].map(i=>({criterion:'i'+i,status:'pending',head:'abc',kind:'test',proof:'pending'+i+'.log',retry:{secret:'private'}})),
    records:[],schedule:{requests:[],steps:[{criterion:'i6',action:'register',reason:'pending',next:'original session only'}]},
    progressSummary:{rows,tasks,removed:[],plan:[],counts:{tasks:8,implemented:4,historical:2,total:8,current:1}},
    criteria,next:[]}
  const finding=(n,actual)=>({condition:'v'+n,check:'review',actual,location:'dsh-plan.md#L'+n})
  criteria[4].missing=['spec','quality']
  criteria[4].evidence=[{kind:'test',proof:'test.log',observation:{checks:[{id:'host',result:'pass',
    findings:[finding(4,'found A'),finding(5,'found B')]}]}}]
  run.registrations[0].findings=[finding(2,'pending detail')]
  run.schedule.steps=[
    {criterion:'i6',action:'register',reason:'pending',next:'仅原会话重试登记并回读，禁止重复派发',kind:'test'},
    {criterion:'i4',action:'review',reason:'independent',next:'由对应的独立审查者分别复核',kinds:['spec']},
    {criterion:'i5',action:'blocked',reason:'repair-limit',next:'反例 a, b 已耗尽预算，人工处置后逐项登记 manualProof',caseIds:['a','b']},
    {criterion:'i7',action:'stop',reason:'accepted',next:'本项验收完成'}]
  const standalone={...run,map:'70',runId:'solo',target:{kind:'standalone',number:70,parent:null},nodes:['solo'],
    criteria:[{...criteria[0],text:'standalone'}],events:[],registrations:[],schedule:{requests:[]},
    progressSummary:{rows:rows.slice(0,1),tasks:tasks.slice(0,1),removed:[],plan:[],
      counts:{tasks:1,implemented:0,historical:0,total:1,current:0}}}
  const extra=[{number:70,key:'70',title:'Solo',state:'OPEN',type:'issue',labels:[],blockedBy:[]}]
  const {doc,until,state,messages,changes}=await boardClient(t,host,true,undefined,extra,false,undefined,{runs:[run,standalone],english})
  doc.getElementById('root').style.width='280px'
  const board=()=>doc.querySelector('[data-board-checks="42"]')
  await until(board)
  board().open=true
  const details=el=>Array.from(el.querySelectorAll('[data-check-detail]'),x=>{
    x.open=true
    assert.equal(x.style.overflowWrap,'anywhere')
    assert.equal(x.style.whiteSpace,'normal')
    return x.textContent
  })
  const solo=doc.querySelector('[data-board-checks="70"]')
  assert.match(solo.parentElement.textContent,/0\/1.*0\/1.*0\/1/s)
  const independent=details(solo)
  const first=details(board())
  assert.equal(first.length,8)
  const labels=english?['Not started','In progress','Measured, pending registration','Unsupported method',
    'Missing review','Failed','Recheck required','Locally passed']:
    ['未开始','进行中','实测待登记','方法不支持','缺审查','失败','待复验','本地通过']
  labels.forEach((label,i)=>assert.ok(first[i].includes(label),first[i]))
  for(const part of ['quality','spec','test','prior-build','old.log','pending6.log','v6.sample',english?'Original session':'原会话'])
    assert.ok(first[6].includes(part),part)
  assert.doesNotMatch(board().textContent,/private/)
  assert.match(first[4],/v4.*review.*found A.*dsh-plan.md#L4.*v5.*review.*found B.*dsh-plan.md#L5/)
  assert.match(first[2],/v2.*review.*pending detail.*dsh-plan.md#L2/)
  assert.match(first[4],english?/Review target · spec/:/本轮审查 · spec/)
  assert.match(first[5],/manualProof/)
  if(english)assert.doesNotMatch(first.join(''),/[一-龥]/)
  assert.match(board().parentElement.textContent,/4\/8.*2\/8.*—\/8/s)
  const other=await boardClient(t,host,true,undefined,[],false,undefined,{runs:[structuredClone(run)],english})
  other.doc.getElementById('root').style.width='280px'
  await other.until(()=>other.doc.querySelector('[data-board-item="42"] [data-open-acceptance]'))
  other.doc.querySelector('[data-board-item="42"] [data-open-acceptance]').click()
  const previous=()=>other.doc.querySelector('[data-quality-center]')
  await other.until(()=>previous()?.querySelector('[data-check-detail]'))
  assert.deepEqual(details(previous()),first)
  assert.deepEqual([other.messages,other.changes],[[],[]])
  run.registrations=[]
  run.schedule.steps=[]
  criteria[6].status=rows[6].status='ready'
  criteria[6].evidence=[{kind:'test',result:'pass',proof:'fresh.log'}]
  state.revision++
  doc.querySelector('[data-head-refresh]').click()
  await until(()=>board()?.textContent.includes('fresh.log'))
  const updated=details(board())
  assert.doesNotMatch(updated.join(''),/pending6.log|Original session|原会话/)
  assert.match(board().parentElement.textContent,/4\/8.*2\/8.*1\/8/s)
  doc.querySelector('[data-board-item="42"] [data-open-acceptance]').click()
  const center=()=>doc.querySelector('[data-quality-center]')
  await until(()=>center()?.querySelector('[data-check-detail]'))
  assert.deepEqual(details(center()),[...updated,...independent])
  assert.match(center().textContent,/standalone.*0\/1.*0\/1.*0\/1/s)
  assert.deepEqual([messages,changes],[[],[]])
})

import {criterionDetail,criterionDisclosure} from '../../shared/mattskillsdeck/v4/criterion-detail.mjs'
function englishStep(step){
  const c={id:'i',status:'ready',missing:['spec','quality']}
  const run={schedule:{steps:[{criterion:'i',...step}]}}
  const d=criterionDetail({head:'abc'},{run,c,state:'pending'})
  return criterionDisclosure((tag,p,...kids)=>kids.join(' '),(_,en)=>en,d)
}
test('review targets distinguish the next independent role from all missing checks',()=>{
  for(const role of ['spec','quality']){
    const text=englishStep({action:'review',reason:'independent',kinds:[role],next:'由对应的独立审查者分别复核'})
    assert.match(text,new RegExp('Review target · '+role+' '))
    assert.doesNotMatch(text,/[一-龥]/)
  }
})
test('failure budget preserves manualProof and repeated failure details in English',()=>{
  const step={action:'blocked',reason:'repair-limit',next:'停止自动返工'}
  assert.match(englishStep({...step,caseIds:['a','b']}),/manualProof.*a.*b/)
  assert.match(englishStep({...step,exhausted:true,outstanding:[{kind:'test',count:3,proof:'failed.log'}]}),/test.*3.*failed.log/)
})

for(const english of [false,true])for(const remote of [false,true])test('remote conflict masks accepted child and parent on both surfaces '+english+' parent current '+remote,async t=>{
  const c={id:'i',text:'#51 child',status:'accepted',missing:[],evidence:[],counters:[],dependsOn:[],needs:['spec']}
  const run={runId:'local',nodes:['map'],map:'42',target:{kind:'map',number:42,parent:null},strategy:'standard',
    mode:'autonomous',scope:'workflow',head:'abc',title:'Parent',status:'accepted',criteria:[c],next:[],records:[],
    events:[{criterion:'i',ticketNode:'child',revision:1}],schedule:{requests:[],steps:[
      {criterion:'i',action:'stop',reason:'accepted',next:'本项验收完成'}]},
    progressSummary:{rows:[{id:'i',status:'accepted',revalidation:{state:'current'},prior:{revision:1,head:'abc',proofs:[]},issues:[],triggers:[],blocked:[]}],
      tasks:[{criteria:['i'],proof:'done'}],removed:[],plan:[],counts:{tasks:1,implemented:1,total:1,historical:1,current:1}}}
  const extra=[{number:51,key:'51',title:'Child',state:'OPEN',type:'issue',parentKey:'42',labels:[],blockedBy:[]}]
  const {doc,until,messages,changes}=await boardClient(t,'codex',true,undefined,extra,false,undefined,{runs:[run],english,remote,children:remote?[{number:51,current:false}]:[]})
  const parent=()=>doc.querySelector('[data-board-item="42"]')
  await until(()=>parent()?.querySelector('[data-check-detail]'))
  parent().querySelector('button[aria-expanded]').click()
  await until(()=>doc.querySelector('[data-board-item="51"] [data-check-detail]'))
  parent().querySelector('[data-open-acceptance]').click()
  await until(()=>doc.querySelector('[data-quality-center] [data-check-detail]'))
  for(const selector of ['[data-quality-center]','[data-board-checks="42"]','[data-board-checks="51"]']){
    const text=doc.querySelector(selector+' [data-check-detail]').textContent
    assert.match(text,english?/Verify remote status/:/核查远端状态/)
    assert.doesNotMatch(text,/本项验收完成|Check delivery|Locally passed|核对交付记录|本地通过|accepted/)
  }
  assert.match(parent().textContent,/—\/1/)
  assert.deepEqual([messages,changes],[[],[]])
})

test('same revision re-reads the blocked child when upstream evidence disappears',async t=>{
  const criteria=['a','b'].map((id,i)=>({id,text:'#'+(51+i)+' child',status:'accepted',missing:[],evidence:[],counters:[],dependsOn:i?['a']:[],needs:['test']}))
  const run={runId:'r',nodes:['map'],map:'42',target:{kind:'map',number:42,parent:null},strategy:'standard',mode:'interactive',
    scope:'workflow',head:'abc',title:'Parent',status:'accepted',criteria,next:[],records:[],schedule:{requests:[]},
    events:criteria.map(c=>({criterion:c.id,ticketNode:c.id})),
    progressSummary:{rows:criteria.map(c=>({id:c.id,status:'accepted',revalidation:{state:'current'},issues:[],triggers:[],blocked:[]})),
      tasks:criteria.map(c=>({criteria:[c.id],proof:'done'})),removed:[],plan:[],counts:{tasks:2,implemented:2,total:2,historical:2,current:2}}}
  const extra=[51,52].map(number=>({number,key:String(number),title:'Child',state:'OPEN',type:'issue',parentKey:'42',labels:[],blockedBy:[]}))
  const {doc,until,changes,messages}=await boardClient(t,'codex',true,undefined,extra,false,undefined,
    {runs:[run],remote:true,children:[{number:51,current:false},{number:52,current:true}]})
  const row=()=>doc.querySelector('[data-board-item="42"]')
  const second=()=>row()?.querySelectorAll('[data-check-detail]')[1]?.textContent
  await until(()=>second()?.includes('本地通过'))
  criteria[0].sourceGaps=['test']
  criteria[1].status='blocked'
  criteria[1].blockedBy=['a']
  run.progressSummary.rows[1].status='blocked'
  run.progressSummary.counts.current=0
  row().querySelector('[data-open-acceptance]').click()
  await until(()=>doc.querySelector('[data-quality-center] [data-quality-state="blocked"]'))
  await until(()=>second()?.includes('阻塞'))
  assert.doesNotMatch(second(),/本地通过/)
  assert.deepEqual([messages,changes],[[],[]])
})

test('a reopened child run stays unverified after navigating from the map to its recheck plan',async t=>{
  const run={runId:'local',nodes:['child','map'],map:'51',target:{kind:'child',number:51,parent:42},
    strategy:'standard',mode:'interactive',scope:'workflow',head:'abc',title:'Child',status:'accepted',
    criteria:[{id:'i',text:'child',status:'accepted',missing:[],evidence:[],counters:[],dependsOn:[],needs:['spec']}],
    next:[],records:[],events:[],schedule:{requests:[]},
    progressSummary:{rows:[{id:'i',status:'accepted',revalidation:{state:'current'},issues:[],triggers:[],blocked:[]}],
      tasks:[{criteria:['i'],proof:'done'}],removed:[],plan:[],counts:{tasks:1,implemented:1,total:1,historical:1,current:1}}}
  const extra=[{number:51,key:'51',title:'Child',state:'OPEN',type:'issue',parentKey:'42',labels:[],blockedBy:[]}]
  const {doc,until,messages,changes}=await boardClient(t,'codex',true,undefined,extra,false,undefined,
    {runs:[run],english:true,remote:true,children:[{number:51,current:false}]})
  const open='[data-board-item="42"] [data-open-acceptance]'
  await until(()=>doc.querySelector(open))
  doc.querySelector(open).click()
  const locate='[data-quality-center] [data-quality-state="stale"] button'
  await until(()=>doc.querySelector(locate))
  doc.querySelector(locate).click()
  await until(()=>doc.querySelector('[data-recheck-plan]'))
  const text=doc.querySelector('.msd-v4').textContent
  assert.match(text,/Refresh to check current status/)
  assert.doesNotMatch(text,/Accepted\. Check delivery records/)
  assert.doesNotMatch(doc.querySelector('[data-recheck-plan]').textContent,/Locally passed|Check delivery/)
  assert.equal(doc.querySelector('[data-quality-center] [data-quality-state="passed"]'),null)
  assert.deepEqual([messages,changes],[[],[]])
})

test('compact input changes the shared id and ships in the DSH package',async t=>{
  const {cp,appendFile}=await import('node:fs/promises')
  const {pathToFileURL}=await import('node:url')
  const {factoryBuildId}=await import('./build-factory.mjs')
  const {buildDshPackage}=await import('../dsh-port/build.mjs')
  const dir=await mkdtemp(join(tmpdir(),'msd-id-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  for(const name of ['shared/mattskillsdeck','vendor','prototypes/dsh-port','prototypes/upstream-port']){
    await cp(new URL('../../'+name,import.meta.url),join(dir,name),{recursive:true,
      filter:file=>!/[\\/](node_modules|dist|\.scratch)$/.test(file)})
  }
  const {staging,build}=await buildDshPackage({root:dir})
  const path='prototypes/upstream-port/compact-board.mjs'
  const id=await factoryBuildId()
  const getId=async root=>(await import(pathToFileURL(join(root,'prototypes/upstream-port/build-factory.mjs')))).factoryBuildId()
  assert.equal(await getId(staging),id)
  await appendFile(join(dir,path),'\n// board only\n')
  assert.notEqual(await getId(dir),id)
  assert.ok(build.artifact.packedFiles.includes(path))
  for (const transport of ['sidebar-server.mjs', 'sidebar-bridge.js']) {
    const file = 'prototypes/upstream-port/' + transport
    const before = await getId(dir)
    await appendFile(join(dir, file), '\n// transport only\n')
    assert.notEqual(await getId(dir), before, file)
    assert.ok(build.artifact.packedFiles.includes(file))
  }
})
