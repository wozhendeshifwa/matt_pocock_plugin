window.__ModuleLoader__.load({
  id: __MATTSKILLSDECK_PACKAGE_ID__,
  factory(require) {
    const React = require('react')
    const PACKAGE_ID = __MATTSKILLSDECK_PACKAGE_ID__
    const TAB_ID = PACKAGE_ID + '-tab'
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
      previous: '上一页',
      next: '下一页',
      page: '页',
      showClosed: '展开已关闭',
      hideClosed: '收起已关闭',
      childIssues: '子 Issue',
      specProgress: '规格子票',
      destination: '目的地',
      decisions: '决策',
      fog: '迷雾',
      tickets: '任务票',
      noTickets: '没有任务票。',
      level: '层',
      blockedBy: '阻塞',
      parent: '父票',
      loadMoreComments: '加载更多评论',
      skills: '技能',
      git: '版本管理',
      settings: '设置',
      preview: '预览待执行操作',
      confirm: '确认执行',
      noPreview: '尚未选择写操作。',
      writeSuccess: '写操作已完成。',
      writeFailed: '写操作未确认；未自动重试。',
      comment: '评论',
      issueTitle: '标题',
      labels: '标签（逗号分隔）',
      assignee: '认领人',
      parentNumber: '父票编号',
      dependencyNumber: '依赖票编号',
      createIssue: '新建 Issue',
      body: '正文',
      saveBody: '保存正文',
      addLabel: '添加标签',
      removeLabel: '移除标签',
      assign: '认领',
      saveTitle: '保存标题',
      closeIssue: '关闭 Issue',
      reopenIssue: '重开 Issue',
      setParent: '设置父票',
      removeParent: '移除父票',
      addDependency: '添加依赖',
      removeDependency: '移除依赖',
      statusRefresh: '读取状态',
      diff: '差异统计',
      log: '提交历史',
      branches: '分支',
      stage: '暂存',
      unstage: '取消暂存',
      commit: '提交',
      fetch: '获取远端',
      pull: '拉取',
      push: '推送',
      paths: '路径（逗号分隔）',
      message: '提交信息',
      localBranch: '本地分支',
      remoteBranch: '远端分支',
      saveSettings: '保存设置',
      backend: '任务源',
      layout: '布局',
      skillLoaded: '已读取技能正文',
      settingsHelp: '设置按当前 DSH profile 隔离；外部写操作必须先预览并确认。',
      updateNotes: '更新由 DSH 插件管理器完成；此本地构建不会自动发布或自更新。',
      logsNotice: '日志：可查看 DSH profile diagnostics；首版不提供独立第三方日志页。',
      globalPanelDeferred: '全局面板：首版延后；必须显式选择 Workspace，不能冒充当前项目。',
      markdownPreview: 'Markdown 后端仅预览，首版不加载看板。',
      gitlabUnverified: 'GitLab 后端尚未完成稳定验收。',
      otherUnsupported: 'Other 后端不加载项目看板。',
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
      previous: 'Previous',
      next: 'Next',
      page: 'Page',
      showClosed: 'Show closed',
      hideClosed: 'Hide closed',
      childIssues: 'Child Issues',
      specProgress: 'Spec sub-issues',
      destination: 'Destination',
      decisions: 'Decisions',
      fog: 'Fog',
      tickets: 'Tickets',
      noTickets: 'No tickets.',
      level: 'Level',
      blockedBy: 'Blocked by',
      parent: 'Parent',
      loadMoreComments: 'Load more comments',
      skills: 'Skills',
      git: 'Version control',
      settings: 'Settings',
      preview: 'Preview pending operation',
      confirm: 'Confirm',
      noPreview: 'No write operation selected.',
      writeSuccess: 'Write completed.',
      writeFailed: 'Write outcome is unconfirmed; it was not retried automatically.',
      comment: 'Comment',
      issueTitle: 'Title',
      labels: 'Labels (comma separated)',
      assignee: 'Assignee',
      parentNumber: 'Parent issue number',
      dependencyNumber: 'Dependency issue number',
      createIssue: 'Create Issue',
      body: 'Body',
      saveBody: 'Save body',
      addLabel: 'Add label',
      removeLabel: 'Remove label',
      assign: 'Assign',
      saveTitle: 'Save title',
      closeIssue: 'Close issue',
      reopenIssue: 'Reopen issue',
      setParent: 'Set parent',
      removeParent: 'Remove parent',
      addDependency: 'Add dependency',
      removeDependency: 'Remove dependency',
      statusRefresh: 'Read status',
      diff: 'Diff summary',
      log: 'Commit history',
      branches: 'Branches',
      stage: 'Stage',
      unstage: 'Unstage',
      commit: 'Commit',
      fetch: 'Fetch',
      pull: 'Pull',
      push: 'Push',
      paths: 'Paths (comma separated)',
      message: 'Commit message',
      localBranch: 'Local branch',
      remoteBranch: 'Remote branch',
      saveSettings: 'Save settings',
      backend: 'Tracker',
      layout: 'Layout',
      skillLoaded: 'Skill instructions loaded',
      settingsHelp: 'Settings are isolated by DSH profile; external writes require preview and confirmation.',
      updateNotes: 'Updates are managed by DSH Plugin Manager; this local build does not publish or self-update.',
      logsNotice: 'Logs: use DSH profile diagnostics; v1 does not expose a separate third-party log page.',
      globalPanelDeferred: 'Global panel: deferred in v1; choose a Workspace explicitly instead of implying a current project.',
      markdownPreview: 'Markdown is preview-only; v1 does not load the board.',
      gitlabUnverified: 'GitLab has not passed stable acceptance.',
      otherUnsupported: 'Other does not load the project board.',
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
      .msd-input, .msd-textarea {
        border: 1px solid var(--dsw-border-default, currentColor);
        border-radius: 7px;
        background: var(--dsw-surface-secondary, transparent);
        color: inherit;
        font: inherit;
        min-width: 0;
        padding: 6px 8px;
        width: 100%;
      }
      .msd-textarea { min-height: 72px; resize: vertical; }
      .msd-form { display: grid; gap: 7px; min-width: 0; }
      .msd-write { border: 1px solid var(--dsw-border-default, currentColor); border-radius: 9px; padding: 9px; }
      .msd-danger { border-color: var(--dsw-danger, #c8402a); color: var(--dsw-danger, #c8402a); }
      .msd-preview { font-family: ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 11px; }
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

    function issueListState(allIssues, filter, showClosed, page, pageSize = 20) {
      const issueByKey = new Map(allIssues.map((issue) => [String(issue.key || issue.number), issue]))
      const topLevel = allIssues.filter((issue) => !issue.parentKey || !issueByKey.has(String(issue.parentKey)))
      const children = new Map()
      for (const issue of allIssues) {
        const parent = String(issue.parentKey || '')
        if (!parent) continue
        if (!children.has(parent)) children.set(parent, [])
        children.get(parent).push(issue)
      }
      const isSpec = (issue) => {
        const labels = Array.isArray(issue?.labels) ? issue.labels : []
        return labels.some((label) => (typeof label === 'string' ? label : label?.name) === 'spec')
      }
      const openChildren = (issue) => (children.get(String(issue.key || issue.number)) || [])
        .some((child) => String(child.state || '').toLowerCase() === 'open')
      const open = topLevel.filter((issue) => String(issue.state || '').toLowerCase() === 'open' || (isSpec(issue) && openChildren(issue)))
      const closed = topLevel.filter((issue) => String(issue.state || '').toLowerCase() === 'closed' && !(isSpec(issue) && openChildren(issue)))
      const visibleSet = filter === 'open' ? open : filter === 'closed' ? closed : [...open, ...(showClosed ? closed : [])]
      const pageCount = Math.max(1, Math.ceil(visibleSet.length / pageSize))
      const boundedPage = Math.min(Math.max(Number(page) || 0, 0), pageCount - 1)
      const specProgress = new Map(topLevel.filter(isSpec).map((issue) => {
        const childIssues = children.get(String(issue.key || issue.number)) || []
        return [String(issue.key || issue.number), {
          closed: childIssues.filter((child) => String(child.state || '').toLowerCase() === 'closed').length,
          total: childIssues.length,
        }]
      }))
      return {
        closedCount: closed.length,
        childCounts: new Map(topLevel.map((issue) => [String(issue.key || issue.number), (children.get(String(issue.key || issue.number)) || []).length])),
        specProgress,
        page: boundedPage,
        pageCount,
        visible: visibleSet.slice(boundedPage * pageSize, (boundedPage + 1) * pageSize),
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

    let runtime = null

    function storeSnapshot(store) {
      return store && typeof store.getSnapshot === 'function' ? store.getSnapshot() : undefined
    }

    function useObservable(store) {
      const read = React.useCallback(() => storeSnapshot(store), [store])
      const subscribe = React.useCallback(
        (listener) => typeof store?.subscribe === 'function' ? store.subscribe(listener) : () => {},
        [store],
      )
      return React.useSyncExternalStore(subscribe, read, read)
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

    const snapshotStores = new Map()

    function createSnapshotStore() {
      let state = { phase: 'loading', snapshot: null, error: '' }
      let inFlight = null
      const listeners = new Set()
      const publish = (next) => {
        state = next
        for (const listener of listeners) listener()
      }
      return {
        getSnapshot: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        load(project, force = false) {
          if (project.status !== 'ready') {
            publish({ phase: 'unavailable', snapshot: null, error: project.reason || '' })
            return Promise.resolve()
          }
          if (!force && (state.phase === 'ready' || state.phase === 'error')) return Promise.resolve()
          if (inFlight) return inFlight
          publish({ phase: 'loading', snapshot: state.snapshot, error: '' })
          inFlight = hostCall('wf.snapshot', { cwd: project.project.cwd }).then((snapshot) => {
            publish({
              phase: snapshot?.ok === false ? 'error' : 'ready',
              snapshot,
              error: snapshot?.error?.message || '',
            })
            return snapshot
          }).catch((error) => {
            publish({ phase: 'error', snapshot: null, error: String(error?.message || error) })
            return null
          }).finally(() => {
            inFlight = null
          })
          return inFlight
        },
      }
    }

    function snapshotStoreFor(project) {
      const key = project.status === 'ready'
        ? `${normalizePath(project.project.workspacePath)}|${normalizePath(project.project.cwd)}`
        : `unavailable:${project.reason || ''}`
      let store = snapshotStores.get(key)
      if (!store) {
        store = createSnapshotStore()
        snapshotStores.set(key, store)
      }
      return store
    }

    function useProjectSnapshot(project) {
      const store = snapshotStoreFor(project)
      const state = useObservable(store)
      React.useEffect(() => {
        store.load(project).catch(() => {})
      }, [store, project.status, project.project?.workspacePath, project.project?.cwd])
      return [state, () => store.load(project, true)]
    }

    function Button({ children, onClick, active, primary, disabled, title, danger }) {
      return React.createElement('button', {
        type: 'button',
        className: 'msd-button' + (primary ? ' primary' : '') + (danger ? ' msd-danger' : ''),
        'aria-pressed': active ? 'true' : undefined,
        disabled,
        title,
        onClick,
      }, children)
    }

    function Notice({ text }) {
      return text ? React.createElement('div', { className: 'msd-notice', role: 'status' }, text) : null
    }

    async function executeConfirmedWrite(preview, call) {
      if (!preview?.plan || !preview?.confirmation?.id) throw new Error('write preview is incomplete')
      return call('writeConfirm', {
        plan: preview.plan,
        confirmationId: preview.confirmation.id,
      })
    }

    function WriteAction({ operation, input, label, t, onDone, danger }) {
      const [pending, setPending] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState('')
      const inputKey = JSON.stringify(input)
      React.useEffect(() => {
        setPending(null)
        setNotice('')
      }, [operation, inputKey])
      const preview = async () => {
        setBusy(true)
        setPending(null)
        setNotice('')
        try {
          setPending(await hostCall('writeRequest', { operation, input }))
        } catch (error) {
          setNotice(`${t('writeFailed')} ${String(error?.message || error)}`)
        } finally {
          setBusy(false)
        }
      }
      const confirm = async () => {
        if (!pending?.plan || !pending?.confirmation?.id) return
        setBusy(true)
        try {
          await executeConfirmedWrite(pending, hostCall)
          setPending(null)
          setNotice(t('writeSuccess'))
          onDone?.()
        } catch (error) {
          setNotice(`${t('writeFailed')} ${String(error?.message || error)}`)
        } finally {
          setBusy(false)
        }
      }
      return React.createElement('div', { className: 'msd-write' },
        React.createElement('div', { className: 'msd-actions' },
          React.createElement(Button, {
            onClick: preview,
            disabled: busy,
            primary: true,
            danger,
            title: danger ? 'Destructive operation' : undefined,
          }, label),
          pending ? React.createElement(Button, { onClick: confirm, disabled: busy, primary: true, danger }, t('confirm')) : null,
          pending ? React.createElement(Button, { onClick: () => setPending(null), disabled: busy }, t('back')) : null),
        pending ? React.createElement('div', { className: 'msd-preview', 'data-msd-write-preview': '' },
          [
            `${pending.plan.operation} · ${pending.plan.category}${pending.plan.destructive ? ' · destructive' : ''}`,
            `project: ${pending.preview?.projectRoot || ''}`,
            `expires: ${pending.confirmation?.expiresAt || ''}`,
            pending.preview?.argv?.join(' ') || '',
          ].join('\n')) : null,
        React.createElement(Notice, { text: notice }))
    }

    function IssueWriteControls({ issue, project, repo, t, onDone }) {
      const [comment, setComment] = React.useState('')
      const [label, setLabel] = React.useState('')
      const [assignee, setAssignee] = React.useState('')
      const [title, setTitle] = React.useState(issue.title || '')
      const [body, setBody] = React.useState(issue.body || '')
      const [parent, setParent] = React.useState('')
      const [dependency, setDependency] = React.useState('')
      const number = Number(issue.key || issue.number)
      const root = { projectRoot: project.cwd, repo, issue: number }
      const field = (value, onChange, name, placeholder, multiline) => React.createElement(multiline ? 'textarea' : 'input', {
        className: multiline ? 'msd-textarea' : 'msd-input',
        value,
        name,
        placeholder,
        onChange: (event) => onChange(event.target.value),
        'aria-label': placeholder,
      })
      return React.createElement('div', { className: 'msd-write' },
        React.createElement('h4', null, t('comment')),
        field(comment, setComment, 'comment', t('comment'), true),
        comment.trim() ? React.createElement(WriteAction, {
          operation: 'issue.comment',
          input: { ...root, body: comment },
          label: t('comment'),
          t,
          onDone,
        }) : null,
        React.createElement('h4', null, t('labels')),
        field(label, setLabel, 'label', t('labels')),
        label.trim() ? React.createElement(React.Fragment, null,
          React.createElement(WriteAction, {
            operation: 'issue.labels.add',
            input: { ...root, labels: label.split(',').map(value => value.trim()).filter(Boolean) },
            label: t('addLabel'),
            t,
            onDone,
          }),
          React.createElement(WriteAction, {
            operation: 'issue.labels.remove',
            input: { ...root, labels: label.split(',').map(value => value.trim()).filter(Boolean) },
            label: t('removeLabel'),
            t,
            onDone,
          })) : null,
        React.createElement('h4', null, t('assignee')),
        field(assignee, setAssignee, 'assignee', t('assignee')),
        assignee.trim() ? React.createElement(WriteAction, {
          operation: 'issue.assign',
          input: { ...root, assignees: [assignee] },
          label: t('assign'),
          t,
          onDone,
        }) : null,
        React.createElement('h4', null, t('issueTitle')),
        field(title, setTitle, 'title', t('issueTitle')),
        title.trim() && title !== issue.title ? React.createElement(WriteAction, {
          operation: 'issue.edit',
          input: { ...root, title },
          label: t('saveTitle'),
          t,
          onDone,
        }) : null,
        React.createElement('h4', null, t('body')),
        field(body, setBody, 'body', t('body'), true),
        body.trim() && body !== issue.body ? React.createElement(WriteAction, {
          operation: 'issue.edit',
          input: { ...root, body },
          label: t('saveBody'),
          t,
          onDone,
        }) : null,
        React.createElement('div', { className: 'msd-actions' },
          React.createElement(WriteAction, {
            operation: issue.state === 'closed' ? 'issue.reopen' : 'issue.close',
            input: root,
            label: issue.state === 'closed' ? t('reopenIssue') : t('closeIssue'),
            t,
            onDone,
            danger: issue.state !== 'closed',
          })),
        React.createElement('h4', null, t('parentNumber')),
        field(parent, setParent, 'parent', t('parentNumber')),
        parent.trim() || issue.parentKey ? React.createElement(React.Fragment, null,
          React.createElement(WriteAction, {
            operation: issue.parentKey ? 'issue.parent.remove' : 'issue.parent',
            input: issue.parentKey ? root : { ...root, parent: Number(parent) },
            label: issue.parentKey ? t('removeParent') : t('setParent'),
            t,
            onDone,
          })) : null,
        parent.trim() && issue.parentKey ? React.createElement(WriteAction, {
          operation: 'issue.parent',
          input: { ...root, parent: Number(parent) },
          label: t('setParent'),
          t,
          onDone,
        }) : null,
        React.createElement('h4', null, t('dependencyNumber')),
        field(dependency, setDependency, 'dependency', t('dependencyNumber')),
        dependency.trim() ? React.createElement(React.Fragment, null,
          React.createElement(WriteAction, {
            operation: 'issue.dependency.add',
            input: {
              ...root,
              blockedIssue: number,
              blockerIssue: Number(dependency),
            },
            label: t('addDependency'),
            t,
            onDone,
          }),
          React.createElement(WriteAction, {
            operation: 'issue.dependency.remove',
            input: { ...root, blockedIssue: number, blockerIssue: Number(dependency) },
            label: t('removeDependency'),
            t,
            onDone,
          })) : null)
    }

    function NewIssuePanel({ project, repo, t, onDone }) {
      const [title, setTitle] = React.useState('')
      const [body, setBody] = React.useState('')
      return React.createElement('div', { className: 'msd-write' },
        React.createElement('h4', null, t('createIssue')),
        React.createElement('input', {
          className: 'msd-input',
          value: title,
          placeholder: t('issueTitle'),
          'aria-label': t('issueTitle'),
          onChange: (event) => setTitle(event.target.value),
        }),
        React.createElement('textarea', {
          className: 'msd-textarea',
          value: body,
          placeholder: t('body'),
          'aria-label': t('body'),
          onChange: (event) => setBody(event.target.value),
        }),
        title.trim() && body.trim() ? React.createElement(WriteAction, {
          operation: 'issue.create',
          input: { projectRoot: project.cwd, repo, title, body },
          label: t('createIssue'),
          t,
          onDone,
        }) : null)
    }

    function GitPanel({ project, t }) {
      const [readAction, setReadAction] = React.useState('status')
      const [output, setOutput] = React.useState('')
      const [paths, setPaths] = React.useState('')
      const [message, setMessage] = React.useState('')
      const [localBranch, setLocalBranch] = React.useState('')
      const [remoteBranch, setRemoteBranch] = React.useState('')
      const root = { projectRoot: project.cwd }
      const read = async (action) => {
        setReadAction(action)
        setOutput(t('loading'))
        try {
          const result = await hostCall('gitRead', { cwd: project.cwd, action })
          setOutput(result?.text || '')
        } catch (error) {
          setOutput(String(error?.message || error))
        }
      }
      const pathList = paths.split(',').map(value => value.trim()).filter(Boolean)
      return React.createElement('div', { className: 'msd-write' },
        React.createElement('div', { className: 'msd-actions' },
          ['status', 'diff', 'log', 'branches'].map((action) => React.createElement(Button, {
            key: action,
            active: readAction === action,
            onClick: () => read(action),
          }, t(action === 'status' ? 'statusRefresh' : action)))),
        output ? React.createElement('pre', { className: 'msd-preview', 'data-msd-git-output': readAction }, output) : null,
        React.createElement('input', {
          className: 'msd-input',
          value: paths,
          placeholder: t('paths'),
          'aria-label': t('paths'),
          onChange: (event) => setPaths(event.target.value),
        }),
        pathList.length ? React.createElement(React.Fragment, null,
          React.createElement(WriteAction, { operation: 'git.stage', input: { ...root, paths: pathList }, label: t('stage'), t }),
          React.createElement(WriteAction, { operation: 'git.unstage', input: { ...root, paths: pathList }, label: t('unstage'), t })) : null,
        React.createElement('textarea', {
          className: 'msd-textarea',
          value: message,
          placeholder: t('message'),
          'aria-label': t('message'),
          onChange: (event) => setMessage(event.target.value),
        }),
        message.trim() ? React.createElement(WriteAction, { operation: 'git.commit', input: { ...root, message }, label: t('commit'), t }) : null,
        React.createElement('div', { className: 'msd-actions' },
          React.createElement(WriteAction, { operation: 'git.fetch', input: root, label: t('fetch'), t }),
          React.createElement(WriteAction, { operation: 'git.pull', input: root, label: t('pull'), t })),
        React.createElement('input', {
          className: 'msd-input',
          value: localBranch,
          placeholder: t('localBranch'),
          'aria-label': t('localBranch'),
          onChange: (event) => setLocalBranch(event.target.value),
        }),
        React.createElement('input', {
          className: 'msd-input',
          value: remoteBranch,
          placeholder: t('remoteBranch'),
          'aria-label': t('remoteBranch'),
          onChange: (event) => setRemoteBranch(event.target.value),
        }),
        localBranch.trim() ? React.createElement(WriteAction, {
          operation: 'git.push',
          input: { ...root, localBranch, remoteBranch: remoteBranch || localBranch },
          label: t('push'),
          t,
        }) : React.createElement('div', { className: 'msd-muted' }, 'Enter an explicit local branch before push'))
    }

    function SkillsPage({ sessionId, t }) {
      const [state, setState] = React.useState({ items: [], missing: [], complete: false, loading: true, error: '' })
      const [selected, setSelected] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      React.useEffect(() => {
        let cancelled = false
        hostCall('skillsList', {}).then((result) => {
          if (!cancelled) setState({
            items: result?.candidates || [],
            missing: result?.missing || [],
            complete: result?.complete === true,
            loading: false,
            error: '',
          })
        }).catch((error) => {
          if (!cancelled) setState({ items: [], missing: [], complete: false, loading: false, error: String(error?.message || error) })
        })
        return () => { cancelled = true }
      }, [])
      const load = async (item) => {
        setNotice(t('loading'))
        try {
          const result = await hostCall('skillsGet', { name: item.name })
          setSelected(result)
          setNotice(t('skillLoaded'))
        } catch (error) {
          setNotice(String(error?.message || error))
        }
      }
      const draft = async (item) => {
        try {
          const result = await runtime.draft.current(sessionId, `$${item.name}`, 'append')
          setNotice(t(result.status || 'requested'))
        } catch (error) {
          setNotice(String(error?.message || error))
        }
      }
      return React.createElement('div', { className: 'msd-write' },
        React.createElement('h3', null, t('skills')),
        state.loading ? React.createElement('div', { className: 'msd-muted' }, t('loading')) : null,
        state.error ? React.createElement('div', { role: 'alert' }, state.error) : null,
        React.createElement('div', { className: 'msd-muted' }, `complete=${state.complete} · ${state.items.length}/31${state.missing?.length ? ` · missing: ${state.missing.join(', ')}` : ''}`),
        state.items.length ? React.createElement('ul', { className: 'msd-list' }, state.items.map((item) => React.createElement('li', {
          className: 'msd-row',
          key: item.name,
        }, React.createElement('div', { className: 'msd-row-title' }, item.name), React.createElement('div', { className: 'msd-muted' }, `${item.description || ''} · ${item.source || ''}`), React.createElement('div', { className: 'msd-actions' },
          React.createElement(Button, { onClick: () => load(item) }, t('detail')),
          React.createElement(Button, { onClick: () => draft(item) }, t('currentDraft')))))) : null,
        React.createElement(Notice, { text: notice }),
        selected ? React.createElement(React.Fragment, null,
          React.createElement('h4', null, selected.name),
          React.createElement('pre', { className: 'msd-preview' }, selected.content || '')) : null)
    }

    function DraftActions({ sessionId, workspaceId, issue, project, t }) {
      const [mode, setMode] = React.useState('append')
      const [mapMode, setMapMode] = React.useState('autonomous')
      const [notice, setNotice] = React.useState('')
      const isMap = issue?.type === 'map' || (issue?.labels || []).some((label) => (typeof label === 'string' ? label : label?.name) === 'wayfinder:map')
      const fill = async (target) => {
        setNotice(t('loading'))
        try {
          const request = await hostCall('issueAction', {
            issue,
            url: issue.url || '',
            cwd: project.cwd,
            mode: mapMode,
          })
          if (!request || typeof request.text !== 'string' || !request.text.trim()) {
            throw new Error('Host 未返回可用的动作提示词')
          }
          const result = target === 'new'
            ? await runtime.draft.prepareNewSessionDraft(workspaceId, request.text, mode)
            : await runtime.draft.current(sessionId, request.text, mode)
          setNotice(t(result.status || 'requested'))
        } catch (error) {
          setNotice(`${t('failed')} ${String(error?.message || error)}`)
        }
      }
      return React.createElement(React.Fragment, null,
        React.createElement('div', { className: 'msd-actions' },
          React.createElement(Button, { onClick: () => fill('active'), primary: true }, t('currentDraft')),
          React.createElement(Button, { onClick: () => fill('new'), primary: true }, t('newDraft'))),
        React.createElement('div', { className: 'msd-actions' },
          React.createElement('label', { className: 'msd-muted' }, t('draftMode'),
            React.createElement('select', {
              className: 'msd-select',
              value: mode,
              onChange: (event) => setMode(event.target.value),
              style: { marginLeft: 6 },
            }, DRAFT_MODES.map((value) => React.createElement('option', { key: value, value }, t(value))))),
          isMap ? React.createElement('select', {
            className: 'msd-select',
            value: mapMode,
            onChange: (event) => setMapMode(event.target.value),
            'aria-label': 'map mode',
          },
          React.createElement('option', { value: 'autonomous' }, '完整自主'),
          React.createElement('option', { value: 'interactive' }, '检查并报告')) : null),
        React.createElement(Notice, { text: notice }))
    }

    function IssueDetail({ sessionId, issue, project, repo, t, onBack, onSelect, onChanged }) {
      const [detail, setDetail] = React.useState(issue)
      const [failure, setFailure] = React.useState('')
      const [comments, setComments] = React.useState([])
      const [commentPage, setCommentPage] = React.useState(1)
      const [hasMoreComments, setHasMoreComments] = React.useState(false)
      const [detailRevision, setDetailRevision] = React.useState(0)
      React.useEffect(() => {
        let cancelled = false
        hostCall('wf.issueDetail', {
          number: Number(issue.key || issue.number),
          cwd: project.cwd,
          isPullRequest: issue.isPullRequest === true,
        }).then((response) => {
          if (cancelled) return
          const next = response?.issue || response?.value?.issue || response?.value
          if (next && typeof next === 'object') {
            setDetail(next)
            const first = Array.isArray(next.comments) ? next.comments : []
            setComments(first.slice(0, 20))
            setHasMoreComments(first.length >= 20)
            setCommentPage(1)
          }
        }).catch((error) => { if (!cancelled) setFailure(String(error?.message || error)) })
        return () => { cancelled = true }
      }, [issue.key, project.cwd, detailRevision])
      const changed = () => {
        setDetailRevision((value) => value + 1)
        onChanged?.()
      }
      const loadComments = async () => {
        try {
          const nextPage = commentPage + 1
          const response = await hostCall('issueComments', {
            number: Number(detail.key || detail.number || issue.key),
            cwd: project.cwd,
            page: nextPage,
            pageSize: 20,
          })
          const additions = Array.isArray(response?.comments) ? response.comments : []
          setComments((current) => [...current, ...additions])
          setCommentPage(nextPage)
          setHasMoreComments(response?.hasMore === true)
        } catch (error) {
          setFailure(String(error?.message || error))
        }
      }
      const labels = Array.isArray(detail.labels) ? detail.labels : []
      const assignees = Array.isArray(detail.assignees) ? detail.assignees : []
      const blockedBy = Array.isArray(detail.blockedBy) ? detail.blockedBy : []
      const subIssues = Array.isArray(detail.subIssues) ? detail.subIssues : []
      const isPull = detail.isPullRequest === true || issue.isPullRequest === true
      return React.createElement('section', { className: 'msd-detail', 'aria-label': t('detail') },
        React.createElement('div', { className: 'msd-actions' },
          React.createElement(Button, { onClick: onBack }, `← ${t('back')}`)),
        isPull ? null : React.createElement(DraftActions, {
          sessionId,
          workspaceId: project.workspaceId,
          issue: detail,
          project,
          t,
        }),
        React.createElement('h3', { className: 'msd-row-title' }, detail.title || issue.title),
        React.createElement('div', { className: 'msd-muted' }, `#${detail.key || detail.number || issue.key} · ${String(detail.state || issue.state || '').toLowerCase() === 'closed' ? t('closed') : t('open')}`),
        labels.length ? React.createElement('div', { className: 'msd-muted' }, labels.map((label) => typeof label === 'string' ? label : label?.name).filter(Boolean).join(' · ')) : null,
        assignees.length ? React.createElement('div', { className: 'msd-muted' }, assignees.map((actor) => actor.login || actor.name).filter(Boolean).join(', ')) : null,
        detail.parentKey ? React.createElement('div', { className: 'msd-muted' }, `${t('parent')} #${detail.parentKey}`) : null,
        blockedBy.length ? React.createElement('div', { className: 'msd-muted' }, `${t('blockedBy')}: ${blockedBy.map((item) => `#${item.key}`).join(', ')}`) : null,
        React.createElement(Notice, { text: failure }),
        isPull ? null : React.createElement(IssueWriteControls, {
          issue: detail,
          project,
          repo,
          t,
          onDone: changed,
        }),
        React.createElement('div', { className: 'msd-prose' }, detail.body || issue.body || ''),
        subIssues.length ? React.createElement(React.Fragment, null,
          React.createElement('h4', null, `${t('childIssues')} (${subIssues.length})`),
          React.createElement('ul', { className: 'msd-list' }, subIssues.map((child) => React.createElement('li', {
            className: 'msd-row',
            key: child.key,
          }, onSelect ? React.createElement('button', {
            type: 'button',
            className: 'msd-button',
            onClick: () => onSelect(child),
          }, `#${child.key} ${child.title}`) : `#${child.key} ${child.title}`)))) : null,
        React.createElement('h4', null, `${t('comments')} (${comments.length})`),
        comments.length
          ? React.createElement('ul', { className: 'msd-list' }, comments.map((comment, index) => React.createElement('li', {
            className: 'msd-row',
            key: comment.id || index,
          }, React.createElement('div', { className: 'msd-muted' }, comment.author?.login || comment.author?.name || ''), React.createElement('div', { className: 'msd-prose' }, comment.body || ''))))
          : React.createElement('div', { className: 'msd-muted' }, t('noComments')),
        hasMoreComments ? React.createElement(Button, { onClick: loadComments }, t('loadMoreComments')) : null)
    }

    function MapView({ sessionId, map, project, t, onBack, onSelect }) {
      const grouping = map.grouping || { levels: [], frontier: 0, claimed: 0, blocked: 0, total: Array.isArray(map.tickets) ? map.tickets.length : 0 }
      const byKey = new Map((map.tickets || []).map((ticket) => [String(ticket.key), ticket]))
      return React.createElement('section', { className: 'msd-detail', 'aria-label': map.title || t('maps') },
        React.createElement('div', { className: 'msd-actions' },
          React.createElement(Button, { onClick: onBack }, `← ${t('back')}`)),
        React.createElement(DraftActions, {
          sessionId,
          workspaceId: project.workspaceId,
          issue: map,
          project,
          t,
        }),
        React.createElement('h3', { className: 'msd-row-title' }, map.title || `#${map.key}`),
        React.createElement('div', { className: 'msd-muted' }, `${t('statusOpen')} ${grouping.open ?? 0} · ${t('statusFrontier')} ${grouping.frontier ?? 0} · ${t('statusClaimed')} ${grouping.claimed ?? 0} · ${t('statusBlocked')} ${grouping.blocked ?? 0}`),
        map.destination ? React.createElement(React.Fragment, null, React.createElement('h4', null, t('destination')), React.createElement('div', { className: 'msd-prose' }, map.destination)) : null,
        map.decisions?.length ? React.createElement(React.Fragment, null,
          React.createElement('h4', null, t('decisions')),
          React.createElement('ul', { className: 'msd-list' }, map.decisions.map((decision) => React.createElement('li', { className: 'msd-row', key: decision.url || decision.title }, decision.url ? React.createElement('a', { href: decision.url }, decision.title) : decision.title, React.createElement('div', { className: 'msd-muted' }, decision.gist || ''))))) : null,
        React.createElement('h4', null, t('tickets')),
        grouping.levels?.length ? grouping.levels.map((level) => React.createElement('section', { className: 'msd-row', key: level.level },
          React.createElement('div', { className: 'msd-row-title' }, `${t('level')} ${level.level + 1} · ${level.frontier} ${t('statusFrontier')} · ${level.blocked} ${t('statusBlocked')}`),
          React.createElement('ul', { className: 'msd-list' }, level.numbers.map((number) => {
            const ticket = byKey.get(String(number))
            if (!ticket) return null
            return React.createElement('li', { key: number }, React.createElement('button', {
              type: 'button',
              className: 'msd-button',
              onClick: () => onSelect(ticket),
            }, `#${ticket.key} ${ticket.title}`), React.createElement('div', { className: 'msd-muted' }, `${String(ticket.state).toLowerCase()}${ticket.assignees?.length ? ` · ${t('statusClaimed')}` : ''}${ticket.blockedBy?.length ? ` · ${t('blockedBy')} ${ticket.blockedBy.map((item) => `#${item.key}`).join(', ')}` : ''}`))
          })))) : React.createElement('div', { className: 'msd-muted' }, t('noTickets')),
        map.fog?.length ? React.createElement(React.Fragment, null, React.createElement('h4', null, t('fog')), React.createElement('ul', null, map.fog.map((item, index) => React.createElement('li', { key: index }, item)))) : null)
    }

    function tabNeedsSnapshot(id) {
      return id === 'board' || id === 'maps' || id === 'pulls'
    }

    function DeckPane(props) {
      const { sessionId, t } = props
      const project = useProject(sessionId)
      const [snapshotState, refresh] = useProjectSnapshot(project)
      const [tab, setTab] = React.useState('board')
      const [filter, setFilter] = React.useState('open')
      const [page, setPage] = React.useState(0)
      const [showClosed, setShowClosed] = React.useState(false)
      const [selected, setSelected] = React.useState(null)
      const model = buildBoardModel(snapshotState.snapshot)
      React.useEffect(() => { setPage(0) }, [tab, filter, showClosed])
      if (project.status !== 'ready') return React.createElement('div', { 'data-msd-root': '', 'data-msd-state': 'unavailable' }, t('noProject'))
      if (selected) {
        const View = selected.type === 'map' ? MapView : IssueDetail
        return React.createElement('div', { 'data-msd-root': '' }, React.createElement(View, {
          sessionId,
          issue: selected,
          map: selected,
          project: project.project,
          repo: model.data.repo || '',
          t,
          onBack: () => setSelected(null),
          onSelect: setSelected,
          onChanged: refresh,
        }))
      }
      const tabButton = (id, label) => React.createElement(Button, { active: tab === id, onClick: () => setTab(id) }, label)
      let body
      if (tab === 'skills') {
        body = React.createElement(SkillsPage, { sessionId, t })
      } else if (tab === 'git') {
        body = React.createElement(GitPanel, { project: project.project, t })
      } else if (snapshotState.phase === 'loading' || snapshotState.phase === 'unavailable') {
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
        const issueList = issueListState(model.issues, filter, showClosed, page)
        body = React.createElement(React.Fragment, null,
          filter === 'all' && issueList.closedCount ? React.createElement(Button, {
            onClick: () => setShowClosed((value) => !value),
          }, showClosed ? t('hideClosed') : `${t('showClosed')} (${issueList.closedCount})`) : null,
          issueList.visible.length
            ? React.createElement('ul', { className: 'msd-list' }, issueList.visible.map((issue) => {
              const issueKey = String(issue.key || issue.number)
              const childCount = issueList.childCounts.get(String(issue.key || issue.number)) || 0
              const specProgress = issueList.specProgress.get(issueKey)
              return React.createElement('li', {
                key: issue.key || issue.number || issue.title,
                className: 'msd-row',
              }, React.createElement('button', {
                type: 'button',
                className: 'msd-button',
                onClick: () => setSelected(issue),
              }, issue.title || `#${issue.key || issue.number}`), React.createElement('div', { className: 'msd-muted' }, `#${issue.key || issue.number} · ${String(issue.state || '').toLowerCase()}${childCount ? ` · ${t('childIssues')} ${childCount}` : ''}${specProgress ? ` · ${t('specProgress')} ${specProgress.closed}/${specProgress.total}` : ''}`))
            }))
            : React.createElement('div', { className: 'msd-muted' }, t('noIssues')),
          issueList.pageCount > 1 ? React.createElement('div', { className: 'msd-actions' },
            React.createElement(Button, { disabled: page === 0, onClick: () => setPage((value) => Math.max(0, value - 1)) }, t('previous')),
            React.createElement('span', { className: 'msd-muted' }, `${t('page')} ${issueList.page + 1}/${issueList.pageCount}`),
            React.createElement(Button, { disabled: issueList.page + 1 >= issueList.pageCount, onClick: () => setPage((value) => Math.min(issueList.pageCount - 1, value + 1)) }, t('next'))) : null)
      }
      return React.createElement('div', { 'data-msd-root': '' },
        React.createElement('div', { className: 'msd-toolbar' },
          React.createElement('strong', null, project.project.workspacePath || project.project.cwd),
          React.createElement(Button, { onClick: refresh }, t('refresh'))),
        React.createElement('div', { className: 'msd-tabs', role: 'tablist' },
          tabButton('board', t('board')),
          tabButton('maps', t('maps')),
          tabButton('pulls', t('pulls')),
          tabButton('skills', t('skills')),
          tabButton('git', t('git'))),
        tab === 'board' ? React.createElement('div', { className: 'msd-actions' },
          ['open', 'closed', 'all'].map((value) => React.createElement(Button, {
            key: value,
            active: filter === value,
            onClick: () => setFilter(value),
          }, t(value))),
          React.createElement(Button, { onClick: refresh }, t('refresh'))) : null,
        React.createElement(Notice, { text: tabNeedsSnapshot(tab) && snapshotState.snapshot?.ok === false ? snapshotState.snapshot.error || t('failed') : '' }),
        tab === 'board' ? React.createElement(NewIssuePanel, {
          project: project.project,
          repo: model.data.repo || '',
          t,
          onDone: refresh,
        }) : null,
        body)
    }

    function StatusBar(props) {
      const { sessionId, t } = props
      const project = useProject(sessionId)
      const [snapshotState] = useProjectSnapshot(project)
      if (project.status !== 'ready') return React.createElement('div', { className: 'msd-status', 'data-msd-status': 'unavailable' }, t('noProject'))
      if (snapshotState.phase === 'loading' || snapshotState.phase === 'unavailable') {
        return React.createElement('div', { className: 'msd-status', 'data-msd-status': 'loading' }, t('loading'))
      }
      if (snapshotState.phase === 'error') {
        return React.createElement('div', { className: 'msd-status', 'data-msd-status': 'error' }, snapshotState.error || t('failed'))
      }
      const model = buildBoardModel(snapshotState.snapshot)
      const stats = model.stats
      return React.createElement('div', { className: 'msd-status', 'data-msd-status': 'ready' },
        React.createElement('span', null, t('issueTitle')),
        React.createElement('span', null, `${t('statusOpen')} ${stats.open ?? model.issues.filter((issue) => String(issue.state).toLowerCase() === 'open').length}`),
        React.createElement('span', null, `${t('statusFrontier')} ${stats.frontier ?? 0}`),
        React.createElement('span', null, `${t('statusClaimed')} ${stats.claimed ?? 0}`),
        React.createElement('span', null, `${t('statusBlocked')} ${stats.blocked ?? 0}`))
    }

    function SettingsPage(props) {
      const { t } = props
      const [state, setState] = React.useState({ loading: true, status: null, settings: {}, skills: null, error: '' })
      const [backend, setBackend] = React.useState('github')
      const [layout, setLayout] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const load = async () => {
        try {
          const [status, settings, skills] = await Promise.all([
            hostCall('status', {}),
            hostCall('settingsGet', {}),
            hostCall('skillsList', {}),
          ])
          setState({ loading: false, status, settings, skills, error: '' })
          setBackend(settings?.backend || 'github')
          setLayout(settings?.layout || '')
        } catch (error) {
          setState({ loading: false, status: null, settings: {}, skills: null, error: String(error?.message || error) })
        }
      }
      React.useEffect(() => { void load() }, [])
      const save = async () => {
        try {
          const patch = settingsPatch(backend, layout)
          await hostCall('settingsUpdate', { patch })
          setNotice(t('writeSuccess'))
          await load()
        } catch (error) {
          setNotice(String(error?.message || error))
        }
      }
      const refreshSkills = async () => {
        try {
          await hostCall('refreshSkills', {})
          setNotice(t('writeSuccess'))
          await load()
        } catch (error) {
          setNotice(String(error?.message || error))
        }
      }
      return React.createElement('div', { 'data-msd-root': '', 'data-msd-settings': '' },
        React.createElement('h3', null, t('title')),
        React.createElement('p', { className: 'msd-muted' }, t('settingsHelp')),
        state.loading ? React.createElement('div', { className: 'msd-muted' }, t('loading')) : null,
        state.error ? React.createElement('div', { role: 'alert' }, state.error) : null,
        state.status ? React.createElement('div', { className: 'msd-write' },
          React.createElement('div', { className: 'msd-row-title' }, `${t('backend')}: ${state.settings.backend || 'github'}`),
          React.createElement('div', { className: 'msd-muted' }, `data: ${state.status.data?.status || 'unknown'} · ${state.status.data?.backend || ''}`),
          React.createElement('div', { className: 'msd-muted' }, `${state.status.data?.storageLabel || ''} · ${state.status.data?.auditLabel || ''} · ${state.status.data?.logLabel || ''}`),
          state.status.data?.warning ? React.createElement('div', { className: 'msd-muted' }, state.status.data.warning) : null,
          React.createElement('div', { className: 'msd-muted' }, `skills: ${state.skills?.candidates?.length || 0}/31 · complete=${state.skills?.complete === true}`),
          state.skills?.missing?.length ? React.createElement('div', { className: 'msd-muted' }, `missing skills: ${state.skills.missing.join(', ')}`) : null,
          React.createElement('div', { className: 'msd-muted' }, `plugin: ${state.status.update?.status || 'unknown'}${state.status.update?.version ? ` ${state.status.update.version}` : ''}`),
          state.status.update?.error ? React.createElement('div', { className: 'msd-muted' }, state.status.update.error) : null,
          React.createElement('div', { className: 'msd-muted' }, t('updateNotes')),
          React.createElement('div', { className: 'msd-muted' }, t('logsNotice')),
          React.createElement('div', { className: 'msd-muted' }, t('globalPanelDeferred')),
          React.createElement('label', { className: 'msd-muted' }, t('backend'),
            React.createElement('select', {
              className: 'msd-select',
              value: backend,
              onChange: (event) => setBackend(event.target.value),
              style: { marginLeft: 6 },
            },
            React.createElement('option', { value: 'github' }, 'GitHub'),
            React.createElement('option', { value: 'markdown' }, 'Markdown · preview'),
            React.createElement('option', { value: 'gitlab' }, 'GitLab · unverified'),
            React.createElement('option', { value: 'other' }, 'Other'))),
          React.createElement('input', {
            className: 'msd-input',
            value: layout,
            placeholder: t('layout'),
            'aria-label': t('layout'),
            onChange: (event) => setLayout(event.target.value),
          }),
          React.createElement('div', { className: 'msd-actions' },
            React.createElement(Button, { onClick: save, primary: true }, t('saveSettings')),
            React.createElement(Button, { onClick: refreshSkills }, t('skills'))),
          backend === 'markdown' ? React.createElement('div', { className: 'msd-muted' }, t('markdownPreview')) : null,
          backend === 'gitlab' ? React.createElement('div', { className: 'msd-muted' }, t('gitlabUnverified')) : null,
          backend === 'other' ? React.createElement('div', { className: 'msd-muted' }, t('otherUnsupported')) : null,
          React.createElement(Notice, { text: notice }),
          React.createElement('div', { className: 'msd-muted' }, 'Recovery is managed by DSH; secrets and absolute paths are not shown here.')) : null)
    }

    function settingsPatch(backend, layout) {
      return { backend, layout: String(layout || '').trim() }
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
          guide: [{ id: TAB_ID, order: 60, title: () => runtime.t('title') }],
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
      inject: ['connection', 'slots', 'locale', 'workspaces', 'sessions', 'uiWorkspace', 'conversation'],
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
        buildBoardModel,
        createDraftPort,
        issueListState,
        executeConfirmedWrite,
        normalizePath,
        resolveProject,
        settingsPatch,
        snapshotStoreFor,
        tabNeedsSnapshot,
      },
    }
    return plugin
  },
})
