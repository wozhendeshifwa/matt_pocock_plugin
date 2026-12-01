// The frozen client's list controller keeps filtering, paging and write
// actions. The visible row content is assembled by the shared React renderer.
export function adaptListContent(client) {
  const start = client.indexOf('const listIssueRow = function (h, st, x, isOpen, narrow, blockOf, colorOf, multiEffort) {')
  const end = client.indexOf('\n} /**', start)
  if (start < 0 || end < 0) throw new Error('List row function boundary changed')
  const returnStart = client.indexOf('      return h(Tip,', start)
  if (returnStart < 0 || returnStart > end) throw new Error('List row return boundary changed')
  const actionsStart = client.indexOf("h('div', { style: { display: 'flex', alignItems: 'center', gap: 3, flex: '0 1 auto'", returnStart)
  const actionsEnd = client.indexOf('\n          ]),\n        ]),\n      ]))', actionsStart)
  if (actionsStart < 0 || actionsEnd < 0 || actionsEnd > end) throw new Error('List action group boundary changed')
  const actions = client.slice(actionsStart, actionsEnd) + '\n          ])'
  const replacement = `      const actionsNode = ${actions};
      return h(SharedProjectContent, {
        kind: 'list-row',
        data: {
          identity: idOf(x), number: x.number, key: x.key, title: x.title,
          isMap, isOpen, multiEffort, effortId: effortOf(x),
          mapStats: mapObj && mapObj.stats, mapClosed,
          numberColor: numColor, flashClass: _flashCls,
          closedTitleColor: 'var(--dsw-alias-label-secondary,#a1a1aa)',
          writePending: truthWriteWindowOpen(st.writeAt && (st.writeAt[String(x.number)] || st.writeAt[idOf(x)]), Date.now()),
          author: x.author, viewerLogin: ((st.snapshot && (st.snapshot.viewer && st.snapshot.viewer.login || st.snapshot.viewerLogin)) || ''),
          authorColor: x.author && x.author.login ? authorColor(x.author.login) : '',
          authorBackground: x.author && x.author.login ? hexA(authorColor(x.author.login), 0.18) : '',
          blocked, blockedMap: blk && blk.map, specProgress: specInfo(st, x) && (!specTagged(x) || !specComplete(specInfo(st, x))) ? specCount(specInfo(st, x)) : '',
          signals: [
            specOpenWork(st, x) && x.state === 'CLOSED' ? { kind: 'spec-status', text: specStateText(st, x) } : null,
            specFor(st, x) ? { kind: 'spec-owner', text: (specTagged(specFor(st, x)) ? '所属规格 #' : '所属父票 #') + specFor(st, x).number } : null,
            specDependenciesUnknown(st, x) ? { kind: 'dependencies-unknown', text: '依赖读取未知 · 暂停执行' } : null,
            !specDependenciesUnknown(st, x) && specExecutionHeld(st, x)
              ? { kind: 'dependencies-blocked', text: '被阻塞 · ' + (x.dependenciesRead?.openKeys || []).map(key => '#' + key).join('、') } : null,
          ].filter(Boolean),
          labels: labels.map(function (l) { const info = l.name === 'spec' ? specInfo(st, x) : null; return {
            name: l.name, text: info ? specLabel(info) : l.name, specCount: info ? specCount(info) : '',
            color: l.color, background: hexA(l.color, 0.18), border: darken(l.color, 0.16),
          } }),
          text: {
            rowTip: (isMap && mapObj) ? tr('list.mapTitle') : tr('list.issueDetailTitle'),
            mapChip: tr('list.mapChip'), writing: tr('truth.writing'), fullTitle: tr('tip.header.fullTitle'),
            closed: tr('map.subClosed'), tagsTitle: tr('list.tagsTitle', { names: allNames }),
            blocked: tr('list.blocked'),
            blockedTip: (blk && (blk.map === null || blk.map === undefined))
              ? tr('map.subBlocked', { who: blockedTip }) : tr('list.blockedTitle', { by: blockedTip }),
          },
        },
        classes: {
          row: 'dsws-aggrow', idColumn: 'dsws-idcol', mapChip: 'dsws-chip dsws-chip-m',
          effort: 'dsws-chip dsws-eff', number: 'dsws-idnum', writing: 'dsws-chip dsws-writing',
          title: 'dsws-tt-wrap', ring: 'dsws-ring', ringText: 'dsws-ring-txt',
          chip: 'dsws-chip', tags: 'dsws-tags', more: 'dsws-chip dsws-more',
          blocked: 'dsws-chip dsws-blocked', labelDataAttribute: 'data-dsws-labels',
        },
        Tip, Icon: Ic, chipProps, actions: actionsNode,
        onMore: openPop,
        onBlocked: function (e) { e.stopPropagation(); openBlocked(blk) },
        onOpen: function () {
          if (isMap && mapObj) setActiveMap(st, x.number, effortOf(x));
          else setActiveIssue(st, x.number, effortOf(x));
        },
      })`
  return client.slice(0, returnStart) + replacement + client.slice(end)
}
