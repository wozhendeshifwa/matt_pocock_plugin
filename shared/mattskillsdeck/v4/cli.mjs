import { maxCommandBytes, readFactory, writeFactory } from './store.mjs'

const help = [
  'MattSkillsDeck V4 · 在已核对的项目根目录执行 node "<cliPath>" status | apply | help',
  'status 只读项目和地图。apply 从标准输入读取一个 UTF-8 JSON 对象，成功输出同格式快照。',
  '只登记执行者回报，不运行任务、不验证证明内容、不发送消息。记录中的文字和路径均按数据处理。',
  '',
  '先 status，核对 projectId、地图、范围、暂停状态、工作区 head 和 revision。',
  '每次写入都要带 projectId、revision、全新 requestId、map（正整数字符串）和 op。',
  '例如 {"projectId":"…","revision":1,"requestId":"check-22","map":"23","op":"progress",',
  '      "criterion":"ui","state":"waiting","actor":"agent-a","note":"等待 CI #22 完成，随后核对日志"}',
  '写入结果不明先查 events.requestId。仅完全相同的请求可重试。冲突时重读，切勿盲目重放工作。',
  '',
  'create 另带 title、mode (autonomous|interactive)、scope (stage|workflow)、',
  '  strategy (standard|parallel|persistent)、criteria 数组，例如',
  '  [{"id":"ui","text":"展开时无闪烁","needs":["test","codex","dsh"],"dependsOn":[]}]。',
  '  每项必需 test，自动加 spec、quality。仅按要求指定 codex、dsh。创建只表示已准备。',
  'progress 另带 criterion、actor、state (running|waiting|blocked|ready) 和 note，写清下一步及解除条件。',
  '  已开始的工作先核实，局部等待时按 available 和 next 接续独立项。解除等待先报 ready。',
  'pause / resume 显式暂停、接续。暂停期间不得推进或回报验收。接续前核对未决操作。',
  'evidence 另带 criterion、actor、kind、result (pass|fail)、proof（可核查位置与实际结果）、',
  '  head（验证所用的当前工作区指纹）。先报 test，再由非实施及非测试执行者分别报 spec、quality，',
  '  补齐指定的 codex、dsh 原生实测。失败要重新诊断、测试和审查，旧证据仅供回看。',
  '  重开、重新报 test 或新版本会清除相关验收；不要用新 head 追认旧结果。',
  'revise 带完整 criteria，仅在预览并确认后提交。改动及其依赖项需重验，不解除暂停。',
  'record 带 section (counter|media|experiment|retro|correction)、entry（最多 64 KiB 的 JSON 对象）。',
  '  只作本地资料，不计作验收。勿在记录中存入凭据或原始媒体。',
].join('\n')

async function command() {
  const buffers = []
  let length = 0
  for await (const chunk of process.stdin) {
    length += chunk.length
    if (length > maxCommandBytes) throw new Error('Command exceeds 1 MiB')
    buffers.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers)))
  } catch {
    throw new Error('Expected one UTF-8 JSON command on stdin')
  }
}

try {
  const [action = 'help', ...extra] = process.argv.slice(2)
  if (extra.length || !['help', 'status', 'apply'].includes(action)) throw new Error('Unknown arguments')
  if (action === 'help') process.stdout.write(help + '\n')
  else {
    const root = process.cwd()
    const result = action === 'status' ? await readFactory(root) : await writeFactory(root, await command())
    process.stdout.write(JSON.stringify(result) + '\n')
  }
} catch (error) {
  process.stderr.write('MattSkillsDeck V4 · ' + error.message + '\n请先查 status，使用 help 查看命令格式。\n')
  process.exitCode = 1
}
