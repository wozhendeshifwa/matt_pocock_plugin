export function draftReceipt(result, t) {
  if (result?.status === 'filled') return t('已填入草稿，未发送。', 'Draft filled. Not sent.')
  if (result?.status === 'requested') return t('已请求填入，未发送。请核对聊天输入框。', 'Draft requested. Not sent. Check the composer.')
  throw new Error(t('无法确认是否填入，请检查输入框。', 'Draft result unknown. Check the composer.'))
}

export function createSelect(React) {
  const h = React.createElement
  return function select(label, value, set, choices, disabled) {
    return h('label', null, label, h('select', {
      'aria-label': label, value, disabled, onChange: e => set(e.target.value),
    }, choices.map(([id, name]) => h('option', { key: id, value: id }, name))))
  }
}

export function useViewAction(React, unavailable) {
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState('')
  const disabled = pending || unavailable
  async function perform(task) {
    if (disabled) return
    setError('')
    setPending(true)
    try { await task() }
    catch (err) { setError(err.message || String(err)) }
    finally { setPending(false) }
  }
  return { disabled, pending, error, clearError: () => setError(''), perform }
}
