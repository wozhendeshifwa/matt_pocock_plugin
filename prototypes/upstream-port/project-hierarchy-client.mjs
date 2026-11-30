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
  let adapted = client.replace(mapAnchor, `${sources.join('\n')}\nconst SharedProjectHierarchy = createProjectHierarchy(React)\nconst SharedProjectRelations = createProjectRelations(React)\nconst SharedProjectComment = createProjectComment(React)\n${mapAnchor}`)

  adapted = replaceBetween(adapted,
    '      const layerBlock = function (layerIndex) {',
    '      // 完成态：全 closed',
    `      const layerBlock = function (layerIndex) {
        const lv = levels[layerIndex]
        if (!lv) return null
        const gate = gateState(layerIndex)
        return h(SharedProjectHierarchy, {
          layers: [{ number: layerIndex + 1, current: layerIndex === curLevel, tickets: byLevel[layerIndex] || [] }],
          renderTicket: node,
          classNames: { box: 'dsws-layerbox', current: 'cur', heading: 'dsws-layerTag', tickets: 'dsws-layer' },
          renderTitle: function (_layer, number) { return [
            h('span', { className: 'dsws-layerNo' }, String(number)),
            h('span', { className: 'dsws-layerTitle' }, tr('map.layer', { n: number }) + ' · ' + lv.open + ' open'),
            h('span', { className: 'sp' }),
          ] },
          renderGate: function () { return h('div', { className: 'dsws-gate' }, [
            h('span', { className: 'g ' + gate }, Ic({ n: gate === 'open' ? 'check' : 'lock', size: 12 })),
          ]) },
        })
      }
`, 'Map hierarchy')

  const relationStyles = `headingAs: 'div',
          classNames: { section: 'dsws-relation', heading: 'dsws-relation-heading', list: 'dsws-relation-list', row: 'dsws-aggrow', number: 'dsws-idnum', title: 'dsws-tt-wrap' },
          onOpen: enterSubDetail,
          renderTitle: function (item, title) { return h(Tip, { content: h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } }, [h('div', { style: { fontSize: 10, color: '#8b8b95', lineHeight: '14px' } }, tr('tip.header.fullTitle')), h('div', { style: { fontSize: 11, color: '#e6edf3', lineHeight: '16px', wordBreak: 'break-word', whiteSpace: 'normal' } }, title)]) }, h('span', { className: 'dsws-tt-wrap', style: { flex: 1, fontSize: 12 } }, title)) },`
  adapted = replaceBetween(adapted,
    '        // sub-issues\n',
    '      // comments（列表 + 输入区',
    `        // sub-issues and blockers share the same relationship tree as Antigravity.
        h(SharedProjectRelations, {
          label: '子票', items: subNodes, total: subTotal,
          showEmpty: !!spec, headingText: spec ? specCount(spec) : null,
          attributes: { 'data-spec-children': spec ? 1 : undefined },
          unavailableText: '（无加载）',
          footer: !spec && Number.isInteger(subTotal) && subTotal > subNodes.length
            ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-caption,#8b8b95)', marginTop: 6 } }, [
                h('span', null, '已加载 ' + subNodes.length + '/' + subTotal + ' 张子票；'),
                /^https?:\/\//i.test(String(issueUrlFor(st, issueNumber, issueEffort) || ''))
                  ? h('a', { href: issueUrlFor(st, issueNumber, issueEffort), target: '_blank', rel: 'noreferrer' }, '在跟踪器查看全部')
                  : h('span', null, '可在跟踪器查看全部'),
              ]) : null,
          ${relationStyles}
          styles: { section: { padding: '6px 0' }, heading: { fontSize: 11, fontWeight: 600, color: 'var(--dsw-alias-label-secondary,#a1a1aa)', marginBottom: 6 }, list: { display: 'flex', flexDirection: 'column', gap: 4 }, row: { cursor: 'pointer', padding: '6px 8px' }, content: { display: 'flex', alignItems: 'center', gap: 6 }, number: function (item) { const sc = item.state === 'CLOSED' ? '#3fb950' : '#8b8b95'; return { color: sc, borderColor: sc, fontSize: 11 } }, title: { flex: 1, fontSize: 12 } },
          renderState: function (item) { const closed = item.state === 'CLOSED'; const sc = closed ? '#3fb950' : '#8b8b95'; return h('span', { className: 'dsws-chip', style: { fontSize: 10, background: closed ? 'rgba(63,185,80,.12)' : 'rgba(139,148,158,.12)', color: sc, border: '1px solid ' + sc } }, closed ? '已关闭' : 'Open') },
        }),
        h(SharedProjectRelations, {
          label: tr('detail.blockedPrefix').trim(), items: blockedNodes,
          ${relationStyles}
          styles: { section: { padding: '6px 0' }, heading: { fontSize: 11, fontWeight: 600, color: 'var(--dsw-alias-label-secondary,#a1a1aa)', marginBottom: 6 }, list: { display: 'flex', flexDirection: 'column', gap: 4 }, row: { cursor: 'pointer', padding: '6px 8px' }, content: { display: 'flex', alignItems: 'center', gap: 6 }, number: { color: '#f0883e', borderColor: '#f0883e', fontSize: 11 }, title: { flex: 1, fontSize: 12 } },
          renderLeading: function () { return Ic({ n: 'lock', size: 10, color: '#f0883e' }) },
        }),
`, 'Issue relationships')

  adapted = replaceBetween(adapted,
    "          return h('div', { key: i, className: 'dsws-cmt-item'",
    "        })) : h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-caption,#8b8b95)', padding: '8px'",
    `          return h(SharedProjectComment, {
            key: i,
            comment: { author: login, date: c.createdAt ? String(c.createdAt) : '', association: c.authorAssociation, body: c.body || '' },
            className: 'dsws-cmt-item' + itemCls,
            style: { padding: '6px 8px', background: 'rgba(255,255,255,.02)', border: '1px solid var(--dsw-alias-border-l1,#2a2d35)', borderRadius: 6 },
            renderAuthorIcon: function () { return Ic({ n: 'person', size: 10 }) },
            renderBody: function (body) { return typeof mdToHtml === 'function' ? mdToHtml(body, { st: st }) : body },
            styles: { header: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, fontSize: 11, color: 'var(--dsw-alias-label-secondary,#a1a1aa)' }, author: { fontWeight: 600, color: '#58a6ff' }, associationClass: 'dsws-chip', association: { fontSize: 9, padding: '0 4px', background: 'rgba(88,166,255,.08)', color: '#8b8b95', border: '1px solid rgba(88,166,255,.2)' }, date: { fontSize: 10, color: 'var(--dsw-alias-label-caption,#8b8b95)' }, body: { fontSize: 12, lineHeight: 1.5 } },
          })
`, 'Issue comment card')
  return adapted
}
