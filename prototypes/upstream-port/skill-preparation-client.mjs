import { invokedSkillNames } from './request-preparation.mjs';

// Like handoff, setup requests an editable draft. Only the receiving agent
// can check the loaded skill and prerequisites before changing the project.
async function fillSetupDraft(st, text) {
  const operations = ctx.get('draftOperations');
  const token = operations.begin();
  if (!token) return;
  const en = promptLang() === 'en';
  try {
    const expectedIdentity = ctx.get('codexActions')?.captureTarget?.();
    const project = expectedIdentity?.projectRoot || expectedIdentity?.cwd;
    const cwd = st.cwd || st.snapshot?.workspaceRoot;
    if (!project || !cwd || !handoffCwdMatches(project, cwd))
      throw new Error(en ? 'Check the current project first.' : '请先核对当前项目。');
    const note = en
      ? 'Before making changes, verify the loaded setup skill, tools and project. Stop and report any missing prerequisite.'
      : '修改前先核验当前项目、实际加载的初始化技能及所需工具，缺项时停止并说明原因。';
    const result = await sendIssueActionDraft(st, 'active', text + '\n\n' + note, { expectedIdentity, operationToken: token });
    flash(st, result.status === 'filled'
      ? (en ? 'Review the setup draft before sending.' : '已填入初始化草稿，请核对后发送。')
      : (en ? 'Setup draft requested. Check the input.' : '已请求填入初始化草稿，请核对输入框。'), 'ok');
  } catch (error) {
    flash(st, String(error.message || error), 'warn');
  } finally {
    operations.end(token);
  }
}

export function adaptSkillPreparation(source) {
  for (const [anchor, replacement] of [
    ["if (t === ACTION_TYPE.INJECT_PROMPT) {", "if (t === ACTION_TYPE.INJECT_PROMPT) {\n        if (action.prompt === 'setupRun' && ctx.setupDraft) { ctx.setupDraft(); return { ok: true, action } }"],
    ["inject: function (text, args) { try { inject(st, text)", "setupDraft: () => injectSetupDecision(st, undefined, { allowCard: true }),\n          inject: function (text, args) { try { inject(st, text)"],
    ["inject: function(t,a){ try{ inject(st,t)", "setupDraft: () => injectSetupDecision(st, undefined, { allowCard: true }),\n            inject: function(t,a){ try{ inject(st,t)"],
    ['inject(st, dec.text)', "kind === 'setup' ? fillSetupDraft(st, dec.text) : inject(st, dec.text)"],
  ]) {
    if (source.split(anchor).length !== 2) throw new Error('Setup draft boundary changed: ' + anchor);
    source = source.replace(anchor, replacement);
  }
  const helper = `    const codexPrepareSkillUse = async function (st, text) {
      const names = (${invokedSkillNames.toString()})(text, CODEX_SKILL_NAMES);
      if (!names.length) return true;
      const preparation = ctx.get('skillPreparation');
      if (!preparation) { st.skillPreparation = { status: 'source-unbound', reason: 'host-capability-unavailable' }; return true; }
      try {
        const results = [];
        for (const name of names) results.push(await preparation.prepare(name));
        st.skillPreparation = { names: names, results: results };
        if (typeof emit === 'function') emit(st);
        const updated = results.some(function (result) { return (result.bindings || []).some(function (binding) { return binding.status === 'updated' }) });
        const failed = results.some(function (result) { return !['checked','source-unbound','binding-invalid'].includes(result.status) });
        if (updated || failed) {
          const retained = results.some(function (result) { return (result.bindings || []).some(function (binding) { return binding.usable }) });
          flash(st, updated ? '技能状态已变化，请先核对草稿再重试；旧出口已停止。' : retained ? '技能检查未通过，现有可用规则已保留；请先核对来源与草稿再重试。' : '技能检查未通过，尚无已核验可用来源；请先查证缺项，旧出口已停止。', 'warn');
          return false;
        }
        return true;
      } catch (error) {
        st.skillPreparation = { status: 'prepare-failed' };
        flash(st, String(error && error.message || '技能更新状态无法核验；旧出口已停止。'), 'warn');
        return false;
      }
    };
`;
  const first = '    const openTextInNewSession = function (st, text, title, opts) {';
  if (source.split(first).length !== 2) throw new Error('Skill preparation boundary changed');
  source = source.replace(first, fillSetupDraft.toString() + '\n' + helper + first);
  for (const [before, after] of [
    ['const inject = (st, text) => {', 'const inject = async (st, text) => {'],
    ['const openTextInNewSession = function (st, text, title, opts) {', 'const openTextInNewSession = async function (st, text, title, opts) {'],
    ['const copyText = (st, text, okMsg) => {', 'const copyText = async (st, text, okMsg) => {'],
  ]) {
    if (source.split(before).length !== 2) throw new Error('Skill preparation outlet boundary changed: ' + before);
    source = source.replace(before, after + '\n      if (!await codexPrepareSkillUse(st, text)) return false;');
  }
  return source;
}
