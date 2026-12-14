import { readFile } from 'node:fs/promises'
import { adaptArchitectureAction } from './architecture-action-client.mjs'
import { adaptCommentPagination } from './comment-pagination-client.mjs'
import { adaptContextRequests } from './context-request-client.mjs'
import { adaptDirectIssueActions } from './direct-issue-actions-client.mjs'
import { adaptIssueActions } from './issue-actions-client.mjs'
import { adaptNativeVisualSurfaces } from './native-visual-surface-client.mjs'
import { adaptRequirementChoice } from './requirement-choice-client.mjs'
import { adaptSkillCatalog } from './skill-catalog-client.mjs'
import { adaptSkillPreparation } from './skill-preparation-client.mjs'
import { adaptSkillPrefixes } from './skill-prefix-client.mjs'
import { adaptSkillSourceDisplay } from './skill-source-client.mjs'
import { adaptSpecList } from './spec-list-client.mjs'
import { adaptVersionControlPaths } from './version-control-style-client.mjs'
import { adaptBottomActionBar } from './bottom-action-bar-client.mjs'
import { MANAGED_SKILL_NAMES } from './managed-skill-catalog.mjs'

export const UPSTREAM_CLIENT_URL = new URL('../../vendor/mattskills-1.8.0-rc.7/lib/client.js', import.meta.url)

export async function buildAdaptedClient() {
  const original = await readFile(UPSTREAM_CLIENT_URL, 'utf8')
  let adapted = adaptCommentPagination(original.replace(/\r\n/g, '\n'))

  const sandboxAnchor = '      const hasIssueDetail = topIssue !== null && topIssue !== undefined'
  if (adapted.split(sandboxAnchor).length !== 2) throw new Error('Issue selection boundary changed')
  adapted = adapted.replace(sandboxAnchor, sandboxAnchor + `
      React.useEffect(function () {
        const sandbox = ctx.get('sandboxTasks');
        if (sandbox) sandbox.setCurrentIssue(hasIssueDetail ? { number: topIssue, effortId: topEffort } : null);
      }, [topIssue, topEffort, hasIssueDetail]);
`)

  adapted = adaptSkillCatalog(adapted)
  adapted = adaptSkillPrefixes(adapted, MANAGED_SKILL_NAMES)
  adapted = adapted.replaceAll('在新会话打开，继承工作区并推进', '在新会话打开，核对项目后推进')
    .replaceAll('Open in new session to advance #{n}, carrying workspace', 'Open in new session to advance #{n}; check the project before sending')
    .replaceAll('Open in new session, carrying workspace', 'Open in new session; check the project before sending')
  adapted = adaptContextRequests(adapted)
  adapted = adaptSkillSourceDisplay(adapted)
  adapted = adaptIssueActions(adapted)
  adapted = adaptSpecList(adapted)
  adapted = adaptBottomActionBar(adapted)
  adapted = adaptDirectIssueActions(adapted)
  adapted = adaptRequirementChoice(adapted)
  adapted = adaptArchitectureAction(adapted)

  for (const [anchor, target] of [
    ['const inject = (st, text) => {', 'active'],
    ['const openTextInNewSession = function (st, text, title, opts) {', 'new'],
  ]) {
    if (adapted.split(anchor).length !== 2) throw new Error('Upstream action boundary changed: ' + anchor)
    adapted = adapted.replace(anchor, anchor + `
      const codexActions = ctx.get('codexActions');
      if (codexActions) {
        return Promise.resolve().then(() => codexActions.prefill(${JSON.stringify(target)}, text${target === 'new' ? ', opts' : ''}))
          .then(result => { flash(st, result?.status === 'filled' ? tr('toast.injected') : (${JSON.stringify(target)} === 'new' ? '已请求打开新草稿，请核对项目与输入框后发送。' : '已请求填入聊天输入框，请检查后发送。'), 'ok'); return true; })
          .catch(error => { flash(st, String(error && error.message || error), 'warn'); return false; });
      }
  `)
  }

  adapted = adapted.replace('const doHandoff = function (st) {', 'const doHandoff = async function (st) {')
  const handoffAck = "      inject(st, text)\n      flash(st, tr('toast.injectedHandoff'), 'ok')"
  if (adapted.split(handoffAck).length !== 2) throw new Error('Handoff acknowledgment boundary changed')
  adapted = adapted.replace(handoffAck, '      if (await inject(st, text) === false) return;')
  adapted = adaptSkillPreparation(adapted)
  adapted = adaptVersionControlPaths(adapted)
  adapted = adaptNativeVisualSurfaces(adapted)

  // A map ticket is present in the map payload, but that does not make it a
  // row in the Issue list. Keep it when a historical Issue page supplies it.
  const pagePoolAnchor = "        ;(Array.isArray(snap.maps) ? snap.maps : []).forEach(function (m) { (m && m.tickets || []).forEach(put) })"
  if (adapted.split(pagePoolAnchor).length !== 2) throw new Error('Historical Issue pool boundary changed')
  adapted = adapted.replace(pagePoolAnchor, '')
  const closedFoldAnchor = "(st.stateFilter === 'all' && !String(st.specSearch || '').trim() && closedRows.length) ?"
  if (adapted.split(closedFoldAnchor).length !== 2) throw new Error('Closed Issue fold boundary changed')
  adapted = adapted.replace(closedFoldAnchor, "(st.stateFilter === 'all' && !String(st.specSearch || '').trim() && (filteredFoldRows.length || (foldCounts && foldCounts.closed > 0) || (st.lblFilters || []).length > 0)) ?")
  const filteredClosedAnchor = "      const filteredClosed = showClosedList ? ((st.lblFilters && st.lblFilters.length) ? closedRows.filter(byLabel) : closedRows) : []"
  if (adapted.split(filteredClosedAnchor).length !== 2) throw new Error('Closed Issue filter boundary changed')
  adapted = adapted.replace(filteredClosedAnchor, filteredClosedAnchor + "\n      const filteredFoldRows = closedRows.filter(byLabel)")
  const foldSummaryAnchor = "tr('list.closedN', { n: foldCounts ? foldCounts.closed : closedRows.length, x: closedRows.length })"
  if (adapted.split(foldSummaryAnchor).length !== 2) throw new Error('Closed Issue summary boundary changed')
  adapted = adapted.replace(foldSummaryAnchor, "tr('list.closedN', { n: foldCounts ? foldCounts.closed : filteredFoldTotal, x: filteredFoldRows.length })")
  const foldCountsAnchor = "      const foldCounts = deckCountsOf(st, !!(((st.effFilters || []).length) || ((st.lblFilters || []).length)))"
  if (adapted.split(foldCountsAnchor).length !== 2) throw new Error('Closed Issue count boundary changed')
  adapted = adapted.replace(foldCountsAnchor, foldCountsAnchor + "\n      const foldPage = issuePageStatOf(st, 'list')\n      const singleLabel = (st.lblFilters || []).length === 1 && st.lblFilters[0] !== 'needs-triage' && !(st.effFilters || []).length\n      const scopedFold = (st.lblFilters || []).length || (st.effFilters || []).length\n      const filteredFoldTotal = singleLabel ? (foldPage.total == null ? '?' : foldPage.total) : (scopedFold && !(foldPage.pages && !foldPage.hasMore && !foldPage.trimmed) ? '?' : filteredFoldRows.length)")
  const foldRowsAnchor = "h('div', null, closedRows.map(function (x) { return listIssueRow(h, st, x, false, narrow, blockOf, colorOf, multiEffort) }))"
  if (adapted.split(foldRowsAnchor).length !== 2) throw new Error('Closed Issue rows boundary changed')
  adapted = adapted.replace(foldRowsAnchor, "h('div', null, filteredFoldRows.map(function (x) { return listIssueRow(h, st, x, false, narrow, blockOf, colorOf, multiEffort) }))")
  const pageSummaryAnchor = "closedPagesNode(h, st, closedRows.length)"
  if (adapted.split(pageSummaryAnchor).length !== 2) throw new Error('Closed page summary boundary changed')
  adapted = adapted.replace(pageSummaryAnchor, "closedPagesNode(h, st, filteredFoldRows.length)")
  const pageTotalAnchor = "const n = (stat.total != null) ? stat.total : x"
  if (adapted.split(pageTotalAnchor).length !== 2) throw new Error('Closed page total boundary changed')
  adapted = adapted.replace(pageTotalAnchor, "const n = ((st.lblFilters || []).length === 1 && st.lblFilters[0] !== 'needs-triage' && !(st.effFilters || []).length) ? (stat.total == null ? '?' : stat.total) : (((st.lblFilters || []).length || (st.effFilters || []).length) ? ((stat.pages && !stat.hasMore && !stat.trimmed) ? x : '?') : ((stat.total != null) ? stat.total : x))")
  const pageArgsAnchor = "const args = { state: 'closed', cursor: cursor, limit: ISSUE_PAGE_LIMIT, effortId: effortId, backendId: '' }"
  if (adapted.split(pageArgsAnchor).length !== 2) throw new Error('Closed Issue page request boundary changed')
  adapted = adapted.replace(pageArgsAnchor, "const args = { state: 'closed', cursor: cursor, limit: ISSUE_PAGE_LIMIT, effortId: effortId, backendId: '', labels: ((st.lblFilters || []).length === 1 && st.lblFilters[0] !== 'needs-triage') ? st.lblFilters.slice() : [] }")
  // Keep p rejected for the original loader, which reports real failures and
  // guards against stale replies. Neither cleanup nor cache hydration owns it.
  const cleanup = 'p.finally(function(){ try{ const cur=pendingSnapshotByCwd.get(_mine.pendKey); if(cur && cur.promise===p) pendingSnapshotByCwd.delete(_mine.pendKey);}catch{} })'
  if (adapted.split(cleanup).length !== 2) throw new Error('Pending snapshot cleanup boundary changed')
  adapted = adapted.replace(cleanup, cleanup + '.catch(function(){})')
  // The reuse branch only hydrates on success. Handle rejection on this
  // observer alone, including when an unmounted panel discards a late reply.
  const reuseEnd = '          return snap\n        })\n      } catch (eReuse)'
  if (adapted.split(reuseEnd).length !== 2) throw new Error('Snapshot reuse boundary changed')
  adapted = adapted.replace(reuseEnd, reuseEnd.replace('})', '}, function(){})'))

  const snapshotInstallAnchor = '    st.snapshot = snap\n    try { if (snap.setupLayout'
  if (adapted.split(snapshotInstallAnchor).length !== 2) throw new Error('Snapshot install boundary changed')
  adapted = adapted.replace(snapshotInstallAnchor, "    const previousPageRevision = st.snapshot && (st.snapshot.version || st.snapshot.generatedMs)\n    const nextPageRevision = snap.version || snap.generatedMs\n    if (st.snapshot && st.snapshot !== snap && st.issuePages && (st.refreshing || (previousPageRevision && nextPageRevision && previousPageRevision !== nextPageRevision))) {\n      st.issuePages = {}\n      if (st.closedFoldOpen === true || st.stateFilter === 'closed') Promise.resolve().then(function () { loadIssuePage(st, { view: 'list' }) })\n    }\n" + snapshotInstallAnchor)
  const fanoutInstallAnchor = '                st2.snapshot = newSnap'
  if (adapted.split(fanoutInstallAnchor).length !== 2) throw new Error('Snapshot fanout boundary changed')
  adapted = adapted.replace(fanoutInstallAnchor, "                if (st2.issuePages) { st2.issuePages = {}; if (st2.closedFoldOpen === true || st2.stateFilter === 'closed') Promise.resolve().then(function () { loadIssuePage(st2, { view: 'list' }) }) }\n" + fanoutInstallAnchor)

  const cacheAnchor = 'const diskGetSnapshot = function (k) {'
  const boardAnchor = '          // 这一行右侧两个各自独立的控件'
  if (adapted.split(boardAnchor).length !== 2) throw new Error('Upstream board action boundary changed')
  adapted = adapted.replace(boardAnchor, "          h(CodexBoardActions, { key: 'actions', sessionId: sid }),\n" + boardAnchor)

  const boardComponentAnchor = 'const DeckSidebarTab = function (props) {'
  if (adapted.split(boardComponentAnchor).length !== 2) throw new Error('Upstream board component boundary changed')
  adapted = adapted.replace(boardComponentAnchor, `const CodexBoardActions = function (props) {
      const st = useStore(props.sessionId)
      const operations = ctx.get('draftOperations')
      React.useSyncExternalStore(operations.subscribe, operations.getSnapshot)
      const draftPending = operations.pending
      const en = tr('nav.handoff') === 'Handoff'
      return h('div', { className: 'mattskills-board-actions', role: 'group', 'aria-label': en ? 'Chat actions' : '聊天操作' }, [
        h('button', { key: 'fixate', type: 'button', className: 'dsws-btn', 'data-board-action': 'fixate', 'aria-label': tr('nav.word'), disabled: draftPending, title: tr('nav.fixateTitle'), onClick: function () { injectFixate(st) } }, Ic({ n: 'note', size: 14 })),
        h('button', { key: 'handoff', type: 'button', className: 'dsws-btn', 'data-board-action': 'handoff', 'aria-label': tr('nav.handoff'), disabled: draftPending, title: tr('nav.handoffTitle'), onClick: function () { doHandoff(st) } }, Ic({ n: 'handoff', size: 14 })),
        h('button', { key: 'new', type: 'button', className: 'dsws-btn', 'data-board-action': 'new', 'aria-label': en ? 'New chat' : '开新对话', disabled: draftPending || !!st.handoffSearching, title: st.handoffReady ? tr('nav.handoffReadyTitle') : tr('nav.handoffGreyTitle'), onClick: function () { doHandoffOpen(st) } }, Ic({ n: 'external-link', size: 14 })),
        h(DirectIssueActions, { key: 'draft-feedback', st, toolbar: true })
      ])
    }
    ` + boardComponentAnchor)

  if (adapted.split(cacheAnchor).length !== 2) throw new Error('Upstream snapshot hydration boundary changed')
  adapted = adapted.replace(cacheAnchor, cacheAnchor + `
      const snapshotCache = ctx.get('snapshotCache');
      if (snapshotCache) return snapshotCache.get(k);
`)

  const subscriptionAnchor = 'React.useEffect(() => sub(st, (n) => set(n)), [st])'
  if (adapted.split(subscriptionAnchor).length !== 2) throw new Error('Upstream store subscription boundary changed')
  adapted = adapted.replace(subscriptionAnchor, 'React.useEffect(() => { const off = sub(st, (n) => set(n)); set(st.tick); return off }, [st])')

  return { original, adapted }
}
