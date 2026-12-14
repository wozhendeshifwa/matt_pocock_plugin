# MattSkillsDeck DSH 首版规格与验收矩阵

历史首版已实现并完成视觉一致性验收。该结论仅适用于当时的安装包和宿主版本。软件工厂 V4 候选仍待 [#174 双端原生验收](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/174)。

决定日期：2026-11-30
对应决策票：[决策：确定 DSH 首版能力对齐、降级与验收矩阵](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/121)

## 决策来源

以下内容均为 **AI 根据用户预先授权作出的决定**，不是用户讨论结论，也不是原生验收结果。用户授权静默输入并要求在仓库规则、目标和一手证据足以决定时继续。重要取舍按推荐方案裁定。

本规格依赖三张已关闭研究票：

- [研究：核实 DSH 插件包、UI 槽位与本地运行契约](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/119)
- [研究：盘点当前 Codex 版与 DSH 上游插件的真实能力差异](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/120)
- [研究：核实 DSH Desktop 的项目身份、会话草稿与本地数据契约](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/122)

## 固定基线

首版实现与验收固定使用：

- DSH Desktop / bundled runtime `0.2.2-rc.5`
- `app.asar` SHA-256 `83056CD15D2BD3D42C076362DFB07D2C4B920D579F1C374680DD34BBF2A2877D`
- 上游代码基线 `vendor/mattskills-1.8.0-rc.7`
- 当前 Codex 适配作为回归基线，不因新增 DSH 包而退回或重写

版本或摘要变化后，旧证据只作历史参考。新候选须重新核对实际加载的版本、安装路径与包摘要，完成受影响入口的原生验收后才能宣称通过。不得使用 `@latest` 自动安装 DSH 插件，因为当前 npm `latest` 与 `beta` 都指向 `1.9.0-beta.33`。

## 产品边界

### 交付物

本地 DSH bundle 使用独立源码目录和可复现构建。软件工厂 V4 当前候选为 `mattskillsdeck-dsh@0.1.0-local.24`，Codex 与 DSH 两端实际加载和交互结果待 #174 记录。

1. 声明 `dsh.bundle.patch`，Host 与客户端半分离；
2. 复用冻结的 `vendor/mattskills-1.8.0-rc.7` 领域与渲染代码；
3. 使用 DSH 原生 slots、Session/Workspace、skills、theme、locale、storage 和 plugin manager；
4. 不覆盖现有 `dsh-mattpocock-skills-deck@1.8.0-rc.7` 安装；
5. 通过本地目录或本地 tarball 安装，不发布 npm 包。

### 代码归属与构建路径

| 路径 | 职责 | 修改规则 |
| --- | --- | --- |
| `shared/mattskillsdeck/` | 宿主无关 tracker、协议、提示词、地图、Git 纯逻辑、面板壳和样式 | 只能依赖 Node/Web 标准能力，不得导入 Codex MCP 或 DSH Cordis |
| `prototypes/dsh-port/` | DSH `package.json`、`cordis.patch.yml`、Host/Client 入口、DSH 服务适配器与测试 | DSH 专属代码的唯一新增位置 |
| `prototypes/upstream-port/` | 现有 Codex MCP Apps 适配 | 保留并继续作为 Codex 回归基线；共享模块迁移时不改变现有对外行为 |
| `vendor/mattskills-1.8.0-rc.7/` | 冻结的上游兼容源 | 只读；构建时读取，不整体改写、不用新包覆盖 |
| `.scratch/dsh-port/package/` | 构建出的待安装包目录 | 生成物，不提交 |
| `.scratch/dsh-port/mattskillsdeck-dsh-0.1.0-local.24.tgz` | 本地验收 tarball | 生成物，记录 SHA-256，不发布 |

`prototypes/dsh-port/build.mjs` 负责校验 vendor 摘要、复制 DSH 包声明和共享模块、生成两个入口并打包。构建失败不得留下可被误安装的半成品。

### 架构决定

采用 **共享领域核心 + 两个薄宿主适配器**：

- 共享：tracker 数据形状、Issue/map/PR 纯逻辑、提示词目录、依赖/层级计算、版本控制解析、`deck_*` 业务契约、快照与缓存不变量。
- DSH 适配器：原生 UI slots、`SessionId`/Workspace、`uiWorkspace.startSession`、草稿初始化、skills provider、settings、plugin manager、DSH 写审阅与恢复。
- Codex 适配器：现有 MCP Apps、thread/cwd 身份、`ui/message` 草稿、MCP tools、当前写闸与宿主审批。

DSH 与 Codex 必须渲染同一套适配后的 vendor React 页面、共享面板壳和插件主题覆盖。两端分别注入 Session、Workspace、仓库身份、草稿回执和写入确认；DSH 不得再维护独立的 `msd-*` 页面作为视觉实现。

架构全文见 [ADR-0003](../adr/0003-shared-core-host-adapters.md)。

### 视觉一致边界

- 唯一基准为当前 Codex 插件内容区，而不是 DSH 宿主外框。
- 固定数据、320px 内容宽度、light/dark 和 zh/en 时，组件层级、文本、控件顺序、颜色、间距和尺寸一致。
- 允许差异只有：宿主外框/标签、DSH 输入区状态胶囊位置、系统字体抗锯齿、必要的 Session/聊天术语，以及宿主恢复/权限提示。
- 公共功能之外，Codex 独有的 Sandcastle、沙箱任务和对应顶层页面不通过伪造 UI 补齐。

## 功能承诺

优先级：

- **P0**：首版必须实现并验收；缺失即首版失败。
- **P1**：首版保留已有能力，但不作为安装阻断；缺口必须显式显示。
- **延后**：首版不承诺，不能显示成已支持。

### P0

| 功能面 | 首版承诺 | 宿主实现 | 验收证据 |
| --- | --- | --- | --- |
| 看板与列表 | 真实 GitHub Issue、地图置顶、筛选、分页、关闭项折叠、规格子票聚合 | 右侧栏主 tab + 共享 tracker | 自动化 + DSH 原生 |
| Issue 详情 | 正文、评论分页、父子/子票、阻塞、标签、认领和动作 | 右侧栏详情视图 | 自动化 + DSH 原生 |
| 地图 | 目的地、决策索引、开放子票、原生阻塞、frontier、迷雾 | 右侧栏地图视图 | 自动化 + DSH 原生 |
| 场景动作与提示词 | 研究、原型、讨论、执行、交接等按标签生成；地图支持完整/检查模式 | 共享提示词目录 + DSH 草稿端口 | 自动化 + 受控回放 |
| 当前聊天草稿 | 追加到当前 Session 并保留已有输入；用户可显式选择 `keep`/`replace`；不自动发送 | `requestDraftInitialization` / `inputActions` | 自动化 + DSH 原生 |
| 新聊天草稿 | 创建或复用目标 Workspace 的 blank Session，追加草稿并保留已有输入，不自动发送；必须取得 `applied/preserved/blocked` | `connectWorkspace` + `retain` + `requestDraftInitialization` + `openSession` | 自动化 + DSH 原生 |
| 项目跟随 | session-scoped 槽位按当前 `SessionId` 的 canonical Workspace 解析项目 | Workspace registry + Session summary | 自动化 + DSH 原生 |
| 状态栏 | 当前 Session 的可接、阻塞、运行和待处理摘要 | `conversation.input.dock` | 自动化 + DSH 原生 |
| 设置 | 后端、布局、日志、更新说明和恢复状态 | `settings.plugins.tab` + `settings.section` | 自动化 + DSH 原生 |
| 主题 | 随 DSH light/dark 与主题 token 实时变化 | `ctx.theme` / `--dsw-*` | 自动化 + DSH 原生 |
| locale | zh/en 随 DSH locale 立即切换 | `ctx.locale` | 自动化 + DSH 原生 |
| 响应式 | 右侧栏、状态 dock、设置页在窄宽下可操作；宿主提供原生缩放入口时，在高缩放下仍可操作 | DSH 原生布局与宿主缩放能力 | 受控检查 + DSH 原生；宿主未提供缩放入口时记录该边界与受控布局结果 |
| 技能页 | 列出并读取 31 项：vendor 27 项 + 4 项辅助技能；明确来源与 catalog 完整性 | `ctx.skills.registerProvider` / `register` + 配置的辅助技能源 | 自动化 + DSH 原生 |
| 版本管理读取 | status、diff、log、分支和提交历史 | DSH 子进程 + 共享 git 解析 | 自动化 + DSH 原生 |
| 版本管理写入 | stage、unstage、commit、fetch、pull、push；固定 argv、确认和审计 | DSH write policy | 自动化 + DSH 原生确认 |
| PR | 只读列表、状态和详情 | 共享 tracker + 右侧栏 | 自动化 + DSH 原生 |
| Issue 写操作 | 评论、标签、认领、标题/正文、关闭/重开、创建、父子与原生依赖 | 固定 `gh` 模板 + 当次确认 + 审计 | 自动化 + DSH 原生确认 |
| 多后端 UI | 保留 GitHub、Markdown、GitLab、Other 选择入口 | 共享 registry | 自动化 |
| 安装与诊断 | 由 DSH plugin manager 安装/更新；显示 profile 或启动错误 | DSH plugin manager + Host logger | 自动化 + DSH 原生 |
| 视觉一致 | 共享面板壳和插件主题覆盖的精确边界检查；同一适配后 vendor 视图；宿主数据形状夹具 | 320px 内容宽度下与 Codex 并排检查组件层级、换行、标签和动作；最终用户确认 |

### P1

| 功能面 | 保留内容 | 降级条件 |
| --- | --- | --- |
| 全局面板 | 可显示跨 Workspace 的地图/Issue 概览 | 没有 Session scope；必须显式选择 Workspace，不能自动跟随最近项目 |
| Markdown 后端 | 读取和预览 | 不作为首版发布门槛；写入需后续验收 |
| GitLab 后端 | 保留入口和兼容代码 | 不承诺稳定读写；状态显示“预览/未验收” |
| 日志页 | 查看插件私有日志和 DSH 诊断路径 | 不假定 DSH 有统一第三方日志 UI；缺失入口必须显式显示 |

### 明确延后或降级

| 能力 | 决定 | 理由 |
| --- | --- | --- |
| 自动执行独立任务并显示结果卡 | 延后 | 当前 Codex 基线只写宿主草稿；DSH 虽可 prompt/observe，但首版不扩大动作语义 |
| PR 关闭或合并 | 延后 | 当前上游与 Codex 基线都没有这两个动作 |
| SandboxTaskView / Sandcastle 任务 | 延后 | 属当前 Codex 产品扩展，不是 DSH 对齐要求 |
| 最近项目冒充全局当前项目 | 不支持 | Global panel 没有 Session；必须显式选择 Workspace |
| projectless Session 加载项目看板 | 不支持 | identity 缺失时 fail closed |
| 跨设备草稿同步 | 不支持 | DSH 草稿在 renderer localStorage，不进入 Session log |
| 插件代码微沙箱 | 宿主不支持 | 插件与 Desktop Host 同 Electron Node-mode 进程 |
| npm `1.7.51` 降级替代 | 不采用 | 缺少 rc7 中文技能、规格子票、权限与安全能力 |
| npm `1.9.0-beta.33` 作为稳定基线 | 不采用 | beta 可作为未来架构参考，不能作为首版稳定承诺 |

## 身份、草稿和写入规则

1. `SessionId` 是聊天与 Agent 身份；不把 DSH Session 映射成 Codex thread。
2. 项目身份只接受当前 Session 的 canonical Workspace path 与 `SessionHeader.cwd` 一致性。缺失、冲突或 projectless 时 fail closed。
3. 当前和新 Session 的默认行为都是 `append`，与当前 Codex 的“追加并保留已有输入”一致；`keep`、`replace` 只能由用户在该次动作中显式选择。
4. 草稿初始化返回值 `applied`、`preserved`、`blocked` 必须原样反馈。附件永远不由文本替换清除。
5. `uiWorkspace.startSession` 可以承载面向用户的便捷打开，但可靠结果路径必须使用 `connectWorkspace`、精确 `SessionBinding` 的 `requestDraftInitialization` 和 `openSession`；不能把 `void` 返回写成已填入。
6. 当前草稿与新 Session 草稿都不得调用 `submit`/`prompt`。产品和测试文案必须写“已填入草稿，未发送”。
7. 所有外部写沿用固定 argv 白名单；禁止把模型提供的任意字符串交给 shell。
8. 外部 GitHub 写、Git push、关闭 Issue、删除日志和缓存清理需要当次确认。
9. 写路径、数据根和项目根必须 canonicalize 后验证；不允许跨项目、跨插件或用户目录越界。
10. 写审计记录方法、项目哈希、确认来源、结果和内容哈希，不记录 token、凭据、完整正文或无关绝对路径。
11. 凭据只通过 `ctx.credentials`；不得读取或复制 `.credentials.yaml`。
12. 插件自有数据使用带 schema/version 的 `storageDomain`，或固定在 `<profileContext.home>` 下的唯一命名空间；升级前备份，失败可回滚。

### `web` profile 兼容

同一个 bundle 保持 `dsh.client.platform: "web"`，并继续声明可在 `web` profile 安装。首版只要求打包、manifest、Host/Client import 和共享逻辑在 `web` profile 的静态/受控检查中兼容；`dsh web` 的真实交互和发布不是首版门槛。

## 验收矩阵

证据等级不可互相替代：

- **静态/代码检查**：证明实现形状和契约存在。
- **自动化/受控回放**：证明纯逻辑、状态迁移、请求组成和失败路径。
- **DSH 原生桌面**：证明真实宿主加载、布局、交互和持久化。

| 验收面 | 自动门槛 | 原生桌面门槛 |
| --- | --- | --- |
| 包与构建 | 可重复打包；manifest/patch/client/host 入口齐全；校验 vendor 摘要 | DSH 插件页识别版本并显示启用中的包组件；Host ready 状态与 Client UI 均实际可见 |
| 项目身份 | Workspace/cwd 一致、冲突、缺失、projectless 用例 | 同 Workspace 两 Session 共享项目；另一 Workspace 不串数据；未分组 fail closed |
| 当前草稿 | keep/append/replace/applied/preserved/blocked 全矩阵 | 当前输入框出现目标文本；已有草稿按选择保留；不自动发送 |
| 新草稿 | target Workspace、blank 复用/创建、失败通知 | 新 Session 打开到目标项目；草稿可见；仍停在未发送状态 |
| 看板/地图 | Issue、分页、父子、阻塞、frontier、失败恢复夹具 | 右侧栏加载真实 Issue 与地图；关闭重开保持可用 |
| 状态 dock | 窄宽、长文本、空状态和计数 | session-scoped 状态胶囊可见且不越出输入区 |
| 设置 | schema、默认值、保存失败、恢复 | 插件设置 tab/section 可达；保存后重开仍生效 |
| 主题/locale | light/dark token、zh/en 字典和即时替换 | 切换 DSH 主题和语言，已挂载面板即时正确刷新 |
| 技能 | provider catalog 完整/损坏、同名优先级、正文读取 | 技能页显示实际可用数量和来源；选择一个技能为草稿引用，不自动加载 |
| 版本控制 | argv 白名单、路径越界、force 拒绝、大 diff | status/diff/log 可见；一次受控 stage/commit 后审计存在 |
| GitHub 写 | 固定 API/argv、确认、审计、失败不重试 | 在测试仓库提交评论或标签；用户确认可见；原项目不变 |
| PR | 开放/合并/空状态；只读操作；首屏评论可用，评论继续分页明确标为已知限制 | PR 页可打开，无关闭/合并按钮；不宣称完整评论读能力 |
| 恢复 | profile manifest/lockfile 恢复、数据版本回滚 | import/启动失败由 DSH plugin manager 或原生 recovery 显示；插件成功运行后只负责自身数据 schema/备份/恢复；profile patch 有宿主备份 |
| Codex 回归 | 现有 `npm run check` 全部通过；Windows symlink 用例按既有条件跳过 | 不在本次重复建立 Codex UI 验收，但必须保留现有用户改动与配置 |
| 响应式 | 窄宽、长文本和 CSS 受控缩放夹具 | 窄宽或可调整窗口下仍可读取和操作；若宿主没有原生缩放入口，记录菜单/快捷方式证据，不把 CSS 受控结果写成原生高缩放通过 |

DSH `0.2.2-rc.5` 的插件管理器把 bundle 显示为一个“运行中”组件，不会稳定提供两个可点击的 Host/Client 行。因此该门槛以原生组件运行状态、Host `ready` 数据和 Client 面板实际挂载三者共同取证，不伪造不存在的 UI 行。

## 首批证据计划

1. 在隔离 worktree 完成源码、单元/受控回放和现有 Codex 回归。
2. 创建本地 tarball，记录 SHA-256。
3. 备份 `desktop` profile 的 `package.json`、`pnpm-lock.yaml`、`cordis.patch.yml` 和插件自有数据根。
4. 在固定 DSH `0.2.2-rc.5` 安装候选；记录 plugin-manager 结果、Host/Client 日志和实际面板证据。
5. 默认在验收后恢复验收前的 `package.json`、`pnpm-lock.yaml`、`cordis.patch.yml` 和临时 UI 设置；若要保留候选安装，单独记录“已保留”、版本、SHA 和恢复方法。
6. 发布、部署、npm 推送和破坏性清理均不在本次授权内。

## 完成定义

本规格的实施完成必须同时满足：

- P0 实现存在并有自动化或受控回放证据；
- DSH 原生矩阵中的首版门槛全部通过；
- 当前 Codex 适配无已知回归；
- 已知 P1/延后项在 UI 与文档中如实显示；
- 代码审查、集成检查、提交和合并状态分别记录；
- 未执行的发布或部署明确标记为未执行。
