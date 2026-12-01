// The content and its empty state are shared; each host supplies trusted
// formatting and its own container style without moving permission logic here.
export function createProjectBody(React) {
  return function ProjectBody({ body, renderBody, emptyText = '无', emptyWhenBlank = true, as = 'p', className, style }) {
    const content = typeof body === 'string' ? body : ''
    const hasBody = emptyWhenBlank ? content.trim().length > 0 : content.length > 0
    return React.createElement(as, { className, style },
      hasBody ? (renderBody ? renderBody(content) : content) : emptyText)
  }
}
