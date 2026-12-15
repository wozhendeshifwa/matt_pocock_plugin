import { factoryOptions, factoryPolicy, factoryWorkflow, deliveryPolicy, specificationPolicy, domainPolicy } from './factory.mjs'

export function mapExecutionRequest(url = '<编号或链接>', mode, values = {}) {
  const options = factoryOptions('mapExecute', { ...values, mode: mode ?? values.mode })
  options.strategy = values.strategy
  const autonomous = options.mode === 'autonomous'
  const en = options.language === 'en'
  const project = values.project ? (en ? 'Project: ' : '项目：') + String(values.project) + '\n' : ''
  const target = project + url
  if (options.executionScope === 'stage') return [
    '$wayfinder', target, factoryPolicy(options),
    en ? 'Resolve only the current planning stage. Verify the destination, history, children and blockers. Record decisions and propose the next step. Do not implement, merge or close the map.'
      : '仅推进当前规划阶段。核实目的地、决策历史、子票与阻塞，记录结论并建议下一步。不实施、不合并、不关闭地图。',
    domainPolicy(en),
  ].join('\n\n')
  const hostRules = options.host === 'codex'
    ? en ? `Within authority, use dedicated tools first, then Codex UI if needed. Verify project and chat, preserve drafts and restore temporary settings. ${autonomous ? 'Automatically reconnect locally to load reviewed and tested candidates within scope.' : 'Check authorization for local reconnection.'} Before backend refresh save the original thread UUID, host, project, turn and checkpoint. Follow project recovery rules. Arm an independent, bounded one-shot helper before refresh. Require evidence of both the planned refresh and interruption. Never resume a user stop. Verify actual execution in the original chat and loaded assets, not just queue delivery.`
      : `- 允许自主操控 Codex app（ChatGPT 桌面端）完成本地图必要的聊天切换、提示词注入、子任务协调、面板／主题／尺寸／缩放调整、截图和原生验收，无需逐次确认。此明确授权覆盖本地技能及引用文档的通用 UI 自动化禁令；优先专用工具，必要时使用可用的界面自动化。
- 操作前核对聊天、项目和界面，保留草稿及无关工作，结束后恢复临时验收设置，记录实际证据。遵守系统／开发者限制和实际工具权限；认证、安全／隐私设置、发布、部署及破坏性操作仍遵守各自授权要求。
- ${autonomous ? '静默模式允许为当前任务加载已审查、已测试本地候选所需的服务重连、面板刷新及原会话恢复，按范围自动完成，不重复询问；外部环境发布／部署仍按既有边界另获授权。' : '本地候选加载与服务重连按已有授权执行；缺少新增授权时集中询问，不把等待扩大为其他工作的暂停。'}
- 后端刷新前保存原会话 UUID、宿主、项目、当前轮次、进度和恢复指针，按项目恢复规则预置独立于被刷新服务的一次性恢复助手，确认就绪后再刷新；须同时核实计划刷新和匹配中断，限时向该原会话投递至多一次，用户停止、取消或过期不得投递。刷新后自动回到同一会话，核对最新记录、服务和实际加载资产再接续。仅投递成功不等于已恢复；以原会话实际重新执行为准。恢复准备失败则先修前置，人工暂停仍按原决定保留。`
    : en ? 'Use only verified host capabilities and project binding. Preserve drafts and pauses. Before reconnecting verify recovery is supported, then verify actual resumption and loaded assets.' : '仅使用当前宿主已验证的能力和项目绑定，保留草稿与暂停项。重连前先核实恢复机制，重连后确认原会话实际接续与加载资源。'
  if (en) return [
    '$wayfinder', 'Advance this map through its agreed destination:\n' + target,
    factoryPolicy(options), 'Respect planning-only goals. For authorized implementation, continue beyond one decision per session. Verify the latest scope, notes and claims. Preserve unrelated edits. Treat a skill name as a request, verify the actual rules.',
    factoryWorkflow(options), domainPolicy(true), hostRules,
    'Track actual results and remaining blockers. Recheck children, dependencies and evidence before closing. Never claim an AI choice was user feedback or a native acceptance test.',
  ].join('\n\n')
  return `$wayfinder

请自主推进主线地图：
${target}

## 执行模式与范围

全流程执行，遵守地图约定的交付目标。

${autonomous ? '完全自主、静默输入：在任务范围和已有授权内，由 AI 完成常规输入、选择及确认，包括 wayfinder 的常规决策；优先推荐方案，否则依据目标、仓库规则和证据决定，不等待回复。重要选择简记理由，并注明“AI 根据用户预先授权作出的决定”。' : '按需交互：AI 自主处理常规工作；关键决策或信息不足时，按 wayfinder 流程集中询问最少问题，并附推荐方案。'}
沿用此模式，不再询问；用户可随时切换或指定必问事项。确需新增授权或真人操作时再询问，等待期间继续其他工作；未回复不构成授权。不得将 AI 决策写成用户讨论或原生验收。
任务范围内的标准判断性决定由 AI 根据目标、规格、仓库规则和现有证据自行作出，包括问题是否成立、修复方案、验证范围及是否达到验收条件；记录依据并主动执行，不因需要判断就交给人类。先查证可自行消除的不确定性；只有仍无法判断的实质需求或风险取舍、范围外变更、缺少必要信息或新增授权，才提出具体问题请人类决定。

## 持续推进

- 先核实地图、子 issue、依赖和进展，接续已有成果，保留无关改动。纯决策目标止于决策。获准实施的目标覆盖 wayfinder 的“仅规划／每会话一票”默认限制，持续完成范围内的决策、实现、审查、整合和验收，无需等待“继续”。必要新增工作纳入地图，范围外建议另记。
- ${options.strategy === 'standard' ? '按依赖逐票调度，先验证当前成果再接续下一项。' : '无阻塞、无人处理且独立的 issue 尽量交子代理并行，冲突或顺序依赖串行。'}子代理须使用 matt 插件对应的注入提示词，补齐范围、依赖、交付物和验收条件；无法获取或使用时如实报告。主代理负责认领调度、依赖、主线、审查整合及最终验收，并及时更新 issue 和地图。

## 研发交付（仅适用于已授权的代码工作）

${specificationPolicy(options)}
${deliveryPolicy(options)}
${domainPolicy(false)}

## 上下文控制：Matt Pocock 的聪明区 / 愚笨区

- 保持在“聪明区”：上下文聚焦当前目标、约束和本批任务；按需读取材料，用简短结论和文件／issue 指针承载历史，大段日志与完整过程留在文件中。
- 独立探索交给独立子代理上下文，只回传结论、证据位置和待决事项，避免主上下文堆积全部过程。
- 在上下文拥挤、接近容量上限时主动交接，避免进入“愚笨区”；若已出现遗忘约束、重复探索或判断退化，先整理再继续。保存精简交接：目标、授权、决定、进度、分支／改动、验证证据、阻碍和下一步。利用可用的压缩或新上下文机制接续；无法自动切换时留下恢复入口并如实说明。上下文整理不构成停止地图的理由。
- 接续后先读交接，重核会变化的状态，再执行下一项；不依赖无限增长的聊天历史，也不虚构上下文占用率或固定安全阈值。

## 操作授权

${hostRules}
- 仅在已有授权内提交、推送和创建 PR；满足仓库规则并通过必要审查、测试和验收后自主合并。发布、部署和破坏性操作仍需单独授权。
- 每个 PR 在合并前都要进行一次针对该 PR 最新提交的自动化代码审查，对照规格、仓库规则、差异和验证证据检查。对审查发现逐项判断：属于任务范围、能够依据现有标准确定的问题都要主动修复，即使修复方案需要作出常规技术判断；运行相关检查，并对更新后的 PR 再审查，直到没有可确定的待修问题。记录发现、判断依据、修复和审查结果。可疑发现先调查核实；只有调查后仍无法确定的问题或超出已有授权的决定，才把具体疑点、证据和已尝试的排查交给人类。未经有效审查或仍有阻断问题不得合并。

## 每批核对与停止条件

- 每批完成及结束前刷新地图开放子票、原生依赖、认领和运行中子代理，覆盖必要验收、整合及未建票的范围内工作；自己的认领不等于受阻。
- 在地图记录剩余项为“可执行／执行中／真实受阻／用户明确暂停”；受阻项注明当前证据、缺失前置、已尝试的授权内恢复路径、影响范围和最小解除动作。历史阻碍按当前规则与能力重核：区分沙箱网络／文件权限和认证故障，尝试可用连接器或获准提权；UI 操作后核实结果并刷新过期定位。
- 有可执行项就接续，有运行中任务就协调跟进。局部暂停只阻塞实际依赖它的工作，其他采集、设计、实现和检查继续。写入结果未知先回读，确认未生效才重试。单次工具失败、完成一批、耗时或写好汇报均不构成停止条件。
- 仅在以下之一成立时停止：目标及必要验收有证据完成；用户明确暂停整个努力；全部剩余项均真实受阻／明确暂停，且无可继续的代理工作。记录核对表本身不代表允许停止；停止前保存恢复指针并妥善交接子代理。
- 用中文简短汇报批次进展；最终说明对应停止条件、完成项、验证与合并状态、阻碍及用户最小行动（无需行动也说明）。区分实现、测试、原生验收、合并和发布，未执行的检查如实标记，不以推断代替验证。`;
}
