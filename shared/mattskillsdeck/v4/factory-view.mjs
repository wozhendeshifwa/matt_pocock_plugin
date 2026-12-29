import {criterionDisclosure} from './criterion-detail.mjs'
import {qualityView,overviewRows,qualityState,qualityLabel} from './quality.mjs'
import {goals,seed,editPlan,describe,planProblem} from './acceptance-plan.mjs'
import {progressView} from './progress-view.mjs'
import { capturedChecks } from './native-observation.mjs'
import { useDraftVersion } from './draft-version.mjs'
import { createSelect, draftReceipt } from './view-actions.mjs'
import { factoryPrompt } from './factory-prompt.mjs'
import { pressureState, pressureNotice } from '../context-pressure.mjs'

function contextStatus(h, t, language, live) {
  if (!live?.limits) return null
  const { warn, force } = live.limits
  const reading = live.percent == null ? t('用量未知', 'Unknown') :
    (live.estimated ? '≈' : '') + (Math.floor(live.percent * 10) / 10) + '%'
  const thresholds = t('预警 ', 'Warn ') + warn + '% · ' + t('强制交接 ', 'Handoff ') + force + '%'
  const note = pressureNotice(live, language)
  return h('details', { className: 'v4-meta' },
    h('summary', null, t('上下文 ', 'Context ') + reading + ' · ' + thresholds +
      (live.locked ? t(' · 收尾中', ' · Handoff only') : '')),
    h('div', null, live.source, live.guard ? t(' · 已接入工具检查', ' · Guard connected') : t(' · 无守卫', ' · Guard unavailable')),
    note && h('div', null, note),
    h('div', null, t('自主主会话演示，仅计算，不派发', 'Autonomous examples, no dispatch')),
    ...[warn,force].map((percent,i) => {
      const result=pressureState(null,{ key:'example', model:'example', sequence:i, autonomous:true,
        used:Math.round(percent*10000),window:1000000,limits:live.limits })
      return h('div',{key:i},pressureNotice(result,language))
    }))
}

const terms = {
  standard: ['常规', 'Standard'], parallel: ['并行', 'Parallel'], persistent: ['持续攻关', 'Persistent'],
  interactive: ['按需交互', 'Ask when needed'], autonomous: ['完全自主、静默输入', 'Autonomous'],
  stage: ['单阶段', 'Current stage'], workflow: ['全流程', 'Full workflow'],
  test: ['测试', 'Tests'], spec: ['规格审查', 'Specification review'], quality: ['质量审查', 'Quality review'],
  codex: ['Codex 原生', 'Native Codex'], dsh: ['DSH 原生', 'Native DSH'],
  prepared: ['已准备', 'Prepared'], ready: ['可接续', 'Ready'], running: ['执行中', 'Running'],
  waiting: ['等待中', 'Waiting'], blocked: ['受阻', 'Blocked'], paused: ['已暂停', 'Paused'],
  stale: ['当前版本待复验', 'Recheck current version'], rework: ['需返工', 'Needs rework'], accepted: ['已验收', 'Accepted'],
  pass: ['通过', 'Pass'], fail: ['失败', 'Fail'], progress: ['进展', 'Progress'], evidence: ['证据', 'Evidence'],
  create: ['创建', 'Create'], pause: ['暂停', 'Pause'], resume: ['解除暂停', 'Resume'],
  promote: ['转入全流程', 'Switch to full workflow'], revise: ['修订', 'Revision'], record: ['记录', 'Record'],
  acceptance: ['验收', 'Acceptance'], counter: ['反例与修订', 'Counterexamples'],
  media: ['录屏', 'Recording'], experiment: ['试验', 'Experiments'], retro: ['复盘', 'Review'],
}

function wording(language) {
  const t = (zh, en) => language === 'en' ? en : zh
  t.term = key => Object.hasOwn(terms, key) ? t(...terms[key]) : key
  return t
}

function newRequestId() {
  // getRandomValues is also available in opaque-origin webviews.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
}

function createPreparation(React) {
  const h = React.createElement
  const choice = createSelect(React)
  return function Preparation({ t, save, disabled, selection, drafts, snapshot, locate, lookup }) {
    const key = selection?.map || ''
    const existing = drafts.current.get(key)
    const [kind,setKind]=React.useState(existing?.kind ?? 'map')
    const [parent,setParent]=React.useState(existing?.parent ?? '')
    const target = selection?.target
    const hostKind=target?.kind ?? kind
    const [map, setMap] = React.useState(existing?.map ?? key)
    const [title, setTitle] = React.useState(existing?.title ?? selection?.title ?? '')
    const version = useDraftVersion(React, snapshot, null, null, existing?.base)
    const owner = snapshot.runs.find(item => item.map === map ||
      (hostKind==='child' && item.map===String(target?.parent ?? parent)) ||
      (hostKind==='map' && String(item.target?.parent)===map))
    const conflict=Boolean(owner)
    const [prefillBackup,keepBackup]=React.useState(existing?.backup ?? null)
    const [lookupError,setLookupError]=React.useState('')
    const [loading,setLoading]=React.useState(false)
    const empty = i => selection ? {...seed(key,'',i,selection.title,selection.dependencies),
      plan:{...seed(key,'',i,selection.title,selection.dependencies).plan,negative:'',test:''}} :
      { id: 'c' + (i + 1), text: '', needs: ['test'], dependsOn: [] }
    const [criteria, setCriteria] = React.useState(() => {
      if (existing) return existing.criteria
      const checks = goals(selection?.specification)
      if (!checks.length && selection?.title) checks.push(selection.title)
      if (checks.length>100) return [empty(0)]
      return checks.length ? checks.map((goal,index)=>seed(key,goal,index,[selection.title,selection.specification].join('\n'),selection.dependencies,selection.specification)) : [empty(0)]
    })
    const targetKey=JSON.stringify([kind,map,parent])
    const requested=React.useRef()
    requested.current=targetKey
    async function resolveIssue() {
      setLoading(true)
      setLookupError('')
      try {
        const details=await lookup('lookup:'+kind+':'+map+':'+(kind==='child'?parent:0))
        if (requested.current!==targetKey) return
        const checks=goals(details.specification)
        if (!checks.length) checks.push(details.title)
        if (checks.length>100) throw Error('请拆分超过 100 项的目标。')
        keepBackup(previous=>previous ?? {title,criteria})
        setTitle(details.title)
        setCriteria(checks.map((goal,index)=>seed(map,goal,index,
          [details.title,details.specification].join('\n'),details.dependencies,details.specification)))

      } catch(error) { setLookupError(error.message) }
      finally { setLoading(false) }
    }
    function changeTarget(set,value) {
      {
        drafts.current.set('manual:'+targetKey,{title,criteria,backup:prefillBackup})
        const next=[kind,map,parent]
        next[set===setKind?0:set===setMap?1:2]=value
        const saved=drafts.current.get('manual:'+JSON.stringify(next))
        setTitle(saved?.title ?? '')
        setCriteria(saved?.criteria ?? [empty(0)])
        keepBackup(saved?.backup ?? null)
      }
      setLookupError('')
      set(value)
    }
    const resize = items => { version.touch(); setCriteria(items) }
    const update = (index, patch) => setCriteria(items => items.map((item, i) => i === index ? { ...item, ...patch } : item))
    function toggle(i, field, id, label) {
      const ids = criteria[i][field]
      const checked = ids.includes(id)
      return h('label', { key: id },
        h('input', {
          type: 'checkbox', 'aria-label': criteria[i].id + ' ' + label, checked, disabled,
          onChange: () => update(i, { [field]: checked ? ids.filter(key => key !== id) : [...ids, id] }),
        }), label)
    }
    const [mode, setMode] = React.useState(existing?.mode ?? 'autonomous')
    const [scope, setScope] = React.useState(existing?.scope ?? 'workflow')
    const [strategy, setStrategy] = React.useState(existing?.strategy ?? 'standard')
    React.useLayoutEffect(() => {
      drafts.current.set(key, { map, title, mode, scope, strategy, criteria, kind, parent, backup:prefillBackup, base: version.base })
    }, [key, map, title, mode, scope, strategy, criteria, kind, parent, prefillBackup, version.base])
    disabled = disabled || loading
    const input = (label, value, set, attrs) => h('label', null, label,
      h('input', { ...attrs, 'aria-label': label, value, disabled, onChange: e => set(e.target.value), required: true }))
    const select = (label, value, set, choices) =>
      choice(label, value, set, choices.map(id => [id, t.term(id)]), disabled)
    return h('form', {
      className: 'v4-card', onChange: version.touch, onSubmit: e => {
        e.preventDefault()
        if (disabled || loading || conflict || version.changed || target?.kind === 'unknown') return
        if (!/^[1-9]\d*$/.test(map) || !Number.isSafeInteger(Number(map)) ||
          (!target && kind==='child' && (!/^[1-9]\d*$/.test(parent) || parent===map || !Number.isSafeInteger(Number(parent))))) return
        const chosen=target ?? (kind==='map' ? null : {kind,number:Number(map),parent:kind==='child'?Number(parent):null})
        save({
          op: 'create', map, ...(chosen ? {target:chosen} : {}), title: title.trim(), mode, scope, strategy,
          criteria: criteria.map(item => ({ ...item, text: item.text.trim() })),
        })
      },
    },
      !target && choice(t('执行对象','Target'),kind,value=>changeTarget(setKind,value),[
        ['map',t('整图','Map')],['child',t('图内单票','Child issue')],['standalone',t('独立工单','Standalone issue')]],disabled),
      !target && kind==='child' && input(t('父图编号','Parent map number'),parent,value=>changeTarget(setParent,value),
        {inputMode:'numeric',pattern:'[1-9][0-9]*',maxLength:16}),
      h('strong', null, hostKind === 'child' ? t('图内单票 · 父图 #','Child of #') + (target?.parent ?? parent) :
        hostKind === 'standalone' ? t('独立工单','Standalone issue') : t('准备地图运行', 'Prepare a map run')),
      target?.kind === 'unknown' && h('div',{role:'alert'},t('父级关系未知，请刷新工单后重试。','Unknown parent. Refresh the issue.')),
      h('div', { className: 'v4-meta' }, t('核对 GitHub 后保存至本项目，不开始执行。', 'Verify against GitHub and save locally without starting work.')),
      input(hostKind !== 'map' ? t('工单编号','Issue number') : t('地图编号', 'Map number'), map, value=>changeTarget(setMap,value), { readOnly: Boolean(target), inputMode: 'numeric', pattern: '[1-9][0-9]*', maxLength: 16 }),
      conflict && h('div', { role: 'status' }, t(
        '此地图已有运行。可在上方切换查看，选择「新建运行」返回此草稿。不会覆盖已有运行。',
        'A run already exists. Inspect it above and select “New run” to return to this draft. No overwrites.')),
      !target && !conflict && h('button',{type:'button',disabled:disabled || loading || !map || (kind==='child'&&!parent),
        onClick:resolveIssue},t('核对并预填工单','Verify and prefill issue')),
      prefillBackup && h('button',{type:'button',disabled:disabled||loading,onClick:()=>{
        setTitle(prefillBackup.title)
        setCriteria(prefillBackup.criteria)
        keepBackup(null)
      }},t('恢复预填前的内容','Restore previous inputs')),
      lookupError && h('div',{role:'alert'},lookupError),
      conflict && owner.map!==map && h('div',null,t('已由运行 #','Owned by #'),owner.map,t(' 处理，不能重复开工。','; duplicate work blocked.')),
      conflict && owner.map===map && h('button',{type:'button',disabled,onClick:()=>locate(map)},t('定位已有运行','Open existing run')),
      input(t('交付目标', 'Goal'), title, setTitle, { maxLength: 300 }),
      select(t('执行模式', 'Decisions'), mode, setMode, ['interactive', 'autonomous']),
      select(t('执行范围', 'Scope'), scope, setScope, ['stage', 'workflow']),
      select(t('执行策略', 'Strategy'), strategy, setStrategy, ['standard', 'parallel', 'persistent']),
      h('div', { className: 'v4-meta' }, {
        standard: t('按依赖逐项推进。', 'Work through dependencies in order.'),
        parallel: t('独立工作并行，冲突和集成串行。', 'Run independent work in parallel. Integrate in order.'),
        persistent: t('宿主会话内持续复查等待项，保存检查点。', 'Recheck waits and save checkpoints while the host session is active.'),
      }[strategy]),
      h('div', { className: 'v4-meta' }, t('每项验收都需反例实测、测试和独立的规格、质量审查。另勾选要求原生验证的宿主。', 'Acceptance requires a verified counterexample, tests and independent specification and quality reviews per goal. Select required native checks.')),
      criteria.map((item, i) => h('div', { key: item.id, className: 'v4-stack' },
        input(t('验收条件 ', 'Criterion ') + (i + 1), item.text, text => update(i, { text }), { maxLength: 2000 }),
        editPlan(h,item,patch=>update(i,patch),disabled,t),
        h('div', { className: 'v4-row' }, toggle(i, 'needs', 'codex', 'Codex'), toggle(i, 'needs', 'dsh', 'DSH')),
        i > 0 && h('div', { className: 'v4-row' }, criteria.slice(0, i).map(prior =>
          toggle(i, 'dependsOn', prior.id, t('依赖 ', 'After ') + prior.id))))),
      h('div', { className: 'v4-row' },
        h('button', { type: 'button', disabled: disabled || criteria.length >= 100, onClick: () => resize([...criteria, empty(criteria.length)]) },
          t('添加验收条件', 'Add criterion')),
        criteria.length > 1 && h('button', { type: 'button', disabled, onClick: () => resize(criteria.slice(0, -1)) },
          t('移除最后一项', 'Remove last'))),
      hostKind==='map' && h('p',null,t('调度子票时，为每张子票添加一项以「#票号 空格」开头的验收条件，保留原规格条件。','For each child add a criterion beginning with its #number and a space. Keep the original specification criteria.')),
      version.warning(t, t('已按当前版本重新核对运行计划', 'Rechecked plan against current version'), disabled),
      h('button', { className: 'v4-primary', type: 'submit', disabled: disabled || conflict || version.changed }, t('保存运行', 'Save run')))
  }
}

import { createAdoptions } from './adoptions-view.mjs'
export function createFactoryView(React, extensions = {}) {
  const h = React.createElement
  const Quality=qualityView(React)
  const Adoptions = createAdoptions(React)
  const Preparation = createPreparation(React)
  const sections = Object.entries(extensions).map(([key, create]) => [key, create(React)])
  function RunSections({ t, ...props }) {
    const [section, setSection] = React.useState('acceptance')
    const [visited, setVisited] = React.useState([])
    React.useEffect(() => {
      const id = props.sectionRequest?.id
      if (id === 'acceptance' || Object.hasOwn(extensions, id)) {
        setSection(id)
        setVisited(old => old.includes(id) ? old : [...old, id])
      }
    }, [props.sectionRequest])
    return h('div', { className: 'v4-stack' },
      sections.length > 0 && h('nav', { className: 'v4-row v4-sections', 'aria-label': t('运行工具', 'Run tools') },
        ['acceptance', ...Object.keys(extensions)].map(id => h('button', {
          type: 'button', key: id, 'aria-pressed': section === id,
          onClick() {
            setSection(id)
            if (!visited.includes(id)) setVisited([...visited, id])
          },
        }, t.term(id)))),
      section === 'acceptance' && h(Evidence, { t, ...props }),
      sections.map(([id, Component]) => visited.includes(id) && h('div', { key: id, hidden: section !== id },
        h(Component, { ...props, active: props.active && section === id && !props.stale &&
          (!props.run.paused || id === 'counter') }))))
  }
  function ConfirmWorkflow({ t, run, snapshot, save, disabled }) {
    const [reviewing, review] = React.useState(false)
    if (!reviewing) return h('button', { type: 'button', disabled, onClick: () => review(true) },
      t('核对全流程范围', 'Review workflow scope'))
    return h('section', { className: 'v4-card' },
      h('strong', null, '#' + run.map + ' · ' + run.title + ' · r' + snapshot.revision),
      h('div', null, t('单阶段 → 全流程。仅更新本地图执行范围，不授予新权限，不派发任务。请先核对授权、依赖和验收目标。',
        'Current stage → Full workflow. This changes only the saved scope. It grants no permissions and starts no work. Check authorization, dependencies and goals.')),
      run.criteria.map(item => h('div', { key: item.id }, item.id + ' · ' + item.text,
        item.dependsOn.length > 0 && t(' · 依赖 ', ' · Depends on ') + item.dependsOn.join(', '))),
      h('div', { className: 'v4-row' },
        h('button', { type: 'button', disabled, onClick: () => save({ op: 'promote', confirmed: true }) },
          t('确认转入全流程', 'Confirm full workflow')),
        h('button', { type: 'button', onClick: () => review(false) }, t('取消', 'Cancel'))))
  }
  function Progress({ t, run, language,snapshot }) {
    const counts=overviewRows(snapshot).find(r=>r.number===Number(run.map))?.counts
    const steps = language === 'en' ? run.nextEn ?? run.next : run.next
    const count = status => run.criteria.filter(item => item.status === status).length
    const label = t('下一步', 'Next steps')
    return h('div', { className: 'v4-progress' },
      h('div', { className: 'v4-row' },
        h('strong', null, t('运行进度', 'Progress')),
        run.scope === 'stage' ? h('span', null, t('仅规划', 'Planning only')) : h('span', null, t('已验收 ', 'Accepted '), counts?.current??'—', ' / ', run.criteria.length),
        !run.paused && ['running', 'waiting', 'blocked', 'rework'].map(status => count(status) > 0 &&
          h('span', { className: 'v4-meta', key: status }, t.term(status), ' ', count(status)))),
      steps.length > 0 && h('details', { 'aria-label': label },
        h('summary', null, label, ' (', steps.length, ')'),
        steps.map((step, i) => h('div', { className: 'v4-report', key: i }, step))))
  }
  function report(t, entry, key) {
    return h('div', { className: 'v4-stack v4-report', key },
      h('span', { className: 'v4-meta' }, [
        entry.at, entry.criterion, t.term(entry.op), t.term(entry.kind), t.term(entry.state),
        entry.unverified ? t('旧回报未通过复核', 'Legacy report unverified') : t.term(entry.result), entry.actor, entry.head,
      ].filter(Boolean).join(' · ')),
      entry.note || entry.proof,
      entry.op && h('details', null,
        h('summary', null, t('查看原记录', 'Show original')),
        h('pre', null, JSON.stringify(entry, null, 2))))
  }
  function Evidence({ t, run, snapshot, stale, criterion }) {
    const overview=overviewRows(snapshot)
    const projected=overview.find(r=>r.number===Number(run.map))
    const focused=criterion&&overview.find(r=>r.parent===Number(run.map)&&r.details.some(d=>d.id===criterion))?.counts
    const unsafe=stale||run.paused||run.head!==snapshot.head||projected?.counts.current==null
    return h('div', { className: 'v4-stack' },
      h('strong', null, t('验收中心', 'Acceptance center')),
      run.paused && h('div',null,t('运行已暂停','Paused')),
      focused&&!stale&&h('div',null,t('已实现 ','Built '),focused.implemented??'—','/',focused.tasks??'—',
        t(' · 历史验收 ',' · Past '),focused.historical??'—','/',focused.total??'—',
        t(' · 当前验收 ',' · Current '),focused.current??'—','/',focused.total??'—'),
      !stale&&projected?.details.filter(d=>!criterion||d.id===criterion).map(d=>criterionDisclosure(h,t,d)),
      !criterion && !stale && progressView(h,t,run,unsafe),
      h('details', { className: 'v4-meta' },
        h('summary', null, t('基线与版本', 'Baseline and version'), ' · r', snapshot.revision),
        t('基线 ', 'Baseline '), run.baseline, h('br'),
        t('读取时版本 ', 'Last read version '), snapshot.head),
      run.criteria.filter(item=>!criterion||item.id===criterion).map(item => h('article', { key: item.id, className: 'v4-card' },
        item.sourceGaps?.length>0 && h('div',{role:'status'},t('待复核 ','Recheck '),item.sourceGaps.join(', ')),
        h('strong', null, item.id + ' · ' + item.text),
        item.acceptance && h('div',null,describe({plan:item.acceptance}), ' · ',item.needs.map(t.term).join(' / '),
          ' · ',item.acceptance.checks.join(', ')),
        item.acceptance?.verification && h('details',null,
          h('summary',null,t('验证计划 · 条件 ','Verification plan · conditions '),
            item.acceptance.verification.conditionCount ?? '—', t(' · 检查 ',' · checks '),
            item.acceptance.verification.checkCount ?? '—',
            item.acceptance.verification.gaps.length ? t(' · 有缺口',' · gaps') : ''),
          h('div',null,t('看板按工厂条目计数，检查不重复计入。','Board totals count factory entries once, regardless of checks.')),
          item.acceptance.verification.gaps.map(gap=>h('div',{key:gap},gap)),
          item.plan?.conditions?.map(c=>h('div',{key:c.id},c.id,' · ',c.requirement,
            c.checks.map(check=>h('div',{key:check.id,className:'v4-meta'},
              [check.id,check.method,check.expected,check.procedure,check.role,check.environment,
                check.evidence,check.version].join(' · ')))))),
        !unsafe && !!item.acceptance?.sources?.length && h('details',null,
          h('summary',null,t('证据来源与适用版本','Evidence and version')),
          item.acceptance.sources.map(source=>h('div',{key:source.kind,className:'v4-meta'},
            source.kind,' · ',source.actor,' · ',source.proof,
            !source.intact && t(' · 原件缺失或变化',' · Source missing or changed'),h('br'),
            t('工作区 ','Workspace '),source.head.slice(0,12),t(' · 本地集成 ',' · Local integration '),
            source.integration.slice(0,12),' · ',source.ticket,' · r',source.revision,
            source.loaded.map((row,index)=>h('div',{key:index},String(row.source),' · ',String(row.build)))))),
        Object.entries(run.execution ?? {}).filter(([id])=>id===item.id && !unsafe).map(([id,fact]) => h('div',{key:'execution-'+id},
          id+' · '+({queued:t('已排队，未开始','Queued, not started'),stopPending:t('待执行者确认停止','Stop pending'),
            revoked:t('排队已撤销','Queue revoked'),stopped:t('已确认停止','Stopped'),review:t('待验收','Awaiting acceptance')}[fact.phase] ?? t.term(fact.phase)),
          ' · '+fact.at, fact.commit && ' · '+fact.commit.slice(0,12), fact.integration && t(' → 本地集成 ',' → integrated locally ')+fact.integration.slice(0,12), t(' · 交付未核实',' · Delivery unverified'))),
        h('div', null, [unsafe && item.status==='accepted' ? t('待核对', 'Unverified') : qualityLabel(t,qualityState(snapshot,run,item)), item.actor, !stale&&item.note].filter(Boolean).join(' · ')),
        item.dependsOn?.length > 0 && h('div', null, t('依赖 ', 'Depends on '), item.dependsOn.join(', ')),
        run.scope !== 'stage' && item.missing.length > 0 && h('div', null, t('缺少 ', 'Missing ') + item.missing.map(key => key === 'counter' ? t('登记并实测反例', 'Define and verify a counterexample') : t.term(key)).join(' · ')),
        !stale && item.evidence?.map((entry, i) => report(t, entry, i)))),
      !stale && !criterion && h('details', null,
        h('summary', null, t('运行历史', 'Run history') + ' (' + run.events.length + ')'),
        [...run.events].reverse().map(entry => report(t, entry, entry.revision))))
  }
  return function FactoryView({ port, host, active, buildId, selection, sectionRequest, openKnowledge, language = 'zh' }) {
    const t = wording(language)
    const [snapshot, setSnapshot] = React.useState(null)
    const [map, setMap] = React.useState(null)
    const [plan,setPlan]=React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [notice, setNotice] = React.useState('')
    const [stale, setStale] = React.useState(false)
    const pending = React.useRef(null)
    const drafts = React.useRef(new Map())
    const current = React.useRef(null)
    const disabled = !active || busy || stale
    const run = snapshot?.runs.find(item => item.map === map)
    const draft = selection && (selection.map === map || (!map && drafts.current.has(selection.map))) ? selection : null
    const incoming = selection?.map === map ? selection.target : null
    const mismatch = run && incoming && (incoming.kind !== (run.target?.kind ?? 'map') ||
      incoming.parent !== (run.target?.parent ?? null) || incoming.number !== Number(map))
    const paused = run?.paused || run?.status === 'paused'
    const lastDraft=React.useRef(null)
    const [actions,setActions]=React.useState([])
    function recordAction(label) {
      const key=run?.runId
      setActions(history=>[...history.slice(-29),{key,label}])
    }
    const [held,hold]=React.useState(new Set())
    const receiptKey=run && 'msd:unverified:'+snapshot.projectId+':'+run.runId
    function needsReview() {
      if (held.has(receiptKey)) return true
      try { return Boolean(window.sessionStorage.getItem(receiptKey)) } catch { return false }
    }
    function markPending(value) {
      try {
        if (value) window.sessionStorage.setItem(receiptKey,'1')
        else window.sessionStorage.removeItem(receiptKey)
      } catch { /* The mounted panel still tracks an unresolved request. */ }
      hold(previous=>{
        const next=new Set(previous)
        if (value) next.add(receiptKey)
        else next.delete(receiptKey)
        return next
      })
    }
    const [journal,setJournal]=React.useState(null)
    const activity=journal && journal.run===run ? journal.activity : run?.activity
    const pendingReceipt=activity?.pending
    const unresolved=run && (run.activity ? Boolean(pendingReceipt) : needsReview())
    const queue=React.useRef(Promise.resolve())
    function logDraft(action,requestId=newRequestId()) {
      if (!run.activity) return Promise.resolve()
      const task=queue.current.then(async()=>{
        const response=await port.write({op:'draft',action,requestId,projectId:snapshot.projectId,
          revision:snapshot.revision,head:snapshot.head,map:run.map,runId:run.runId})
        if (!response?.activity) throw Error('请刷新核对原聊天草稿。')
        setJournal({run,activity:response.activity})
      })
      queue.current=task.catch(()=>{})
      return task
    }
    function assertChat() {
      const now=port.captureTarget?.()
      const fields=['threadId','sessionId','workspaceId','projectId','projectRoot','projectEpoch','cwd','repo']
      if (fields.some(key=>checked?.identity?.[key]!==now?.[key])) throw Error(t('聊天或项目已切换，旧预览失效，请刷新。','Chat or project changed. Refresh the preview.'))
    }
    function trackPreview(event) {
      if (!event.target.open || !event.target.querySelector('textarea[readonly]')) return
      recordAction(t('预览草稿','Previewed'))
      logDraft('preview').catch(error=>setNotice(error.message))
    }
    function copyPreview(event) {
      if (event.target.tagName!=='TEXTAREA' || !event.target.readOnly) return
      event.preventDefault()
      const element=event.target
      const value=element.value.slice(element.selectionStart,element.selectionEnd)
      if (!value || !verified || unresolved) return
      handled(perform(async verify=>{
        assertChat()
        await logDraft('copy')
        verify()
        assertChat()
        await window.navigator.clipboard.writeText(value)
        recordAction(t('手动复制','Manual copy'))
      }))
    }
    const [checked, setChecked] = React.useState(null)
    const [dismissed, setDismissed] = React.useState(null)
    const [updatedBoard,updateBoard]=React.useState(null)
    const original=updatedBoard?.selection===selection?updatedBoard?.value:selection?.status
    const remote=original?.readOnly||original?.current===false||original?.focus?.current===false?false:original?.current
    // Inform only the originating mounted board. Never issue a second remote read.
    React.useEffect(()=>{
      const origin=selection?.origin
      if(!origin?.isConnected||remote===undefined||!selection.target)return
      // Proofs can disappear without a new revision. Share the newly read
      // local projection, including blocked dependants with a known zero.
      const rows=!stale&&!error&&!busy&&snapshot&&snapshot.projectId===original.projectId&&
        snapshot.head===original.head&&snapshot.revision===original.revision
        ?overviewRows(snapshot):undefined
      origin.dispatchEvent(new CustomEvent('msd-remote-check',{bubbles:true,
        detail:{number:selection.target.number,current:remote,children:original.children,revision:original.revision,rows}}))
    },[selection,original,remote,snapshot,stale,error,busy])
    const board=selection?.map===map?original:null
    const outdated=board&&(stale||error||busy||board.projectId!==snapshot?.projectId||
      board.head!==snapshot?.head||board.revision!==snapshot?.revision)
    const focus=!outdated&&board?.focus
    const owner=focus&&!run&&snapshot?.runs.find(r=>r.runId===focus.runId&&r.map===focus.map&&
      r.target.kind==='map'&&r.target.number===selection.target.parent&&r.criteria.some(c=>c.id===focus.criterion))
    const locked=board?.readOnly||selection?.map===map&&selection?.status?.readOnly
    const [closedSection, closeSection] = React.useState(null)
    const requestedAcceptance = sectionRequest?.id === 'acceptance' && sectionRequest !== closedSection
    const acceptance = locked || requestedAcceptance || selection?.acceptance && selection !== dismissed && selection.map === map
    const selected=selection?.map===map||original?.focus?.map===map
    const selectedParent=selection?.target?.kind==='map' && run?.target?.parent===selection.target.number
    const remoteInvalid=remote===false && (selected||selectedParent) ||
      original?.children?.some(c=>!c.current && (selected||c.number===run?.target?.number))
    const unsure=!!(stale||remoteInvalid||run?.status==='accepted'&&
      overviewRows(snapshot).find(r=>r.number===Number(map))?.state!=='passed')
    const planned=run&&plan?.id===run.runId&&plan?.map===run.map&&run.criteria.find(c=>c.id===plan.criterion)
    const planStale=planned&&planned.status==='accepted'&&qualityState(snapshot,run,planned)!=='passed'
    const needsCheck = Boolean(run && !acceptance)
    React.useEffect(() => {
      if (!needsCheck || !active || stale || mismatch || paused || run.status==='accepted' || run.preflightBlocked) return
      let disposed = false
      setChecked(null)
      if (!run.runId) {
        setChecked({run,error:t('缺少运行身份，请刷新核实。','Missing run identity. Refresh to verify.')})
        return
      }
      let identity
      try { identity=port.captureTarget?.() } catch { identity=null }
      port.read(run.map).then(next=>{
        if (disposed) return
        const currentRun=checkSnapshot(next).runs.find(r=>r.runId===run.runId)
        if (!currentRun || currentRun.paused || next.revision!==snapshot.revision || next.head!==snapshot.head)
          throw Error('运行已变化，请刷新核对。')
        setChecked({run,identity})
      }).catch(error=>{ if (!disposed) setChecked({run,error:String(error.message || error)}) })
      return ()=>{disposed=true}
    },[run,port,active,stale,mismatch,paused,needsCheck,snapshot])
    const verified = !needsCheck || (active && !stale && !run.preflightBlocked && checked?.run===run && !checked?.error)
    let prompt, unavailable
    if (run && !acceptance) {
      unavailable = planProblem(run) || (run.head && run.head !== snapshot.head ? t('版本已变化，请重新核对计划。','Version changed. Recheck the plan.') : '')
      if (!verified && !paused && run.status!=='accepted') {
        if (run.preflightBlocked && !unsure) unavailable = [unavailable,t(
          '开工检查尚未完成，暂不能生成接续草稿。请展开“运行进度”中的“下一步”，逐项核对并登记后刷新。',
          'Preflight checks are incomplete. Open Next steps under Progress, verify and record each check, then refresh to enable the continuation draft.')].filter(Boolean).join(' ')
        else if (!run.preflightBlocked) unavailable = checked?.run===run && checked.error || t('正在核对工单及计划…','Checking issue and plan…')
      }
      try { if (verified) prompt = factoryPrompt(snapshot, run, { host, language }) }
      catch (err) { unavailable = err.message }
    }
    const mayDraft = Boolean(prompt && !stale && !unresolved)
    const canPrefill = verified && !unresolved && checked?.identity!==null && port.canPrefill !== false && typeof port.prefill === 'function' && !paused && !stale
    React.useLayoutEffect(() => {
      current.current = { active, snapshot, map }
      return () => { current.current = null }
    }, [active, snapshot, map])
    React.useLayoutEffect(() => {
      updateBoard(null)
      setPlan(null)
      if (selection) setMap(selection.map)
      setNotice('')
    }, [selection])
    function checkSnapshot(next) {
      if (!next?.projectId || !Array.isArray(next.runs) || !Number.isInteger(next.revision) || !next.head ||
        (snapshot && next.projectId !== snapshot.projectId)) {
        throw new Error(t('无法确认项目或运行记录。', 'Cannot verify project or run data.'))
      }
      return next
    }
    async function perform(task, reading = false) {
      const allow = () => current.current?.active && (reading || current.current.map === map) && current.current.snapshot === snapshot
      if (!allow() || pending.current || (!reading && stale)) throw new Error(t('请刷新后重试。', 'Refresh and try again.'))
      const token = pending.current = {}
      setBusy(true)
      setError('')
      setNotice('')
      const verify = () => {
        if (pending.current !== token || !allow()) throw new Error(t('运行已切换。', 'Run changed.'))
      }
      try { return await task(verify) }
      catch (err) {
        if (pending.current === token) {
          setStale(true)
          setError(String(err.message || err) + t(' 请先刷新核对，不会自动重试。', ' Refresh first. No automatic retry.'))
        }
        throw err
      } finally {
        if (pending.current === token) { pending.current = null; setBusy(false) }
      }
    }
    // The view reports failures. Extensions also get a rejected promise so
    // they can keep their draft or selection open.
    const handled = promise => promise.catch(() => {})
    const panel = React.useRef(null)
    const [capture, setCapture] = React.useState(null)
    function refresh(event) {
      const explicit = event?.type === 'click' && !stale && !error && !paused
      const marker = explicit && panel.current?.dataset.factoryLoaded
      setCapture(null)
      return handled(perform(async verify => {
        const next = checkSnapshot(await port.read())
        verify()
        if(event?.type==='click'&&original&&(board||plan)&&!original.readOnly){
          const result=await port.read('board:'+original.repo+':'+selection.map)
          verify()
          const {target,status}=result?.lookup??{}
          if(!status||status.projectId!==next.projectId||status.repo!==original.repo||
            target?.number!==selection.target.number||target.kind!==selection.target.kind||target.parent!==selection.target.parent)
            throw Error(t('目标已变化，请返回看板。','Target changed. Return to the board.'))
          updateBoard({selection,value:status})
        }
        if(next.revision!==snapshot?.revision||next.head!==snapshot?.head)setPlan(null)
        setSnapshot(next)
        if (marker && run) {
          const rows = capturedChecks(snapshot,next,run,next.runs.find(r=>r.map===map),host,buildId,JSON.parse(marker))
          if (rows.length) setCapture({snapshot:next,map,host,buildId,rows})
        }
        // A refresh while editing an unlinked map must not switch to a run
        // that was just created by a different client.
        if (snapshot && !run && map && drafts.current.has(map) && next.runs.some(item => item.map === map)) {
          setMap('')
        } else setMap(previous => previous ?? next.runs[0]?.map ?? '')
        setStale(false)
      }, true))
    }
    React.useEffect(() => {
      if (active) refresh()
      return () => { pending.current = null }
    }, [active, port, selection])
    React.useEffect(() => {
      if (!active || !snapshot || stale || !port.revision) return
      let disposed = false, checking = false
      const currentRead = () => !disposed && !pending.current && current.current?.active && current.current.snapshot === snapshot
      async function check() {
        if (document.hidden || checking || !currentRead()) return
        checking = true
        try {
          if (run && verified && checked?.identity) assertChat()
          const hint = await port.revision()
          if (!currentRead()) return
          if (hint?.projectId !== snapshot.projectId || !Number.isSafeInteger(hint.revision)) {
            throw new Error(t('无法核对项目或版本。', 'Could not verify the project or revision.'))
          }
          if (hint.revision !== snapshot.revision) {
            setStale(true)
            setNotice(t('发现新记录，请刷新核对。已保留未保存的输入。', 'Reports changed. Refresh to check them. Edits are preserved.'))
          }
        } catch (error) {
          if (currentRead()) {
            setStale(true)
            setError(String(error.message || error) + t(' 请刷新核对。', ' Refresh to verify.'))
          }
        } finally { checking = false }
      }
      const timer = setInterval(check, 15000)
      document.addEventListener('visibilitychange', check)
      return () => {
        disposed = true
        clearInterval(timer)
        document.removeEventListener('visibilitychange', check)
      }
    }, [active, port, snapshot, stale, language, checked, run])
    function write(action) { return writeTo(action, null) }
    function writeTo(action, sourceMap) {
      return perform(async verify => {
        const { projectId, revision } = snapshot
        const target = sourceMap ?? (run ? run.map : action.map)
        const command = { ...action, projectId, revision, requestId: newRequestId(), map: target, head: snapshot.head }
        // The user can pause a moving workspace. The project and run revision
        // still have to match, and resuming requires a fresh workspace check.
        if (command.op === 'pause') delete command.head
        const next = checkSnapshot(await port.write(command))
        verify()
        if (command.op === 'create') drafts.current.delete(draft?.map || '')
        setSnapshot(next)
        if (!sourceMap) setMap(target)
        return next
      })
    }
    const save = action => handled(write(action))
    function prefill(text) {
      return perform(async verify => {
        if (!canPrefill || needsReview()) throw Error(t('请核对原输入框。','Check the original composer.'))
        if (!run.activity && lastDraft.current?.key===receiptKey && lastDraft.current.text===text) {
          markPending(true)
          throw Error(t('相同草稿已请求，请先核对输入框。','This draft was requested. Check the composer first.'))
        }
        const identity=checked.identity
        function verifyChat() {
          const now=port.captureTarget?.()
          const fields=['threadId','sessionId','workspaceId','projectId','projectRoot','projectEpoch','cwd','repo']
          if (fields.some(key=>identity?.[key]!==now?.[key])) throw Error(t('聊天或项目已切换，旧预览失效，请刷新。','Chat or project changed. Refresh the preview.'))
        }
        verifyChat()
        const latest = checkSnapshot(await port.read(run.map))
        verify()
        verifyChat()
        if (latest.runs.find(item=>item.runId===run.runId)?.activity?.pending)
          throw Error(t('存在待核对的填入请求，请刷新。','A draft request needs review. Refresh.'))
        if (latest.revision !== snapshot.revision || latest.head !== snapshot.head || paused ||
          !latest.runs.some(item => item.map === run.map && item.runId===run.runId && !item.paused &&
            !['accepted','paused'].includes(item.status))) {
          throw new Error(t('运行已变化或暂停。', 'Run changed or is paused.'))
        }
        const requestId=newRequestId()
        await logDraft('request',requestId)
        verify()
        verifyChat()
        if (!run.activity) markPending(true)
        recordAction(t('请求追加草稿','Append requested'))
        const result = await port.prefill(text, identity)
        verify()
        verifyChat()
        const receipt=draftReceipt(result,t)
        lastDraft.current={key:receiptKey,text}
        await logDraft(result.status==='filled'?'filled':'requested',requestId)
        if (!run.activity) markPending(false)
        recordAction(receipt)
        setNotice(receipt)
        return result
      })
    }
    if (snapshot?.workerId) return h('section', {className:'msd-v4 v4-stack'},
      h('strong',null,t('隔离工作树','Linked worktree')),
      h('p',null,t('请在主工作树管理运行。此处仅可通过 CLI 回报主工作树已授权的验收项。','Manage runs in the main worktree. Only assigned progress reports are allowed here.')),
      h('code',null,snapshot.workerId))
    const observations = active && !busy && !stale && !error && !paused &&
        capture?.snapshot === snapshot && capture.map === map && capture.host === host && capture.buildId === buildId
        ? JSON.stringify(capture.rows) : undefined
    return h('section', {
      className: 'msd-v4 v4-stack',
      ref: panel, onCopyCapture:copyPreview, onToggleCapture:trackPreview,
      'data-factory-observations': observations,
      // Read by the active desktop executor. No writes or dispatch on render.
      'data-factory-loaded': active && run && !busy && !stale && !error && !paused
        ? JSON.stringify({ source: host + ':factory-panel', build: buildId,
          projectId: snapshot.projectId, map: run.map, head: snapshot.head })
        : undefined,
    },
      h('div', { className: 'v4-row' },
        h('strong', null, t('软件工厂', 'Software factory')),
        h('span', { className: 'v4-meta' }, host === 'codex' ? 'Codex' : 'DSH', ' · V4 ', buildId),
        h('button', { type: 'button', onClick: refresh, disabled: busy }, t('刷新', 'Refresh'))),
      observations && capture.rows.length > 0 && h('details', null,
        h('summary', null, t('原生刷新记录', 'Native refresh record')),
        h('textarea', { readOnly: true, rows: 5, value: observations,
          'aria-label': t('原生刷新记录', 'Native refresh record'), style: { width: '100%' } })),
      contextStatus(h, t, language, snapshot?.contextPressure),
      outdated && h('div',{role:'status'},t('看板快照失效，请从原项目重新进入。','Board snapshot expired. Reopen from the original project.')),
      board && !outdated &&
        h('details',{open:!owner,className:'v4-card',style:{overflowWrap:'anywhere'}},
          h('summary',null,t('看板只读快照 · 关闭或合并不代表验收','Board snapshot · closure or merge does not establish acceptance')),
          h('div',null,board.repo,' #',map,' · ',board.at),
          h('div',null,t('缓存仅供参考，返回看板重新进入可复查。','Cached for reference. Reopen from the board to recheck.')),
          ...t(board.lines,board.linesEn??board.lines).map((line,index)=>h('div',{key:index},line))),
      snapshot && h('div',{className:'v4-meta'},t('项目 ','Project '),snapshot.projectId.slice(0,12),
        ' · r',snapshot.revision,' · ',snapshot.head.slice(0,12)),
      error && h('div', { role: 'alert' }, error),
      busy && h('div', { role: 'status' }, t('正在核对项目记录…', 'Checking project records…')),
      notice && h('div', { role: 'status' }, notice),
      snapshot && (acceptance||run) && h(Quality,{t,snapshot,selection,remote,childrenChecked:original?.children,unavailable:!!(locked||stale||busy||error||outdated),
        key:snapshot.projectId,onPlan:(selected,item)=>{
          closeSection(sectionRequest)
          setPlan({id:selected.runId,map:selected.map,criterion:item.id})
          setMap(selected.map)
          setDismissed(selection)
        }}),
      selection?.acceptance && dismissed===selection && h('button',{type:'button',disabled:busy,onClick:()=>{
        setDismissed(null);setPlan(null);setMap(selection.map)
      }},t('返回原验收','Return to acceptance')),
      planned && !acceptance && !mismatch && h('section',{className:'v4-card','data-recheck-plan':''},
        h('strong',null,t('工厂复验计划 ','Factory recheck plan '),'#',run.map,' · ',plan.criterion),
        h('div',null,t('仅定位，不启动。','Navigation only. No work started.')),
        ...(run.progressSummary?.plan??[]).filter(p=>p.criteria.includes(plan.criterion)).map((p,i)=>
          h('div',{key:i},p.method,' · ',p.host,' · ',p.blocked.join(', '))),
        h(Evidence,{t,run,snapshot,criterion:plan.criterion,stale:!!(planStale||unsure||error||busy||paused)})),
      owner && h('div',null,t('所属地图 ','Map '),'#',owner.map,' · ',focus.criterion),
      acceptance && !locked && !owner && h('button',{type:'button',onClick:()=>{closeSection(sectionRequest);setDismissed(selection)}},t('前往工厂','Open factory')),
      snapshot && snapshot.runs.length > 0 && h('select', {
        'aria-label': t('选择运行', 'Select run'), value: run?.map || '', disabled: busy,
        onChange: e => { closeSection(sectionRequest); setDismissed(selection); setMap(e.target.value); setNotice('') },
      }, snapshot.runs.map(item => h('option', { key: item.map, value: item.map }, '#' + item.map + ' · ' + item.title)),
      h('option', { value: '' }, t('＋ 新建运行', '+ New run'))),
      owner && h(Evidence,{t,run:owner,snapshot,criterion:focus.criterion,stale:stale||locked||!focus.current||owner.paused}),
      snapshot && !run && !owner && acceptance && h('div',{role:'status'},t('该工单暂无验收记录。','No acceptance record for this issue.')),
      snapshot && !run && !owner && !acceptance && h(Preparation, {
        t, save, disabled, key: draft?.map || '', selection: draft, drafts, snapshot, locate:setMap,
        lookup:async key=>{
          const currentSnapshot=checkSnapshot(await port.read(key))
          if (!currentSnapshot.lookup || currentSnapshot.revision!==snapshot.revision || currentSnapshot.head!==snapshot.head)
            throw Error(t('版本变化，请刷新核对。','Refresh to verify the current version.'))
          return currentSnapshot.lookup
        },
      }),
      mismatch && h('div',{role:'alert'},t('工单类型或所属地图已变化，请重新核对。','Issue type or parent changed. Review required.')),
      run && !mismatch && acceptance && h(Evidence, {t, run, snapshot, stale:!!(stale||locked||outdated||paused||remoteInvalid)}),
      run && !mismatch && !acceptance && h('section', { className: 'v4-stack' },
        h('strong', null, '#' + run.map + ' · ' + run.title),
        h('div',{className:'v4-meta'},run.target?.kind==='child' ? t('图内单票 · 父图 #','Child of #')+run.target.parent :
          run.target?.kind==='standalone' ? t('独立工单','Standalone issue') : t('整图','Map')),
        h('div',null,unsure ? t('当前状态待核对，请刷新。','Refresh to check current status.') : paused ? t('已暂停。核对在途操作后手动恢复。','Paused. Check pending work before resuming.') :
          run.status==='accepted' ? t('已验收，请核对实际交付记录。','Accepted. Check delivery records.') :
          run.status==='rework' ? t('返工前核对失败反例与剩余次数。','Review failed checks and remaining attempts.') :
          run.status==='stale' ? t('版本已变化，请核对重验清单。','Version changed. Review the recheck list.') :
          t('查看下方缺口。保存和填入草稿均不会开始执行。','Review gaps below. Saving or drafting does not start work.')),
        h('div', null, [unsure ? t('待核对', 'Unverified') : t.term(run.status), ...[run.strategy, run.mode, run.scope].map(t.term)].join(' · ')),
        openKnowledge && h('button', { type: 'button', onClick: () => openKnowledge(run.map) },
          t('领域文档审查', 'Domain document review')),
        run.scope === 'stage' && !paused && !stale && h(ConfirmWorkflow, {
          key: [run.map, snapshot.revision, snapshot.head].join('/'), t, run, snapshot, save, disabled,
        }),
        !unsure && h(Progress, { t, run, language,snapshot }),
        h(Adoptions, { t, snapshot, run, disabled, stale,
          control: (source, entry) => handled(writeTo({ op:'record', section:'retro', entry }, source)) }),
        unavailable && h('div', { role: !verified && !(checked?.run===run && checked.error) ? 'status' : 'alert' }, unavailable),
        unresolved && h('div',{role:'alert'},
          t('上次填入结果待核对。检查原聊天输入框后再决定是否追加。','Check the original composer before requesting another draft.'),
          h('button',{type:'button',disabled:busy || pendingReceipt?.mine===false,onClick:()=>{
            if (pendingReceipt) {
              logDraft('checked',pendingReceipt.requestId).catch(error=>setNotice(error.message))
            } else {lastDraft.current=null;markPending(false)}
          }},t('已核对原输入框','Composer checked'))),
        mayDraft && !canPrefill && !unresolved &&
          h('div', { className: 'v4-meta' }, t('草稿接口不可用，可在下方查看并手动复制。', 'Draft transport unavailable. Preview and copy the text below.')),
        mayDraft && h('details', null,
          h('summary', null, t('预览接续草稿', 'Preview continuation draft')),
          h('textarea', { 'aria-label': t('接续草稿', 'Continuation draft'), value: prompt, readOnly: true, rows: 8 })),
        h('details',{className:'v4-meta'},
          h('summary',null,t('操作记录','Activity')),
          run.events.filter(e=>e.op==='create'||e.op==='progress'&&e.state==='running').map(e=>
            h('div',{key:e.revision},'r',e.revision,' · ',e.op==='create'?t('已保存计划','Plan saved'):t('执行者报告开工','Execution reported'))),
          activity?.events.map((entry,index)=>h('div',{key:'journal'+index},entry.at,' · ',
            ({preview:t('预览','Preview'),copy:t('请求复制','Copy requested'),request:t('请求填入','Append requested'),
              filled:t('已填入','Filled'),requested:t('待核对','Check composer'),checked:t('已核对','Checked')})[entry.action])),
          !activity && actions.filter(a=>a.key===run.runId).map((a,index)=>h('div',{key:'action'+index},a.label))),
        h('div', { className: 'v4-row' },
          h('button', { type: 'button', className: 'v4-primary', disabled: disabled || !mayDraft || !canPrefill,
            onClick: () => handled(prefill(prompt)) }, t('填入当前聊天', 'Fill current chat')),
          h('button', { type: 'button', disabled: disabled || run.status === 'accepted',
            onClick: () => save({ op: paused ? 'resume' : 'pause', map: run.map }) }, t.term(paused ? 'resume' : 'pause'))),
        h('div', { className: 'v4-meta' }, t('只追加草稿，不发送。暂停会记录在项目中，执行者下次检查时生效。', 'Appends a draft without sending. Pause takes effect when the executor checks status.')),
        h(RunSections, { key: run.map, sectionRequest, t, run, snapshot:verified && !unresolved ? snapshot : {...snapshot,draftBlocked:true}, host, language, active, stale:unsure, write, prefill, canPrefill })))
  }
}
