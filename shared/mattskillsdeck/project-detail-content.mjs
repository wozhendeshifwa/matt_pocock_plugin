import { createProjectBody } from './project-body.mjs'
import { createProjectIdentity } from './project-identity.mjs'
import { createProjectHierarchy } from './project-hierarchy.mjs'
import { createProjectComment } from './project-comment.mjs'

// The hosts supply capabilities and visual tokens; this component owns the
// public detail hierarchy and turns semantic records into React content.
export function createProjectDetailContent(React) {
  const h = React.createElement
  const Body = createProjectBody(React)
  const Identity = createProjectIdentity(React)
  const Hierarchy = createProjectHierarchy(React)
  const Comment = createProjectComment(React)
  const keyed = (key, value) => h(React.Fragment, { key }, value)
  const cls = (ui, key, fallback) => ui.classes?.[key] || fallback

  function mapTicket(ticket, ui) {
    const t = ticket.item || ticket
    const controls = ui.renderTicketActions?.(t, ticket)
    return h('div', {
      key: ticket.key ?? t.key ?? t.number,
      className: ticket.className ?? 'msd-content-row msd-map-ticket',
      style: { cursor: 'pointer' },
      onClick: event => { event.stopPropagation(); ui.onTicketOpen?.(t, ticket) },
      role: 'button', tabIndex: 0,
      'aria-label': `#${t.key ?? t.number} ${t.title || ''}`,
      onKeyDown: event => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          ui.onTicketOpen?.(t, ticket)
        }
      },
    }, [
      h('div', { key: 'row', className: 'row1' }, [
        h('span', { key: 'icon', className: 'icbox' }, ui.renderTicketIcon?.(t, ticket)),
        h('div', { key: 'content', style: { flex: 1, minWidth: 0 } }, [
          h('div', { key: 'meta', className: 'meta' }, [
            h('span', { key: 'number', className: 'no' }, `#${t.key ?? t.number} `),
            keyed('type', ui.renderType?.(t, ticket)),
          ]),
          ui.renderTip ? ui.renderTip(t.title,
            h(Identity, { key: 'title', as: 'div', className: 'tt', title: t.title }))
            : h(Identity, { key: 'title', as: 'div', className: 'tt', title: t.title }),
          h('div', { key: 'sub', className: 'sub', style: { fontSize: 8, color: 'var(--msd-color-caption,#8b8b95)', marginTop: 1, minHeight: 12, display: 'flex', gap: 5, flexWrap: 'wrap' } }, [
            ticket.closed ? h('span', { key: 'closed', style: { color: 'var(--msd-state-success,#3fb950)', display: 'inline-flex', alignItems: 'center', gap: 2 } }, ui.renderClosed?.(t, ticket) ?? '已关闭') : null,
            t.claimedBy ? h('span', { key: 'claim', style: { color: 'var(--msd-accent,#58a6ff)', display: 'inline-flex', alignItems: 'center', gap: 2 } }, ui.renderClaim?.(t, ticket) ?? t.claimedBy) : null,
            ticket.blocked ? h('span', { key: 'blocked', style: { color: 'var(--msd-state-warning,#f0883e)', display: 'inline-flex', alignItems: 'center', gap: 2 } }, ui.renderBlocked?.(t, ticket) ?? ticket.blockerText) : null,
            t.dependencySummary ? h('span', { key: 'dependency' }, t.dependencySummary) : null,
          ]),
          keyed('progress', ui.renderProgress?.(t, ticket)),
          h('div', { key: 'status', style: { marginTop: 2, minHeight: 14, display: 'flex', alignItems: 'center', gap: 2 } }, ui.renderStatus?.(t, ticket)),
        ]),
      ]),
      h('div', { key: 'actions', className: 'acts' }, controls),
      ticket.fog ? keyed('fog', ui.renderFogMark?.(t, ticket)) : null,
    ])
  }

  function mapDetail({ data, ui = {}, labels = {} }) {
    const map = data.map || {}
    const levels = data.layers || []
    const current = data.currentLayer ?? 0
    const passed = levels.filter((_, index) => index < current).length
    const total = levels.length
    const fraction = data.allClosed ? 1 : total ? Math.min(1, (passed + 1) / total) : 0
    const circumference = 2 * Math.PI * 31
    const md = value => ui.renderMarkdown ? ui.renderMarkdown(value) : value
    const info = (name, items, label) => h('details', { key: name, style: { marginBottom: 4, ...(name === 'decisions' ? { marginTop: 10 } : {}) } }, [
      h('summary', { key: 'summary', style: { fontSize: 11, color: 'var(--msd-color-secondary,#a1a1aa)', cursor: 'pointer' } }, `${label} (${items.length})`),
      h('div', { key: 'items', style: { fontSize: 12, paddingLeft: 8 } }, items.map((item, index) =>
        h('div', { key: index, style: { margin: '2px 0' } }, name === 'decisions' ? [
          h('span', { key: 'dot', style: { color: 'var(--msd-color-secondary,#a1a1aa)' } }, '· '),
          item.url ? h('a', { key: 'link', href: item.url, target: '_blank', rel: 'noreferrer', style: { textDecoration: 'underline' } }, item.title) : h('span', { key: 'title' }, item.title),
          item.gist ? h('span', { key: 'gist', style: { color: 'var(--msd-color-caption,#8b8b95)' } }, ` — ${item.gist}`) : null,
        ] : md(`· ${item}`))))])
    return h('div', { 'data-msd-map-detail': true }, [
      keyed('top', ui.renderTop?.()), keyed('head', ui.renderHead?.() ?? h('header', { className: 'msd-content-heading' },
        h(Identity, { as: 'h2', number: map.number, title: map.title, showNumber: true }))), keyed('error', ui.renderError?.()),
      levels.length ? h('div', { key: 'progress', className: cls(ui, 'mapProgress', 'msd-map-progress') }, [
        h('div', { key: 'row1', className: 'row1' }, [
          h('span', { key: 'caption', className: 'cap' }, labels.progress || '进度'),
          h('div', { key: 'segments', className: 'segs' }, levels.map((layer, index) =>
            h('div', { key: index, className: index < current ? 'seg past' : index === current ? 'seg curr' : 'seg future', title: layer.title }))),
        ]),
        h('div', { key: 'row2', className: 'row2' }, [
          h('span', { key: 'current', className: 'cur' }, ui.renderCurrentLayer?.(current + 1) ?? `${labels.current || '当前层'} ${current + 1}`),
          h('span', { key: 'passed', className: 'pos' }, ui.renderPassedLayers?.(passed, total) ?? `${passed}/${total}`),
        ]),
      ]) : null,
      h('div', { key: 'destination', 'data-native-map-destination': true,
        style: { display: 'flex', alignItems: 'flex-start', gap: 4, fontSize: 12, color: 'var(--msd-color-primary,#e6edf3)', margin: '4px 0 2px' } }, [
        keyed('icon', ui.renderDestinationIcon?.()),
        h(Body, { key: 'body', as: 'div', body: String(map.destination || ''), emptyText: labels.noDestination || '无目标', emptyWhenBlank: false,
          renderBody: md, style: { flex: 1, minWidth: 0 } }),
      ]),
      h('details', { key: 'notes', style: { margin: '2px 0 4px' } }, [
        h('summary', { key: 'summary', style: { fontSize: 11, color: 'var(--msd-color-secondary,#a1a1aa)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 } }, [keyed('icon', ui.renderNotesIcon?.()), labels.notes || '说明']),
        h(Body, { key: 'body', as: 'div', body: String(map.notes || ''), emptyText: labels.noNotes || '无说明', emptyWhenBlank: false,
          renderBody: md, style: map.notes ? { fontSize: 11, color: 'var(--msd-color-secondary,#a1a1aa)', marginTop: 4, paddingLeft: 8, borderLeft: '2px solid var(--msd-color-border,#2a2d35)' } : { fontSize: 11, color: 'var(--msd-color-caption,#8b8b95)', marginTop: 4, paddingLeft: 8 } }),
      ]),
      h('div', { key: 'hierarchy', style: { marginTop: 2 } }, [
        h('div', { key: 'start', className: cls(ui, 'mapStart', 'msd-map-start') }, h('span', { className: 'cap' }, labels.start || '起点')),
        h(Hierarchy, { key: 'layers', layers: levels, renderTicket: ticket => mapTicket(ticket, ui),
          classNames: { box: cls(ui, 'mapLayerBox', 'msd-map-layerbox'), current: 'cur', heading: cls(ui, 'mapLayerHeading', 'msd-map-layer-heading'), tickets: cls(ui, 'mapLayerTickets', 'msd-map-layer-tickets') },
          renderTitle: (layer, number) => [
            h('span', { key: 'number', className: cls(ui, 'mapLayerNumber', 'msd-map-layer-number') }, String(number)),
            h('span', { key: 'title', className: cls(ui, 'mapLayerTitle', 'msd-map-layer-title') }, layer.title || `${labels.layer || '层'} ${number}`),
            h('span', { key: 'space', className: 'sp' }),
          ], renderGate: (layer, index) => h('div', { key: `gate-${index}`, className: cls(ui, 'mapGate', 'msd-map-gate') },
            h('span', { className: `g ${layer.gate || 'open'}` }, ui.renderGateIcon?.(layer, index))) }),
        h('div', { key: 'end', className: cls(ui, 'mapEnd', 'msd-map-end') }, [
          h('div', { key: 'ring', className: 'ring' }, [
            h('svg', { key: 'svg', width: 72, height: 72, viewBox: '0 0 72 72' }, [
              h('circle', { key: 'track', className: 'track', cx: 36, cy: 36, r: 31 }),
              h('circle', { key: 'progress', className: 'prog', cx: 36, cy: 36, r: 31,
                strokeDasharray: String(circumference), strokeDashoffset: String(circumference * (1 - fraction)) }),
            ]), h('div', { key: 'core', className: 'core' }, ui.renderDestinationMark?.()),
          ]),
          h('div', { key: 'title', className: 'title' }, labels.destination || '目标'),
          h('div', { key: 'actions', className: 'acts' }, ui.renderMapActions?.(map, data)),
        ]),
      ]),
      info('decisions', data.decisions || [], labels.decisions || '决策'),
      info('fog', data.fog || [], labels.fog || '迷雾'),
      info('outOfScope', data.outOfScope || [], labels.outOfScope || '范围外'),
      ui.renderOverlay?.(),
    ])
  }

  function issueComments({ data, ui = {}, labels = {} }) {
    const comments = data.comments || []
    return [
      h('div', { key: 'heading', style: { fontSize: 11, fontWeight: 600, color: 'var(--msd-color-secondary,#a1a1aa)', marginBottom: 6 } },
        data.loaded ? `${labels.comments || '评论'} (${comments.length})` : `${labels.comments || '评论'} · ${data.loadingText || labels.loading || '加载中'}`),
      comments.length ? h('div', { key: 'list', style: { display: 'flex', flexDirection: 'column', gap: 6 } }, comments.map((comment, index) =>
        h(Comment, { key: index, comment: {
          author: comment.author?.login || comment.author || 'ghost',
          date: comment.createdAt || comment.date || '', association: comment.authorAssociation || comment.association,
          body: comment.body || '',
        }, className: cls(ui, 'commentItem', 'msd-comment-item') + (index === data.confirmedIndex ? ' ' + cls(ui, 'commentAdded', 'msd-comment-added') : ''),
        style: { padding: '6px 8px', background: 'color-mix(in srgb,var(--msd-color-primary,currentColor) 2%,transparent)', border: '1px solid var(--msd-color-border,#2a2d35)', borderRadius: 6 },
        renderAuthorIcon: ui.renderAuthorIcon,
        renderBody: ui.renderMarkdown,
        styles: { header: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, fontSize: 11, color: 'var(--msd-color-secondary,#a1a1aa)' },
          author: { fontWeight: 600, color: 'var(--msd-accent,#58a6ff)' }, associationClass: cls(ui, 'chip', 'msd-chip'),
          association: { fontSize: 9, padding: '0 4px', background: 'color-mix(in srgb,var(--msd-accent,#58a6ff) 8%,transparent)', color: 'var(--msd-color-caption,#8b8b95)', border: '1px solid color-mix(in srgb,var(--msd-accent,#58a6ff) 20%,transparent)' },
          date: { fontSize: 10, color: 'var(--msd-color-caption,#8b8b95)' }, body: { fontSize: 12, lineHeight: 1.5 } },
      }))) : h('div', { key: 'empty', style: { fontSize: 11, color: 'var(--msd-color-caption,#8b8b95)', padding: '8px', background: 'color-mix(in srgb,var(--msd-color-primary,currentColor) 3%,transparent)', borderRadius: 6, border: '1px dashed var(--msd-color-border,#2a2d35)' } },
        data.loaded ? (labels.noComments || '暂无评论') : data.loadingText || labels.loading || '加载中'),
    ]
  }

  function issueDetail({ data, ui = {}, labels = {} }) {
    const issue = data.issue || {}
    return h('div', { 'data-msd-issue-detail': true }, [
      h('div', { key: 'heading', style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 2 } }, [
        h('span', { key: 'number', className: cls(ui, 'issueNumber', 'msd-issue-number'), style: { color: data.actionColor, borderColor: data.actionColor, flex: 'none' } }, `#${issue.number}`),
        ui.renderTip ? keyed('title', ui.renderTip(issue.title, h(Identity, { className: cls(ui, 'issueTitle', 'msd-issue-title'), title: issue.title, style: { flex: 1, fontSize: 14, fontWeight: 600 } })))
          : h(Identity, { key: 'title', className: cls(ui, 'issueTitle', 'msd-issue-title'), title: issue.title, style: { flex: 1, fontSize: 14, fontWeight: 600 } }),
        h('span', { key: 'state', className: cls(ui, 'chip', 'msd-chip'), style: { fontSize: 10, background: data.open ? 'rgba(63,185,80,.15)' : 'rgba(139,148,158,.15)', color: data.stateColor, border: `1px solid ${data.stateColor}`, flex: 'none' } }, [
          keyed('icon', ui.renderStateIcon?.(data)), h('span', { key: 'text', style: { marginLeft: 3 } }, data.stateLabel || issue.state),
        ]),
      ]),
      h('div', { key: 'meta', style: { display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' } }, [
        ...(data.labels || []).map((label, index) => h('span', { key: `label-${index}`, className: cls(ui, 'chip', 'msd-chip'), style: ui.labelStyle?.(label) }, label.name || label)),
        ...(data.assignees || []).map((person, index) => h('span', { key: `assignee-${index}`, className: cls(ui, 'chip', 'msd-chip'), style: { fontSize: 10, background: 'color-mix(in srgb,var(--msd-accent,#58a6ff) 12%,transparent)', color: 'var(--msd-accent,#58a6ff)', border: '1px solid color-mix(in srgb,var(--msd-accent,#58a6ff) 40%,transparent)' } }, ui.renderAssignee?.(person) ?? `@${person.login || person}`)),
        issue.updatedAt ? h('span', { key: 'updated', style: { fontSize: 10, color: 'var(--msd-color-caption,#8b8b95)' } }, `· 更新 ${String(issue.updatedAt).slice(0, 10)}`) : null,
        issue.createdAt ? h('span', { key: 'created', style: { fontSize: 10, color: 'var(--msd-color-caption,#8b8b95)' } }, `· 创建 ${String(issue.createdAt).slice(0, 10)}`) : null,
        issue.author?.login ? h('span', { key: 'author', style: { fontSize: 10, color: 'var(--msd-color-caption,#8b8b95)', display: 'inline-flex', alignItems: 'center', gap: 3 } }, ui.renderAuthor?.(issue.author) ?? `@${issue.author.login}`) : null,
        !data.open && issue.closedAt ? h('span', { key: 'closed', style: { fontSize: 10, color: 'var(--msd-color-caption,#8b8b95)' } }, `· 关闭 ${String(issue.closedAt).slice(0, 10)}`) : null,
      ]),
      data.parentMap ? h('div', { key: 'parent', style: { display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', background: 'color-mix(in srgb,var(--msd-map-accent,#c084fc) 6%,transparent)', border: '1px solid color-mix(in srgb,var(--msd-map-accent,#c084fc) 20%,transparent)', borderRadius: 6, fontSize: 11 } }, [
        keyed('icon', ui.renderMapIcon?.()), h('span', { key: 'label', style: { color: 'var(--msd-color-secondary,#a1a1aa)' } }, labels.belongsTo || '属于'),
        h('a', { key: 'link', href: '#', onClick: event => { event.preventDefault(); ui.onParentOpen?.(data.parentMap) }, style: { color: 'var(--msd-map-accent,#c084fc)', textDecoration: 'underline', fontWeight: 600 } }, `#${data.parentMap.number} ${data.parentMap.title}`),
      ]) : null,
      data.parentSpec ? h('div', { key: 'parent-spec', 'data-parent-spec': 1,
        style: { padding: '6px 0', fontSize: 12 } }, [
        labels.parentSpec || '所属规格：',
        h('a', { key: 'link', href: '#', onClick: event => { event.preventDefault(); ui.onParentSpecOpen?.(data.parentSpec) } },
          `#${data.parentSpec.number} ${data.parentSpec.title}`),
      ]) : null,
      h('div', { key: 'body', style: { padding: '8px 0', borderTop: '1px solid var(--msd-color-border,#2a2d35)', borderBottom: '1px solid var(--msd-color-border,#2a2d35)' } }, [
        h('div', { key: 'label', style: { fontSize: 11, fontWeight: 600, color: 'var(--msd-color-secondary,#a1a1aa)', marginBottom: 4 } }, labels.body || '描述'),
        data.bodyLoaded ? h(Body, { as: 'div', body: String(issue.body || ''), emptyText: labels.noBody || '无描述',
          renderBody: ui.renderMarkdown, style: issue.body && String(issue.body).trim()
            ? { fontSize: 12, lineHeight: 1.6, color: 'var(--msd-color-primary,#e6edf3)' }
            : { fontSize: 12, color: 'var(--msd-color-caption,#8b8b95)' } })
          : h('div', { style: { fontSize: 12, color: 'var(--msd-color-caption,#8b8b95)' } }, data.bodyLoadingText || labels.loading || '加载中'),
      ]),
    ])
  }

  return { mapDetail, issueDetail, issueComments }
}
