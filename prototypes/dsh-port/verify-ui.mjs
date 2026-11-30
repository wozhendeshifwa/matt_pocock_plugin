import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

function fakeReact() {
  return {
    createContext: () => ({}),
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useCallback: (callback) => callback,
    useEffect: () => {},
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
}

export async function captureClientPlugin(file = fileURLToPath(new URL('./client/index.mjs', import.meta.url))) {
  const source = await readFile(file, 'utf8')
  assert.match(source, /window\.__ModuleLoader__\.load\(/)
  assert.doesNotMatch(source, /^\s*export\s/m, 'DSH client bundles are classic scripts, not ES modules')
  assert.doesNotMatch(source, /__MATTSKILLSDECK_PACKAGE_ID__/, 'package identity must be materialized by the build')
  for (const contract of ['writeRequest', 'writeConfirm', 'gitRead', 'skillsList', 'skillsGet', 'settingsUpdate']) {
    assert.match(source, new RegExp(`(?:hostCall|call)\\('${contract}'`), `client must use ${contract}`)
  }
  assert.doesNotMatch(source, /\.submit\s*\(/, 'draft actions must not submit')

  let registration
  const styles = []
  const context = {
    console,
    setTimeout,
    clearTimeout,
    window: {
      __ModuleLoader__: {
        load(value) {
          assert.equal(registration, undefined, 'client must register exactly one module')
          registration = value
        },
      },
    },
    document: {
      head: { append: (style) => styles.push(style) },
      createElement: (tag) => ({
        tagName: String(tag).toUpperCase(),
        dataset: {},
        textContent: '',
        remove() {},
      }),
    },
  }
  vm.runInNewContext(source, context, { filename: file })
  assert(registration, 'client did not register through window.__ModuleLoader__.load')
  assert.equal(registration.id, 'mattskillsdeck-dsh')
  const plugin = registration.factory((specifier) => {
    if (specifier === 'react') return fakeReact()
    throw new Error(`unexpected client module: ${specifier}`)
  })
  return { plugin, registration, source, styles }
}

function fixtureContext() {
  const registered = []
  const types = []
  const localeRegistrations = []
  const effects = []
  let injected
  let snapshotCalls = 0
  const session = { id: 'session-a', cwd: 'C:\\Project\\Repo' }
  const workspace = { workspaceId: 'workspace-a', path: 'c:/project/repo' }
  const binding = { sessionId: session.id, marker: 'binding-a' }
  const services = {
    sidebarRightTabs: {
      register(value) {
        types.push(value)
        return () => {}
      },
    },
    connection: {
      rpc: {
        async call(channel, endpoint, request) {
          assert.equal(channel, '/api')
          assert.equal(endpoint, 'dsws')
          if (request.method === 'snapshot') {
            snapshotCalls += 1
            return {
              ok: true,
              value: {
                ok: true,
                issues: [
                  { key: '1', title: 'Issue', state: 'open', labels: [{ name: 'wayfinder:task' }] },
                  { key: '2', title: 'PR', state: 'closed', isPullRequest: true, mergedAt: '2026-11-30' },
                ],
                maps: [{ key: '3', title: 'Map', state: 'open' }],
                pullRequests: [{ key: '2', title: 'PR', state: 'closed', mergedAt: '2026-11-30' }],
                deck: { stats: { open: 1, closed: 1, frontier: 1, claimed: 0, blocked: 0 } },
              },
            }
          }
          if (request.method === 'issueDetail') return { ok: true, value: { issue: { key: '1', number: 1, title: 'Issue', comments: [] } } }
          if (request.method === 'issueAction') {
            assert.ok(['autonomous', 'interactive', 'full', 'review'].includes(request.payload.mode))
            return { ok: true, value: { kind: 'triage', skill: 'triage', text: '$triage\n\nIssue: #1' } }
          }
          return { ok: false, error: { message: `unexpected ${request.method}` } }
        },
      },
    },
    sessions: {
      binding: () => ({ binding }),
      retain: (sessionId) => ({
        binding,
        sessionId,
        ready: Promise.resolve(),
        release() {},
      }),
    },
    workspaces: {},
    uiWorkspace: {},
    conversation: {},
    slots: {
      inject(name, callback) {
        injected = name
        callback()
      },
      register(value) {
        registered.push(value)
        return () => {}
      },
    },
    locale: {
      register(namespace, dictionaries) {
        localeRegistrations.push({ namespace, dictionaries })
        return () => {}
      },
      bind(namespace) {
        const words = localeRegistrations.find((entry) => entry.namespace === namespace)?.dictionaries.zh || {}
        return (key) => words[key] || key
      },
    },
  }
  const ctx = {
    get(name) {
      return services[name]
    },
    effect(callback) {
      effects.push(callback())
    },
    inject(names, callback) {
      assert.deepEqual([...names], ['sidebarRightTabs'])
      callback()
    },
  }
  return {
    ctx,
    registered,
    types,
    effects,
    localeRegistrations,
    get injected() { return injected },
    get snapshotCalls() { return snapshotCalls },
    services,
    session,
    workspace,
    binding,
  }
}

export async function verifyUi(sourcePath = fileURLToPath(new URL('./client/index.mjs', import.meta.url))) {
  const { plugin, styles } = await captureClientPlugin(sourcePath)
  assert(styles.length === 0, 'styles are installed during apply, not factory creation')
  assert.deepEqual([...plugin.inject], [
    'connection',
    'slots',
    'locale',
    'workspaces',
    'sessions',
    'uiWorkspace',
    'conversation',
  ])

  const f = fixtureContext()
  f.services.sessions.list = {
    getSnapshot: () => ({ byId: { [f.session.id]: f.session } }),
  }
  f.services.workspaces.list = {
    getSnapshot: () => ({ items: [f.workspace] }),
  }
  plugin.apply(f.ctx)
  assert.equal(f.types.length, 1)
  assert.equal(f.types[0].id, 'mattskillsdeck-dsh-tab')
  assert.equal(f.types[0].title(), 'MattSkillsDeck')
  assert.equal(f.types[0].guide[0].id, f.types[0].id)
  assert.equal(f.types[0].guide[0].title(), 'MattSkillsDeck')
  assert.equal(f.localeRegistrations[0].dictionaries.zh.issueTitle, '标题')
  assert.equal(f.localeRegistrations[0].dictionaries.en.issueTitle, 'Title')
  assert.match(f.localeRegistrations[0].dictionaries.zh.logsNotice, /diagnostics/)
  assert.match(f.localeRegistrations[0].dictionaries.zh.globalPanelDeferred, /首版延后/)
  assert.match(f.localeRegistrations[0].dictionaries.en.logsNotice, /diagnostics/)
  assert.match(f.localeRegistrations[0].dictionaries.en.globalPanelDeferred, /deferred/)
  const checks = f.registered.map((entry) => `${entry.name}:${entry.id || entry.key}`)
  for (const required of [
    'conversation.input.dock:mattskillsdeck-dsh',
    'settings.plugins.tab:mattskillsdeck-dsh-settings',
    'settings.section:mattskillsdeck-dsh-settings-section',
    'sidebar.right.pane.tab:mattskillsdeck-dsh-tab',
    'sidebar.right.pane.tab.title:mattskillsdeck-dsh-tab',
  ]) assert(checks.includes(required), `missing slot ${required}`)

  const test = plugin.__test
  const confirmCalls = []
  await assert.rejects(test.executeConfirmedWrite({}, async () => {}), /incomplete/)
  const preview = {
    plan: { operation: 'git.commit', planHash: 'sealed' },
    confirmation: { id: 'once-1', expiresAt: 123 },
  }
  await test.executeConfirmedWrite(preview, async (method, payload) => {
    confirmCalls.push([method, payload])
    return { ok: true }
  })
  assert.deepEqual(JSON.parse(JSON.stringify(confirmCalls)), [[
    'writeConfirm',
    { plan: preview.plan, confirmationId: 'once-1' },
  ]])
  assert.equal(test.normalizePath('C:\\Project\\Repo\\'), 'c:/project/repo')
  assert.equal(test.tabNeedsSnapshot('board'), true)
  assert.equal(test.tabNeedsSnapshot('maps'), true)
  assert.equal(test.tabNeedsSnapshot('pulls'), true)
  assert.equal(test.tabNeedsSnapshot('skills'), false)
  assert.equal(test.tabNeedsSnapshot('git'), false)
  assert.deepEqual(JSON.parse(JSON.stringify(test.settingsPatch('github', '  compact  '))), { backend: 'github', layout: 'compact' })
  assert.deepEqual(JSON.parse(JSON.stringify(test.settingsPatch('github', '   '))), { backend: 'github', layout: '' })
  const sharedProject = {
    status: 'ready',
    project: { sessionId: 'session-a', workspaceId: 'workspace-a', workspacePath: 'C:\\Project\\Repo', cwd: 'C:\\Project\\Repo' },
  }
  const snapshotStore = test.snapshotStoreFor(sharedProject)
  const beforeSnapshot = f.snapshotCalls
  await Promise.all([snapshotStore.load(sharedProject), snapshotStore.load(sharedProject)])
  assert.equal(f.snapshotCalls, beforeSnapshot + 1, 'same-project snapshot consumers share one in-flight request')
  assert.equal(test.resolveProject('session-a', { byId: { 'session-a': f.session } }, { items: [f.workspace] }).project.workspaceId, 'workspace-a')
  assert.equal(test.resolveProject('missing', { byId: {} }, { items: [f.workspace] }).reason, 'missing-cwd')
  assert.equal(test.resolveProject('session-a', { byId: { 'session-a': { id: 'session-a', cwd: 'C:\\Else' } } }, { items: [f.workspace] }).reason, 'projectless')

  const model = test.buildBoardModel({
    issues: [
      { key: '1', state: 'open' },
      { key: '2', state: 'closed', isPullRequest: true },
      { key: '3', state: 'open', type: 'map', labels: [] },
    ],
    maps: [{ key: '3' }],
    pullRequests: [{ key: '2' }],
    deck: { stats: { frontier: 1 } },
  })
  assert.equal(model.issues.length, 1)
  assert.equal(model.maps.length, 1)
  assert.equal(model.pulls.length, 1)
  assert.equal(model.stats.frontier, 1)
  const list = test.issueListState([
    { key: '10', state: 'open', parentKey: null },
    { key: '11', state: 'open', parentKey: '10' },
    { key: '12', state: 'closed', parentKey: null },
    { key: '20', title: 'Spec', state: 'closed', parentKey: null, labels: [{ name: 'spec' }] },
    { key: '21', title: 'Spec child done', state: 'closed', parentKey: '20' },
    { key: '22', title: 'Spec child open', state: 'open', parentKey: '20' },
  ], 'all', false, 0)
  assert.equal(list.visible.length, 2)
  assert.equal(list.visible[0].key, '10')
  assert.equal(list.visible[1].key, '20')
  assert.equal(list.childCounts.get('10'), 1)
  assert.equal(list.closedCount, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(list.specProgress.get('20'))), { closed: 1, total: 2 })
  const paged = test.issueListState(Array.from({ length: 25 }, (_, index) => ({
    key: String(index + 1),
    state: 'open',
  })), 'open', false, 1)
  assert.equal(paged.pageCount, 2)
  assert.equal(paged.visible.length, 5)
  const draftCalls = []
  const draftSession = { sessionId: 'session-a' }
  const draftReference = { binding: f.binding, ready: Promise.resolve(), release() {} }
  const draft = test.createDraftPort({
    sessions: {
      binding: () => draftSession,
      retain: () => draftReference,
    },
    uiWorkspace: {
      async connectWorkspace(workspaceId) {
        assert.equal(workspaceId, 'workspace-a')
        return 'new-session'
      },
      async openSession(sessionId) {
        draftCalls.push(['open', sessionId])
      },
    },
    conversation: {
      input: {
        requestDraftInitialization(binding, options) {
          draftCalls.push(['draft', binding, options])
          return 'applied'
        },
      },
    },
  })
  const currentResult = await draft.current('session-a', 'hello')
  assert.equal(currentResult.status, 'applied')
  assert.equal(currentResult.sessionId, 'session-a')
  assert.equal(draftCalls.at(-1)[0], 'draft')
  assert.equal(draftCalls.at(-1)[1], draftSession)
  assert.equal(JSON.stringify(draftCalls.at(-1)[2]), JSON.stringify({ prompt: 'hello', whenDraftExists: 'append' }))
  draftCalls.length = 0
  const freshResult = await draft.prepareNewSessionDraft('workspace-a', 'new text', 'replace')
  assert.equal(freshResult.status, 'applied')
  assert.equal(freshResult.sessionId, 'new-session')
  assert.equal(draftCalls.length, 2)
  assert.equal(draftCalls[0][0], 'draft')
  assert.equal(draftCalls[0][1], f.binding)
  assert.equal(JSON.stringify(draftCalls[0][2]), JSON.stringify({ prompt: 'new text', whenDraftExists: 'replace' }))
  assert.deepEqual(draftCalls[1], ['open', 'new-session'])

  let draftStatus = 'preserved'
  const statusCalls = []
  const statusDraft = test.createDraftPort({
    sessions: {
      binding: () => draftSession,
      retain: () => ({ binding: f.binding, ready: Promise.resolve(), release() {} }),
    },
    uiWorkspace: {
      connectWorkspace: async () => 'blocked-session',
      openSession: async (sessionId) => statusCalls.push(['open', sessionId]),
    },
    conversation: {
      input: {
        requestDraftInitialization: (_binding, options) => {
          statusCalls.push(['draft', options.whenDraftExists])
          return draftStatus
        },
      },
    },
  })
  assert.equal((await statusDraft.current('session-a', 'keep me', 'keep')).status, 'preserved')
  draftStatus = 'blocked'
  assert.equal((await statusDraft.prepareNewSessionDraft('workspace-a', 'never overwrite', 'replace')).status, 'blocked')
  assert.deepEqual(statusCalls, [['draft', 'keep'], ['draft', 'replace']])
  return { slots: checks.length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await verifyUi(process.argv[2])
  console.log(`PASS DSH UI/session adapter: ${result.slots} slots, draft and project matrix`)
}
