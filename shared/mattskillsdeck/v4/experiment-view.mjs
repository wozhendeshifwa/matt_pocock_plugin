import { createSelect, useViewAction } from './view-actions.mjs'
import { useDraftVersion } from './draft-version.mjs'
import { compareExperiments, experimentDraft, trialIssues, validPlan } from './experiment.mjs'

export function createExperimentView(React) {
  const { createElement: h, useState } = React
  const note = (...text) => h('div', { className: 'v4-meta' }, ...text)
  const button = (label, onClick, disabled, primary) => h('button', {
    type: 'button', disabled, onClick, className: primary ? 'v4-primary' : undefined,
  }, label)
  function input(label, value, set, attrs = {}) {
    return h('label', null, label, h(attrs.rows ? 'textarea' : 'input', {
      ...attrs, 'aria-label': label, value, onChange: e => set(e.target.value),
    }))
  }
  const select = createSelect(React)

  function controls(t, fields, update, readOnly = false) {
    return h('div', { className: 'v4-stack' },
      input(t('统一基线', 'Baseline'), fields.baseline, v => update('baseline', v), { readOnly, maxLength: 256 }),
      input(t('试验条件', 'Conditions'), fields.conditions, v => update('conditions', v), {
        readOnly, maxLength: 2048, rows: 3, placeholder: t('环境、数据、用例、测量方法和判定标准', 'Environment, data, cases, method and checks'),
      }),
      input(t('主要指标', 'Primary metric'), fields.metric, v => update('metric', v), { readOnly, maxLength: 120 }),
      input(t('单位', 'Unit'), fields.unit, v => update('unit', v), { readOnly, maxLength: 32 }),
      select(t('指标方向', 'Direction'), fields.direction, v => update('direction', v),
        [['min', t('越小越好', 'Lower is better')], ['max', t('越大越好', 'Higher is better')]], readOnly))
  }

  function PlanForm({ t, run, snapshot, save, disabled }) {
    const candidate = () => ({ name: '', isolation: '' })
    const [form, set] = useState({
      criterion: run.criteria[0].id, baseline: snapshot.head, conditions: '', metric: t('耗时', 'Duration'),
      unit: 'ms', direction: 'min', repeats: '3', candidates: [candidate(), candidate()],
    })
    const update = (field, value) => set({ ...form, [field]: value })
    const item = run.criteria.find(c => c.id === form.criterion)
    const version = useDraftVersion(React, snapshot, run, item, true)
    const edit = (index, field, value) => update('candidates',
      form.candidates.map((item, i) => i === index ? { ...item, [field]: value } : item))
    function submit() {
      const goal = item?.text
      const entry = { ...form, type: 'plan', goal, repeats: Number(form.repeats) }
      if (!validPlan(entry)) throw new Error(t(
        '请填写目标和试验条件，设置 2–50 轮。候选名称和隔离标识各自不能重复。',
        'Complete the goal and conditions. Use 2–50 trials and unique names and isolation IDs.'))
      return { entry }
    }
    return h('div', { className: 'v4-card' },
      h('strong', null, t('新建对照试验', 'New experiment')),
      select(t('验收目标', 'Criterion'), item?.id ?? '', value => update('criterion', value),
        [...(!item ? [['', t('目标已移除，请重新选择。', 'Target removed. Choose another criterion.')]] : []),
          ...run.criteria.map(item => [item.id, item.id + ' · ' + item.text])], disabled),
      controls(t, form, update, disabled),
      input(t('每个候选的轮次', 'Trials per candidate'), form.repeats, value => update('repeats', value),
        { readOnly: disabled, type: 'number', min: 2, max: 50 }),
      note(t('各用一个独立工作区或环境。填写隔离标识只登记计划，不创建工作区。',
        'Use separate workspaces or environments. Isolation IDs describe the plan. No workspace is created.')),
      form.candidates.map((item, i) => h('div', { key: i, className: 'v4-stack' },
        input(t('候选 ', 'Candidate ') + (i + 1), item.name, v => edit(i, 'name', v), { readOnly: disabled, maxLength: 120 }),
        input(t('隔离标识 ', 'Isolation ID ') + (i + 1), item.isolation, v => edit(i, 'isolation', v), { readOnly: disabled, maxLength: 120 }))),
      h('div', { className: 'v4-row' },
        button(t('添加候选', 'Add candidate'), () => update('candidates', [...form.candidates, candidate()]),
          disabled || form.candidates.length >= 12),
        form.candidates.length > 2 && button(t('移除末项', 'Remove last'),
          () => update('candidates', form.candidates.slice(0, -1)), disabled)),
      version.warning(t, t('已按当前版本重新核对试验计划', 'Rechecked plan against current version'), disabled || !item),
      button(t('保存试验计划', 'Save plan'), () => save(submit), disabled || !item || version.changed, true))
  }

  const reasons = {
    failed: ['正确性或回归失败', 'Correctness or regression failure'], result: ['正确性未知', 'Correctness unknown'],
    missing: ['轮次未齐', 'Trials missing'], attempt: ['重复或无效轮次', 'Duplicate or invalid attempt'],
    actor: ['缺执行者', 'Missing actor'], proof: ['缺可核对证据', 'Missing evidence'], tradeoffs: ['缺取舍', 'Missing tradeoffs'],
    source: ['候选版本缺失或不一致', 'Missing or mixed sources'], version: ['项目版本不一致', 'Different project version'],
    baseline: ['基线不一致', 'Baseline mismatch'], conditions: ['试验条件不一致', 'Conditions differ'],
    metric: ['指标不同', 'Different metric'], unit: ['单位不同', 'Different unit'], direction: ['方向不同', 'Different direction'],
    value: ['缺有效数值', 'Invalid measurement'],
  }

  function verdict(t, report, stale) {
    if (stale) return t('待刷新核实', 'Refresh to verify')
    if (report.stale) return t('版本或目标已变更，仅供回看。', 'Out of date. History only.')
    if (!report.complete) {
      if (report.rows.some(row => row.reasons.includes('missing'))) return t('未完成比较', 'Comparison incomplete')
      return t('无法比较。请核对下列原因，新建试验后复测。', 'Cannot compare. Check the reasons below and start a new experiment.')
    }
    if (!report.winners.length) return t('无可用方案', 'No eligible candidates')
    return (report.winners.length === 1 ? t('推荐 · ', 'Recommended · ') : t('并列 · ', 'Tie · ')) +
      report.winners.join(' / ')
  }

  function Report({ t, report, stale }) {
    const { plan, rows, unmatched } = report
    const { baseline, conditions, criterion, goal, metric, unit, direction, repeats } = plan.entry
    return h('div', { className: 'v4-stack' },
      h('strong', null, verdict(t, report, stale)),
      note(criterion, ' · ', goal),
      note(t('各轮正确性与回归都通过后，再按中位数比较。', 'Compare medians only after every check passes. '),
        metric, ' (', unit, ') · ', direction === 'min' ? t('越小越好', 'Lower is better') : t('越大越好', 'Higher is better')),
      h('details', null,
        h('summary', null, t('基线与试验条件', 'Baseline and conditions')),
        note(baseline), note(conditions), note(plan.requestId, ' · ', plan.head, ' · ', plan.at)),
      unmatched.length > 0 && note(t('轮次早于计划或候选无法关联，请核查 ', 'Earlier or unmatched reports. Check '),
        unmatched.map(item => item.requestId).join(', ')),
      rows.map(row => h('article', { className: 'v4-card', key: row.name },
        h('strong', null, row.name, t(' · 已测 ', ' · Measured '), row.trials.length, '/', repeats,
          t(' · 通过 ', ' · Passed '), row.trials.filter(trial => trial.entry.result === 'pass').length),
        note(row.isolation),
        row.reasons.length ? h('div', null, row.reasons.map(reason => t(...reasons[reason])).join(' · ')) :
          h('div', null, t('全轮通过 · 中位数 ', 'All passed · Median '), row.median, ' ', unit),
        [...new Set(row.trials.map(({ entry }) => entry.tradeoffs).filter(v => typeof v === 'string'))]
          .map((value, i) => h('div', { key: i, className: 'v4-meta' }, t('取舍 ', 'Tradeoffs '), value)),
        row.trials.map(({ entry, requestId, revision, actor, at, head }) => {
          const { attempt, source, result, value, proof, tradeoffs, baseline, conditions, metric, unit, direction } = entry
          return h('details', { key: requestId },
            h('summary', null, 'r', revision, ' · ', t('第 ', 'Trial '), Number.isInteger(attempt) ? attempt : '?',
              ' · ', result === 'pass' ? t('通过', 'Pass') : result === 'fail' ? t('失败', 'Fail') : '?',
              Number.isFinite(value) && typeof unit === 'string' ? ' · ' + value + ' ' + unit : ''),
            note(requestId, ' · ', actor, ' · ', at, ' · ', head),
            h('pre', null, JSON.stringify({ source, result, value, proof, tradeoffs, baseline, conditions, metric, unit, direction }, null, 2)))
        }))))
  }

  function TrialForm({ t, report, save, disabled }) {
    const { plan, rows } = report
    const { baseline, conditions, metric, unit, direction, repeats } = plan.entry
    const available = rows.filter(row => row.reasons.includes('missing'))
    function next(row, saved) {
      const used = new Set(row.trials.map(({ entry }) => entry.attempt))
      if (row.name === saved?.candidate) used.add(saved.attempt)
      let n = 1
      while (used.has(n)) n++
      return n
    }
    function initial(row, saved) {
      return {
        candidate: row.name, attempt: String(next(row, saved)), source: '', actor: '', result: '', value: '',
        proof: '', tradeoffs: '', baseline, conditions, metric, unit, direction, checked: false,
      }
    }
    const [form, set] = useState(() => available.length ? initial(available[0]) : null)
    const [edited, setEdited] = useState(false)
    if (!form || (report.stale && !edited)) return null
    const current = rows.find(row => row.name === form.candidate)
    const recorded = current.trials.some(record => record.entry.attempt === Number(form.attempt))
    const update = (key, value) => set({ ...form, [key]: value })
    const actual = (key, value) => set({ ...form, [key]: value, checked: false })
    const afterSave = ({ entry }) => {
      setEdited(false)
      const row = available.find(item => next(item, entry) <= repeats)
      set(row ? initial(row, entry) : null)
    }
    function submit() {
      const { checked, actor, ...fields } = form
      if (!checked) throw new Error(t('请核对实际条件。', 'Check the actual conditions.'))
      const entry = {
        ...fields, type: 'trial', planId: plan.requestId, attempt: Number(fields.attempt),
        value: fields.value.trim() ? Number(fields.value) : null,
      }
      const problems = trialIssues(plan.entry, [...current.trials, { actor, entry }])
        .filter(issue => !['failed', 'missing', 'baseline', 'conditions', 'metric', 'unit', 'direction'].includes(issue))
      if (problems.length) throw new Error(problems.map(key => t(...reasons[key])).join(' · '))
      return { actor, entry }
    }
    return h('div', { className: 'v4-card', onChange: () => setEdited(true) },
      h('strong', null, report.stale
        ? t('未保存的实测，仅供复制 · ', 'Unsaved trial, copy only · ') + plan.head
        : t('登记实测', 'Record a trial')),
      select(t('实测候选', 'Measured candidate'), form.candidate,
        name => set(initial(rows.find(item => item.name === name))),
        rows.filter(row => available.includes(row) || row === current)
          .map(row => [row.name, row.name + ' · ' + row.isolation]), disabled),
      input(t('轮次', 'Attempt'), form.attempt, v => actual('attempt', v), { readOnly: disabled, type: 'number', min: 1, max: repeats }),
      recorded && note(t('此轮已登记，请核对上方记录。', 'Trial already recorded. Check the report above.')),
      input(t('执行者', 'Actor'), form.actor, v => update('actor', v), { readOnly: disabled, maxLength: 120 }),
      input(t('候选版本', 'Candidate version'), form.source, v => update('source', v), { readOnly: disabled, maxLength: 256 }),
      select(t('正确性与回归', 'Correctness and regression'), form.result, v => update('result', v),
        [['', t('请选择', 'Choose')], ['pass', t('通过', 'Pass')], ['fail', t('失败', 'Fail')]], disabled),
      input(t('实测值', 'Measured value'), form.value, v => update('value', v), { readOnly: disabled, type: 'number', step: 'any' }),
      input(t('证据与观察', 'Evidence and observations'), form.proof, v => update('proof', v),
        { readOnly: disabled, rows: 2, maxLength: 2048, placeholder: t('本轮日志位置与实际结果', 'Trial log and results') }),
      input(t('取舍', 'Tradeoffs'), form.tradeoffs, v => update('tradeoffs', v), {
        readOnly: disabled, rows: 2, maxLength: 2048, placeholder: t('数据一致性、内存、回归风险和维护成本。未测请标明。',
          'Consistency, memory, regression risk and maintenance. Flag unmeasured items.'),
      }),
      h('details', null, h('summary', null, t('本轮实际条件（默认沿用计划）', 'Actual conditions (defaults to plan)')),
        controls(t, form, actual, disabled)),
      note(t('请如实记录偏差。条件不一致的结果只留档，不参与推荐。', 'Report deviations. Mismatches prevent a recommendation.')),
      h('label', null, h('input', { type: 'checkbox', 'aria-label': t('已核对本轮实际条件', 'Conditions checked'),
        checked: form.checked, disabled, onChange: e => update('checked', e.target.checked) }), t('已核对本轮实际条件', 'Conditions checked')),
      button(t('保存本轮实测', 'Save trial'), () => save(submit, afterSave), disabled || recorded, true))
  }

  function Experiments(props) {
    const { language, run, snapshot, active, stale, write } = props
    const t = (zh, en) => language === 'en' ? en : zh
    const reports = React.useMemo(() => compareExperiments(run, snapshot.head).reverse(), [run, snapshot.head])
    // Keep an in-progress form on its original plan when another host appends a record.
    const [chosen, choose] = useState(() => reports[0]?.plan.requestId ?? '')
    const { disabled, pending, error, clearError, perform } = useViewAction(React,
      !active || stale || run.paused || run.status === 'accepted')
    const report = reports.find(item => item.plan.requestId === chosen)
    const needsTrials = report && !report.stale && report.rows.some(row => row.reasons.includes('missing'))
    const planning = run.scope !== 'workflow'
    const parallel = run.strategy === 'parallel'
    const draftLabel = planning ? t('试验规划草稿', 'Experiment plan') :
      parallel ? t('并行试验草稿', 'Experiment draft') : t('试验草稿', 'Experiment draft')
    const actionLabel = planning ? t('填入试验规划草稿', 'Draft experiment plan') :
      parallel ? t('填入并行试验草稿', 'Draft parallel experiment') : t('填入试验草稿', 'Draft experiment')
    let preview, unavailable
    if (needsTrials && !run.paused && run.status !== 'accepted' && !stale) {
      try { preview = experimentDraft(snapshot, run, report.plan, t, props.host) }
      catch (err) { unavailable = err.message }
    }
    function save(submit, onSaved) {
      return perform(async () => {
        const action = submit()
        const next = await write({ op: 'record', section: 'experiment', ...action })
        onSaved?.(action)
        if (action.entry.type === 'plan') {
          const saved = next.runs.find(item => item.map === run.map)?.records
            .find(item => item.revision === snapshot.revision + 1)
          if (saved) choose(saved.requestId)
        }
      })
    }
    return h('div', { className: 'v4-stack', style: { overflowWrap: 'anywhere', minWidth: 0 } },
      planning ? note(t('单阶段只保存试验计划。转入全流程并核对授权后才能实测。',
        'Planning only. Check authorization and confirm the full workflow before running trials.')) : note(t('只记录本地实测。推荐不代替验收，不自动合并或发布。',
        'Local observations only. Recommendations do not certify, merge or publish.')),
      reports.length > 0 && select(t('试验计划', 'Experiment'), report?.plan.requestId ?? '',
        id => { choose(id); clearError() }, [
          ...reports.map(({ plan }) => [plan.requestId, 'r' + plan.revision + ' · ' + plan.entry.goal]),
          ['', t('＋ 新建试验', '+ New experiment')],
        ], pending),
      report ? h('div', { className: 'v4-stack' },
        h(Report, { t, report, stale }),
        unavailable && h('div', { role: 'alert' }, unavailable),
        preview && h('details', null,
          h('summary', null, t('预览', 'Preview ') + draftLabel),
          h('textarea', { 'aria-label': draftLabel, value: preview, rows: 8, readOnly: true })),
        preview && props.canPrefill === false && note(t('草稿接口不可用，请复制预览内容。',
          'Draft transport unavailable. Copy from the preview.')),
        button(actionLabel, () => perform(() => props.prefill(preview)),
          disabled || !preview || props.canPrefill === false),
        !planning && h(TrialForm, { key: report.plan.requestId, t, report, save, disabled: disabled || report.stale }))
        : h(PlanForm, { ...props, t, save, disabled }),
      error && h('div', { role: 'alert' }, error))
  }

  return function ExperimentView(props) {
    return h(Experiments, { ...props, key: JSON.stringify([props.snapshot.projectId, props.run.map]) })
  }
}
