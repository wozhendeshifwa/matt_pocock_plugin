# 研究：当前 Codex 版与 DSH 上游插件的真实能力差异

日期：2026-11-30

对应地图：[规划 MattSkillsDeck 从 Codex 本地移植到 DeepSeek Harness](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/118)

对应决策票：[决策：确定 DSH 首版能力对齐、降级与验收矩阵](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/121)

## 结论先行

1. **当前没有可以同时满足“正式稳定发布”和“覆盖当前 Codex 基线”的 DSH 插件版本。** npm 的最新非预发布版本是 `1.7.51`；仓库冻结基线是 `1.8.0-rc.7`；npm 的 `latest` 与 `beta` 当前都指向 `1.9.0-beta.33`。DSH 宿主自身也只有预发布版本，`latest` 为 `0.2.2-rc.5`。
2. `1.7.51` 不是 `1.8.0-rc.7` 的安全替代。两者共有的 313 个路径中有 171 个内容不同；`1.8.0-rc.7` 还多出 43 个文件，包括 27 份中文技能正文、`skillDoc`、原生规格子票、仓库权限和出站准入等实现。直接用 `1.7.51` 重做首版会造成能力与安全回归。
3. `1.9.0-beta.33` 已把实现拆成 `deck/`、`tracker/`、`refresh/` 等模块，并声明 GitHub 与 GitLab、技能 v1.3.2；这是未来共享核心的重要参考，但仍是 beta，不能冒充稳定基线。
4. 当前 Codex 版已经事实采用“共享上游核心 + Codex 宿主适配”的路线：保留 vendor 客户端与 tracker，在构建期做 15 个明确适配边界，并由 MCP/Node 层补齐宿主服务。它不是另一套完整产品实现。
5. 推荐决策方向是**共享核心、双薄宿主适配器**：共享 tracker、地图规则、提示词目录、版本控制解析、纯状态机和 MCP 工具契约；DSH 与 Codex 分别拥有入口、会话/草稿、技能来源、审批和安装更新实现。不要在 DSH 包内长期塞 Codex 分支，也不要再维护一套无共同边界的产品分叉。
6. 首版若必须选用非预发布 npm 版本，只能把 `1.7.51` 作为“可安装稳定候选”，不能把它写成“当前 Codex 版完整对齐”。若目标是按地图 Notes 完整对齐当前产品基线，则应使用精确 pin 的 `1.8.0-rc.7` 兼容候选，或等待包含其能力的正式版本；禁止使用 `@latest` 自动落到 beta。

## 版本与来源核对

核对时间：2026-11-30。版本元数据来自 npm registry，源码来自 registry 发布 tarball、GitHub 标签 `v1.7.51` 和仓库冻结的 `vendor/mattskills-1.8.0-rc.7`。

| 角色 | 版本 | 发布时间（UTC） | 发布内容 | 用途 |
| --- | --- | --- | --- | --- |
| 最新非预发布 DSH 插件 | `1.7.51` | 2026-10-09 02:05:55 | 313 个文件，4,530,598 bytes，随包技能 `v1.3.1`，依赖 `dsh-plugin-update@^0.9.0` | 唯一最新非预发布候选；不能直接等同当前 Codex 基线 |
| 当前 Codex 冻结基线上游 | `1.8.0-rc.7` | 2026-10-11 05:32:51 | registry 355 个文件，4,942,027 bytes；本地 vendor 另含完整性清单，目录共 356 个文件；随包技能 `v1.3.1`，依赖 `dsh-plugin-update@^0.12.0` | 当前 Codex 适配实际构建来源 |
| npm `latest` / `beta` | `1.9.0-beta.33` | 2026-11-01 04:22:37 | 672 个文件，7,774,822 bytes，随包技能 `v1.3.2`，依赖 `dsh-log@0.4.1`、`dsh-plugin-update@^0.18.39`、`yaml@^2.9.1` | 未来架构与功能旁证，不是稳定发布 |
| DSH 宿主 `@deepseek-ai/dsh` | `latest = 0.2.2-rc.5` | npm 当前标签 | npm 共 49 个版本、0 个不含预发布后缀的版本；`engines.node >=24.9.0` | 说明“稳定”只能相对命名，宿主本身仍处 RC 通道 |

发布包标识：

- `1.7.51`：sha1 `daed828ab713a06502fc6faa03dd557eb97720fc`，integrity `sha512-JwDu+a+qVkNuK4e1+mV5ecI5bch4YHNIlqnklV7Rb+IjB6PpbeQD80Ag0ZC31usFJp+ZwwDz8O7LXlVqTuMZlw==`。
- `1.8.0-rc.7`：sha1 `e11b9f07189c8ea91eb72c80c84aa673c42c2d84`，integrity `sha512-IVKe6ewJJ1EOXBJCwRqU6Y/KC37s7wVRR08P5wjEo2+bDEW5uiuekR22IGN3/E+XmZyyvZVY7KkmymwxVI4nuw==`。
- `1.9.0-beta.33`：sha1 `9c42bbff4f329be7806afa35eee25776beeb643e`，integrity `sha512-XQjjdyEqhTiFoaUN5KG5bXkYwAFwUdq10K+v1KMczuRUi4ErUbOZVp8gZ4Zp7P6up5N6DXrKa/SBX0oMtUemKg==`。

可复现命令：

```powershell
npm view dsh-mattpocock-skills-deck dist-tags versions time dist --json
npm view @deepseek-ai/dsh dist-tags versions engines --json
npm pack dsh-mattpocock-skills-deck@1.7.51
npm pack dsh-mattpocock-skills-deck@1.9.0-beta.33
git clone --depth 1 --branch v1.7.51 https://github.com/FeatherHunter/dsh-mattpocock-skills-deck.git
```

本次获取的 tarball 与 clone 位于隔离 worktree 的 `.research-artifacts/`，未提交；没有安装 DSH 插件、没有覆盖当前 DSH 安装、没有修改用户配置或数据。

## 当前 Codex 基线的实现形状

当前代码明确以 `1.8.0-rc.7` 为输入：

- [build.mjs](../../prototypes/upstream-port/build.mjs#L27) 读取冻结 vendor client；
- [build.mjs](../../prototypes/upstream-port/build.mjs#L108-L119) 在清单中锁定上游版本、原始哈希及 15 个适配边界；
- 适配涵盖聊天草稿、场景提示词、技能来源、直接 Issue 动作、评论分页、底部动作栏、规格子票、版本控制路径和原生视觉；
- [browser-runtime.mjs](../../prototypes/upstream-port/browser-runtime.mjs#L30-L47) 把 DSH 的状态栏、运行面板和设置页组件收进 Codex 面板标签；
- [native-draft-outputs.mjs](../../prototypes/upstream-port/native-draft-outputs.mjs#L3-L52) 用 `ui/message` 填当前聊天，用项目绑定的 `codex://new` 填新聊天；
- [skills-service.mjs](../../prototypes/upstream-port/skills-service.mjs#L61-L160) 提供 Codex 专用技能来源与正文服务；
- [write-policy.mjs](../../prototypes/upstream-port/write-policy.mjs#L13-L24) 和 [graph-write-gate.mjs](../../prototypes/upstream-port/graph-write-gate.mjs#L1-L52) 管住外部写、原生父子和依赖边；
- [theme.css](../../prototypes/upstream-port/theme.css#L1-L30) 把 Codex 的 `--color-*` / 旧别名映射为上游 `--dsw-*`。

这意味着可供 DSH 移植复用的最大资产不是画出来的截图，而是 vendor 内的领域与渲染代码。Codex 适配本身则是宿主端口、数据身份、安全策略和验收夹具的集合。

## `1.7.51`、`1.8.0-rc.7` 与 `1.9.0-beta.33` 的版本差异

### `1.7.51` -> `1.8.0-rc.7`

- 文件规模从 313 增至 356（本地含 integrity 清单），解包大小从约 4.53 MB 增至约 5.00 MB。
- `1.8.0-rc.7` 多出 43 个路径：27 份 `SKILL.zh.md`，以及 `lib/skillDoc.js`、`lib/skillProbeCache.js`、GitHub 原生规格子票、仓库权限、执行信封、出站准入、workspace ownership 等。
- `1.8.0-rc.7` 的 `lib/client.js` 为 30,137 行、1,911,669 bytes；`1.7.51` 为 27,919 行、1,771,077 bytes。
- `CHANGELOG.md` 没有反映这两天内的代码差异，不能依赖 changelog 判断可替换性。
- 两者 `package.json` 的 DSH engine 都是 `>=0.2.0-rc.2`，但依赖分别锁定 `dsh-plugin-update@^0.9.0` 与 `^0.12.0`。
- 当前 Codex 版依赖 `spec-children.js` 的原生规格子票、仓库写权限判断、原生关系写闸等 rc7 能力；退回 `1.7.51` 会丢失这些能力或要求重新移植。

因此，`1.7.51` 可以作为“最新非预发布包”接受安装冒烟，但不能被描述为“与当前 Codex 基线等价”。

### `1.8.0-rc.7` -> `1.9.0-beta.33`

- `1.9.0-beta.33` 的发布包增至 672 个文件、约 7.77 MB，新增中英双语技能、`deck/`、`tracker/`、`refresh/` 分层及更细的 contract/kernel/rooms 结构。
- 它把随包技能升级到 `v1.3.2`，依赖升级为 `dsh-plugin-update@^0.18.39`，并新增 `dsh-log`、`yaml`。
- beta changelog 明确记录 GitLab 已经可选、Markdown 仍为预览、大量真实机器与安全修复。
- 它仍是 beta。除非后续用相同 DSH 宿主做完整安装、读写和回归，否则不能把 beta 的声明直接计入首版稳定承诺。

## 逐功能差异矩阵

分类含义：

- **共享**：上游领域/渲染代码可直接或有条件复用。
- **适配**：能力保留，但必须替换宿主调用。
- **重写**：语义或安全边界不同，应单独实现。
- **暂不在基线**：当前产品或上游快照本身没有完成，不能作为首版承诺。

| 功能面 | 当前 Codex 产品基线 | DSH 上游现状 | 差异与迁移含义 | 结论 |
| --- | --- | --- | --- | --- |
| 看板与列表 | 真实 GitHub Issue、筛选、分页、关闭折叠、规格子票聚合和直接动作已存在；有真实数据与 DOM 回归。 | `1.7.51` / rc7 都提供 `DeckSidebarTab`、`ListTab`、tracker 快照与后端查询。 | 页面和筛选规则可复用；Codex 的身份、RPC、缓存、根目录和动作出口要替换。 | **共享 + 薄适配** |
| Issue 详情 | 正文、评论、父子/子票、阻塞、评论提交、复制链接与底部动作已存在；评论分页和直接草稿动作是 Codex 额外改造。 | `IssueDetail`、`issueDetail`、`commentThreads` 已内置。 | 必须保留原数据读取与渲染，不要用摘要或本地缓存冒充正文。Codex 的评论分页修复应回移为共享质量修复。 | **共享 + Codex 动作适配** |
| 地图 | 分层、frontier、阻塞、迷雾、目标/决策索引、原生依赖边和地图执行草稿已存在；Codex 增加原生键归一化与执行模式选择。 | `MapDetail`、`mapBody`、`mapTickets`、`ticketGrouping` 已内置；rc7 快照读原生依赖。 | DSH 可将 slot/session 换成自身原生服务；Codex 的“执行模式”选择是产品新增，不应硬编码进 DSH 基础组件。 | **共享核心，动作分流** |
| 版本管理 | 读取、diff、历史、stage/unstage/commit/fetch/pull/push、拒绝 force/越界路径、显示完整路径均已有实现与测试。 | 上游同一组 `wf.git*` RPC、版本控制组件与子进程服务。 | Git 解析和 UI 共享；权限、argv 白名单、工具审批、审计和进程沙箱必须由宿主实现。 | **共享 + 重写执行端口** |
| Pull Request | 上游只读 PR 页已在 Codex 验证，含 open/merged 状态、空状态、PR 评论；详情没有关闭/合并动作。 | `1.7.51`/rc7 提供 PR tab 和只读详情。 | 不要把“能列 PR”写成“能管理 PR”。关闭/合并双方都不是当前基线，若需要应另立产品能力。 | **共享；关闭/合并暂不在基线** |
| 技能页 | 当前实际管理 31 项：上游 27 项 + 4 项辅助技能；可与 Codex 已安装文件共用，正文来源和实际加载状态分开显示。 | `1.7.51`/rc7 随包 27 项技能 `v1.3.1`，通过 DSH `skills.registerProvider` 注册。 | 技能 UI 可复用；来源模型完全不同。DSH 应使用宿主的 provider/profile；Codex 的“shared-installed / actualLoad unknown”不能原样搬到 DSH。 | **可复用 UI，宿主来源重写** |
| 技能正文与语种 | Codex 当前读取共用的官方库；2026-11-28 验收记录为官方 `v1.3.2` revision `bbadaa631c37af594e5a05c9cefacd9956136b18`，目录扩展为 31 项；`actualLoad` 仍不能证明当前聊天已加载。 | `1.7.51`/rc7 随包 `v1.3.1`；rc7 新增 27 份中文技能正文和 `skillDoc`，而 `1.7.51` 只有英文正文。beta.33 升级到 `v1.3.2`。 | 三方技能文本并不相同。若 DSH 首版用 `1.7.51`，中文技能正文会发生可见回退；如果迁移 rc7，需要明确 `mdZh` 路径和版本 pin；共享库不能只按同名技能判断等价。 | **rc7 明显领先；需版本级验收** |
| 动作与场景提示词 | Issue 动作、地图模式、当前/新聊天、审查、研究、修复、交接等由 Codex 的 v2 请求层生成，并带宿主能力门控。 | 上游有统一 `PROMPTS` 表、row action 识别、场景模板与后端占位符。 | 提示词文本和标签判定可共享，但发送目标、技能来源核验、当前/新聊天语义必须适配。Codex 已加入的“模式选择”是增量能力。 | **共享目录，适配生成/投递** |
| 当前聊天草稿 | `ui/message` + `send:false` 追加到当前 composer；不自动发送；身份变化时停止。 | DSH 通过 `ctx` / host 注入当前会话，原生输入框可直接放入文本。 | 视图调用可共享，底层不能共享。Codex 没有 DSH 的进程内会话服务。 | **宿主专属** |
| 新聊天 / 新会话 | Codex 使用 `codex://new` 深链，携带已验证的 source project、path、prompt；2026-11-27 已原生验收项目与完整文本，未发送；仍没有原子目标回执或可靠机器读回。 | DSH `openTextInNewSession` 可调用 `sessions.create` / workspace，实际创建并定位会话、绑定工作区和标题。 | 这是最大语义差异：Codex 是“打开项目绑定的未发送草稿”，DSH 是“创建/定位宿主会话”。验收标准必须分别定义。 | **完全分离的宿主端口** |
| 项目跟随 | Codex 以每次 `tools/call` 的 thread identity 为入口，优先读 `state_5.sqlite.threads.cwd`，项目外或歧义时 fail closed；同项目聊天共享项目根。 | DSH 通过 `sessions` / `workspaces` / `sidebarRightTabs` 原生连接当前会话和工作区。 | 不能把 Codex 的 thread/cwd 解析搬到 DSH，也不能把 DSH 的会话对象假造成 Codex thread。 | **重写身份端口** |
| 状态与运行 | Codex 将上游 `StatusBar`、`RunPanel` 收集为面板内标签；宿主没有状态栏/工具视图原槽位。 | DSH 原生注册 `conversation.input.dock`、`tool.view.cordis`，并暴露 `wf.deckExec` 等宿主执行入口。 | Codex 当前没有 DSH 的 `deckExec` 任务执行语义；DSH 不应复制 Codex 的“面板内标签”降级布局。 | **组件共享，挂载/执行重写；deckExec 暂不在 Codex 基线** |
| 设置 | Codex 没有 DSH 设置槽位，复用 `SettingsPage` 放进面板标签；`updateInstall` 明确不支持，设置更新说明改为仓库安装路径。 | DSH 原生注册 `settings.plugins.tab` / `settings.section`，使用 `dsh-plugin-update` 检查、安装和重启提示。 | DSH 首版可保留原生设置与更新；Codex 的“仓库 checkout 更新”不可直接复用。 | **组件共享，更新/挂载分离** |
| 主题 | Codex 把宿主 `--color-*` 映射到 `--dsw-*`，支持 light/dark 和页面内组件；已有代表性原生静态验收，动态闪烁问题仍是独立未完成项。 | 上游组件本来消费 DSH alias 变量，并带自己的主题/视觉常量。 | 颜色令牌和组件可共享；各宿主变量名不同，DSH 不应覆盖为 Codex 的主题 bridge。 | **共享令牌，宿主桥接适配** |
| 响应式 | 当前 Codex 有 320×400、520×822、900×822、1440×960 等受控矩阵和代表性原生检查；未逐项完成所有少见交互。 | 上游已有多级 narrow/statusbar/panel fold 规则与响应式 CSS。 | 布局规则可复用；必须按 DSH Desktop 的 slot 容器重新验收，不能把 Codex Chromium 夹具当 DSH 原生通过。 | **共享规则，分别原生验收** |
| 多后端 | 当前代码保留 GitHub、Markdown、GitLab、Other 的 registry 与设置选择入口；GitHub 是主要真实验收路径，Markdown 是预览，GitLab 未形成首版稳定证据。 | `1.7.51` / rc7 README 均写 GitHub 主支持、Markdown 预览、GitLab 暂不支持；beta 已改变为 GitLab 可选。 | 不得因“目录有 GitLab 模块”就宣称稳定支持。首版应明确 GitHub 门槛；Markdown/GitLab 另行验收或降级。 | **仅部分可承诺；beta 才能提供 GitLab 证据** |
| 写操作 | Issue 评论/标签/认领/标题正文/关重开、原生父子/依赖、Git 本地写与 push、项目文件绑定均有固定模板、确认或工具审批、审计；`updateInstall`、`deckExec`、系统 picker 明确不支持。 | DSH 直接调用宿主子进程、fs、sessions/workspaces；写能力和确认沿用宿主流程。 | 领域分类与“无任意 shell”原则可共享；argv、权限、审计、审批与路径隔离必须重写。 | **共享策略模型，宿主安全层重写** |
| 父票、子票与原生依赖 | Codex 额外保留 rc7 的规格子票读取，并有 GraphQL/REST 原生关系写闸；目标 ID 必须在当前操作中从当前 repo 读得。 | rc7 已包含 `spec-children.js`、父票/阻塞读取与 `deck_*` 工具；`1.7.51` 未包含完整实现。 | 这是选择稳定版时最明确的能力缺口。DSH 首版必须保留原生依赖关系，不能退回正文 `Blocked by` 字符串。 | **rc7/共享核心；`1.7.51` 会回退** |
| 9 个 `deck_*` 工具 | 通过 MCP 暴露；创建、快照、报告、补丁、计划、连边等与当前 repo 身份隔离。 | DSH 通过工具注册服务直接暴露同名工具。 | 工具 schema 与业务实现高价值可复用；MCP 注册层、审批和请求上下文不同。 | **共享 schema/执行核心，重写注册层** |
| 沙箱任务 | Codex 版增加 `SandboxTaskView` 与 `sandboxTasks` 服务，作为本产品扩展存在。 | 当前 DSH upstream 没有同名产品功能。 | 不是 DSH 对齐要求；不能因它存在于当前 Codex 面板就扩大 DSH 首版范围。 | **当前 Codex 特有能力；暂不在 DSH 基线** |

## 当前 Codex 版中不可直接当作“已完成基线”的部分

以下项目必须从首版承诺或验收口径中排除，或明确标为宿主降级/延后：

- **PR 关闭与合并**：上游 `1.8.0-rc.7` 本来就没有这两个动作；只读列表/详情才是现有基线。
- **独立任务会话与结果回显**：Codex port 保留 `send:false` 草稿边界；`write-policy.mjs` 明确把 `deckExec` 标为 unsupported。DSH 可另行决定是否使用自己的 `deckExec`。
- **输入框可靠读回与原子目标锁**：2026-11-27 的原生验收证明 Codex 新聊天能绑定正确项目和完整文本，但没有证明机器可读的 composer 回读或原子目标锁。产品只承诺“请求了草稿”，不能承诺已填入。
- **应用内安装/更新与系统 picker**：当前 Codex 明确不提供，必须提示从仓库安装；DSH 则可以保留自己的 update 包。
- **Markdown 完整写能力与 GitLab 稳定支持**：rc7 清单仍写 Markdown 预览、GitLab 暂不支持；beta 的提升不能倒推为稳定首版。
- **动态主题切换无闪烁**：独立主题调查仍未形成完整通过结论；静态主题适配可以复用，动态时序必须单独验收。
- **技能实际加载证明**：当前 Codex skills service 明确记录 `actualLoad: unknown`，文件存在不等于当前聊天已加载。DSH 应使用自身 provider 或提供真实加载证据。
- **全部响应式原生状态**：受控 Chromium 与代表性原生检查不能替代 DSH Desktop 的完整窄栏、缩放和所有交互状态。

## 可直接复用与必须重新实现的边界

### 高价值直接复用

- Issue/map/PR 的数据模型、筛选、分页、父子与依赖拼装、快照缓存和 `deck_*` 业务实现。
- `PROMPTS` 目录的文本、动作推断、场景标签与提示词占位符设计。
- 版本控制的 Git 命令解析、diff/log/status 数据形状、只读视图和错误分类。
- 纯函数层的 map level/frontier/fog、ticket grouping、ID/backend 识别和引用解析。
- React 页面组件本身，只要通过 host services 注入依赖。
- `graph-write-gate` 的“只接受当前操作已读取的 repo/issue IDs”思想。

### 必须适配

- `client.js` 的所有 `ctx.get(...)` / `ctx.inject(...)` 入口：DSH 使用原生 slots、sessions、workspaces、skills provider；Codex 使用 MCP Apps、thread identity、内置服务容器。
- `openTextInNewSession` 与 `inject`：DSH 的会话创建/输入框语义与 Codex 的项目深链语义不同。
- 主题和 locale：DSH 使用自身 alias/locale 服务；Codex 由 bridge 映射。
- `tools.register` / `harness.handle`：开发/运行端点映射需要按宿主协议重写。

### 必须在宿主侧单独实现

- 项目/会话身份与失败关闭。
- 当前/新聊天草稿、发送边界和用户草稿保护。
- 工具审批、可写路径、argv 白名单、项目隔离、审计。
- 安装/更新、文件 picker、日志导出等系统副作用。
- 原生视觉、响应式、键盘、焦点、窄栏及高缩放验收。

## 对架构选择的要求

后续架构票至少应在以下三案中作决定：

1. **扩展 DSH 上游单包**：开发最快，天然拥有 DSH slots/session/skills；但 Codex 适配会变成 DSH 包中的长期条件分支，版本冲突和测试矩阵最大。
2. **维护独立 Codex 包和 DSH 包**：首版边界最清楚；但已有 tracker、提示词、地图和版本控制逻辑会继续复制，修复要双写。
3. **共享核心 + 两个宿主适配器**：将纯领域/状态/协议与 UI 端口抽出去，DSH 和 Codex 各自提供宿主实现；初期重构成本最高，但能避免再次出现 15 个脆弱的文本替换边界。

本次研究推荐在决策票中优先采用第 3 案，并把第 1 案作为 DSH 原生能力的兼容实现方式；不为赶首版直接宣布第 2 案永久化。若首版时间紧，可建立“先共享数据和协议、后共享视图”的分阶段路线，避免一次大重写。

## 仍需由后续票验证或决定的问题

1. DSH 首版是接受 `1.7.51` 的能力回退并发布非预发布版本，还是以精确 pin 的 `1.8.0-rc.7` 兼容候选换取完整对齐？
2. 若要用 beta.33，是否允许首版依赖 beta，且是否接受 672 文件、模块拆分与 GitLab 行为带来的新风险？
3. 共享核心是否先以“同一个 tracker/prompt/contract 目录 + 两个 host 入口”的 monorepo 形式落地，而不先做视觉层的大规模抽离？
4. 首批原生验收应由哪个 DSH Desktop 版本、profile、项目槽位和安装包指纹绑定？
5. Markdown/GitLab、独立任务会话、PR 写操作是否继续排除在首版外？

## 证据索引

### npm / GitHub 一手来源

- [npm 包页面](https://www.npmjs.com/package/dsh-mattpocock-skills-deck)
- [`1.7.51` tarball](https://registry.npmjs.org/dsh-mattpocock-skills-deck/-/dsh-mattpocock-skills-deck-1.7.51.tgz)
- [`1.8.0-rc.7` tarball](https://registry.npmjs.org/dsh-mattpocock-skills-deck/-/dsh-mattpocock-skills-deck-1.8.0-rc.7.tgz)
- [`1.9.0-beta.33` tarball](https://registry.npmjs.org/dsh-mattpocock-skills-deck/-/dsh-mattpocock-skills-deck-1.9.0-beta.33.tgz)
- [上游 `v1.7.51` 标签](https://github.com/FeatherHunter/dsh-mattpocock-skills-deck/tree/v1.7.51)
- [npm DSH 宿主页面](https://www.npmjs.com/package/@deepseek-ai/dsh)

### 上游发布包内路径

- `package.json`：版本、DSH engine、依赖、`dsh.bundle.patch` 和 `dsh.client`。
- `bundled-skills/VERSION`：`1.7.51` 与 rc7 为 `v1.3.1`，beta.33 为 `v1.3.2`。
- `lib/client.js`：`1.7.51` 的 Deck 组件位于 `DeckSidebarTab:8518`、`VersionControlTab:15861`、`StatusBar:18214`、`MapDetail:19321`、`IssueDetail:19907`、`SkillsTab:21380`、`SettingsPage:27542`、`RunPanel:27737`；槽位注册位于 `27834-27882`。
- `lib/index.js`：`1.7.51` 注册 56 个 `harness.handle`，包括快照、地图、Git、技能、日志、更新及写操作。
- `lib/bootstrap.js:11-184`：DSH `skills.registerProvider`。
- `lib/client.js:9360`、`9396-9397`：DSH 新会话 `sessions.create` 与 `workspaces` 路径。

### 当前仓库一手来源

- [上游迁移基线](../../docs/research/upstream-parity.md)
- [Codex 宿主面研究](../../docs/research/codex-host-surfaces.md)
- [新聊天项目绑定原生验收](../../docs/research/new-chat-project-inheritance-2026-11-27.md)
- [shared skill library](../../docs/research/shared-skill-library-2026-11-28.md)
- [构建适配](../../prototypes/upstream-port/build.mjs#L27)
- [宿主端口与面板装配](../../prototypes/upstream-port/browser-runtime.mjs#L30)
- [当前/新聊天草稿](../../prototypes/upstream-port/native-draft-outputs.mjs#L3)
- [技能服务](../../prototypes/upstream-port/skills-service.mjs#L61)
- [写权限模型](../../prototypes/upstream-port/write-policy.mjs#L13)
- [地图原生边写闸](../../prototypes/upstream-port/graph-write-gate.mjs#L16)
- [当前视觉与响应式测试](../../prototypes/upstream-port/verify-native-visual-surfaces.mjs#L179)

## 研究边界与验证状态

- 已从 npm registry 读取版本、标签、时间、tarball 哈希、文件数和大小。
- 已下载并检查 `1.7.51`、`1.8.0-rc.7`、`1.9.0-beta.33` 的发布内容；未执行插件安装。
- 已检查上游 `v1.7.51` 标签源码与当前 vendor 的目录/文件差异。
- 已检查当前仓库适配代码、测试入口和既有验收文档。
- 本次没有修改 DSH 安装、配置或用户数据；没有执行上游或当前产品的运行时验收。
- 本报告的“支持”结论是产品实现与测试事实分类，不等于已在本机 DSH Desktop 原生通过；后续必须在 #121 的矩阵中区分源码、受控测试、原生验收和发布状态。
