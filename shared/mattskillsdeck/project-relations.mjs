import { createProjectIdentity } from './project-identity.mjs'

// A relation remains a navigable item even when its title or state is unknown.
// The host supplies routing and styling; the shared tree owns the relationship.
export function createProjectRelations(React) {
  const h = React.createElement
  const Identity = createProjectIdentity(React)
  return function ProjectRelations({ label, headingText, headingAs = 'h3', items, total = items?.length ?? 0,
    unavailableText, emptyText, showEmpty = false, onOpen, renderLeading, renderTitle, renderState,
    page = 1, hasMore = false, onPage, previousLabel = '上一页', nextLabel = '下一页', footer,
    classNames = {}, styles = {}, attributes = {} }) {
    if (!items?.length && !total && !showEmpty) return null
    return h('section', { className: classNames.section, style: styles.section,
      'data-msd-relation': classNames.relation ?? 'related', ...attributes },
      h(headingAs, { className: classNames.heading, style: styles.heading },
        headingText ?? `${label} ${total ?? '?'}${!items?.length && unavailableText ? unavailableText : ''}`),
      h('div', { className: classNames.list, style: styles.list },
        (items ?? []).map((item, index) => {
          const title = item.title || `#${item.number}`
          const activate = () => onOpen?.(item)
          return h('div', { key: item.key ?? `${item.effortId ?? ''}#${item.number ?? index}`,
            className: classNames.row, style: styles.row, role: 'button', tabIndex: 0,
            'aria-label': `#${item.number} ${item.title || ''}`.trim(),
            onClick: activate,
            onKeyDown: event => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                activate()
              }
            } },
            h('div', { className: classNames.content, style: styles.content },
              renderLeading?.(item) ?? null,
              h(Identity, { as: 'span', number: item.number, title: '', showNumber: true,
                className: classNames.number, style: typeof styles.number === 'function' ? styles.number(item) : styles.number }),
              renderTitle ? renderTitle(item, title) : h(Identity, { title,
                className: classNames.title, style: styles.title }),
              renderState?.(item) ?? null))
        })),
      !items?.length && emptyText ? h('p', null, emptyText) : null,
      onPage && (page > 1 || hasMore) ? h('nav', { 'aria-label': label, className: classNames.pagination },
        page > 1 ? h('button', { type: 'button', onClick: () => onPage(page - 1) }, previousLabel) : null,
        h('span', null, String(page)),
        hasMore ? h('button', { type: 'button', onClick: () => onPage(page + 1) }, nextLabel) : null) : null,
      footer ?? null)
  }
}
