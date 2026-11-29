import { mapExecutionRequest } from './map-execution-prompt.mjs';
import { ISSUE_ACTION_COMMON } from '../../shared/mattskillsdeck/prompts.mjs';
import {
  issueActionRequest,
  renderIssueActionRequest,
} from '../../shared/mattskillsdeck/issue-actions.mjs';
// Scenario policy is shared by the existing list and detail actions. Labels
// describe facts; ambiguous combinations are handed to the agent, not ranked.

export { issueActionRequest, renderIssueActionRequest };

const SUPPLEMENTAL_ACTIONS = {
  pr: { required: ['scope', 'branch'], goal: '生成或修订 PR 正文草稿，按 Summary、Evidence、Merge Danger 记录实际变化、前后证据、可逆性及影响范围。验证记录先查，缺失或未验证如实标注。仅起草正文，不发布正文、不创建 PR、不推送、不合并；这些需要另行明确指令。' },
  retro: { required: ['session', 'record'], recommend: ['stage'], goal: '读取指定编码会话原始证据，核对已有检查与指令，按严重程度列出证据、问题、环境改进建议及收益；先提供候选供用户选择，再决定修改文件或建票。不默认当前会话，不以项目目录冒充会话标识。' },
  'code-review': { required: ['scope', 'baseline'], goal: '审查指定范围的改动，进行中改动亦可；按仓库标准及来源规格报告可定位的证据和验证缺口，不擅自假设 main 或当前分支。修复进入统一 $implement-spec 流程，不能省略 implement-spec 自带最终审查。' },
};
const ACTION_CONTEXT_LABELS = { scope: '改动范围', branch: '分支或 PR', baseline: '比较基线', session: '目标编码会话', record: '原始会话记录', stage: '阶段／观察' };

function supplementalRequirements(skill, context) {
  const action = SUPPLEMENTAL_ACTIONS[skill];
  const missing = (action?.required || []).filter(name => !String(context[name] || '').trim());
  return { missing: missing.map(name => ACTION_CONTEXT_LABELS[name]), recommended: !!action && !missing.length && (action.recommend || []).every(name => String(context[name] || '').trim()), goal: action?.goal || '用户手动选择此技能；读取完整技能规则，并先查证其所需目标及上下文；目标不明确先澄清，不擅自扩大范围。' };
}

export function supplementalActionRequest(skill, request, context) {
  const { missing, goal } = supplementalRequirements(skill, context);
  const facts = Object.entries(ACTION_CONTEXT_LABELS).map(([name, label]) => [label, String(context[name] || '').trim()]).filter(([, value]) => value).map(([label, value]) => label + '：' + value).join('\n');
  return renderIssueActionRequest({ skill, target: request.target, goal, missing, facts });
}

function canFillIssueActionDraft(actions, target) {
  return typeof actions?.prefill === 'function' && (actions.capabilities?.reliableDraft === true || actions.capabilities?.nativeDraftRequest === true) && actions.capabilities[target] !== false;
}

export async function sendIssueActionDraft(st, target, finalText, options) {
  if (target === 'copy') {
    await navigator.clipboard.writeText(finalText);
    return { status: 'copied', target: 'copy' };
  }
  const actions = ctx.get('codexActions');
  if (!canFillIssueActionDraft(actions, target)) throw new Error('宿主未提供可靠的草稿读取与结果确认，请明确选择复制');
  const result = await actions.prefill(target, finalText, options);
  if (!result || !['filled', 'requested'].includes(result.status) || result.target !== target) {
    const error = new Error(result?.target && result.target !== target ? '宿主返回的目标与所选聊天不一致；草稿已保留' : '宿主填入结果无法确认；草稿已保留');
    error.code = 'draft-result-unknown';
    throw error;
  }
  if (result.status === 'filled' && actions.capabilities.reliableDraft !== true) return { status: 'requested', target };
  return result;
}

export function adaptIssueActions(source) {
  const replaceOnce = (anchor, replacement) => {
    if (source.split(anchor).length !== 2) throw new Error('Issue action boundary changed: ' + anchor.slice(0, 80));
    source = source.replace(anchor, () => replacement);
  };
  const replaceFunction = (start, end, replacement) => {
    const first = source.indexOf(start), last = source.indexOf(end, first);
    if (first < 0 || last < 0) throw new Error('Issue action function boundary changed');
    source = source.slice(0, first) + replacement + '\n    ' + source.slice(last);
  };
  replaceFunction('const rowActionKind = function (x) {', 'const actionColorOf =', 'const rowActionKind = x => issueActionRequest(x, "").kind;');
  replaceFunction('const rowActionText = function (st, x) {', '// v19：共享 —— 行级动作', `const rowActionText = (st, x) => issueActionRequest(x, issueUrlFor(st, x.number) || '#' + x.number).text;`);
  // Empty/done map shortcuts must not bypass an unresolved role conflict.
  replaceOnce('const mapDone=!!(isMap&&', 'const mapDone=!!(!issueActionRequest(x, "").roleConflict&&isMap&&');
  replaceOnce('const mapEmpty=!!(isMap&&', 'const mapEmpty=!!(!issueActionRequest(x, "").roleConflict&&isMap&&');
  const anchor = '    // 1. 技能目录 + 场景推荐映射';
  replaceOnce(anchor, mapExecutionRequest.toString() + '\nconst ISSUE_ACTION_COMMON = ' + JSON.stringify(ISSUE_ACTION_COMMON) + ';\nconst SUPPLEMENTAL_ACTIONS = ' + JSON.stringify(SUPPLEMENTAL_ACTIONS) + ';\nconst ACTION_CONTEXT_LABELS = ' + JSON.stringify(ACTION_CONTEXT_LABELS) + ';\n' + renderIssueActionRequest.toString() + '\n' + supplementalRequirements.toString() + '\n' + issueActionRequest.toString() + '\n' + supplementalActionRequest.toString() + '\n' + canFillIssueActionDraft.toString() + '\n' + sendIssueActionDraft.toString() + '\n' + anchor);
  return source;
}
