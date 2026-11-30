# Antigravity MCP App 与 hooks 的项目/会话身份桥接

- 日期：2026-11-30（Asia/Shanghai）
- 对应票：[研究：验证 Antigravity MCP App 与 hooks 的项目及会话身份桥接](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/141)
- 基线：Antigravity App `2.36.0.0`，Windows 11 `10.0.26300`
- `app.asar` SHA-256：`D2BC25EAB00F2FF6F14395E45F13347EEF605AF5A63F28DB7EDBFD2AB42A7571`
- `language_server.exe` SHA-256：`A8895EEBA5C358B02EF369CE239E334AA4627B2A4E95763497B5242E098EBDEE`

## 结论摘要

**没有单一公开 API 能让 MCP App 直接取得 Antigravity 当前 conversation、project 或 cwd。** 但静态一手证据支持一个可实现的复合桥：

1. 插件提供的 Agent shell 命令读取 `ANTIGRAVITY_CONVERSATION_ID`、`ANTIGRAVITY_PROJECT_ID`、`ANTIGRAVITY_LS_ADDRESS` 和 `ANTIGRAVITY_CSRF_TOKEN`；
2. 该命令可用 ConversationService `GetConversation` 验证当前 conversation 所属的 `projectId`，并以随机 correlation token 写入 `${PLUGIN_DATA}`；
3. Agent 调用插件 MCP tool 时把 correlation token 放在显式参数里；
4. 插件 `PreToolUse` hook 匹配 `mcp_.*`，此时它同时拿到 `conversationId`、`workspacePaths`、`cwd`、`toolCall.id` 和 args，并把 token 绑定到这些值；
5. MCP server 取得同一次 `tools/call` 的 token，等待并验证 hook 写入的 claim，再把短生命周期 view token 返回给 MCP App；
6. MCP App 后续的 app-only `tools/call` 只携带 view token；server 不再要求 App 自报 conversation/project。

该方案必须使用**每次调用唯一、签名或随机不可猜、一次性、短 TTL、并发安全**的 token。`workspacePaths` 的最后一次值、`lastUserInput`、最近打开的 conversation、`stepIdx` 单独值或进程 cwd 都不能作为身份。

本方案尚未原生运行，因此当前合同只能是 **fail closed**：桥接未完整验证时，不自动跟随项目、不执行任何写入。

## 1. 基线事实

### 1.1 MCP App host context 不含会话身份

MCP Apps 标准 `McpUiHostContext` 的公开字段包括 theme、styles、locale、timeZone、displayMode、containerDimensions、platform、safe area、device capabilities 和 `toolInfo`。没有 `conversationId`、`workspacePaths`、`cwd` 或 `projectId`。来源：

- [MCP Apps host context](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiHostContext.html)
- 本机内置 `mcp-app-development` 文档：`C:\Users\27263\.gemini\antigravity\builtin\skills\mcp-app-development\SKILL.md:184-229`
- [Antigravity MCP Apps](https://antigravity.google/docs/mcp-apps/)

`toolInfo.id` 是触发当前 App 的 `tools/call` JSON-RPC RequestId，不是 conversation ID。它可以用于“同一 server 内把一次调用与一个 view 关联”，但不能单独证明用户项目。

### 1.2 hooks 有完整身份字段

Antigravity hooks 的共同输入包含：

- `conversationId`
- `workspacePaths[]`
- `transcriptPath`
- `artifactDirectoryPath`
- `modelName`
- `lastUserInput`
- `hookEventName`
- `cwd`

`PreToolUse` / `PostToolUse` 还具有 `toolCall.name`、`toolCall.args`、`stepIdx`；App 2.36 对应的 hook 文档/包还包含同一调用保持一致的 `toolCall.id`。来源：

- [Antigravity Hooks](https://antigravity.google/docs/hooks)
- 本机 `C:\Users\27263\.gemini\antigravity\builtin\skills\agy-customizations\docs\hooks.md:153-169`
- 本机同文件 `:185-207`（PreToolUse）和 `:246-261`（PostToolUse，call id 相同）
- [官方 changelog v1.5.4](https://antigravity.google/docs/changelog?ide=visual-studio&tab=extensions)：新增 `hookEventName`、`cwd`、`toolCall.id`

`PostToolUse` 不返回 tool output，只收到 name/args/error；因此不能用它反查不同 server 的输出。

### 1.3 hooks 可以匹配 MCP tools，但 hook 与 App 没有直接绑定

Build plugins 文档明确把 `mcp_.*` 列为 `PreToolUse` matcher 示例；当前官方 Hooks 页也说明 matcher 可匹配 MCP tools。来源：

- [Build plugins](https://antigravity.google/docs/build-plugins/)
- [Hooks](https://antigravity.google/docs/hooks)

但公开契约没有：

- MCP App view ID；
- App 与某个 `tools/call` 的映射事件；
- 保证 hook 与 App-only tool call 一一对应的事件；
- 多 conversation 同时写 hook 记录时的领域键。

因此 hook 只能在与 MCP call 参数中存在唯一 correlation token，或 `toolCall.id` 已被原生证明等于 MCP JSON-RPC RequestId 时使用。

### 1.4 Agent shell 能取 conversation/project

本机内置 first-party `conversations` skill 说明 Agent 运行的 shell 命令会收到：

```text
ANTIGRAVITY_LS_ADDRESS
ANTIGRAVITY_CSRF_TOKEN
ANTIGRAVITY_CONVERSATION_ID
ANTIGRAVITY_PROJECT_ID    # conversation 属于项目时
```

ConversationService `GetConversation` 返回 conversation 的 `metadata.projectId`、`environmentId`、parent/root 关系等。来源：

- `C:\Users\27263\.gemini\antigravity\builtin\skills\conversations\SKILL.md:23-41`
- 同文件 `:120-149`（GetConversation 返回字段）
- 同文件 `:70-79`（projectId 与 project-scoped conversation）

插件可在 `bin/` 或 `scripts/` 中提供一个 Agent 可执行的 identity helper。官方插件 changelog 已支持 `bin/` 工具；当前 2.36 的插件 hooks 也声明获得 `PLUGIN_ROOT`/`PLUGIN_DATA` 环境变量（来自 1.5.4 changelog，App 2.36 基线包含该代际能力）。

### 1.5 MCP server 进程本身没有 conversation/project

插件 MCP server 的公开环境变量只有 `PLUGIN_ROOT`、`PLUGIN_DATA` 和用户配置变量。MCP transport 的 session/request ID 可以标识协议会话，但不是 Antigravity conversation，也不能替代项目身份。来源：

- [Build plugins / plugin path variables](https://antigravity.google/docs/build-plugins/)
- [MCP Apps host limits](https://antigravity.google/docs/mcp-apps/)

因此 server 不能仅凭进程启动目录或“唯一 MCP 连接”推断项目。

### 1.6 sidecar 是候选旁路，但不能作为主桥

本机内置 Swarm sidecar 使用 `ANTIGRAVITY_CONVERSATION_ID`，其 HTTP API 默认取 sidecar 自己的 conversation ID。语言服务器二进制中可观察到：

```text
The calling conversation's own ID is in `ANTIGRAVITY_CONVERSATION_ID`
conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID
```

本机证据：

- `C:\Users\27263\.gemini\antigravity\builtin\plugins\swarm\sidecars\swarm_board\README.md`
- `...\swarm_board\app.js` 中 `currentConv()`
- `C:\Users\27263\AppData\Local\Programs\antigravity\resources\bin\language_server.exe` 字符串扫描

但 sidecar 官方公开文档没有承诺插件作者 UI 的高级 `has_web_ui` / `ui_config` 字段，也没有说明 sidecar 是否始终与每个 conversation 一对一。它可以作为原生实验候选，不能作为稳定首版主身份接口。

## 2. 为什么朴素方案不安全

### 2.1 “最后一次 hook 写入的值”

失败场景：

1. conversation A（项目 X）调用 hook，最后写入 `{A,X}`；
2. conversation B（项目 Y）立刻调用 hook，最后写入 `{B,Y}`；
3. A 的 MCP tool 请求在新值之后才到达 server；
4. server 读取最后值，把 A 写成 Y。

这是确定的竞态，不是概率性网络问题。

### 2.2 最近打开的 conversation

窗口、后台 subagent、swarm worker 和另一个项目可以并发打开 conversation。最近使用与发起 `tools/call` 的 owner 没有公开因果关系。

### 2.3 仅用 `workspacePaths` 或进程 cwd

- 一个项目可有多个 workspace roots；
- 同一目录可能被多个项目引用；
- MCP server 的 cwd 是插件目录，不是 Agent workspace；
- App-only tool call 没有 hook cwd 保证。

### 2.4 仅用 `toolCall.id` / `toolInfo.id`

它们是 request/call 级别标识，不是项目标识，也可能只在单次协议连接内有意义。它们必须和 server 生成的 token/记录配对，不能替代 project/workspace 证明。

### 2.5 让模型自由传 project path

模型输出不可作为可信根路径。路径必须来自宿主 hook 的 `workspacePaths`、Agent identity helper 的 canonical 结果，或用户显式选择，并经 server 再次 canonicalize/验证。

## 3. 推荐的复合桥

### 3.1 信任链

```text
Agent shell env
  -> identity helper
  -> ConversationService GetConversation(projectId)
  -> per-call nonce + pending conversation record

Agent calls MCP App opener with nonce
  -> PreToolUse(mcp_.*) hook receives nonce + conversationId + workspacePaths + cwd + toolCall.id
  -> atomically writes claim keyed by hash(nonce)

MCP server receives same tool call
  -> verifies nonce
  -> loads pending + hook claim
  -> requires conversationId/projectId/root consistency
  -> returns opaque viewToken + confirmed binding

MCP App
  -> keeps viewToken only for this view
  -> every app-only tools/call repeats viewToken
  -> server authorizes each request against that bound record
```

### 3.2 两个 token

| token | 产生者 | 生命周期 | 用途 |
| --- | --- | --- | --- |
| `bridgeToken` | identity helper / hook bridge | 单次打开，≤60 秒，一次性 | 把 Agent shell 身份与对应 MCP tool call 关联 |
| `viewToken` | MCP server | 当前 view，可撤销、有限 TTL | 让 App-only tools 在已确认 conversation/project 内执行 |

Token 至少包含：

- 128-bit nonce；
- plugin instance id；
- issued/expiry；
- expected conversationId；
- expected projectId；
- expected canonical root(s) hash；
- server-side random secret/HMAC 或等价的不可伪造验证。

不把 LS CSRF token、credential 或完整 path 写入 token；磁盘记录放 `${PLUGIN_DATA}`，权限最小化并按项目/插件版本清理。

### 3.3 identity helper 的输入/输出

建议 helper 输出仅供 Agent 传给 MCP tool：

```json
{
  "bridgeToken": "…",
  "expiresAt": "…",
  "projectId": "…",
  "candidateRoot": "C:\\…",
  "mode": "conversation"
}
```

helper 必须：

1. 读取 shell env；
2. 用 `GetConversation` 验证 `ANTIGRAVITY_CONVERSATION_ID` 的 metadata；
3. 与该 conversation 的 `ANTIGRAVITY_PROJECT_ID` 及 `cwd` 对照；
4. 对 cwd 做 canonicalize，并确认在当前项目资源内；
5. token/记录原子写入 `${PLUGIN_DATA}`；
6. 返回错误而不是猜测 project。

### 3.4 hook 的职责

PreToolUse matcher 只匹配实际插件 MCP tool 前缀，例如：

```json
{
  "matcher": "mcp_.*mattskills.*(open|bind|panel).*"
}
```

具体 regex 必须从实际 `tools/list` 名称验证，不能照抄占位。

hook：

1. 只接受携带已存在 `bridgeToken` 的 opener；
2. 把 `{hash(token), conversationId, workspacePaths, cwd, toolCall.id, hookEventName, observedAt}` 原子写入 `${PLUGIN_DATA}/claims/`；
3. 记录失败关闭状态；
4. 对不安全的 args/路径返回 `deny`；
5. 不把 `toolCall.id` 直接作为唯一键，因为跨 conversation 的重用没有公开保证。

如果 hook 无法写 claim，返回 deny 或至少让接续 MCP server 看不到 claim 并拒绝绑定。

### 3.5 MCP server 的职责

server receives opener args:

1. 拒绝缺 token、过期 token、replay；
2. 读 pending + hook claim；
3. 要求 conversationId/projectId/cwd/root 一致；
4. 把 claim 一次性消费，生成 viewToken；
5. `structuredContent` 返回 viewToken、项目摘要和能力，不返回 LS CSRF；
6. App-only calls 必须带 viewToken，缺 token 只允许无项目读或显式 project selector。

### 3.6 当前/新 conversation

- 当前 conversation：MCP App 使用其 owning conversation 的 `sendMessage`；发送后，子 agent 执行 identity helper/bootstrap skill，再读回绑定。发送动作可先完成，写操作要等绑定完成。
- 新 conversation：`sendMessage(target:"new")` 返回新 conversationId；初始 prompt 带上“先运行 identity bootstrap，再用 view token”的指令。不要在子 conversation 尚未完成身份验证时写项目文件或 GitHub。
- 全局面板：无 conversation capability。只允许显式 project/repo selector，任何 conversation-bound 动作禁用。

## 4. sidecar / conversation API 的边界

### 可采用

- Agent shell 的 conversation/project env 与 ConversationService `GetConversation` 可作为第一段身份。
- 插件 `bin/` helper 可作为用户/Agent 可运行的身份初始化入口。

### 谨慎采用

- sidecar 的 `ANTIGRAVITY_CONVERSATION_ID` 只作为实验旁路；需要证明每个 sidecar 与 conversation 的进程关系、插件安装、生命周期、重启和并发。
- `toolCall.id`/`toolInfo.id` 只作为辅助关联键；需要原生证明二者对应关系。

### 不采用

- 通过绝对路径或最近打开的 conversation 推断。
- 用 hook 的最后写入值。
- 让 App 自己传 project 字符串后直接信任。
- 依赖未公开 sidecar SDK 的 UI 组件/内部 board 文件格式。
- 把 host `workspacePaths` 之外的路径写入 project scope。

## 5. 并发与失败关闭用例

| 用例 | 期望 |
| --- | --- |
| 同一项目 A/B 两个 conversation 同时打开 panel | 两个 viewToken 分别绑定 A/B，不串数据 |
| 两个项目 A/X、B/Y 并行，调用乱序 | claim 按 nonce 查表，无最后值竞态 |
| PreToolUse 成功、MCP server 晚到 | pending claim 仍在 TTL 内，绑定成功一次 |
| hook 未触发或失败 | server 拒绝绑定；UI 显示未绑定，不写 |
| token replay/跨 conversation 复用 | 拒绝并审计 |
| conversation 移动项目后使用旧 token | 旧 claim 失效，要求重新绑定 |
| 多 root 项目且 cwd 不唯一 | 明确 repo 选择或 fail closed |
| 手动打开 `{}` | unbound/read-only；不发消息、不写 |
| global 页面 | 无 conversation，仅显式项目选择 |
| App frame 重载/关闭 | 旧 viewToken 可撤销；重新绑定 |
| swarm worker 各自同时运行 | 每个 worker 独立 conversationId/root；不能继承 coordinator 的 token |
| 新 conversation 子 agent | 先 bootstrap；身份未完成前禁止写 |
| 插件关闭/更新 | 记录失效和清理；旧 server/view token 不再被信任 |

## 6. 最小原生实验

该实验是新票决议前的门槛，不应直接实现产品：

1. 在临时插件中加入：
   - `bin/identity-fixture`：读取 env、调用 `GetConversation`、生成随机 bridgeToken 并写 `${PLUGIN_DATA}`；
   - `hooks.json`：`PreToolUse` matcher 只匹配唯一测试 MCP tool；
   - 临时 MCP server：一个 `open_fixture` App tool 和一个 app-only `read_binding` tool；
   - 唯一测试 MCP App 显示 token 的摘要，不显示 secret。
2. 在同一项目的两个 conversation 分别运行 identity helper 并调用 opener；把调用交错/延迟到不同顺序。
3. 在另一个项目重复；检查 hook claim、MCP server 收到的 request id/toolInfo.id、workspacePaths、cwd 和 terminal transcript。
4. 增加一个 swarm worker 测试：worker 自己的 conversation 是否可执行 helper、hook 是否继承、workspace 是否隔离。
5. 删除 claim 或 hook 失败，验证 server fail closed。
6. 仅展示只读结果，不执行任何 GitHub/Git 写；测试后删除临时插件并恢复配置。

通过标准：

- 并发 A/B 与跨项目均无串绑；
- 每次 claim 只消费一次；
- hook 缺失时写入和项目跟随均拒绝；
- App-only tool call 只靠 viewToken 能保持同一绑定；
- global/manual launch 明确为 unbound；
- 新 conversation 和 worker 在 bootstrap 前不获得写权限。

未通过任一项，Antigravity 插件不得宣称“自动项目跟随”或“项目隔离写入”。

## 7. 推荐实施合同

1. **身份优先于数据**：MCP App 首屏可以先显示 loading/unbound；没有已证明身份时不加载项目敏感写能力。
2. **每次调用唯一 token**：不依赖 request ID 在不同协议层相等，不依赖最后 hook。
3. **服务器二次验证**：hook 写入不是授权本身，server 仍要验证 token、scope、canonical paths、项目与环境。
4. **当前/新 conversation 是发送语义**：发送后必须在新 conversation bootstrap；发送成功不等于写入授权。
5. **只读 fallback**：手动/全局入口允许显式项目选择或空状态，不自动把上次项目当作当前。
6. **审计最小化**：记录 token 哈希、conversation/project hash、toolCall.id、事件、结果和错误种类；不记录 CSRF、credentials 或完整 model prompt。
7. **未验证前 fail closed**：项目/写入桥、hook 并发、Swarm 可见性和 App-only tool 权限必须分别原生验证。

## 8. 仍待原生验证

- `ANTIGRAVITY_CONVERSATION_ID`/`ANTIGRAVITY_PROJECT_ID` 在 App 2.36 的 plugin bin/shell 中是否总可用，以及子 agent/swarm worker 是否相同。
- `GetConversation` 的 projectId 与实际 mounted workspacePaths 的一致规则。
- hook 对 `mcp_.*` 的实际触发顺序、名称、args 形态、toolCall.id 与 MCP JSON-RPC RequestId/`toolInfo.id` 的关系。
- App-only `tools/call` 是否触发 PreToolUse hook，还是只触发 host 权限链。
- hook 写 claim 与 MCP server 并发读的可见性、文件锁和 Windows 原子 rename 行为。
- sidecar 是否一个 conversation 一个进程，以及插件 sidecar 的环境变量稳定性。
- MCP App 在侧栏关闭/重载/全局切换时 view token 的撤销和重绑定。
- 多 root、远程项目、项目移动、workspace trust 和项目 file 权限。

这些未验证项应在 `#134` 原型或后续原生实现验收中解决；当前不能把它们写成已支持。
