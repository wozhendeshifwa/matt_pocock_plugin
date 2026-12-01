import { projectView } from './project-view.mjs'
import { createProjectBody } from './project-body.mjs'
import { createProjectIdentity } from './project-identity.mjs'
import { createProjectHierarchy } from './project-hierarchy.mjs'
import { createProjectRelations } from './project-relations.mjs'
import { createProjectComment } from './project-comment.mjs'
import { createProjectRow } from './project-row.mjs'
import { createGitIdentity } from './git-identity.mjs'
import { createProjectDetailContent } from './project-detail-content.mjs'

// React is supplied by each host so a single renderer can run in Codex/DSH
// and in the self-contained Antigravity MCP App without crossing host runtimes.
export function createProjectContent(React) {
  const h = React.createElement
  const ProjectBody = createProjectBody(React)
  const ProjectIdentity = createProjectIdentity(React)
  const ProjectHierarchy = createProjectHierarchy(React)
  const ProjectRelations = createProjectRelations(React)
  const ProjectComment = createProjectComment(React)
  const { ProjectRow, ProjectRowHeader, ProjectRowFooter } = createProjectRow(React)
  const GitIdentity = createGitIdentity(React)
  const Details = createProjectDetailContent(React)
  const prColors = { open: '#3fb950', closed: '#8b949e', merged: '#c084fc', draft: '#8b949e' }
  const hexColor = value => /^[0-9a-f]{6}$/i.test(String(value || '').replace(/^#/, ''))
    ? `#${String(value).replace(/^#/, '')}` : ''

  function renderListRow({ data, classes = {}, Tip, Icon, chipProps, actions, onOpen, onBlocked, onMore }) {
    const c = (name, fallback) => classes[name] || fallback
    const icon = (name, size) => Icon?.({ n: name, size }) ?? null
    const tip = (content, child, key) => Tip ? h(Tip, { content, key }, child) : child
    const interactive = props => chipProps ? chipProps(props) : {
      ...props, role: 'button', tabIndex: 0,
      onKeyDown: event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        props.onClick?.(event)
      },
    }
    const number = data.key ?? data.number
    const stats = data.mapStats
    const total = stats?.total ?? 0
    const closed = stats?.closed ?? 0
    const percentage = total ? Math.round(closed / total * 100) : 0
    const circumference = 2 * Math.PI * 7
    const ringColor = percentage >= 100 ? '#4ade80' : '#bc8cff'
    const author = data.author
    const authorText = author?.name ? `${author.name} (@${author.login})` : `@${author?.login}`
    const authorNode = author?.login && author.login !== data.viewerLogin
      ? tip(authorText, author.avatarUrl
        ? h('img', { src: author.avatarUrl, alt: author.login,
          style: { width: 16, height: 16, borderRadius: '50%', border: `2px solid ${data.authorColor}`, flex: 'none' } })
        : h('span', { style: { width: 16, height: 16, borderRadius: '50%',
          background: data.authorBackground, border: `2px solid ${data.authorColor}`,
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' } }, icon('person', 10))) : null
    const ring = data.isMap && stats && !data.mapClosed ? h('span', { key: 'ring', className: c('ring', 'msd-row-ring') }, [
      h('svg', { key: 'circle', width: 18, height: 18, viewBox: '0 0 18 18' }, [
        h('circle', { key: 'track', cx: 9, cy: 9, r: 7, fill: 'none', stroke: 'rgba(255,255,255,.12)', strokeWidth: 2.4 }),
        h('circle', { key: 'progress', cx: 9, cy: 9, r: 7, fill: 'none', stroke: ringColor, strokeWidth: 2.4,
          strokeLinecap: 'round', strokeDasharray: String(circumference),
          strokeDashoffset: String(circumference * (1 - percentage / 100)) }),
      ]),
      h('span', { key: 'count', className: c('ringText', 'msd-row-ring-text'), style: { color: ringColor } }, `${closed}/${total}`),
    ]) : null
    const labelNodes = (data.labels || []).map((label, index) => h('span', {
      key: index, className: c('chip', 'msd-row-chip'),
      'data-spec-count': label.specCount ? 1 : undefined,
      title: label.specCount || undefined,
      'aria-label': label.specCount ? `spec · ${label.specCount}` : undefined,
      style: { fontSize: 10, background: label.background || 'rgba(188,140,255,.16)',
        color: label.color ? `#${label.color}` : '#bc8cff',
        border: `1px solid ${label.border || 'rgba(188,140,255,.6)'}` },
    }, label.text ?? label.name))
    const labelNames = (data.labels || []).map(label => label.name)
    const labelAttributes = { className: c('tags', 'msd-row-tags') }
    labelAttributes[classes.labelDataAttribute || 'data-msd-labels'] = JSON.stringify(labelNames)
    const heading = h(ProjectRowHeader, { key: 'heading' }, [
      h('span', { key: 'identity', className: c('idColumn', 'msd-row-id-column') }, [
        data.isMap ? h('span', { key: 'map', className: c('mapChip', 'msd-row-map-chip'),
          style: { fontSize: 11, fontWeight: 600, lineHeight: 1.7, padding: '0 8px' } },
        icon('map', 11), h('span', null, data.text.mapChip)) : null,
        data.multiEffort && data.effortId ? h(React.Fragment, { key: 'effort' }, tip(data.effortId,
          h('span', { key: 'effort', className: c('effort', 'msd-row-effort'), 'aria-label': data.effortId,
            style: { fontSize: 10, lineHeight: 1.6, padding: '0 6px', maxWidth: 130,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              background: 'rgba(88,166,255,.14)', color: '#58a6ff', border: '1px solid rgba(88,166,255,.45)' } }, data.effortId))) : null,
        h('span', { key: 'number', className: c('number', 'msd-row-number'),
          style: { color: data.numberColor, borderColor: data.numberColor } }, `#${number}`),
        data.writePending ? h('span', { key: 'writing', className: c('writing', 'msd-row-writing'),
          style: { fontSize: 9, lineHeight: 1.5, padding: '0 4px', flex: 'none', opacity: 0.75,
            background: 'rgba(88,166,255,.10)', color: '#58a6ff', border: '1px dashed rgba(88,166,255,.45)' } }, data.text.writing) : null,
      ]),
      h('span', { key: 'title-group', style: { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 } }, [
        h(React.Fragment, { key: 'title' }, tip(h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } }, [
          h('div', { key: 'label', style: { fontSize: 10, color: '#8b8b95', lineHeight: '14px' } }, data.text.fullTitle),
          h('div', { key: 'title', style: { fontSize: 11, color: '#e6edf3', lineHeight: '16px', wordBreak: 'break-word', whiteSpace: 'normal' } }, data.title),
        ]), h(ProjectIdentity, { className: c('title', 'msd-row-title'), title: data.title,
          style: { flex: 1, minWidth: 0, fontWeight: data.isMap ? 600 : undefined,
            color: data.isOpen ? undefined : data.closedTitleColor } }))),
        authorNode ? h(React.Fragment, { key: 'author' }, authorNode) : null,
      ]),
      data.specProgress ? h('span', { key: 'spec', 'data-child-count': 1, style: { fontSize: 11 } }, data.specProgress) : null,
      ...(data.signals || []).map(signal => h('span', {
        key: signal.kind, [`data-${signal.kind}`]: 1,
        style: { fontSize: 11, ...(signal.kind === 'spec-owner' ? { flex: 'none' } : {}) },
      }, signal.text)),
      ring,
      !data.isOpen ? h('span', { key: 'closed', className: c('chip', 'msd-row-chip'),
        style: { fontSize: 10, marginRight: 0, flex: 'none', background: 'rgba(139,139,149,.12)',
          color: '#8b8b95', border: '1px solid rgba(139,139,149,.35)' } },
        icon('check', 9), h('span', null, data.text.closed)) : null,
    ])
    const footer = h(ProjectRowFooter, { key: 'footer' }, [
      h('div', { key: 'tags', ...labelAttributes }, [
        ...labelNodes,
        labelNodes.length ? h(React.Fragment, { key: 'more' }, tip(data.text.tagsTitle,
          h('span', interactive({ key: 'more', className: c('more', 'msd-row-more'),
            onClick: onMore }), '+0'))) : null,
        data.blocked ? (data.blockedMap == null
          ? h(React.Fragment, { key: 'blocked' }, tip(data.text.blockedTip, h('span', { key: 'blocked', className: c('blocked', 'msd-row-blocked'),
            style: { fontSize: 10, background: 'rgba(248,113,113,.16)', color: '#f87171',
              border: '1px solid rgba(248,113,113,.55)' } }, icon('lock', 10), h('span', null, data.text.blocked))))
          : h(React.Fragment, { key: 'blocked' }, tip(data.text.blockedTip, h('span', interactive({ key: 'blocked', className: c('blocked', 'msd-row-blocked'),
            onClick: onBlocked, style: { fontSize: 10, background: 'rgba(248,113,113,.16)',
              color: '#f87171', border: '1px solid rgba(248,113,113,.55)', cursor: 'pointer' } }),
          icon('lock', 10), h('span', null, data.text.blocked))))) : null,
      ]),
      actions ? h(React.Fragment, { key: 'actions' }, actions) : null,
    ])
    return tip(data.text.rowTip, h(ProjectRow, { key: data.identity,
      className: c('row', 'msd-row') + (data.flashClass || ''),
      'aria-label': `#${number} ${data.title || ''}`,
      onOpen, style: data.isMap
        ? { cursor: 'pointer', borderLeft: '3px solid #c084fc', background: 'rgba(188,140,255,.07)' }
        : { cursor: 'pointer' },
    }, [heading, footer]), data.identity)
  }

  return function ProjectContent({ kind, data, onOpen, onNext, onNextChildren, renderActions, labels = {}, labelColors = {}, ...hostProps }) {
    if (kind === 'list-row') return renderListRow({ data, onOpen, ...hostProps })
    if (kind === 'map-detail') return Details.mapDetail({ data, ui: hostProps.ui, labels })
    if (kind === 'issue-detail') return Details.issueDetail({ data, ui: hostProps.ui, labels })
    if (kind === 'issue-comments') return Details.issueComments({ data, ui: hostProps.ui, labels })
    if (kind === 'issue-relations') {
      const ui = hostProps.ui || {}
      const styles = { section: { padding: '6px 0' },
        heading: { fontSize: 11, fontWeight: 600, color: 'var(--msd-color-secondary,#a1a1aa)', marginBottom: 6 },
        list: { display: 'flex', flexDirection: 'column', gap: 4 },
        row: { cursor: 'pointer', padding: '6px 8px' },
        content: { display: 'flex', alignItems: 'center', gap: 6 },
        title: { flex: 1, fontSize: 12 } }
      const classes = { section: 'msd-relation', heading: 'msd-relation-heading', list: 'msd-relation-list',
        row: 'msd-relation-row', number: 'msd-relation-number', title: 'msd-relation-title', ...ui.classes }
      return [
        h(ProjectRelations, { key: 'children', label: labels.children || '子票',
          items: data.children || [], total: data.childrenTotal,
          showEmpty: !!data.childrenHeading, headingText: data.childrenHeading,
          unavailableText: labels.unavailable || '（无加载）',
          attributes: { 'data-spec-children': data.childrenHeading ? 1 : undefined },
          footer: data.childrenFooter ? h('div', { style: { fontSize: 11, color: 'var(--msd-color-caption,#8b8b95)', marginTop: 6 } }, [
            h('span', { key: 'count' }, data.childrenFooter.text),
            data.childrenFooter.url
              ? h('a', { key: 'link', href: data.childrenFooter.url, target: '_blank', rel: 'noreferrer' }, data.childrenFooter.label)
              : h('span', { key: 'fallback' }, data.childrenFooter.fallbackLabel || '可在跟踪器查看全部'),
          ]) : null,
          headingAs: 'div', classNames: classes, onOpen: ui.onOpen,
          renderTitle: ui.renderTitle,
          renderState: ui.renderState,
          styles: { ...styles, number: item => { const color = item.state === 'CLOSED' ? 'var(--msd-state-success,#3fb950)' : 'var(--msd-color-caption,#8b8b95)'; return { color, borderColor: color, fontSize: 11 } } },
        }),
        h(ProjectRelations, { key: 'blockers', label: labels.blockers || '阻塞关系',
          items: data.blockers || [], headingAs: 'div', classNames: classes,
          onOpen: ui.onOpen, renderTitle: ui.renderTitle, renderLeading: ui.renderBlockerIcon,
          styles: { ...styles, number: { color: 'var(--msd-state-warning,#f0883e)', borderColor: 'var(--msd-state-warning,#f0883e)', fontSize: 11 } },
        }),
      ]
    }
    const view = projectView(kind, data)
    if (view.unavailable) return h('p', { className: 'msd-content-unavailable' }, view.unavailable)
    if (kind === 'map' && data.map) return h('div', { className: 'msd-content', 'data-msd-view': kind },
      h(Details.mapDetail, { data: {
        map: { ...data.map, destination: data.map.destination ?? data.map.body },
        layers: view.layers,
        currentLayer: Math.max(0, view.layers.findIndex(layer => layer.tickets.some(ticket => ticket.state !== 'CLOSED'))),
      }, labels: { ...labels, noDestination: labels.empty || '无', destination: labels.destination || '目标' },
      ui: { onTicketOpen: ticket => onOpen?.(ticket.type || 'issue', ticket.number, ...(ticket.effortId ? [ticket.effortId] : [])) } }),
      view.hasMore ? h('button', { type: 'button', onClick: () => onNext?.(view.page + 1) }, labels.nextTickets ?? '下一页子票') : null)
    const sections = view.sections.map((section, index) => h('section', {
      key: `section-${index}`, className: 'msd-content-section',
    }, h('h3', null, labels[section.label] ?? section.label),
    (index === 0 && (kind === 'issue' || kind === 'map'))
      ? h(ProjectBody, { body: section.body, emptyText: labels.empty || '无', emptyWhenBlank: false })
      : h(kind === 'git' || kind === 'diff' ? 'pre' : 'p', null, section.body || labels.empty || '无')))
    const comments = kind === 'issue' ? h('section', { className: 'msd-content-comments' },
      h(Details.issueComments, { data: { comments: view.comments || [], loaded: Array.isArray(data.comments),
        loadingText: '尚未取得' }, labels }))
      : view.comments?.length ? h('section', { className: 'msd-content-comments' },
      h('h3', null, labels.comments ?? '评论'),
      view.comments.map((comment, index) => h(ProjectComment, { key: `comment-${index}`,
        comment, className: 'msd-content-comment', unknownAuthor: labels.unknownAuthor || '未知作者',
        emptyText: labels.empty || '无' }))) : null
    const renderRow = item => {
      const facts = [item.type === 'pr' ? (labels.prStates?.[item.state] ?? item.state) : item.state,
        item.type === 'pr' && item.author && `@${item.author}`,
        ...item.labels, item.recommendation, item.dependencySummary,
        item.type === 'pr' && item.updatedAt?.slice(0, 10)].filter(Boolean)
      const prColor = prColors[item.state] || prColors.closed
      const prContents = item.type === 'pr' ? [
        h('span', { key: 'heading', className: 'msd-pr-heading' },
          h('span', { className: 'msd-pr-number', style: { color: prColor, borderColor: prColor } }, `#${item.number}`),
          h(ProjectIdentity, { className: 'msd-pr-title', title: item.title }),
          h('span', { className: 'msd-pr-state', style: { color: prColor, borderColor: prColor,
            background: `color-mix(in srgb, ${prColor} 15%, transparent)` } }, labels.prStates?.[item.state] ?? item.state)),
        h('span', { key: 'meta', className: 'msd-pr-meta' },
          item.author ? h('span', { className: 'msd-pr-author' },
            h('svg', { width: 10, height: 10, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
              h('path', { fill: 'currentColor', d: 'M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 2c-3.1 0-5 1.7-5 4v1h10v-1c0-2.3-1.9-4-5-4Z' })),
            `@${item.author}`) : null,
          item.labelDetails.map((label, index) => {
            const color = hexColor(labelColors[label.name] || label.color)
            return h('span', { key: `label-${index}`, className: 'msd-pr-label',
              style: color ? { color, borderColor: color,
                background: `color-mix(in srgb, ${color} 18%, transparent)` } : undefined }, label.name)
          }),
          item.updatedAt ? h('span', { className: 'msd-pr-updated' }, item.updatedAt.slice(0, 10)) : null),
      ] : null
      return h(ProjectRow, {
      key: `${item.type}-${item.effortId}-${item.key}`,
      className: `msd-content-row${item.type === 'pr' ? ' msd-pr-row' : ''}`,
      'data-msd-pr-state': item.type === 'pr' ? item.state : undefined,
      'aria-label': `#${item.key} ${item.title}`,
      onOpen: () => onOpen?.(item.type, item.number, ...(item.effortId ? [item.effortId] : [])),
    }, h(ProjectRowHeader, null, ...(prContents || [
      h(ProjectIdentity, { as: 'strong', number: item.key, title: item.title, showNumber: true }),
      facts.length ? h('span', { className: 'msd-content-row-facts' }, facts.join(' · ')) : null])),
      renderActions ? h(ProjectRowFooter, null, renderActions(item)) : null)
    }
    const rows = view.rows.map(renderRow)
    const relations = kind === 'issue' && view.relations ? [
      view.relations.parent ? h(ProjectRelations, { key: 'parent', label: labels.parent || '父级',
        items: [view.relations.parent], onOpen: item => onOpen?.(item.type || 'issue', item.number),
        classNames: { relation: 'parent' } }) : view.relations.parentKnown === false
          ? h(ProjectRelations, { key: 'parent', label: labels.parent || '父级', items: [], showEmpty: true,
            emptyText: labels.parentUnknown || '父级尚未取得', classNames: { relation: 'parent' } }) : null,
      (view.relations.children?.length || view.relations.childrenPage > 1 || view.relations.childrenHasMore)
        ? h(ProjectRelations, { key: 'children', label: labels.children || '子票',
        headingText: view.relations.childrenKnown === false ? (labels.childrenUnknown || '子票暂不可用') : null,
        items: view.relations.children, onOpen: item => onOpen?.(item.type || 'issue', item.number),
        page: view.relations.childrenPage, hasMore: view.relations.childrenHasMore,
        onPage: onNextChildren,
        previousLabel: labels.previousChildren || '上一页子票', nextLabel: labels.nextChildren || '下一页子票',
        emptyText: labels.noChildrenOnPage || '本页没有子票', showEmpty: true,
        footer: view.relations.childrenCapped && view.url
          ? h('a', { href: view.url, target: '_blank', rel: 'noreferrer' },
            labels.childrenCap || '更多子票请在 GitHub 查看') : null,
        classNames: { relation: 'children' } }) : view.relations.childrenKnown === false
          ? h(ProjectRelations, { key: 'children', label: labels.children || '子票', items: [], showEmpty: true,
            emptyText: labels.childrenUnknown || '子票尚未取得', classNames: { relation: 'children' } }) : null,
      view.relations.blockedBy?.length ? h(ProjectRelations, { key: 'blocked-by', label: labels.blockedBy || '阻塞关系',
        items: view.relations.blockedBy, onOpen: item => onOpen?.(item.type || 'issue', item.number),
        classNames: { relation: 'blocked-by' } }) : null,
    ] : null
    return h('div', { className: 'msd-content', 'data-msd-view': kind },
      kind === 'git' && view.initialized ? h(GitIdentity, {
        name: labels.gitName ?? 'Git',
        branch: String(data.status || '').match(/^## (.+)/m)?.[1]?.split('...')[0]?.trim() ?? '',
      }) : null,
      kind === 'issue' ? h(Details.issueDetail, { data: {
        issue: data.issue || {}, labels: data.issue?.labels || [], open: String(data.issue?.state || '').toUpperCase() === 'OPEN',
        stateColor: String(data.issue?.state || '').toUpperCase() === 'OPEN' ? '#3fb950' : '#8b949e',
        stateLabel: data.issue?.state || '', bodyLoaded: true,
      }, labels: { ...labels, body: labels.body || '正文' } })
        : view.title ? h('header', { className: 'msd-content-heading' },
        h(ProjectIdentity, { as: 'h2', number: view.number, title: view.title, showNumber: true }),
        view.state ? h('p', null, kind === 'pr' ? (labels.prStates?.[view.state] ?? view.state) : view.state) : null,
        view.labels?.length ? h('p', { className: 'msd-content-labels' }, view.labels.join(' · ')) : null) : null,
      view.frontierCount != null ? h('p', { className: 'msd-content-frontier' },
        (labels.frontier ?? '本页可执行：{count}；依赖未知的条目不计入可执行。').replace('{count}', String(view.frontierCount))) : null,
      kind === 'issue' ? null : sections,
      relations,
      comments,
      kind === 'map' && data.map && rows.length ? h(ProjectHierarchy, {
        layers: view.layers || [{ number: 1, title: labels.tickets || '子票', tickets: view.rows }],
        renderTicket: renderRow,
      }) : rows.length ? h('div', { className: 'msd-content-rows' }, rows)
        : !view.title && ['board', 'issues', 'map', 'prs'].includes(kind)
          ? h('p', null, labels.noRows ?? '本页没有可显示的条目。') : null,
      view.hasMore ? h('button', { type: 'button', onClick: () => onNext?.(view.page + 1) },
        kind === 'issue' ? (labels.nextComments ?? '下一页评论')
          : kind === 'map' && data.map ? (labels.nextTickets ?? '下一页子票')
            : (labels.nextPage ?? '下一页')) : null)
  }
}
