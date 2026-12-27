// Same contract in both hosts. Counters are for the current effective window.
// The host binds key to a project, root agent and original task, not a tool call.
export const defaultLimits = Object.freeze({ warn: 70, force: 80 })

export const continuationGuidance = '仅有已核实属于原任务、可观察且正常推进的在途操作时，留在本轮按合理间隔只读等待，禁止重复启动、抢写或提前认领。结束后复查结果，重新调用首步核验工具检查授权、暂停和剩余任务，符合条件即认领。归属不明、冲突、停滞或授权失效时停止并报告。认领和权限复核通过后，本轮直接执行原范围内下一步，无需用户再输入“继续”。保留原审批、暂停和完成条件。'

// A live owner message permits continuity, never a change of execution mode.
// Both hosts independently verify root identity, current turn and delivery.
export function permitsContinuation(text) {
  if (typeof text!=='string') return false
  const s=text.normalize('NFKC').trim()
  if (!s || /^(?:<[^>]+>|MattSkillsDeck 官方接续 |DSH 自主接续·|# AGENTS\.md instructions)/iu.test(s)) return false
  // The factory's conditional stop rules describe future gates. Preserve
  // any actual user instruction appended to, or sent after, the draft.
  const controls=/\bmode=interactive scope=(stage|workflow) strategy=/.test(s)
    ? s.replace(/\bStop (?:on change or uncertainty|on doubt or pause|if blocked|at two until human manualProof|on acceptance or when nothing can progress)\./g,'') : s
  if (/(?:^|[\s,。!;:，]|任务|工作|操作|执行|项目|流程|会话|本轮|这次|这里|把它|还是)(?:请|请你|现在|先|立即|暂时|就|都)*(?:暂停|暂缓|停一下|停下|停一停|先停|别继续|停止|终止|中止|取消|不再继续|不要继续|结束任务|到此为止|撤销授权|撤回授权|不用做了)|\b(?:stop|pause|abort|cancel|suspend)\b/i.test(controls)) return false
  if (/(?:不要|禁止|不允许|不许|不能|拒绝|不用|无需|不得|关闭|禁用|别|勿|取消|暂停|停止)(?:再)?(?:自动|自主)?(?:交接|接续|转交|新开会话|新建会话|创建新会话)|(?:never|do not|don't|disable|no) (?:auto(?:matic)? )?(?:handoff|hand off|transfer)/i.test(s)) return false
  return !/^(?:已完成|任务已完成|已结束|结束|完成了|谢谢|不用了|先这样|done|finished|thanks)[。.!]*$/i.test(s)
}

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

// Only entire, affirmative composer instructions. Quoted examples, negatives
// and attached text are not authorization. The host must still verify origin.
function directive(text) {
  if (typeof text!=='string' || text.length>1000 || /[\r\n]/.test(text)) return ''
  return text.normalize('NFKC').trim().replace(/[ \t]+/g,'').replace(/[、，]/g,',')
}

export function directFactoryScope(text) {
  const line=directive(text)
  const found=/^(?:请)?(?:继续)?(?:启动|运行|接续)软件工厂,?按(?:照)?#([1-9]\d*)(?:规格)?地图,(?:从#([1-9]\d*)开始,)?完全自主,静默输入,(?:持续|继续)推进(?:所有|全部)子票,?(?:直到|直至)(?:完成)?(?:双端)?验收(?:交付|通过)?[。!]?$/u.exec(line)
  if (!found) return
  const [,map,child]=found
  if (map===child || ![map,child].filter(Boolean).every(n=>Number.isSafeInteger(Number(n)))) return
  return {map,child}
}

export function directAutonomy(text) {
  return /^(?:请)?(?:继续)?完全自主(?:,静默输入)?,?(?:持续|继续)?(?:推进|执行)(?:本次任务|当前任务|本任务|该任务)?,?(?:直到|直至)(?:完成(?:验收(?:交付)?)?|验收(?:通过|交付)?)[。!]?$/u.test(directive(text))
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
