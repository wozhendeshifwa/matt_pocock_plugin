import { writeInput, writeOperations } from './write-fields.mjs'
import { createWriteFlow } from './write-flow.mjs'

export function safeFailureKind(error) {
  const message = String(error?.message ?? error ?? '')
  if (/not enabled|not allowed/i.test(message)) return '宿主未开放此工具'
  if (/not ready|MCP_SERVER_STATUS_ERROR/i.test(message)) return 'MCP 服务未就绪'
  if (/permission|denied/i.test(message)) return '宿主权限拒绝'
  if (/timeout|timed out/i.test(message)) return '请求超时'
  return '请检查宿主工具日志'
}

export function mountWritePanel({ app, nextToken, refresh }) {
  const panel = document.querySelector('.write-panel')
  const status = panel.querySelector('.write-status')
  const prerequisites = panel.querySelector('.write-prerequisites')
  const recovery = panel.querySelector('.write-recovery')
  const refreshButton = panel.querySelector('.write-refresh')
  const reconcile = panel.querySelector('.write-reconcile')
  const observed = panel.querySelector('.write-observed')
  const observedUrl = observed.querySelector('input')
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
  let previewFailure = ''
  const flow = createWriteFlow({
    nextToken,
    async callTool(name, args) {
      let result
      try {
        result = await app.callServerTool({ name, arguments: args }, { timeout: name.endsWith('_confirm') ? 60_000 : 12_000 })
      } catch (error) {
        if (name === 'mattskills_app_write_preview') previewFailure = `宿主调用失败：${safeFailureKind(error)}`
        throw error
      }
      if (result?.isError) {
        if (name === 'mattskills_app_write_preview') previewFailure = `服务端拒绝：${safeFailureKind(result.content?.find(item => item.type === 'text')?.text)}`
        throw new Error('Host tool failed')
      }
      return result?.structuredContent
    },
  })

  function setStatus(message) {
    status.textContent = message
  }

  function clearEvidence() {
    evidence.replaceChildren()
  }

  function showEvidence(result) {
    clearEvidence()
    if (result.backupPath) evidence.append(`备份 ${result.backupPath}。`)
    if (Array.isArray(result.completed) && result.completed.length) evidence.append(`已验证步骤 ${result.completed.join('、')}。`)
    if (typeof result.evidence?.url === 'string' && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+(?:#issuecomment-\d+)?$/.test(result.evidence.url)) {
      const link = document.createElement('button')
      link.type = 'button'
      link.textContent = '打开读回的 Issue 或评论'
      link.onclick = () => app.openLink({ url: result.evidence.url })
        .catch(() => { evidence.textContent = result.evidence.url })
      evidence.append(link)
    }
  }

  function updateControls() {
    const unresolved = flow.recovery()
    panel.hidden = !actions.length && !unresolved && prerequisites.hidden
    operation.hidden = !actions.length
    fields.hidden = !actions.length
    preview.hidden = !actions.length
    const retry = operation.value === 'git.retryPush' && flow.recovery()?.here && flow.recovery()?.operation === 'git.push'
    preview.disabled = busy || (!flow.canPreview() && !retry)
    recovery.hidden = !unresolved
    refreshButton.hidden = !unresolved?.here || !context?.kind
    refreshButton.disabled = busy
    observed.hidden = !unresolved?.here || !/^(issue|map)\./.test(unresolved.operation)
    reconcile.hidden = !unresolved?.here
    reconcile.disabled = busy
    acknowledge.hidden = !unresolved?.here || !unresolved.manual
    panel.querySelector('.write-recovery-message').textContent = unresolved?.here
      ? `结果待核对。请检查「${unresolved.target}」的实际状态，再确认是否需要重试。`
      : '另一项目或会话仍有结果待核对。请回到原会话查看。'
  }

  function cancelPreview() {
    clearTimeout(expiryTimer)
    flow.invalidate()
    if (dialog.open) dialog.close()
  }

  function options(select, entries) {
    select.replaceChildren(...entries.map(({ value, label, disabled }) => {
      const option = document.createElement('option')
      option.value = value
      option.textContent = label
      option.disabled = Boolean(disabled)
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
        : document.createElement(['area', 'json', 'lines', 'number-lines'].includes(field.type) ? 'textarea' : 'input')
      if (field.type === 'number') control.inputMode = 'numeric'
      if (field.choices) options(control, field.choices.map(value => ({ value, label: field.choiceLabels?.[value] ?? (value || '请选择') })))
      if (field.type === 'json') control.value = JSON.stringify(field.initial ?? {}, null, 2)
      else if (field.name === 'priorOperationId' && flow.recovery()?.here) control.value = flow.recovery().operationId ?? ''
      else if (field.initial !== undefined) control.value = field.initial
      control.dataset.name = field.name
      control.addEventListener('input', cancelPreview)
      label.append(control)
      fields.append(label)
      controls.push(control)
    }
  }

  preview.onclick = async () => {
    const action = actions.find(item => item.id === operation.value)
    if (!action || action.disabled || (!flow.canPreview() && action.id !== 'git.retryPush')) return
    const scope = context
    let input
    try {
      input = writeInput(action, Object.fromEntries(controls.map(control => [control.dataset.name, control.value])))
    } catch (error) {
      setStatus(error.message)
      return
    }
    busy = true
    previewFailure = ''
    setStatus('正在准备写入预览…')
    clearEvidence()
    updateControls()
    const result = await flow.preview({ operation: action.id, input })
    busy = false
    updateControls()
    if (context !== scope || result.status === 'stale') return
    if (result.status === 'blocked') {
      setStatus('先前的写入仍待核对。请查询实际结果。')
      showEvidence(result)
      return
    }
    if (result.status === 'blocked-elsewhere') {
      setStatus('原会话有同一操作待核对。请返回原会话查看。')
      return
    }
    if (result.status !== 'preview') {
      setStatus(`未能生成预览。${previewFailure || '请核对输入、项目绑定及宿主写入能力。'}`)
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
    updateControls()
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
      showEvidence(result)
    } else if (result.status === 'partial') {
      setStatus('部分步骤已完成。请核对已完成的步骤和剩余工作，再创建新预览。')
      showEvidence(result)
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
  reconcile.onclick = async () => {
    if (busy || !flow.recovery()?.here) return
    const scope = context
    const suppliedUrl = observed.hidden ? undefined : observedUrl.value.trim()
    if (suppliedUrl && !observedUrl.checkValidity()) {
      observedUrl.reportValidity()
      return
    }
    setStatus('正在只读核对写入结果…')
    busy = true
    updateControls()
    const result = await flow.reconcile(suppliedUrl)
    busy = false
    updateControls()
    if (context !== scope || result.status === 'stale') return
    if (result.status === 'verified') {
      setStatus(`服务端已读回并验证「${result.target}」。`)
      showEvidence(result)
    } else if (result.status === 'no-record') {
      setStatus('服务端未找到待核对记录。请检查实际对象后再解除当前面板的重试锁。')
    } else if (result.status === 'partial' || result.status === 'unknown') {
      setStatus(result.status === 'partial' ? '部分步骤已完成。其余结果仍待核对。' : '服务端无法确认结果。重复写入仍锁定。')
      showEvidence(result)
    } else if (result.status === 'blocked-elsewhere') {
      setStatus('原会话有同一操作待核对。请返回原会话查看。')
    } else {
      setStatus('核对暂不可用。请重试核对或重新绑定原项目。')
    }
    status.focus()
  }
  acknowledge.onclick = () => {
    if (busy || !flow.recovery()?.manual) return
    flow.acknowledgeRecovery()
    setStatus('已解除待核对状态。再次执行需要重新预览和确认。')
    updateControls()
  }

  return {
    setView(scope, kind, extra = {}, data = {}) {
      cancelPreview()
      context = scope ? { ...scope, kind, extra } : null
      flow.invalidate(context)
      observedUrl.value = ''
      actions = kind ? writeOperations(kind, data) : []
      prerequisites.hidden = kind !== 'git'
      prerequisites.textContent = data.parentRepository ? '此工作区位于另一仓库内。请在仓库根目录打开项目。'
        : data.initialized === false ? '请先预览并确认初始化当前工作区。首次发布还需要本地提交。'
        : data.headExists === false ? '当前仓库还没有提交。请先暂存文件并创建本地提交。'
        : '首次发布需要现有 Git 仓库和本地提交。请依次创建 GitHub 仓库、设置 origin 并推送，每步单独确认。'
      options(operation, actions.map(action => ({ value: action.id, label: action.label, disabled: action.disabled })))
      changeAction()
      setStatus('')
      clearEvidence()
      updateControls()
    },
  }
}
