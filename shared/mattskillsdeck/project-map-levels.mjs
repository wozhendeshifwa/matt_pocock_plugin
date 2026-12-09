// A map level is the longest known dependency path among its displayed children.
// Unknown edges and cycles stay in a separate group instead of implying readiness.
export function projectMapLevels(tickets) {
  const byNumber = new Map(tickets.map(item => [item.number, item]))
  const cache = new Map()
  const visiting = new Set()
  function depth(item) {
    if (cache.has(item.number)) return cache.get(item.number)
    if (visiting.has(item.number) || item.dependencies?.known !== true) return null
    visiting.add(item.number)
    let result = 0
    for (const blocker of item.dependencies.blockedBy ?? []) {
      const parent = byNumber.get(blocker.number)
      if (!parent) { result = null; break }
      const parentDepth = depth(parent)
      if (parentDepth === null) { result = null; break }
      result = Math.max(result, parentDepth + 1)
    }
    visiting.delete(item.number)
    cache.set(item.number, result)
    return result
  }
  const groups = new Map()
  for (const ticket of tickets) {
    const level = depth(ticket)
    if (!groups.has(level)) groups.set(level, [])
    groups.get(level).push(ticket)
  }
  return [...groups.entries()].sort(([a], [b]) => a === null ? 1 : b === null ? -1 : a - b)
    .map(([level, items]) => ({ number: level === null ? '?' : level + 1,
      title: level === null ? '依赖未知' : `第 ${level + 1} 层`, tickets: items }))
}
