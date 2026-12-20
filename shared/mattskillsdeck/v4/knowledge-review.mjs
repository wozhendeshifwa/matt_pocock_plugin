export function reviewViews(React) {
  const h = React.createElement
  function Paging({ items, children, t }) {
    const [max, more] = React.useState(30)
    return h('div', null, items.slice(0, max).map(children),
      max < items.length && h('button', { type: 'button', className: 'dk-sub', onClick: () => more(max + 30) },
        t('展开更多', 'Show more'), ' · ', items.length - max))
  }
  function Article({ title, extra, children, show = false }) {
    const [open, set] = React.useState(show)
    return h('article', { className: 'dk-item' },
      h('button', { className: 'dk-title', type: 'button', 'aria-expanded': open, onClick: () => set(!open) },
        h('span', null, title), extra),
      open && h('div', { className: 'dk-stack dk-body' }, children))
  }
  function Changes({ data, t, navigate }) {
    const { changes, basis, warnings } = data
    const labels = { added: t('新增', 'Added'), deleted: t('删除', 'Deleted'), modified: t('修改', 'Modified') }
    return h(React.Fragment, null,
      h('small', null, basis, ' → ', t('当前工作区', 'Workspace'), ' · ', changes.length, t(' 份文件', ' files')),
      !changes.length && h('p', { className: 'dk-blank' }, warnings?.length ?
        t('没有可展示的差异，请先核对读取提示。', 'No diff available. Check the notices.') :
        t('工作区文档与基准没有可见文本差异。未单独比较暂存区。', 'No visible text changes against the baseline. The index is not compared separately.')),
      h(Paging, { items: changes, t }, (change, index) =>
        h(Article, { key: change.file, title: change.file, show: index === 0,
          extra: h('span', { className: 'dk-chip', 'data-tone': change.kind === 'deleted' ? 'warn' : 'good' }, labels[change.kind]) },
        h('div', { className: 'dk-lines' }, change.lines.map(({ kind, text }, i) =>
          h('div', { key: i, className: 'dk-line', 'data-tone': kind === 'add' ? 'good' : kind === 'remove' ? 'warn' : null },
            h('b', null, ({ add: '+', remove: '−', gap: '⋯' })[kind] || ' '), h('span', null, text)))),
        !change.lines.length && h('small', null, t('无可见文本差异', 'No visible text changes')),
        change.truncated && h('small', null, t('仅展示部分差异，请核对原文件。', 'Partial comparison. Check the source file.')),
        change.kind !== 'deleted' && h('button', { type: 'button', className: 'dk-link',
          onClick: () => navigate(change.file.startsWith('docs/') ? 'adrs' : 'terms', change.file) },
        t('查看当前内容', 'View current entries')))))
  }
  function Reviews({ data, t, map, setMap, navigate }) {
    const { reviews, total, maps } = data
    const choices = [...new Set([...maps.map(row => String(row.map)), ...(map ? [map] : [])])]
    const filtered = reviews.filter(entry => !map || String(entry.map) === map)
    const label = { updated: t('已更新', 'Updated'), unchanged: t('无需更新', 'No change needed'),
      missing: t('无单列结论', 'No separate finding') }
    return h(React.Fragment, null,
      h('div', { className: 'dk-row' },
        h('select', { 'aria-label': t('按地图查看审查', 'Reviews by map'), value: map, onChange: e => setMap(e.target.value) },
          h('option', { value: '' }, t('所有规格地图', 'All maps')),
          choices.map(id => h('option', { key: id, value: id }, '#' + id + ' · ' +
            (maps.find(m => String(m.map) === id)?.title || t('未找到此地图', 'Missing map')))))),
      h('small', null, t('规格审查 · 只读', 'Specification review · Read only'), ' · ', filtered.length,
        ' · r', data.revision, ' · ', data.head.slice(0, 10)),
      total > reviews.length && h('div', { className: 'dk-note dk-warning' },
        t('仅列出最近的审查，完整记录请在工厂中查看。', 'Recent reviews only. See full history in Factory.')),
      !filtered.length && h('p', { className: 'dk-blank' }, t('暂无匹配的规格审查回报。', 'No matching reviews.')),
      h(Paging, { key: map, items: filtered, t }, (entry, i) => {
        const pass = entry.result === 'pass' && !entry.unverified
        const result = entry.unverified ? t('未通过复核', 'Unverified') : pass ? t('通过', 'Pass') : t('未通过', 'Fail')
        const scope = entry.current ? t('当前', 'Current') : t('历史', 'History')
        return h(Article, { key: entry.revision, title: '#' + entry.map + ' · ' + entry.criterion + ' · ' + scope + ' · ' + result,
          show: i === 0, extra: h('span', { className: 'dk-chip',
            'data-tone': !pass ? 'warn' : entry.current && entry.finding !== 'missing' ? 'good' : null }, label[entry.finding]) },
          h('small', null, [entry.actor, entry.at && new Date(entry.at).toLocaleString(), 'r' + entry.revision,
            entry.head?.slice(0, 10)].filter(Boolean).join(' · ')),
          h('div', { className: 'dk-note' + (pass ? '' : ' dk-warning') }, entry.detail || entry.proof),
          entry.detail && h('details', null, h('summary', null, t('完整审查证据', 'Full review evidence')), h('pre', null, entry.proof)),
          !entry.current && h('small', null, t('仅供追溯，不作为本次验收凭据。', 'Historical record only.')),
          h('div', { className: 'dk-row' },
            h('button', { type: 'button', className: 'dk-link', onClick: () => navigate('changes') },
              t('核对工作区变更', 'Compare workspace changes')),
            h('button', { type: 'button', className: 'dk-link', onClick: () => navigate('adrs') },
              t('核对决策', 'Check decisions'))))
      }))
  }
  return { Reviews, Changes, Paging }
}
