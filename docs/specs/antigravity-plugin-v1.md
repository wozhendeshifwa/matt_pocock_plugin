# MattSkillsDeck for Antigravity App 2.36+ 首版规格

本规格以当前 Codex 产品和冻结的 `vendor/mattskills-1.8.0-rc.7` 为功能基线，以 Windows Antigravity App 2.36+ 为原生验收环境。交付包含本地目录和 GitHub URL 可安装的自包含插件、MCP App、31 项任务技能、七项编排 profile、经验证的项目绑定和明确确认的发送及写入。IDE、CLI、Marketplace、PR 写入、任意 shell、MCP 内自更新和 Codex SandboxTaskView 在首版范围外。

地图交付本规格及验收矩阵。插件实现、发布与部署分别需要后续授权。下文的“须”描述实现或验收门槛，原生和外部写入目前均待验证。

## 使用场景

- 项目负责人在侧栏查看 Issue、依赖、可执行事项与 PR，切换会话时能辨认当前项目和可用动作。
- 操作者编辑建议提示词，核对目标后发送。提交写操作前可审阅影响，遇到超时可确认已发生的变化。
- 维护者通过有来源记录的自包含包安装和回滚，并在隔离夹具中验证所有写入。
- 实施负责人在明确授权的 AFK 工作中使用原生 swarm 组织并行实现、独立验证和双轴审查。

## 架构与实施顺序

1. 固定主线与 vendor 摘要。从 `shared/mattskillsdeck/` 复用 Issue、地图、PR、提示词、Git 和视图语义；缺少的共享服务通过最小宿主无关接口抽取。Codex 与 DSH 的回归保持有效。
2. 在 `prototypes/antigravity-port/` 建立唯一编辑源。可复现构建生成 `antigravity-plugin/`，含严格校验的 manifest、skills/agents/hooks、独立 MCP server、打包的 UI resource 及构建追溯信息。保留现有未跟踪草稿，验证候选后再决定替换。安装根只读，可写状态使用宿主插件数据目录，安装后无需 npm install 或额外下载。
3. 在 Windows 一次性环境验证宿主绑定、资源可见性、发送和插件安装契约。核对项目和会话一致性、视图撤销与新会话 bootstrap。若某项未证实，则保持降级并报告首版门槛缺口。采用 ADR-0005 已选候选方案：shell identity helper 读取并用 ConversationService 核验会话及项目，签发一次性 bridge token；opener 携 token 发起工具调用，PreToolUse hook 原子 claim 并记录 toolCall、conversation、project、workspace、cwd；MCP server 消费且复验 claim 后签发可撤销 view token。每次 App-only 工具调用重新验证 token、作用域和时效。冲突、重放、并发失败、过期或缺项均拒绝项目敏感能力。客户端仅渲染、请求和显示结果。
4. 完成读视图、明确发送、写操作和回滚，再接入技能与原生协作。先做跨宿主回归和受控测试，再进入原生及隔离外部写入验收。将证据附于同一构建摘要和提交。

Antigravity 2.36 注册 MCP 工具时会拼接 `mcp_<插件名>_<服务键>_<工具名>`，完整名称须符合 `[a-zA-Z0-9_-]{1,64}`。全部 `tools/list` 名称在测试中按实际 manifest 与服务键校验；App-only 工具也必须满足此限制，否则宿主会在调用前拒绝。

架构边界见 [ADR-0003](../adr/0003-shared-core-host-adapters.md)、[ADR-0005](../adr/0005-antigravity-verified-binding-and-explicit-send.md) 和 [第三宿主架构决策](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/135)。

## 产品能力与降级

| 能力 | 首版合同 | 降级 |
| --- | --- | --- |
| MCP App | `aux_pane` 主入口。可选 `global` 同一语义视图；初始未绑定。 | 宿主入口可用性单独验证。 |
| 看板、地图、Issue | 列表分页、筛选、评论分页、父子和依赖、可执行前沿、推荐动作。窄栏列表进入详情，返回保留列表状态；较宽时并排显示。 | 后端缺功能时显示原因、只读或禁用。 |
| 会话与项目 | 公开 hostContext 缺少项目及会话身份。已验证的宿主绑定才开放项目敏感读写；项目选择不授予会话权限。视图失效、切换或新会话尚未 bootstrap 时收起相应数据与动作。 | 手动/global 未绑定视图显示公共内容和显式项目选择，拒绝项目写入。 |
| 提示词 | 面板内编辑，预览完整文本、项目及当前/新会话目标，明确点「确认并发送」。成功记录宿主回执，新会话重新验证绑定。取消保留编辑，目标或文本变化使确认失效。 | 缺少未发送的宿主草稿能力；目标不可验证时仅可手动复制，送达不确定时先核对会话。 |
| Git / PR | status/diff/log；PR 列表/详情单独只读，保留基线分页限制。 | 根据后端实际能力显示。 |
| 技能、设置、诊断 | 来源、版本、状态、维护与回滚；受限的文件/目录入口；版本说明和重新安装指引。 | 文件入口缺宿主支持时提供路径；不开启自动重装。 |
| 主题与语言 | Antigravity 原生主题 token、浅色/深色和 zh/en；键盘、焦点和窄栏布局可用。 | 未知 locale 使用已支持的回退语言。 |

31 项任务技能由冻结 vendor 的 27 项和 `git-guardrails-claude-code`、`migrate-to-shoehorn`、`scaffold-exercises`、`setup-pre-commit` 构成。保留全量正文、双语描述与有效参考。以固定研究清单逐项核对 18 项等价和 13 项宿主适配，独立验证宿主发现、运行入口和所需权限。任务技能与七项编排 profile 分开计数和显示。参见 [逐项基线](https://github.com/wozhendeshifwa/matt_pocock_plugin/blob/7ef41af0ba1a8c8ed39f029e9421995d725dac48/docs/research/antigravity-codex-parity-matrix-2026-11-30.md) 和 [功能对齐决策](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/136#issuecomment-7275062640)。

固定研究清单将 `handoff` 标为等价支持，但同一行要求会话元数据由宿主注入。当前 [宿主适配表](../../antigravity-plugin/host-adaptation.md) 和技能清单测试均将它列入 13 项宿主适配；逐项验收按这份现行清单执行，不遗漏 `handoff`。

## 写入合同

| 动作组 | 入口与支持范围 |
| --- | --- |
| Issue 和地图 | Issue 详情或地图操作入口。GitHub 完整支持评论、标签增删、标签颜色、认领/撤销、标题/正文/进度、关重开、创建、父子增删、依赖增删、地图组合操作。PR 编号在 Issue 写入口拒绝。 |
| Git | Git 页。stage/unstage、commit、fetch、仅快进 pull、显式 ref push、首次发布、失败后针对已确认 origin 重推。 |
| 本地 | 设置、技能和诊断入口。workspace/标签绑定、受限技能维护与回滚、命名/交接状态、设置、日志开关与清空。 |

- 预览由服务端生成，含真实目标、变化、影响与恢复方式；单次执行计划绑定宿主作用域、操作对象、当前状态、过期时间、计划摘要及一次性确认令牌。切换项目、编辑请求、撤销或状态变化均要求新预览。执行前服务端复验并原子领取。只放行固定程序与参数，禁 shell、任意路径、跨项目目标、force push 和硬重置。
- 写后读回真实状态。区分成功、失败、部分成功和结果待核对。结果未知时锁住重复提交；核对实际效果后允许重新预览并确认剩余工作。首次发布按建仓、配置 origin、推送分别记录结果。清空日志、覆盖本地配置等预览需列出损失和备份。
- 写审计含操作 ID、目标作用域、时间、计划摘要、确认、结果与读回；与诊断开关独立。日志不含凭据、令牌和正文，按保留时间与大小轮转。仅固定范围技能维护可由用户启用自动运行；需备份、可回滚且失败可核对。
- 受控外部验收只用专用 GitHub 测试仓库或命名空间、临时 Git 仓库与本地 bare remote。真实首次发布另需夹具权限和隔离分支策略；没有安全夹具时保留缺项。主项目及其默认分支不参与写入验收。

详见 [写操作确认、审计与夹具验收标准](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/138#issuecomment-7275089531)。

## 原生协作

| 机制 | 使用条件 |
| --- | --- |
| 单 agent / 用户参与 | 单票、耦合工作、需求取舍与用户实际参与的决定。 |
| 普通 subagent | 有界研究或单模块检查；需要宿主工具隔离时使用具备对应约束的配置。 |
| `/run-workflow` | 固定流程、批量同型、结构化结果，或经宿主验证的工具约束。 |
| `/swarm` | 仅 `implement-spec`，明确逐次授权、范围已决定、2–4 条独立编辑流及一名独立 verifier。 |

原生 coordinator 使用公开 brief 和 `main` 消息板。简报含角色、作用域、文件边界、基线 SHA、工作区模式及交付确认。每个 worker 加载一个 profile、零至两个兼容任务技能，不嵌套派工；缺失或不兼容则拒绝。Profile 与 brief 是协作合同，强制权限隔离由支持该能力的宿主机制提供。入口按 [原生 swarm 编排决策](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/137) 的逐技能表执行。

- `swarm-orchestrator` 负责准入、记录、调度和交付。按需 researcher 提供证据；implementer 用 `share` 或 `branch`，从同一基线各自提交；verifier 用 `inherit`，绑定受测提交。每批最多 4 位实现者和 1 位 verifier。
- Integrator 串行写本地 `integration/<run>`，依赖优先、同层按票号。机械冲突由集成人处理，语义冲突退回作者或用户。最终 SHA 先验证，再独立完成 Standards 和 Spec 两轴审查；新提交使受影响证据失效。
- 结构化结果含角色、范围、状态、基线 SHA、结果 SHA、证据、阻碍与下一步。保留 board、分支、测试与报告；核对提交保留后才允许清理工作区。共享返工上限两轮；暂停、配额、重启与通信失败记录真实状态。交付本地分支，不自动写 main、push 或更新 PR。完成以 [done]、报告和 Git 证据核对，不依赖宿主内部事件。参见 [ADR-0004](../adr/0004-swarm-skill-library-orchestration.md)。

## 验收矩阵

优先通过共享视图和 MCP 工具等正常入口做行为验证。用现有 Codex 共享测试和 DSH 受控主机测试作为回归，Antigravity 宿主边界再由一次性 App 配置验证。真实写入以隔离仓库和文件系统的读回为准。

| 验收项 | 静态与自动化 | Windows 原生和外部证据 |
| --- | --- | --- |
| 安装与回滚 | manifest、入口、资源清单、摘要、重复构建、只读插件根；验证包自包含。 | 本地目录和 GitHub URL 均在干净配置安装、启动和回滚；记录可用 URL、版本、实际资源和既有配置恢复。 |
| App 与导航 | 共享行为回归，分页、操作可达性、theme/locale、窄栏溢出、键盘焦点。 | 实际 aux pane 与可用的 global；320/420/宽栏、深浅色、zh/en，录制列表→详情→返回、地图依赖与能力状态。 |
| 绑定与隔离 | 受控并行会话、变更/过期/撤销、未绑定、重载、防重复消费和 Windows 文件语义。 | 两项目、两会话同时执行正常绑定和取消/切换；记录实际 hook / App-only 工具时序、仅对应作用域可用、worker 作用域及新会话 bootstrap。 |
| 提示词 | 编辑、取消、过期、目标变更、重复点击、失败与未知结果；模拟回执分态。 | 两个当前/新目标分别核对点击前后消息数量、发送文本与项目归属；从新会话验证重新绑定、失败后手动复制。 |
| 技能与 profile | 31＋7 独立计数、名称唯一、描述及引用完整、固定来源、组合校验。 | 安装后发现全部条目；执行每项宿主适配入口的最小流程，代表性纯技能与编排 worker 可见性分别取证。 |
| Issue 写 | 所有动作的授权、预览差异、失效与分步读回；组合中途失败。 | 专用 GitHub 测试仓库逐项执行，记录 Issue/对象链接与前后读回。验证取消、未绑定、切换和重复确认不能产生额外记录。 |
| Git 写 | 检验固定操作、路径边界、快进语义、远端变更、部分成功、重复请求；初始化首次发布分步记录。 | 临时工作树和 bare remote 逐项核对 index、HEAD、ref；首次发布外部步骤在专用授权夹具单独取证。 |
| 设置与日志 | 写前备份、并发、轮转、回滚与路径规范化；检查脱敏。 | 临时数据根逐项核对设置、绑定、命名/交接、日志和技能维护的实际前后变化及恢复。 |
| Swarm | 入选规则、非法组合、阶段边界、两轮上限、证据校验；Codex/DSH 回归。 | 一次性仓库两个独立实施工作流、2 implementers、1 verifier，再串行集成及两轴审查。一张 HITL 票由主 agent 与真人实际参与验证并保留独立对话证据，worker 不代替真人决策；没有真人参与时该验收项保持待验。保存 board、工作区模式、各 SHA、测试、审查、失败与保留结果；核对主分支、远端及 PR 未变。 |

Windows 必须采集实际宿主版本、提交/构建摘要、测试夹具、入口、动作、预期、所见状态和证据位置。分别记录静态检查、自动化或受控回放、原生窗口、真实外部写入。Linux/macOS 做自动化检查并标明无原生证据。无法安全模拟的配额、停机或宿主能力按缺项记录，不能用受控回放抵扣必需原生证据。参见 [原生验收矩阵与交付边界](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/139)。

## 证据索引

2026-12-01 的共享 UI 切片：Antigravity 使用共享 React `ProjectContent` 渲染项目读视图；三个宿主的列表行、标题、地图层级与依赖、Issue 正文及评论共用 `ProjectRow`、`ProjectIdentity`、`ProjectBody`、`ProjectDetailContent`。共享类名与颜色变量保持宿主中立，Codex/DSH 经宿主映射保留原视觉。各宿主的数据、动作、发送和写入确认仍由适配器注入。受控检查和原生窗口证据分别记录于原生验收文档；受控回归不能替代完整原生、安装或外部写入验收。后续范围仍按 [#154](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/154) 核对。

- [主线地图](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/130)
- [插件、MCP App 与会话契约研究](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/131)
- [原生 swarm 契约研究](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/132)
- [侧栏、提示词确认和隔离写入原型及受控验证](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/134#issuecomment-7275160939)
- [宿主绑定候选研究](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/141)
