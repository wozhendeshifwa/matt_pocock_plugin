import { symbols } from './aurora-symbols.mjs'
import { captureLines } from './native-observation.mjs'

// Only the V6 progress tracker can confirm a previous acceptance.
export function previousAcceptance(run, item) {
  const row = run.progressSummary?.rows?.find(row => row.id === item.id)
  return row?.prior?.revision
}

export function createEvidence(React) {
  const h = React.createElement
  const { icon, control } = symbols(h)
  function Meter({ run, t, open }) {
    const total = run.criteria.length
    const accepted = run.criteria.filter(c => c.status === 'accepted').length
    const history = run.criteria.filter(c => previousAcceptance(run, c) || c.status === 'accepted').length
    return h('section', { className: 'au-meter', 'aria-label': t('验收进度', 'Acceptance progress') },
      h('div', { className: 'au-row' }, icon('layers'), h('h2', null, t('软件工厂', 'Factory')),
        h('span', null, '#' + run.map),
        h('button', { type: 'button', 'data-aurora-action': 'acceptance', className: 'au-link au-end',
          onClick: () => open('acceptance') }, t('验收中心', 'Acceptance'), icon('chevron', 14))),
      run.scope === 'stage' ? h('p', null, t('仅规划，尚未进入验收。', 'Planning only. Acceptance has not begun.')) :
        h(React.Fragment, null,
          h('div', { className: 'au-row au-count' },
            h('div', null, h('strong', null, accepted), ' / ', total, h('small', null, t('当前有效', 'Current'))),
            h('div', { className: 'au-chain' }, run.criteria.slice(0, 8).map((c, i) =>
              h('button', { key: c.id, title: c.id + ' · ' + c.text + ' · ' + t.label(c.status), type: 'button',
                className: 'au-node', 'data-state': c.status, onClick: () => open('lines', c.id),
                'aria-label': c.text + ' · ' + t.label(c.status) }, icon(t.icon(c.status), 20),
              h('small', null, String(i + 1).padStart(2, '0')))),
            total > 8 && h('button', { type: 'button', onClick: () => open('lines') }, '+' + (total - 8)))),
          h('div', { className: 'au-row au-history' },
            h('span', null, t('历史通过 ', 'Previously passed '), h('b', null, history + ' / ' + total)),
            h('button', { className: 'au-link au-end', type: 'button', onClick: () => open('lines') },
              icon('route', 16), t('依赖线路', 'Dependencies')))))
  }

  function Events({ run, t, head, review = false, compact = false, open }) {
    const list = [...(run?.events || [])].reverse().filter(e =>
      !review || (e.op === 'evidence' && ['quality', 'spec'].includes(e.kind)))
    const [limit, setLimit] = React.useState(18)
    const current = new Set(run?.criteria.flatMap(c => c.evidence?.map(x => x.revision) || []))
    return h('section', { className: 'au-events' },
      h('div', { className: 'au-row' }, icon(review ? 'review' : 'clock'),
        h('h2', null, review ? t('审查依据', 'Review evidence') :
          compact ? t('最近活动', 'Latest activity') : t('运行时间线', 'Run timeline')),
        compact ? h('button', { className: 'au-end au-link', type: 'button', onClick: () => open('timeline') },
          t('时间线', 'Timeline'), icon('chevron', 14)) : h('small', { className: 'au-end' }, t('只读', 'Read only'), ' · ', list.length)),
      !list.length && h('p', null, review ? t('暂无规格或质量审查记录。', 'No specification or quality reviews.') :
        t('暂无运行记录', 'No run history')),
      list.slice(0, compact ? 3 : limit).map(e => {
        const type = e.kind || e.op
        const result = e.state || e.result
        const historical = review && (!current.has(e.revision) || e.head !== head)
        return h('details', { key: e.revision, className: 'au-event', 'data-state': e.unverified ? 'stale' : result },
          h('summary', null, icon(t.icon(result || type), 16),
            h('span', null, h('b', null, t.label(type), result && ' · ' + t.label(result)),
              e.criterion && ' · ' + e.criterion,
              (e.unverified || historical) && h('small', null, ' · ', e.unverified ? t('未核实', 'Unverified') : t('历史记录', 'Historical')),
              !compact && h('small', { className: 'au-byline' }, e.actor, e.actor ? ' · ' : '', 'r', e.revision,
                e.head && ' · ' + e.head.slice(0, 9))),
            h('time', { dateTime: e.at, title: e.at }, t.time(e.at))),
          h('div', { className: 'au-detail' },
            h('small', null, '#' + run.map, ' · r', e.revision, ' · ', e.at, e.actor && ' · ' + e.actor),
            h('p', null, e.proof || e.note || e.actual || e.title || e.section || t.label(type)),
            e.head && h('code', null, e.head),
            historical && h('p', null, t('这条回执仅供回看，当前验收另行核对。', 'Historical receipt. Recheck current acceptance.'))))
      }),
      !compact && list.length > limit && h('button', { type: 'button', className: 'au-ghost',
        onClick: () => setLimit(limit + 30) }, t('更早的记录', 'Older entries')))
  }

  // Layer by dependency depth. Stagger adjacent lines and keep a text path for
  // navigation, including large graphs where a single overview loses detail.
  function Lines({ run, t, start, open }) {
    const [index, select] = React.useState(Math.max(0, run.criteria.findIndex(c => c.id === start)))
    const [zoom, set] = React.useState(1)
    const items = run.criteria
    const active = items[index] || items[0]
    const byId = new Map(items.map(c => [c.id, c]))
    const depth = new Map()
    function layer(c) {
      if (depth.has(c.id)) return depth.get(c.id)
      depth.set(c.id, 0)
      const rank = Math.max(0, ...c.dependsOn.filter(id => byId.has(id)).map(id => 1 + layer(byId.get(id))))
      depth.set(c.id, rank)
      return rank
    }
    const levels = []
    items.forEach(c => (levels[layer(c)] ||= []).push(c))
    const card = 200, pitch = card + 36
    const bypass = items.some(c => c.dependsOn.some(id => depth.get(id) < layer(c) - 1))
    const top = bypass ? 22 : 0
    const width = pitch * levels.length - 20
    const rows = 84 * Math.max(...levels.map(l => l.length))
    const height = rows + top
    const points = new Map()
    levels.forEach((level, i) => level.forEach((c, row) => {
      points.set(c.id, { x: 8 + card / 2 + i * pitch,
        y: top + rows / 2 + 84 * (row - (level.length - 1) / 2) })
    }))
    const stage = React.useRef(null)
    const choose = next => {
      select(next)
      requestAnimationFrame(() => stage.current?.querySelector('[data-stop="' + next + '"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    }
    const stops = [.72, 1, 1.38, 1.8]
    const zoomBy = step => set(i => Math.max(0, Math.min(3, i + step)))
    const key = e => {
      if (e.key === '+' || e.key === '=') zoomBy(1)
      else if (e.key === '-') zoomBy(-1)
      else if (e.key === '0') set(1)
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') choose(Math.max(0, index - 1))
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') choose(Math.min(items.length - 1, index + 1))
      else return
      e.preventDefault()
    }
    return h('section', { className: 'au-lines', onKeyDown: key, ref: element => {
      if (element) element.dataset.dependencyLines = JSON.stringify(captureLines(element,t('zh','en')))
    } },
      h('div', { className: 'au-row' }, h('h2', null, t('依赖线路', 'Dependencies')),
        h('button', { type: 'button', className: 'au-end au-tool', onClick: () => zoomBy(-1), disabled: !zoom,
          'aria-label': t('缩小', 'Zoom out') }, '−'),
        h('button', { type: 'button', className: 'au-link', onClick: () => set(1) }, Math.round(stops[zoom] * 100) + '%'),
        h('button', { type: 'button', className: 'au-tool', onClick: () => zoomBy(1), disabled: zoom === 3,
          'aria-label': t('放大', 'Zoom in') }, '+')),
      h('div', { className: 'au-map', ref: stage, tabIndex: 0, role: 'group', 'aria-label': t('前置条件指向后继条件', 'Prerequisite to dependent') },
        h('div', { style: { position: 'relative', margin: 'auto', width: width * stops[zoom], height: height * stops[zoom] } },
          h('svg', { width: '100%', height: '100%', viewBox: '0 0 ' + width + ' ' + height, fill: 'none', 'aria-hidden': true },
            items.flatMap(c => c.dependsOn.map(id => {
              const a = points.get(id), b = points.get(c.id)
              if (!a) return null
              const mid = (a.x + b.x) / 2
              return h('path', { key: id + '/' + c.id, className: active.id === id || active.id === c.id ? 'au-lit' : undefined,
                d: connection(a, b, card, mid, pitch),
                stroke: ['#4084e8', '#8372dc', '#25a497'][layer(c) % 3], strokeWidth: 1.6 })
            }))),
          items.map((c, i) => {
            const p = points.get(c.id)
            return h('button', { type: 'button', key: c.id, className: 'au-stop', 'aria-label': c.id + ' · ' + c.text + ' · ' + t.label(c.status),
              title: c.text, 'data-stop': i, 'aria-pressed': active === c, onClick: () => choose(i),
              style: { left: p.x * stops[zoom], top: p.y * stops[zoom], width: card,
                transform: 'translate(-50%,-50%) scale(' + stops[zoom] + ')' } },
              h('span', { className: 'au-stop-meta' }, icon(t.icon(c.status), 15),
                h('b', null, c.id), h('span', null, t.label(c.status))),
              h('span', { className: 'au-stop-title' }, c.text))
          }))),
      h('div', { className: 'au-inspect', 'aria-live': 'polite' },
        h('b', null, active.id + ' · ' + t.label(active.status)), h('p', null, active.text),
        active.blockedBy?.length > 0 && h('p', null, t('等待前置条件 ', 'Waiting on ') + active.blockedBy.join(' · ')),
        previousAcceptance(run, active) && h('small', null, t('曾通过 · r', 'Previously passed · r') + previousAcceptance(run, active)),
        h('div', null, h('button', { type: 'button', className: 'au-link', onClick: () => open('acceptance') },
          t('查看验收凭据', 'View evidence'), icon('chevron', 14)))),
      items.map((c, i) => h('button', { className: 'au-entry', type: 'button', key: c.id, onClick: () => choose(i),
        'aria-pressed': active === c }, icon(t.icon(c.status)), h('span', null, c.id, ' · ', c.text), h('small', null, t.label(c.status)))))
  }
  return { Meter, Events, Lines }
}

// Skip intermediate columns through the clear strip above the first row.
function connection(a, b, card, mid, pitch) {
  const x = a.x + card / 2 + 3, end = b.x - card / 2 - 4
  const route = b.x - a.x > pitch
    ? `H${x + 10} V11 H${end - 10} V${b.y} H${end}`
    : `C${mid} ${a.y} ${mid} ${b.y} ${end} ${b.y}`
  return `M${x} ${a.y} ${route} m-5 -4 5 4 -5 4`
}
