import { vocabulary } from './aurora-symbols.mjs'
import { handoffGaps } from './handoff-observation.mjs'
export { observeHandoff } from './handoff-observation.mjs'
import { refreshObservation } from './native-observation.mjs'
import { createHash } from 'node:crypto'
import { hasObservation, normalizedText } from './observation.mjs'

// Resolve the trusted reporter's own release, never modules from the target project.
export async function expectedHosts() {
  try {
    const { factoryBuildId } = await import('../../../prototypes/upstream-port/build-factory.mjs')
    const build = await factoryBuildId()
    return Object.fromEntries(['codex','dsh'].map(host => [host, { source: host + ':factory-panel', build }]))
  } catch {
    return {}
  }
}

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const identity = actor => typeof actor === 'string' && normalizedText(actor).replace(/\s+/gu, '')
const review = kind => kind === 'spec' || kind === 'quality'

function independent(item, kind, actor) {
  const who = identity(actor)
  const peers = item.evidence.filter(e => e.result === 'pass' && e.kind !== kind)
  if (!who || peers.some(e => identity(e.actor) === who && (review(e.kind) || review(kind)))) return false
  if (!review(kind)) return true
  return peers.some(e => e.kind === 'test') &&
    ![...item.contributors, ...item.trialActors ?? []].some(person => identity(person) === who)
}

function nativeGap(check, row, task) {
  const { host, inputs } = check
  if (row.loaded?.projectId !== task.projectId || row.loaded?.map !== task.map || row.loaded?.head !== task.head ||
      row.host !== host || row.loaded?.source !== host + ':factory-panel' ||
      !/^[a-f0-9]{12}$/.test(row.loaded.build)) return '缺少当前端已加载的工厂面板标识'
  const prefix = '/host:' + host + ':'
  const resources = Object.entries(inputs ?? {}).filter(([key]) => key.includes(prefix))
  if (['source','build'].some(name => !resources.some(([key]) => key.endsWith(prefix + name)))) {
    return '缺少同源构建依据'
  }
  for (const [key, hash] of resources) {
    const observed = row.loaded[key.slice(key.indexOf(prefix) + prefix.length)]
    if (typeof observed !== 'string' || digest(observed) !== hash) return '实际加载资源与本次构建不符'
  }
  if (row.sent !== false || row.draftPreserved !== true) return '未确认保留草稿且未发送'
}

// An artifact reference is a locator, not permission to read a supplied path.
// Actual evidence stays in the executor report, attached to its exact check.
function locator(value, kind) {
  if (typeof value !== 'string' || value.length > 512 || value.includes('..')) return false
  const match = /^(?:[\w-]+\/)*([\w-]+)\.(json|md|png|jpg|webp|mp4|webm)#(L|frame)([1-9]\d*)$/.exec(value)
  if (!match || /(?:^|[-_])build(?:[-_]|$)/i.test(match[1])) return false
  const document = ['json','md'].includes(match[2])
  return (document ? 'L' : 'frame') === match[3] && (!review(kind) || document)
}

function traceGap(request,row,kind,actor,sealedReview) {
  const {id,fingerprint,head,check}=request
  const {trace}=row
  if ((!sealedReview && !locator(row.proof,kind)) || !trace ||
      trace.location !== row.proof || trace.actor !== actor || trace.kind !== kind ||
      trace.id !== id || trace.fingerprint !== fingerprint || trace.head !== head ||
      trace.input !== check.scenario || row.input !== trace.input || row.observed !== trace.value)
    return '缺少可复核的行为或审查实测依据'
  if (check.stage==='native' && row.refresh !== refreshObservation(request,row.loaded).actual) return '缺少刷新观察'
  if (row.actual !== bindObservation(request,row,trace).actual) return '观察与逐项结论不一致'
}

function validFindings(item,kind,findings) {
  if (!Array.isArray(findings) || !Object.hasOwn(hostNames,kind)) return false
  const seen = new Set()
  for (const found of findings) {
    const condition = item.plan?.conditions?.find(c=>c.id===found?.condition)
    const probe = condition?.checks.find(c=>c.id===found.check)
    if (!probe || seen.has(probe) || !hostNames[kind].test(probe.environment) ||
        !locator(found.location,kind)) return false
    seen.add(probe)
  }
  return true
}

// Validate each supplied measurement against the schedule visible before
// registration. Failures can lack an observation or have only a partial one.
export function checkObservationBindings(run, command) {
  const {criterion,kind,actor,head,projectId,map,result,observation} = command
  const item = run.criteria.find(c => c.id === criterion)
  const rows = observation.checks
  const conflict = (value, expected) => value !== undefined && value !== expected
  const reject = () => { throw Error('观察与本次宿主、检查、版本、执行者或证据位置不匹配。') }
  if (!Array.isArray(rows) || !rows.length || !rows.some(row=>row?.result===result)) reject()
  const requests = new Map(run.schedule.requests.filter(r=>r.criterion===criterion).map(r=>[r.id,r]))
  for (const row of rows) {
    const request = requests.get(row?.id)
    if (!request) reject()
    requests.delete(row.id)
    const {check,fingerprint} = request
    const native = check.stage==='native'
    const runner = native ? check.host : check.runner==='counter' ? 'test' : check.runner
    const {loaded,trace,findings} = row
    if (runner!==kind || !['pass','fail'].includes(row.result) ||
        conflict(row.host,check.host) || conflict(row.head,head) || conflict(row.fingerprint,fingerprint) ||
        conflict(row.input,check.scenario) || conflict(trace?.input,check.scenario) ||
        conflict(trace?.id,row.id) || conflict(trace?.fingerprint,fingerprint) ||
        conflict(trace?.kind,kind) || conflict(trace?.actor,actor) || conflict(trace?.head,head) ||
        conflict(trace?.location,row.proof) || conflict(trace?.value,row.observed)) reject()
    if (loaded!==undefined && (!native || !loaded || conflict(loaded.source,kind+':factory-panel') ||
        conflict(loaded.projectId,projectId) || conflict(loaded.map,map) || conflict(loaded.head,head) ||
        loaded.build!==undefined && digest(loaded.build)!==check.inputs[criterion+'/host:'+kind+':build'])) reject()
    if (findings!==undefined && !validFindings(item,kind,findings)) reject()
    if (row.result==='fail') {
      if (native && row.proof!==undefined && !locator(row.proof,kind)) reject()
      const prior=request.receipt
      // A locator identifies the original even if the reporter changes the
      // prose. A signed plan also identifies it after a change of location.
      const signed=prior?.trace?.field==='planReview' && prior.trace.value
      if (prior?.status==='passed' && (
          typeof row.proof==='string' && normalizedText(prior.proof)===normalizedText(row.proof) ||
          signed && (row.observed===signed || trace?.value===signed)))
        throw Error('逐项结论与已通过的实测冲突，请记录新的证据位置。')
      continue
    }
    if (row.fingerprint!==fingerprint || row.head!==head ||
        native && nativeGap(check,row,request) ||
        (native || review(kind)) && traceGap(request,row,kind,actor,review(kind) && row.proof===command.proof)) reject()
    if (native && trace.field==='planReview') {
      const bound=bindPlanObservation(run,request,row,{actor,location:row.proof,findings})
      if (bound.trace.value!==trace.value) reject()
    }
  }
}

export function bindObservation(request, row, {actor, location, field, value, before}) {
  const {id, fingerprint, head, check} = request
  const kind = check.stage === 'native' ? check.host : check.runner
  const trace = {id, fingerprint, head, kind, actor, field, value, location, input:check.scenario}
  if (before !== undefined) trace.before = before
  const actual = kind + ' · ' + field + ' = ' + value
  return {...row, trace, proof:location, observed:value, actual, input:check.scenario,
    ...(check.stage === 'native' && {refresh:row.refresh ?? row.actual})}
}

const precisionRule = /^(金额|汇率|单价|税额|总价|数量|价格)?(?:保留|精确到|精度为)(?:([零一二两三四五六七八九]|\d{1,3})位小数|小数点后([零一二两三四五六七八九]|\d{1,3})位)。?$/
const currencyRule = /^(显示|保留)币种。?$/
const dependencyRule = /^(?:在软件工厂)?依赖线路(?:节点)?保留状态图标，常显条件编号、短标题和文字状态$/
const draftRule = /(?:保持一致|保留|与构建一致)/
function reviewable(text) {
  return !(precisionRule.test(text) || currencyRule.test(text) || dependencyRule.test(text.split('。')[0]))
}
function allowsReview(text, drafts) {
  if (!reviewable(text)) return false
  if (drafts === undefined) return !(/草稿|原稿/.test(text) && draftRule.test(text))
  return typeof drafts?.before === 'string' && /^[a-f0-9]{64}$/.test(drafts.before) &&
    drafts.before === drafts.after && Object.keys(drafts).length === 2
}
const hostNames = {codex:/\bCodex\b/i,dsh:/\bDSH\b|\bDeepSeek Harness\b/i}
const simpleDraft = /^(?:保留(?:用户|原有|原|当前|宿主)?草稿|(?:用户|原有|原|当前|宿主)?草稿(?:保持一致|与构建一致))。?$/

// The saved plan selects the evaluator, never the reporter's choice of field.
export function nativeMethod(item) {
  const conditions = item.plan?.conditions
  if (conditions === undefined) return 'legacy'
  const method = conditions?.[0]?.checks?.[0]?.method
  if (!['automatic','independent'].includes(method)) return 'blocked'
  const hosts = item.needs.filter(name=>Object.hasOwn(hostNames,name))
  if (!hosts.length) return 'blocked'
  for (const {requirement,checks} of conditions) {
    if (!Array.isArray(checks) || !checks.length || !hasObservation(requirement,2000,2)) return 'blocked'
    if (method==='independent' && !reviewable(requirement)) return 'blocked'
    for (const check of checks) {
      if (check.method!==method ||
          (method==='independent' && !reviewable(check.expected)) ||
          ![check.expected,check.procedure,check.role,check.environment,check.evidence,check.version]
            .every(detail=>hasObservation(detail,2000,2)) ||
          !hosts.some(name=>hostNames[name].test(check.environment)) ||
          Object.keys(hostNames).some(name=>!hosts.includes(name) && hostNames[name].test(check.environment))) return 'blocked'
    }
    for (const name of hosts) {
      const count = checks.filter(check=>hostNames[name].test(check.environment)).length
      if (!count || (method==='automatic' && count!==1)) return 'blocked'
    }
    // Each built-in receipt measures a single supported predicate. A partial
    // match on 草稿 does not establish any accompanying obligation.
    if (method==='automatic' && (conditions.length!==1 ||
        requirement!==item.text.replace(/^\s*#\d+\s+/,'').trim() ||
        checks.some(check=>check.expected!==requirement) ||
        !(precisionRule.test(requirement) || currencyRule.test(requirement) ||
          simpleDraft.test(requirement) || dependencyRule.test(requirement.split('。')[0])))) return 'blocked'
  }
  return method
}

export function originalHost(check,criterion,host) {
  return check.stage==='native' && check.host===host &&
    (!check.sources?.length || check.originals?.some(ref=>ref.criterion===criterion && ref.method===host))
}

export function automaticObservation(item,check,trace) {
  return check.expected===item.plan.conditions[0].requirement && trace?.field!=='planReview' &&
    (trace?.field!=='draftDigest' || simpleDraft.test(check.expected))
}

// Classify by the operation and its observable outcome together. A path
// validation rule alone does not describe an interaction with the composer.
const transfer = /交接|接续|同一?项目|handoff|same project/i
const sessionAction = /新会话|新对话|预填|new (?:chat|session|conversation)|prefill/i
const effect = text=>sessionAction.test(text) || /打开|发送|草稿|原稿|open|draft|send/i.test(text)
const graph = /节点|依赖线路|依赖图|dependency (?:lines?|graph|nodes?)|\bnodes?\b/i
const detail = /编号|状态|摘要|短标题|阻塞来源|选中详情|\b(?:ids?|status(?:es)?|summar(?:y|ies)|blockers?|selection)\b/i

const handoffRule = text => transfer.test(text) && effect(text)
const graphRule = text => graph.test(text) && detail.test(text)

function measurements(conditions,host){
  const rows=conditions.flatMap(c=>c.checks.filter(check=>hostNames[host].test(check.environment))
    .map(check=>[check,c.requirement+' '+check.expected]))
  const text=rows.map(([,line])=>line).join('\n')
  const transferPlan=handoffRule(text)
  const graphPlan=graphRule(text)
  // When the action and subject occupy separate rows, bind the observation
  // to the row naming the subject. Free text cannot cover the combined goal.
  const required=new Map(rows.map(([check,line])=>[check,{
    handoff:transferPlan && (sessionAction.test(line) || transfer.test(line)),
    graph:graphPlan && (graph.test(line) || /阻塞来源|选中详情|blockers?|selected detail/i.test(line)),
  }]))
  return {required,text}
}

class ObservationGap extends Error {}

function coversPlan(run,item, host, findings, drafts,request) {
  const conditions = item.plan?.conditions
  if (nativeMethod(item)!=='independent' || !Array.isArray(findings)) return false
  const {required,text}=measurements(conditions,host)
  const measured=new Set()
  let index = 0
  for (const {id,requirement,checks} of conditions) {
    const start = index
    if (!allowsReview(requirement,drafts)) return false
    for (const check of checks) {
      if (!allowsReview(check.expected,drafts)) return false
      if (!hostNames[host].test(check.environment)) continue
      const found = findings[index++]
      const key=id+'.'+check.id
      if (found?.condition!==id || found.check!==check.id) throw new ObservationGap('missing '+key)
      const {handoff,graph}=required.get(check)
      if (handoff && graph) throw new ObservationGap('unsupported '+key)
      const gaps=handoff ? handoffGaps(found.measurement,request.projectId,drafts) :
        graph ? (found.measurement ? graphGaps(found.measurement,run,item) : ['missing dependencyLines']) : []
      if (gaps.length) throw new ObservationGap(gaps.map(g=>g.replace(' ',' '+key+'.')).join(', '))
      if (handoff) measured.add('handoff')
      if (graph) measured.add('dependencyLines')
      if (Object.keys(found).length !== (handoff||graph?5:4) ||
          !hasObservation(found.actual) || !locator(found.location,host) ||
          [requirement,check.expected,check.procedure,found.location].some(value=>
            normalizedText(value)===normalizedText(found.actual))) return false
    }
    if (start === index) return false
  }
  const goals=[item.text,request.check.expected,text]
  if (goals.some(handoffRule) && !measured.has('handoff')) throw new ObservationGap('missing handoff')
  if (goals.some(graphRule) && !measured.has('dependencyLines')) throw new ObservationGap('missing dependencyLines')
  return index === findings.length
}

// Prepare material for independent review. This produces no approval.
export function bindPlanObservation(run, request, row, {actor,location,findings}) {
  const item = run.criteria.find(c => c.id === request.criterion)
  const test = item.evidence.find(e => e.kind === 'test')
  const {id,fingerprint,head,host,loaded,sent,draftPreserved,draftDigests,result} = row
  const refresh = row.refresh ?? row.actual
  const {check} = request
  if (check.runner !== 'native' || check.stage !== 'native' || check.sources.length ||
      !check.originals.some(ref=>ref.criterion===item.id && ref.method===host) ||
      !Object.hasOwn(hostNames,host) || !item.needs.includes(host) || !allowsReview(check.expected,draftDigests) ||
      !coversPlan(run,item,host,findings,draftDigests,request)) throw Error('需要完整的逐条件独立宿主复核计划与实测。')
  if (host !== check.host || id !== request.id || fingerprint !== request.fingerprint ||
      head !== request.head || run.map !== request.map || run.execution?.[item.id]?.owner !== actor ||
      !test?.execution || test.result !== 'pass' || test.head !== head || !test.certification ||
      result !== 'pass' || nativeGap(check,row,request) || !locator(location,host) ||
      refresh !== refreshObservation(request,loaded).actual) throw Error('缺少本轮测试或宿主刷新依据。')
  const value = digest(['planReview:1',run.runId,item.id,item.text,item.plan.conditions,
    test.revision,test.certification,id,fingerprint,head,host,loaded,refresh,sent,draftPreserved,
    request.check.scenario,request.check.expected,actor,location,findings,draftDigests,result])
  return bindObservation(request,{...row,findings},{actor,location,field:'planReview',value})
}

function matchesBinding(e,current){
  const bound=e?.certification?.binding
  return !!current && !!bound && e.execution && e.result==='pass' && !e.unverified &&
    e.head===bound.head && e.integration===bound.integration && e.ticketNode===bound.ticket &&
    e.actor===bound.actor && e.kind===bound.kind &&
    ['projectId','runId','ticket','criterion','revision','repairRevision','head','integration']
      .every(key=>bound[key]===current[key])
}

// Share the active signatures between routing and the final admission check.
// Only admission can compare them to the actual incoming host observation.
export function endorsementGaps(item,current,revision=Infinity) {
  const hosts=item.needs.filter(kind=>Object.hasOwn(hostNames,kind))
  const test=item.evidence.find(e=>e.kind==='test')
  const roles=['spec','quality']
  if(!matchesBinding(test,current)) return roles
  const signatures=[]
  const missing=roles.filter(kind=>{
    const e=item.evidence.find(e=>e.kind===kind)
    const signed=e?.certification?.planHosts
    if(!matchesBinding(e,current) || !(e.revision>test.revision && e.revision<revision) ||
       !independent(item,kind,e.actor) || identity(e.actor)===identity(current.actor) ||
       !hosts.every(host=>/^[a-f0-9]{64}$/.test(signed?.[host])))return true
    signatures.push(signed)
    return false
  })
  return !missing.length && hosts.some(h=>signatures[0][h]!==signatures[1][h]) ? roles : missing
}

export function reviewedPlan(item, event, row, revision) {
  const current=event.certification?.binding
  if(!matchesBinding(event,current) || !Object.hasOwn(hostNames,event.kind) || !item.needs.includes(event.kind) ||
     endorsementGaps(item,current,revision).length)return false
  return item.evidence.find(e=>e.kind==='spec').certification.planHosts[event.kind]===row.trace.value
}

// Only directly comparable measurements can pass. Unsupported predicates
// remain unverified; a free-text assertion is never an evaluator.
// Only interpret complete, supported display requirements. Additional behaviour
// needs a separate evaluator. Match all cards against the current snapshot.
const onlyFields=(obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).every(key=>keys.includes(key))
const graphFields=['lang','nodes','selected','heading','detail','blockers']
const layoutFields=['running','blocked','waiting','title','full','idWidth','idContent','width','edges','selection','zoom','collisions']

function graphGaps(data,run,item,extras=[]) {
  const gaps=[]
  if(!onlyFields(data,[...graphFields,...extras])) gaps.push('unsupported dependencyLines')
  const compare=(field,value,ok)=> {
    if (!ok) gaps.push((value==null || value==='' ? 'missing ' : 'mismatch ')+field)
  }
  compare('lang',data?.lang,['zh','en'].includes(data?.lang))
  const nodes=Array.isArray(data?.nodes) ? data.nodes : []
  compare('nodes',data?.nodes,nodes.length===run.criteria.length)
  const t=vocabulary(data?.lang)
  for (const [i,c] of run.criteria.entries()) {
    const node=nodes[i]
    if (!Array.isArray(node) || node.length!==4) {
      compare(c.id+'.node',node,false)
      continue
    }
    const [id,icon,label,title]=node
    compare(c.id+'.id',id,id===c.id)
    compare(c.id+'.icon',icon,icon===t.icon(c.status) && icon!=='missing')
    compare(c.id+'.status',label,label===t.label(c.status))
    compare(c.id+'.summary',title,typeof title==='string' && title.trim() && c.text.startsWith(title) &&
      [...title].length>=Math.min(6,[...c.text].length))
  }
  compare('selected',data?.selected,data?.selected===item.id)
  // Older dependency receipts predate the separate inspection heading.
  if (data && Object.hasOwn(data,'heading'))
    compare('selected.heading',data.heading,data.heading===item.id+' · '+t.label(item.status))
  compare('detail',data?.detail,data?.detail===item.text)
  compare('blockers',data?.blockers,JSON.stringify(data?.blockers)===JSON.stringify(item.blockedBy ?? []))
  return gaps
}

function dependencyLines(expected, value, run, item, before) {
  const clauses = expected.replace(/。$/, '').split('。')
  if (!dependencyRule.test(clauses.shift())) return false
  const layout = '验证并列、串联、缩放、键盘切换、窄栏及中英文，连线不遮挡文字'
  const supported = new Set(['长文可截断，选中可读全文和阻塞来源', layout,
    '保持依赖和验收逻辑不变','同步 Codex 和 DSH 并原生验收，不发送测试任务'])
  if (clauses.some(clause => !supported.has(clause))) return false
  let data
  try { data = JSON.parse(value) } catch { return false }
  const extras=[]
  if (clauses.includes('保持依赖和验收逻辑不变')) extras.push('rules')
  if (clauses.includes(layout)) extras.push('layout')
  if (graphGaps(data,run,item,extras).length) return false
  if (clauses.includes('保持依赖和验收逻辑不变')) {
    const rules = run.criteria.map(c => [c.id, c.dependsOn, c.needs])
    if (before !== JSON.stringify(rules) || JSON.stringify(data.rules) !== before) return false
  }
  if (clauses.includes('同步 Codex 和 DSH 并原生验收，不发送测试任务') &&
      !['codex','dsh'].every(host => item.needs?.includes(host))) return false
  // Supplemental geometry measurements are required for layout claims.
  // Each row records viewport, graph edges, key selections, zoom levels and collisions.
  if (clauses.includes(layout)) {
    if(!onlyFields(data.layout,['zh','en'])) return false
    for (const lang of ['zh','en']) {
      const sample = data.layout?.[lang]
      if(!onlyFields(sample,layoutFields)) return false
      if (!Number.isInteger(sample?.width) || sample.width <= 0 || sample.width > 360 ||
          sample.collisions !== 0 || !Array.isArray(sample.edges) ||
          !Array.isArray(sample.selection) || sample.selection.length!==4 ||
          !Array.isArray(sample.zoom) || !sample.zoom.every(Number.isFinite) ||
          !sample.edges.every(edge=>Array.isArray(edge) && edge.length===2 &&
            edge.every(id=>sample.selection.includes(id)))) return false
      const [a,b,c,d] = sample.selection
      const local = vocabulary(lang)
      if (sample.running !== local.label('running') || sample.blocked !== local.label('blocked') ||
          sample.waiting !== local('等待前置条件 ', 'Waiting on ') + a ||
          typeof sample.title !== 'string' || sample.title.length < 6 ||
          typeof sample.full !== 'string' || !sample.full.startsWith(sample.title) ||
          !sample.full.includes(b) || sample.full.length <= sample.title.length ||
          !Number.isInteger(sample.idWidth) || !Number.isInteger(sample.idContent) ||
          sample.idContent <= 0 || sample.idWidth < sample.idContent) return false
      if (![a,b,c,d].every(id => typeof id === 'string' && id.trim()) || new Set([a,b,c,d]).size !== 4 ||
          ![[a,b],[a,c],[b,d],[c,d]].every(([from,to]) => sample.edges.some(edge =>
            Array.isArray(edge) && edge[0] === from && edge[1] === to)) ||
          ![72,100,138,180].every(level => sample.zoom.includes(level))) return false
    }
  }
  return true
}

function draftDisplay(expected) {
  const goal=expected.replace(/^\s*#\d+\s+/,'').trim()
  // Project and build are already checked independently by nativeGap.
  return simpleDraft.test(goal) ||
    /^(?:项目与草稿保持一致|(?:两端|双端|Codex |DSH )?草稿与构建(?:保持)?一致)。?$/.test(goal)
}

function agrees(expected, {field, value, before}, run, item) {
  if (typeof value !== 'string') return false
  if (field === 'dependencyLines') return dependencyLines(expected, value, run, item, before)
  const precision = precisionRule.exec(expected)
  if (precision) {
    const key = {金额:'amount',汇率:'rate',单价:'unitPrice',税额:'tax',总价:'total',数量:'quantity',价格:'price'}
    const places = (precision[2] ?? precision[3]).replace('两','二')
    const n = /^\d+$/.test(places) ? Number(places) : '零一二三四五六七八九'.indexOf(places)
    return field === key[precision[1] ?? '金额'] && /^-?\d+(?:\.\d+)?$/.test(value) &&
      (value.split('.')[1]?.length ?? 0) === n
  }
  if (currencyRule.test(expected)) {
    return field === 'currency' && /^[A-Z]{3}$/.test(value) &&
      Intl.supportedValuesOf('currency').includes(value) && (!expected.startsWith('保留') || before === value)
  }
  if (draftDisplay(expected)) {
    return field === 'draftDigest' && /^[a-f0-9]{64}$/.test(value) && before === value &&
      draftRule.test(expected)
  }
  return false
}
// Only the active executor reports an observation. The panel and read-only
// preview cannot submit evidence. The coordinator owns persistence and retries.
export async function executeNative(request, { snapshot, command, sealed=false, observationSnapshot=snapshot }) {
  const { id, projectId, map, head, criterion, check, fingerprint, version } = request
  const native = check.stage === 'native'
  const kind = native ? check.host : check.runner
  const task = { id, projectId, map, head, criterion, fingerprint, version, kind,
    scenario: check.scenario, expected: check.expected, evidence: check.evidence, sources: check.sources }
  const blocked = actual => ({ status:'blocked', task, actual })
  const run = snapshot.runs.find(r => r.map === map)
  const item = run?.criteria.find(c => c.id === criterion)
  if (!item || run.paused || snapshot.head !== head || snapshot.projectId !== projectId ||
      check.host === 'unknown' || (native ? !['codex','dsh'].includes(kind) : check.stage !== 'review' || !review(kind))) {
    return blocked('缺少有效执行范围或当前版本')
  }
  if (command.op !== 'evidence' || command.kind !== kind || command.map !== map || command.criterion !== criterion) {
    return { status:'pending', task }
  }
  const rows = command.observation?.checks
  const own = Array.isArray(rows) ? rows.filter(row => row?.id === id) : []
  if (own.length !== 1) return blocked('缺少唯一的本次实测记录')
  const [row] = own
  if (row.head !== head || row.fingerprint !== fingerprint) return blocked('证据版本已过期')
  if (!hasObservation(row.actual) || !hasObservation(row.proof) || !hasObservation(command.proof, 4096)) {
    return blocked('缺少操作观察或独立审查凭据')
  }
  const observed = normalizedText(row.actual)
  if (observed === normalizedText(check.expected) || observed === normalizedText(row.proof) ||
      /^(?:\S+\.(?:log|txt|md|json)|npm run build|构建(?:成功|通过|完成)|build (?:passed|succeeded|complete))[。.]*$/.test(observed)) {
    return blocked('仍需描述实际行为或审查发现')
  }
  const { actor } = command
  const { result } = row
  if (result !== 'fail' && result !== 'pass') return blocked('缺少结论')
  if (result === 'pass') {
    if (!independent(item, kind, actor)) return blocked('测试未完成或审查身份不独立')
    if (command.result !== 'pass' && !(command.result === 'fail' &&
        rows.some(other => other?.id !== id && other?.result === 'fail'))) return blocked('缺少一致的逐项结论')
    const visible = observationSnapshot.runs.find(r => r.map === map)
    const card = visible?.criteria.find(c => c.id === criterion)
    if (observationSnapshot.head !== head || observationSnapshot.projectId !== projectId ||
        !card || visible.paused || visible.runId !== run.runId || card.text !== item.text)
      return blocked('缺少登记前的同源界面状态')
    const gap = native && nativeGap(check, row, task)
    if (gap) return blocked(gap)
    const trace = row.trace
    if (trace?.field==='dependencyLines') {
      let data
      try { data=JSON.parse(trace.value) } catch { return blocked('missing dependencyLines') }
      const gaps=graphGaps(data,visible,card,['layout','rules'])
      if (gaps.length) return blocked(gaps.join(', '))
    }
    // The store already checked the map-specific revision, file and line.
    // Keep an adopted review tied to that same sealed document.
    const localReport = sealed &&
      /^\.scratch\/mattskillsdeck-v6\/\d{10}\.rev\/[\w-]+\.md:[1-9]\d*$/.test(command.proof) &&
      locator(command.proof.split('/').at(-1).replace(':','#L'),kind)
    const method = originalHost(check,criterion,kind) ? nativeMethod(item) : 'legacy'
    if (method==='blocked') {
      for (const condition of item.plan?.conditions ?? []) {
        const unknown=condition.checks?.find(c=>!['automatic','independent'].includes(c.method))
        if (unknown) return blocked('unsupported '+condition.id+'.'+unknown.id)
      }
      return blocked('unsupported 当前验证计划无法完整核实')
    }
    if (method==='automatic' && !automaticObservation(item,check,trace))
      return blocked('unsupported 当前验证计划无法完整核实')
    if (method==='independent') {
      if (trace?.field!=='planReview' || !localReport || !reviewedPlan(item,command,row,command.revision+1))
        return blocked('缺少两份针对同一宿主实测的本轮独立签署')
      try {
        const bound = bindPlanObservation(visible,request,row,{actor,location:row.proof,findings:row.findings})
        if (trace.value !== bound.trace.value) return blocked('逐项实测与已签署的材料不一致')
      } catch (error) {
        if (error instanceof ObservationGap) return blocked(error.message)
        return blocked('缺少完整的独立复核计划或宿主实测')
      }
    } else if (trace) {
      if (!agrees(check.expected,trace,visible,card)) {
        const supported=precisionRule.test(check.expected) || currencyRule.test(check.expected) ||
          draftDisplay(check.expected) || dependencyRule.test(check.expected.split('。')[0])
        return blocked((!supported?'unsupported ':trace.value==null?'missing ':'mismatch ')+trace.field)
      }
    }
    if (!localReport && !locator(command.proof,kind)) return blocked('缺少可复核的行为或审查实测依据')
    const missing = traceGap(request,row,kind,actor,localReport && !native && command.proof===row.proof)
    if (missing) return blocked(missing)
  }
  return { status: result === 'pass' ? 'passed' : 'failed', actor, task, actual:row.actual, proof:row.proof, trace:row.trace, refresh:row.refresh, result, input:row.input, observed:row.observed,
    ...(native && { loaded:row.loaded, sent:row.sent, draftPreserved:row.draftPreserved }) }
}
