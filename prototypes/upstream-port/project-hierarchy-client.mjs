import { readFile } from 'node:fs/promises'

function replaceBetween(source, start, end, replacement, label) {
  const first = source.indexOf(start)
  if (first < 0 || source.indexOf(start, first + 1) >= 0) throw new Error(`${label} start boundary changed`)
  const last = source.indexOf(end, first + start.length)
  if (last < 0) throw new Error(`${label} end boundary changed`)
  return source.slice(0, first) + replacement + source.slice(last)
}

export async function adaptProjectHierarchyRelations(client) {
  const files = ['project-hierarchy.mjs', 'project-relations.mjs', 'project-comment.mjs']
  const sources = await Promise.all(files.map(async file => (await readFile(
    new URL(`../../shared/mattskillsdeck/${file}`, import.meta.url), 'utf8'))
    .replace(/\r\n/g, '\n').replace(/^import .*\n/gm, '').replace(/^export /gm, '')))
  const mapAnchor = 'const MapDetail = ({ st, g, drill }) => {'
  if (client.split(mapAnchor).length !== 2) throw new Error('Map detail boundary changed')
  let adapted = client.replace(mapAnchor, `${sources.join('\n')}\n${mapAnchor}`)

  // The semantic map model below is rendered by ProjectContent. No host-built
  // ticket card or layer tree crosses this boundary.

  adapted = replaceBetween(adapted,
    "      const node = function (t) {",
    "      // 完成态：全 closed",
    `      const mapTicketActions = function (t, ticket) {
        if (t.state !== 'OPEN' || ticket.blocked) return null
        const actionColor = actionColorOf(t, colorOf)
        const url = issueUrlFor(st, t.number, effortOf(t))
        return [
          mkRowAction(st, t, false, colorOf),
          h(Tip, { content: tr('tip.newSession', { n: t.number }) }, h('button', {
            className: 'dsws-btn primary',
            onClick: function (e) { e.stopPropagation(); openInNewSession(st, t) },
            style: { textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3, padding: '1px 6px', fontSize: 11, flex: 'none', marginLeft: 4, background: actionColor, borderColor: 'transparent', color: isLightHex(actionColor) ? '#140a1e' : '#ffffff' },
          }, [Ic({ n: 'external-link', size: 10 }), h('span', null, tr('list.newSessionLabel'))])),
          /^https?:\\/\\//i.test(String(url || ''))
            ? h(Tip, { content: tr('list.openInTrackerTitle', { n: t.number }) }, h('a', {
                className: 'dsws-btn ghost', href: url, target: '_blank', rel: 'noreferrer',
                onClick: function (e) { e.stopPropagation() },
                style: { textDecoration: 'none', display: 'inline-flex', alignItems: 'center', padding: '2px 4px' },
                'aria-label': tr('list.openInTrackerTitle', { n: t.number }),
              }, Ic({ n: 'link', size: 11 })))
            : h(Tip, { content: tr('list.openInTrackerTitle', { n: t.number }) }, h('button', {
                className: 'dsws-btn ghost', 'aria-label': tr('list.openInTrackerTitle', { n: t.number }),
                onClick: function (e) { e.stopPropagation(); if (url && typeof host !== 'undefined' && host.call) host.call('wf.openPath', { path: url }) },
              }, Ic({ n: 'link', size: 11 }))),
        ]
      }
`, 'Map ticket content')

  adapted = replaceBetween(adapted,
    "      return h('div', { 'data-native-map': true }, [\n        // 顶部操作行拆到 MapDetailTop.js",
    "    }\n\n    // views/IssueDetailComments.js",
    `      return h(SharedProjectContent, {
        kind: 'map-detail',
        data: {
          map: m, decisions: decisions, fog: fogList, outOfScope: outOfScope,
          currentLayer: curLevel,
          allClosed: !!(effStats && effStats.total > 0 && effStats.closed === effStats.total),
          layers: levels.map(function (lv, i) { return {
            number: i + 1, current: i === curLevel, gate: gateState(i),
            title: tr('map.layer', { n: i + 1 }) + ' · ' + lv.open + ' open',
            tickets: (byLevel[i] || []).map(function (t) { return {
              item: t, key: idOf(t), className: nodeCls(t),
              closed: t.state === 'CLOSED', blocked: isFog(t),
              fog: isFog(t) || isFogTitle(t), blockerText: blockerNames(t, m),
            } }),
          } }),
        },
        labels: {
          progress: tr('map.progressCap'), notes: tr('map.notesCap'),
          noNotes: tr('list.noNotes'), noDestination: tr('list.noDest'),
          start: tr('map.startCap'), destination: tr('map.destCap'),
          decisions: tr('map.decisions', { n: decisions.length }).replace(/\\s*\\([^)]*\\)$/, ''),
          fog: tr('map.fog', { n: fogList.length }).replace(/\\s*\\([^)]*\\)$/, ''),
          outOfScope: tr('map.outOfScope', { n: outOfScope.length }).replace(/\\s*\\([^)]*\\)$/, ''),
        },
        ui: {
          classes: { mapProgress: 'dsws-layers', mapStart: 'dsws-start', mapLayerBox: 'dsws-layerbox',
            mapLayerHeading: 'dsws-layerTag', mapLayerTickets: 'dsws-layer', mapLayerNumber: 'dsws-layerNo',
            mapLayerTitle: 'dsws-layerTitle', mapGate: 'dsws-gate', mapEnd: 'dsws-dest' },
          renderTop: function () { return h(MapDetailTop, { st: st, m: m, navCrumb: navCrumb, effStats: effStats, goBack: goBack }) },
          renderHead: function () { return h(MapDetailHead, { st: st, m: m, mt: mt, multiEffort: multiEffort }) },
          renderError: function () { return m.error ? h('div', { style: { color: '#f87171', fontSize: 11, marginBottom: 6 } }, String((m.error && m.error.error) || tr('list.loadFail')).slice(0, 160)) : null },
          renderMarkdown: function (body) { return mdToHtml(body, { st: st }) },
          renderDestinationIcon: function () { return Ic({ n: 'target', size: 12, style: { marginTop: 2, flex: 'none' } }) },
          renderNotesIcon: function () { return Ic({ n: 'note', size: 11 }) },
          renderCurrentLayer: function (n) { return [Ic({ n: 'play', size: 9 }), h('span', null, tr('map.curLayer', { n: n }))] },
          renderPassedLayers: function (n, total) { return tr('map.layersPassed', { n: n, t: total }) },
          renderGateIcon: function (layer) { return Ic({ n: layer.gate === 'open' ? 'check' : 'lock', size: 12 }) },
          renderTicketIcon: function (t) { const kind = wayfinderTypeOf(t); return Ic({ n: kind === 'research' ? 'search' : kind === 'prototype' ? 'hammer' : kind === 'grilling' ? 'chat' : kind === 'map' ? 'map' : kind === 'task' ? 'gear' : 'dot', size: 12 }) },
          renderType: function (t) { return TypeChip({ type: wayfinderTypeOf(t) }) },
          renderTip: function (title, child) { return h(Tip, { content: title }, child) },
          renderClosed: function () { return [Ic({ n: 'check', size: 8 }), h('span', null, tr('map.subClosed'))] },
          renderClaim: function (t) { return [Ic({ n: 'person', size: 8 }), h('span', null, t.claimedBy)] },
          renderBlocked: function (t) { return [Ic({ n: 'lock', size: 8 }), h('span', null, tr('map.subBlocked', { who: blockerNames(t, m) }))] },
          renderProgress: tProgressBar,
          renderStatus: tStatusBadge,
          renderFogMark: function () { return h('svg', { className: 'qmark', viewBox: '0 0 24 24' }, [h('path', { d: 'M9.5 9a2.5 2.5 0 1 1 3.7 2.2c-.9.4-1.2 1-1.2 1.8' }), h('circle', { cx: 12, cy: 18, r: '.6' })]) },
          onTicketOpen: onNodeClick,
          renderTicketActions: mapTicketActions,
          renderDestinationMark: function () { return h('svg', { viewBox: '0 0 24 24' }, [h('path', { d: 'M5 3v18' }), h('path', { d: 'M5 4c4-2 6 2 12 0v9c-6 2-8-2-12 0' })]) },
          renderMapActions: function () {
            const empty = !!(effStats && effStats.total === 0)
            const done = !!(effStats && effStats.total > 0 && effStats.closed === effStats.total)
            const color = empty ? '#f59e0b' : done ? '#3fb950' : '#c084fc'
            const label = empty ? tr('act.inspect') : done ? tr('act.done') : tr('act.execute')
            const tip = empty ? tr('map.inspectTitle') : done ? tr('map.doneTitle') : tr('map.executeTitle')
            const url = issueUrlFor(st, m.number, effortOf(m))
            const archive = /^https?:\\/\\//i.test(String(url || ''))
              ? h('a', { className: 'dsws-btn ghost', href: url, target: '_blank', rel: 'noreferrer', style: { textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', fontSize: 11 } }, [Ic({ n: 'link', size: 11 }), h('span', null, tr('map.archive'))])
              : h('button', { className: 'dsws-btn ghost', onClick: function (e) { e.stopPropagation(); if (url && typeof host !== 'undefined' && host.call) host.call('wf.openPath', { path: url }) }, style: { textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', fontSize: 11 } }, [Ic({ n: 'link', size: 11 }), h('span', null, tr('map.archive'))])
            return [
              h(Tip, { content: tip }, h('button', { className: 'dsws-btn primary', onClick: function () {
                if (empty) {
                  let prompt = ''
                  try { prompt = inspectPrompt(st, m.number, m.title) }
                  catch (e) { try { prompt = promptTextFor(st, 'mapInspect', { n: String(m.number || ''), title: String(m.title || ''), url: url }); if (prompt) prompt = '/wayfinder ' + url + '\\n\\n' + prompt } catch (_) { prompt = startText(st, m) } }
                  inject(st, prompt)
                } else if (done) inject(st, completePrompt(st, m.number, m.title, effStats.total, effStats.closed))
                else inject(st, startText(st, m))
              }, style: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 12px', fontSize: 11, background: color, borderColor: 'transparent', color: done ? '#0c1a10' : '#140a1e', fontWeight: 700 } }, [Ic({ n: empty ? 'search' : done ? 'check' : 'play', size: 11 }), h('span', null, label)])),
              archive,
            ]
          },
          renderOverlay: function () { return typeof mdImgOverlay === 'function' ? mdImgOverlay(st) : null },
        },
      })
`, 'Map detail content')

  adapted = replaceBetween(adapted,
    "        // header\n        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 2 } }, [",
    '        // sub-issues',
    `        h(SharedProjectContent, {
          kind: 'issue-detail',
          data: {
            issue: { number: issueNumber, title: title, state: stateRaw,
              body: detail && detail.body, updatedAt: src.updatedAt,
              createdAt: src.createdAt, closedAt: src.closedAt, author: src.author },
            actionColor: actColor, stateColor: stateColor, stateLabel: stateLabel,
            open: isOpen, labels: labelArr, assignees: assignees,
            parentMap: parentMap, parentSpec: parentSpec, bodyLoaded: !!detail,
            bodyLoadingText: mode === 'err' ? tr('detail.bodyNotYet') : tr('list.loading'),
          },
          labels: { body: '描述', noBody: tr('detail.noBody'), loading: tr('list.loading') },
          ui: {
            classes: { issueNumber: 'dsws-idnum', issueTitle: 'dsws-tt-wrap', chip: 'dsws-chip' },
            renderTip: function (text, child) { return h(Tip, { content: text }, child) },
            renderStateIcon: function () { return Ic({ n: isOpen ? 'dot' : 'check', size: 9 }) },
            labelStyle: function (l) { const col = l.color || ''; return { fontSize: 10, background: hexA ? hexA(col, 0.18) : ('#' + col), color: col ? '#' + col : '#bc8cff', border: '1px solid ' + (darken ? darken(col, 0.16) : 'rgba(188,140,255,.6)') } },
            renderAssignee: function (a) { return [Ic({ n: 'person', size: 9 }), h('span', { style: { marginLeft: 3 } }, '@' + (typeof a === 'string' ? a : a.login || ''))] },
            renderAuthor: function (a) { return [a.avatarUrl ? h('img', { src: a.avatarUrl, style: { width: 12, height: 12, borderRadius: '50%' } }) : Ic({ n: 'person', size: 10 }), h('span', null, '@' + a.login)] },
            renderMapIcon: function () { return Ic({ n: 'map', size: 11, color: '#c084fc' }) },
            onParentOpen: function (map) { pushNav(st, 'map', map.number, effortOf(map)) },
            onParentSpecOpen: function (spec) { pushNav(st, 'issue', spec.number, effortOf(spec)) },
            renderMarkdown: function (body) { return typeof mdToHtml === 'function' ? mdToHtml(body, { st: st }) : body },
          },
        }),
`, 'Issue detail semantic content')

  adapted = replaceBetween(adapted,
    '        // sub-issues\n',
    '      // comments（列表 + 输入区',
    `        h(SharedProjectContent, {
          kind: 'issue-relations',
          data: {
            children: subNodes, childrenTotal: subTotal,
            childrenHeading: spec ? specCount(spec) : null,
            childrenFooter: !spec && Number.isInteger(subTotal) && subTotal > subNodes.length
              ? { text: '已加载 ' + subNodes.length + '/' + subTotal + ' 张子票；',
                  url: /^https?:\\/\\//i.test(String(issueUrlFor(st, issueNumber, issueEffort) || '')) ? issueUrlFor(st, issueNumber, issueEffort) : '',
                  label: '在跟踪器查看全部' } : null,
            blockers: blockedNodes,
          },
          labels: { children: '子票', blockers: tr('detail.blockedPrefix').trim(), unavailable: '（无加载）' },
          ui: {
            classes: { section: 'dsws-relation', heading: 'dsws-relation-heading', list: 'dsws-relation-list',
              row: 'dsws-aggrow', number: 'dsws-idnum', title: 'dsws-tt-wrap' },
            onOpen: enterSubDetail,
            renderTitle: function (item, title) { return h(Tip, { content: title }, h('span', { className: 'dsws-tt-wrap', style: { flex: 1, fontSize: 12 } }, title)) },
            renderState: function (item) { const closed = item.state === 'CLOSED'; const color = closed ? '#3fb950' : '#8b8b95'; return h('span', { className: 'dsws-chip', style: { fontSize: 10, background: closed ? 'rgba(63,185,80,.12)' : 'rgba(139,148,158,.12)', color: color, border: '1px solid ' + color } }, closed ? '已关闭' : 'Open') },
            renderBlockerIcon: function () { return Ic({ n: 'lock', size: 10, color: '#f0883e' }) },
          },
        }),
`, 'Issue relationships')

  adapted = replaceBetween(adapted,
    "      return [\n        // #693：详情还没回来时不许报「评论 (0)」",
    '        // 加载下 50 按钮',
    `      return [
        h(SharedProjectContent, {
          kind: 'issue-comments',
          data: { comments: commentsNodes, loaded: !!detail,
            confirmedIndex: confirmedIdx,
            loadingText: mode === 'err' ? tr('detail.notYet') : tr('list.loading') },
          labels: { comments: '评论', noComments: tr('detail.noComments') },
          ui: {
            classes: { commentItem: 'dsws-cmt-item', commentAdded: 'dsws-row-added', chip: 'dsws-chip' },
            renderAuthorIcon: function () { return Ic({ n: 'person', size: 10 }) },
            renderMarkdown: function (body) { return typeof mdToHtml === 'function' ? mdToHtml(body, { st: st }) : body },
          },
        }),
`, 'Issue comments semantic content')
  return adapted
}
