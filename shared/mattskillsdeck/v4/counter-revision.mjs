import {editPlan,describe} from './acceptance-plan.mjs'
import { criterionDefinition, revisionImpact } from './run.mjs'

export function createRevisionEditor(React) {
  const h = React.createElement
  const { useState } = React
  const button = (label, onClick, disabled) => h('button', { type: 'button', onClick, disabled }, label)

  function Impact({ changes, t }) {
    const kinds = {
      test: t('测试', 'Tests'), spec: t('规格审查', 'Specification review'), quality: t('质量审查', 'Quality review'),
      codex: 'Codex', dsh: 'DSH',
    }
    const summary = item => item.text + describe(item) + t(' · 依赖 ', ' · Depends on ') +
      (item.dependsOn.join(', ') || t('无', 'none')) + ' · ' + item.needs.map(k => kinds[k]).join(', ')
    const label = t('重验清单', 'Recheck list')
    return h('section', { className: 'v4-stack', 'aria-label': label },
      h('strong', null, label, ' · ', changes.length),
      changes.map(({ id, direct, before, after, counters, edits }) => h('div', { key: id, className: 'v4-stack v4-report' },
        h('strong', null, !after ? t('移除', 'Removed') : !before ? t('新增', 'Added') :
          direct ? t('直接变更', 'Direct change') : t('连带重验', 'Dependent'), ' · ', id),
        direct && before && h('div', { className: 'v4-meta' }, t('原条件 · ', 'Before · '), summary(before)),
        after && h('div', null, t('重验 · ', 'Recheck · '), summary(after)),
        edits.map(edit => h('div', { key: edit.caseId, className: 'v4-report' },
          h('strong', null, t('修订反例 · ', 'Revised check · '), edit.caseId),
          h('div', null, t('原输入与预期 · ', 'Previous input and expectation · '), edit.before.input, ' → ', edit.before.expected),
          h('div', null, t('新输入与预期 · ', 'New input and expectation · '), edit.after.input, ' → ', edit.after.expected),
          h('div', null, t('保留失败状态与已用自动返工次数 · ', 'Failures and repair count retained · '), edit.round))),
        after && counters.length > 0 && h('div', null, t('复测反例 · ', 'Retest · '), counters.join(', ')))),
      h('div', { className: 'v4-meta' }, t('旧证据保留在历史中。确认后仅重置所列条目的验收，不自动执行或解除暂停。',
        'Older reports stay in history. Only listed approvals reset. No work starts or resumes.')))
  }

  return function RevisionEditor({ snapshot, run, current, t, disabled, save }) {
    const [base, setBase] = useState(null)
    const [criteria, setCriteria] = useState([])
    const [counterChanges, setCounterChanges] = useState([])
    const [selected, select] = useState(null)
    const [preview, show] = useState(null)
    const [error, setError] = useState('')
    function edit() {
      setBase({ projectId: snapshot.projectId, revision: snapshot.revision, head: snapshot.head, map: run.map })
      setCriteria(run.criteria.map(criterionDefinition))
      setCounterChanges([])
      select(current)
      show(null)
      setError('')
    }
    if (!base) return button(t('调整验收条件', 'Edit criteria'), edit, disabled)
    const changed = base.projectId !== snapshot.projectId || base.map !== run.map ||
      base.revision !== snapshot.revision || base.head !== snapshot.head
    const locked = disabled || changed
    const item = criteria.find(c => c.id === selected)
    function update(patch) {
      setCriteria(criteria.map(c => c === item ? { ...c, ...patch } : c))
      show(null)
      setError('')
    }
    function counterFields(original) {
      const { caseId, input, expected } = original
      const matches = edit => edit.criterion === item.id && edit.caseId === caseId
      const current = counterChanges.find(matches) ?? { criterion: item.id, caseId, input, expected }
      function change(key, value) {
        const next = { ...current, [key]: value }
        const remaining = counterChanges.filter(edit => !matches(edit))
        if (next.input !== input || next.expected !== expected) remaining.push(next)
        setCounterChanges(remaining)
        show(null)
        setError('')
      }
      const field = (key, label) => h('label', null, label, h('textarea', {
        'aria-label': label + caseId, rows: 2, maxLength: 2000, value: current[key], disabled: locked,
        onChange: event => change(key, event.target.value),
      }))
      return h('details', { key: caseId },
        h('summary', null, t('核对反例 · ', 'Check expectation · '), caseId),
        field('input', t('修订反例输入 ', 'Revised check input ')),
        field('expected', t('修订反例预期 ', 'Revised expectation ')))
    }
    function toggle(field, id, label) {
      const values = item[field]
      const checked = values.includes(id)
      return h('label', { key: id }, h('input', {
        type: 'checkbox', 'aria-label': item.id + ' ' + label, checked, disabled: locked,
        onChange: () => update({ [field]: checked ? values.filter(key => key !== id) : [...values, id] }),
      }), label)
    }
    function inspect() {
      try {
        const changes = revisionImpact(run.criteria, criteria, counterChanges)
        if (!changes.length) throw new Error(t('验收条件未变化。', 'Criteria unchanged.'))
        show({ changes, criteria, counterChanges })
      } catch (err) { setError(err.message) }
    }
    async function confirm() {
      if (locked || !preview) return
      if (await save({ op: 'revise', confirmed: true, criteria: preview.criteria,
        ...(preview.counterChanges.length && { counterChanges: preview.counterChanges }) })) setBase(null)
    }
    const label = t('修订验收条件', 'Revised criterion')
    return h('section', { className: 'v4-card' },
      h('strong', null, t('调整验收条件', 'Edit criteria'), ' · r', base.revision),
      changed && h('div', { role: 'alert' }, t('运行或版本已变化。请保留需要的文字，取消本次编辑后重新预览。',
        'Run or version changed. Copy any text you need, cancel and preview again.')),
      h('select', { 'aria-label': t('选择修订条目', 'Criterion to edit'), disabled, value: item.id, onChange: e => select(e.target.value) },
        criteria.map(c => h('option', { key: c.id, value: c.id }, c.id + ' · ' + c.text))),
      editPlan(h,item,update,locked,t),
      h('label', null, label, h('textarea', {
        'aria-label': label, rows: 3, maxLength: 2000, disabled: locked, value: item.text,
        onChange: e => update({ text: e.target.value }),
      })),
      h('div', { className: 'v4-meta' }, t('保留测试和两项独立审查。指定原生验收宿主。', 'Tests and both independent reviews remain required. Select native hosts.')),
      h('div', { className: 'v4-row' }, toggle('needs', 'codex', 'Codex'), toggle('needs', 'dsh', 'DSH')),
      h('div', { className: 'v4-row' }, criteria.filter(c => c.id !== item.id).map(c =>
        toggle('dependsOn', c.id, t('依赖 ', 'After ') + c.id))),
      run.criteria.find(c => c.id === item.id)?.counters.map(counterFields),
      error && h('div', { role: 'alert' }, error),
      h('div', { className: 'v4-row' },
        button(t('预览影响', 'Preview changes'), inspect, locked),
        button(t('取消修订', 'Cancel edits'), () => setBase(null), disabled)),
      preview && !changed && h(Impact, { changes: preview.changes, t }),
      preview && !changed && button(t('确认修订', 'Confirm revision'), confirm, locked))
  }
}
