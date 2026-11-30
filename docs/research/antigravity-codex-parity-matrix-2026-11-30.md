# Codex 基线与 Antigravity 可映射能力矩阵

- 日期：2026-11-30（Asia/Shanghai）
- 对应票：[研究：盘点 Codex 基线与 Antigravity 可映射能力](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/133)
- 研究基线：`origin/main` 的 `8b2a593872eeef1cc6b9761e36a648fdc7022098`
- Antigravity 本机基线：Antigravity App `2.36.0`，Windows

## 结论摘要

1. 当前 Codex 版 MattSkillsDeck 的产品能力可以分成三层：31 项 skills、共享的 Issue/map/PR/Git 领域与面板，以及 Codex 专属宿主适配。Antigravity 不应复制第三层，而应新增第三宿主 adapter。
2. 大多数读取、Issue 写、Git 写、技能和文件解析逻辑可以复用共享领域层；需要重写的是项目/session 身份、提示词出口、MCP App 注册与写入确认 UI。
3. “全部写入”有可核验的当前 Codex 基线，不等于无限权限。当前基线包括 Issue 写入、Git 写入/首次发布、workspace/label 绑定、受限技能维护、日志与设置；PR 关闭/合并、任意 `deckExec` 和 MCP 内自更新不在基线内。
4. 最严重的宿主缺口是项目/session 身份。Codex 写工具从 `tools/call` 的 thread/cwd `_meta` 得到项目；Antigravity MCP App 的公开 `hostContext` 不含 conversation/workspace/cwd/project。答案见[研究：核实 Antigravity App 插件、MCP App 与会话身份契约](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/131)，本票只把它标成必须在架构决策前解决。
5. 当前未跟踪的 `antigravity-plugin/` 有 31 个 skill 和大批复制代码，但不是可安装实现：真实 MCP App bridge/server、安装入口、README、agents/rules/hooks、dist 和测试均缺失，MCP 配置还硬编码 Windows Node 路径。

## 证据等级

| 等级 | 本文件含义 |
| --- | --- |
| 已实现 | 当前 Codex 仓库有可执行产品路径 |
| 自动验证 | 当前仓库有直接覆盖该行为的自动/受控测试或检查脚本 |
| 原生验证 | 已有真实 Codex 桌面窗口、侧栏或外部写入记录 |
| 宿主适配 | 共享能力存在，但 Antigravity 需要新 adapter 或不同宿主出口 |
| 显式降级 | Antigravity 首版可保留信息或替代路径，但不能宣称同等体验 |
| 不支持 | 当前 Codex 本身没有该能力，或 Antigravity 公开契约不具备 |
| 待确认 | 需要 #131 identity-bridge、#132 swarm-role 后续事实才能定稿 |

“自动验证”不能替代“原生验证”；“已实现”也不自动等于已经被用户原生接受。

## 一、31 项 skills

31 项目录由 vendor 的 27 项和 4 项辅助技能组成：

- 27 项：`MATT_SKILL_PROBE_NAMES`，见 `vendor/mattskills-1.8.0-rc.7/shared/matt-skills.js`。
- 4 项：`git-guardrails-claude-code`、`migrate-to-shoehorn`、`scaffold-exercises`、`setup-pre-commit`，见 `prototypes/upstream-port/managed-skill-catalog.mjs`。
- Codex 自动验证覆盖 31 项唯一名称、中文/英文描述和共享目录读取，见 `verify-shared-skill-catalog.mjs`、`skill-recovery.test.mjs`。

下表把“保留 skill 正文”与“其中是否含宿主专属操作”分开：

| Skill | Codex 基线 | Antigravity 分类 | 说明 |
| --- | --- | --- | --- |
| `ask-matt` | 已实现 | 等价支持 | 路由逻辑与宿主无关；多 agent 建议需读取 Antigravity 能力矩阵。 |
| `code-review` | 已实现 | 宿主适配 | 双轴审查可保留；普通 subagent 或多审查 worker 的编排需改写。 |
| `codebase-design` | 已实现 | 宿主适配 | 深模块方法不变；Design It Twice 的 subagent 调用需映射 Antigravity。 |
| `diagnosing-bugs` | 已实现 | 宿主适配 | 诊断循环不变；并行复现/假设 worker 可条件性使用 swarm/workflow。 |
| `domain-modeling` | 已实现 | 等价支持 | 文件与术语流程不依赖 Codex。 |
| `git-guardrails-claude-code` | 已实现 | 等价支持 | 这是 Claude Code 配置工具；不要误写成 Antigravity hooks。 |
| `grill-me` | 已实现 | 等价支持 | 纯交互 skill。 |
| `grill-with-docs` | 已实现 | 等价支持 | 纯交互 + 文档规则。 |
| `grilling` | 已实现 | 等价支持 | 必须保持 HITL，不交给 swarm 代答。 |
| `handoff` | 已实现 | 等价支持 | 输出文档；会话元数据来源需 adapter 注入。 |
| `implement` | 已实现 | 宿主适配 | 单票实现可保留；多票实现应转 `implement-spec` swarm profile。 |
| `implement-spec` | 已实现 | 宿主适配 | 原生 `/swarm` 不能按 custom agent 类型创建 worker，必须用 briefs + skills。 |
| `improve-codebase-architecture` | 已实现 | 宿主适配 | HTML 报告可保留；分模块扫描和用户选择边界需新 UI。 |
| `migrate-to-shoehorn` | 已实现 | 等价支持 | 多包时可条件性使用 workflow/swarm。 |
| `pr` | 已实现 | 等价支持 | 只生成 PR 文本，不包含 PR 合并/关闭。 |
| `prototype` | 已实现 | 等价支持 | HITL 原型流程不变；宿主预览路径需 adapter。 |
| `research` | 已实现 | 宿主适配 | 普通 subagent 或 `/run-workflow` 更合适；是否用 swarm 由能力门槛决定。 |
| `retro` | 已实现 | 等价支持 | 纯会话整理。 |
| `scaffold-exercises` | 已实现 | 等价支持 | 独立章节可条件性并行。 |
| `setup-matt-pocock-skills` | 已实现 | 宿主适配 | tracker/domain 文档可复用；技能加载来源改为 Antigravity 插件。 |
| `setup-pre-commit` | 已实现 | 等价支持 | 仓库脚本与宿主无关。 |
| `tdd` | 已实现 | 等价支持 | 单票 TDD 保持单 agent；多票可进入实现 swarm。 |
| `teach` | 已实现 | 等价支持 | 必须 HITL。 |
| `to-questionnaire` | 已实现 | 等价支持 | 纯文档生成。 |
| `to-spec` | 已实现 | 宿主适配 | 发布 issue 的调用需走 Antigravity MCP tools。 |
| `to-tickets` | 已实现 | 宿主适配 | 原生父子/依赖写入可复用，确认 UI 需适配。 |
| `triage` | 已实现 | 宿主适配 | 诊断和标签切换可复用；写操作确认与身份必须适配。 |
| `wait-what` | 已实现 | 等价支持 | 纯交互。 |
| `wayfinder` | 已实现 | 宿主适配 | map/issue/research subagent 能力可复用；HITL 与 parent map 更新规则不变。 |
| `wizard` | 已实现 | 等价支持 | 生成人类交互脚本，不依赖 Codex UI。 |
| `writing-for-agents` | 已实现 | 等价支持 | 纯写作方法。 |

分类结果：18 项可基本等价保留，13 项需要宿主适配；没有 skill 因内容本身必须在 Antigravity 删除。真正的工作量在宿主专属入口和 agent 编排，而不是重写全部 skill。

## 二、读取与产品界面

| 能力 | 当前 Codex 证据 | Antigravity 分类 | 说明 |
| --- | --- | --- | --- |
| GitHub Issue 列表/分页/筛选 | `snapshot`、`issuesPage`；`verify-sidebar.mjs` | 宿主适配 | MCP App 侧栏 + MCP tools 可承载；需要 app-only 数据工具。 |
| Issue 详情/评论分页 | `issueDetail`、`issueComments`；对应验证脚本 | 宿主适配 | 读取逻辑可复用；MCP App 不能依赖 Codex `ui/message` 读取。 |
| Wayfinder 地图/父子/阻塞/frontier | `mapTickets`、共享 `map.mjs`；`verify-map-view.mjs` | 等价支持/宿主适配 | 纯逻辑复用；UI 用 Antigravity MCP App。 |
| 看板动作与推荐提示词 | `issue-actions.mjs`、共享 `context-requests.mjs` | 宿主适配 | 文本生成可复用；发送方式改为 `app.sendMessage()`。 |
| 当前会话提示词 | Codex `ui/message` + `send:false`，见 `native-draft-outputs.mjs` | 显式降级 | Antigravity 公开 API 是发送用户消息，没有等价未发送草稿写入。 |
| 新会话提示词 | Codex project-aware deep link + prompt；可靠回读边界仍有历史限制 | 宿主适配/待确认 | Antigravity `sendMessage(target:new)` 可在同一 project 新建会话，但 project identity 缺公开 mapping。 |
| 项目跟随与隔离 | `session-store.mjs`、`project-context.mjs`、`verify-project-follow.mjs` | 待确认 | Codex 有 thread/cwd；Antigravity MCP App hostContext 没有。需 identity bridge 研究。 |
| 主题 | host context 变量；`theme.css`；原生主题采集 | 宿主适配 | Antigravity hostContext/theme tokens 可提供；视觉标准为原生，不是像素复刻。 |
| locale | `verify-locale.mjs`、共享 zh/en 字典 | 宿主适配 | Antigravity hostContext 有 locale；需 UI 映射。 |
| 技能页 | 27/31 catalog 读取；`verify-skills-page.mjs`、`verify-shared-skill-catalog.mjs` | 宿主适配 | Antigravity 原生 skills 页面会发现插件，但 MCP App 内详细页仍可由插件提供。 |
| 设置页 | 面板内 Settings tab；`verify-settings-page.mjs` | 宿主适配 | Antigravity 无 DSH settings slots；保留 MCP App 内设置视图。 |
| Git status/diff/log | `gitStatus`、`gitDiff`、`gitLog` | 等价支持/宿主适配 | 共享解析器与 MCP server 可复用。 |
| PR 只读列表/详情 | `verify-pr-page.mjs` | 宿主适配 | PR 仍可读取；已知 "load more" 限制保留，不承诺 PR 写。 |
| 多后端入口 | `bindings`、`registry`、`selection` | 等价支持/宿主适配 | 入口可保留；首版完整写入深度仍由后端矩阵决定。 |
| 安装与诊断 | `install.mjs`、`doctor.mjs` | 宿主适配 | 改用 Antigravity 本地目录/GitHub URL 安装和插件诊断。 |
| 环境状态/运行 tab | Codex 面板内 tab | 显式降级 | Antigravity 可放 MCP App 设置/诊断页；不伪造宿主状态栏。 |
| 沙箱任务 | Codex 专属 SandboxTaskView/历史 probe | 显式降级/范围外 | 未进入本 Antigravity v1 核心能力；不得宣称原生支持。 |
| 全局面板 | Codex global 能力存在但裸 MCP 行为历史受限 | 显式降级 | Antigravity `global` 无 conversation capabilities，必须显式选择项目/仓库。 |

## 三、当前 Codex 全部写入

### Issue/关系写入

来源：`shared/mattskillsdeck/issue-actions.mjs`、`prototypes/upstream-port/write-policy.mjs`、`graph-write-gate.mjs`、`deck-tools`。

| 操作 | Codex 当前入口 | 自动验证 | Antigravity 分类 |
| --- | --- | --- | --- |
| 评论 Issue/PR | `commentIssue`、`deck_issue_patch` | 有真实测试仓库写入脚本 | 宿主适配 |
| 添加/移除标签 | `deck_issue_patch` | 有 gate/工具测试 | 宿主适配 |
| 修改标签颜色 | `setLabelColors` | 有真实测试仓库写入脚本 | 宿主适配 |
| 认领/取消认领 | `deck_issue_patch` | 有 gate/工具测试 | 宿主适配 |
| 修改标题/正文/进度 | `deck_issue_patch` | 有 gate/工具测试 | 宿主适配 |
| 关闭/重开 | `deck_issue_patch` | 有真实测试仓库关重开证据 | 宿主适配 |
| 创建 Issue | `deck_issue_create` | gate + 工具测试 | 宿主适配 |
| 设置/移除父票 | `deck_map_link`、`deck_issue_create` | gate、关系写测试 | 宿主适配 |
| 添加/移除原生依赖 | `deck_map_link` | gate、关系写测试 | 宿主适配 |
| 规划整张地图 | `deck_map_plan_create` | graph-write gate + fixture | 宿主适配 |

关系写安全边界：固定 `gh` argv、repo/issue 范围、原生依赖 DB ID 必须来自本次 repo-scoped 读取、调用方不能注入任意 graph mutation。

### Git/发布写入

来源：`git-write-gate.mjs`、`write-policy.mjs`、`docs/research/codex-version-control-write.md`。

| 操作 | 固定行为 | Antigravity 分类 |
| --- | --- | --- |
| stage | `git add -- <literal paths>` | 等价支持 |
| unstage | `git reset HEAD -- <literal paths>` | 等价支持 |
| commit | 单参数 commit message，禁用 shell | 等价支持 |
| fetch | remote 白名单 | 等价支持 |
| pull | 仅 `--ff-only` | 等价支持 |
| push | 显式 remote/refspec，禁 force/follow-tags | 等价支持 |
| initPublish | 初始化、提交、建 GitHub 仓库、设置 origin、首次推送 | 宿主适配/高风险确认 |
| retryPush | 只重推已有 origin | 宿主适配/高风险确认 |

Antigravity adapter 可以复用同一 argv 分类器，但必须把 `gh`/`git` 的 cwd 固定到经 identity bridge 验证的项目根。没有项目身份就不能写。

### 本地状态、技能和设置写入

| 操作 | 当前范围 | Antigravity 分类 |
| --- | --- | --- |
| workspace 绑定 | `docs/agents/workspace.json`、label colors | 等价支持，确认 UI 适配 |
| 技能自动维护 | 固定来源和 27/31 catalog，旧版本备份 | 宿主适配，自动维护属于受限例外 |
| 日志开关 | 项目数据目录内 `log-switch.json` | 等价支持 |
| 清空日志 | 仅插件数据目录内的日志 | 等价支持，破坏性确认 |
| 打开目录/文件 | 仅允许工作区或数据根内路径，平台固定命令 | 宿主适配/可能改由 Antigravity 原生动作 |
| 手动命名/交接状态 | 插件数据目录 | 等价支持 |

## 四、明确不是当前 Codex 写入

以下能力不得被“全部写入”误扩：

| 能力 | 状态 | 原因 |
| --- | --- | --- |
| PR 关闭 | 不支持 | 当前上游/Codex 无该动作 |
| PR 合并 | 不支持 | 当前上游/Codex 无该动作 |
| 任意 `deckExec` | 不支持 | ADR-0002 保留宿主草稿边界，无独立任务引擎 |
| 任意 shell 字符串 | 不支持 | 所有写路径要求固定 argv / `shell:false` |
| MCP 内自更新 | 不支持 | `updateInstall` 明确关闭；从仓库重新安装 |
| 解除分支保护/强制推送 | 不支持 | force/`+` refspec 被拒绝 |
| 跨项目写入 | 不支持 | canonical project root 必须一致 |

## 五、Antigravity 映射总表

| 能力组 | 结论 | 首批必须补的宿主事实/适配 |
| --- | --- | --- |
| 31 skills | 等价支持 | Antigravity skill frontmatter strict validator、命名空间与插件加载行为 |
| 共享 tracker/map/PR/Git 纯逻辑 | 等价支持 | 提取第三宿主 adapter，不复制领域逻辑 |
| MCP App 侧栏/全页 | 宿主适配 | App-only tools、iframe lifecycle、CSP、主题、边界尺寸 |
| 当前/新会话动作 | 显式降级 | `sendMessage()` 会发送；必须用“编辑后确认发送”合同 |
| 项目跟随 | 待确认 | 公开 hostContext 缺 conversation/project；需 hooks/MCP identity bridge 实验 |
| Issue/Git/本地全部写入 | 宿主适配 | 同安全合同 + Antigravity 确认 UI + project identity |
| swarm | 宿主适配 | workers 不能用 custom agent 模板；用 briefs+skills，集成分支由会话规则处理 |
| Codex 像素视觉 | 不支持/范围外 | 使用 Antigravity 原生视觉语言 |
| SandboxTaskView | 显式降级/范围外 | 不被 Antigravity swarm 自动替代，也不伪装成同一能力 |

## 六、当前 `antigravity-plugin/` 草稿审计

### 已有内容

- `plugin.json` 声明 name/displayName/version/description，但没有官方 `$schema`、logo、README 和 suggested prompts。
- 31 个 `skills/*/SKILL.md` 均存在，name/description 静态检查基本合格。
- 复制了 vendor 与大量 `prototypes/upstream-port` 代码。
- 有 `mcp_config.json` 和 `scripts/build.mjs`。

### 阻断问题

1. `scripts/build.mjs` 引用不存在的 `antigravity-bridge.mjs`，无法完成 UI bridge 构建。
2. `mcp_config.json` 引用不存在的 `sidebar-server.mjs`；实际 MCP server 入口未完成。
3. `package.json` 的 `installPlugin` 引用不存在的 `scripts/install.mjs`。
4. MCP command 硬编码 `C:\Program Files\nodejs\node.exe`，未使用插件运行时契约。
5. 没有 `dist/manifest.json`，没有 README，没有 agents/rules/hooks，也没有测试。
6. `prototypes/sandbox-tasks/adapter.mjs` 是明确的“待验证/抛错”占位，不得被面板标为可用。
7. 复制源码缺少来源/摘要清单，不能判断与 vendor/Codex baseline 的可重复关系。

### 可复用判断

- 31 个 skill 文件的目录结构可保留，但每个宿主专属引用要按第二节改写。
- 共享领域模块可复用；复制 vendored React 页面不是默认结论，需架构 ticket 决定。
- 当前 `browser-runtime.mjs` 的 Antigravity 注释和 UI 假设不可当成已验证接口。
- 当前 `mcp_config.json`、build 和 install 路径必须重做，不能以修补硬编码路径解决架构问题。

## 七、交给后续决策票的问题

### #134 原型

原型应展示“编辑后发送”而非虚假草稿注入，并把项目身份缺失、全局面板无 conversation 能力作为可见状态。

### #135 架构

决定共享核心、MCP server、MCP App、Antigravity adapter 和 hooks identity bridge 的边界；当前 Codex/DSH adapter 继续作为回归基线。

### #136 功能矩阵

把本文件第二至四节变成 v1 合同；不能把 PR 关闭/合并、sandbox 或 draft injection 写成已支持。

### #137 swarm

按 #132 事实：custom agents 不作为 swarm worker 模板；implementer/verifier/reviewer 角色必须通过 worker briefs 和 skills 表达。集成分支、kill 清理和 quota pause 需要明确产品规则。

### #138 写安全

复用现有固定 argv/审计/测试仓库思想，但 identity bridge 未解决前必须 fail closed。所有真实写验收使用专用仓库/临时 Git remote。

### #139 验收

同时验证共享核心与第三 adapter；不要让 DSH 或 Codex 的既有通过率替代 Antigravity 原生结果。

## 八、引用来源

### 当前仓库

- `docs/specs/dsh-plugin-v1.md`
- `docs/adr/0002-prefill-dispatch-boundary.md`
- `docs/adr/0003-shared-core-host-adapters.md`
- `docs/research/codex-version-control-write.md`
- `docs/research/codex-write-authority.md`
- `docs/research/shared-skill-library-2026-11-28.md`
- `docs/research/issue62-final-review-and-acceptance.md`
- `docs/research/native-visual-baseline-completion-2026-11-28.md`
- `prototypes/upstream-port/README.md`
- `prototypes/upstream-port/rpc-endpoints.mjs`
- `prototypes/upstream-port/write-policy.mjs`
- `prototypes/upstream-port/git-write-gate.mjs`
- `prototypes/upstream-port/graph-write-gate.mjs`
- `prototypes/upstream-port/managed-skill-catalog.mjs`
- `prototypes/upstream-port/native-draft-outputs.mjs`
- `shared/mattskillsdeck/issue-actions.mjs`
- `shared/mattskillsdeck/context-requests.mjs`
- `shared/mattskillsdeck/git.mjs`

### Antigravity 一手材料

- 官方 [Build plugins](https://antigravity.google/docs/build-plugins/)
- 官方 [MCP Apps](https://antigravity.google/docs/mcp-apps)
- 官方 [Plugins](https://antigravity.google/docs/plugins)
- 本机 Antigravity App `C:\Users\27263\AppData\Local\Programs\antigravity`
- 本机插件目录 `C:\Users\27263\.gemini\config\plugins`
- 本机内置包 `C:\Users\27263\.gemini\antigravity\builtin\plugins`

## 九、证据边界

- 本文件没有安装或启用 Antigravity 插件，没有执行真实 MCP App、真实 swarm 或外部写入。
- 没有修改主工作区未提交改动，也没有触碰用户配置。
- Codex 基线判断来自已提交源码、规格、自动测试记录和原生验收记录的组合；每一行不都拥有同等级别的原生证据。
- Antigravity 映射是研究结论，不是最终产品决定；#135–#139 必须据此继续收敛。
