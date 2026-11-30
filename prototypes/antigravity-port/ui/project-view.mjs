import { projectView } from '../../../shared/mattskillsdeck/project-view.mjs'

function element(doc, tag, text, className) {
  const node = doc.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

function appendSection(root, section, code = false) {
  const doc = root.ownerDocument
  const box = element(doc, 'section', undefined, 'project-section')
  box.append(element(doc, 'h3', section.label))
  box.append(element(doc, code ? 'pre' : 'p', section.body || '无'))
  root.append(box)
}

export function renderProjectView(root, kind, data, { open, next } = {}) {
  const view = projectView(kind, data)
  const doc = root.ownerDocument
  if (view.unavailable) {
    root.append(element(doc, 'p', view.unavailable))
    return view
  }
  if (view.title) {
    root.append(element(doc, 'h2', `#${view.number} ${view.title}`))
    if (view.state) root.append(element(doc, 'p', view.state))
    if (view.labels?.length) root.append(element(doc, 'p', view.labels.join(' · '), 'project-labels'))
  }
  if (view.frontierCount !== null && view.frontierCount !== undefined) {
    root.append(element(doc, 'p', `本页可执行：${view.frontierCount}；依赖未知的条目不计入可执行。`))
  }
  for (const section of view.sections) appendSection(root, section, kind === 'git' || kind === 'diff')
  if (view.comments?.length) {
    const comments = element(doc, 'section')
    comments.append(element(doc, 'h3', '评论'))
    for (const comment of view.comments) {
      const article = element(doc, 'article', undefined, 'project-comment')
      article.append(element(doc, 'strong', comment.author || '未知作者'))
      article.append(element(doc, 'p', comment.body || '无内容'))
      comments.append(article)
    }
    root.append(comments)
  }
  if (view.rows.length === 0 && ['board', 'issues', 'map', 'prs'].includes(kind) && !view.title) {
    root.append(element(doc, 'p', '本页没有可显示的条目。'))
  }
  for (const item of view.rows) {
    const button = element(doc, 'button', undefined, 'item')
    button.type = 'button'
    button.append(element(doc, 'strong', `#${item.number} ${item.title}`))
    const facts = [item.state, ...item.labels, item.recommendation].filter(Boolean)
    if (facts.length) button.append(element(doc, 'span', facts.join(' · '), 'project-row-facts'))
    button.onclick = () => open?.(item.type, item.number)
    root.append(button)
  }
  if (view.hasMore) {
    const button = element(doc, 'button', kind === 'issue' ? '下一页评论' : kind === 'map' && data.map ? '下一页子票' : '下一页')
    button.type = 'button'
    button.onclick = () => next?.(view.page + 1)
    root.append(button)
  }
  return view
}
