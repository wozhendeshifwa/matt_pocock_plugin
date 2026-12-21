import { createArt } from './aurora-team.mjs'
import { createEvidence } from './aurora-evidence.mjs'
import { symbols, vocabulary } from './aurora-symbols.mjs'
import { css } from './aurora-style.mjs'

const normalize = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '')
  .replace(/^[A-Za-z]:.*/, path => path.toLowerCase())

export function boardBridge(project, session) {
  const listeners = new Set()
  let current = null
  const update = value => { current = value; listeners.forEach(listener => listener()) }
  return {
    matches(cwd, id) {
      return !!project && normalize(cwd) === normalize(project) && (!session || session === id)
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    snapshot: () => current,
    publish(view) {
      update(view)
      return () => { if (current === view) update(null) }
    },
  }
}

const sections = [
  [['工作台', 'Workspace'], ['home', '项目概览', 'Overview', 'home'], ['team', '智能体协作', 'Participants', 'users'], ['gallery', '16 种形态', '16 forms', 'spark']],
  [['看板', 'Board'], ['list', '任务列表', 'Issues', 'board'], ['maps', '规格地图', 'Maps', 'map'], ['search', '搜索工单', 'Search issues', 'search']],
  [['软件工厂', 'Factory'], ['factory', '执行总览', 'Runs', 'factory'], ['acceptance', '验收中心', 'Acceptance', 'pass'],
    ['timeline', '时间线', 'Timeline', 'clock'], ['experiment', '试验与录屏', 'Experiments & recording', 'play'],
    ['counter', '反例与复盘', 'Counterexamples & review', 'retest']],
  [['代码', 'Code'], ['review', '代码审查', 'Code review', 'code'], ['versionControl', '版本管理', 'Git', 'branch'], ['pr', 'Pull Requests', 'Pull Requests', 'review']],
  [['知识', 'Knowledge'], ['knowledge', '项目知识', 'Project knowledge', 'book']],
  [['技能', 'Skills'], ['skills', '技能库', 'Skills', 'skills']],
  [['系统', 'System'], ['settings', '设置', 'Settings', 'settings'], ['checks', '环境检查', 'Checks', 'check'],
    ['run', '运行状态', 'Run status', 'pulse'], ['status', '宿主功能', 'Host tools', 'panel']],
]
const quick = [
  ['home', '工作台', 'Home', 'home'], ['board', '看板', 'Board', 'board'], ['factory', '工厂', 'Factory', 'factory'],
  ['timeline', '时间线', 'Timeline', 'clock'], ['review', '审查', 'Review', 'code'], ['menu', '全部', 'All', 'modules'],
]
const boardIds = new Set(['list', 'versionControl', 'pr', 'skills', 'checks'])
const pages = new Set(['home', 'timeline', 'review', 'gallery', 'lines', 'maps'])

// This subscription exists only for the visible overview and evidence pages.
// The full editor retains its own optimistic revision guard and draft state.
function useSummary(React, factory, visible, retry) {
  const [data, set] = React.useState({})
  React.useEffect(() => {
    if (!visible || !factory.project) return
    let disposed = false
    set({ loading: true })
    Promise.resolve().then(() => !disposed && factory.port.read()).then(value => {
      if (disposed) return
      if (!value?.projectId || !value.head || !Number.isInteger(value.revision) || !Array.isArray(value.runs)) {
        set({ error: true })
      } else set({ value })
    }, () => { if (!disposed) set({ error: true }) })
    return () => { disposed = true }
  }, [factory.port, factory.project, visible, retry])
  return data
}

export function createAurora(React) {
  const h = React.createElement
  const { icon, mark, control } = symbols(h)
  const { Team, Gallery } = createArt(React)
  const { Meter, Events, Lines } = createEvidence(React)
  function Issues({ rows, t, open, maps = false, available }) {
    const list = maps ? rows.filter(x => x.map) : rows
    return h('section', { className: 'au-issues' },
        h('div', { className: 'au-row' }, icon(maps ? 'map' : 'board'),
        h('h2', null, maps ? t('规格地图', 'Maps') : t('顶层工单', 'Top-level issues')),
        h('button', { className: 'au-link au-end', type: 'button', onClick: () => open('list') },
          t('看板', 'Board'), icon('chevron', 14))),
      !list.length && h('p', null, available ? t('当前快照没有匹配项。', 'No matches in the current snapshot.') :
        t('请在看板核对项目和数据源。', 'Check the project and source on the board.')),
      list.slice(0, maps ? list.length : 5).map(row =>
        h('button', { key: row.id, className: 'au-entry', type: 'button', onClick: () => open('list', row.id) },
          h('small', null, '#' + row.number), h('span', null, row.title, row.parent && h('small', null, ' · ' + row.parent)),
          icon(row.blocked ? 'blocked' : 'chevron', 15))))
  }

  function Aurora({ active, visit, tabs, language, factory, bridge, switchMode }) {
    const t = vocabulary(language)
    const board = React.useSyncExternalStore(bridge.subscribe, bridge.snapshot)
    const [map, pick] = React.useState('')
    const [pinned, pin] = React.useState(false)
    const [paused, pause] = React.useState(false)
    const [mono, setMono] = React.useState(false)
    const [menu, showMenu] = React.useState(false)
    const [retry, request] = React.useState(0)
    const [start, setStart] = React.useState('')
    const [query, search] = React.useState('')
    const shell = React.useRef(null)
    const button = React.useRef(null)
    React.useLayoutEffect(() => {
      const parent = shell.current.parentElement
      const sync = () => {
        const rgb = getComputedStyle(parent).backgroundColor.match(/[0-9.]+/g)?.map(Number)
        const dark = rgb && rgb[3] !== 0 && rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 < 130
        parent.dataset.optics = dark ? 'dark' : 'light'
      }
      sync()
      const observer = new MutationObserver(sync)
      for (let node = parent; node; node = node.parentElement) {
        observer.observe(node, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] })
      }
      const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)')
      media?.addEventListener?.('change', sync)
      return () => {
        observer.disconnect()
        media?.removeEventListener?.('change', sync)
        delete parent.dataset.optics
      }
    }, [])
    const showing = pages.has(active)
    const project = factory.project?.replace(/\\/g, '/').split('/').filter(Boolean).at(-1)
    const showingRuns = showing && !['maps', 'gallery'].includes(active)
    const { value, error, loading } = useSummary(React, factory, showingRuns, retry)
    const runs = value?.runs || []
    const run = runs.find(item => item.map === map) || runs[0]
    const page = menu ? 'menu' : active
    const has = id => tabs.some(tab => tab.id === id)
    const enabled = id => boardIds.has(id) ? !!board?.capabilities?.[id] :
      ['knowledge', 'settings', 'run', 'status', 'sandbox'].includes(id) ? has(id) : true
    const info = { t, run, head: value?.head, open }
    function open(id, target) {
      showMenu(false); search('')
      if (id === 'team') { pin(true); visit('home') }
      else if (id === 'knowledge') visit(id, target)
      else if (id === 'lines') { setStart(target || ''); visit('lines') }
      else if (id === 'factory') visit('factory', showingRuns && !loading && !error ? run : null)
      else if (['acceptance', 'counter', 'experiment'].includes(id)) visit('factory', showingRuns && !loading && !error ? run : null, id)
      else if (id === 'search' || boardIds.has(id)) {
        const moved = board?.visit(id === 'search' ? 'list' : id, target)
        visit('board')
        if (id === 'search' && moved) requestAnimationFrame(() => board.search())
      } else visit(id)
    }
    React.useEffect(() => { showMenu(false); search('') }, [active])
    React.useEffect(() => {
      if (menu) shell.current?.querySelector('.au-menu input')?.focus()
    }, [menu])
    function closeMenu() {
      showMenu(false); search('')
      button.current?.focus()
    }
    const drawTab = ([id, zh, en, symbol]) => {
      const selected = menu || active === 'knowledge' ? id === 'menu' : (['gallery', 'lines'].includes(active) ? 'home' : active === 'maps' ? 'board' : active) === id
      return h('button', { key: id, type: 'button', ref: id === 'menu' ? button : null, role: 'tab', 'aria-selected': selected,
        'data-mattskills-tab': id, 'data-aurora-action': id, className: selected ? 'is-active' : '',
        onClick: () => id === 'menu' ? (menu ? closeMenu() : showMenu(true)) : open(id) }, icon(symbol), t(zh, en))
    }
    function menuPage() {
      const match = s => s.toLowerCase().includes(query.toLowerCase().trim())
      return h('div', { className: 'au-menu' },
        h('div', { className: 'au-row' }, icon('search'),
          h('input', { type: 'search', placeholder: t('搜索功能或顶层工单', 'Find tools or top-level issues'),
            'aria-label': t('搜索功能或顶层工单', 'Find tools or top-level issues'), value: query, onChange: e => search(e.target.value) }),
          control('close', t('关闭', 'Close'), 'close', closeMenu)),
        query.trim() && board?.rows.filter(row => match('#' + row.number + ' ' + row.title)).map(row =>
          h('button', { key: row.id, className: 'au-entry', type: 'button', onClick: () => open('list', row.id) },
            '#' + row.number, h('span', null, row.title))),
        sections.map(([title, ...routes]) => {
          const matches = routes.filter(row => match(title.join(' ') + ' ' + row.join(' ') +
            (row[0] === 'knowledge' ? ' ADR GLOSSARY 术语表 决策记录 领域文档' : '')))
          return matches.length ? h('section', { key: title[1] }, h('h3', null, t(...title)),
            h('div', { className: 'au-links' }, matches.map(([id, zh, en, symbol]) =>
              h('button', { key: id, type: 'button', 'data-aurora-route': id, onClick: () => open(id), disabled: !enabled(id),
                title: enabled(id) ? undefined : t('当前宿主或项目不可用', 'Unavailable here') }, icon(symbol), t(zh, en))))) : null
        }),
        h('div', { className: 'au-actions' },
          has('sandbox') && h('button', { type: 'button', className: 'au-ghost', 'data-mattskills-tab': 'sandbox',
            onClick: () => open('sandbox') }, icon('panel'), t('沙箱任务', 'Sandbox tasks')),
          h('button', { type: 'button', className: 'au-ghost', 'data-aurora-action': 'classic', onClick: switchMode },
            icon('restart'), t('切回经典版', 'Classic view'))),
        h('small', { className: 'au-foot' }, 'Aurora 2.0 · ', factory.host === 'dsh' ? 'DSH' : 'Codex', ' · ', factory.buildId))
    }

    function content() {
      const issues = h(Issues, { t, rows: board?.rows || [], available: board?.available, maps: page === 'maps', open })
      if (menu) return menuPage()
      if (page === 'gallery') return h(Gallery, { t, paused, pause, mono, setMono, close: () => open('home') })
      if (page === 'maps') return issues
      const label = run?.paused ? t('运行已暂停', 'Run paused') : run ? t.label(run.status) :
        error ? t('运行记录暂不可用', 'Cannot read runs') : loading ? t('正在读取记录', 'Loading') : t('暂无运行记录', 'No run history')
      const status = h('div', { className: 'au-kicker', 'data-state': run?.status },
        icon(t.icon(run?.status), 15), label,
        run && h('time', { title: run.events.at(-1)?.at }, ' · ', t.time(run.events.at(-1)?.at)),
        runs.length > 1 && h('select', { value: run.map, 'aria-label': t('工作台地图', 'Workspace map'),
          onChange: e => { pick(e.target.value); pin(false); setStart('') } },
          runs.map(x => h('option', { key: x.map, value: x.map }, '#' + x.map))),
        runs.length === 1 && h('span', null, '#' + run.map))
      const action = (id, text, shape, primary) => h('button', { type: 'button', className: primary ? 'au-primary' : 'au-ghost',
        onClick: () => open(id), disabled: !enabled(id) }, icon(shape, 16), text)
      const warning = (error || !factory.project) && h('p', { role: 'status' },
        t('暂时无法核对项目运行，请刷新或检查宿主连接。', 'Unable to verify runs. Refresh or check the host.'))
      if (page === 'review') return h(React.Fragment, null, status,
        h('h1', null, t('代码审查', 'Code review')), warning,
        h('p', null, t('按版本查看工厂回执。代码差异与 PR 由当前仓库提供。', 'Evidence by version. Open Git or PRs for repository changes.')),
        h('div', { className: 'au-actions' }, action('versionControl', t('版本管理', 'Git'), 'branch', true),
          action('pr', 'Pull Requests', 'review'),
          has('knowledge') && h('button', { type: 'button', className: 'au-ghost',
            onClick: () => open('knowledge', { page: 'reviews', map: run?.map }) }, icon('book'), t('领域文档审查', 'Domain review'))),
        h(Events, { ...info, review: true, key: run?.map }))
      if (page === 'timeline') return h(React.Fragment, null, status, warning,
        run && h('h1', null, run.title), h(Events, { ...info, key: run?.map }))
      if (page === 'lines') return h(React.Fragment, null, status, warning,
        run && h(Lines, { ...info, key: run.map, start }),
        h('button', { type: 'button', className: 'au-link', onClick: () => open('home') }, icon('left'), t('返回工作台', 'Home')))
      const title = run?.title || board?.repo || project || t('项目未绑定', 'No project')
      const summary = run?.paused ? t('保留上次进度，可查看历史回执与待复验条件。', 'Inspect earlier receipts and pending checks.') :
        run ? (language === 'en' ? run.nextEn : run.next)?.[0] :
          board?.available ? t('从看板选择工单，或在工厂查看已有运行。', 'Pick an issue or inspect factory runs.') :
            t('正在核对项目与工单来源。', 'Checking the project and issue source.')
      return h(React.Fragment, null,
        h('div', { className: 'au-story' }, status, h('h1', { title }, title),
          warning || (summary && h('p', { title: summary }, summary)),
          h('div', { className: 'au-actions' },
            run ? action('lines', t('查看线路', 'Dependencies'), 'route', true) : action('board', t('打开看板', 'Open board'), 'board', true),
            action('review', t('代码审查', 'Code review'), 'code'),
            has('knowledge') && action('knowledge', t('项目知识', 'Knowledge'), 'book'))),
        h(Team, { t, run, paused, pause, mono, pinned, pin, gallery: () => open('gallery') }),
        run && h(Meter, info),
        has('knowledge') && h('button', { type: 'button', className: 'au-entry',
          onClick: () => open('knowledge', { page: 'changes' }) }, icon('book'),
          h('span', null, t('查看领域文档变更', 'Review document changes')), icon('chevron', 15)),
        run && h(Events, { ...info, compact: true, key: run.map }),
        issues)
    }
    return h('div', { ref: shell, className: 'au' + (menu || showing ? ' au-fill' : ''), onKeyDown: e => {
      if (e.key === 'Escape' && menu) { e.stopPropagation(); closeMenu() }
    } },
      h('style', null, css),
      h('div', { className: 'au-head' },
        h('button', { className: 'au-brand', type: 'button', title: factory.project, onClick: () => open('home') },
          mark(), h('b', null, project || t('项目未绑定', 'Unbound'))),
        h('span', { className: 'au-version', title: factory.buildId }, 'Aurora 2.0'),
        control('refresh', t('刷新运行记录', 'Refresh runs'), 'refresh', () => request(i => i + 1),
          { disabled: loading, hidden: !showing || menu || active === 'gallery' || active === 'maps' }),
        has('knowledge') && active === 'board' && board?.selected && !menu &&
          control('related', t('相关术语与决策', 'Related terms and decisions'), 'book',
            () => open('knowledge', { issue: board.selected })),
        control('search', t('搜索工单', 'Search issues'), 'search', () => open('search')),
        control('settings', t('设置', 'Settings'), 'settings', () => open('settings'), { disabled: !has('settings') })),
      h('div', { className: 'au-tabs', role: 'tablist', 'aria-label': t('主导航', 'Navigation') }, quick.map(drawTab)),
      (menu || showing) && h('div', { key: page, className: 'au-screen', 'data-aurora-view': page, role: 'tabpanel' }, content()))
  }

  // Keep the existing dock usable on hosts with an unexpected graphics or
  // rendering failure. This boundary does not retry a read, draft or mutation.
  // Some hosts expose only the function component API at registration time.
  if (typeof React.Component !== 'function') return Aurora
  return class AuroraBoundary extends React.Component {
    state = { failed: false }
    static getDerivedStateFromError() { return { failed: true } }
    render() {
      return this.state.failed ? h('button', { type: 'button', onClick: this.props.switchMode },
        this.props.language === 'en' ? 'Aurora unavailable · Open classic view' : 'Aurora 显示异常，打开经典版') :
        h(Aurora, this.props)
    }
  }
}
