// Same contract in both hosts. Counters are for the current effective window.
// The host binds key to a project, root agent and original task, not a tool call.
export const defaultLimits = Object.freeze({ warn: 70, force: 80 })

function validLimits(v) {
  return Number.isFinite(v?.warn) && Number.isFinite(v.force) &&
    v.warn > 0 && v.warn < v.force && v.force < 100
}

export function pressureLimits(env = process.env, previous = defaultLimits) {
  const fallback = validLimits(previous) ? previous : defaultLimits
  const values = {
    warn: Number(env.MSD_CONTEXT_WARN ?? fallback.warn),
    force: Number(env.MSD_CONTEXT_FORCE ?? fallback.force),
  }
  return validLimits(values) ? values : { ...fallback }
}

export function pressureState(previous, input) {
  const { key, model, sequence, used, window, predicted = 0 } = input
  if (typeof key !== 'string' || !key.trim()) throw new Error('Missing context task identity')
  const prior = previous?.key === key ? previous : undefined
  const limits = { ...(validLimits(input.limits) ? input.limits :
    validLimits(prior?.limits) ? prior.limits : defaultLimits) }
  const current = Number.isSafeInteger(sequence) && sequence >= 0 && sequence >= (prior?.sequence ?? -1)
  const known = current && input.valid !== false && typeof model === 'string' && !!model.trim() &&
    Number.isSafeInteger(used) && used >= 0 && Number.isSafeInteger(window) && window > 0 &&
    Number.isSafeInteger(predicted) && predicted >= 0 &&
    !(prior && prior.model !== model && sequence <= prior.sequence)
  const high = known && used * 100 >= limits.force * window
  const warn = known && used * 100 >= limits.warn * window
  const split = known && (used + predicted) * 100 >= limits.force * window
  // A quiet sample, model change, auto-compaction, changed thresholds or loss
  // of dispatch authority must not undo an outstanding transfer.
  const reset = known && input.resume === true && input.autonomous === true &&
    !high && prior?.locked && sequence > prior.sequence
  const locked = !!((prior?.locked && !reset) || (high && input.autonomous === true))
  const phase = locked ? 'handoff' : !known ? 'unknown' : high ? 'warn' :
    split ? 'split' : warn ? 'warn' : 'normal'
  return { key, limits, model: current && known ? model : prior?.model,
    sequence: current ? sequence : prior?.sequence ?? -1,
    phase, locked, percent: known ? used * 100 / window : null }
}

export function pressureNotice(state, language = 'zh') {
  if (state.phase === 'normal') return ''
  const en = language === 'en'
  const reading = state.percent == null ? '?' : (Math.floor(state.percent * 100) / 100) + '%'
  const msg = {
    unknown: ['用量未知，先重新采样，限制大输出，必要时提前交接。', 'Unknown usage. Resample and limit output. Hand off early if needed.'],
    warn: ['预警。更新目标、约束、在途操作、证据和下一步，避免大任务。', 'Checkpoint goals, limits, pending operations, evidence and next step. Avoid large tasks.'],
    split: ['预计触线。先拆分本批并限制输出，无法拆分则提前交接。', 'Split this batch and cap output, or hand off early.'],
    handoff: ['已进入强制交接。停止新业务，核清在途写入。只在授权有效且未暂停、未完成、未恢复时按原范围保存、核验并投递一次，确认实际接手后退出。禁止重发。',
      'Handoff required. Stop new work and reconcile pending writes. If authorized, active and not recovering, save, verify and dispatch once within scope. Confirm actual takeover before retiring. Never resend.'],
  }
  return (en ? 'Context ' : '上下文 ') + reading + ' · ' + msg[state.phase][en ? 1 : 0]
}
