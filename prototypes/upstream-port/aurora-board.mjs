// A scoped, read-only projection of the mounted board. Reuse the native stack,
// its capability gates and the canonical parent fold. Keep drafts in the dock.
function publishBoard(bridge, s, sessionId, groups, showPr, gated, dock) {
  if (!bridge || !bridge.matches(s.cwd, sessionId)) return
  const snapshot = s.snapshot
  const repo = snapshot?.repository?.name || [snapshot?.repo?.owner, snapshot?.repo?.name].filter(Boolean).join('/')
  const available = !gated && !!snapshot && s.snapMode === 'real'
  const view = { ...s, specSearch: '', issuePages: {} }
  const tickets = available ? ticketRowsOf(snapshot.issues || []) : []
  const roots = available ? specListRows(view, tickets) : []
  const nav = available && s.tab === 'list' && peekNav(s)
  const selected = nav && tickets.find(x => String(x.number) === String(nav.n) && effortOf(x) === String(nav.effortId || ''))
  const rows = roots.filter(x => x.state !== 'CLOSED' || specOpenWork(view, x)).map(x => ({
    id: specIdentity(x), number: x.number, title: x.title, map: !!findGroupByIdentity(groups, x.number, effortOf(x)),
    blocked: !!x.blockedBy?.length, parent: specOwnerLabel(view, x),
  }))
  const capabilities = { list: true, skills: true, checks: true, pr: showPr, versionControl: vcTabVisible(s) }
  const valid = () => bridge.matches(s.cwd, sessionId) && s.snapshot === snapshot
  return bridge.publish({
    rows, repo, available, capabilities, tab: s.tab,
    selected: selected ? specIdentity(selected) : null,
    // Use only the bound board's current snapshot, including non-root tickets.
    // No background issue fetch, and no ticket text in document maintenance prompts.
    knowledgeRows() {
      if (!valid() || !available) return []
      return tickets.map(row => ({
        id: specIdentity(row), number: row.number, title: row.title, map: !!findGroupByIdentity(groups, row.number, effortOf(row)),
        text: String(row.body || '').slice(0, 32000),
      }))
    },
    visitReference(id) {
      const row = valid() && available && tickets.find(x => specIdentity(x) === id)
      if (!row) return false
      s.tab = 'list'
      if (findGroupByIdentity(groups, row.number, effortOf(row))) setActiveMap(s, row.number, effortOf(row))
      else setActiveIssue(s, row.number, effortOf(row))
      return true
    },
    visit(tab, id) {
      if (!valid() || !Object.hasOwn(capabilities, tab) || !capabilities[tab]) return false
      const row = id && roots.find(x => specIdentity(x) === id)
      if (id && !row) return false
      s.tab = tab
      if (row) {
        if (findGroupByIdentity(groups, row.number, effortOf(row))) setActiveMap(s, row.number, effortOf(row))
        else setActiveIssue(s, row.number, effortOf(row))
      } else if (tab === 'list') clearNavStack(s)
      else emit(s)
      if (!snapFresh(s)) loadSnapshot(s, false)
      return true
    },
    search() {
      if (!valid()) return
      dock.current?.querySelector('input[type="search"], [role="searchbox"]')?.focus()
    },
  })
}

export function adaptAuroraBoard(source) {
  const replace = (anchor, next) => {
    if (source.split(anchor).length !== 2) throw new Error('Aurora dock boundary changed · ' + anchor)
    source = source.replace(anchor, () => next)
  }
  const tab = 'const DeckSidebarTab = function (props) {'
  replace(tab, publishBoard.toString() + '\n    ' + tab)
  replace('h(DetailsDock, { sessionId: sessionId })', 'h(DetailsDock, { sessionId: sessionId, aurora: props.aurora })')
  const gate = 'const _showBackendFullscreen = _isPending || _isOther'
  replace(gate, gate + '\n      React.useEffect(function () {\n' +
    '        return publishBoard(props.aurora, s, sid, groups, showPrTab, _showBackendFullscreen, dockRef)\n' +
    '      }, [props.aurora, s, sid, s.tick, s.cwd, s.snapshot, s.snapMode, s.tab, showPrTab, _showBackendFullscreen])')
  return source
}
