import { projectView } from './project-view.mjs'
import { createProjectBody } from './project-body.mjs'
import { createProjectIdentity } from './project-identity.mjs'
import { createProjectRow } from './project-row.mjs'

// React is supplied by each host so a single renderer can run in Codex/DSH
// and in the self-contained Antigravity MCP App without crossing host runtimes.
export function createProjectContent(React) {
  const h = React.createElement
  const ProjectBody = createProjectBody(React)
  const ProjectIdentity = createProjectIdentity(React)
  const { ProjectRow, ProjectRowHeader, ProjectRowFooter } = createProjectRow(React)

  return function ProjectContent({ kind, data, onOpen, onNext, renderActions, labels = {} }) {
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
      view.comments.map((comment, index) => h('article', { key: `comment-${index}`, className: 'msd-content-comment' },
        h('strong', null, comment.author || labels.unknownAuthor || '未知作者'),
        h('p', null, comment.body || labels.empty || '无')))) : null
    const rows = view.rows.map(item => h(ProjectRow, {
      key: `${item.type}-${item.effortId}-${item.key}`,
      className: 'msd-content-row',
      'aria-label': `#${item.key} ${item.title}`,
      onOpen: () => onOpen?.(item.type, item.number, item.effortId),
    },
    h(ProjectRowHeader, null,
      h(ProjectIdentity, { as: 'strong', number: item.key, title: item.title, showNumber: true }),
      [item.state, ...item.labels, item.recommendation].filter(Boolean).length
        ? h('span', { className: 'msd-content-row-facts' },
            [item.state, ...item.labels, item.recommendation].filter(Boolean).join(' · ')) : null),
    renderActions ? h(ProjectRowFooter, null, renderActions(item)) : null))
    return h('div', { className: 'msd-content', 'data-msd-view': kind },
      view.title ? h('header', { className: 'msd-content-heading' },
        h(ProjectIdentity, { as: 'h2', number: view.number, title: view.title, showNumber: true }),
        view.state ? h('p', null, view.state) : null,
        view.labels?.length ? h('p', { className: 'msd-content-labels' }, view.labels.join(' · ')) : null) : null,
      view.frontierCount != null ? h('p', { className: 'msd-content-frontier' },
        (labels.frontier ?? '本页可执行：{count}；依赖未知的条目不计入可执行。').replace('{count}', String(view.frontierCount))) : null,
      sections,
      comments,
      rows.length ? h('div', { className: 'msd-content-rows' }, rows)
        : !view.title && ['board', 'issues', 'map', 'prs'].includes(kind)
          ? h('p', null, labels.noRows ?? '本页没有可显示的条目。') : null,
      view.hasMore ? h('button', { type: 'button', onClick: () => onNext?.(view.page + 1) },
        kind === 'issue' ? (labels.nextComments ?? '下一页评论')
          : kind === 'map' && data.map ? (labels.nextTickets ?? '下一页子票')
            : (labels.nextPage ?? '下一页')) : null)
  }
}
