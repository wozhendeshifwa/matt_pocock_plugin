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
      view.comments.map((comment, index) => h(ProjectComment, { key: `comment-${index}`,
        comment, className: 'msd-content-comment', unknownAuthor: labels.unknownAuthor || '未知作者',
        emptyText: labels.empty || '无' }))) : null
    const renderRow = item => {
      const facts = [item.type === 'pr' ? (labels.prStates?.[item.state] ?? item.state) : item.state,
        item.type === 'pr' && item.author && `@${item.author}`,
        ...item.labels, item.recommendation, item.dependencySummary,
        item.type === 'pr' && item.updatedAt?.slice(0, 10)].filter(Boolean)
      return h(ProjectRow, {
      key: `${item.type}-${item.effortId}-${item.key}`,
      className: `msd-content-row${item.type === 'pr' ? ' dsws-aggrow' : ''}`,
      'data-msd-pr-state': item.type === 'pr' ? item.state : undefined,
      'aria-label': `#${item.key} ${item.title}`,
      onOpen: () => onOpen?.(item.type, item.number, ...(item.effortId ? [item.effortId] : [])),
    }, h(ProjectRowHeader, null,
      h(ProjectIdentity, { as: 'strong', number: item.key, title: item.title, showNumber: true }),
      facts.length ? h('span', { className: 'msd-content-row-facts' }, facts.join(' · ')) : null),
      renderActions ? h(ProjectRowFooter, null, renderActions(item)) : null)
    }
    const rows = view.rows.map(renderRow)
    const relations = kind === 'issue' && view.relations ? [
      view.relations.parent ? h(ProjectRelations, { key: 'parent', label: labels.parent || '父级',
        items: [view.relations.parent], onOpen: item => onOpen?.(item.type || 'issue', item.number),
        classNames: { relation: 'parent' } }) : view.relations.parentKnown === false
          ? h(ProjectRelations, { key: 'parent', label: labels.parent || '父级', items: [], showEmpty: true,
            emptyText: labels.parentUnknown || '父级尚未取得', classNames: { relation: 'parent' } }) : null,
      view.relations.children?.length ? h(ProjectRelations, { key: 'children', label: labels.children || '子票',
        headingText: view.relations.childrenHasMore ? (labels.childrenPartial || '子票（前 30 张，更多请在 GitHub 查看）') : null,
        items: view.relations.children, onOpen: item => onOpen?.(item.type || 'issue', item.number),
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
