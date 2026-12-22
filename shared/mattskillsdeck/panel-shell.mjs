export const DEFAULT_PANEL_LABELS = Object.freeze({
  board: '看板',
  settings: '设置',
  status: '状态',
  run: '运行',
})

export const PANEL_SHELL_STYLE_ID = 'mattskills-panel-shell-style'

export const PANEL_SHELL_CSS = `
.mattskills-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
}

.mattskills-tabs {
  flex-wrap:wrap;
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}

.mattskills-tabs button {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  padding: 4px 10px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.mattskills-tabs button:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.mattskills-tabs button.is-active {
  border-color: var(--dsw-alias-border-l2);
  background: var(--dsw-alias-interactive-bg-active);
  color: var(--dsw-alias-label-primary);
}

.mattskills-tabs button:focus-visible {
  outline: 2px solid var(--dsw-alias-focus-ring);
  outline-offset: 2px;
}

.mattskills-tabpanel {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}

.mattskills-tabpanel[hidden] {
  display: none;
}

.mattskills-note {
  margin: 8px 10px 0;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.5;
}
`

export function installPanelShellStyle(documentObject) {
  if (!documentObject?.head || documentObject.getElementById?.(PANEL_SHELL_STYLE_ID)) return () => {}
  const style = documentObject.createElement('style')
  style.id = PANEL_SHELL_STYLE_ID
  style.textContent = PANEL_SHELL_CSS
  documentObject.head.appendChild(style)
  return () => {
    if (style.parentNode) style.parentNode.removeChild(style)
  }
}

export function createPanelShell(React) {
  return function PanelShell({
    Panel,
    Settings,
    Status,
    Run,
    factory,
    panelProps,
    locale,
    labels = DEFAULT_PANEL_LABELS,
    renderTabExtras,
  }) {
    const language = React.useSyncExternalStore(
      listener => locale?.subscribe?.(listener) ?? (() => {}),
      () => locale?.getSnapshot?.().active ?? 'zh',
    )
    const tabs = [{ id: 'board', label: labels.board, component: Panel }]
    if (factory) tabs.push({ id: 'factory', label: language === 'en' ? 'Factory' : '工厂', component: factory.component })
    const [knowledgeRequest, setKnowledgeRequest] = React.useState(null)
    const hasKnowledge = !!factory?.Knowledge && typeof factory.port?.knowledge === 'function'
    if (hasKnowledge) tabs.push({ id: 'knowledge', label: language === 'en' ? 'Knowledge' : '项目知识', component: factory.Knowledge })
    if (panelProps.sandboxTasks) {
      tabs.push({
        id: 'sandbox',
        label: language === 'en' ? 'Sandbox tasks' : '沙箱任务',
        component: panelProps.sandboxTasks.component,
      })
    }
    if (Settings) tabs.push({ id: 'settings', label: labels.settings ?? DEFAULT_PANEL_LABELS.settings, component: Settings })
    if (Status) tabs.push({ id: 'status', label: labels.status, component: Status })
    if (Run) tabs.push({ id: 'run', label: labels.run, component: Run })
    const [classic, setClassic] = React.useState(true)
    const [active, activate] = React.useState('board')
    const session = panelProps.sessionId || panelProps.session?.id
    const bridge = React.useMemo(() => factory?.boardBridge?.(factory.project, session),
      [factory?.boardBridge, factory?.project, session])
    const [section, setSection] = React.useState(null)
    const returnFocus = React.useRef(null)
    const serial = React.useRef(0)
    const [transition, show] = React.useState(null)
    const [navigationError, report] = React.useState('')
    const en = language === 'en'
    function setActive(next) {
      serial.current++
      show(null)
      report('')
      activate(next)
    }
    React.useLayoutEffect(() => {
      returnFocus.current = null
      show(null)
      return () => { serial.current++ }
    }, [factory?.project, factory?.port, session])
    // Keep the real view mounted (drafts), but hidden and inactive until verified.
    async function enter(number, title, verify) {
      const id = ++serial.current
      const view = { number, title, retry: () => enter(number, title, verify) }
      report('')
      show(view)
      activate('factory')
      try {
        const commit = await verify()
        if (id !== serial.current) return
        commit()
        show(null)
      } catch {
        if (id === serial.current) show({ ...view, failed: true })
      }
    }
    const switchMode = () => {
      setActive(classic ? 'home' : tabs.some(tab => tab.id === active) ? active : 'board')
      setClassic(!classic)
    }
    const [selection, setSelection] = React.useState(null)
    React.useEffect(() => {
      if (!factory?.navigation) return
      const unsubscribe = factory.navigation.subscribe(async request => {
        const path = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '')
          .replace(/^[A-Za-z]:.*/, text => text.toLowerCase())
        if (!request.project || path(request.project) !== path(factory.project)) throw Error('项目不匹配，请刷新。')
        if (request.intake) return factory.port.intake()
        if(request.overview) {
          const {overview}=await factory.port.read('overview:'+request.repository)
          if(!overview||overview.repo.toLowerCase()!==request.repository.toLowerCase())throw Error('无法核实看板数据')
          return overview
        }
        const { number, repository, acceptance, origin } = request
        returnFocus.current = origin
        return enter(number, request.title, async () => {
          const { lookup } = await factory.port.read('board:' + repository + ':' + number)
          if (!request.current() || lookup?.target?.kind === 'unknown') throw Error()
          return () => {
            const target = lookup?.target
            setSection(null)
            if(lookup?.status && target?.number===number && (lookup.status.readOnly || request.isMap!==(target.kind==='map') ||
                request.parent!==undefined && request.parent!==target.parent)){
              const status={...lookup.status,readOnly:true,lines:['关系冲突或数据不完整，仅供查阅',...lookup.status.lines]}
              setSelection({target,status,map:String(number),project:factory.project,acceptance:true,origin})
              return
            }
            if (target?.number !== number || request.isMap !== (target.kind === 'map') ||
                (request.parent !== undefined && request.parent !== target.parent))
              throw Error('工单角色或父关系不一致，请刷新。')
            setSelection({ ...lookup, map:String(number), project:factory.project, acceptance, origin })
          }
        })
      })
      return unsubscribe
    }, [factory?.navigation, factory?.project, factory?.port, session, language])
    React.useEffect(() => {
      if (active === 'board' && returnFocus.current?.isConnected) {
        returnFocus.current.focus({preventScroll:true})
        returnFocus.current = null
      }
    }, [active, selection, factory?.project])
    const visit = (next, target, tool) => {
      if (next === 'knowledge') setKnowledgeRequest({ ...target, project: factory.project, session })
      if (next === 'factory') {
        if (!target && tool && (active !== 'factory' || transition)) {
          report(language === 'en' ? 'Select a run in Factory first.' : '请先在工厂选择运行，再打开对应工具。')
          return
        }
        if (target) {
          const { kind, number, parent } = target.target
          return enter(number, target.title, async () => {
            const result = await factory.port.read('lookup:' + kind + ':' + number + ':' + (parent ?? 0))
            const current = result.runs.find(item => item.runId === target.runId)
            if (!current || current.map !== target.map || current.target.kind !== kind ||
                current.target.number !== number || current.target.parent !== parent) throw Error()
            return () => {
              setSelection({ ...result.lookup, map: current.map, project: factory.project, acceptance: tool === 'acceptance' })
              setSection(tool ? { id: tool } : null)
            }
          })
        }
        setSection(tool ? { id: tool } : null)
      }
      setActive(next)
    }
    return React.createElement('div', { className: 'mattskills-shell', 'data-aurora': !classic ? '2.0' : undefined },
      navigationError && React.createElement('div', {role:'alert'}, navigationError),
      !classic && factory?.Aurora ? React.createElement(factory.Aurora, {
        key: JSON.stringify([factory.project, session]), active, visit, tabs, language, factory, bridge, switchMode,
      }) : null,
      classic && tabs.length > 1
        ? React.createElement('div', { className: 'mattskills-tabs', role: 'tablist' },
            tabs.map(tab => React.createElement('button', {
              key: tab.id,
              type: 'button',
              role: 'tab',
              'data-mattskills-tab': tab.id,
              'aria-selected': active === tab.id,
              className: active === tab.id ? 'is-active' : '',
              onClick: () => setActive(tab.id),
            }, tab.label)),
            factory?.Aurora ? React.createElement('button', {
              type: 'button', 'data-aurora-action': 'aurora', onClick: switchMode,
            }, 'Aurora 2.0') : null)
        : null,
      transition && React.createElement('section', {
        'data-factory-loading': '', style: { padding: 16, overflowWrap: 'anywhere' },
      },
        React.createElement('strong', null, (en ? 'Factory · #' : '软件工厂 · #') + transition.number),
        React.createElement('div', {style:{marginBlock:8}}, transition.title || ''),
        transition.failed
          ? React.createElement('div', {role:'alert'},
              en ? 'Cannot verify the target. Check network, access and issue relationships.' : '无法核实目标，请检查网络、权限和工单关系。',
              React.createElement('button', {type:'button',onClick:transition.retry}, en ? 'Retry' : '重试'))
          : React.createElement('div', {role:'status'},
              en ? 'Checking target…' : '正在核对工单和运行状态…',
              React.createElement('progress', {style:{display:'block',width:'100%',marginBlock:12}})),
        React.createElement('button', {type:'button',onClick:()=>setActive('board')}, en ? 'Back to board' : '返回看板')),
      tabs.map(tab => React.createElement('div', {
        key: tab.id,
        className: 'mattskills-tabpanel',
        'data-mattskills-panel': tab.id,
        hidden: active !== tab.id || !!transition, inert: transition ? true : undefined,
      }, [
        typeof renderTabExtras === 'function'
          ? React.createElement(React.Fragment, { key: `${tab.id}-extras` }, renderTabExtras(tab.id, language))
          : null,
        tab.id === 'knowledge'
          ? React.createElement(tab.component, {
              key: JSON.stringify([factory.project, session]), factory, language, active: active === tab.id,
              request: knowledgeRequest && knowledgeRequest.project === factory.project && knowledgeRequest.session === session ? knowledgeRequest : null,
              bridge, visit,
            })
          : tab.id === 'factory'
          ? React.createElement(tab.component, {
              key: factory.project || 'unbound', host: factory.host, port: factory.port,
              buildId: factory.buildId, active: !transition && active === tab.id, language,
              openKnowledge: hasKnowledge ? map => visit('knowledge', { page: 'reviews', map }) : undefined,
              sectionRequest: section,
              selection: selection?.project === factory.project ? selection : null,
            })
          : React.createElement(tab.component, { key: 'panel', ...panelProps, ...(tab.id === 'board' ? { aurora: bridge } : {}) }),
      ]))
    )
  }
}
