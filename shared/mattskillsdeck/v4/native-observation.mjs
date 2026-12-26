import { iconFromPath } from './aurora-symbols.mjs'

// Read the rendered labels, never substitute the card model for missing DOM.
export function captureLines(root,lang) {
  const text = (node,selector) => node.querySelector(selector)?.textContent
  const cards = [...root.querySelectorAll('.au-map .au-stop')]
  const nodes = cards.map(card => [
    text(card,'.au-stop-meta b'), iconFromPath(card.querySelector('.au-stop-meta path')?.getAttribute('d')),
    text(card,'.au-stop-meta span'), text(card,'.au-stop-title')
  ])
  const active = cards.filter(card => card.getAttribute('aria-pressed') === 'true')
  const selected = active.length===1 ? text(active[0],'.au-stop-meta b') : null
  const heading = text(root,'.au-inspect b')
  const prefix = lang === 'en' ? 'Waiting on ' : '等待前置条件 '
  const source = text(root,'.au-inspect p + p')
  return {lang,nodes,selected,heading:heading ?? null,
    detail:text(root,'.au-inspect p'), blockers:source===undefined ? [] :
      source.startsWith(prefix) ? source.slice(prefix.length).split(' · ') : null}
}

// This module is shared by the rendered panel and the executor. A refresh
// collects a fact, never a verdict or permission to operate the composer.
export function refreshObservation(request, loaded) {
  const { id, fingerprint, head, check } = request
  const { projectId, map, build } = loaded
  return { id, fingerprint, head, host:check.host, loaded,
    actual: '刷新后仍显示项目 ' + projectId + '、地图 ' + map + '、构建 ' + build }
}

export function capturedChecks(before, after, beforeRun, afterRun, host, build, loaded) {
  if (!beforeRun || beforeRun.paused || !afterRun || afterRun.paused || beforeRun.map !== afterRun.map ||
      before.projectId !== after.projectId || before.head !== after.head || before.revision !== after.revision) return []
  if (loaded?.source !== host + ':factory-panel' || loaded.build !== build || loaded.projectId !== after.projectId ||
      loaded.map !== afterRun.map || loaded.head !== after.head) return []
  const prior = new Map((beforeRun.schedule?.requests ?? []).map(row=>[row.id,row]))
  return (afterRun.schedule?.requests ?? []).filter(row =>
    row.head === after.head && row.check.stage === 'native' && row.check.host === host &&
    ['pending','blocked'].includes(row.status) && prior.get(row.id)?.fingerprint === row.fingerprint)
    .map(row=>refreshObservation(row,loaded))
}
