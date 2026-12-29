export function openRequirementChoice(st, entry = '') {
  try {
    st.requirementChoice = { entry, scope: actionDraftKey(st, '', ''), identity: ctx.get('codexActions')?.captureTarget?.() };
    emit(st);
  } catch (error) { flash(st, String(error.message || error), 'warn'); }
}

export function RequirementChoiceDialog({ st, selection }) {
  const h = React.createElement;
  const en = promptLang() === 'en';
  const architecture = selection.entry === 'newArchitectureReview';
  const bug = selection.entry === 'newBugWayfinder';
  const [choice, setChoice] = React.useState(selection.entry || '');
  const [mode, setMode] = React.useState('interactive');
  const [executionScope, setExecutionScope] = React.useState(architecture ? 'workflow' : 'stage');
  const [strategy, setStrategy] = React.useState('standard');
  const [loading, setLoading] = React.useState(false);
  const [problem, setProblem] = React.useState('');
  const ref = React.useRef(null);
  const titleId = React.useId();
  const group = React.useId();
  const operations = ctx.get('draftOperations');
  React.useSyncExternalStore(operations.subscribe, operations.getSnapshot);
  const scope = actionDraftKey(st, '', '');
  const close = () => { st.requirementChoice = null; emit(st); };
  React.useEffect(() => {
    const previous = document.activeElement;
    ref.current?.querySelector('input')?.focus();
    return () => { st.requirementChoice = null; if (previous?.isConnected) previous.focus(); };
  }, []);
  React.useEffect(() => { if (selection.scope !== scope) close(); }, [scope]);
  if (selection.scope !== scope) return null;
  const confirm = async () => {
    if (loading) return;
    if (!['newArchitectureReview', 'newBugWayfinder', 'newWayfinder', 'newRequirementDiscussion'].includes(choice) || operations.pending) return;
    if (selection.scope !== actionDraftKey(st, '', '')) { close(); return; }
    const host = ctx.get('codexActions')?.host || 'codex';
    let intake;
    if (executionScope === 'workflow') {
      setLoading(true);
      setProblem('');
      try {
        intake = await ctx.get('factoryNavigation').open({ intake: true, project: st.cwd || st.snapshot?.workspaceRoot });
      } catch {
        setProblem(en ? 'Cannot verify Factory. Check the main workspace and retry.' : '无法核实工厂，请检查主工作区后重试。');
        return;
      } finally { setLoading(false); }
      if (!ref.current || st.requirementChoice !== selection || selection.scope !== actionDraftKey(st, '', '') || operations.pending) return;
    }
    // Keep the DSH goal line separate from the generated template.
    const goalLine = host === 'dsh' && mode === 'autonomous';
    const text = promptTextFor(st, choice, {
      related: '', mode, executionScope, strategy, intake, language: promptLang(), host,
    }) + (architecture || goalLine ? '' : bug ? (en ? NEW_BUG_FIELDS_BODY_EN() : NEW_BUG_FIELDS_BODY()) : en ? '\n\nRequirement: ' : '\n\n需求描述：');
    // This template already requires verification before execution. Preparing
    // a user-editable draft must not depend on installing or updating skills.
    const token = operations.begin();
    if (!token) return;
    try {
      const result = await sendIssueActionDraft(st, 'new', text, { expectedIdentity: selection.identity, operationToken: token });
      if (!ref.current || st.requirementChoice !== selection) return;
      close();
      flash(st, result.status === 'filled' ? tr('toast.injected')
        : en ? 'New draft requested. Check the project and input before sending.' : '已请求打开新草稿，请核对项目与输入框后发送。', 'ok');
    } catch (error) {
      if (error.code === 'draft-result-unknown') {
        close();
        flash(st, String(error.message || error), 'warn');
      } else setProblem(String(error.message || error));
    } finally {
      operations.end(token);
    }
  };
  return portalTop(h('div', { 'data-requirement-overlay': '', onClick: e => e.stopPropagation(), style: { position: 'fixed', inset: 0, zIndex: 1100, background: '#0006', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 } },
    h('div', { ref, role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId, 'data-requirement-dialog': '', onKeyDown: e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        const controls = [...ref.current.querySelectorAll('input:enabled, select:enabled, button:enabled')].filter(el => el.type !== 'radio' || el.checked || !choice && el.value === 'newWayfinder');
        const first = controls[0], last = controls.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }, style: { width: '100%', maxWidth: 420, maxHeight: 'calc(100vh - 32px)', overflow: 'auto', boxSizing: 'border-box', padding: 20, borderRadius: 12, background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l1)', whiteSpace: 'normal', textAlign: 'left' } }, [
      h('h2', { key: 'title', id: titleId, style: { fontSize: 16, margin: '0 0 12px' } }, architecture ? (en ? 'Architecture improvement' : '架构优化') : bug ? 'Bug' : en ? 'Choose requirement type' : '选择需求类型'),
      h('p', { key: 'intro', style: { fontSize: 12 } }, selection.entry ? (en ? 'Fill an editable draft without sending.' : '仅填入可编辑草稿，不自动发送。') : en ? 'Start by discussing the requirement. Add its description in the new chat draft; nothing is sent automatically.' : '先讨论需求。填入新聊天后，在草稿中补充需求描述，不会自动发送。'),
      h('fieldset', {key:'settings', disabled:loading, style:{border:0, margin:0, padding:0, minWidth:0}},
      ...(selection.entry ? [] : [
        ['newWayfinder', en ? 'Explore a requirement (larger, unclear)' : '探索需求（较大、模糊）', 'wayfinder'],
        ['newRequirementDiscussion', en ? 'Clarify a requirement (smaller, clear)' : '澄清需求（较小、明确）', 'grill-with-docs'],
      ]).map(([value, title, skill]) => h('label', { key: value, style: { display: 'flex', alignItems: 'flex-start', gap: 8, margin: '16px 0', cursor: 'pointer' } }, [
        h('input', { key: 'radio', type: 'radio', name: group, value, checked: choice === value, onChange: () => setChoice(value) }),
        h('span', { key: 'text' }, [h('strong', { key: 'title', style: { display: 'block', fontSize: 13 } }, title), h('span', { key: 'skill', style: { fontSize: 12 } }, skill)]),
      ])),
      choice ? h(ExecutionChoices, { key: 'choices', en, mode, setMode, executionScope, setExecutionScope: value => { setProblem(''); setExecutionScope(value); } }) : null,
      choice && executionScope === 'workflow' && h('label', {style:{display:'grid',gap:5,marginBottom:12}},
        en ? 'Factory strategy' : '工厂执行策略',
        h('select', {value:strategy,onChange:e=>setStrategy(e.target.value)},
          h('option',{value:'standard'},en?'Standard':'常规'),
          h('option',{value:'parallel'},en?'Parallel':'并行'),
          h('option',{value:'persistent'},en?'Persistent':'持续攻关')),
        h('small',null,en?'After you send, the agent links the target and continues in Factory within authorization.':'发送后，AI 在授权内关联工单，自动进入工厂推进至验收。'))),
      problem && h('p',{key:'problem',role:'alert'},problem),
      h('div', { key: 'buttons', style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } }, [
        h('button', { key: 'cancel', type: 'button', className: 'dsws-btn', onClick: close }, en ? 'Cancel' : '取消'),
        h('button', { key: 'confirm', type: 'button', className: 'dsws-btn primary', disabled: loading || !choice || operations.pending, onClick: confirm }, loading ? (en?'Checking…':'核对中…') : en ? 'Fill new chat' : '填入新聊天'),
      ]),
    ])));
}

export function adaptRequirementChoice(source) {
  source = source.replace("新会话中打开 /wayfinder 新增需求 prompt（继承当前工作区）", '选择需求类型，在新聊天中讨论需求（沿用当前项目）')
    .replace('Open a /wayfinder new-requirement prompt in a new session (same workspace)', 'Choose a requirement type and discuss it in a new chat (same project)');
  const anchor = 'const useTabsRow = function (s, tabsRef) {';
  if (source.split(anchor).length !== 2) throw new Error('Requirement tabs boundary changed');
  source = source.replace(anchor, openRequirementChoice.toString() + '\n' + RequirementChoiceDialog.toString() + '\n' + anchor);
  const call = "openTextInNewSession(s, newWayfinderText(s), newSessionTitleNew('requirement'))";
  if (source.split(call).length !== 3) throw new Error('Requirement entry points changed');
  const bugCall = "openTextInNewSession(s, newBugWayfinderText(s), newSessionTitleNew('bug'))";
  if (source.split(bugCall).length !== 3) throw new Error('Bug entry points changed');
  source = source.replaceAll(bugCall, "openRequirementChoice(s, 'newBugWayfinder')");
  source = source.replaceAll(call, 'openRequirementChoice(s)');
  const items = '  return { tabsRef: tabsRef, items: items }';
  if (source.split(items).length !== 2) throw new Error('Requirement dialog mount boundary changed');
  return source.replace(items, "  if (s.requirementChoice) items.push(h(RequirementChoiceDialog, { key: 'requirement-choice', st: s, selection: s.requirementChoice }));\n" + items);
}
