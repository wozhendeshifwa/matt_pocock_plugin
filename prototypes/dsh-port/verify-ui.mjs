import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { renderDshClient } from './build.mjs'

function fakeReact() {
  const identity = value => value
  return {
    Fragment: Symbol('Fragment'),
    createContext: value => ({ value }),
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    forwardRef: identity,
    memo: identity,
    useCallback: callback => callback,
    useContext: () => null,
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: callback => callback(),
    useReducer: (_reducer, initial) => [initial, () => {}],
    useRef: initial => ({ current: initial }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
}

export async function captureClientPlugin(file) {
  const source = file ? await readFile(file, 'utf8') : await renderDshClient()
  assert.match(source, /window\.__ModuleLoader__\.load\(/)
  assert.doesNotMatch(source, /^\s*export\s/m, 'DSH client bundles are classic scripts, not ES modules')
  assert.doesNotMatch(source, /__MATTSKILLSDECK_PACKAGE_ID__/, 'package identity must be materialized by the build')
  assert.doesNotMatch(source, /__ADAPTED_UPSTREAM_CLIENT__|__SHARED_PANEL_SHELL__|__SHARED_THEME_CSS__/, 'build markers must be materialized')
  assert.doesNotMatch(source, /__DSH_SKILL_INVOCATION__/, 'DSH skill invocation must be materialized')
  assert.match(source, /className:\s*'mattskills-shell'/, 'the DSH sidebar must use the shared Codex panel shell')
  assert.match(source, /data-architecture-action/, 'the DSH sidebar must include the architecture action')
  assert.match(source, /newArchitectureReview/, 'the DSH sidebar must include the shared architecture request')
  assert.match(source, /data-execution-choices/, 'scope and mode controls must reach the DSH sidebar')
  assert.match(source, /data-ticket-execution/, 'the DSH sidebar must include per-ticket choices')
  assert.match(source, /DECK_NATIVE_TYPE_ID = 'dsh-mattpocock-skills-deck\/deck:map'/, 'the native tab type must match the adapted upstream client')
  assert.doesNotMatch(source, /\.submit\s*\(/, 'draft actions must not submit')

  let registration
  const styles = []
  const context = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    queueMicrotask,
    window: {
      __ModuleLoader__: {
        load(value) {
          assert.equal(registration, undefined, 'client must expose exactly one final module')
          registration = value
        },
      },
      addEventListener() {},
      removeEventListener() {},
    },
    document: {
      getElementById: () => null,
      head: { append: style => styles.push(style), appendChild: style => styles.push(style) },
      createElement: tag => ({
        tagName: String(tag).toUpperCase(),
        dataset: {},
        style: {},
        textContent: '',
        setAttribute() {},
        appendChild() {},
        remove() {},
      }),
    },
    localStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    },
    navigator: { userAgent: 'node' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  vm.runInNewContext(source, context, { filename: file || 'dsh-client.mjs' })
  assert(registration, 'client did not register through window.__ModuleLoader__.load')
  assert.equal(registration.id, 'mattskillsdeck-dsh')
  const plugin = registration.factory(specifier => {
    if (specifier === 'react') return fakeReact()
    throw new Error(`unexpected client module: ${specifier}`)
  })
  return { plugin, registration, source, styles, createDshPlugin: context.createDshPlugin }
}

export function fixtureContext() {
  const registered = []
  const types = []
  const localeRegistrations = []
  const effects = []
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
        async call(_channel, _endpoint, request) {
          if (request.method === 'snapshot' || request.method === 'refresh') {
            return {
              ok: true,
              value: {
                ok: true,
                workspaceRoot: 'C:\\Project\\Repo',
                generatedMs: Date.now(),
                revision: 1,
                selection: { backendId: 'github', source: 'explicit', pending: false },
                issues: [],
                maps: [],
                pullRequests: [],
                deck: { stats: {} },
              },
            }
          }
          if (request.method === 'detect') {
            return {
              ok: true,
              value: {
                ok: true,
                selection: { backendId: 'github', source: 'explicit', pending: false },
                preflights: [],
                skillProbes: [],
              },
            }
          }
          if (request.method === 'chain') {
            return {
              ok: true,
              value: {
                ok: true,
                backendId: 'github',
                chain: [],
                resolved: {},
                snapshot: { steps: [], currentIndex: null, doneCount: 0, applicableCount: 0, totalCount: 0 },
                fullChain: [],
                fullSnapshot: { steps: [], currentIndex: null, doneCount: 0, applicableCount: 0, totalCount: 0 },
              },
            }
          }
          return { ok: false, error: { message: `fixture rejected ${request.method}` } }
        },
      },
    },
    sessions: {
      binding: () => ({ binding }),
      retain: sessionId => ({
        binding,
        sessionId,
        ready: Promise.resolve(),
        release() {},
      }),
      list: {
        getSnapshot: () => ({ byId: { [session.id]: session } }),
        subscribe: () => () => {},
      },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({ items: [workspace] }),
        subscribe: () => () => {},
      },
    },
    uiWorkspace: {},
    conversation: {},
    timer: { timeout: () => 0 },
    slots: {
      inject(_name, callback) {
        callback()
      },
      register(value, component) {
        registered.push({ ...value, component })
        return () => {}
      },
    },
    locale: {
      register(namespace, dictionaries) {
        localeRegistrations.push({ namespace, dictionaries })
        return () => {}
      },
      bind(namespace) {
        const words = localeRegistrations.find(entry => entry.namespace === namespace)?.dictionaries.zh || {}
        return key => words[key] || key
      },
      getSnapshot: () => ({ active: 'zh', locales: [], revision: 0 }),
      subscribe: () => () => {},
    },
  }
  const ctx = {
    get(name) {
      return services[name]
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') effects.push(dispose)
      return dispose
    },
    inject(_names, callback) {
      callback()
    },
    on() {
      return () => {}
    },
  }
  return {
    ctx,
    registered,
    types,
    effects,
    localeRegistrations,
    services,
    session,
    workspace,
    binding,
  }
}

export async function verifyUi(sourcePath) {
  const { plugin, styles, createDshPlugin } = await captureClientPlugin(sourcePath)
  assert(styles.length === 0, 'styles are installed during apply, not factory creation')
  for (const required of ['connection', 'slots', 'locale', 'workspaces', 'sessions', 'uiWorkspace', 'conversation']) {
    assert(plugin.inject.includes(required), `plugin must inject ${required}`)
  }

  const fixture = fixtureContext()
  plugin.apply(fixture.ctx)
  assert.equal(fixture.types.length, 1)
  assert.equal(fixture.types[0].id, 'dsh-mattpocock-skills-deck/deck:map')
  assert.equal(fixture.types[0].kind, 'dsh-mattpocock-skills-deck:deck-map')
  assert.match(fixture.types[0].title(), /MattSkills/)
  assert(fixture.localeRegistrations.length > 0, 'the adapted upstream locale dictionaries must be registered')

  const checks = fixture.registered.map(entry => `${entry.name}:${entry.id || entry.key}`)
  for (const required of [
    'conversation.input.dock:dsh-mattpocock-skills-deck',
    'tool.view.cordis:self',
    'settings.plugins.tab:dsws-settings',
    'settings.section:dsws-settings-section',
    'sidebar.right.pane.tab:dsh-mattpocock-skills-deck/deck:map',
    'sidebar.right.pane.tab.title:dsh-mattpocock-skills-deck/deck:map',
  ]) assert(checks.includes(required), `missing slot ${required}`)

  const test = plugin.__test
  assert.equal(test.normalizePath('C:\\Project\\Repo\\'), 'c:/project/repo')
  assert.equal(test.resolveProject('session-a', {
    byId: { 'session-a': fixture.session },
  }, {
    items: [fixture.workspace],
  }).project.workspaceId, 'workspace-a')
  assert.equal(test.resolveProject('missing', { byId: {} }, { items: [fixture.workspace] }).reason, 'missing-cwd')
  assert.equal(test.resolveProject('session-a', {
    byId: { 'session-a': { id: 'session-a', cwd: 'C:\\Else' } },
  }, {
    items: [fixture.workspace],
  }).reason, 'projectless')

  const draftCalls = []
  const draftSession = { sessionId: 'session-a' }
  const draftReference = { binding: fixture.binding, ready: Promise.resolve(), release() {} }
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
  assert.equal(draftCalls.at(-1)[1], draftSession)
  assert.equal(JSON.stringify(draftCalls.at(-1)[2]), JSON.stringify({
    prompt: 'hello',
    whenDraftExists: 'append',
  }))
  draftCalls.length = 0
  const freshResult = await draft.prepareNewSessionDraft('workspace-a', 'new text', 'replace')
  assert.equal(freshResult.status, 'applied')
  assert.equal(freshResult.sessionId, 'new-session')
  assert.equal(draftCalls.length, 2)
  assert.deepEqual(draftCalls[1], ['open', 'new-session'])

  // Exercise the DSH service used by the shared scope/mode dialog, including
  // a workspace change between opening the dialog and confirming a draft.
  const panel = fixtureContext()
  let actions
  let outcome = 'applied'
  const writes = []
  panel.services.conversation.input = {
    requestDraftInitialization(binding, options) {
      writes.push({ binding, ...options })
      return outcome
    },
  }
  panel.services.uiWorkspace.connectWorkspace = async () => 'new-session'
  createDshPlugin(fakeReact(), {
    apply(ctx) {
      actions = ctx.get('codexActions')
      ctx.get('slots').register({ name: 'sidebar.right.pane.tab' }, () => null)
    },
  }, 'mattskillsdeck-dsh').apply(panel.ctx)
  panel.registered[0].component({ sessionId: panel.session.id })
  assert.equal(actions.host, 'dsh')
  const expectedIdentity = actions.captureTarget()
  for (const target of ['active', 'new']) {
    const response = await actions.prefill(target, '$wayfinder\n$to-spec', { expectedIdentity })
    assert.equal(response.status, 'filled')
    assert.equal(writes.at(-1).prompt, '/wayfinder\n/to-spec')
    assert.equal(writes.at(-1).whenDraftExists, 'append')
  }
  const preview = '/wayfinder\n原话 "$implement、$wayfinder"'
  await actions.prefill('active', preview, { expectedIdentity, formatted: true })
  assert.equal(writes.at(-1).prompt, preview, 'preformatted factory previews retain the original quoted text')
  panel.workspace.workspaceId = 'workspace-b'
  await assert.rejects(actions.prefill('new', '$wayfinder', { expectedIdentity }), /Workspace 已切换/)
  assert.equal(writes.length, 3)
  for (outcome of ['blocked', 'preserved', undefined]) {
    await assert.rejects(actions.prefill('active', '$research'), /阻止|保留原草稿|无法确认/)
  }
  assert.equal(writes.length, 6, 'no retries on a non-applied draft')

  const operations = test.createDraftOperations()
  const first = operations.begin()
  assert(first)
  assert.equal(operations.begin(), null, 'draft operations are single-flight')
  assert.equal(operations.pending, true)
  const revision = operations.getSnapshot()
  operations.changed()
  assert.equal(operations.getSnapshot(), revision + 1, 'draft notices invalidate subscribers')
  operations.end(first)
  assert.equal(operations.pending, false)

  for (const dispose of fixture.effects.reverse()) {
    try { await dispose() } catch {}
  }
  return { slots: checks.length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await verifyUi(process.argv[2])
  console.log(`PASS DSH shared-view adapter: ${result.slots} slots, project and draft matrix`)
  process.exit(0)
}
