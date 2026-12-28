import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath } from 'node:fs/promises'
import path from 'node:path'
import { currentPressureTask, dispatchPressureCheckpoint, executionSession, nestedSnapshot, hasWorkflowReceipt, isHandoffCandidate, pressureGuardTask, resolvePressureTask, savePressureCheckpoint, validatePressureTask, waitForPressureReceipt } from './handoff-tool.mjs'

const shared = new URL(import.meta.url.includes('/prototypes/dsh-port/host/')
  ? '../../../shared/mattskillsdeck/' : '../shared/mattskillsdeck/', import.meta.url)
const { pressureState, pressureNotice, pressureLimits } = await import(new URL('context-pressure.mjs', shared))
const {desktopNotice}=await import(new URL('v4/desktop-notice.mjs',shared))
const hosts = new WeakMap()
const source = 'sessionProjections.contextPressure'
const rootTool = 'deck_handoff_start'
const saveTool = 'deck_handoff_save'
const meterTool = 'deck_context_pressure'
const instructions = '宿主负责保存和投递。停止新业务，不得自行创建或重发。'

export function reportResult(result,request){
  const {revision}=result
  if(request.op!=='evidence' && request.action!=='verify') return {status:'recorded',revision}
  const run=result.runs.find(r=>r.map===request.map)
  const receipt=run?.registrations?.find(row=>row.requestId===(result.registeredRequestId??request.requestId))
  if(!receipt) return {status:'unverified',revision}
  if(receipt.status!=='registered') return {status:receipt.status,revision}
  return {status:receipt.proofState==='intact'?'recorded':'unverified',revision}
}

function route(selection) {
  return selection?.provider && selection.model ? JSON.stringify([selection.provider, selection.model]) : ''
}

// Desktop's projection is a last-wins display. A new route can retain the
// previous provider's prompt size. Require a matching assistant settlement.
function anchor(event, model) {
  const usage = event.data.usage ?? event.data.stream?.findLast(record =>
    record.type === 'chunk' && record.chunk.type === 'usage')?.chunk.usage
  if (usage) return { model, seq: event.seq, time: event.time,
    tokens: usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) }
}

function observation(state, used, window, estimated, autonomous) {
  const known = state.percent !== null
  return { host: 'dsh', source, guard: true, phase: state.phase, locked: state.locked,
    limits: state.limits, percent: state.percent, used: known ? used : null,
    window: known ? window : null, sequence: state.sequence, estimated: known && estimated, autonomous }
}

export async function readContextPressure(owner, id) {
  try {
    const runtime = hosts.get(owner)
    if (runtime) return await runtime.read(id)
  } catch { /* An unavailable meter must not take the factory board down. */ }
  return { host: 'dsh', source, guard: hosts.has(owner), phase: 'unknown', locked: false,
    limits: pressureLimits(), percent: null, used: null, window: null, sequence: -1,
    estimated: false, autonomous: false }
}

async function saveDocument(task, agent, summary, check) {
  if (typeof summary !== 'string' || !summary.trim() || Buffer.byteLength(summary) > 60_000) throw new Error()
  const root = task.workspaceRoot
  let folder = root
  for (const part of ['', '.scratch', 'handoff']) {
    folder = path.join(folder, part)
    if (part) {
      check()
      try { await mkdir(folder) } catch (error) { if (error.code !== 'EEXIST') throw error }
    }
    if (!(await lstat(folder)).isDirectory() || path.relative(folder, await realpath(folder))) throw new Error()
  }
  const stamp = new Date().toISOString().replace(/[-:.]/g, '').replace('T', '-')
  const id = stamp.slice(0, 15) + '-' + stamp.slice(15, 18) + '-DSH-' + randomUUID()
  const file = id + '.md'
  const body = Buffer.from(['# DSH 自主交接', id, agent.id, root, '', summary.trim(), ''].join('\n'))
  if (body.length > 65536) throw new Error()
  check()
  const handle = await open(path.join(folder, file), 'wx+', 0o600)
  try {
    await handle.writeFile(body)
    await handle.sync()
    const copy = Buffer.alloc(body.length + 1)
    const { bytesRead } = await handle.read(copy, 0, copy.length, 0)
    if (bytesRead !== body.length || !body.equals(copy.subarray(0, bytesRead))) throw new Error()
    check()
    return { status: 'saved', file, sha256: createHash('sha256').update(body).digest('hex') }
  } finally { await handle.close() }
}

function tool(name, description, input, execute) {
  return { name, description, parameters: { type: 'object', additionalProperties: false, ...input },
    output: { schema: { type: 'object', additionalProperties: true },
      render: (_, result) => [{ type: 'text', text: JSON.stringify(result) }] }, execute }
}

export function registerContextPressure(ctx, owner = ctx, notify = desktopNotice) {
  const projections = ctx.get('sessionProjections')
  const tools = ctx.get('tools')
  const agents = ctx.get('agents')
  if (ctx.get('profileContext')?.name !== 'desktop' || !projections?.onChanged ||
      !projections.snapshot || !ctx.on || !tools?.guard || !tools.register || !agents?.get) return () => {}
  const slots = new WeakMap()
  let limits = pressureLimits()
  const slot = session => {
    if (!slots.has(session)) slots.set(session, {})
    return slots.get(session)
  }
  const active = agent => agent && agents.get(agent.id) === agent && resolvePressureTask(owner, agent)

  function sample(session, agent, task, { eventSample, predicted = 0, resume = false } = {}) {
    const s = slot(session)
    const metadata = session.requestContext?.()
    const model = route(metadata)
    const selected = agent?.model?.current?.()
    let cut = eventSample
    if (!cut) {
      try { cut = projections.snapshot(session, ['contextPressure']) } catch { /* Keep any prior lock. */ }
    }
    const value = cut?.values?.contextPressure
    const sequence = cut?.asOfSeq
    const used = value?.projectedTokens ?? value?.pressureTokens
    const window = value?.contextWindow
    const age = Date.now() - s.usage?.time
    const valid = !!model && (!selected || route(selected) === model) && model === s.usage?.model &&
      Number.isFinite(s.usage.time) && age >= -5000 && age <= 120_000 &&
      s.usage.seq <= sequence && s.usage.tokens === value?.pressureTokens && metadata.contextWindow === window &&
      (eventSample ? sequence < session.seq : sequence === session.seq - 1)
    limits = pressureLimits(process.env, limits)
    const previous = task ? s.task : undefined
    const state = pressureState(previous, { key: task?.key ?? 'display', sequence, model, valid,
      limits, used, window, predicted, autonomous: !!task, resume })
    if (task) {
      if (state.locked && (!previous?.locked || previous.key !== task.key)) s.lockedAt = sequence
      s.task = state
    }
    const reading=observation(state,used,window,value?.projectedTokens!=null,!!task && !task.ordinary)
    return task?.ordinary ? {...reading,relayEligible:true} : reading
  }

  // The projection callback runs inside session/event. Keep the exact cut until
  // our session listener can match it with its request and provider usage. A
  // later compaction in the same batch must not conceal a high intermediate cut.
  function changed(session, key, value, seq) {
    if (key === 'contextPressure') slot(session).cut = { values: { contextPressure: value }, asOfSeq: seq }
  }
  function event(session, e) {
    const s = slot(session)
    if (e.type === 'request/context' || e.type === 'model/selection') s.usage = undefined
    const settlement = e.type === 'assistant/message' || e.type === 'assistant/attempt'
    if (settlement) s.usage = anchor(e, route(session.requestContext()))
    if (e.type === 'compaction/end' && e.data.error === undefined) s.compacted = e.seq
    const eventSample = s.cut?.asOfSeq === e.seq ? s.cut : undefined
    s.cut = undefined
    if (!eventSample && !settlement) return
    const agent = agents.get(session.id)
    const task = agent?.session === session && pressureGuardTask(owner,agent)
    if (task) sample(session, agent, task, { eventSample })
  }

  async function read(id) {
    const agent = agents.get(id)
    const session = agent?.session ?? ctx.get('sessions')?.get?.(id)
    if (!session || session.id !== id) throw new Error()
    const s = slot(session)
    // A previously loaded session can predate this plugin's listeners. Recover
    // only the latest anchor, without importing its text into the board.
    if (!s.usage && !s.checked && session.requestContext?.()) {
      const at = session.seq
      const log = await ctx.get('sessionQuery').readSession(id)
      if (log.session.id === id && session.seq === at && log.events.length === at && !s.usage) {
        const e = log.events.findLast(entry => ['assistant/message', 'assistant/attempt',
          'request/context', 'model/selection'].includes(entry.type))
        if (e?.type.startsWith('assistant/')) s.usage = anchor(e, route(session.requestContext()))
        s.checked = true
      }
    }
    return sample(session, agent, await currentPressureTask(owner,agent))
  }

  function guard(exec) {
    const task = pressureGuardTask(owner,exec.agent)
    if (!task) return
    const state = sample(exec.agent.session, exec.agent, task)
    // PTC's sole outer transport is run_code. Its nested tools each traverse
    // this same guard with their own immutable name and arguments.
    if ((exec.name === 'run_code' && exec.parent === undefined) || exec.name === meterTool) return
    if (task.needsRecheck && state.locked) return pressureNotice(state) + '工厂修订已变化，须先重新核实授权和进度。'
    if (task.monitoring) {
      if (exec.name === rootTool && exec.arguments?.check === true) return
      return '交接已发起。只用 deck_handoff_start({file,check:true}) 核对结果，勿重发或并写。'
    }
    if (exec.name === rootTool || exec.name === saveTool) return
    if (state.locked) return '已进入强制交接。' + instructions
    if (state.phase === 'unknown' && exec.name === 'read' &&
        !(Number.isInteger(exec.arguments?.limit) && exec.arguments.limit > 0 && exec.arguments.limit <= 100)) {
      return pressureNotice(state) + '请将每次 read 限制在 100 行以内。'
    }
  }

  async function preStep({ agent, signal, messages, step }, next) {
    const decision = await next()
    if (decision.kind !== 'enter' || signal.aborted) return decision
    const task = await currentPressureTask(owner,agent) || active(agent)
    if (signal.aborted || hosts.get(owner)!==runtime ||
        (!decision.messages.length && (step === 1 || messages.length))) return decision
    if (!task) {
      // A warning never grants permission to save, dispatch or stop work.
      try { executionSession(ctx,agent) } catch { return decision }
    }
    const s = slot(agent.session)
    const resume = task?.undelivered && s.compacted > s.lockedAt && s.usage?.seq > s.compacted &&
      (await validatePressureTask(owner, agent))?.undelivered === true
    if (signal.aborted || active(agent)?.key !== task?.key) return decision
    const state = sample(agent.session, agent, task, { resume })
    if (!task?.monitoring && state.percent!==null) {
      const threshold=state.percent>=state.limits.force ? state.limits.force :
        state.percent>=state.limits.warn ? state.limits.warn : 0
      if (!threshold) s.notified=undefined
      else if (!s.notified || s.notified<threshold) {
        s.notified=threshold
        notify('DSH',state)
      }
    }
    if (task?.restoreMonitor || (state.locked && !task.monitoring && !task.undelivered)) {
      if (s.pending?.key !== task.key) {
        const seq = agent.session.seq
        const summary = '上下文触线，已停止新业务。回查来源会话至事件序号 ' + seq +
          ' 前的原始目标、最新授权与暂停、最后工具结果及未决写入。先核实进度和在途结果，勿重复执行。无法确认则停止。'
        const attempt = async () => {
          if (task.restoreMonitor) {
            const ack=await waitForPressureReceipt(owner,agent,signal)
            return {delivery:'已恢复监看',ack}
          }
          const snapshot = await save.execute({summary}, {agent, signal, automatic:automaticSave})
          if (snapshot.status !== 'saved' || signal.aborted || agent.session.seq !== seq ||
              active(agent)?.key !== task.key) return {delivery:'blocked'}
          const result = await dispatchPressureCheckpoint(owner, agent, signal, task.key, snapshot.file)
          const delivery = result.status + ' ' + snapshot.file
          if (!['queued','unknown'].includes(result.status)) return {delivery}
          const ack = await waitForPressureReceipt(owner, agent, signal, snapshot.file)
          return {delivery,ack}
        }
        s.pending = {key:task.key, result:attempt().catch(() => ({delivery:'unverified'}))}
      }
      const {delivery,ack} = await s.pending.result
      if (signal.aborted || s.reported === s.pending || active(agent)?.key !== task.key) return decision
      s.reported = s.pending
      return { ...decision, messages: [...decision.messages, { id: randomUUID(), role:'user',
        source:{kind:'mattskillsdeck-pressure'}, content:[{type:'text',text:
          '强制交接已触发。' + delivery + (ack ? '。宿主回读 ' + ack.status + ' ' + ack.sessionId : '') +
          '。原会话仅收尾，勿重复保存或投递。' +
          (ack?.status==='accepted' ? '接手已确认，无需再次核验。' : '接手未确认，请报告阻碍。')}] }] }
    }
    const marker = JSON.stringify([task?.key, state.phase, task?.monitoring,
      !task && state.percent!==null && state.percent>=state.limits.force])
    if (s.notice === marker) return decision
    s.notice = marker
    // The native notice is sufficient. Never insert a synthetic user reminder.
    if (task?.monitoring || state.phase === 'normal' || state.phase==='warn' || !task) return decision
    const text = pressureNotice(state) + (state.locked ? instructions : '')
    return { ...decision, messages: [...decision.messages, { id: randomUUID(), role: 'user',
      source: { kind: 'mattskillsdeck-pressure' }, content: [{ type: 'text', text }] }] }
  }

  const runtime = { read }
  const options = { when: ({ agent }) => isHandoffCandidate(owner, agent) }
  const meter = tool(meterTool, 'Read current DSH context pressure. Optionally estimate the next batch in tokens.',
    { properties: { predicted: { type: 'integer' } } }, async (args, { agent }) => {
      const task = active(agent)
      if (!task || !Number.isSafeInteger(args.predicted ?? 0) || (args.predicted ?? 0) < 0) return { status: 'denied' }
      const state = sample(agent.session, agent, task, { predicted: args.predicted })
      if (task.followFactory && !task.monitoring) {
        const checked=await validatePressureTask(owner,agent)
        const plan=checked?.checkpoint?.continuity
        if (!plan || checked.key!==task.key) return {status:'unverified',autonomous:false}
        return {...state,coordination:plan.action,guidance:plan.guidance,notice:pressureNotice(state) || plan.guidance}
      }
      return { ...state, notice: pressureNotice(state) }
    })
  const automaticSave=Symbol('host threshold')
  const save = tool(saveTool, 'Save and verify one private handoff in this workspace. Current snapshot only. Aim for 2000 characters, preserve critical constraints. No previous prompts. Summarize scope, limits, pending writes, progress, evidence, blockers and next step. Does not send.',
    { required: ['summary'], properties: { summary: { type: 'string' } } }, async (args, { agent, signal, automatic }) => {
      try {
        if (typeof args?.summary !== 'string' || !args.summary.trim() || nestedSnapshot(args.summary) || Buffer.byteLength(args.summary) > 60_000 ||
            Object.keys(args).length !== 1) return { status: 'denied' }
        const task = await validatePressureTask(owner, agent)
        if (!task || task.monitoring || task.undelivered || (task.ordinary && automatic!==automaticSave)) return { status: 'denied' }
        const check = () => {
          signal.throwIfAborted()
          const current = active(agent)
          if (current?.key !== task.key || current.monitoring || current.undelivered || hosts.get(owner) !== runtime) throw new Error()
        }
        check()
        const result = await savePressureCheckpoint(owner, task, args.summary,
          () => saveDocument(task, agent, args.summary, check))
        check()
        const characters = Array.from(args.summary.trim()).length
        return characters > 2000 ? { ...result, characters, warning: "超过 2000 字符软预算，已完整保存。下次只保留当前状态和证据指针。" } : result
      } catch { return { status: 'denied' } }
    })
  const report = tool('deck_factory_report','Report current factory execution only. Pass the JSON command as a string. No dispatch or panel controls.',
    {required:['command'],properties:{command:{type:'string'}}}, async ({command}, {agent,signal})=>{
      try {
        if (hasWorkflowReceipt(owner,agent)) {
          if (!active(agent)?.followFactory || active(agent).monitoring) return {status:'denied'}
          const plan=(await validatePressureTask(owner,agent))?.checkpoint?.continuity
          if (!plan || plan.action==='observe') return {status:'denied'}
        }
        const request=JSON.parse(command)
        if (!['progress','evidence'].includes(request?.op) &&
            !(request?.op==='record' && request.section==='preflight') &&
            !(request?.op==='counter' && ['repair','verify'].includes(request.action))) return {status:'denied'}
        const session=executionSession(ctx,agent)
        const identify=()=>{
          signal.throwIfAborted()
          if (hosts.get(owner)!==runtime) throw Error('Session expired')
          return session.identify()
        }
        const {writeFactory}=await import(new URL('v4/store.mjs',shared))
        const result=await writeFactory(session.root,request,undefined,identify)
        return reportResult(result,request)
      } catch {return {status:'unverified',reason:'核实会话、工厂版本和责任方，先读 status，勿重复回报。'}}
    })
  const disposers = [tools.register(report,{when:({agent})=>{
    try { executionSession(ctx,agent); return true } catch { return false }
  }}),projections.onChanged(changed), ctx.on('session/event', event),
    ctx.on('agent/pre-step', preStep), tools.register(meter, options), tools.register(save, options), tools.guard(guard)]
  hosts.set(owner, runtime)
  return () => {
    if (hosts.get(owner) === runtime) hosts.delete(owner)
    for (const dispose of disposers.reverse()) dispose?.()
  }
}
