import { createProjectBody } from './project-body.mjs'

export function createProjectComment(React) {
  const h = React.createElement
  const Body = createProjectBody(React)
  return function ProjectComment({ comment, renderBody, renderAuthorIcon,
    className, style, styles = {}, unknownAuthor = 'ghost', emptyText = '' }) {
    const author = comment.author || unknownAuthor
    return h('article', { className, style, 'data-msd-comment': true },
      h('header', { style: styles.header },
        renderAuthorIcon?.() ?? null,
        h('span', { style: styles.author }, `@${author}`),
        comment.association ? h('span', { className: styles.associationClass, style: styles.association }, comment.association) : null,
        h('span', { style: { flex: 1 } }),
        comment.date ? h('time', { style: styles.date, dateTime: comment.date }, comment.date.slice(0, 10)) : null),
      h(Body, { as: 'div', body: comment.body ?? '', emptyWhenBlank: false,
        emptyText, renderBody, style: styles.body }))
  }
}
