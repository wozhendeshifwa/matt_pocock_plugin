import { writeInput, writeOperations } from './write-fields.mjs'
import { createWriteFlow } from './write-flow.mjs'

export function mountWritePanel({ app, nextToken, refresh }) {
  const panel = document.querySelector('.write-panel')
  const status = panel.querySelector('.write-status')
  const recovery = panel.querySelector('.write-recovery')
  const refreshButton = panel.querySelector('.write-refresh')
  const acknowledge = panel.querySelector('.write-acknowledge')
  const fields = panel.querySelector('.write-fields')
  const operation = panel.querySelector('select')
  const preview = panel.querySelector('.write-preview')
  const dialog = panel.querySelector('dialog')
  const target = dialog.querySelector('.write-target')
  const changes = dialog.querySelector('pre')
  const destructive = dialog.querySelector('.write-destructive')
  const cancel = dialog.querySelector('.write-cancel')
  const confirm = dialog.querySelector('.write-confirm')
  const evidence = panel.querySelector('.write-evidence')
  let context = null
  let actions = []
  let controls = []
  let busy = false
  let expiryTimer
  const flow = createWriteFlow({
    nextToken,
    async callTool(name, args) {
      const result = await app.callServerTool({ name, arguments: args }, { timeout: name.endsWith('_confirm') ? 60_000 : 12_000 })
      if (result?.isError) throw new Error('Host tool failed')
      return result?.structuredContent
    },
  })

  function setStatus(message) {
    status.textContent = message
  }

  function clearEvidence() {
    evidence.replaceChildren()
  }

  function updateControls() {
    const unresolved = flow.recovery()
    panel.hidden = !actions.length && !unresolved
    operation.hidden = !actions.length
    fields.hidden = !actions.length
    preview.hidden = !actions.length
    preview.disabled = busy || !flow.canPreview()
    recovery.hidden = !unresolved
    refreshButton.hidden = !unresolved?.here || !context?.kind
    acknowledge.hidden = !unresolved?.here
    panel.querySelector('.write-recovery-message').textContent = unresolved?.here
      ? `结果待核对。请检查「${unresolved.target}」的实际状态，再确认是否需要重试。`
      : '另一项目仍有结果待核对。请回到原项目查看。'
  }

  function cancelPreview() {
    clearTimeout(expiryTimer)
    flow.invalidate()
    if (dialog.open) dialog.close()
  }

  function options(select, entries) {
    select.replaceChildren(...entries.map(({ value, label }) => {
      const option = document.createElement('option')
      option.value = value
      option.textContent = label
      return option
    }))
  }

  function changeAction() {
    cancelPreview()
    controls = []
    fields.replaceChildren()
    const current = actions.find(action => action.id === operation.value)
    if (!current) return
    for (const field of current.fields) {
      const label = document.createElement('label')
      label.textContent = field.label
      const control = field.choices ? document.createElement('select')
        : document.createElement(['area', 'json', 'lines'].includes(field.type) ? 'textarea' : 'input')
      if (field.type === 'number') control.inputMode = 'numeric'
      if (field.choices) options(control, field.choices.map(value => ({ value, label: value })))
      if (field.type === 'json') control.value = JSON.stringify(field.initial ?? {}, null, 2)
      control.dataset.name = field.name
      control.addEventListener('input', cancelPreview)
      label.append(control)
      fields.append(label)
      controls.push(control)
    }
  }

  preview.onclick = async () => {
    const action = actions.find(item => item.id === operation.value)
    if (!action || !flow.canPreview()) return
    const scope = context
    let input
    try {
      input = writeInput(action, Object.fromEntries(controls.map(control => [control.dataset.name, control.value])))
    } catch (error) {
      setStatus(error.message)
      return
    }
    busy = true
    setStatus('正在准备写入预览…')
    clearEvidence()
    updateControls()
    const result = await flow.preview({ operation: action.id, input })
    busy = false
    updateControls()
    if (context !== scope || result.status === 'stale') return
    if (result.status !== 'preview') {
      setStatus('未能生成预览。请核对输入、项目绑定及宿主写入能力。')
      return
    }
    setStatus('')
    target.textContent = `${action.label} · ${result.target}`
    changes.textContent = JSON.stringify(result.changes, null, 2)
    destructive.hidden = !result.destructive
    dialog.showModal()
    cancel.focus()
    expiryTimer = setTimeout(() => {
      cancelPreview()
      setStatus('预览已过期。请重新预览并确认。')
      status.focus()
    }, Math.max(0, Math.min(result.expiresAt - Date.now(), 2_147_483_647)))
  }

  function cancelDialog() {
    cancelPreview()
    setStatus('已取消。编辑内容已保留。')
    preview.focus()
  }

  cancel.onclick = cancelDialog
  dialog.oncancel = event => {
    event.preventDefault()
    cancelDialog()
  }
  operation.onchange = () => {
    changeAction()
    setStatus('')
    clearEvidence()
  }

  confirm.onclick = async () => {
    if (busy || !dialog.open) return
    clearTimeout(expiryTimer)
    dialog.close()
    busy = true
    setStatus('正在提交并核对结果…')
    const resultPending = flow.confirm()
    updateControls()
    const result = await resultPending
    busy = false
    updateControls()
    if (result.context && result.context !== context) return
    if (result.status === 'verified') {
      setStatus(`服务端已读回并验证「${result.target}」。`)
      if (result.backupPath) evidence.textContent = `备份：${result.backupPath}`
      if (typeof result.evidence?.url === 'string' && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+(?:#issuecomment-\d+)?$/.test(result.evidence.url)) {
        const link = document.createElement('button')
        link.type = 'button'
        link.textContent = '打开读回的 Issue 或评论'
        link.onclick = () => app.openLink({ url: result.evidence.url })
          .catch(() => { evidence.textContent = result.evidence.url })
        evidence.append(link)
      }
    } else if (result.status === 'unknown') {
      setStatus('写入结果未知。重复写入已锁定。')
    } else if (result.status === 'failed') {
      setStatus('写入被拒绝。请重新检查目标并生成预览。')
    } else {
      setStatus('预览已失效。请重新预览并确认。')
    }
    status.focus()
  }

  refreshButton.onclick = async () => {
    if (!context || !flow.recovery()?.here) return
    refreshButton.disabled = true
    const refreshed = await refresh(context.kind, context.extra)
    refreshButton.disabled = false
    if (refreshed && flow.recovery()?.here) {
      setStatus('已刷新视图。请核对实际状态或审计记录，确认后才可重新预览。')
    }
  }
  acknowledge.onclick = () => {
    flow.acknowledgeRecovery()
    setStatus('已解除待核对状态。再次执行需要重新预览和确认。')
    updateControls()
  }

  return {
    setView(scope, kind, extra = {}, data = {}) {
      cancelPreview()
      context = scope ? { ...scope, kind, extra } : null
      flow.invalidate(context)
      actions = kind ? writeOperations(kind, data) : []
      options(operation, actions.map(action => ({ value: action.id, label: action.label })))
      changeAction()
      setStatus('')
      clearEvidence()
      updateControls()
    },
  }
}
