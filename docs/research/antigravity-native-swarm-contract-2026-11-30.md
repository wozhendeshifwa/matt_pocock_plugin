# Antigravity 原生 swarm 与多 agent 编排契约

关联：[研究：核实 Antigravity 原生 swarm 与多 agent 编排契约](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/132)

日期：2026-11-30（Asia/Shanghai）

## 结论摘要

Antigravity App 2.36.0 已内置原生 `/swarm`，但仍是预览能力并会快速消耗配额。它适合“可拆成互不冲突文件、包、测试或调查线”的任务，不适合困难但高度耦合的问题，也不适合必须保持人类决策的工作。

对 MattSkillsDeck 最重要的边界是：

1. **原生 swarm worker 不是插件 `agents/` 类型。** `/swarm` 的 coordinator 用 `swarm add` 创建通用 worker，参数是名称、公开 brief、model、workspace、fork 等，没有 custom agent/type/tool allowlist 参数。插件可以提供 skills 和 custom agents，但 custom agents 的明确入口是普通 subagents 与 `/run-workflow` 的 `type_name`，不是 `swarm add`。
2. **角色应由 brief + skill 实现。** MattSkillsDeck 可为 implementer、verifier、reviewer 编写 swarm briefs/专用 skills，让通用 worker 在首轮加载；不能把 `agents/<name>.md` 当作 `/swarm` worker template。
3. **默认共享工作区，多个写作者需要隔离工作副本。** authors 应使用 `workspace:"share"` 或 `"branch"`；readers/verifiers 使用 `inherit`。`kill` 会删除工作区，因此 coordinator 必须先落盘、合并或导出更改。
4. **worker 权限不能由 `swarm add` 单独收窄。** 普通 subagents 会继承 parent 的终端前缀、文件读范围、sandbox，并把待审批请求冒泡给用户；但 swarm `add` 没有 tool allowlist 参数。强隔离应改用带 `tools`/`mcpServers` 的 custom subagent，或 `/run-workflow`。
5. **完成是 coordinator 的职责，不是 host 自动集成。** 原生 seam 只提供 board、roster、worker 对话和状态；用户最终看到 coordinator 回复。插件若要“临时集成分支 + verifier 证据 + 不 push”，必须写进 prompt、worker briefs 和验收检查，host 不会替插件保证。
6. **Windows 没有发现公开的 swarm 专属阻断，但必须原生验收。** 当前版本有 Windows sandbox、worktree 和审批修复；“无公开阻断”不等于已验证插件角色、隔离工作副本、verifier 和恢复路径。

## 基线

- Antigravity App：`2.36.0.0`
- `Antigravity.exe` SHA-256：`853362AD0B5DE854C917E2B42DE92DA2BA5B65C8389A7EE3CF176B4B2A548859`
- `resources/app.asar` SHA-256：`D2BC25EAB00F2FF6F14395E45F13347EEF605AF5A63F28DB7EDBFD2AB42A7571`
- 内置 swarm plugin：
  - `~/.gemini/antigravity/builtin/plugins/swarm/plugin.json`
  - SHA-256 `376E9002B623B8040310496FD65942A256FFDFD41DBAC902146D7485C21510D7`
- 内置 swarm board sidecar：
  - `~/.gemini/antigravity/builtin/plugins/swarm/sidecars/swarm_board/sidecar.json`
  - SHA-256 `025741E4FCFF65AF30EF0BE5FD823A77387D636827E9582E7FF715242A8C2CA4`
- 内置 coordinator skill：
  - `~/.gemini/antigravity/builtin/skills/native_swarm/SKILL.md`
  - SHA-256 `9193E18E748C351BFEE97CABE95BD563F08DCDE802670E37EB0B29C73D980032`

本票只做契约研究和本机包检查，没有启动真实 swarm、修改产品代码、写用户仓库或配置。

## 1. 启动、规模与任务形状

`/swarm <task>` 把当前 conversation 变成 coordinator。coordinator 拆分工作、创建具名 workers、给每个 worker 公开 brief，并通常每 2–4 个 worker 加一个 verifier。worker 有干净上下文，只拿到 brief；brief 必须说明 owns / must not touch / done。coordinator 本身不做技术工作，负责派工、判断结果和向用户汇报。  
来源：[Swarm 官方文档](https://antigravity.google/docs/swarm/)；本机 `native_swarm/SKILL.md:46-82,131-174,212-218`。

实际约束：

- 两个 worker 编辑同一文件是应通过设计排除的失败模式，不是靠消息板协调的事务问题。
- 每多一个 worker 就多一份 conversation、quota 和 board 阅读成本；lean swarm 优于 crowded swarm。
- 同一任务需要 worker 相互协商接口或审查彼此 diff 时适合 `/swarm`；固定的一文件一检查、分阶段流水线更适合 `/run-workflow`。
- 当前 `/swarm` 为 Preview & Quota Heavy；每个 worker 是独立 agent。

来源：[Swarm 官方文档](https://antigravity.google/docs/swarm/)；本机 `native_swarm/SKILL.md:46-56,212-218,326-374`。

## 2. worker 创建与 custom agent 边界

本机 coordinator 把工具面归纳为四个：

- `swarm`：`status`、`models`、`add`、`model`、`kill`、`title`；
- `post_message`；
- `read_board`；
- `swarm_wait`。

`swarm add` 的公开 brief 和本机 skill 参数包括：

- `name`
- `brief`
- `model`
- `tasks` / `n`
- `fork`
- `workspace`
- `channels`

没有 `type_name`、custom agent 名称或 per-worker tool allowlist。  
来源：本机 `native_swarm/SKILL.md:21-28,59-80,84-128,234-248,254-283`。

Antigravity 的 custom agents 确实支持插件发现，路径是 plugin 根的 `agents/`；frontmatter 可声明 `tools`、`model`、`mcpServers`、`skills`、`plugins`、`subagent` 等。普通 subagent 通过 `invoke_subagent` 调用；`/run-workflow` 也能把 custom agent 用作 `type_name`。  
来源：[Custom subagents 官方文档](https://antigravity.google/docs/subagents)；[Dynamic Workflows 官方文档](https://antigravity.google/docs/dynamic-workflows)。

**推定但未原生证明：** enabled plugin 的 skills 会被新 worker 的会话发现，并在 brief 点名后按需加载。公开文档说明 plugin skills 在 session startup 只加载名称/描述，正文按需读取；但“swarm worker 必定继承同一 plugin skill catalog”没有与 `/swarm` 绑定的明确句子，必须用一个唯一探针 skill 做原生验收。  
来源：[Plugins 官方文档](https://antigravity.google/docs/build-plugins/)。

## 3. 模型、上下文和 fork

- worker 默认使用 coordinator 当前 conversation 的模型。
- 只有用户明确要求时才应换模型；`swarm models` 提供 live quota 和 reset 信息。
- 新的 worker 默认 clean context，只拿到 brief。
- `fork:"<member>"` 或 `fork:"coordinator"` 可让新 worker 继承已有成员的文件读取、决定和 reasoning；适合 investigation 分叉或替换 killed worker。
- worker 可以为自己添加 helpers；helpers 向添加它的 worker 报告。

来源：[Swarm 官方文档](https://antigravity.google/docs/swarm/)；本机 `native_swarm/SKILL.md:59-80,212-238,326-350`。

## 4. workspace 与更改交接

公开文档和本机 skill 一致指向三种模型：

- `inherit`：默认，直接共享当前工作区；适合 readers/verifiers。
- `share`：为 author 建独立 working copy，适合并发编辑/构建；共享底层 repository storage。
- `branch`：完全隔离的 clone/worktree。

并发 author 必须使用 `share` 或 `branch`。worker 应在自身 workspace commit。`kill` 会删除 workspace，因此必须先：

- upload 供 review；
- merge/cherry-pick 到 coordinator working copy；
- 或由 coordinator 按用户授权另行 push。

CLI changelog 还明确：subagent/swarm worker 的独立 repo copy 现在包含 staged、unstaged 和 untracked changes；非 Git 工作区的隔离 copy 上限为 100,000 entries / 4 GiB。  
来源：[Swarm 官方文档](https://antigravity.google/docs/swarm/)；本机 `native_swarm/SKILL.md:239-248`；[Antigravity changelog v1.5.5](https://antigravity.google/docs/changelog?tab=hub&version=2.36.0)。

host 没有“自动把多个 worker 分支合成临时 integration branch”的公开 API。集成分支是 coordinator 依据 briefs 执行的 Git 工作流，不是 swarm 原子事务。

## 5. 消息板、mention、状态与等待

board 是 append-only 的顺序文本消息流：

- coordinator 的 briefs、worker 问题、diff 摘要、测试结果和 verifier 报告都发布在同一 board；
- `@name`、`@group`、`@all` 触发对应成员；
- workers 不私下互发任务；人类可打开单个 worker conversation 直接回复；
- idle worker 睡在 board 上、不耗 token，被 mention 才醒；
- coordinator 应使用 `swarm_wait{since:lastSeen}`，不能轮询；
- board 跨 turn 持久存在。

来源：[Swarm 官方文档](https://antigravity.google/docs/swarm/)；本机 `native_swarm/SKILL.md:131-174,284-324`。

本机状态有两套表述：

- 公开文档列出 Active/working、Waiting、Killed。
- 本机内置 board 和 coordinator skill 还区分 `stopped`：server restart 后未加载，mention 可 revive；`killed` 才永久移除。

来源：[Swarm 官方文档](https://antigravity.google/docs/swarm/)；本机 `native_swarm/SKILL.md:134-174,326-350`；`swarm_board/README.md:35-47`。

optional channels：

- 每个成员始终属于 `main`；
- worker 可订阅一个或多个 area channel；
- coordinator、narrator、monitor 默认看所有 channels；
- `@name` 跨 channel 可达，`@#channel` 唤醒频道；
- `main` 必须保持跨 area 的信息，否则 channels 只增加噪声。

本机 skill 明确要求先检测 `swarm` 工具是否提供 `channel` action；这说明 channels 可能是版本/能力条件，而不是插件可无条件依赖的固定面。  
来源：本机 `native_swarm/SKILL.md:250-312`。

## 6. verifier、narrator 与 monitor

verifier：

- coordinator 应每 2–4 个 workers 配 1 个 verifier；
- verifier 读 diff、跑测试、把问题按名字发回 author；
- verifier 不替 author 修改，避免两 worker 编辑同文件。

narrator：

- 只在插件环境中存在 `swarm_narrator` skill 时添加；
- 普通 worker，role=`narrator`，只读 board，写 `view.json` / 可选 `view.html`，不 post、不改代码；
- 本机内置 Swarm Board 通过 narrator 的只读文件生成 Overview。

monitor：

- 只在存在 `swarm_monitor` skill 时添加；
- 每约 3 分钟检查是否所有 live members 都 waiting/stopped；
- 只发一条按名指向可行动成员的 stall alert；
- 不得重复告警，coordinator 发 `[done]` 后进入 dormant。

来源：本机 `native_swarm/SKILL.md:84-120,176-210,212-218,326-350`；`swarm_narrator/SKILL.md`；`swarm_monitor/SKILL.md`；[Swarm 官方文档](https://antigravity.google/docs/swarm/)。

## 7. 权限与人工审批

普通 subagents 的公开契约：

- 自动继承 parent 的 allowed terminal command prefixes、file read/write scopes 和 sandbox settings；
- parent 可访问 subagent 的 workspace；
- subagent 请求需要审批时自动冒泡到主 UI/agent panel；
- 自定义 agent 可通过 `tools`、`mcpServers` 收窄能力。

来源：[Custom subagents 官方文档](https://antigravity.google/docs/subagents)。

swarm worker：

- 公开 swarm 文档展示 approval jumping 和 pending request 提示；
- 本机 `swarm add` 没有 tools / type / agent 参数；
- 本机 narrator 说明“你拥有与每个 worker 相同的工具”；
- 本机 monitor 也依赖 `schedule`、`manage_task` 等内建工具。

因此，**插件不能用 `/swarm` 自身的 add 参数给不同 MattSkillsDeck worker 强制不同 tool allowlist**。如果要强边界，应该：

1. 使用 workflow 的 `type_name` + custom subagent；或
2. 用普通 subagent 完成需要严格工具集的任务；或
3. 由项目/全局 permissions、brief、skill 规则和 verifier 检查组成 defense-in-depth，并明确这不是 host 强制 sandbox 分权。

来源：本机 `native_swarm/SKILL.md:21-28,59-80,212-248`；[Dynamic Workflows 官方文档](https://antigravity.google/docs/dynamic-workflows)；[Permissions 官方文档](https://antigravity.google/docs/permissions/)。

## 8. 完成、失败、恢复与 quota

已完成：

- coordinator 向用户报告结果；
- coordinator 先在 board 发 `[done] <summary>`，monitor 才会安静；
- waiting workers 不耗 token，不必立即 stop；
- 不再需要的成员可永久 `kill`，其 workspace 被删除。

失败与恢复：

- quota 耗尽时 worker 暂停，不自动重试；新 board post、切换 model 或用户消息才可能恢复；
- `swarm models` 能列 live quota/reset；`model` 切换保留 conversation；
- server restart 会让成员变成 stopped，mention 可 revive；
- monitor 在 restart 后可能需 `@monitor resume`；
- killed 名字不能复用，只能添加新名字；
- board wakeup 曾错误归因给最后打开 swarm 的成员，已在本机对应 CLI `1.5.16` 修复。

来源：[Swarm 官方文档](https://antigravity.google/docs/swarm/)；本机 `native_swarm/SKILL.md:134-174,194-210,326-374`；本机 `swarm_narrator/SKILL.md`；本机 `swarm_monitor/SKILL.md`；[Antigravity changelog v1.5.16](https://antigravity.google/docs/changelog?tab=hub&version=2.36.0)。

host 不提供面向插件的机器可读“swarm finished with structured result”公开契约。插件应以 board `[done]`、verifier evidence、coordinator final reply 和自身收集的 git/test artifacts 判断完成，而不是假定存在完成事件。

## 9. 与普通 subagents、Dynamic Workflows、Teamwork 的边界

| 机制 | 适合 | 协调方式 | 工作区 | 完成证据 |
| --- | --- | --- | --- | --- |
| 普通 subagent | 一个有界 side task，主线程继续工作 | 子会话向 parent 私报 | inherit / branch / share | parent 检查子代理回复 |
| `/swarm` | 多个独立文件/包/调查线，需要 peer 协商和 verifier | 共享 board、公开 briefs、mentions | inherit；writers 可 share/branch | verifier 报告 + coordinator 判断 |
| `/run-workflow` | 固定 Python 脚本控制流、批量同型任务、阶段流水线、结构化结果 | script 的 `parallel` / `pipeline`，不靠成员对话 | inherit / branch / share | script return + main agent 读取 |
| `/boost` | 困难但不必天然并行的问题：根因、竞态、算法 | iterative pipeline | 当前工作区/隔离子上下文 | improvement + independent verification |
| `/teamwork` | 多小时/多里程碑的 repository-wide 项目 | milestone + audit gates | 专用 project directory | Critic/Challenger/Auditor/Success Auditor |

来源：[Swarm 官方文档](https://antigravity.google/docs/swarm/)；[Custom subagents 官方文档](https://antigravity.google/docs/subagents)；[Dynamic Workflows 官方文档](https://antigravity.google/docs/dynamic-workflows)；[Teamwork 官方文档](https://antigravity.google/docs/teamwork/)。

## 10. 内置 Swarm UI sidecar 的边界

本机内置 Swarm plugin 的主体是一个 read-only sidecar：

- `sidecar.json` 声明 `has_web_ui:true`、`agent_permissions.allows_user_interactions:false`、`SIDECAR_UI_ENTRYPOINT_AUX_PANE`；
- sidecar 读取 `<appData>/brain/<coordinatorConv>/.system_generated/swarm/board.jsonl`、`members.json`、narrator 的 `view.json` 和成员 transcript；
- 它不写文件、不注册自己的 POST，也不向 agents 发消息；
- UI 提供 Board、Members、Graph、可选 Overview/Raw，能打开成员 conversation。

来源：本机 `swarm_board/sidecar.json:1-24`、`swarm_board/README.md:7-47,91-238,381-392`。

**不要把本机内置 sidecar 的 `has_web_ui`、`SIDECAR_UI_ENTRYPOINT_AUX_PANE`、内部 sidecar SDK 和 board 文件格式直接当作稳定插件作者 API。** 官方公开 sidecar 文档只记录 command、schedule、agentapi 和基础 sidecar.json 字段；上述高级字段来自内置包，可能随版本变化。MattSkillsDeck 的公开 UI 仍应优先使用 MCP Apps；若需要读取 swarm 状态，应由受控 adapter 先验证当前版本的内部文件契约。

来源：[Sidecars 官方文档](https://antigravity.google/docs/sidecars/)；本机 `swarm_board/sidecar.json`、`swarm_board/README.md`。

## 11. Windows 与当前版本注意事项

- Antigravity v2.15.1 起支持 Windows 文件/网络 sandbox；当前安装为 2.36.0。
- v1.5.5 修复 worker 隔离副本丢弃未提交更改；当前记录要求 copy 包含 staged/unstaged/untracked。
- v1.5.7 修复 Windows 上无 OS sandbox 时重复审批/sandbox 错误，命令改为 review once 后运行。
- v1.5.8 修复 Windows PowerShell/Command Prompt allow-rule 绕过、BOM custom-agent/rule 丢失和 hooks quoted-path 等安全问题。
- v1.5.16 修复 `/swarm` board wakeup attribution；本机 App 2.36.0 应包含对应 CLI 修复。
- 公开 swarm 文档没有 Windows-specific 限制声明，但也没有 Windows swarm 原生验收记录。

来源：[Antigravity changelog](https://antigravity.google/docs/changelog?tab=hub&version=2.36.0)；[Permissions 官方文档](https://antigravity.google/docs/permissions/)。

## 12. 最小原生验收场景

后续验收应使用一次性 Git 仓库，不写用户主仓库、不 push：

1. 建一个项目，包含两条互不冲突的工作流：
   - `src/a.ts` + `tests/a.test.ts`
   - `packages/b/feature.ts` + `packages/b/feature.test.ts`
2. 另建一个需要用户决定的 HITL ticket，确认它不能被 coordinator 自行决定。
3. 在 Antigravity App 2.36.0 中从当前项目输入一个明确的 `/swarm` prompt：
   - 两个 implementer 分别拥有上述两条工作流；
   - implementers 使用 `workspace:"share"` 或 `"branch"`，verifier 使用 `inherit`；
   - verifier 对不同 model 的请求只在用户明确要求时测试；
   - coordinator 必须把两个 worker 的更改落到一个临时 integration branch，不 push。
4. 原生 UI 中确认：
   - coordinator、两个 implementers、verifier、monitor 存在；
   - board 有 public briefs、worker reports、verifier report 和 `[done]`；
   - 成员状态、模型、workspace 实际显示；
   - 等待中的 worker 不持续消耗 token；
   - verifier 能向 author 返工。
5. 在临时仓库中读回：
   - 两个工作流的修改都在 integration branch；
   - verifier 执行的 tests 结果可复现；
   - main branch、remote 和用户主仓库未变化；
   - kill/清理后没有残留 temporary worktree。
6. 另设一个 unique probe skill，让 worker brief 明确要求首轮加载该 skill；若 worker 无法发现 plugin skill，则插件只能用与用户环境预装/可发现的 skills，不能宣称“随插件自动进入每个 swarm worker”。
7. 重启 App 或 conversation，验证 stopped/revive、quota pause 和 monitor resume 的真实行为；重启条件以一次受控实验为准，不做无界恢复假设。

本票未执行上述场景，因此原生 UI、plugin skill 可见性、Windows worktree 和 quota 行为仍是待验收事实。

## 13. 对地图后续决策的直接输入

- orchestration matrix 必须把普通 subagent、`/swarm`、`/run-workflow` 分开，不能把 custom agents 叫作“swarm agents”。
- 若要求严格 tool allowlist，应选择 custom subagent / workflow，不应宣称 `/swarm` 可以按角色强制分权。
- implementer/verifier/reviewer 应做成 MattSkillsDeck swarm skills + brief templates；是否顺带提供 custom agents，作为单 agent/workflow 兼容入口，不作为 `/swarm` 类型依赖。
- worker 默认每个独立 ownership 加一个；按已确认产品边界默认最多 4 个 editing workers，每 2–4 个配 1 个 verifier。
- “临时 integration branch、不 push、不写 main”必须由 MattSkillsDeck prompt 和 verifier 验收，不能假定 host 自动完成。
- HITL 决策必须在 `/swarm` 启动前解决；swarm 不得回答 Wayfinder HITL ticket。

## 仍待验证

- 插件提供的 skill 是否稳定出现在所有 swarm workers 的可用技能目录。
- 当前 App 2.36.0 在 Windows 上 `share` / `branch` 的工作区路径、未提交更改复制、cleanup 和长路径行为。
- `channels` action 是否在 App 2.36.0 的 swarm 工具中稳定可用。
- coordinator 是否允许把多个 worker branches 可靠合入一个临时 integration branch，以及冲突时的恢复语义。
- monitor 的 restart/quota resume 在 App UI（而不只是 CLI）中的实际表现。
- 自定义 agent 能否被 coordinator 通过其它未文档化方式引用；目前公开 add 契约没有此入口，不纳入产品承诺。

