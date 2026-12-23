import {coordination,coordinationNotice} from './handoff-binding.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { codexContinuation, handoffPolicy } from '../factory.mjs'

// Read-only. Only a running lead with verified authority may submit the
// continuation to its own host. No note, title or evidence enters the prompt.
export function planHandoff(snapshot, args, env) {
  if (snapshot.workerId) throw new Error('Only the main worktree can hand off a run')
  const [map, language = 'zh'] = args
  if (!/^[1-9]\d{0,15}$/.test(map) || args.length > 2 || !['zh', 'en'].includes(language)) {
    throw new Error('Expected handoff <map> [en]')
  }
  const run = snapshot.runs.find(item => item.map === map)
  const host = env.DSH_SESSION_ID ? 'dsh' : 'codex'
  const source = env.DSH_SESSION_ID || env.CODEX_THREAD_ID
  const plan=typeof source==='string' && run?.head===snapshot.head && coordination(run,[host+'-'+createHash('sha256').update(source).digest('hex')])
  if (!run || run.mode !== 'autonomous' || run.paused ||
      !['prepared', 'running', 'ready', 'stale', 'rework'].includes(run.status) && plan?.action!=='observe') {
    throw new Error('An active autonomous run is required')
  }
  if (!source || !/^[\w.-]{1,160}$/.test(source) ||
    (host === 'dsh' ? env.DSH_PROFILE !== 'desktop' || env.CODEX_THREAD_ID : env.DSH_PROFILE)) {
    throw new Error('Verify the active host and source session')
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').slice(0, 19)
  const id = stamp + '-map' + map + '-' + randomUUID().slice(0, 12)
  const file = id + '.md'
  const en = language === 'en'
  const policy = handoffPolicy({ host, language }, false)
  const sender = en
    ? 'Verify current status against the original project, host, scope and user instruction. Only proceed if authorized work remains. Save one file using this name. Check it before dispatch. Carry forward any narrower ticket or case limits. Never replay an uncertain dispatch.'
    : '对照原项目、宿主、范围和用户指令核实状态。仅仍有获准可做的工作时，按此文件名写一次交接，回读后再派发。保留单票、反例等更窄限制。发送存疑切勿重复。'
  const result = { host, source, map, file, scope: run.scope, strategy: run.strategy, sender, policy }
  result.sender += en
    ? ' When locked, deck_handoff_save replaces the proposed file. Use only its returned file, ID and digest throughout, including the prompt. Never write a second document.'
    : '强制收尾时只用 deck_handoff_save 返回的文件、编号和摘要，替换这里的建议值及 prompt 对应字段，不另存第二份。'
  // DSH submits its own fixed message bound to the source session. Only
  // Codex needs a prompt for create_thread. Never forward the full transcript.
  if (host === 'codex') {
    result.sender = en
      ? ' Preview only. Use deck_handoff_save with early:true before lock. Forward the first returned prompt verbatim once. Never write a second document or dispatch this preview.'
      : '仅供预览。统一使用 deck_handoff_save，提前交接加 early:true。只原样转发首次返回的 prompt 一次，不另存第二份，不得投递预览。'
    result.prompt = codexContinuation(source, file, '<SHA-256>', language)
  }
  if (plan) Object.assign(result,{coordination:plan.action,guidance:coordinationNotice(plan)})
  return result
}
