const unavailable = { status: 'unavailable' }
const stale = { status: 'stale' }

function sameProject(left, right) {
  return Boolean(left && right && left.projectId === right.projectId && left.workspace === right.workspace)
}

export function createWriteFlow({ callTool, nextToken, now = Date.now }) {
  let context
  let revision = 0
  let plan
  let saving = false
  let recovery

  function invalidate(next = context) {
    context = next
    plan = undefined
    revision++
  }

  function args(viewToken, payload) {
    return { viewToken, requestToken: nextToken(), ...payload }
  }

  function canPreview() {
    return Boolean(context?.viewToken && !saving && !recovery)
  }

  return {
    invalidate,
    canPreview,
    recovery() {
      if (!recovery) return null
      return sameProject(context, recovery.context)
        ? { here: true, target: recovery.target, operation: recovery.operation }
        : { here: false }
    },
    acknowledgeRecovery() {
      if (recovery && sameProject(context, recovery.context)) recovery = undefined
    },
    async preview(request) {
      if (!canPreview()) return unavailable
      invalidate()
      const version = revision
      try {
        const response = await callTool('mattskills_write_preview', args(context.viewToken, { request }))
        if (version !== revision) return stale
        if (response?.operation !== request.operation || typeof response.target !== 'string' || !response.target ||
            typeof response.confirmationToken !== 'string' || !response.confirmationToken ||
            typeof response.planHash !== 'string' || !response.planHash ||
            !Number.isFinite(response.expiresAt) || response.expiresAt <= now() ||
            !response.changes || typeof response.changes !== 'object' || typeof response.destructive !== 'boolean') return unavailable
        plan = response
        const { operation, target, changes, expiresAt, destructive } = response
        return { status: 'preview', operation, target, changes, expiresAt, destructive }
      } catch {
        return version === revision ? unavailable : stale
      }
    },
    async confirm() {
      const confirmed = plan
      plan = undefined
      if (!confirmed || !canPreview()) return stale
      if (confirmed.expiresAt <= now()) return { status: 'expired' }
      const origin = context
      saving = true
      try {
        const response = await callTool('mattskills_write_confirm', args(origin.viewToken, {
          confirmationToken: confirmed.confirmationToken, planHash: confirmed.planHash,
        }))
        if (response?.operation === confirmed.operation && response.target === confirmed.target) {
          if (response.status === 'verified') {
            return { status: 'verified', context: origin, target: confirmed.target, evidence: response.evidence, backupPath: response.backupPath }
          }
          if (response.status === 'rejected' || response.status === 'failed') return { status: 'failed', context: origin }
        }
      } catch {
        // A disconnected caller cannot establish if the server received or completed the write.
      } finally {
        saving = false
      }
      recovery = { context: origin, target: confirmed.target, operation: confirmed.operation }
      return { status: 'unknown', context: origin }
    },
  }
}
