import path from 'node:path';
import { contextRequest, CONTEXT_REQUEST_IDS, CONTEXT_REQUEST_VERSION } from './context-requests.mjs';
import { issueActionRequest } from '../../shared/mattskillsdeck/issue-actions.mjs';
import { MANAGED_SKILL_NAMES } from './managed-skill-catalog.mjs';
import { factoryPrompt } from '../../shared/mattskillsdeck/v4/factory-prompt.mjs';

// Only data fields may be supplied. Project, host, issue facts, free-form prompt
// overrides and backend actions must never come from the caller.
const line = { type: 'string', minLength: 1, maxLength: 2048, pattern: '^[^\\u0000-\\u001f\\u007f\\u0085\\u2028\\u2029]+$' };
const fields = Object.fromEntries([
  'url', 'spec', 'scope', 'pr', 'comparisonBase', 'changeRange', 'targetSession',
  'destination', 'related', 'trackerChoice', 'trackerLine', 'contextLayout',
].map(key => [key, line]));
const list = { anyOf: [line, { type: 'array', items: line, minItems: 1, maxItems: 50 }] };
const properties = {
  child: { type:'string',pattern:'^[1-9][0-9]{0,15}$' },
  runId: line,
  revision: { type:'string',pattern:'^[0-9]+$' },
  factoryMap: { type: 'string', pattern: '^[1-9][0-9]{0,15}$', description: '本项目已保存的工厂运行。仅从整图提取子票时须同时提供 child、runId、revision，可另选 language，沿用保存的模式、范围和策略。' },
  key: { type: 'string', pattern: '^[0-9]{1,16}$', description: '当前项目的 Issue 编号，不带 #。' },
  effortId: { type: 'string', pattern: '^[\\p{L}\\p{N}_-][\\p{L}\\p{N}_.-]{0,127}$', description: '仅本地票使用，单个目录名。' },
  id: { type: 'string', enum: CONTEXT_REQUEST_IDS.filter(id => id !== 'skill') },
  skill: { type: 'string', enum: MANAGED_SKILL_NAMES },
  values: { type: 'object', additionalProperties: false, properties: { ...fields, tickets: list, records: list } },
  mode: { type: 'string', enum: ['autonomous', 'interactive'] },
  executionScope: { type: 'string', enum: ['stage', 'workflow'] },
  language: { type: 'string', enum: ['zh', 'en'] },
};

export const promptTool = {
  name: 'deck_prompt_get',
  description: '只读获取当前 Codex 项目侧栏同源的提示词。key、id、skill、factoryMap 四选一。按票号从当前后端读取，effortId 仅随 key 使用。独立动作或技能可带 values。factoryMap 按已保存的目标编号（整图、图内单票或独立票）获取尚未验收且未暂停的接续草稿。只返回文本，不授予权限、不执行技能、不写票、不发送消息。',
  inputSchema: { type: 'object', additionalProperties: false, properties },
  annotations: { readOnlyHint: true, destructiveHint: false },
  _meta: { ui: { visibility: ['model'] } },
};

function validLine(value) {
  return typeof value === 'string' && value.trim() && value.length <= line.maxLength && new RegExp(line.pattern, 'u').test(value);
}

function checkObject(value, allowed) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).some(key => !Object.hasOwn(allowed, key))) throw new Error('提示词参数包含未知字段或对象格式错误。');
}

function validate(args) {
  checkObject(args, properties);
  const binding = ['child','runId','revision'];
  if (binding.some(k=>Object.hasOwn(args,k)) && (!args.factoryMap || !binding.every(k=>Object.hasOwn(args,k)))) throw Error('子票须绑定运行和修订。');
  if (['key', 'id', 'skill', 'factoryMap'].filter(key => Object.hasOwn(args, key)).length !== 1 ||
      (Object.hasOwn(args, 'factoryMap') && Object.keys(args).some(key => !['factoryMap', 'language', ...binding].includes(key))) ||
      (args.key !== undefined ? args.values !== undefined : args.effortId !== undefined)) {
    throw new Error('请提供 key、id、skill、factoryMap 中的一项，不能混用参数。');
  }
  for (const [name, value] of Object.entries(args)) {
    const rule = properties[name];
    if (name === 'values') {
      checkObject(value, rule.properties);
      for (const [field, data] of Object.entries(value)) {
        if (rule.properties[field] === list && Array.isArray(data) &&
            data.length > 0 && data.length <= list.anyOf[1].maxItems && data.every(validLine)) continue;
        if (!validLine(data)) throw new Error('无效的提示词上下文参数：' + field);
      }
    } else if (typeof value !== 'string' || !(rule.enum ? rule.enum.includes(value) : new RegExp(rule.pattern, 'u').test(value))) {
      throw new Error('无效的提示词参数：' + name);
    }
  }
}

async function readTicket({ key, effortId }, project, readIssue) {
  const raw = await readIssue({ key, ...(effortId ? { effortId } : {}), comments: 1, blocking: false });
  const result = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const ticket = result?.data?.ticket;
  if (result?.status !== 'ok') {
    const reason = /^[a-z0-9-]{1,64}$/.test(result?.reason) ? result.reason : 'unavailable';
    throw new Error('deck_issue_get 读取失败（' + reason + '），无法生成票据提示词。');
  }
  if (!result.workspace?.root || path.relative(project, result.workspace.root) !== '' ||
      !ticket || String(ticket.key) !== key || !validLine(ticket.title) || !Array.isArray(ticket.labels) ||
      !ticket.labels.every(validLine) || (ticket.url && (!validLine(ticket.url) || !/^https?:\/\/\S+$/iu.test(ticket.url)))) {
    throw new Error('未能核实当前项目的票据，请用 deck_issue_get 核对后重试。');
  }
  return { title: ticket.title, labels: ticket.labels, url: ticket.url || '#' + key };
}

export async function getPrompt(args, project, readIssue) {
  validate(args);
  const { key, id, skill, mode, executionScope, language = 'zh' } = args;
  const options = { mode, executionScope, language, host: 'codex' };
  const result = { status: 'ok', version: CONTEXT_REQUEST_VERSION };
  if (args.child) {
    const { childPrompt } = await import('../../shared/mattskillsdeck/v4/child-prompt.mjs');
    return { ...result, ...await childPrompt(project,args,'codex') };
  }
  if (args.factoryMap) {
    const { readFactory } = await import('../../shared/mattskillsdeck/v4/store.mjs');
    const snapshot = await readFactory(project).catch(() => { throw new Error('无法核对项目工厂记录，请在侧栏刷新。'); });
    const run = snapshot.runs.find(item => item.map === args.factoryMap);
    const text = run && factoryPrompt(snapshot, run, options);
    if (!text) throw new Error('未找到可接续的运行，请核对目标编号和暂停或验收状态。');
    const { checkDispatchTarget } = await import('../../shared/mattskillsdeck/v4/issue-identity.mjs');
    const { checkRegressions } = await import('../../shared/mattskillsdeck/v4/acceptance-plan.mjs');
    if (run.scope==='workflow') checkRegressions(run.schedule);
    await checkDispatchTarget(project,run);
    const latest = await readFactory(project);
    if (latest.head!==snapshot.head || latest.revision!==snapshot.revision) throw Error('核验期间版本变化，请刷新。');
    return { ...result, factoryMap: run.map, kind: 'factory', skill: /^\$([\w-]+)\b/.exec(text)?.[1] || null, text };
  }
  if (key) {
    const issue = await readTicket(args, project, readIssue);
    const request = issueActionRequest(issue, issue.url, options);
    return { ...result, key, kind: request.kind, skill: request.skill, text: request.text };
  }
  const text = contextRequest(id || 'skill', { ...args.values, project, skill, ...options }, language);
  return { ...result, kind: id || 'skill', skill: /^\$([\w-]+)\b/.exec(text)?.[1] || null, text };
}
