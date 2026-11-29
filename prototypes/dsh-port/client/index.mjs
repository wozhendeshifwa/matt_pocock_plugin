window.__ModuleLoader__.load({
  id: 'mattskillsdeck-dsh',
  factory(require) {
    const React = require('react')
    const PACKAGE_ID = 'mattskillsdeck-dsh'
    const TAB_ID = 'mattskillsdeck-dsh-tab'
    const LOCALE_NS = 'mattskillsdeck'
    const DRAFT_MODES = Object.freeze(['keep', 'append', 'replace'])

    const zh = {
      title: 'MattSkillsDeck',
      board: '看板',
      maps: '地图',
      pulls: 'Pull Requests',
      loading: '正在读取项目数据…',
      retry: '重试',
      refresh: '刷新',
      noProject: '当前 Session 未关联可用的 Workspace；请从项目会话打开看板。',
      noIssues: '当前筛选没有 Issue。',
      noMaps: '当前项目没有打开的 Wayfinder 地图。',
      noPulls: '当前项目没有 Pull Request。',
      open: '开放',
      closed: '已关闭',
      all: '全部',
      detail: '详情',
      back: '返回',
      currentDraft: '当前草稿',
      newDraft: '新 Session 草稿',
      draftMode: '已有草稿',
      keep: '保留',
      append: '追加',
      replace: '替换',
      applied: '已填入草稿，未发送。',
      preserved: '保留已有草稿，未发送。',
      blocked: '目标正在提交或已切换；未修改草稿。',
      requested: '已请求打开草稿，未发送；结果需人工确认。',
      failed: '草稿操作失败。',
      comments: '评论',
      noComments: '暂无评论。',
      statusOpen: '开放',
      statusBlocked: '阻塞',
      statusClaimed: '已认领',
      statusFrontier: '可执行',
      settingsHelp: '看板按当前 Session 的 Workspace 隔离。设置与后端详情在本票之后接入。',
    }
    const en = {
      title: 'MattSkillsDeck',
      board: 'Board',
      maps: 'Maps',
      pulls: 'Pull Requests',
      loading: 'Loading project data…',
      retry: 'Retry',
      refresh: 'Refresh',
      noProject: 'This Session has no usable Workspace. Open the board from a project Session.',
      noIssues: 'No Issues match this filter.',
      noMaps: 'This project has no open Wayfinder maps.',
      noPulls: 'This project has no Pull Requests.',
      open: 'Open',
      closed: 'Closed',
      all: 'All',
      detail: 'Details',
      back: 'Back',
      currentDraft: 'Current draft',
      newDraft: 'New Session draft',
      draftMode: 'Existing draft',
      keep: 'Keep',
      append: 'Append',
      replace: 'Replace',
      applied: 'Draft filled; not sent.',
      preserved: 'Existing draft preserved; not sent.',
      blocked: 'The target is submitting or changed; no draft was changed.',
      requested: 'Draft opening requested; not sent. Verify the result manually.',
      failed: 'The draft action failed.',
      comments: 'Comments',
      noComments: 'No comments.',
      statusOpen: 'Open',
      statusBlocked: 'Blocked',
      statusClaimed: 'Claimed',
      statusFrontier: 'Ready',
      settingsHelp: 'The board is isolated by the current Session Workspace. Settings and backend details follow in a later ticket.',
    }

    const styles = `
      [data-msd-root] {
        box-sizing: border-box;
        color: var(--dsw-text-primary, inherit);
        background: var(--dsw-surface-primary, transparent);
        display: flex;
        flex-direction: column;
        gap: 10px;
        min-width: 0;
        padding: 12px;
      }
      [data-msd-root] *, [data-msd-root] *::before, [data-msd-root] *::after { box-sizing: border-box; }
      .msd-toolbar, .msd-actions, .msd-tabs, .msd-status { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .msd-button {
        border: 1px solid var(--dsw-border-default, color-mix(in srgb, currentColor 22%, transparent));
        border-radius: 7px;
        background: var(--dsw-surface-secondary, transparent);
        color: inherit;
        cursor: pointer;
        min-height: 30px;
        padding: 5px 9px;
      }
      .msd-button[aria-pressed="true"], .msd-button.primary {
        background: var(--dsw-accent-primary, #4f67d8);
        border-color: transparent;
        color: var(--dsw-text-on-accent, #fff);
      }
      .msd-button:focus-visible, .msd-select:focus-visible { outline: 2px solid var(--dsw-accent-primary, #7187ff); outline-offset: 2px; }
      .msd-list { display: grid; gap: 7px; margin: 0; padding: 0; list-style: none; }
      .msd-row { border: 1px solid var(--dsw-border-muted, color-mix(in srgb, currentColor 13%, transparent)); border-radius: 9px; padding: 9px; min-width: 0; }
      .msd-row-title { font-weight: 650; line-height: 1.4; overflow-wrap: anywhere; }
      .msd-muted { color: var(--dsw-text-secondary, color-mix(in srgb, currentColor 62%, transparent)); font-size: 12px; }
      .msd-detail { display: grid; gap: 10px; min-width: 0; }
      .msd-prose { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55; }
      .msd-select { border: 1px solid var(--dsw-border-default, currentColor); border-radius: 7px; background: var(--dsw-surface-secondary, transparent); color: inherit; padding: 5px 7px; }
      .msd-notice { border-radius: 8px; padding: 7px 9px; background: color-mix(in srgb, var(--dsw-accent-primary, #4f67d8) 12%, transparent); }
      .msd-status { justify-content: space-between; border: 1px solid var(--dsw-border-muted, currentColor); border-radius: 999px; padding: 5px 9px; font-size: 12px; }
      .msd-status span { white-space: nowrap; }
      @media (max-width: 420px) {
        [data-msd-root] { padding: 8px; gap: 7px; }
        .msd-row { padding: 7px; }
        .msd-actions .msd-button { flex: 1 1 120px; }
      }
    `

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

    function resolveProject(sessionId, sessionsSnapshot, workspaceSnapshot) {
      const session = sessionValues(sessionsSnapshot).find((item) => String(item?.id || item?.sessionId || '') === String(sessionId || ''))
      const cwd = session?.cwd
      if (typeof cwd !== 'string' || !cwd.trim()) return { status: 'unavailable', reason: 'missing-cwd' }
      const cwdKey = normalizePath(cwd)
      const items = Array.isArray(workspaceSnapshot?.items)
        ? workspaceSnapshot.items
        : workspaceSnapshot?.byId && typeof workspaceSnapshot.byId === 'object'
          ? Object.values(workspaceSnapshot.byId)
          : []
      const matches = items.filter((item) => normalizePath(item?.path) === cwdKey)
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

    function actionForIssue(issue) {
      const labels = (issue?.labels || []).map((label) => typeof label === 'string' ? label : label?.name).filter(Boolean)
      if (issue?.type === 'map' || labels.includes('wayfinder:map')) return { id: 'mapExecute', skill: 'wayfinder', kind: 'map' }
      if (labels.includes('wayfinder:research')) return { id: 'tpl.research', skill: 'research', kind: 'research' }
      if (labels.includes('wayfinder:prototype')) return { id: 'tpl.prototype', skill: 'prototype', kind: 'prototype' }
      if (labels.includes('wayfinder:grilling')) return { id: 'tpl.discuss', skill: 'grill-with-docs', kind: 'discuss' }
      if (labels.includes('wayfinder:task')) return { id: 'tpl.execute', skill: 'implement-spec', kind: 'execute' }
      if (labels.includes('bug')) return { id: 'tpl.fix', skill: 'diagnosing-bugs', kind: 'fix' }
      return { id: 'tpl.diagnose', skill: 'triage', kind: 'triage' }
    }

    function fallbackPrompt(issue, action, mode) {
      const title = String(issue?.title || issue?.number || 'Issue')
      const url = String(issue?.url || '')
      const body = String(issue?.body || '')
      const extra = action.kind === 'map' ? `\n\n地图执行模式：${mode === 'review' ? '检查并报告下一步' : '完整自主推进'}` : ''
      return `$${action.skill}\n\n目标：${title}\nIssue：${url}\n\n${body}${extra}\n\n先读取最新正文、评论、标签、认领、父子与阻塞关系；关联地图仅作背景，不扩大范围。`
    }

    function buildBoardModel(snapshot) {
      const data = snapshot?.value && snapshot.value.ok !== undefined ? snapshot.value : snapshot
      const issues = Array.isArray(data?.issues) ? data.issues : []
      const maps = Array.isArray(data?.maps) ? data.maps : []
      const pulls = Array.isArray(data?.pullRequests)
        ? data.pullRequests
        : issues.filter((issue) => issue?.isPullRequest === true)
      return {
        data: data || {},
        issues: issues.filter((issue) => issue?.isPullRequest !== true && issue?.type !== 'map' && !(issue?.labels || []).some((label) => (typeof label === 'string' ? label : label?.name) === 'wayfinder:map')),
        maps,
        pulls,
        stats: data?.deck?.stats || data?.stats || {},
      }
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

      async function request(binding, text, mode) {
        if (!conversation?.input || typeof conversation.input.requestDraftInitialization !== 'function') {
          throw new Error('DSH 草稿服务不可用')
        }
        return conversation.input.requestDraftInitialization(binding, {
          prompt: String(text || ''),
          whenDraftExists: modeOf(mode),
        })
      }

      return {
        async current(sessionId, text, mode = 'append') {
          const target = bindingOf(sessionId)
          try {
            return { status: await request(target.binding, text, mode), sessionId: String(sessionId) }
          } finally {
            target.release?.()
          }
        },
        async fresh(workspaceId, text, mode = 'append') {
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

    let runtime = null

    function storeSnapshot(store) {
      return store && typeof store.getSnapshot === 'function' ? store.getSnapshot() : undefined
    }

    function useObservable(store) {
      const read = React.useCallback
        ? React.useCallback(() => storeSnapshot(store), [store])
        : () => storeSnapshot(store)
      const subscribe = React.useCallback
        ? React.useCallback((listener) => typeof store?.subscribe === 'function' ? store.subscribe(listener) : () => {}, [store])
        : (listener) => typeof store?.subscribe === 'function' ? store.subscribe(listener) : () => {}
      return React.useSyncExternalStore ? React.useSyncExternalStore(subscribe, read, read) : read()
    }

    function useProject(sessionId) {
      const sessions = runtime?.ctx?.get?.('sessions')
      const workspaces = runtime?.ctx?.get?.('workspaces')
      const sessionState = useObservable(sessions?.list)
      const workspaceState = useObservable(workspaces?.list)
      return resolveProject(sessionId, sessionState, workspaceState)
    }

    function hostCall(method, args) {
      const connection = runtime?.ctx?.get?.('connection')
      if (!connection?.rpc?.call) return Promise.reject(new Error('DSH connection 服务不可用'))
      return connection.rpc.call('/api', 'dsws', {
        method: String(method).replace(/^wf\./, ''),
        payload: args || {},
      }).then((result) => {
        if (result?.ok) return result.value
        throw new Error(result?.error?.message || `请求 ${method} 失败`)
      })
    }

    function useProjectSnapshot(project) {
      const [state, setState] = React.useState({ phase: project.status === 'ready' ? 'loading' : 'unavailable', snapshot: null, error: '' })
      const [revision, setRevision] = React.useState(0)
      React.useEffect(() => {
        if (project.status !== 'ready') {
          setState({ phase: 'unavailable', snapshot: null, error: project.reason })
          return undefined
        }
        let cancelled = false
        setState((previous) => ({ phase: previous.snapshot ? 'ready' : 'loading', snapshot: previous.snapshot, error: '' }))
        hostCall('wf.snapshot', { cwd: project.project.cwd }).then((snapshot) => {
          if (!cancelled) setState({ phase: snapshot?.ok === false ? 'error' : 'ready', snapshot, error: snapshot?.error?.message || '' })
        }).catch((error) => {
          if (!cancelled) setState({ phase: 'error', snapshot: null, error: String(error?.message || error) })
        })
        return () => { cancelled = true }
      }, [project.status, project.project?.workspacePath, revision])
      return [state, () => setRevision((value) => value + 1)]
    }

    function Button({ children, onClick, active, primary, disabled, title }) {
      return React.createElement('button', {
        type: 'button',
        className: 'msd-button' + (primary ? ' primary' : ''),
        'aria-pressed': active ? 'true' : undefined,
        disabled,
        title,
        onClick,
      }, children)
    }

    function Notice({ text }) {
      return text ? React.createElement('div', { className: 'msd-notice', role: 'status' }, text) : null
    }

    function IssueDetail({ sessionId, issue, project, t, onBack }) {
      const [detail, setDetail] = React.useState(issue)
      const [failure, setFailure] = React.useState('')
      const [mode, setMode] = React.useState('append')
      const [mapMode, setMapMode] = React.useState('full')
      const [notice, setNotice] = React.useState('')
      React.useEffect(() => {
        let cancelled = false
        hostCall('wf.issueDetail', { number: Number(issue.key || issue.number), cwd: project.cwd }).then((response) => {
          if (cancelled) return
          const next = response?.issue || response?.value?.issue || response?.value
          if (next && typeof next === 'object') setDetail(next)
        }).catch((error) => { if (!cancelled) setFailure(String(error?.message || error)) })
        return () => { cancelled = true }
      }, [issue.key, project.cwd])
      const action = actionForIssue(detail)
      const createPrompt = async () => {
        const values = {
          project: project.workspacePath,
          url: detail.url || issue.url,
          title: detail.title || issue.title,
          body: detail.body || issue.body || '',
        }
        try {
          const text = await hostCall('contextRequest', { id: action.id, values, language: 'zh' })
          return typeof text === 'string' && text.trim() ? text : fallbackPrompt(detail, action, mapMode)
        } catch {
          return fallbackPrompt(detail, action, mapMode)
        }
      }
      const fill = async (target) => {
        setNotice(t('loading'))
        try {
          const text = await createPrompt()
          const result = target === 'new'
            ? await runtime.draft.fresh(project.workspaceId, text, mode)
            : await runtime.draft.current(sessionId, text, mode)
          setNotice(t(result.status || 'requested'))
        } catch (error) {
          setNotice(`${t('failed')} ${String(error?.message || error)}`)
        }
      }
      const comments = Array.isArray(detail.comments) ? detail.comments : []
      return React.createElement('section', { className: 'msd-detail', 'aria-label': t('detail') },
        React.createElement('div', { className: 'msd-actions' },
          React.createElement(Button, { onClick: onBack }, `← ${t('back')}`),
          React.createElement(Button, { onClick: () => fill('active'), primary: true }, t('currentDraft')),
          React.createElement(Button, { onClick: () => fill('new'), primary: true }, t('newDraft'))),
        React.createElement('div', { className: 'msd-actions' },
          React.createElement('label', { className: 'msd-muted' }, t('draftMode'),
            React.createElement('select', {
              className: 'msd-select',
              value: mode,
              onChange: (event) => setMode(event.target.value),
              style: { marginLeft: 6 },
            },
            DRAFT_MODES.map((value) => React.createElement('option', { key: value, value }, t(value))))),
          action.kind === 'map' ? React.createElement('select', {
            className: 'msd-select',
            value: mapMode,
            onChange: (event) => setMapMode(event.target.value),
            'aria-label': 'map mode',
          },
          React.createElement('option', { value: 'full' }, '完整自主'),
          React.createElement('option', { value: 'review' }, '检查并报告')) : null),
        React.createElement('h3', { className: 'msd-row-title' }, detail.title || issue.title),
        React.createElement('div', { className: 'msd-muted' }, `#${detail.key || detail.number || issue.key} · ${String(detail.state || issue.state || '').toLowerCase() === 'closed' ? t('closed') : t('open')}`),
        React.createElement(Notice, { text: failure || notice }),
        React.createElement('div', { className: 'msd-prose' }, detail.body || issue.body || ''),
        React.createElement('h4', null, `${t('comments')} (${comments.length})`),
        comments.length
          ? React.createElement('ul', { className: 'msd-list' }, comments.map((comment, index) => React.createElement('li', {
            className: 'msd-row',
            key: comment.id || index,
          }, React.createElement('div', { className: 'msd-muted' }, comment.author?.login || comment.author?.name || ''), React.createElement('div', { className: 'msd-prose' }, comment.body || ''))))
          : React.createElement('div', { className: 'msd-muted' }, t('noComments')))
    }

    function DeckPane(props) {
      const { sessionId, t } = props
      const project = useProject(sessionId)
      const [snapshotState, refresh] = useProjectSnapshot(project)
      const [tab, setTab] = React.useState('board')
      const [filter, setFilter] = React.useState('open')
      const [selected, setSelected] = React.useState(null)
      const model = buildBoardModel(snapshotState.snapshot)
      if (project.status !== 'ready') return React.createElement('div', { 'data-msd-root': '', 'data-msd-state': 'unavailable' }, t('noProject'))
      if (selected) return React.createElement('div', { 'data-msd-root': '' }, React.createElement(IssueDetail, {
        sessionId,
        issue: selected,
        project: project.project,
        t,
        onBack: () => setSelected(null),
      }))
      const tabButton = (id, label) => React.createElement(Button, { active: tab === id, onClick: () => setTab(id) }, label)
      let body
      if (snapshotState.phase === 'loading' || snapshotState.phase === 'unavailable') {
        body = React.createElement('div', { className: 'msd-muted' }, t('loading'))
      } else if (snapshotState.phase === 'error') {
        body = React.createElement('div', { role: 'alert' }, snapshotState.error || t('failed'))
      } else if (tab === 'maps') {
        body = model.maps.length
          ? React.createElement('ul', { className: 'msd-list' }, model.maps.map((map) => React.createElement('li', {
            key: map.key || map.number || map.title,
            className: 'msd-row',
          }, React.createElement('button', {
            type: 'button',
            className: 'msd-button',
            onClick: () => setSelected(map),
          }, map.title || `#${map.key || map.number}`), React.createElement('div', { className: 'msd-muted' }, map.body || ''))))
          : React.createElement('div', { className: 'msd-muted' }, t('noMaps'))
      } else if (tab === 'pulls') {
        body = model.pulls.length
          ? React.createElement('ul', { className: 'msd-list' }, model.pulls.map((pull) => React.createElement('li', {
            key: pull.key || pull.number || pull.title,
            className: 'msd-row',
          }, React.createElement('button', {
            type: 'button',
            className: 'msd-button',
            onClick: () => setSelected(pull),
          }, pull.title || `#${pull.key || pull.number}`), React.createElement('div', { className: 'msd-muted' }, pull.mergedAt ? 'merged' : String(pull.state || '').toLowerCase()))))
          : React.createElement('div', { className: 'msd-muted' }, t('noPulls'))
      } else {
        const issues = model.issues.filter((issue) => filter === 'all' || String(issue.state || '').toLowerCase() === filter)
        body = issues.length
          ? React.createElement('ul', { className: 'msd-list' }, issues.map((issue) => React.createElement('li', {
            key: issue.key || issue.number || issue.title,
            className: 'msd-row',
          }, React.createElement('button', {
            type: 'button',
            className: 'msd-button',
            onClick: () => setSelected(issue),
          }, issue.title || `#${issue.key || issue.number}`), React.createElement('div', { className: 'msd-muted' }, `#${issue.key || issue.number} · ${String(issue.state || '').toLowerCase()}`))))
          : React.createElement('div', { className: 'msd-muted' }, t('noIssues'))
      }
      return React.createElement('div', { 'data-msd-root': '' },
        React.createElement('div', { className: 'msd-toolbar' },
          React.createElement('strong', null, project.project.workspacePath || project.project.cwd),
          React.createElement(Button, { onClick: refresh }, t('refresh'))),
        React.createElement('div', { className: 'msd-tabs', role: 'tablist' },
          tabButton('board', t('board')),
          tabButton('maps', t('maps')),
          tabButton('pulls', t('pulls'))),
        tab === 'board' ? React.createElement('div', { className: 'msd-actions' },
          ['open', 'closed', 'all'].map((value) => React.createElement(Button, {
            key: value,
            active: filter === value,
            onClick: () => setFilter(value),
          }, t(value)))) : null,
        React.createElement(Notice, { text: snapshotState.snapshot?.ok === false ? snapshotState.snapshot.error || t('failed') : '' }),
        body)
    }

    function StatusBar(props) {
      const { sessionId, t } = props
      const project = useProject(sessionId)
      const [snapshotState] = useProjectSnapshot(project)
      if (project.status !== 'ready') return React.createElement('div', { className: 'msd-status', 'data-msd-status': 'unavailable' }, t('noProject'))
      const model = buildBoardModel(snapshotState.snapshot)
      const stats = model.stats
      return React.createElement('div', { className: 'msd-status', 'data-msd-status': 'ready' },
        React.createElement('span', null, t('title')),
        React.createElement('span', null, `${t('statusOpen')} ${stats.open ?? model.issues.filter((issue) => String(issue.state).toLowerCase() === 'open').length}`),
        React.createElement('span', null, `${t('statusFrontier')} ${stats.frontier ?? 0}`),
        React.createElement('span', null, `${t('statusClaimed')} ${stats.claimed ?? 0}`),
        React.createElement('span', null, `${t('statusBlocked')} ${stats.blocked ?? 0}`))
    }

    function SettingsPage(props) {
      const { t } = props
      return React.createElement('div', { 'data-msd-root': '', 'data-msd-settings': '' },
        React.createElement('h3', null, t('title')),
        React.createElement('p', { className: 'msd-muted' }, t('settingsHelp')))
    }

    function titleComponent(props) {
      return React.createElement('span', { 'data-msd-title': '' }, props.t('title'))
    }

    function installStyles(ctx) {
      const style = document.createElement('style')
      style.dataset.plugin = PACKAGE_ID
      style.textContent = styles
      document.head.append(style)
      ctx.effect(() => () => style.remove(), `${PACKAGE_ID}: styles`)
    }

    function registerRightTab(ctx, slots) {
      let disposeType = null
      const register = () => {
        const tabs = ctx.get('sidebarRightTabs')
        if (!tabs || typeof tabs.register !== 'function') return false
        disposeType = tabs.register({
          id: TAB_ID,
          kind: TAB_ID,
          title: () => runtime.t('title'),
          priority: 'builtin',
          guide: [{ order: 60, title: () => runtime.t('title') }],
        })
        slots.inject('sidebar.right.pane.tab', () => slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          inject: (sessionId) => ({ sessionId }),
          locale: LOCALE_NS,
        }, DeckPane))
        slots.inject('sidebar.right.pane.tab.title', () => slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: TAB_ID,
          locale: LOCALE_NS,
        }, titleComponent))
        ctx.effect(() => () => {
          if (typeof disposeType === 'function') disposeType()
          disposeType = null
        }, `${PACKAGE_ID}: right tab type`)
        return true
      }
      if (!register() && typeof ctx.inject === 'function') ctx.inject(['sidebarRightTabs'], register)
    }

    const plugin = {
      inject: ['connection', 'slots', 'locale', 'workspaces', 'sessions'],
      apply(ctx) {
        const slots = ctx.get('slots')
        const locale = ctx.locale || ctx.get('locale')
        if (!slots) return
        if (!locale?.register || !locale?.bind) return
        installStyles(ctx)
        ctx.effect(() => locale.register(LOCALE_NS, { zh, en }), `${PACKAGE_ID}: locale`)
        const t = locale.bind(LOCALE_NS)
        runtime = {
          ctx,
          t,
          draft: createDraftPort({
            sessions: ctx.get('sessions'),
            workspaces: ctx.get('workspaces'),
            uiWorkspace: ctx.get('uiWorkspace'),
            conversation: ctx.get('conversation'),
          }),
        }
        slots.inject('conversation.input.dock', () => slots.register({
          name: 'conversation.input.dock',
          id: PACKAGE_ID,
          order: 40,
          locale: LOCALE_NS,
        }, StatusBar))
        slots.inject('settings.plugins.tab', () => slots.register({
          name: 'settings.plugins.tab',
          id: `${PACKAGE_ID}-settings`,
          order: 40,
          label: () => t('title'),
          locale: LOCALE_NS,
        }, SettingsPage))
        slots.inject('settings.section', () => slots.register({
          name: 'settings.section',
          id: `${PACKAGE_ID}-settings-section`,
          order: 18,
          label: () => t('title'),
          locale: LOCALE_NS,
        }, SettingsPage))
        registerRightTab(ctx, slots)
      },
      __test: {
        actionForIssue,
        buildBoardModel,
        createDraftPort,
        fallbackPrompt,
        normalizePath,
        resolveProject,
      },
    }
    return plugin
  },
})
