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

export function resumeRequest(line) {
  // Only a direct imperative pointing back to this work may activate it.
  // A question or a restart notice alone has no execution rights.
  return /^(?:请|现在|请你)?(?:恢复完全自主模式[，,])?(?:继续|恢复|接着)(?:推进|执行|完成|做)?(?:原|原来的?|当前|之前的|主线|原主线|这个)?(?:任务|工作|主线|地图|项目)?(?:直到验收|直至验收)?[吧。！!]*$/.test(line) ||
    /^(?:please )?(?:resume|continue)(?: (?:the )?(?:original |current |main )?(?:task|work|workflow))?[.!]?$/i.test(line)
}

// An unrelated request cannot spend a suspended workflow claim.
export function relayBoundary(line) {
  return /(?:放一放|先别|先不|改做|改为|重新授权|转到|改用|换成|先去|另外|请写|帮我|写一|写封|写个|新建|调整范围|别继续|不许|不用继续|等一下|稍等|停一停|到此为止|不同意|不允许|换到|改一下范围|改成|撤权|撤回|撤销|作废|终止|切换|换个|换一|别再|不要|禁止|仅限|仅做|只做|新任务|另一|换项目|重新开始|结束任务|改范围|取消|放弃|停止|新项目|暂停|暂缓|先停|不再|停下|手动|交互模式|\b(?:pause|stop|cancel|hold|wait|instead|different|new task|revoke|switch|do not)\b)/i.test(line) ||
    /^(?:\$|<|#)|#\d+|[\r\n]/.test(line)
}
