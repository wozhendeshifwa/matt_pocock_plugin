const messageMeta = 'com.google.antigravity/message'
const previewLifetimeMs = 60_000

export function sameBinding(left, right) {
  return Boolean(left?.conversationId && left.projectId && left.workspace &&
    left.conversationId === right?.conversationId &&
    left.projectId === right.projectId &&
    left.workspace === right.workspace)
}

export async function readSendBinding(app, viewToken, requestToken) {
  const response = await app.callServerTool({
    name: 'mattskills_read',
    arguments: { viewToken, requestToken, kind: 'binding' },
  }, { timeout: 8_000 })
  if (response.isError || response.structuredContent?.status !== 'ok') return null
  return response.structuredContent.data
}

export function createPromptSender({ verifyBinding, sendMessage, canSendText, now = Date.now }) {
  let binding
  let draft = { text: '', target: 'current' }
  let plan
  let revision = 0
  let sending = false
  let unknown = false

  function cancel() {
    plan = undefined
    revision++
  }

  function canPreview() {
    return Boolean(!sending && !unknown && sameBinding(binding, binding) && canSendText() &&
      draft.text.trim() && ['current', 'new'].includes(draft.target))
  }

  return {
    setBinding(value) {
      binding = value
      cancel()
    },
    edit(value) {
      draft = { text: value.text, target: value.target }
      cancel()
    },
    cancel,
    acknowledgeUnknown() {
      unknown = false
    },
    canPreview,
    preview() {
      if (!canPreview()) return null
      const details = {
        conversationId: binding.conversationId,
        projectId: binding.projectId,
        workspace: binding.workspace,
        ...draft,
      }
      plan = { details, revision, expiresAt: now() + previewLifetimeMs }
      return { ...details }
    },
    async confirm() {
      const confirmed = plan
      plan = undefined
      if (!confirmed || sending) return { status: 'no-preview' }
      if (now() >= confirmed.expiresAt) return { status: 'expired' }
      const { details } = confirmed
      sending = true
      try {
        let verified
        try { verified = await verifyBinding() } catch { verified = null }
        if (revision !== confirmed.revision) return { status: 'changed' }
        if (now() >= confirmed.expiresAt) return { status: 'expired' }
        if (!sameBinding(details, verified) || !canSendText()) return { status: 'unverified' }

        const params = { role: 'user', content: [{ type: 'text', text: details.text }] }
        const newConversation = details.target === 'new'
        if (newConversation) params._meta = { [messageMeta]: { target: 'new' } }
        try {
          const result = await sendMessage(params)
          if (result?.isError === true) return { status: 'rejected' }
          const conversationId = result?._meta?.[messageMeta]?.conversationId
          if (result && typeof result === 'object' &&
            (newConversation
              ? typeof conversationId === 'string' && conversationId.trim() && conversationId !== details.conversationId
              : conversationId === undefined || conversationId === details.conversationId)) {
            if (newConversation && sameBinding(details, binding)) {
              binding = null
              cancel()
            }
            return { status: 'sent', conversationId: conversationId ?? details.conversationId, needsBootstrap: newConversation }
          }
        } catch {
          // Transport failure cannot establish whether the owning host delivered the message.
        }
        unknown = true
        return { status: 'unknown' }
      } finally {
        sending = false
      }
    },
  }
}
