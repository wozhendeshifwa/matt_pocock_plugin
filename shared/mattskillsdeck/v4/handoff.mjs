import { randomUUID } from 'node:crypto'
import { handoffPolicy } from '../factory.mjs'
import { factoryPrompt } from './factory-prompt.mjs'

// Read-only. Only a running lead with verified authority may submit the
// continuation to its own host. No note, title or evidence enters the prompt.
export function planHandoff(snapshot, args, env) {
  const [map, language = 'zh'] = args
  if (!/^[1-9]\d{0,15}$/.test(map) || args.length > 2 || !['zh', 'en'].includes(language)) {
    throw new Error('Expected handoff <map> [en]')
  }
  const run = snapshot.runs.find(item => item.map === map)
  if (!run || run.mode !== 'autonomous' || run.paused ||
      !['prepared', 'running', 'ready', 'stale', 'rework'].includes(run.status)) {
    throw new Error('An active autonomous run is required')
  }
  const host = env.DSH_SESSION_ID ? 'dsh' : 'codex'
  const source = env.DSH_SESSION_ID || env.CODEX_THREAD_ID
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
  const draft = factoryPrompt(snapshot, run, { host, language })
  const result = { host, source, map, file, sender, policy }
  result.sender += en
    ? ' When locked, deck_handoff_save replaces the proposed file. Use only its returned file, ID and digest throughout, including the prompt. Never write a second document.'
    : '强制收尾时只用 deck_handoff_save 返回的文件、编号和摘要，替换这里的建议值及 prompt 对应字段，不另存第二份。'
  // DSH submits its own fixed message bound to the source session. Only
  // Codex needs a prompt for create_thread. Never forward the full transcript.
  if (host === 'codex') {
    const instruction = en
      ? 'Receiver only. Read the exact record and check the original user request, source thread, project, scope and live status before claiming. Stop on mismatch, pause, completion or unsupported authority. Acknowledge ID, verified state and next action before continuing.'
      : '你是接手方。只读指定交接，对照原会话用户要求、项目、范围与实时状态后认领。状态不符、暂停、已完成或授权不明即停。先回执编号、核验结果与下一步，再继续。'
    result.sender += en
      ? ' Append the verified SHA-256, original session ID and exact user limits (including any single case or review role) to prompt before creating the thread. Use the Desktop project ID, never the factory fingerprint.'
      : '派发前在 prompt 补上实测 SHA-256、初始会话 ID 和用户原范围（含单例或审查身份）。建会话用桌面项目 ID，勿用工厂指纹。'
    result.prompt = [instruction, 'source=' + source + ' id=' + id, '.scratch/handoff/' + file,
      en ? 'Require a sender-provided SHA-256 and user limits. Factory rules below are a ceiling. A narrower task always wins.'
        : '缺少发送方提供的 SHA-256 或用户边界即停。以下工厂规则只限定上限，始终服从原任务更窄范围。',
      draft, policy].join('\n')
  }
  return result
}
