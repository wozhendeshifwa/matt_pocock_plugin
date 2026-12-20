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
  const confirm = () => {
    if (!['newArchitectureReview', 'newBugWayfinder', 'newWayfinder', 'newRequirementDiscussion'].includes(choice) || operations.pending) return;
    if (selection.scope !== actionDraftKey(st, '', '')) { close(); return; }
    const host = ctx.get('codexActions')?.host || 'codex';
    // DSH verifies the original template before accepting one appended goal.
    const goalLine = host === 'dsh' && mode === 'autonomous';
    const text = promptTextFor(st, choice, {
      related: '', mode, executionScope, language: promptLang(), host,
    }) + (architecture || goalLine ? '' : bug ? (en ? NEW_BUG_FIELDS_BODY_EN() : NEW_BUG_FIELDS_BODY()) : en ? '\n\nRequirement: ' : '\n\n需求描述：');
    close();
    openTextInNewSession(st, text, architecture ? (en ? '[New] Architecture improvement' : '[New] 架构优化') : newSessionTitleNew(bug ? 'bug' : 'requirement'), { expectedIdentity: selection.identity });
  };
  return portalTop(h('div', { 'data-requirement-overlay': '', onClick: e => e.stopPropagation(), style: { position: 'fixed', inset: 0, zIndex: 1100, background: '#0006', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 } },
    h('div', { ref, role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId, 'data-requirement-dialog': '', onKeyDown: e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        const controls = [...ref.current.querySelectorAll('input, button:not(:disabled)')].filter(el => el.type !== 'radio' || el.checked || !choice && el.value === 'newWayfinder');
        const first = controls[0], last = controls.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }, style: { width: '100%', maxWidth: 420, maxHeight: 'calc(100vh - 32px)', overflow: 'auto', boxSizing: 'border-box', padding: 20, borderRadius: 12, background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l1)', whiteSpace: 'normal', textAlign: 'left' } }, [
      h('h2', { key: 'title', id: titleId, style: { fontSize: 16, margin: '0 0 12px' } }, architecture ? (en ? 'Architecture improvement' : '架构优化') : bug ? 'Bug' : en ? 'Choose requirement type' : '选择需求类型'),
      h('p', { key: 'intro', style: { fontSize: 12 } }, selection.entry ? (en ? 'Fill an editable draft without sending.' : '仅填入可编辑草稿，不自动发送。') : en ? 'Start by discussing the requirement. Add its description in the new chat draft; nothing is sent automatically.' : '先讨论需求。填入新聊天后，在草稿中补充需求描述，不会自动发送。'),
      ...(selection.entry ? [] : [
        ['newWayfinder', en ? 'Explore a requirement (larger, unclear)' : '探索需求（较大、模糊）', 'wayfinder'],
        ['newRequirementDiscussion', en ? 'Clarify a requirement (smaller, clear)' : '澄清需求（较小、明确）', 'grill-with-docs'],
      ]).map(([value, title, skill]) => h('label', { key: value, style: { display: 'flex', alignItems: 'flex-start', gap: 8, margin: '16px 0', cursor: 'pointer' } }, [
        h('input', { key: 'radio', type: 'radio', name: group, value, checked: choice === value, onChange: () => setChoice(value) }),
        h('span', { key: 'text' }, [h('strong', { key: 'title', style: { display: 'block', fontSize: 13 } }, title), h('span', { key: 'skill', style: { fontSize: 12 } }, skill)]),
      ])),
      choice ? h(ExecutionChoices, { key: 'choices', en, mode, setMode, executionScope, setExecutionScope }) : null,
      h('div', { key: 'buttons', style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } }, [
        h('button', { key: 'cancel', type: 'button', className: 'dsws-btn', onClick: close }, en ? 'Cancel' : '取消'),
        h('button', { key: 'confirm', type: 'button', className: 'dsws-btn primary', disabled: !choice || operations.pending, onClick: confirm }, en ? 'Fill new chat' : '填入新聊天'),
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
