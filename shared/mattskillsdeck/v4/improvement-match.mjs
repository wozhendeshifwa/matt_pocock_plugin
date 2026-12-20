import { createHash } from 'node:crypto'
import { verificationIndex } from './improvement-version.mjs'
export { diffVerification } from './improvement-version.mjs'

function addCheck(checks, source, item, definition, originals) {
  const { method, runner, host, scenario, expected } = definition
  const id = createHash('sha256').update(JSON.stringify([method, runner, host, scenario, expected])).digest('hex')
  if (!checks.has(id)) checks.set(id, { id, ...definition, criteria: [], originals: [], sources: [] })
  const check = checks.get(id)
  if (!check.criteria.includes(item.id)) check.criteria.push(item.id)
  for (const method of originals) {
    if (!check.originals.some(o => o.criterion === item.id && o.method === method)) {
      check.originals.push({ criterion: item.id, method })
    }
  }
  if (source) check.sources.push({ id: source.id, revision: source.revision, criterion: item.id, method: source.method })
  return id
}

const methods = {
  counter: { stage: 'regression', runner: 'counter', evidence: ['反例输入与预期', '本轮实际结果和证据位置'] },
  test: { stage: 'test', runner: 'test', evidence: ['回归用例与本轮实测结果', '测试日志位置'] },
  codex: { stage: 'native', runner: 'native', evidence: ['Codex 实际加载标识', '原生操作、观察与证据位置'] },
  dsh: { stage: 'native', runner: 'native', evidence: ['DSH 实际加载标识', '原生操作、观察与证据位置'] },
  spec: { stage: 'review', runner: 'spec', evidence: ['独立规格审查者', '验收项对照与反证位置'] },
  quality: { stage: 'review', runner: 'quality', evidence: ['独立质量审查者', '缺陷复查与反证位置'] },
}

const goal = text => text.replace(/^\s*#\d+\s+/, '').trim()
const native = method => method === 'codex' || method === 'dsh'

// Match an admission rule by both its input and its effect on acceptance.
// Neither the name of the source map nor its choice of counter ID is a rule.
function regression(scenario, expected) {
  if (/版本|旧资源/.test(scenario) && /加载/.test(scenario) && /构建/.test(expected) && /草稿/.test(expected)) {
    return 'loaded-build'
  }
  if (/销毁|卸载/.test(scenario) && /宿主/.test(scenario) && /计时器/.test(expected) && /命令/.test(expected)) {
    return 'host-disposal'
  }
  if (/凭据|证据|证明/.test(scenario) && /无效/.test(expected) && /解锁|放行/.test(expected)) {
    if (/未测|未实测|not (?:yet )?(?:measured|tested)/i.test(scenario)) return 'proof-variants'
    if (/占位/.test(scenario) && /审查/.test(scenario)) return 'proof-base'
  }
}

function touchesAdmission({ text, modules }) {
  if (/筛选|过滤|搜索|排序/.test(text) && !/放行|解锁|拦截|准入|门槛|校验/.test(text)) return false
  const proof = /凭据|证据|证明|审查人|实测结果|测试记录|独立审查|测试者|evidence|proof/i.test(text) ||
    /observation\.mjs|evidence|proof/i.test(modules)
  return proof && /准入|放行|解锁|解除阻塞|拒绝|拦截|独立性|有效性|校验|防止|阻止|不得|不能|门槛|门禁|gate|reject|validate/i.test(text)
}

function namedHost(text) {
  const dsh = /\bdsh\b|\bdeepseek(?: harness)?\b/i.test(text)
  const codex = /\bcodex\b|upstream-port/i.test(text)
  if ((codex && dsh) || /共享|两端|双端|双宿主/.test(text)) return 'shared'
  if (codex) return 'codex'
  if (dsh) return 'dsh'
}

// A general rule inherits the affected adapter. Explicit native obligations
// keep their concrete host even when the implementation is shared.
function effectiveHost(source, task) {
  if (native(source)) return source
  return native(task) ? task : 'shared'
}

// Do not join unrelated facts into a synthetic scenario. Newlines cannot
// occur in a validated source fact. Explicit exclusions supply no evidence.
const exclusion = /(?:不涉及|未涉及|不包含|不触及|不影响|不改动|不修改|无需修改|排除在外|does not affect|out of scope)[^。；;，,\n]*/gi
const inScope = value => value.replace(exclusion, '')

function taskFacts(item, context = {}) {
  const { host, goal: purpose, acceptance = [], modules = [], changes = [] } = context
  const target = inScope(goal(purpose || item.text))
  const criteria = item.counters.flatMap(c => [c.input, c.expected])
  const detailed = changes.length > 0 && acceptance.length > 0
  const text = [detailed ? '' : target, ...acceptance, ...changes, ...criteria].map(inScope).join('\n').trim()
  const displayOnly = value => /帮助页|文档|说明文字|文案|图标|配色|排版|样式|示例|关键词|仅展示/.test(value)
  const presentation = changes.length ? changes.every(displayOnly) :
    displayOnly(target) || (modules.length > 0 && modules.every(name => /\.md$/i.test(name)))
  const shared = modules.some(name => /(^|[/\\])shared[/\\]|共享核心/.test(name))
  const required = item.needs.filter(native)
  const moduleHost = namedHost(modules.join('\n'))
  // A named adapter narrows a generic shared hint regardless of wording.
  // For a two-adapter requirement, the examples under acceptance alone
  // cannot narrow the actual target and changed modules.
  const scope = [item.text, purpose ?? '', ...changes]
  const dual = required.length === 2 && host === 'shared' && !native(moduleHost) &&
    !scope.some(value => native(namedHost(inScope(value))))
  const restrictions = (dual ? scope : [...scope, ...acceptance]).map(inScope).map(namedHost).filter(native)
  const adapters = new Set([host, moduleHost, ...restrictions, required.length === 1 && required[0]].filter(native))
  const inferred = adapters.size === 1 ? [...adapters][0] : host ?? namedHost(text) ?? 'shared'
  const ambiguous = (host !== undefined && host !== 'shared' && !native(host)) ||
    (adapters.size > 1 && (!shared || restrictions.length > 0))
  const excluded = [item.text, purpose ?? '', ...acceptance, ...changes].flatMap(value => value.match(exclusion) ?? [])
  const constraints = [goal(item.text), target, ...acceptance, ...changes]
  return {
    text, target, detailed, excluded, supplement: purpose && target, constraints, presentation, ambiguous,
    changes: changes.map(inScope).join('\n'), acceptance: acceptance.map(inScope).join('\n'),
    host: shared ? 'shared' : inferred, modules: modules.join('\n'),
  }
}

function touchesLoading({ text, modules }) {
  if (!/版本|构建|资源|产物|旧版|旧包|加载标识/.test(text)) return false
  return /实际加载|安装|重载|热更新|部署|升级|刷新|重新加载/.test(text) ||
    (/替换|加载新|加载同源|载入|换包/.test(text) && /桌面|安装|宿主|插件|两端|双端/.test(text + modules))
}

function touchesDisposal({ text, modules }) {
  return /关闭|卸载|销毁|释放|回收|清理|终止|取消|dispose|abort/i.test(text) &&
    /宿主|插件|subprocess|子进程|命令/.test(text + modules) &&
    /计时器|命令|子进程|subprocess|超时|deadline/i.test(text + modules)
}

// Comparison alone never establishes an observable result.
function fact(value) {
  return typeof value === 'string' && value.length <= 4096 && !!value.trim() &&
    /^[\p{L}\p{N} #.,!?。，、:;“”‘’「」()_+-]+$/u.test(value.normalize('NFKC'))
}

// Require every clause to describe an input or a result supported by the
// selected check. Matching the risk alone never validates extra instructions.
const admissionInput = /^(?:以占位(?:文字|符)充当 (?:DSH|Codex) (?:凭据|证据)|或?将测试者、两名审查人重复登记|另设一条有效对照|(?:DSH|Codex) 凭据改成(?:未测|尚未实测|not measured|not yet tested)(?:、(?:未测|尚未实测|not measured|not yet tested))*|保留其余无效项和有效对照)$/
const admissionResult = /^(?:[1-9]\d{0,3} 条无效(?:记录|输入)(?:均不能解锁下游|全部被拦住)|(?:证据齐备且审查独立的)?有效对照可以?(?:放行|解锁))$/
const loadingInput = /^(?:版本号相同的旧资源可能滞留|(?:依次)?检查真实桌面的(?:项目|加载标识|验收进度|草稿)(?:[、和](?:项目|加载标识|验收进度|草稿))*)$/
const loadingResult = /^(?:(?:两端|Codex|DSH)显示与同源构建一致的标识(?:和同一张地图)?|核对生成内容|不送出测试任务|保留已有草稿)$/
const disposalInput = /^(?:完成一次普通读取后(?:立即)?销毁宿主上下文|再?对比有命令执行中的情况|测试只放在隔离进程|不再(?:次)?干扰用户任务)$/
const disposalResult = /^(?:命令完成后计时器(?:全部)?回收|销毁不会产生未处理的拒绝或启动新命令|运行中的操作可终止)$/

// A filter change has two independently observable effects: the active
// page and the membership of rows on it. Consume the whole outcome.
function pagination(scenario, expected) {
  const input = /^(?:在(?:列表|表格)?(?:第[一二三四五六七八九十百0-9]+页|最后一页|末页))?(?:切换|修改|更改)(分类|类别|标签|状态)?(?:筛选条件|筛选|过滤条件)?$/.exec(scenario)
  if (!input) return false
  const result = expected.replace(/。$/, '')
  const change = /^(?:(?:切换|修改|更改)(分类|类别|标签|状态)?(?:筛选条件|筛选)?|(分类|类别|标签|状态)(?:切换|改变))后[，,]?/.exec(result)
  const field = change?.[1] ?? change?.[2]
  if (field && field !== input[1]) return false
  const state = result.slice(change?.[0].length ?? 0)
  if (/^(?:分页|页码|列表)?(?:回到|返回|重置到|重置为)(?:第一页|首页|第1页)$/.test(state)) return true
  const rows = /^(?:第一页|首页|第1页)(?:不能出现|不应包含|不显示|不得出现)原(分类|类别|标签|状态)的(?:条目|记录|数据)$/.exec(state)
  return !!rows && rows[1] === input[1]
}

function observable(scenario, expected, task, counter, runner) {
  const fits = (text, pattern) => text.replace(/。$/, '').split(/[，,。]/).every(part => pattern.test(part.trim()))
  if (runner?.startsWith('proof-')) {
    const outcomes = expected.replace(/。$/, '').split(/[，,。]/).map(part => part.trim())
    return fits(scenario, admissionInput) && outcomes.length === 2 &&
      outcomes.filter(part => /^\d/.test(part)).length === 1 &&
      outcomes.every(part => admissionResult.test(part))
  }
  if (runner === 'loaded-build' && fits(scenario, loadingInput)) return fits(expected, loadingResult)
  if (runner === 'host-disposal' && fits(scenario, disposalInput)) return fits(expected, disposalResult)
  // A repeated method may reference a complete current requirement, never
  // a fragment extracted from a prohibition or a historical instruction.
  const current = task.constraints.flatMap(value => inScope(value).split(/[，,。；;]/).map(part => part.trim()))
  if (!counter && scenario === expected) {
    return current.includes(scenario) &&
      /^(?:(?:导出|渲染|显示|预览|生成|查询)(?:账单|订单|报表|明细|列表|草稿)(?:明细|保留小数位)?|(?:账单|订单|报表)导出|(?:分类筛选|筛选分类)后重置(?:页码|分页))$/.test(scenario)
  }
  const context = scenario.replace(/^(?:仅在 )?(?:DSH|Codex) /, '')
  if (/^(?:安装后加载旧版本|加载旧资源)$/.test(context)) {
    return /^(?:(?:两端|Codex |DSH )(?:专属)?)?(?:草稿与构建(?:保持)?一致|构建同源并保留草稿)$/.test(expected)
  }
  if (/^销毁 (?:Codex|DSH) 宿主$/.test(scenario)) return /^(?:Codex|DSH) 计时器与命令全部回收$/.test(expected)
  if (pagination(context, expected)) return true
  // Each ordinary check measures one result for its own input. Unknown
  // conjunctions need clarification, even when their fragments look valid.
  const result = expected.replace(/。$/, '')
  const noDelivery = /^(?:禁止|不得|未|没有|不会)(?:自动)?(?:发送(?:测试任务|邮件)?|转发给其他人)$/
  if (/^(?:导出(?:(?:带小数的)?账单(?:保留小数位)?|含税金额|订单|报表)|(?:订单|账单|报表)导出)$/.test(context)) {
    return fixedPrecision(result)?.complete || /^(?:保留|显示)币种$/.test(result) || noDelivery.test(result)
  }
  if (/^导出空(?:账单|订单|报表)$/.test(context)) return result === '只包含表头'
  if (/^按(?:时间|价格)排序已选订单$/.test(context)) return result === '清空选择'
  if (context === '慢加载子票') return result === '首帧至末帧都不闪现'
  if (context === '点击保存 保留草稿') return result === '保留最后一次编辑记录'
  if (context === '恢复会话草稿') return result === '草稿保留原换行'
  if (/^(?:预览|生成|打开)草稿$/.test(context)) {
    const [state, delivery, ...rest] = result.split(/[，,]/).map(part => part.trim())
    return noDelivery.test(result) || (/^草稿(?:已显示|可编辑)$/.test(state) &&
      !rest.length && (delivery === undefined || noDelivery.test(delivery)))
  }
  return false
}

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })

function terms(text) {
  const values = new Set()
  let singleton = ''
  for (const { isWordLike, segment } of segmenter.segment(text.toLowerCase())) {
    // ICU may split a two-character technical term into two single characters.
    const current = /^\p{Script=Han}$/u.test(segment) ? segment : ''
    if (singleton && current) values.add(singleton + current)
    singleton = current
    if (isWordLike && segment.length > 1 && !/^(?:更新|调整|修改|处理|优化|功能|支持|相关|模块|the|and|for|to)$/.test(segment)) {
      values.add(segment)
    }
  }
  return values
}

// A title alone cannot authorize a fuzzy match. A reordered description
// needs independent support from both the changed behavior and the spec.
function corroborated(source, task) {
  if (!task.changes || !task.acceptance || !fact(source.goal)) return false
  const agrees = (a, b) => terms(a).intersection(terms(b)).size >= 2
  const matches = (a, b) => b.includes(a) || agrees(a, b)
  return matches(goal(source.goal), task.target + '\n' + task.text) && matches(source.scenario, task.changes) &&
    matches(source.expected, task.acceptance)
}

// Compare fixed decimal places for the same subject. Ranges and different
// fields remain separate requirements.
function decimalPlaces(value) {
  if (/^(?:0|[1-9]\d{0,2})$/.test(value)) return Number(value)
  const digits = '零一二三四五六七八九'
  if (value === '两') return 2
  if (value.length === 1 && digits.includes(value)) return digits.indexOf(value)
  const tens = /^([二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value)
  if (tens) return (tens[1] ? digits.indexOf(tens[1]) : 1) * 10 + digits.indexOf(tens[2])
}

const precisionPredicate = /(?:保留|精确到|精度为)(?:([零一二三四五六七八九十百两0-9 ]+)位小数|小数点后([零一二三四五六七八九十百两0-9 ]+)位)|小数精度为([零一二三四五六七八九十百两0-9 ]+)位/g

// Bound each subject and its negation by the preceding numeric predicate,
// independently of how clauses are joined.
function precisionClauses(text) {
  let start = 0
  const parts = []
  for (const match of text.matchAll(precisionPredicate)) {
    const end = match.index + match[0].length
    parts.push(text.slice(start, end))
    start = end
  }
  if (start < text.length) parts.push(text.slice(start))
  return parts
}

function fixedPrecision(action) {
  const text = action.normalize('NFKC').replace(/。$/, '')
  const match = text.matchAll(precisionPredicate).next().value
  if (!match) return
  const prefix = text.slice(0, match.index)
  const fields = prefix.match(/金额|汇率|单价|税额|总价|数量|价格/g)
  const field = fields?.length === 1 ? /(金额|汇率|单价|税额|总价|数量|价格)(?:必须|应当|应|需|需要|要|须)?$/.exec(prefix)?.[1] : undefined
  const places = decimalPlaces(match[1] ?? match[2] ?? match[3])
  const complete = places !== undefined && prefix === (field ?? '') && match.index + match[0].length === text.length
  return { field, places, complete }
}

function conflicts(task, counters, scenario, expected) {
  function signed(text) {
    const normalized = text.trim().toLowerCase()
    const negative = /(?:不得|禁止|不能|不允许|不应|无需|不|never |do not |must not )/
    const action = normalized.replace(negative, '').replace(/^(?:允许|可以|应当|必须|直接|must |allow )/, '')
    return { action, prohibited: negative.test(normalized), precision: fixedPrecision(action) }
  }
  const clauses = value => value.normalize('NFKC').split(/[,;。.!?、]|并且|并需|且|同时/).flatMap(precisionClauses).map(signed)
  const next = clauses(expected)
  const applicable = counters.filter(c => c.input === scenario).map(c => c.expected)
  return [...task.constraints, ...applicable].flatMap(clauses).some(current => next.some(proposed => {
    if (proposed.action && current.action.endsWith(proposed.action) && current.prohibited !== proposed.prohibited) return true
    if (current.prohibited !== proposed.prohibited && /(?:显示|保留)币种$/.test(current.action) &&
        /(?:显示|保留)币种$/.test(proposed.action)) return true
    const a = current.precision
    const b = proposed.precision
    if (!a || !b || (a.field && b.field && a.field !== b.field)) return false
    if (a.places === undefined || b.places === undefined) return true
    return a.places === b.places ? current.prohibited !== proposed.prohibited :
      !current.prohibited && !proposed.prohibited
  }))
}

function requirements(source, item, task) {
  const counter = typeof source.method === 'string' && /^counter:[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(source.method)
  if (!counter && (typeof source.method !== 'string' || !Object.hasOwn(methods, source.method) || source.method === 'counter')) {
    return { status: 'uncertain', reason: '找不到受信的工厂检查方法，需要核实来源方法' }
  }
  // Scope can rule out another adapter even for an unusable observation.
  const scopes = new Set([source.method, namedHost(source.goal),
    namedHost(source.scenario), namedHost(source.expected)].filter(native))
  if (task.ambiguous || scopes.size > 1) {
    return { status: 'uncertain', reason: '宿主范围缺失或冲突，需要核实适用端' }
  }
  const [sourceHost] = scopes
  if (native(sourceHost) && native(task.host) && task.host !== sourceHost) {
    return { status: 'excluded', reason: '仅修改另一端，未涉及共享模块' }
  }
  if (!fact(source.scenario) || typeof source.expected !== 'string' || source.expected.length > 4096) {
    return { status: 'uncertain', reason: '来源含不可核对的场景、预期或额外操作，需核实是否与原验收冲突' }
  }
  const method = counter ? 'counter' : source.method
  const scenario = counter ? source.scenario : goal(source.scenario)
  const expected = !counter && source.expected === source.scenario ? scenario : source.expected
  const runner = counter ? regression(scenario, expected) : undefined
  const behavior = scenario.replace(/^(?:DSH|DeepSeek Harness|Codex)\s*/i, '')
  if (behavior && task.excluded.some(value => value.includes(behavior))) {
    if (task.supplement?.includes(behavior)) {
      return { status: 'uncertain', reason: '补充目标与明确排除的场景冲突，保留原验收' }
    }
    return { status: 'excluded', reason: '当前任务明确排除此场景，保留原验收' }
  }
  const supported = !runner && corroborated(source, task)
  const titleMatch = task.target === scenario && (!task.detailed || task.text.includes(scenario))
  const originals = counter ? item.counters
    .filter(c => c.input === scenario && c.expected === expected)
    .map(c => 'counter:' + c.caseId)
    : item.needs.includes(method) && (titleMatch || supported) && goal(item.text) === scenario && expected === scenario ? [method] : []
  if (task.presentation && !originals.length && (task.target !== scenario || task.changes)) {
    return { status: 'excluded', reason: '这里只修改说明或展示，不改变检查行为' }
  }
  const loading = runner === 'loaded-build' && touchesLoading(task)
  const admission = runner?.startsWith('proof-') && touchesAdmission(task)
  const disposal = runner === 'host-disposal' && touchesDisposal(task)
  const exact = titleMatch || (behavior.length >= 4 && task.text.includes(behavior))
  const same = originals.length || exact || loading || admission || disposal || supported
  if (!same && !runner && fact(source.goal) && /^(?:处理|调整|优化|检查)/.test(task.target) &&
      terms(source.goal).intersection(terms(task.target)).size > 0) {
    return { status: 'uncertain', reason: '任务涉及相同对象，尚缺可验证的变更场景与预期' }
  }
  if (!same && /待确认|待核实|未知|待定|不明确|不清楚|范围不明|^(?:优化|修复|更新|改进|改善|调整|完善|处理|增强|维护|升级|TBD|unknown)(?:内部|相关|现有|当前)?(?:规则|逻辑|流程|需求|功能|行为|问题|任务|模块|体验|系统)?[。.！! ]*$/i.test(task.text)) {
    return { status: 'uncertain', reason: '缺少可核对的任务目标、验收行为或实际变更' }
  }
  if (!same) return { status: 'excluded', reason: '目标与反例不同' }
  if (conflicts(task, item.counters, scenario, expected)) {
    return { status: 'uncertain', reason: '预期与原验收约束冲突，保留原要求并核对操作边界' }
  }
  if (!fact(expected) || !observable(scenario, expected, task, counter, runner)) {
    return { status: 'uncertain', reason: '来源缺少可核验的观察事实，需核实是否与原验收冲突' }
  }
  if (runner === 'host-disposal') {
    if (sourceHost === 'codex') {
      return { status: 'uncertain', reason: '当前隔离回收检查只支持 DSH，缺少 Codex 宿主的命令与计时器回收验证' }
    }
    if (task.host === 'codex') return { status: 'excluded', reason: '未影响 DSH 子进程生命周期' }
  }
  if (runner === 'loaded-build') {
    const target = effectiveHost(sourceHost, task.host)
    const hosts = native(target) ? [target] : ['codex', 'dsh']
    return { status: 'matched', originals, reason: '更新后需在实际桌面核对已加载资源',
      definitions: hosts.map(host => ({ method, host, runner, scenario, expected, stage: 'native',
        evidence: ['实际加载标识与同源构建摘要', '目标项目与地图进度', '草稿保留且未发送的原生观察'] })) }
  }
  const host = disposal ? 'dsh' : effectiveHost(admission ? undefined : sourceHost, task.host)
  if (disposal) return { status: 'matched', originals, reason: '宿主释放会影响 DSH 进程与超时资源',
    definitions: [{ method, host, runner, scenario, expected, stage: 'regression',
      evidence: ['隔离进程中已完成及运行中命令的回收观察', '计时器与未处理拒绝的测试记录'] }] }
  const reason = supported ? '任务目标、实际变更与验收预期相符' : originals.length ? '已有相同验收要求' : admission ? '变更影响证据准入和验收放行' : '验收目标一致'
  return { status: 'matched', reason, originals,
    definitions: [{ method, host, scenario, expected, ...methods[method], runner: runner || methods[method].runner }] }
}

// Never require adoption of an original check. An adopted runner that already
// covers it (e.g. a desktop observation) takes the place of a generic runner.
function withOriginals(run, matches, tasks) {
  const checks = structuredClone(matches)
  const covered = new Set([...checks.values()].flatMap(c =>
    c.originals.map(o => JSON.stringify([o.criterion, o.method]))))
  for (const item of run.criteria) {
    function original(key, method, scenario, expected) {
      if (covered.has(JSON.stringify([item.id, key]))) return
      const named = native(method) ? method : namedHost(scenario + ' ' + expected)
      const task = tasks.get(item.id)
      const host = task.ambiguous ? 'unknown' : effectiveHost(named, task.host)
      addCheck(checks, null, item, { method, host, scenario, expected, ...methods[method] }, [key])
    }
    for (const method of item.needs) original(method, method, goal(item.text), goal(item.text))
    for (const counter of item.counters) original('counter:' + counter.caseId, 'counter', counter.input, counter.expected)
  }
  return [...checks.values()]
}

// Preserve each source in the decisions, but resolve competing observations
// before constructing any check or claiming an existing requirement.
function reconcilePrecision(pending) {
  const precision = new Map()
  for (const entry of pending) {
    for (const { scenario, expected, host } of entry.definitions ?? []) {
      const value = fixedPrecision(expected)
      if (!value?.complete) continue
      const key = JSON.stringify([entry.item.id, scenario, host])
      if (!precision.has(key)) precision.set(key, [])
      precision.get(key).push({ entry, value })
    }
  }
  for (const group of precision.values()) {
    for (const { entry, value } of group) {
      if (!group.some(({ value: other }) => other.places !== value.places &&
          (!other.field || !value.field || value.field === other.field))) continue
      entry.status = 'uncertain'
      entry.reason = '多条采纳对同一输入的精度要求冲突'
      entry.definitions = []
    }
  }
}

// A trusted caller supplies current facts by criterion id. The matcher never
// opens files, runs checks, or interprets the adoption as authorization.
// checks/decisions describe applicability. verification also covers originals.
// Context extends goal/acceptance/changes/modules/host with:
//   resources[module] and hosts[host][name] — observed content digests
//   config[name] and methods[runner] — effective settings and runner versions
//   inputDependencies — actual criterion inputs ([] if known independent)
// A gap in this mapping precludes assuming an unchanged result.
export function matchImprovements(snapshot, map, context = {}) {
  const run = snapshot.runs.find(run => run.map === map)
  if (!run) throw new Error('Unknown target map')
  const tasks = new Map(run.criteria.map(item => [item.id, taskFacts(item, context[item.id])]))
  const checks = new Map()
  const pending = []
  for (const source of snapshot.improvements.entries) {
    if (source?.status !== 'active' || source.scope !== 'project' || typeof source.id !== 'string') continue
    const ref = /^([^/]+)\/([1-9]\d*)\/([1-9]\d*)$/.exec(source.id)
    if (!ref || ref[1] !== snapshot.projectId || ref[2] !== source.map) continue
    for (const item of run.criteria) {
      // The adopting task is the origin, not its own successor.
      if (source.map===run.map && source.criterion===item.id) continue
      pending.push({ source, item, ...requirements(source, item, tasks.get(item.id)) })
    }
  }
  reconcilePrecision(pending)
  const decisions = pending.map(({ source, item, status, reason, definitions = [], originals }) => ({
    id: source.id, revision: source.revision, criterion: item.id, status, reason,
    checks: definitions.map(definition => addCheck(checks, source, item, definition, originals)),
  }))
  const all = withOriginals(run, checks, tasks)
  // Original slots survive a changed input or expectation. Adoptions alone
  // are immutable facts, identified by content across equivalent sources.
  const ids = new Map()
  for (const check of all) {
    if (!check.originals.length) continue
    const origin = check.originals.map(o => o.criterion + '/' + o.method).sort()[0]
    const id = createHash('sha256').update(JSON.stringify([origin, check.host])).digest('hex')
    ids.set(check.id, id)
    const match = checks.get(check.id)
    if (match) match.id = id
    check.id = id
  }
  for (const decision of decisions) decision.checks = decision.checks.map(id => ids.get(id) ?? id)
  const verification = verificationIndex(snapshot, run, all, context, decisions)
  return { checks: [...checks.values()], decisions, verification }
}
