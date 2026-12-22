const __mattskillsHostModuleLoader = window.__ModuleLoader__
let __mattskillsUpstreamRegistration
window.__ModuleLoader__ = {
  load(registration) {
    __mattskillsUpstreamRegistration = registration
  },
}

/*__ADAPTED_UPSTREAM_CLIENT__*/

window.__ModuleLoader__ = __mattskillsHostModuleLoader

/*__SHARED_PANEL_SHELL__*/

/*__SHARED_THEME_CSS__*/

/*__DSH_SKILL_INVOCATION__*/

window.__ModuleLoader__.load({
  id: __MATTSKILLSDECK_PACKAGE_ID__,
  factory(require) {
    const React = require('react')
    const PACKAGE_ID = __MATTSKILLSDECK_PACKAGE_ID__
    if (!__mattskillsUpstreamRegistration) throw new Error('Adapted MattSkills client did not register')
    const upstreamPlugin = __mattskillsUpstreamRegistration.factory(require)
    return createDshPlugin(React, upstreamPlugin, PACKAGE_ID)
  },
})

function createDshPlugin(React, upstreamPlugin, PACKAGE_ID) {
  const DRAFT_MODES = Object.freeze(['keep', 'append', 'replace'])
  const PanelShell = createPanelShell(React)
  let runtime = null

  function installSharedThemeStyle(documentObject) {
    if (!documentObject?.head) return
    const id = 'mattskills-shared-theme-style'
    const previous = documentObject.getElementById?.(id)
    const owner = previous?.dataset?.plugin
    if (previous && (previous.tagName !== 'STYLE' || (owner && owner !== PACKAGE_ID))) return
    const style = previous || documentObject.createElement('style')
    if (!previous) style.id = id
    // DSH collects styles by package during registration. This one is added later, in apply.
    if (style.dataset && !owner) style.dataset.plugin = PACKAGE_ID
    if (style.textContent !== SHARED_THEME_CSS) style.textContent = SHARED_THEME_CSS
    if (!previous) documentObject.head.appendChild(style)
  }

  function normalizePath(value) {
    if (typeof value !== 'string' || !value.trim()) return ''
    let normalized = value.trim().replace(/\\/g, '/')
    normalized = normalized.replace(/\/+$/, '')
    if (/^[A-Za-z]:\//.test(normalized)) normalized = normalized.toLowerCase()
    return normalized
  }

  function sessionValues(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return []
    if (Array.isArray(snapshot.items)) return snapshot.items
    if (snapshot.byId && typeof snapshot.byId === 'object') return Object.values(snapshot.byId)
    return []
  }

  function workspaceValues(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return []
    if (Array.isArray(snapshot.items)) return snapshot.items
    if (snapshot.byId && typeof snapshot.byId === 'object') return Object.values(snapshot.byId)
    return []
  }

  function resolveProject(sessionId, sessionsSnapshot, workspaceSnapshot) {
    const session = sessionValues(sessionsSnapshot)
      .find(item => String(item?.id || item?.sessionId || '') === String(sessionId || ''))
    const cwd = session?.cwd
    if (typeof cwd !== 'string' || !cwd.trim()) return { status: 'unavailable', reason: 'missing-cwd' }
    const cwdKey = normalizePath(cwd)
    const matches = workspaceValues(workspaceSnapshot)
      .filter(item => normalizePath(item?.path) === cwdKey)
    if (matches.length !== 1) {
      return { status: 'unavailable', reason: matches.length ? 'ambiguous-workspace' : 'projectless' }
    }
    return {
      status: 'ready',
      project: {
        sessionId: String(sessionId),
        workspaceId: String(matches[0].workspaceId || matches[0].id || ''),
        workspacePath: matches[0].path,
        cwd,
      },
    }
  }

  function storeSnapshot(store) {
    return store && typeof store.getSnapshot === 'function' ? store.getSnapshot() : undefined
  }

  function useObservable(store) {
    const read = React.useCallback(() => storeSnapshot(store), [store])
    const subscribe = React.useCallback(
      listener => typeof store?.subscribe === 'function' ? store.subscribe(listener) : () => {},
      [store],
    )
    return React.useSyncExternalStore(subscribe, read, read)
  }

  function currentProject() {
    const ctx = runtime?.ctx
    const sessions = ctx?.get?.('sessions')
    const workspaces = ctx?.get?.('workspaces')
    return resolveProject(
      runtime?.currentSessionId,
      storeSnapshot(sessions?.list),
      storeSnapshot(workspaces?.list),
    )
  }

  function captureTarget() {
    const current = currentProject()
    if (current.status !== 'ready' || !current.project.workspaceId) {
      throw new Error('当前 Session 没有可用的 Workspace')
    }
    return current.project
  }

  function createDraftPort(services) {
    const sessions = services.sessions
    const uiWorkspace = services.uiWorkspace
    const conversation = services.conversation

    function modeOf(value) {
      return DRAFT_MODES.includes(value) ? value : 'append'
    }

    function bindingOf(sessionId) {
      const existing = sessions?.binding?.(sessionId)
      if (existing?.binding) return { binding: existing.binding, release: null }
      if (existing?.sessionId) return { binding: existing, release: null }
      const reference = sessions?.retain?.(sessionId, { source: PACKAGE_ID })
      if (!reference) throw new Error('无法取得目标 Session')
      return { binding: reference.binding, release: () => reference.release?.() }
    }

    async function request(binding, text, mode, formatted = false) {
      if (!conversation?.input || typeof conversation.input.requestDraftInitialization !== 'function') {
        throw new Error('DSH 草稿服务不可用')
      }
      return conversation.input.requestDraftInitialization(binding, {
        prompt: formatted ? text : dshSkillText(text, DSH_SKILL_NAMES),
        whenDraftExists: modeOf(mode),
      })
    }

    return {
      async current(sessionId, text, mode = 'append', formatted = false) {
        const target = bindingOf(sessionId)
        try {
          return { status: await request(target.binding, text, mode, formatted), sessionId: String(sessionId) }
        } finally {
          target.release?.()
        }
      },
      async prepareNewSessionDraft(workspaceId, text, mode = 'append') {
        if (!uiWorkspace || typeof uiWorkspace.connectWorkspace !== 'function') {
          throw new Error('DSH Workspace 服务不可用')
        }
        const sessionId = await uiWorkspace.connectWorkspace(workspaceId)
        const reference = sessions?.retain?.(sessionId, { source: PACKAGE_ID })
        if (!reference) throw new Error('无法保留新 Session')
        try {
          if (reference.ready && typeof reference.ready.then === 'function') await reference.ready
          const status = await request(reference.binding, text, mode)
          if (status !== 'blocked' && typeof uiWorkspace.openSession === 'function') {
            await uiWorkspace.openSession(sessionId)
          }
          return { status, sessionId: String(sessionId) }
        } finally {
          reference.release?.()
        }
      },
    }
  }

  function createDraftOperations() {
    let pending = null
    let revision = 0
    const listeners = new Set()
    const publish = () => {
      revision += 1
      for (const listener of listeners) listener()
    }
    return {
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      getSnapshot() {
        return revision
      },
      changed() {
        publish()
      },
      get pending() {
        return pending !== null
      },
      owns(token) {
        return pending !== null && pending === token
      },
      begin() {
        if (pending !== null) return null
        pending = {}
        publish()
        return pending
      },
      end(token) {
        if (pending !== token) return
        pending = null
        publish()
      },
    }
  }

  function panelPropsFrom(props) {
    return {
      ...props,
      labels: {
        board: '看板',
        settings: '设置',
        status: '状态',
        run: '运行',
      },
    }
  }

  return {
    inject: [...new Set([
      ...(upstreamPlugin.inject || []),
      'workspaces',
      'sessions',
      'uiWorkspace',
      'conversation',
      'timer',
    ])],
    apply(ctx) {
      const nativeSlots = ctx.get('slots')
      if (!nativeSlots) throw new Error('DSH slots service is unavailable')
      const locale = ctx.get('locale') || ctx.locale
      const conversation = ctx.get('conversation')
      const uiWorkspace = ctx.get('uiWorkspace')
      const captured = {
        panel: null,
        panelOptions: null,
        settings: null,
        status: null,
        run: null,
      }
      const captureListeners = new Set()
      let captureRevision = 0
      const captureStore = {
        getSnapshot: () => captureRevision,
        subscribe(listener) {
          captureListeners.add(listener)
          return () => captureListeners.delete(listener)
        },
        publish() {
          captureRevision += 1
          for (const listener of captureListeners) listener()
        },
      }
      let panelRegistered = false
      const draftOperations = createDraftOperations()
      const factoryPanel = MattSkillsFactoryV4.createFactoryPanel(React)
      const actionDrafts = new Map()
      installPanelShellStyle(document)

      const draft = createDraftPort({
        sessions: ctx.get('sessions'),
        uiWorkspace,
        conversation,
      })
      runtime = {
        ctx,
        locale,
        draft,
        currentSessionId: '',
      }

      const codexActions = {
        host: 'dsh',
        captureTarget,
        capabilities: {
          active: true,
          new: true,
          nativeDraftRequest: true,
          reliableDraft: true,
        },
        async prefill(target, text, { expectedIdentity, formatted } = {}) {
          const project = captureTarget()
          if (expectedIdentity && (
            expectedIdentity.sessionId !== project.sessionId ||
            expectedIdentity.workspaceId !== project.workspaceId ||
            normalizePath(expectedIdentity.cwd) !== normalizePath(project.cwd)
          )) throw new Error('Session 或 Workspace 已切换，请重新选择草稿目标。')
          const result = target === 'new'
            ? await draft.prepareNewSessionDraft(project.workspaceId, text, 'append')
            : await draft.current(project.sessionId, text, 'append', formatted)
          if (result.status === 'blocked') throw new Error('DSH 已阻止本次草稿填入。')
          if (result.status === 'preserved') throw new Error('DSH 已保留原草稿，未填入本次请求。')
          if (result.status !== 'applied') {
            const error = new Error('无法确认 DSH 草稿状态，请检查原目标输入框。')
            error.code = 'draft-result-unknown'
            throw error
          }
          // The host forgets this candidate on shutdown. Registration is not
          // a send operation and must never cause a second prefill on failure.
          const rendered = formatted && target !== 'new' ? text : dshSkillText(text, DSH_SKILL_NAMES)
          if (/^(?:授权 DSH 同项目新开主会话并发送一次接续。|Allow DSH one new root chat and one continuation here\.)$/m.test(rendered)) {
            try {
              await ctx.get('connection').rpc.call('/api', 'dsws', { method: 'handoffDraft',
                payload: { sessionId: result.sessionId, workspaceId: project.workspaceId,
                  expectedWorkspace: project.workspacePath, text: rendered } })
            } catch { /* An absent tool keeps execution with the original lead. */ }
          }
          return {
            ...result,
            status: 'filled',
            target,
          }
        },
      }

      function registerPanel(options) {
        if (panelRegistered || !options) return
        panelRegistered = true
        nativeSlots.register({
          ...options,
          name: 'sidebar.right.pane.tab',
        }, PanelRuntime)
      }

      const slots = {
        inject(name, callback) {
          return nativeSlots.inject(name, callback)
        },
        register(options, component) {
          if (options?.name === 'sidebar.right.pane.tab') {
            captured.panel = component
            captured.panelOptions = options
            captureStore.publish()
            registerPanel(options)
            return () => {}
          }
          if (options?.name === 'settings.plugins.tab') {
            captured.settings = component
            captureStore.publish()
          }
          if (options?.name === 'conversation.input.dock') {
            captured.status = component
            captureStore.publish()
          }
          if (options?.name === 'tool.view.cordis') {
            captured.run = component
            captureStore.publish()
          }
          return nativeSlots.register(options, component)
        },
      }

      let lastWorkspace, workspaceEpoch = 0
      function observeWorkspace() {
        const next = JSON.stringify(currentProject().project || null)
        if (lastWorkspace !== next) {
          lastWorkspace = next
          workspaceEpoch++
        }
        return next
      }
      function PanelRuntime(props) {
        runtime.currentSessionId = props?.sessionId || ''
        useObservable(captureStore)
        const language = useObservable(locale)
        const isEnglish = language?.active === 'en'
        const workspace = React.useSyncExternalStore(listener => {
          const changed = () => { observeWorkspace(); listener() }
          const off = [ctx.get('sessions')?.list, ctx.get('workspaces')?.list].map(store => store?.subscribe?.(changed))
          return () => off.forEach(dispose => dispose?.())
        }, observeWorkspace)
        const factory = React.useMemo(() => {
          const identity = JSON.parse(workspace)
          const epoch = workspaceEpoch
          let expectedBinding
          function verify() {
              const actual = captureTarget()
              if (epoch !== workspaceEpoch || !identity || identity.sessionId !== actual.sessionId || identity.workspaceId !== actual.workspaceId ||
                normalizePath(identity.workspacePath) !== normalizePath(actual.workspacePath) ||
                normalizePath(identity.cwd) !== normalizePath(actual.cwd)) throw new Error('Session 或 Workspace 已切换。')
            }
          async function call(method, args = {}) {
            verify()
            const result = await ctx.get('connection').rpc.call('/api', 'dsws', {
              method, payload: { ...args, sessionId: identity.sessionId, workspaceId: identity.workspaceId,
                expectedWorkspace: identity.workspacePath, expectedBinding },
            })
            verify()
            if (result?.ok !== true) throw new Error(result?.error?.message || 'DSH 工厂记录不可用。')
            const token = result.value?.binding
            if (!token || (expectedBinding && expectedBinding !== token)) throw new Error('工厂绑定已失效，请重新打开侧栏。')
            expectedBinding = token
            return result.value
          }
          return factoryPanel.bind('dsh', identity?.workspacePath, {
            knowledge: knowledge => call('factoryRead', { knowledge }),
            read: verifyTarget => call('factoryRead', {verifyTarget}),
            revision: () => call('factoryRead', { revisionOnly: true }),
            write: command => call('factoryWrite', { command }),
          }, {
            captureTarget,
            capabilities: { active: typeof conversation?.input?.requestDraftInitialization === 'function' },
            // V4 already renders DSH skill names in the preview. Quoted notes
            // and raw evidence must reach the composer byte for byte.
            prefill: (target, text, options) => {
              verify()
              return codexActions.prefill(target, text, { ...options, formatted: true })
            },
          }, draftOperations)
        }, [workspace, workspaceEpoch])
        return React.createElement(PanelShell, {
          Panel: captured.panel,
          factory,
          Settings: captured.settings,
          Status: captured.status,
          Run: captured.run,
          panelProps: panelPropsFrom(props),
          locale,
          labels: isEnglish
            ? { board: 'Board', settings: 'Settings', status: 'Status', run: 'Run' }
            : { board: '看板', settings: '设置', status: '状态', run: '运行' },
        })
      }

      const services = {
        actionDrafts,
        factoryNavigation: factoryPanel.navigation,
        codexActions,
        draftOperations,
        requestPreparation: null,
        snapshotCache: { async get(key) {
          const current = captureTarget()
          if (!current?.cwd || normalizePath(key) !== normalizePath(current.cwd)) return null
          const reply = await ctx.get('connection').rpc.call('/api', 'dsws', {
            method: 'boardCache', payload: { cwd: current.cwd },
          })
          const active = captureTarget()
          if (active?.sessionId !== current.sessionId || active?.workspaceId !== current.workspaceId ||
            normalizePath(active?.cwd) !== normalizePath(current.cwd)) return null
          return reply?.ok && reply.value?.ok ? { snapshot: reply.value, ts: reply.value.generatedMs } : null
        } },
        slots,
        locale,
      }
      const upstreamContext = {
        get(name) {
          if (Object.prototype.hasOwnProperty.call(services, name)) return services[name]
          return ctx.get(name)
        },
        inject(dependencies, callback) {
          ctx.inject(dependencies, callback)
        },
        effect(factory, label) {
          return ctx.effect(factory, label)
        },
        on(name, listener) {
          return ctx.on(name, listener)
        },
      }

      upstreamPlugin.apply(upstreamContext)
      installSharedThemeStyle(document)
    },
    __test: {
      createDshPlugin,
      createDraftOperations,
      createDraftPort,
      normalizePath,
      resolveProject,
    },
  }
}
