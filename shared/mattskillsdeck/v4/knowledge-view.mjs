import { maintenanceView } from './knowledge-maintenance.mjs'
import { matchesText, mentioned } from './knowledge-actions.mjs'
import { reviewViews } from './knowledge-review.mjs'
import { knowledgeCSS } from './knowledge-style.mjs'

const labels = { terms: ['术语表', 'Terms'], adrs: ['决策记录', 'Decisions'],
  changes: ['变更', 'Changes'], reviews: ['审查', 'Reviews'] }
const states = { accepted: ['已采纳', 'Accepted'], deprecated: ['已弃用', 'Deprecated'],
  superseded: ['已被取代', 'Superseded'], proposed: ['提议中', 'Proposed'],
  rejected: ['已否决', 'Rejected'], unknown: ['未标明', 'Unspecified'] }
const none = () => null
const empty = () => () => {}
const issueData = board => board?.knowledgeRows?.() || []
const defaultPage = { page: 'terms', query: '', status: '', id: '', map: '', issue: '' }

const rowsOf = (list, check) => Array.isArray(list) && list.every(row => row && check(row))
function validResponse(value, resource) {
  if (!value || (value.warnings && !rowsOf(value.warnings, message => typeof message === 'string'))) return false
  if (resource === 'reviews') {
    return Number.isInteger(value.revision) && typeof value.head === 'string' &&
      rowsOf(value.maps, m => m.map != null && typeof m.title === 'string') &&
      rowsOf(value.reviews, r => typeof r.proof === 'string' && typeof r.head === 'string' &&
        ['updated','unchanged','missing'].includes(r.finding))
  }
  if (typeof value.revision !== 'string' || !value.revision) return false
  if (resource === 'changes') return typeof value.basis === 'string' && rowsOf(value.changes, c =>
    typeof c.file === 'string' && rowsOf(c.lines, line => typeof line.text === 'string'))
  const valid = item => typeof item.id === 'string' && typeof item.file === 'string' && Array.isArray(item.related)
  return rowsOf(value.terms, x => valid(x) && typeof x.name === 'string' && typeof x.definition === 'string' && Array.isArray(x.avoid)) &&
    rowsOf(value.adrs, x => valid(x) && typeof x.title === 'string' && typeof x.body === 'string' && Object.hasOwn(states, x.status))
}

function useResource(React, port, resource, refresh, active) {
  const [state, set] = React.useState({})
  React.useEffect(() => {
    if (!active) { set({}); return }
    let ignore = false
    set({ loading: true })
    Promise.resolve().then(() => port.knowledge(resource)).then(value => {
      if (!validResponse(value, resource)) throw Error()
      if (!ignore) set({ data: value, resource, refresh, port })
    }).catch(() => { if (!ignore) set({ error: true, resource, refresh, port }) })
    return () => { ignore = true }
  }, [active, resource, refresh, port])
  return state.resource === resource && state.refresh === refresh && state.port === port ? state : { loading: true }
}

export function createKnowledgeView(React) {
  const h = React.createElement
  const { Reviews, Changes, Paging } = reviewViews(React)
  const Maintenance = maintenanceView(React)
  const button = (label, click, className, extra) =>
    h('button', { type: 'button', className, onClick: click, ...extra }, label)
  const caption = doc => doc.number ? 'ADR-' + doc.number + ' · ' + doc.title : doc.name || doc.title
  const chip = (label, tone) => h('span', { className: 'dk-chip', 'data-tone': tone }, label)

  function Documents({ t, view, move, jump, data, setDraftFor, board, visit, hasDraft }) {
    const { page, query, status, issue, id } = view
    const all = [...data.terms, ...data.adrs]
    const byId = new Map(all.map(item => [item.id, item]))
    const issues = React.useMemo(() => issueData(board), [board])
    const selected = issues.find(row => row.id === issue)
    const adr = page === 'adrs'
    const rows = data[page].filter(item => (!issue || selected && mentioned(item, selected)) &&
      (!adr || !status || item.status === status) && matchesText(item, query))
    // Sort filtered copies before pagination. Explicit jumps still pin their target.
    if (adr) rows.sort((a, b) => Number(b.number || -1) - Number(a.number || -1) ||
      (b.date || '').localeCompare(a.date || ''))
    const [fault, signal] = React.useState('')
    const count = adr ? t(' 份决策', ' decisions') : t(' 个术语', ' terms')
    function detail(item) {
      const related = item.related.map(key => byId.get(key)).filter(Boolean)
      const links = issues.filter(row => mentioned(item, row))
      return h('div', { className: 'dk-stack dk-body' },
        adr && item.status !== 'accepted' && h('small', { className: 'dk-note dk-warning' },
          t('请先核对状态，勿作为当前已采纳的约束。', 'Check the status before treating this decision as active.')),
        h('p', { className: 'dk-paragraph' }, adr ? item.summary || t('请查阅原文。', 'See original text.') : item.definition),
        item.avoid?.length > 0 && h('div', { className: 'dk-note' }, t('避免混用 · ', 'Avoid · '), item.avoid.join('、')),
        h('small', null, [item.date, item.file + ' · L' + item.line].filter(Boolean).join(' · ')),
        adr && h('details', null, h('summary', null, t('决策原文', 'Original decision')), h('pre', null, item.body)),
        related.length > 0 && h('div', { className: 'dk-stack dk-group' },
          h('b', null, t('相关术语与决策', 'Related terms and decisions')),
          h('div', { className: 'dk-row' }, related.map(doc =>
            button(caption(doc) + (doc.status ? ' · ' + t(...states[doc.status]) : ''), () => jump(doc), 'dk-link', { key: doc.id })))),
        board?.available && h('details', null,
          h('summary', null, t('看板中的提及', 'Board mentions') + ' · ' + links.length),
          h('div', { className: 'dk-stack' },
            h('small', null, t('按当前快照的标题和可用正文匹配，仅供定位。', 'Title and available text matches in this snapshot only.')),
            links.map(row => button((row.map ? t('地图', 'Map') : t('工单', 'Issue')) + ' #' + row.number + ' · ' + row.title,
              () => board.visitReference(row.id) ? visit('board') : signal(t('看板已变化，请刷新。', 'Board changed. Refresh first.')),
              'dk-link', { key: row.id })))),
        fault && h('small', { role: 'alert' }, fault),
        button(t('请 AI 核对这条记录', 'Review this entry with AI'), () => setDraftFor(item), 'dk-sub', { disabled: hasDraft }))
    }
    return h(React.Fragment, null,
      issue && h('div', { className: 'dk-note dk-row' },
        h('span', null, selected ? '#' + selected.number + ' · ' + selected.title : t('当前工单不可用', 'Issue unavailable')),
        button(t('查看全部', 'Show all'), () => move({ issue: '', id: '' }), 'dk-link')),
      h('div', { className: 'dk-search' },
        h('input', { type: 'search', value: query, placeholder: adr ? t('搜编号、标题或原文', 'ID, title or text') :
          t('搜术语、定义或别名', 'Terms, definitions or aliases'), 'aria-label': t('搜索项目知识', 'Search knowledge'),
          onChange: e => move({ query: e.target.value, id: '' }) }),
        adr && h('select', { value: status, 'aria-label': t('决策状态', 'Decision status'),
          onChange: e => move({ status: e.target.value, id: '' }) },
          h('option', { value: '' }, t('全部状态', 'Any status')),
          Object.entries(states).map(([key, name]) => h('option', { key, value: key }, t(...name))))),
      h('div', { className: 'dk-row dk-meta' }, adr ? 'docs/adr/' : data.terms[0]?.file || 'GLOSSARY.md',
        h('span', { className: 'dk-push' }, rows.length + count)),
      !rows.length && h('p', { className: 'dk-blank' }, query || status || issue ?
        t('未找到匹配项。', 'No matching entries.') : t('暂无可展示的记录，无需创建空文档。', 'No records found. No empty document is needed.')),
      h(Paging, { key: [query, status, page, issue].join('/'), items: id && view.jump ? rows.slice().sort((a,b) =>
        Number(b.id === id) - Number(a.id === id)) : rows, t }, (item, i) => {
        const open = id ? item.id === id : i === 0
        return h('article', { key: item.id, className: 'dk-item' },
          button([h('span', { key: 'title' }, caption(item)), adr && h('span', { key: 'state' },
            chip(t(...states[item.status]), item.status === 'accepted' ? 'good' : 'warn'))],
          () => move({ id: open ? '-' : item.id, jump: false }), 'dk-title', { 'aria-expanded': open }),
          open && detail(item))
      }))
  }

  return function Knowledge({ factory, language, active, request, bridge, visit }) {
    const t = (zh, en) => language === 'en' ? en : zh
    const [view, select] = React.useState(defaultPage)
    const [trail, history] = React.useState([])
    const [revision, refresh] = React.useState(0)
    const [draft, setDraft] = React.useState(null)
    const [editing, edit] = React.useState(false)
    const board = React.useSyncExternalStore(bridge?.subscribe || empty, bridge?.snapshot || none)
    const root = React.useRef(null)
    const top = () => { if (root.current?.parentElement) root.current.parentElement.scrollTop = 0 }
    React.useLayoutEffect(() => {
      if (!request) return
      edit(false); history([])
      select({ ...defaultPage, page: Object.hasOwn(labels, request.page) ? request.page : 'terms',
        map: String(request.map || ''), issue: request.issue || '' })
      top()
    }, [request])
    const { page, map } = view
    const resource = ['terms', 'adrs'].includes(page) ? 'documents' : page
    const { data, error, loading } = useResource(React, factory.port, resource, revision, active && !!factory.project)
    const move = delta => select(v => ({ ...v, ...delta }))
    function navigate(next, query = '') {
      history([])
      select({ ...defaultPage, page: next, query, issue: ['terms', 'adrs'].includes(next) ? view.issue : '',
        map: next === 'reviews' ? map : '' })
      top()
    }
    function jump(doc) {
      history(previous => [...previous.slice(-9), view])
      select({ ...defaultPage, page: doc.name ? 'terms' : 'adrs', id: doc.id, jump: true })
      top()
    }
    function start(item) {
      if (!draft && data) {
        let identity
        try { identity = factory.port.captureTarget?.() } catch { /* keep a copyable preview */ }
        setDraft({ item, revision: data.revision, task: 'inspect', note: '',
          identity: identity && Object.freeze({ ...identity }) })
      }
      edit(true); top()
    }
    if (!active) return null
    return h('section', { className: 'dk dk-stack', ref: root, 'aria-label': t('项目知识', 'Project knowledge') },
      h('style', null, knowledgeCSS),
      h('div', { className: 'dk-row' },
        h('h1', null, t('项目知识', 'Project knowledge')),
        !editing && button(t('刷新', 'Refresh'), () => refresh(n => n+1), 'dk-push', { disabled: loading }),
        !editing && (draft || resource === 'documents') && button(draft ? t('继续草稿', 'Resume draft') : t('AI 维护', 'AI review'),
          () => start(null), 'dk-main', { disabled: !draft && !data })),
      !factory.project ? h('p', { role: 'alert' }, t('请先绑定当前项目。', 'Connect a project first.')) :
      editing && draft ? h(Maintenance, { t, language, factory, draft, active, setDraft, close: () => edit(false) }) :
      h(React.Fragment, null,
        h('div', { className: 'dk-rail', role: 'group', 'aria-label': t('知识分类', 'Knowledge sections') },
          Object.entries(labels).map(([id, title]) => button(t(...title), () => navigate(id), '', { key: id, 'aria-pressed': page === id }))),
        trail.length > 0 && button(t('‹ 返回上一条', '‹ Previous entry'), () => {
          select(trail.at(-1)); history(trail.slice(0, -1)); top()
        }, 'dk-link'),
        loading && h('p', { role: 'status' }, t('正在读取项目资料…', 'Loading project records…')),
        error && h('p', { role: 'alert', className: 'dk-note dk-warning' },
          t('无法核实当前项目的数据。请检查项目绑定或文件权限，再刷新。', 'Check the current project binding and file permissions, then refresh.')),
        data?.warnings?.map((message,i) => h('p', { className: 'dk-note dk-warning', key: i }, message)),
        data && (resource === 'documents' ? h(Documents, { t, view, data, board, visit, move, jump, setDraftFor: start, hasDraft: !!draft }) :
          page === 'changes' ? h(Changes, { data, t, navigate }) :
          h(Reviews, { data, t, map, setMap: map => move({ map }), navigate }))))
  }
}
