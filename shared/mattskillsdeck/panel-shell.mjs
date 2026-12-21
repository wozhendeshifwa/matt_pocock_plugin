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
    const [active, setActive] = React.useState('board')
    const [selection, setSelection] = React.useState(null)
    React.useEffect(() => {
      if (!factory?.navigation) return
      let sequence = 0
      const unsubscribe = factory.navigation.subscribe(async request => {
        const path = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '')
          .replace(/^[A-Za-z]:.*/, text => text.toLowerCase())
        if (!request.project || path(request.project) !== path(factory.project)) throw Error('项目不匹配，请刷新。')
        if(request.overview) {
          const {overview}=await factory.port.read('overview:'+request.repository)
          if(!overview||overview.repo.toLowerCase()!==request.repository.toLowerCase())throw Error('无法核实看板数据')
          return overview
        }
        const token = ++sequence
        const { number, repository, acceptance, origin } = request
        const { lookup } = await factory.port.read('board:' + repository + ':' + number)
        if (token !== sequence || !request.current()) return
        const target = lookup?.target
        if(lookup?.status && target?.number===number && (lookup.status.readOnly || request.isMap!==(target.kind==='map') ||
            request.parent!==undefined && request.parent!==target.parent)){
          const status={...lookup.status,readOnly:true,lines:['关系冲突或数据不完整，仅供查阅',...lookup.status.lines]}
          setSelection({target,status,map:String(number),project:factory.project,acceptance:true,origin})
          setActive('factory')
          return
        }
        if (target?.number !== number || request.isMap !== (target.kind === 'map') ||
            (request.parent !== undefined && request.parent !== target.parent))
          throw Error('工单角色或父关系不一致，请刷新。')
        setSelection({ ...lookup, map:String(number), project:factory.project, acceptance, origin })
        setActive('factory')
      })
      return () => { sequence++; unsubscribe() }
    }, [factory?.navigation, factory?.project, factory?.port])
    React.useEffect(() => {
      if (active === 'board' && selection?.project === factory?.project && selection?.origin?.isConnected)
        selection.origin.focus({preventScroll:true})
    }, [active, selection, factory?.project])
    return React.createElement('div', { className: 'mattskills-shell' },
      tabs.length > 1
        ? React.createElement('div', { className: 'mattskills-tabs', role: 'tablist' },
            tabs.map(tab => React.createElement('button', {
              key: tab.id,
              type: 'button',
              role: 'tab',
              'data-mattskills-tab': tab.id,
              'aria-selected': active === tab.id,
              className: active === tab.id ? 'is-active' : '',
              onClick: () => setActive(tab.id),
            }, tab.label)))
        : null,
      tabs.map(tab => React.createElement('div', {
        key: tab.id,
        className: 'mattskills-tabpanel',
        'data-mattskills-panel': tab.id,
        hidden: active !== tab.id,
      }, [
        typeof renderTabExtras === 'function'
          ? React.createElement(React.Fragment, { key: `${tab.id}-extras` }, renderTabExtras(tab.id, language))
          : null,
        tab.id === 'factory'
          ? React.createElement(tab.component, {
              key: factory.project || 'unbound', host: factory.host, port: factory.port,
              buildId: factory.buildId, active: active === tab.id, language,
              selection: selection?.project === factory.project ? selection : null,
            })
          : React.createElement(tab.component, { key: 'panel', ...panelProps }),
      ]))
    )
  }
}
