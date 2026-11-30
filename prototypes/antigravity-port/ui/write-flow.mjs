const unavailable = { status: 'unavailable' }
const stale = { status: 'stale' }

function sameRecoveryScope(left, right) {
  return Boolean(left && right && left.conversationId === right.conversationId &&
    left.projectId === right.projectId && left.workspace === right.workspace)
}

function operationIdOf(result) {
  const id = result?.operationId
  return typeof id === 'string' && id.length > 0 && id.length <= 128 ? id : undefined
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

  function canRetryPush(request) {
    return Boolean(context?.viewToken && !saving && recovery?.operation === 'git.push' &&
      recovery.operationId && sameRecoveryScope(context, recovery.context) &&
      request?.operation === 'git.retryPush' && request.input?.priorOperationId === recovery.operationId)
  }

  return {
    invalidate,
    canPreview,
    canRetryPush,
    recovery() {
      if (!recovery) return null
      return sameRecoveryScope(context, recovery.context)
        ? { here: true, target: recovery.target, operation: recovery.operation, operationId: recovery.operationId, manual: recovery.manual === true }
        : { here: false }
    },
    acknowledgeRecovery() {
      if (recovery?.manual && sameRecoveryScope(context, recovery.context)) recovery = undefined
    },
    async preview(request) {
      if (!canPreview() && !canRetryPush(request)) return unavailable
      invalidate()
      const version = revision
      try {
        const response = await callTool('mattskills_app_write_preview', args(context.viewToken, { request }))
        if (version !== revision) return stale
        if (response?.status === 'blocked' && response.operation === request.operation &&
            typeof response.target === 'string' && response.target) {
          if (!operationIdOf(response)) return { status: 'blocked-elsewhere' }
          recovery = { context, request, operation: response.operation, target: response.target, operationId: response.operationId }
          return { status: 'blocked', evidence: response.evidence }
        }
        if (response?.operation !== request.operation || typeof response.target !== 'string' || !response.target ||
            typeof response.confirmationToken !== 'string' || !response.confirmationToken ||
            typeof response.planHash !== 'string' || !response.planHash ||
            !Number.isFinite(response.expiresAt) || response.expiresAt <= now() ||
            !response.changes || typeof response.changes !== 'object' || typeof response.destructive !== 'boolean') return unavailable
        plan = { ...response, request }
        const { operation, target, changes, expiresAt, destructive } = response
        return { status: 'preview', operation, target, changes, expiresAt, destructive }
      } catch {
        return version === revision ? unavailable : stale
      }
    },
    async confirm() {
      const confirmed = plan
      plan = undefined
      if (!confirmed || (!canPreview() && !canRetryPush(confirmed.request))) return stale
      if (confirmed.expiresAt <= now()) return { status: 'expired' }
      const origin = context
      saving = true
      try {
        const response = await callTool('mattskills_app_write_confirm', args(origin.viewToken, {
          confirmationToken: confirmed.confirmationToken, planHash: confirmed.planHash,
        }))
        if (response?.operation === confirmed.operation && response.target === confirmed.target) {
          if (response.status === 'verified') {
            if (confirmed.operation === 'git.retryPush' && recovery?.operation === 'git.push' && recovery.operationId) {
              const original = recovery
              try {
                const readback = await callTool('mattskills_app_write_reconcile', args(origin.viewToken, { operationId: original.operationId }))
                if (readback?.status === 'verified' && readback.operation === 'git.push') recovery = undefined
              } catch { /* Keep the old write lock until its readback is verified. */ }
            }
            return { status: 'verified', context: origin, target: confirmed.target, evidence: response.evidence, backupPath: response.backupPath }
          }
          if (response.status === 'partial') {
            recovery = { context: origin, request: confirmed.request, target: confirmed.target, operation: confirmed.operation, operationId: operationIdOf(response) }
            return { status: 'partial', context: origin, evidence: response.evidence, completed: response.completed }
          }
          if (response.status === 'rejected' || response.status === 'failed') return { status: 'failed', context: origin }
          if (response.status === 'unknown') {
            recovery = { context: origin, request: confirmed.request, target: confirmed.target, operation: confirmed.operation, operationId: operationIdOf(response) }
            return { status: 'unknown', context: origin }
          }
        }
      } catch {
        // A disconnected caller cannot establish if the server received or completed the write.
      } finally {
        saving = false
      }
      recovery = { context: origin, request: confirmed.request, target: confirmed.target, operation: confirmed.operation }
      return { status: 'unknown', context: origin }
    },
    async reconcile(observedUrl) {
      if (!recovery || saving || !sameRecoveryScope(context, recovery.context)) return unavailable
      const scope = context
      saving = true
      try {
        if (!recovery.operationId) {
          // The operation ID may be unavailable after a lost response. Query the read-only
          // preview endpoint only to discover a persistent recovery lock.
          const response = await callTool('mattskills_app_write_preview', args(scope.viewToken, { request: recovery.request }))
          if (context !== scope) return stale
          if (response?.operation !== recovery.operation || response.target !== recovery.target) return unavailable
          if (response.status === 'blocked') {
            if (!operationIdOf(response)) return { status: 'blocked-elsewhere' }
            recovery.operationId = response.operationId
            recovery.manual = false
          } else if (response.confirmationToken && response.planHash) {
            recovery.manual = true
            return { status: 'no-record', context: scope }
          } else return unavailable
        }
        const id = recovery.operationId
        const response = await callTool('mattskills_app_write_reconcile', args(scope.viewToken, {
          operationId: id, ...(observedUrl ? { observedUrl } : {}),
        }))
        if (context !== scope) return stale
        if (response?.operationId !== id || response.operation !== recovery.operation || response.target !== recovery.target) return unavailable
        if (response.status === 'verified') {
          recovery = undefined
          return { status: 'verified', context: scope, target: response.target, evidence: response.evidence }
        }
        if (response.status === 'partial' || response.status === 'unknown') {
          return { status: response.status, context: scope, evidence: response.evidence, completed: response.completed }
        }
        return unavailable
      } catch {
        return context === scope ? unavailable : stale
      } finally {
        saving = false
      }
    },
  }
}
