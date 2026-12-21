// This projection keeps the issue pool intact: search and actions still use
// each child's identity. Only verified native ownership folds a default row.
function specIdentity(row) {
  return String(row?.effortId || '') + '#' + String(row?.key || row?.number);
}
function pageOwnership(row, page) {
  // A page is thinner than a snapshot. Only merge its native edge. Never
  // replace actions, dependency state, labels or the reverse child collection.
  if (!row) return page;
  if (page.parentStatus === 'external' || page.parentStatus === 'unknown') {
    return { ...row, parentKey: null, parentStatus: page.parentStatus, externalParent: page.externalParent };
  }
  if (page.parentKey == null && !page.parentStatus) return row;
  if (row.state !== page.state || (row.parentKey != null && String(row.parentKey) !== String(page.parentKey))) {
    return { ...row, parentKey: null, parentStatus: 'unknown' };
  }
  return { ...row, parentKey: page.parentKey, parentStatus: page.parentStatus };
}
function specParentId(row) {
  return row?.parentKey == null ? null : specIdentity({ key: row.parentKey, effortId: row.effortId });
}
function uncertainOwners(byId) {
  const invalid = new Set();
  const checked = new Set();
  for (const [id, row] of byId) {
    if (row.parentStatus === 'unknown') invalid.add(id);
    if (checked.has(id)) continue;
    const chain = new Set();
    let next = id;
    while (byId.has(next) && !checked.has(next)) {
      if (chain.has(next)) {
        for (const member of chain) invalid.add(member);
        break;
      }
      chain.add(next);
      next = specParentId(byId.get(next));
    }
    for (const member of chain) checked.add(member);
  }
  return invalid;
}
function buildSpecIndex(st, extras) {
  const snapshot = st.snapshot || {};
  const byId = new Map();
  const put = row => { if (row && row.number != null) byId.set(specIdentity(row), row); };
  const maps = snapshot.maps || [];
  const roots = (snapshot.issues || []).concat(maps.flatMap(map => map.tickets || []), snapshot.specs || []);
  roots.forEach(row => (row.children || []).forEach(put));
  roots.forEach(put);
  const known = new Set(byId.keys());
  for (const row of extras || []) if (!known.has(specIdentity(row))) put(row);
  // issuePageRowsOf omits duplicates. Read the current filter's own bucket so
  // that a newly returned parent also reaches an existing snapshot row.
  for (const page of mergedPageRows(issuePageBucketRead(st, 'list'))) {
    const id = specIdentity(page);
    if (byId.has(id)) put(pageOwnership(byId.get(id), page));
  }
  const invalid = uncertainOwners(byId);
  const mapChildren = new Set(maps.flatMap(map => (map.tickets || []).map(specIdentity)));
  const nativeMaps = new Set(maps.map(specIdentity));
  const specs = new Map();
  const pageMaps = new Map();
  const childrenOf = new Map();
  for (const [id, row] of byId) {
    const parentId = specParentId(row);
    const parent = byId.get(parentId);
    if (!parent || invalid.has(id) || parent.isPullRequest) continue;
    if (parent.childrenRead?.state === 'complete' && !(parent.children || []).some(child => specIdentity(child) === id)) {
      invalid.add(id);
      continue;
    }
    if (nativeMaps.has(parentId)) mapChildren.add(id);
    if (!childrenOf.has(parentId)) childrenOf.set(parentId, new Set());
    childrenOf.get(parentId).add(id);
  }
  for (const [id, row] of byId) {
    const children = new Map();
    let conflict = false;
    for (const child of row.children || []) {
      const key = specIdentity(child);
      const current = byId.get(key) || child;
      if (invalid.has(key) || current.parentStatus === 'external' || current.parentStatus === 'none' ||
          (current.parentKey != null && specParentId(current) !== id)) {
        conflict = true;
        continue;
      }
      children.set(key, current);
    }
    const derived = childrenOf.get(id);
    if (!derived && !specTagged(row) && !children.size && !(row.childrenRead?.total > 0)) continue;
    for (const key of derived || []) if (!children.has(key)) children.set(key, byId.get(key));
    // Keep partial counts unknown. Use the same visible children for the
    // summary and the detail links, without mutating the source snapshot.
    const parent = { ...row, children: [...children.values()], historyOnly: !known.has(id) };
    if (conflict) parent.childrenRead = { state: 'partial', total: null };
    if (row.type === 'map' || (row.labels || []).some(l => (l.name || l) === 'wayfinder:map')) {
      if (parent.historyOnly && !nativeMaps.has(id)) pageMaps.set(id, parent);
    } else {
      specs.set(id, parent);
    }
  }
  return { snapshot: st.snapshot, byId, specs, pageMaps, invalid, mapChildren, childrenOf, pool: [...byId.values()] };
}
function specIndex(st) {
  let index = specIndexes.get(st);
  if (!index || index.snapshot !== st.snapshot) {
    index = buildSpecIndex(st, issuePageRowsOf(st, 'list'));
    specIndexes.set(st, index);
  }
  return index;
}
function specTagged(row) {
  const labels = Array.isArray(row?.labels) ? row.labels : (row?.labels?.nodes || []);
  return !!row && labels.some(label => (typeof label === 'string' ? label : label.name) === 'spec') && row.type !== 'map' && !labels.some(label => (typeof label === 'string' ? label : label.name) === 'wayfinder:map');
}
function specFor(st, row) {
  if (!row) return null;
  const index = specIndex(st);
  const id = specIdentity(row);
  if (index.invalid.has(id)) return null;
  const parentId = specParentId(index.byId.get(id) || row);
  return index.specs.get(parentId) || index.pageMaps.get(parentId) || null;
}
function specOwnerLabel(st, row) {
  if (specIndex(st).invalid.has(specIdentity(row))) return '归属待核实';
  if (row.parentStatus === 'external') return '跨仓父票 ' + row.externalParent;
  const parent = specFor(st, row);
  if (parent) return (specTagged(parent) ? '所属规格 #' : '所属父票 #') + parent.number;
  // A filtered or earlier page may not include the owner. Preserve access to
  // the child, and show only the native number until its parent is available.
  const key = String(row.parentKey ?? '');
  return /^[1-9]\d*$/.test(key) && key !== String(row.number) ? '所属父票 #' + key : '';
}
function specInfo(st, row) {
  if (!row || row.type === 'map' || (Array.isArray(row.labels) ? row.labels : row.labels?.nodes || []).some(label => label.name === 'wayfinder:map')) return null;
  return specIndex(st).specs.get(specIdentity(row)) || (specTagged(row) ? row : null);
}
function localDetailChild(st, owner, child, number) {
  // A URL, when supplied, must agree with the route we would open. A native
  // child without a URL still uses the scoped parent request as before.
  if (!child.url) return true;
  try {
    const parent = new URL(owner.url || st.snapshot?.repository?.url);
    const target = new URL(child.url);
    const root = parent.pathname.replace(/\/issues\/\d+\/?$/i, '').replace(/\/$/, '');
    return !!root && target.origin === parent.origin &&
      target.pathname.replace(/\/$/, '').toLowerCase() === root.toLowerCase() + '/issues/' + number;
  } catch {
    return false;
  }
}
function detailSpec(st, src, effortId) {
  const index = specIndex(st);
  const identity = { ...src, effortId };
  const id = specIdentity(identity);
  // Codex returns a connection. DSH uses an array of keyed, lower-case
  // rows. A detail can be reached even before its own page has loaded.
  const nodes = Array.isArray(src.subIssues) ? src.subIssues : src.subIssues?.nodes;
  const owner = specInfo(st, identity) || index.pageMaps.get(id) ||
    (Array.isArray(src.subIssues) && nodes.length ? identity : null);
  if (!owner || specComplete(owner) || !Array.isArray(nodes)) return owner;
  // Never replace a complete native child set or assert a paginated total.
  const children = new Map((owner.children || []).map(child => [specIdentity(child), child]));
  for (const child of nodes) {
    const number = child?.number ?? Number(child?.key);
    if (!Number.isSafeInteger(number) || number <= 0 || !localDetailChild(st, src, child, number)) continue;
    if (child.key != null && String(child.key) !== String(number)) continue;
    const scoped = { ...child, number, state: String(child.state || '').toUpperCase(), effortId: child.effortId ?? effortId };
    const key = specIdentity(scoped);
    const current = index.byId.get(key);
    if (key === id || index.invalid.has(key) || children.has(key)) continue;
    if (current?.parentStatus === 'external' || current?.parentStatus === 'none') continue;
    if (current?.parentKey != null && specParentId(current) !== id) continue;
    children.set(key, current || scoped);
  }
  return { ...owner, children: [...children.values()] };
}
function historyMapChildren(st, map, tickets) {
  const index = specIndex(st);
  const known = new Set(tickets.map(specIdentity));
  const keys = index.childrenOf.get(specIdentity(map)) || [];
  return [...keys].filter(key => !known.has(key)).map(key => index.byId.get(key));
}
function specDependenciesUnknown(st, row) {
  const current = specIndex(st).byId.get(specIdentity(row)) || row;
  return !!current?.dependenciesRead && current.dependenciesRead.state !== 'complete';
}
function specExecutionHeld(st, row) {
  const current = specIndex(st).byId.get(specIdentity(row)) || row;
  return specDependenciesUnknown(st, current) || !!current?.dependenciesRead?.openKeys?.length;
}
function specComplete(spec) {
  return !!spec && spec.childrenRead?.state === 'complete' && Number.isInteger(spec.childrenRead.total) && spec.childrenRead.total === (spec.children || []).length;
}
function specCount(spec) {
  if (!specComplete(spec)) return spec.childrenRead?.state === 'failed' ? '子票读取失败 · 完成数未知' : '子票读取不完整 · 已读取 ' + (spec.children || []).length + ' 张，完成数未知';
  return '子票 ' + (spec.children || []).filter(child => child.state === 'CLOSED').length + '/' + spec.childrenRead.total;
}
function specLabel(spec) {
  return specComplete(spec) ? 'spec ' + (spec.children || []).filter(child => child.state === 'CLOSED').length + '/' + spec.childrenRead.total : 'spec ?';
}
function specOpenWork(st, row) {
  const spec = specInfo(st, row);
  if (!spec) return false;
  if ((spec.children || []).some(child => child.state !== 'CLOSED')) return true;
  return !specComplete(spec) && (!spec.historyOnly || specTagged(spec));
}
function specStateText(st, row) {
  const spec = specInfo(st, row);
  return (spec?.children || []).some(child => child.state !== 'CLOSED') ? '规格已关闭 · 还有未完成子票' : '规格已关闭 · 子票读取未完成';
}
function specListRows(st, rows) {
  const index = buildSpecIndex(st, rows);
  specIndexes.set(st, index);
  const pool = index.pool;
  const listedIds = new Set(rows.map(specIdentity));
  const base = rows.concat(pool.filter(row => (specInfo(st, row) || specFor(st, row)) && (!index.mapChildren.has(specIdentity(row)) || listedIds.has(specIdentity(row)))));
  const seen = new Set();
  const query = String(st.specSearch || '').trim().toLowerCase();
  return (query ? pool : base.map(row => index.byId.get(specIdentity(row)) || row)).filter(row => {
    const id = specIdentity(row);
    if (seen.has(id) || row.isPullRequest === true) return false;
    seen.add(id);
    if (query) return ('#' + row.number + ' ' + row.title).toLowerCase().includes(query);
    if (index.invalid.has(id) || row.parentStatus === 'external') return true;
    if (!specInfo(st, row) && index.mapChildren.has(id)) return false;
    const parentId = specParentId(row);
    if (!index.specs.has(parentId) && !index.pageMaps.has(parentId)) return true;
    return !index.childrenOf.get(parentId)?.has(id);
  });
}

export function adaptSpecList(source) {
  const replace = (anchor, replacement) => {
    if (source.split(anchor).length !== 2) throw new Error('Spec boundary changed: ' + anchor.slice(0, 80));
    source = source.replace(anchor, replacement);
  };
  replace('const ListTab = ({ st, narrow }) => {', 'const specIndexes = new WeakMap();\n' + [specIdentity, pageOwnership, specParentId, uncertainOwners, buildSpecIndex, specIndex, specTagged, specFor, specOwnerLabel, specInfo, localDetailChild, detailSpec, historyMapChildren, specDependenciesUnknown, specExecutionHeld, specComplete, specCount, specLabel, specOpenWork, specStateText, specListRows].map(fn => fn.toString()).join('\n') + '\nconst ListTab = ({ st, narrow }) => {');
  replace("const fakeIssue = { number: issueNumber, ['title']: title, labels: labelArr.map(function (l) { return typeof l === 'string' ? { name: l } : l }), state: stateRaw }", "const fakeIssue = { number: issueNumber, effortId: issueEffort, ['title']: title, labels: labelArr.map(function (l) { return typeof l === 'string' ? { name: l } : l }), state: stateRaw, dependenciesRead: (specIndex(st).byId.get(specIdentity({ number: issueNumber, effortId: issueEffort })) || {}).dependenciesRead }");
  const listAnchor = "const issues = ticketRowsOf((st.snapshot && Array.isArray(st.snapshot.issues)) ? st.snapshot.issues : []).concat(issuePageRowsOf(st, 'list'))";
  replace(listAnchor, "const issues = specListRows(st, ticketRowsOf((st.snapshot && Array.isArray(st.snapshot.issues)) ? st.snapshot.issues : []).concat(issuePageRowsOf(st, 'list')))" );
  replace("const openIssues = issues.filter(function (x) { return x.state !== 'CLOSED' })", "const openIssues = issues.filter(function (x) { return x.state !== 'CLOSED' || specOpenWork(st, x) })");
  replace("const closedIssues = issues.filter(function (x) { return x.state === 'CLOSED' })", "const closedIssues = issues.filter(function (x) { return x.state === 'CLOSED' && (st.stateFilter === 'closed' || !specOpenWork(st, x)) })");
  replace("const showClosedList = st.stateFilter === 'closed'", "const showClosedList = st.stateFilter === 'closed' || !!String(st.specSearch || '').trim()");
  replace("(st.stateFilter === 'all' && closedRows.length) ?", "(st.stateFilter === 'all' && !String(st.specSearch || '').trim() && closedRows.length) ?");
  replace('      // KPI 行 + 环境提示（v18-30：可接/占用 = 列表 open issue 口径）', `      h('input', { type: 'search', 'aria-label': '搜索任务', 'data-spec-search': 1, placeholder: '搜索任务（含规格子票）', value: st.specSearch || '', onInput: function(e) { st.specSearch = e.target.value; emit(st) }, style: { width: '100%', boxSizing: 'border-box', marginBottom: 8, padding: '5px 8px', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 6 } }),
      // KPI 行 + 环境提示（v18-30：可接/占用 = 列表 open issue 口径）`);
  replace("      const subNodes = (src.subIssues && src.subIssues.nodes) ? src.subIssues.nodes : []", "      const spec = detailSpec(st, src, issueEffort)\n      const parentSpec = specFor(st, snapIssue || src)\n      const subNodes = spec ? (spec.children || []) : ((src.subIssues && src.subIssues.nodes) ? src.subIssues.nodes : [])");
  replace("      const subTotal = (src.subIssues && typeof src.subIssues.totalCount === 'number') ? src.subIssues.totalCount : subNodes.length", "      const subTotal = spec ? (spec.childrenRead && spec.childrenRead.total) : ((src.subIssues && typeof src.subIssues.totalCount === 'number') ? src.subIssues.totalCount : subNodes.length)");
  replace('        // sub-issues', `        parentSpec ? h('div', { 'data-parent-spec': 1, style: { padding: '6px 0', fontSize: 12 } }, [specTagged(parentSpec) ? '所属规格：' : '所属父票：', h('a', { href: '#', onClick: function(e) { e.preventDefault(); pushNav(st, 'issue', parentSpec.number, effortOf(parentSpec)) } }, '#' + parentSpec.number + ' ' + parentSpec.title)]) : null,
        // sub-issues`);
  replace("        subNodes.length || subTotal ? h('div', { style: { padding: '6px 0' } }, [", "        (spec || subTotal > 0) ? h('div', { 'data-spec-children': spec ? 1 : undefined, style: { padding: '6px 0' } }, [");
  replace("'子票 ' + subTotal + (subNodes.length ? '' : '（无加载）')", "spec ? specCount(spec) : ('子票 ' + subTotal + (subNodes.length ? '' : '（无加载）'))");
  replace('      const labels = x.labels || []', "      const labels = specInfo(st, x) ? (x.labels || []).filter(label => label.name === 'spec').concat((x.labels || []).filter(label => label.name !== 'spec')) : (x.labels || [])");
  const labelRow = "return h('span', { key: i, className: 'dsws-chip', style: { fontSize: 10, background: hexA(l.color, 0.18) || 'rgba(188,140,255,.16)', color: l.color ? '#' + l.color : '#bc8cff', border: '1px solid ' + (darken(l.color, 0.16) || 'rgba(188,140,255,.6)') } }, l.name)";
  replace(labelRow, labelRow.replace("key: i, className:", "key: i, 'data-spec-count': l.name === 'spec' && specInfo(st, x) ? 1 : undefined, title: l.name === 'spec' && specInfo(st, x) ? specCount(specInfo(st, x)) : undefined, 'aria-label': l.name === 'spec' && specInfo(st, x) ? 'spec · ' + specCount(specInfo(st, x)) : undefined, className:").replace('}, l.name)', "}, l.name === 'spec' && specInfo(st, x) ? specLabel(specInfo(st, x)) : l.name)"));
  replace("          (isMap && mapObj && mapObj.stats && !mapClosed) ? ringOf(mapObj.stats) : null,", `          specInfo(st, x) && (!specTagged(x) || !specComplete(specInfo(st, x))) ? h('span', { 'data-child-count': 1, style: { fontSize: 11 } }, specCount(specInfo(st, x))) : null,
          specOpenWork(st, x) && x.state === 'CLOSED' ? h('span', { 'data-spec-status': 1, style: { fontSize: 11 } }, specStateText(st, x)) : null,
          specOwnerLabel(st, x) ? h('span', { 'data-spec-owner': 1, style: { fontSize: 11, flex: 'none' } }, specOwnerLabel(st, x)) : null,
          specDependenciesUnknown(st, x) ? h('span', { 'data-dependencies-unknown': 1, style: { fontSize: 11 } }, '依赖读取未知 · 暂停执行') : null,
          !specDependenciesUnknown(st, x) && specExecutionHeld(st, x) ? h('span', { 'data-dependencies-blocked': 1, style: { fontSize: 11 } }, '被阻塞 · ' + (x.dependenciesRead?.openKeys || []).map(key => '#' + key).join('、')) : null,
          (isMap && mapObj && mapObj.stats && !mapClosed) ? ringOf(mapObj.stats) : null,`);
  const mapHead = '        h(MapDetailHead, { st: st, m: m, mt: mt, multiEffort: multiEffort }),';
  replace(mapHead, mapHead + `
        (function() {
          const extra = historyMapChildren(st, m, tickets)
          if (!extra.length) return null
          return h('section', { key: 'history-children', 'data-history-children': true, style: { padding: '6px 0' } }, [
            h('div', { key: 'summary', style: { fontSize: 12, marginBottom: 4 } }, '历史子票 · 已加载 ' + extra.length + ' 张，全部子票总数待核实'),
            extra.map(function(t) {
              const text = '#' + t.number + ' ' + t.title
              return h('button', { key: specIdentity(t), type: 'button', className: 'dsws-btn', 'aria-label': text,
                disabled: !canDrill, onClick: function() { if (canDrill) enterDetail(t) },
                style: { display: 'block', maxWidth: '100%', whiteSpace: 'normal', textAlign: 'left', marginBottom: 4 } }, text)
            })
          ])
        })(),`);
  return source;
}
