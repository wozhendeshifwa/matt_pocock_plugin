import { projectView } from './project-view.mjs'
import { createProjectBody } from './project-body.mjs'
import { createProjectIdentity } from './project-identity.mjs'
import { createProjectHierarchy } from './project-hierarchy.mjs'
import { createProjectRelations } from './project-relations.mjs'
import { createProjectComment } from './project-comment.mjs'
import { createProjectRow } from './project-row.mjs'
import { createGitIdentity } from './git-identity.mjs'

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
  const prColors = { open: '#3fb950', closed: '#8b949e', merged: '#c084fc', draft: '#8b949e' }
  const hexColor = value => /^[0-9a-f]{6}$/i.test(String(value || '').replace(/^#/, ''))
    ? `#${String(value).replace(/^#/, '')}` : ''

  return function ProjectContent(props) {
    // The frozen Codex/DSH client supplies navigation and write controls. Its
    // content slots still render through this same React content contract.
    const { slot, children, ...slotProps } = props
    if (slot === 'row') return h(ProjectRow, slotProps, children)
    if (slot === 'row-header') return h(ProjectRowHeader, slotProps, children)
    if (slot === 'row-footer') return h(ProjectRowFooter, slotProps, children)
    if (slot === 'identity') return h(ProjectIdentity, slotProps, children)
    if (slot === 'body') return h(ProjectBody, slotProps, children)
    if (slot === 'hierarchy') return h(ProjectHierarchy, slotProps, children)
    if (slot === 'relation') return h(ProjectRelations, slotProps, children)
    if (slot === 'comment') return h(ProjectComment, slotProps, children)
    if (slot === 'git-identity') return h(GitIdentity, slotProps, children)
    const { kind, data, onOpen, onNext, onNextChildren, renderActions, labels = {}, labelColors = {} } = props
    const view = projectView(kind, data)
    if (view.unavailable) return h('p', { className: 'msd-content-unavailable' }, view.unavailable)
    const sections = view.sections.map((section, index) => h('section', {
      key: `section-${index}`, className: 'msd-content-section',
    }, h('h3', null, labels[section.label] ?? section.label),
    (index === 0 && (kind === 'issue' || kind === 'map'))
      ? h(ProjectBody, { body: section.body, emptyText: labels.empty || '无', emptyWhenBlank: false })
      : h(kind === 'git' || kind === 'diff' ? 'pre' : 'p', null, section.body || labels.empty || '无')))
    const comments = view.comments?.length ? h('section', { className: 'msd-content-comments' },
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
      view.title ? h('header', { className: 'msd-content-heading' },
        h(ProjectIdentity, { as: 'h2', number: view.number, title: view.title, showNumber: true }),
        view.state ? h('p', null, kind === 'pr' ? (labels.prStates?.[view.state] ?? view.state) : view.state) : null,
        view.labels?.length ? h('p', { className: 'msd-content-labels' }, view.labels.join(' · ')) : null) : null,
      view.frontierCount != null ? h('p', { className: 'msd-content-frontier' },
        (labels.frontier ?? '本页可执行：{count}；依赖未知的条目不计入可执行。').replace('{count}', String(view.frontierCount))) : null,
      sections,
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
