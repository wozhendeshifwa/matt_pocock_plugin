// Bind edits on first input. Unrelated records do not change the workspace
// or the applicable criteria, so they should not interrupt editing.
// Use true for a prefilled form, or restore the base saved with a cached draft.
export function useDraftVersion(React, snapshot, run, criterion, initial = null) {
  function current() {
    const revision = run?.events?.findLast(e => e.op === 'revise' &&
      (!criterion || e.affected.includes(criterion.id)))?.revision ?? 0
    return { head: snapshot.head, revision, goal: criterion?.text }
  }
  const now = current()
  const [base, setBase] = React.useState(initial === true ? now : initial || null)
  const changed = !!base && (base.head !== now.head || base.revision !== now.revision || base.goal !== now.goal)
  return {
    base, changed, head: base ? base.head : now.head,
    touch() { if (!base) setBase(now) },
    clear() { setBase(null) },
    warning(t, label, disabled, onConfirm) {
      if (!changed) return null
      const h = React.createElement
      const describe = ({ head, revision, goal }) => [head, run && 'r' + revision, goal].filter(Boolean).join(' · ')
      return h('div', { className: 'v4-stack', role: 'alert' },
        t('版本或验收条件已变化。请先核对保留的内容。', 'Version or criteria changed. Recheck the retained edits first.'),
        h('div', { className: 'v4-meta' }, describe(base), ' → ', describe(now)),
        h('button', { type: 'button', disabled, onClick: () => { setBase(now); onConfirm?.() } }, label))
    },
  }
}
