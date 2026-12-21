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
  stale: ['已过期', 'Out of date'], rework: ['需返工', 'Needs rework'], accepted: ['已验收', 'Accepted'],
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
  return function Preparation({ t, save, disabled, selection, drafts, snapshot }) {
    const key = selection?.map || ''
    const target = selection?.target
    const existing = drafts.current.get(key)
    const [map, setMap] = React.useState(existing?.map ?? key)
    const [title, setTitle] = React.useState(existing?.title ?? selection?.title ?? '')
    const version = useDraftVersion(React, snapshot, null, null, existing?.base)
    const conflict = snapshot.runs.some(item => item.map === map)
    const empty = i => selection ? {...seed(key,'',i,selection.title,selection.dependencies),
      plan:{...seed(key,'',i,selection.title,selection.dependencies).plan,negative:'',test:''}} :
      { id: 'c' + (i + 1), text: '', needs: ['test'], dependsOn: [] }
    const [criteria, setCriteria] = React.useState(() => {
      if (existing) return existing.criteria
      const checks = goals(selection?.specification)
      if (!checks.length && selection?.title) checks.push(selection.title)
      if (checks.length>100) return [empty(0)]
      return checks.length ? checks.map((goal,index)=>seed(key,goal,index,[selection.title,selection.specification].join('\n'),selection.dependencies)) : [empty(0)]
    })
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
      drafts.current.set(key, { map, title, mode, scope, strategy, criteria, base: version.base })
    }, [key, map, title, mode, scope, strategy, criteria, version.base])
    const input = (label, value, set, attrs) => h('label', null, label,
      h('input', { ...attrs, 'aria-label': label, value, disabled, onChange: e => set(e.target.value), required: true }))
    const select = (label, value, set, choices) =>
      choice(label, value, set, choices.map(id => [id, t.term(id)]), disabled)
    return h('form', {
      className: 'v4-card', onChange: version.touch, onSubmit: e => {
        e.preventDefault()
        if (disabled || conflict || version.changed || target?.kind === 'unknown') return
        save({
          op: 'create', map, ...(target ? {target} : {}), title: title.trim(), mode, scope, strategy,
          criteria: criteria.map(item => ({ ...item, text: item.text.trim() })),
        })
      },
    },
      h('strong', null, target?.kind === 'child' ? t('图内单票 · 父图 #','Child of #') + target.parent :
        target?.kind === 'standalone' ? t('独立工单','Standalone issue') : t('准备地图运行', 'Prepare a map run')),
      target?.kind === 'unknown' && h('div',{role:'alert'},t('父级关系未知，请刷新工单后重试。','Unknown parent. Refresh the issue.')),
      h('div', { className: 'v4-meta' }, t('关联现有地图编号，仅保存到当前项目。', 'Link an existing map number. Saves only in this project.')),
      input(target && target.kind !== 'map' ? t('工单编号','Issue number') : t('地图编号', 'Map number'), map, setMap, { readOnly: Boolean(target), inputMode: 'numeric', pattern: '[1-9][0-9]*', maxLength: 16 }),
      conflict && h('div', { role: 'status' }, t(
        '此地图已有运行。可在上方切换查看，选择「新建运行」返回此草稿。不会覆盖已有运行。',
        'A run already exists. Inspect it above and select “New run” to return to this draft. No overwrites.')),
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
      version.warning(t, t('已按当前版本重新核对运行计划', 'Rechecked plan against current version'), disabled),
      h('button', { className: 'v4-primary', type: 'submit', disabled: disabled || conflict || version.changed }, t('保存运行', 'Save run')))
  }
}

import { createAdoptions } from './adoptions-view.mjs'
export function createFactoryView(React, extensions = {}) {
  const h = React.createElement
  const Adoptions = createAdoptions(React)
  const Preparation = createPreparation(React)
  const sections = Object.entries(extensions).map(([key, create]) => [key, create(React)])
  function RunSections({ t, ...props }) {
    const [section, setSection] = React.useState('acceptance')
    const [visited, setVisited] = React.useState([])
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
  function Progress({ t, run, language }) {
    const steps = language === 'en' ? run.nextEn ?? run.next : run.next
    const count = status => run.criteria.filter(item => item.status === status).length
    const label = t('下一步', 'Next steps')
    return h('div', { className: 'v4-progress' },
      h('div', { className: 'v4-row' },
        h('strong', null, t('运行进度', 'Progress')),
        run.scope === 'stage' ? h('span', null, t('仅规划', 'Planning only')) : h('span', null, t('已验收 ', 'Accepted '), count('accepted'), ' / ', run.criteria.length),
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
  function Evidence({ t, run, snapshot, stale }) {
    return h('div', { className: 'v4-stack' },
      h('strong', null, t('验收中心', 'Acceptance center')),
      progressView(h,t,run,stale),
      h('details', { className: 'v4-meta' },
        h('summary', null, t('基线与版本', 'Baseline and version'), ' · r', snapshot.revision),
        t('基线 ', 'Baseline '), run.baseline, h('br'),
        t('读取时版本 ', 'Last read version '), snapshot.head),
      run.criteria.map(item => h('article', { key: item.id, className: 'v4-card' },
        h('strong', null, item.id + ' · ' + item.text),
        item.acceptance && h('div',null,describe({plan:item.acceptance}), ' · ',item.needs.map(t.term).join(' / '),
          ' · ',item.acceptance.checks.join(', ')),
        h('div', null, [stale ? t('待核对', 'Unverified') : t.term(item.status), item.actor, item.note].filter(Boolean).join(' · ')),
        item.dependsOn?.length > 0 && h('div', null, t('依赖 ', 'Depends on '), item.dependsOn.join(', ')),
        run.scope !== 'stage' && item.missing.length > 0 && h('div', null, t('缺少 ', 'Missing ') + item.missing.map(key => key === 'counter' ? t('登记并实测反例', 'Define and verify a counterexample') : t.term(key)).join(' · ')),
        item.evidence?.map((entry, i) => report(t, entry, i)))),
      h('details', null,
        h('summary', null, t('运行历史', 'Run history') + ' (' + run.events.length + ')'),
        [...run.events].reverse().map(entry => report(t, entry, entry.revision))))
  }
  return function FactoryView({ port, host, active, buildId, selection, language = 'zh' }) {
    const t = wording(language)
    const [snapshot, setSnapshot] = React.useState(null)
    const [map, setMap] = React.useState(null)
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
    const [checked, setChecked] = React.useState(null)
    const needsCheck = Boolean(run)
    React.useEffect(() => {
      if (!needsCheck || !active || stale || mismatch || paused || run.status==='accepted') return
      let disposed = false
      setChecked(null)
      if (!run.runId) {
        setChecked({run,error:t('缺少运行身份，请刷新核实。','Missing run identity. Refresh to verify.')})
        return
      }
      port.read(run.map).then(next=>{
        if (disposed) return
        const currentRun=checkSnapshot(next).runs.find(r=>r.runId===run.runId)
        if (!currentRun || currentRun.paused || next.revision!==snapshot.revision || next.head!==snapshot.head)
          throw Error('运行已变化，请刷新核对。')
        setChecked({run})
      }).catch(error=>{ if (!disposed) setChecked({run,error:String(error.message || error)}) })
      return ()=>{disposed=true}
    },[run,port,active,stale,mismatch,paused,needsCheck,snapshot])
    const verified = !needsCheck || (active && !stale && checked?.run===run && !checked?.error)
    let prompt, unavailable
    if (run) {
      unavailable = planProblem(run) || (run.head && run.head !== snapshot.head ? t('版本已变化，请重新核对计划。','Version changed. Recheck the plan.') : '')
      if (!verified && !paused && run.status!=='accepted') unavailable = checked?.run===run && checked.error || t('正在核对工单及计划…','Checking issue and plan…')
      try { if (verified) prompt = factoryPrompt(snapshot, run, { host, language }) }
      catch (err) { unavailable = err.message }
    }
    const mayDraft = Boolean(prompt && !stale)
    const canPrefill = verified && port.canPrefill !== false && typeof port.prefill === 'function' && !paused && !stale
    React.useLayoutEffect(() => {
      current.current = { active, snapshot, map }
      return () => { current.current = null }
    }, [active, snapshot, map])
    React.useLayoutEffect(() => {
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
    }, [active, port, snapshot, stale, language])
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
        const identity = port.captureTarget?.()
        const latest = checkSnapshot(await port.read(run.map))
        verify()
        if (latest.revision !== snapshot.revision || latest.head !== snapshot.head || paused ||
          !latest.runs.some(item => item.map === run.map && !item.paused)) {
          throw new Error(t('运行已变化或暂停。', 'Run changed or is paused.'))
        }
        const result = await port.prefill(text, identity)
        verify()
        setNotice(draftReceipt(result, t))
        return result
      })
    }
    if (snapshot?.workerId) return h('section', {className:'msd-v4 v4-stack'},
      h('strong',null,t('隔离工作树','Linked worktree')),
      h('p',null,t('请在主工作树管理运行。此处仅可通过 CLI 回报主工作树已授权的验收项。','Manage runs in the main worktree. Only assigned progress reports are allowed here.')),
      h('code',null,snapshot.workerId))
    return h('section', {
      className: 'msd-v4 v4-stack',
      ref: panel,
      'data-factory-observations': active && !busy && !stale && !error && !paused &&
        capture?.snapshot === snapshot && capture.map === map && capture.host === host && capture.buildId === buildId
        ? JSON.stringify(capture.rows) : undefined,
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
      contextStatus(h, t, language, snapshot?.contextPressure),
      error && h('div', { role: 'alert' }, error),
      busy && h('div', { role: 'status' }, t('正在核对项目记录…', 'Checking project records…')),
      notice && h('div', { role: 'status' }, notice),
      snapshot && snapshot.runs.length > 0 && h('select', {
        'aria-label': t('选择运行', 'Select run'), value: run?.map || '', disabled: busy,
        onChange: e => { setMap(e.target.value); setNotice('') },
      }, snapshot.runs.map(item => h('option', { key: item.map, value: item.map }, '#' + item.map + ' · ' + item.title)),
      h('option', { value: '' }, t('＋ 新建运行', '+ New run'))),
      snapshot && !run && h(Preparation, {
        t, save, disabled, key: draft?.map || '', selection: draft, drafts, snapshot,
      }),
      mismatch && h('div',{role:'alert'},t('工单类型或所属地图已变化，请重新核对。','Issue type or parent changed. Review required.')),
      run && !mismatch && h('section', { className: 'v4-stack' },
        h('strong', null, '#' + run.map + ' · ' + run.title),
        h('div', null, [stale ? t('待核对', 'Unverified') : t.term(run.status), ...[run.strategy, run.mode, run.scope].map(t.term)].join(' · ')),
        run.scope === 'stage' && !paused && !stale && h(ConfirmWorkflow, {
          key: [run.map, snapshot.revision, snapshot.head].join('/'), t, run, snapshot, save, disabled,
        }),
        !stale && h(Progress, { t, run, language }),
        h(Adoptions, { t, snapshot, run, disabled, stale,
          control: (source, entry) => handled(writeTo({ op:'record', section:'retro', entry }, source)) }),
        unavailable && h('div', { role: !verified && !checked?.error ? 'status' : 'alert' }, unavailable),
        mayDraft && !canPrefill &&
          h('div', { className: 'v4-meta' }, t('草稿接口不可用，可在下方查看并手动复制。', 'Draft transport unavailable. Preview and copy the text below.')),
        mayDraft && h('details', null,
          h('summary', null, t('预览接续草稿', 'Preview continuation draft')),
          h('textarea', { 'aria-label': t('接续草稿', 'Continuation draft'), value: prompt, readOnly: true, rows: 8 })),
        h('div', { className: 'v4-row' },
          h('button', { type: 'button', className: 'v4-primary', disabled: disabled || !mayDraft || !canPrefill,
            onClick: () => handled(prefill(prompt)) }, t('填入当前聊天', 'Fill current chat')),
          h('button', { type: 'button', disabled: disabled || run.status === 'accepted',
            onClick: () => save({ op: paused ? 'resume' : 'pause', map: run.map }) }, t.term(paused ? 'resume' : 'pause'))),
        h('div', { className: 'v4-meta' }, t('只追加草稿，不发送。暂停会记录在项目中，执行者下次检查时生效。', 'Appends a draft without sending. Pause takes effect when the executor checks status.')),
        h(RunSections, { key: run.map, t, run, snapshot:verified ? snapshot : {...snapshot,draftBlocked:true}, host, language, active, stale, write, prefill, canPrefill })))
  }
}
