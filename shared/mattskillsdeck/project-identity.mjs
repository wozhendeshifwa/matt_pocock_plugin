export function createProjectIdentity(React) {
  return function ProjectIdentity({ number, title, showNumber = false, as = 'span', className, style }) {
    const label = String(title ?? '')
    const text = showNumber && number != null ? `#${number} ${label}`.trim() : label
    return React.createElement(as, { className, style }, text)
  }
}
