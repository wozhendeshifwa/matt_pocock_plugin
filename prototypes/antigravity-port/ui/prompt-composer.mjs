import { createPromptSender, sameBinding } from './prompt-send.mjs'

const statusText = {
  expired: '预览已过期。请重新检查目标和文本。',
  changed: '发送确认已失效。请重新检查目标和文本。',
  unverified: '无法验证发送目标。请重新绑定会话，或手动复制提示词。',
  rejected: '宿主拒绝了发送请求。提示词已保留，可手动复制。',
  unknown: '送达结果暂不明确。请先核对目标会话中的消息，再决定是否重新发送。',
}

export function mountPromptComposer({ app, verifyBinding, onNewConversation, onUnverified }) {
  const editor = document.querySelector('.prompt-editor')
  const input = editor.querySelector('textarea')
  const target = editor.querySelector('select')
  const source = editor.querySelector('.prompt-source')
  const preview = editor.querySelector('.prompt-preview')
  const copy = editor.querySelector('.prompt-copy')
  const acknowledge = editor.querySelector('.prompt-acknowledge')
  const status = editor.querySelector('.prompt-status')
  const confirmation = editor.querySelector('dialog')
  const destination = confirmation.querySelector('.prompt-destination')
  const text = confirmation.querySelector('pre')
  const confirm = confirmation.querySelector('.prompt-confirm')
  const cancel = confirmation.querySelector('.prompt-cancel')
  let binding
  let origin
  let sourceKey
  let busy = false
  let awaitingReview = false

  function hostSupportsText() {
    return Boolean(app.getHostCapabilities()?.message?.text)
  }

  const sender = createPromptSender({
    verifyBinding,
    canSendText: hostSupportsText,
    sendMessage: params => app.sendMessage(params, { timeout: 12_000 }),
  })

  function updateControls() {
    preview.disabled = !sender.canPreview()
    target.disabled = !sameBinding(origin, binding) || !hostSupportsText() || busy
    input.readOnly = busy
    acknowledge.hidden = !awaitingReview
    copy.disabled = !input.value.trim()
  }

  function updateBinding() {
    sender.setBinding(sameBinding(origin, binding) ? binding : null)
    if (confirmation.open) confirmation.close()
    updateControls()
  }

  function updateDraft() {
    sender.edit({ text: input.value, target: target.value })
    updateControls()
  }

  input.oninput = updateDraft
  target.onchange = updateDraft
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(input.value)
      if (!busy && !awaitingReview) status.textContent = '提示词已复制。'
    } catch {
      input.focus()
      input.select()
      if (!busy && !awaitingReview) status.textContent = '提示词已选中。请使用系统复制快捷键。'
    }
  }
  preview.onclick = () => {
    const plan = sender.preview()
    if (!plan) return
    const targetLabel = plan.target === 'new' ? '同一项目的新会话' : '当前会话'
    destination.textContent = `项目 ${plan.projectId} · ${plan.workspace} · ${targetLabel} · 来源会话 ${plan.conversationId}`
    text.textContent = plan.text
    confirmation.showModal()
    cancel.focus()
  }

  function cancelPreview() {
    sender.cancel()
    confirmation.close()
    preview.focus()
  }

  cancel.onclick = cancelPreview
  confirmation.oncancel = event => {
    event.preventDefault()
    cancelPreview()
  }
  confirm.onclick = async () => {
    if (busy || !confirmation.open) return
    const sendingToNew = target.value === 'new'
    const sendOrigin = origin
    busy = true
    confirmation.close()
    status.textContent = '正在核对绑定与发送结果…'
    const resultPending = sender.confirm()
    updateControls()
    const result = await resultPending
    busy = false
    switch (result.status) {
      case 'sent':
        sourceKey = undefined
        input.value = ''
        updateDraft()
        if (result.needsBootstrap) {
          onNewConversation(sendOrigin)
          status.textContent = `宿主确认已发送。新会话 ${result.conversationId} 需要重新绑定后才能访问项目。`
        } else {
          status.textContent = `宿主确认已发送到会话 ${result.conversationId}。`
        }
        break
      case 'unverified':
        onUnverified(sendOrigin)
        status.textContent = statusText.unverified
        break
      case 'unknown':
        awaitingReview = true
        if (sendingToNew) onUnverified(sendOrigin)
        status.textContent = statusText.unknown
        break
      default:
        status.textContent = statusText[result.status] ?? statusText.changed
    }
    updateControls()
    status.focus()
  }
  acknowledge.onclick = () => {
    awaitingReview = false
    sender.acknowledgeUnknown()
    status.textContent = '请核对保留的文本。再次发送仍需要重新预览并确认。'
    updateControls()
    input.focus()
  }

  return {
    setBinding(value) {
      binding = value
      updateBinding()
      if (!editor.hidden && input.value.trim() && !busy && !awaitingReview && !sameBinding(origin, binding)) {
        status.textContent = '当前无法验证原会话。可手动复制保留的提示词。'
      }
    },
    cancelPreview() {
      sender.cancel()
      if (confirmation.open) confirmation.close()
    },
    open({ key, label, prompt }) {
      if (busy || awaitingReview) {
        status.focus()
        return
      }
      if (key !== sourceKey || !sameBinding(origin, binding)) {
        origin = binding
        sourceKey = key
        input.value = prompt
        target.value = 'current'
      }
      source.textContent = label
      status.textContent = hostSupportsText() ? '发送前可以编辑文本和核对目标。' : '宿主未提供消息能力。可手动复制提示词。'
      editor.hidden = false
      updateBinding()
      updateDraft()
      input.focus()
    },
  }
}
