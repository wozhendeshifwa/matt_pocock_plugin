// Both dialogs render these choices in the same scope as the adapted renderer.
export function ExecutionChoices({ en, mode, setMode, executionScope, setExecutionScope }) {
  const h = React.createElement;
  const name = React.useId();
  const group = (field, legend, options, current, select) =>
    h('fieldset', { key: field, style: { minWidth: 0, margin: '10px 0', padding: 0, border: 0 } }, [
      h('legend', { key: 'label', style: { fontWeight: 600, fontSize: 13, padding: 0 } }, legend),
      h('div', { key: 'options', style: { display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: 4 } },
        options.map(([value, label]) => h('label', { key: value, style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 12, minHeight: 24, cursor: 'pointer' } }, [
          h('input', { key: 'radio', type: 'radio', name: name + field, value, checked: current === value, onChange: () => select(value) }), label,
        ]))),
    ]);
  return h('div', { 'data-execution-choices': '' }, [
    group('mode', en ? 'Decisions' : '执行模式', [
      ['interactive', en ? 'Ask when needed' : '按需交互'],
      ['autonomous', en ? 'Autonomous' : '完全自主、静默输入'],
    ], mode, setMode),
    group('scope', en ? 'Scope' : '执行范围', [
      ['stage', en ? 'Current stage' : '单阶段'],
      ['workflow', en ? 'Full workflow' : '全流程'],
    ], executionScope, setExecutionScope),
    h('p', { key: 'help', style: { fontSize: 12, lineHeight: 1.5, margin: '6px 0 12px' } },
      mode === 'autonomous'
        ? (en ? 'AI makes routine decisions. ' : 'AI 自主处理常规决策。')
        : (en ? 'AI asks about key tradeoffs. ' : '遇到关键取舍时询问你。'),
      executionScope === 'stage'
        ? (en ? 'Finish this stage and suggest next steps.' : '完成本阶段，给出下一步建议。')
        : (en ? 'Continue through acceptance within the authorized scope.' : '在授权范围内继续推进至验收。')),
  ]);
}

export function BoardNavigation({ st, issue, map = false }) {
  const navigation = ctx.get('factoryNavigation');
  const scope = actionDraftKey(st, '', '');
  const number = Number(issue.number);
  const row = specIndex(st).byId.get(specIdentity(issue));
  const labels = (issue.labels?.nodes || issue.labels || []).map(label => String(label.name || label).toLowerCase());
  const isMap = map || labels.includes('wayfinder:map');
  const raw = issue.parentKey !== undefined ? issue.parentKey : row?.parentKey;
  const parent = raw == null ? raw : Number(raw);
  const project = st.snapshot?.workspaceRoot || st.cwd;
  const [error, setError] = React.useState('');
  const en = tr('nav.handoff') === 'Handoff';
  const invalid = !Number.isSafeInteger(number) || number < 1 ||
    labels.filter(label => label.startsWith('wayfinder:')).length > 1 ||
    (row?.parentKey !== undefined && String(row.parentKey) !== String(raw)) ||
    (parent != null && (isMap || !Number.isSafeInteger(parent) || parent < 1 || parent === number));
  async function open(event, acceptance) {
    event.stopPropagation();
    const origin = event.currentTarget;
    if (invalid) return setError(en ? 'Check parent and role' : '请核对父工单和角色');
    const repo = st.snapshot?.repo;
    const repository = repo?.owner && repo?.name ? repo.owner + '/' + repo.name : st.snapshot?.repository?.name;
    const sameScope = () => scope === actionDraftKey(st, '', '');
    const current = () => origin.isConnected && !origin.closest('[hidden]') && sameScope();
    if (!project || !repository || st.snapshot?.selection?.backendId !== 'github' || !navigation || !current())
      return setError(en ? 'Check project access' : '请核对 GitHub 项目和访问权限');
    setError('');
    try {
      await navigation.open({number, project, repository, parent, isMap, acceptance, origin, current: sameScope, title: issue.title});
    } catch (err) { if (current()) setError(err.message); }
  }
  return h('span', { style: { display:'inline-flex', flexWrap:'wrap', gap:4 } },
    h('button', { type:'button', className:'dsws-btn primary', 'data-open-factory':'', title:en?'Run progress, acceptance and experiments':'运行进度、验收中心与试验', onClick:e=>open(e,false) }, en?'Factory':'前往工厂'),
    h('button', { type:'button', className:'dsws-btn', 'data-open-acceptance':'', onClick:e=>open(e,true) }, en?'Acceptance':'查看验收'),
    error && h('span',{role:'alert'},error));
}

export function adaptDirectIssueActions(source) {
  const insert = 'const IssueDetail = function (props) {';
  if (source.split(insert).length !== 2) throw new Error('Direct Issue detail boundary changed');
  source = source.replace(insert, ExecutionChoices.toString() + '\n' + BoardNavigation.toString() + '\n' + insert);
  // Let the two compact draft buttons wrap when a narrow row needs it.
  for (const before of [
    "h('div', { style: { display: 'flex', alignItems: 'center', gap: 3, flex: 'none', marginLeft: 'auto' } }, [",
    "t.state === 'OPEN' ? h('div', { style: { display: 'flex', gap: 4, alignItems: 'center', flex: 'none' } }, [",
  ]) {
    if (source.split(before).length !== 2) throw new Error('Direct Issue row sizing boundary changed');
    source = source.replace(before, before.replace("flex: 'none'", "flex: '0 1 auto', minWidth: 0, maxWidth: '100%', whiteSpace: 'normal'"));
  }
  function replaceBlock(start, end, replacement) {
    const first = source.indexOf(start), last = source.indexOf(end, first);
    if (first < 0 || last < 0 || source.indexOf(start, first + 1) >= 0) throw Error('Board boundary changed: ' + start);
    source = source.slice(0, first) + replacement + '\n' + source.slice(last);
  }
  replaceBlock('const rowActionText =', '// #506 拉取请求', 'const mkRowAction = (st,x) => h(BoardNavigation,{st,issue:x})');
  replaceBlock('const primaryBtn = (effStats', "return h('div', { ref: topBarRef", 'const primaryBtn = h(BoardNavigation,{st,issue:m,map:true})');
  replaceBlock('// v1.4：底部按钮与顶部同语义', '(function(){ const _u=issueUrlFor(st, m.number)', 'h(BoardNavigation,{st,issue:m,map:true}),');
  replaceBlock('// #763 顶栏主动作按钮', 'const actColor =', '');
  const lines = source.split('\n');
  // Remove the retired preview controls from every upstream list/detail variant.
  let retiredEntries = 0, retiredMapEntries = 0;
  for (let index = 0; index < lines.length; index++) {
    if (lines[index].includes('openInNewSession(st,') && lines[index].includes("tr('list.newSessionLabel')")) {
      retiredEntries++;
      if (lines[index].includes('isOpen && !blocked')) {
        lines[index] = "            isOpen && !blocked ? h('div', { style: { minWidth: 0 } }, mkRowAction(st,x,narrow,colorOf)) : null,";
      } else lines[index] = '';
    }
    if (lines[index].includes("h(Tip, { content: tr('map.newSessionTitle') }")) {
      retiredMapEntries++;
      lines.splice(index, 4); index--;
    }
  }
  if (retiredEntries !== 4 || retiredMapEntries !== 1) throw new Error('Retired Issue preview controls changed');
  const detail = lines.findIndex(line => line.includes("h(Tip, { content: primaryInfo.tip }") && line.includes('inject(st, primaryInfo.text)'));
  if (detail < 0) throw new Error('Direct Issue primary boundary changed');
  lines[detail] = "";
  if (lines.filter(line => line.includes("tr('tip.copyLink')")).length !== 3) throw new Error('Issue link clipboard boundary changed');
  source = lines.join('\n');
  const legacyStart = source.indexOf('const openInNewSession = function (st, x) {');
  const legacyEnd = source.indexOf('// 彻底移除：extractIssueRefs', legacyStart);
  if (legacyStart < 0 || legacyEnd < 0) throw new Error('Retired Issue preview boundary changed');
  source = source.slice(0, legacyStart) + source.slice(legacyEnd);
  // The old shim is not exposed; all Issue entry points use BoardNavigation.
  return source;
}

// Apply last, after upstream toolbar and menu adaptations.
export function retireBoardCommands(source) {
  function remove(start, end, inclusive = false) {
    const i = source.indexOf(start), j = source.indexOf(end,i);
    if (i < 0 || j < 0 || source.lastIndexOf(start) !== i) throw Error('Board command boundary changed: ' + start);
    source = source.slice(0,i) + source.slice(inclusive ? j + end.length : j);
  }
  remove('// v1.5 T6 修订（V2 描边紫', '// T2 #2 那颗');
  remove('s.takeMenuOpen ? PortalOverlay', "]) : null,", true);
  remove('s.bugMenuOpen ? PortalOverlay', "]) : null,", true);
  remove("h(Tip, { content: tr('nav.fixateTitle')", "h(Tip, { content: tr('nav.envTitle'");
  remove('// #685：「体检」按钮 —— 贴这一行', '// T2 #2：刷新按钮已上移');
  remove('h("button", { key: "m", className: "cd-abtn label"', 'h("button", { key: "c", className: "cd-abtn paper icon"');
  remove('onMain: p.onMain || null,', 'onCopy: p.onCopy');
  const head = "h('div', { ref: headRef, 'data-head-tier': headFold";
  if (source.split(head).length !== 2) throw Error('Draft toolbar header changed');
  source = source.replace(head, `s.cwd && !_showBackendFullscreen && h('div', { 'data-draft-toolbar': '', role: 'group', 'aria-label': promptLang() === 'en' ? 'New draft' : '新建草稿' },
          [['panel.newWayfinder', ''], ['panel.newArchitecture', 'newArchitectureReview'], ['panel.newBug', 'newBugWayfinder']].map(([label, entry]) =>
            h('button', { key:label, type:'button', className:'dsws-btn', onClick:()=>openRequirementChoice(s,entry) }, label==='panel.newBug'?'+ Bug':tr(label))),
          h('button', { type:'button', className:'dsws-btn', onClick:()=>doHandoff(s) }, tr('nav.handoff'))),
        ` + head);
  remove('// #255 · 详情页评论提交', '// #690 · 历史票按页取');
  remove('const cmtErrTextOf = function', 'return [\n        // #693');
  remove('// #255 评论输入区：位于评论列表后', '* views/issueDetailFold.js');
  source = source.replace('* views/issueDetailFold.js', '] } /**\n * views/issueDetailFold.js');
  remove('let canComment = !!rawComments', '// #506 首版只读');
  source = source.replace('// #506 首版只读', 'let canComment = false; // #506 首版只读');
  remove('const NoRepoCard = function', '* views/SetupCard.js');
  source = source.replace('* views/SetupCard.js', '/**\n * views/SetupCard.js');
  remove('h(SkillFloatList, { s: s }),', '\n');
  return source;
}
