export function createProjectRow(React) {
  const h = React.createElement

  function ProjectRowHeader({ children }) {
    return h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, width: '100%' } }, children)
  }

  function ProjectRowFooter({ children }) {
    return h('div', { style: { marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, width: '100%' } }, children)
  }

  function ProjectRow({ onOpen, onClick, onKeyDown, children, ...attributes }) {
    const keyDown = event => {
      if (event.target !== event.currentTarget) return
      if (onKeyDown) return onKeyDown(event)
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.currentTarget.click()
    }
    return h('div', {
      tabIndex: 0,
      role: 'button',
      ...attributes,
      onClick: onClick ?? onOpen,
      onKeyDown: keyDown,
    }, children)
  }

  return { ProjectRow, ProjectRowHeader, ProjectRowFooter }
}
