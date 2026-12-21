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

export function MapExecutionModeDialog({ target, isMap, onConfirm, onCancel, disabled }) {
  const h = React.createElement;
  const en = promptLang() === 'en';
  const [mode, setMode] = React.useState(isMap ? 'autonomous' : 'interactive');
  const [executionScope, setExecutionScope] = React.useState(isMap ? 'workflow' : 'stage');
  const ref = React.useRef(null);
  const titleId = React.useId();
  React.useEffect(() => {
    const previous = document.activeElement;
    ref.current?.querySelector('input:checked')?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return portalTop(h('div', { 'data-map-mode-overlay': '', onClick: e => e.stopPropagation(), style: { position: 'fixed', inset: 0, zIndex: 1100, background: '#0006', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 } },
    h('div', { ref, role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId, 'data-map-mode-dialog': '', onKeyDown: e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
      if (e.key === 'Tab') {
        const controls = [...ref.current.querySelectorAll('input:checked, button:not(:disabled)')];
        const first = controls[0], last = controls[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }, style: { width: '100%', maxWidth: 420, maxHeight: 'calc(100vh - 32px)', overflow: 'auto', boxSizing: 'border-box', padding: 20, borderRadius: 12, background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--foreground, inherit)', border: '1px solid var(--dsw-alias-border-l1)', boxShadow: '0 8px 32px #0004', whiteSpace: 'normal', textAlign: 'left' } }, [
      h('h2', { key: 'title', id: titleId, style: { fontSize: 16, margin: '0 0 12px' } }, isMap ? (en ? 'Map execution' : '选择地图执行模式') : (en ? 'Spec execution' : '选择规格执行模式')),
      h('p', { key: 'target', style: { fontSize: 12, margin: '0 0 12px' } }, target === 'new'
        ? (en ? 'Fill a draft in a new chat without sending.' : '确认后填入新聊天，不会自动发送。')
        : (en ? 'Fill a draft in this chat without sending.' : '确认后填入当前聊天，不会自动发送。')),
      h(ExecutionChoices, { key: 'choices', en, mode, setMode, executionScope, setExecutionScope }),
      h('p', { key: 'boundary', style: { fontSize: 12 } }, en ? 'Publishing, deployment and destructive actions require separate authorization.' : '发布、部署和破坏性操作仍需单独授权。'),
      h('div', { key: 'buttons', style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } }, [
        h('button', { key: 'cancel', type: 'button', className: 'dsws-btn', onClick: onCancel }, en ? 'Cancel' : '取消'),
        h('button', { key: 'confirm', type: 'button', className: 'dsws-btn primary', disabled, onClick: () => onConfirm(mode, executionScope) }, en ? 'Fill draft' : '确认填入'),
      ]),
    ])));
}

export function DirectIssueActions({ st, issue, colorHex, narrow, toolbar = false }) {
  const state = actionDraftState(st, issue?.number || '', issue?.effortId || '');
  const scope = actionDraftKey(st, '', '');
  const [modeSelection, setModeSelection] = React.useState(null);
  const [ticketChoice, setTicketChoice] = React.useState(null);
  const actions = ctx.get('codexActions');
  const language = promptLang();
  const host = actions?.host || 'codex';
  const url = issue && (issueUrlFor(st, issue.number, issue.effortId || '') || '#' + issue.number);
  const choiceKey = JSON.stringify([scope, host, url, issue?.number, issue?.effortId, issue?.labels]);
  const buildRequest = (mode, executionScope) => issueActionRequest(issue, url, { host, language, mode, executionScope });
  const request = React.useMemo(() => issue ? buildRequest() : null, [choiceKey, issue?.title, language]);
  React.useEffect(() => {
    setModeSelection(previous => previous?.choiceKey === choiceKey ? previous : null);
    setTicketChoice(previous => previous?.choiceKey === choiceKey ? previous : null);
  }, [choiceKey]);
  const operations = ctx.get('draftOperations');
  React.useSyncExternalStore(operations.subscribe, operations.getSnapshot);
  const pending = operations.pending;
  const update = next => {
    state.directFeedback = { ...(state.directFeedback || {}), ...next };
    operations.notice = { feedback: state.directFeedback, run, issueNumber: issue?.number, scope };
    operations.changed();
  };
  const available = canFillIssueActionDraft(actions, 'active');
  const newAvailable = canFillIssueActionDraft(actions, 'new');
  const run = async (target, requestOverride, pinnedIdentity) => {
    if (scope !== actionDraftKey(st, '', '')) {
      update({ status: '项目或仓库已切换，原请求已停止。', retry: null });
      return;
    }
    const token = operations.begin();
    if (!token) return;
    let expectedIdentity;
    try {
      expectedIdentity = pinnedIdentity || actions?.captureTarget?.();
      const text = requestOverride.text;
      state.directRequest = { baseText: text, text };
      update({ status: '正在填入…', retry: null, retryConfirmed: false });
      const result = await sendIssueActionDraft(st, target, text, { expectedIdentity, operationToken: token });
      update({ status: result.status === 'filled' ? '已填入' : '已请求填入', retry: null });
    } catch (error) {
      update({ status: error.code === 'draft-result-unknown' ? '无法确认是否填入，请先检查输入框。' : '填入失败：' + String(error.message || error), retry: { target, requestOverride, expectedIdentity, unknown: error.code === 'draft-result-unknown' } });
    } finally { operations.end(token); }
  };
  const h = React.createElement;
  const notice = operations.notice?.scope === actionDraftKey(st, '', '') ? operations.notice : null;
  React.useEffect(() => {
    if (!toolbar || !notice || notice.feedback.retry || notice.feedback.status === '正在填入…') return;
    const timer = setTimeout(() => { if (operations.notice === notice) { operations.notice = null; operations.changed(); } }, 3500);
    return () => clearTimeout(timer);
  }, [toolbar, notice]);
  if (toolbar) {
    const current = notice?.feedback;
    return h('span', { 'data-issue-toolbar-actions': '', style: { display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, minWidth: 0, maxWidth: '100%' } }, [
      current?.status ? h('span', { key: 'toast', 'data-draft-toast': '', style: { position: 'fixed', bottom: 16, right: 16, zIndex: 1000, maxWidth: 'min(360px, calc(100vw - 32px))', boxSizing: 'border-box', padding: '8px 12px', borderRadius: 8, background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--foreground, inherit)', border: '1px solid var(--dsw-alias-border-l1)', boxShadow: '0 2px 12px #0002', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } }, [
      current?.status ? h('span', { key: 'notice', role: 'status', 'aria-live': 'polite', style: { fontSize: 11, minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' } }, (notice?.issueNumber ? '#' + notice.issueNumber + ' · ' : '') + current.status) : null,
      current?.retry ? h('button', { key: 'retry', type: 'button', className: 'dsws-btn', disabled: pending, onClick: e => {
        e.stopPropagation();
        if (current.retry.unknown && !current.retryConfirmed) {
          current.retryConfirmed = true; current.status = '请先检查原目标输入框，避免重复填入。'; operations.changed(); return;
        }
        notice.run(current.retry.target, current.retry.requestOverride, current.retry.expectedIdentity);
      } }, current.retry.unknown && current.retryConfirmed ? '已检查输入框，重试' : '重试') : null,
      h('button', { key: 'close', className: 'dsws-btn ghost', 'aria-label': '关闭提示', onClick: () => { operations.notice = null; operations.changed(); } }, '×'),
      ]) : null,
    ]);
  }
  const isMap = request.skill === 'wayfinder' && request.target.labels.includes('wayfinder:map');
  const parent = issue.parentKey === null ? null : Number(issue.parentKey);
  const targetKind = isMap ? 'map' : parent === null ? 'standalone' :
    Number.isSafeInteger(parent) && parent > 0 ? 'child' : 'unknown';
  const factoryNavigation = ctx.get('factoryNavigation');
  const showDialog = request.kind === 'execute' && (isMap || request.skill === 'implement-spec');
  const ticketOptions = !showDialog && (request.kind === 'fix' ||
    (request.kind === 'execute' && request.target.labels.includes('ready-for-agent')));
  const selected = ticketChoice?.choiceKey === choiceKey ? ticketChoice.value : 'interactive-stage';
  const en = language === 'en';
  const choose = target => {
    if (!showDialog) {
      const [mode, executionScope] = selected.split('-');
      run(target, ticketOptions ? buildRequest(mode, executionScope) : request);
      return;
    }
    try {
      setModeSelection({ target, choiceKey, identity: actions?.captureTarget?.() });
    } catch (error) { update({ status: '无法确认目标聊天：' + String(error.message || error), retry: null }); }
  };
  return h('span', { 'data-issue-direct-actions': true, style: { display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, minWidth: 0, maxWidth: '100%' } }, [
    factoryNavigation && !request.roleConflict ? h('button', {
      key: 'factory', type: 'button', className: 'dsws-btn', 'data-open-factory': '', disabled: pending,
      title: en ? 'Run progress, acceptance, recordings, experiments and review' : '运行进度、验收中心、录屏、试验与复盘',
      onClick: event => {
        event.stopPropagation();
        if (scope !== actionDraftKey(st, '', '')) return;
        factoryNavigation.open(issue.number, issue.title, st.snapshot?.workspaceRoot || st.cwd, {
          number: Number(issue.number), kind: targetKind, parent: isMap ? null : parent,
        }, issue.body, issue.blockedBy?.nodes ?? issue.blockedBy);
      },
    }, en ? 'Open in factory' : '在工厂打开') : null,
    modeSelection?.choiceKey === choiceKey ? h(MapExecutionModeDialog, { key: 'mode', target: modeSelection.target, isMap, disabled: pending, onCancel: () => setModeSelection(null), onConfirm: (mode, executionScope) => {
      const { target, identity } = modeSelection;
      setModeSelection(null);
      run(target, buildRequest(mode, executionScope), identity);
    } }) : null,
    ticketOptions ? h('select', {
      key: 'options', 'data-ticket-execution': '', 'aria-label': en ? 'Ticket decision mode and scope' : '本票执行模式与范围',
      title: en ? 'Applies to this ticket only' : '仅作用于本票，不扩大到整张地图',
      value: selected, disabled: pending || (!available && !newAvailable),
      onClick: e => e.stopPropagation(), onChange: e => setTicketChoice({ choiceKey, value: e.target.value }),
      style: { fontSize: 11, padding: '2px 4px', maxWidth: '100%', borderRadius: 4, background: 'var(--dsw-alias-bg-layer-2)', color: 'inherit', border: '1px solid var(--dsw-alias-border-l1)' },
    }, [
      ['interactive-stage', en ? 'Ask · Stage' : '交互 · 单阶段'],
      ['autonomous-stage', en ? 'Auto · Stage' : '静默 · 单阶段'],
      ['interactive-workflow', en ? 'Ask · Workflow' : '交互 · 全流程'],
      ['autonomous-workflow', en ? 'Auto · Workflow' : '静默 · 全流程'],
    ].map(([value, label]) => h('option', { key: value, value }, label))) : null,
    h('button', { key: 'active', type: 'button', className: 'dsws-btn primary', 'aria-label': '填入当前聊天', disabled: pending || !available, title: available ? '填入当前聊天，不会自动发送' : actions?.capabilities?.reason || '当前聊天不可用', onClick: e => { e.stopPropagation(); choose('active'); }, style: { background: colorHex, fontSize: 11, padding: '2px 6px' } }, pending ? '填入中…' : '填入当前聊天'),
    h('button', { key: 'new', type: 'button', className: 'dsws-btn', 'aria-label': '填入新聊天', disabled: pending || !newAvailable, title: newAvailable ? '填入新聊天，沿用来源项目及实际目录，不会自动发送' : actions?.capabilities?.newReason || actions?.capabilities?.reason || '新聊天不可用', onClick: e => { e.stopPropagation(); choose('new'); }, style: { fontSize: 11, padding: '2px 6px' } }, '填入新聊天'),
  ]);
}

export function adaptDirectIssueActions(source) {
  const insert = 'const IssueDetail = function (props) {';
  if (source.split(insert).length !== 2) throw new Error('Direct Issue detail boundary changed');
  source = source.replace(insert, ExecutionChoices.toString() + '\n' + MapExecutionModeDialog.toString() + '\n' + DirectIssueActions.toString() + '\n' + insert);
  // Let the two compact draft buttons wrap when a narrow row needs it.
  for (const before of [
    "h('div', { style: { display: 'flex', alignItems: 'center', gap: 3, flex: 'none', marginLeft: 'auto' } }, [",
    "t.state === 'OPEN' ? h('div', { style: { display: 'flex', gap: 4, alignItems: 'center', flex: 'none' } }, [",
  ]) {
    if (source.split(before).length !== 2) throw new Error('Direct Issue row sizing boundary changed');
    source = source.replace(before, before.replace("flex: 'none'", "flex: '0 1 auto', minWidth: 0, maxWidth: '100%', whiteSpace: 'normal'"));
  }
  const rowStart = source.indexOf('const mkRowAction = function');
  const rowReturn = source.indexOf('return h(Tip, { content: tipByLabel }', rowStart);
  const rowEnd = source.indexOf('      // v21：技能命令', rowReturn);
  if (rowStart < 0 || rowReturn < 0 || rowEnd < 0) throw new Error('Direct Issue row boundary changed');
  source = source.slice(0, rowReturn) + "return h(DirectIssueActions, { st: st, issue: x, colorHex: colorHex, narrow: narrow })\n      }\n" + source.slice(rowEnd);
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
  source = lines.filter(line => !line.includes("tr('tip.copyLink')")).join('\n');
  const legacyStart = source.indexOf('const openInNewSession = function (st, x) {');
  const legacyEnd = source.indexOf('// 彻底移除：extractIssueRefs', legacyStart);
  if (legacyStart < 0 || legacyEnd < 0) throw new Error('Retired Issue preview boundary changed');
  source = source.slice(0, legacyStart) + source.slice(legacyEnd);
  // The old shim is not exposed; all Issue entry points use DirectIssueActions.
  return source;
}
