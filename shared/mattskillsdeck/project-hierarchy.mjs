// Hosts calculate levels, fog and navigation. This component owns the common
// hierarchy structure and leaves ticket actions to the verified host adapter.
export function createProjectHierarchy(React) {
  const h = React.createElement
  return function ProjectHierarchy({ layers, renderTicket, renderGate, renderTitle,
    classNames = {}, emptyText = '' }) {
    if (!layers?.length) return emptyText ? h('p', null, emptyText) : null
    return layers.map((layer, index) => {
      const number = layer.number ?? index + 1
      const tickets = layer.tickets ?? []
      return h(React.Fragment, { key: layer.key ?? number },
        h('div', { className: `${classNames.box ?? 'msd-layer'}${layer.current ? ` ${classNames.current ?? 'current'}` : ''}` },
          h('div', { className: classNames.heading ?? 'msd-layer-heading' },
            renderTitle ? renderTitle(layer, number) : [
              h('span', { key: 'number', className: classNames.number ?? 'msd-layer-number' }, String(number)),
              h('span', { key: 'title', className: classNames.title ?? 'msd-layer-title' }, layer.title ?? `第 ${number} 层`),
            ]),
          h('div', { className: classNames.tickets ?? 'msd-layer-tickets' },
            tickets.map((ticket, ticketIndex) => h(React.Fragment,
              { key: ticket.key ?? ticket.number ?? ticketIndex }, renderTicket(ticket, layer))))),
        renderGate?.(layer, index) ?? null)
    })
  }
}
