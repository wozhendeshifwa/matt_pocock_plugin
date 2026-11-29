# Issue #122：DSH Desktop 的项目身份、会话草稿与本地数据契约

核对日期：2026-11-30

对应地图：[规划 MattSkillsDeck 从 Codex 本地移植到 DeepSeek Harness](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/118)

技能来源：已完整读取 `C:\Users\27263\.codex\skills\research\SKILL.md`，按本地只读备用规则执行。下文不把技能名注入写成宿主已加载技能。

## 结论

本机基线的最终状态是 **DeepSeek Harness Desktop / bundled runtime `0.2.2-rc.5`**，Windows x64。DSH 对本地插件提供的身份与数据能力已经足以承载 MattSkillsDeck 首版，但语义与当前 Codex 适配不同：

1. DSH 的聊天身份是 `SessionId`，不存在另设的 Codex thread 身份；右侧栏等 session-scoped 槽位直接注入当前 Session。
2. 项目身份主要来自 `WorkspaceId + Workspace.path + SessionHeader.cwd`。Workspace 是持久化的目录登记，Session 加入 Workspace 时其不可变 `cwd` 必须与 Workspace 的规范化路径一致。项目外和 cwd 缺失的 Session 可以显示为“未分组”，但不能猜成上一个项目。
3. 当前会话草稿由 `ui-conversation` 的 `inputActions` / `conversation.input` 管理。正式 API 支持 `replace`、`append`、`keep`，会返回 `applied`、`preserved` 或 `blocked`，不会自动发送。
4. 新会话草稿由 `uiWorkspace.startSession(workspaceId, { prompt, whenDraftExists })` 完成：它复用或创建目标 Workspace 的 blank Session，在导航前初始化该 Session 的草稿，也不自动发送。需要更强确认时，可用 `connectWorkspace` + `sessions.retain` + `conversation.input.requestDraftInitialization` + `uiWorkspace.openSession` 组合。
5. DSH 可以创建、定位、提示和观察独立 Session；`create` 只创建，`prompt` 才把队列输入交给 Agent，`state` / `observeState` / `wait` 提供运行与等待状态。草稿和运行是两个明确分开的阶段。
6. 插件设置应走插件自己的 Config 与 DSH Settings/Config Editor；非事件型持久数据优先使用 `ctx.storageDomain`。DSH 没有统一的“每插件数据目录”，需要自有文件时应在 `profileContext` 给出的 DSH 根内建立唯一命名空间。
7. 凭据只能通过 `ctx.credentials`。插件不应直接读写 `$DSH_HOME/.credentials.yaml`，也不能把凭据复制进 cache、日志或项目文件。
8. **DSH 插件代码运行在 Desktop 的同一个 Electron Node-mode 进程中，不在 agent workspace sandbox 内。** 当前 profile 默认权限又是 `danger-full-access`。因此首版必须自行实现固定写入面、路径校验、确认、审计和备份；不能把 DSH 的模型工具沙箱误认为插件权限沙箱。
9. 当前 `desktop` profile 已安装 MattSkillsDeck `1.8.0-rc.7`，但未启用：它只在依赖和 `node_modules` 中，不在 `dsh.profile.bundles`；插件页显示启用开关，两组组件均为“已关闭”，最后一条插件操作也是 `enabled:false`。因此本票验证的是宿主契约，不是插件本体在 DSH 中已通过原生运行验收。

## 本机版本与证据分级

本文使用三种证据：

- **官方文档/源码**：固定在官方 tag `dsh-v0.2.2-rc.5`，commit `9c2670d3bce5275e0d1610272958121af87787bb`。
- **本机随包静态事实**：从已安装 Electron 包、profile 与包内容读取；不执行插件。
- **本机只读运行事实**：DSH Desktop 实际窗口和现有 profile 的可见状态，不输入、不发送、不改配置。

| 事实 | 最终值 | 证据 |
|---|---|---|
| Desktop 可执行文件版本 | `0.2.2-rc.5` | `DeepSeek Harness.exe` 的 FileVersion |
| bundled runtime | `@deepseek-ai/dsh-desktop-runtime@0.2.2-rc.5`、`@deepseek-ai/dsh@0.2.2-rc.5` | `resources/app.asar!dsh/package.json` |
| Electron 内置 Node / pnpm | `24.21.0` / `11.28.5` | `resources/app.asar!dsh/desktop-runtime.json` |
| `app.asar` SHA-256 | `83056CD15D2BD3D42C076362DFB07D2C4B920D579F1C374680DD34BBF2A2877D` | 本机 `Get-FileHash` |
| 安装目录 | `C:\Users\27263\AppData\Local\Programs\DeepSeek Harness` | 本机路径 |
| `desktop` profile | `C:\Users\27263\.dsh\profiles\desktop` | 本机 profile |
| 当前 MattSkillsDeck 包 | `1.8.0-rc.7`，已安装但未启用 | profile `package.json`、插件页、`plugin-operations/operations.jsonl` |

桌面启动时加载 `desktop` profile，先按顺序组合 profile manifest 中的 bundles，再叠加 profile patch 与 home patch。官方证据：

- [Desktop host](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/apps/desktop-host/src/index.ts)
- [Profile boot](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/boot/app-boot/README.md)
- [Plugin packaging](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/docs/user/develop/basic/publish.md)

## 项目与会话身份

### Workspace 是持久目录登记，不是 Codex thread

DSH 的 `Workspace` 由一个稳定 UUID、规范化目录路径、显示标题和有序 Session 成员构成。路径身份的唯一定义是 `fs.realpath` 解析后的字符串；Session 归入 Workspace 时，存储的 `SessionHeader.cwd` 必须是绝对路径，并且 canonical 值与 Workspace 路径一致。

本机 `C:\Users\27263\.dsh\storages\workspace.json` 是 `storageDomain` 的 `workspace` v2 数据。它实际包含一个条目：

- `path: "C:\\Users\\27263\\Desktop\\matt_pocock_"`
- `title: "matt_pocock_"`
- `sessionIds` 为已登记 Session ID 数组

因此当前 Codex 地图项目在 DSH 中是明确的项目目录，不需要再推断 Codex thread 的 `cwd`。

官方契约：

- [Workspace subsystem](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/docs/subsystems/workspace.md)
- [`packages/workspace/workspace/README.md`](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/workspace/workspace/README.md)
- [SessionHeader in persistence](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/docs/subsystems/persistence.md)

### Session 是聊天与 Agent 的共同身份

DSH Client 的 session-scoped 槽位由当前 `SessionId` 创建 scope。`sessions.retain(sessionId)` 返回：

```ts
interface SessionBinding {
  readonly sessionId: SessionId
  readonly session: SessionFace
  readonly eventSource: SessionEventSource
  readonly ctx: AgentContext
}
```

右侧栏槽位通过 `inject(sessionId)` 得到当前 Session。插件再从 `sessions.list.getSnapshot().byId[sessionId]` 读取 `cwd`、`blank`、`running` 等目录/列表事实。不存在把 Codex `threadId` 再映射一次的 DSH 契约。

官方源码：

- [`SessionBinding`](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/api/session-controller/src/client/sessions/service.ts)
- [`ISessions` create/retain](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/api/session-controller/src/client/contract/sessions.ts)
- [`SessionSummary.cwd` / `blank` / `running`](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/api/session-controller/src/types.ts)

### Projectless 与多项目

| 场景 | DSH 行为 | 首版处理 |
|---|---|---|
| 正常 Session 槽位 | 有当前 `SessionId`，可由 Workspace 列表反查项目 | 原生支持项目跟随 |
| 同一 Workspace 多个 Session | 每个 Session 独立，但 Workspace 相同 | 原生支持共享看板入口 |
| 多项目并排 | Workspace 列表有多个 canonical path | 每个面板按 Session 解析，不缓存全局“最后项目” |
| `cwd` 缺失的旧 Session | 可存在，但不会成为有效 Workspace 成员；UI 显示在“未分组” | fail closed：不加载、不派发项目看板 |
| 无 Session 的 Global panel | 没有隐式“当前 Session” | 必须显式选择 Workspace，或只显示项目选择器 |
| Workspace 目录暂时缺失 | 已登记成员保留；新 Session 不能据此重新加入 | 显示不可用，不猜路径 |

“未分组”已在本机 DSH 侧栏实际出现。官方 Workspace 文档也明确说明 cwd-less legacy Session 保持 Ungrouped，且新 Session 只通过 attach 流程加入 Workspace。

### 与技能“项目根”的区别

DSH 的文件型 Skill provider 另有一套项目根规则：向上查找最近的 `.git`；没有 `.git` 时使用传入 cwd。这个根用于技能发现，不能替代 `Workspace.path` 或 Session 的持久项目所属。

## 当前与新会话草稿

### 当前 Session

session-scoped 槽位的标准 `inputActions` 提供：

- `setDraft(text)`：整份替换纯文本草稿；
- `captureInsertion()` + `insertText(text, span)`：在未变化的选区/版本上插入；
- `persistDraft()`；
- `submit()`：显式提交，草稿 API 本身不会调用。

更完整的保留策略是：

```ts
ctx.conversation.input.requestDraftInitialization(binding, {
  prompt,
  whenDraftExists: 'keep' | 'replace' | 'append',
})
```

返回值是：

- `applied`：请求文本已采用；
- `preserved`：已有草稿按 `keep` 保留；
- `blocked`：Session generation 已被释放，或输入正处于提交阶段。

`replace` 只替换文本与内联引用，不替换浏览器附件；`append` 在已有文本后增加新段落；`keep` 保留原文。这个分级语义必须原样映射到 MattSkillsDeck。

官方源码：

- [`DraftInitializationOptions` / `InputActions`](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/client/ui-conversation/src/client/contract/input.ts)
- [`requestDraftInitialization` implementation](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/client/ui-conversation/src/client/input/facade.ts)
- [Composer/draft behavior](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/client/ui-conversation/README.md)

### 新 Session

官方一阶入口是：

```ts
ctx.uiWorkspace.startSession(workspaceId, {
  prompt,
  whenDraftExists: 'keep' | 'replace' | 'append',
  agentPreset,
})
```

行为顺序：

1. 选择目标 Workspace 中可复用的 blank Session；没有则让 Host 创建；
2. 在导航提交前，把 prompt 写入那个精确 retained binding；
3. 打开目标 Session；
4. 不发送 prompt。

`whenDraftExists` 默认 `keep`。它只影响文本与内联引用；附件无论哪种模式都保留。若输入已进入提交阶段，准备会返回 blocked 并保留原选择。

`startSession` 本身返回 `void`，失败通过 Workspace 通知通道显示。若产品需要机器可确认的结果，应使用下面的低阶顺序：

```ts
const sessionId = await ctx.uiWorkspace.connectWorkspace(workspaceId)
const reference = ctx.sessions.retain(sessionId, { source: 'mattskillsdeck' })
await reference.ready
const result = ctx.conversation.input.requestDraftInitialization(reference.binding, {
  prompt,
  whenDraftExists: 'keep',
})
if (result !== 'blocked') ctx.uiWorkspace.openSession(sessionId)
reference.release()
```

注意：实际实现应把 retain 到打开期间的引用所有权和释放写清楚，避免 release 早于 UI 消费。

官方源码：

- [`UiWorkspace` contract](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/client/ui-workspace/src/client/navigation.ts)
- [Workspace draft initialization tests](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/client/ui-workspace/tests/workspaces-service.client.spec.ts)

### 当前 MattSkillsDeck 实现与正式契约的差异

冻结的 DSH 插件也对当前/新会话做草稿，但实现更底层：

- 当前 Session 通过组件 `props.inputActions.setDraft` 写入，随后自行探测焦点；
- 新 Session 先调用 `sessions.create({ workspaceId | cwd, agentPreset: 'ptc' })`，再把文本放到插件自己的 `storeOf(sessionId).incomingDraft`，或用 DOM selector 找输入框；
- 打开时优先 `uiWorkspace.openSession`，再回退旧的 `sessions.open`。

这说明上游已经验证了草稿优先的交互方向，但迁移时不应继续依赖私有 store 槽或 DOM selector。DSH `0.2.2-rc.5` 提供的 `startSession` / `requestDraftInitialization` 能直接表达“保留、替换、追加、不发送”，应成为新实现的主路径。

本机包证据：

- [`vendor/mattskills-1.8.0-rc.7/lib/client.js`](../../vendor/mattskills-1.8.0-rc.7/lib/client.js) 的 `openTextInNewSession`、`inject` 与 `props.inputActions.setDraft` 路径。

### 草稿持久化

DSH 把当前/新 Session 的未发送草稿存进 renderer `localStorage`：

```text
key: dsh.conversation.<sessionId>
value: { draft: <structured draft>, view?: <selected view> }
```

草稿支持纯文本，以及 file、folder、Session reference chips 和 quotes。它们跨 Session 切换与 reload 保留；浏览器附件对象本身不进入这个持久化。

因此：

- 草稿不写入 Session event log；
- 草稿不自动变成模型可见消息；
- DSH HOME 自身不保存 composer draft；
- 清空 Chromium/Desktop userData 可能清掉草稿；
- 插件生成的提示词若只准备为草稿，应明确显示“未发送”。

官方源码：

- [`stores.ts` key and parser](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/client/ui-conversation/src/client/stores.ts)
- [Draft persistence behavior](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/client/ui-conversation/README.md)

## Session 创建、运行与观察

### 能做什么

Host 的 `ctx.sessionController` 与 Client 的 `ctx.sessions` 提供：

- `create({ workspaceId?, cwd?, sessionId?, agentPreset? })`：创建或复用 blank Session；只创建，不自动执行；
- `retain(sessionId)` / `openSession(sessionId)`：持有/显示 Session；
- `ISession.prompt(content, 'queue' | 'steer', signal, requestId?)`：把输入交给 Agent；
- `ISession.cancel()`：取消正在运行的 turn；
- `session.state({ sessionId })`：读取 `active`、`running`、`queue`、`pendingInput`；
- `session.observeState(...)`：订阅完整状态替换；
- `session.wait({ sessionId, timeoutMs?, afterSeq?, maxMessages? })`：等 `idle`、`input-required` 或 `timeout`；
- `session.events(...)` / `session.follow(...)`：读取历史与连续 live 事件；
- `session.observeEvent(...)` / `session.observeProjections(...)`：按 Session 观察。

`prompt` 成功只说明输入已被 inbox 接收，不等于 turn 完成。要展示任务进度，必须订阅 state/event 或使用 `wait`；不能把一次 `prompt` 返回当成执行结果。

官方源码：

- [`SessionController`](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/api/session-controller/src/index.ts)
- [Session Controller README](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/api/session-controller/README.md)
- [`SessionState` wire contract](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/api/session-controller/src/types.ts)

### 对 MattSkillsDeck 的建议

“当前聊天”与“新聊天/新 Session”应是两个宿主端口：

```text
current session:
  setDraft | requestDraftInitialization
  no prompt

new session:
  startSession(workspaceId, draft options)
      or connectWorkspace + exact draft initialization + openSession
  no prompt

optional run:
  session.prompt(queue)
  session.observeState / wait / follow
```

如果产品保留“执行”动作，应该把“填入草稿”和“发送执行”作为两个可观察状态。若沿用当前 Codex 版的安全边界，首版只创建草稿；若产品决定允许自动执行，需要另立决策并在确认对话框中明确。

## 本地数据、权限与恢复

### DSH 根与当前本机位置

DSH 的默认根为 `$DSH_HOME`，本机为 `C:\Users\27263\.dsh`。当前实际目录包括：

| 数据 | 本机位置/形式 | 所有者与说明 |
|---|---|---|
| Session 日志 | `$DSH_HOME\sessions\<project-key>\<session-id>\session.v4.jsonl.zstd` | current v4；按 cwd 项目目录和 Session 目录分层 |
| Workspace 与非事件持久数据 | `$DSH_HOME\storages\*.json` 或 per-record 目录 | `storage-json` backend；当前 `workspace.json` |
| Session projection cache | `$DSH_HOME\storages\session_projcache` | 由 Session 子系统维护，不应作为权威手改 |
| 凭据 | `$DSH_HOME\.credentials.yaml` | DSH credentials-local 管理；本次未读取内容 |
| CLI/宿主日志 | `$DSH_HOME\logs`、profile `.plugin-manager\logs` | 诊断用途 |
| Desktop shell 数据 | `%APPDATA%\@deepseek-ai\dsh-desktop` | Chromium cache/localStorage、快捷键设置、desktop locale、crash/plugin operation logs |
| Desktop package | `$DSH_HOME\profiles\desktop\node_modules`、`package.json`、`pnpm-lock.yaml` | 由 plugin manager 管理 |
| 第三方插件自有原始数据 | 当前可见 `profiles\desktop\plugin-data\<vendor>.<plugin>\` 范例 | DSH 没有强制统一 API；只是本机一种插件约定 |

当前插件自己的旧缓存在：

```text
C:\Users\27263\.dsh\profiles\desktop\.dsh-mattskillsdeck-cache\
```

其中已有命名状态、Session tickets、按仓库快照与日志。它们是迁移时需要兼容或迁移的产品数据，但不能直接假定为 DSH SDK 的稳定公共契约。

### 设置与持久数据应该怎么存

| 数据类型 | 推荐介质 | 原因 |
|---|---|---|
| 用户可编辑插件配置 | Config schema + DSH Settings，必要时经 `ctx.configEditor.edit()` 写 profile patch | DSH 负责字段验证、profile override、HMR 和未来兼容 |
| 一次性状态/后端选择 | 自有 `storageDomain` 或 storage-backed domain | 原子写、版本校验、并发写链和恢复语义 |
| 可丢失的视图偏好 | `createSnapshotStore(..., { persist })` / browser local storage | 已有客户端持久化模式 |
| 需导出的日志 | 插件自有持久目录，使用唯一命名空间 | 便于诊断和清理 |
| 凭据/授权 grant | `ctx.credentials` | 设置只存引用，不把 secret 写进配置 |
| 可重新抓取的 GitHub 快照 | 自有 cache，可明确失效与删除 | 不能当权威源 |

`profileContext` 提供：

```ts
interface ProfileContext {
  readonly name: string
  readonly dir: string
  readonly patchPath: string
  readonly installAnchor: string
  readonly cwd: string
  readonly home: string
  readonly startedBundles: readonly string[]
  readonly overlays: readonly PatchOptions[]
  // ...
}
```

但这个结构没有提供 `pluginDataDir`。若首版需要原始插件文件，应采用单一、可读、可备份的根，例如：

```text
<profileContext.home>\plugin-data\wozhendeshifwa.mattskillsdeck\
```

并在私有文档中固定这个布局。不要散写到 `$DSH_HOME` 根、另一个插件目录或用户项目。

官方源码：

- [`ProfileContext`](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/boot/app-boot/src/profile-context.ts)
- [Storage subsystem](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/docs/subsystems/storage.md)
- [JSON storage backend](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/storage/storage-json/README.md)
- [Settings](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/settings/settings/README.md)
- [Config editor](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/boot/config-editor/README.md)

### 插件权限不是 agent sandbox

DSH Desktop 的 Host 和插件运行在同一个 Electron Node-mode 进程。安装后的插件代码继承 Desktop 用户的进程权限；它并非位于 workspace sandbox 内。插件 manager 官方文档也明确写着 installed Host code executes in-process outside the workspace sandbox。

本机 `desktop` profile 的 permission preset 当前为 `danger-full-access`：

```yaml
defaultPreset: danger-full-access
```

这只描述 Agent 工具/子进程的默认权限，不能保护插件自身的 Node 代码。即便改成 `workspace-write`：

- Windows ACL sandbox 只限制子进程写入，读取和网络仍不受限；
- 额外 writable roots 只作用于文件工具，不作用于 PowerShell、终端、PTC 等子进程；
- Desktop 和插件仍在同一进程，插件可以调用进程内服务。

因此首版不能宣称“插件受 DSH 沙箱保护”。正确边界是：

1. 安装前信任：第三方 bundle 必须在安装确认中明确“代码会以当前用户权限运行”。
2. 运行期最小权限：固定 gh/git argv 模板，禁止任意 shell；所有文件目标先 canonicalize 并检查根。
3. 写前备份：修改插件自己管理的用户数据前保留可恢复快照。
4. 确认：GitHub 外部写、push、关闭/合并、删除日志和清空缓存都要当次确认。
5. 审计：记录方法、项目 ID、是否确认、结果和内容哈希；不记录正文、token 或完整路径以外的敏感值。
6. 失败关闭：项目/cwd 缺失、身份冲突、写锁被占或状态未知时不使用“最后项目”。

官方证据：

- [Desktop installation ownership](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/apps/desktop/README.md)
- [Plugin manager permission warning](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/boot/plugin-manager/README.md)
- [Filesystem sandbox](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/docs/subsystems/sandbox.md)
- [Windows ACL limitations](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/sandbox/sandbox-local/README.md)

### 技能来源

DSH 有两层机制：

- `ctx.skills.registerProvider(...)`：插件注册一个同步 provider，生命周期随 Cordis fiber 释放；
- `ctx.skills.register(...)`：注册只读 runtime skill。

内置文件 provider 的优先顺序为：

| Rank | 来源 | 根 |
|---:|---|---|
| 100 | project-dsh | `<projectRoot>/.dsh/skills` |
| 200 | project-agents | `<projectRoot>/.agents/skills` |
| 300 | custom | `Config.customSkillDirs` |
| 400 | user-dsh | `<DSH_HOME>/skills` |
| 500 | user-agents | `<DSH_AGENTS_HOME>/skills` |
| 600 | bundled | `Config.bundledSkillDir` / `DSH_BUNDLED_SKILL_DIR` |

项目根取最近的 `.git` 祖先，否则用 cwd。provider 目录内容损坏时，该根不贡献候选，低优先级同名 skill 可暂时顶上；`SkillCatalogSnapshot.complete` 会暴露 catalog 是否完整，不能把部分目录当完整技能集。

当前 MattSkillsDeck 自带 `bundled-skills`，DSH 中已有适合它的正式 provider 接口。首版应使用 DSH skill registry/provider，不应复制 Codex 的文件发现或把“技能文件存在”写成当前聊天已加载。

官方源码：

- [Skills subsystem](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/docs/subsystems/skills.md)
- [`ctx.skills.registerProvider` / `register`](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/skill/skill/src/index.ts)

### 安装、升级与失败恢复

DSH 的 package manager 提供：

- profile manifest `dsh.profile.bundles` 决定 bundle 是否激活；
- profile `package.json` 与 `pnpm-lock.yaml` 决定安装内容；
- 写入由 profile 锁串行化；
- 失败或取消的 pnpm operation 会恢复安装前的 manifest/lockfile 快照；
- 已安装但 activation/import 失败不会自动删除包，目标状态会如实报告失败；
- HMR 开启时，bundle 的启用、禁用、移除可 live recompose；启动专用插件可能返回 `restart-required`；
- Desktop fatal recovery 可以“禁用第三方 bundle、备份 profile patch、重启”；备份文件命名为 `cordis.patch.yml.bak-<timestamp>`；
- profile reset/uninstall 与 plugin state 恢复不由插件自动继承。

本机当前已有一个历史 profile patch 备份：

```text
C:\Users\27263\.dsh\profiles\desktop\cordis.patch.yml.bak-20261022
```

这证明宿主具备 patch 备份路径，但不能作为产品数据备份。

MattSkillsDeck 自己的恢复要求：

- 用户选择和布局使用带版本与 schema 的持久记录；不兼容时保留旧文件并提示重新选择；
- cache、命名状态、Session tickets 可以重建，不得影响 GitHub 原数据；
- mutation 写审计独立保存；
- HMR 卸载前 flush 必要状态；
- React/client state 不能作为唯一队列；
- 每次升级前备份自有数据根与 profile manifest，升级失败可回滚；
- 插件被禁用或 import 失败时，首页仍能显示安全恢复说明。

官方证据：

- [Plugin manager](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/boot/plugin-manager/README.md)
- [Desktop recovery and diagnostics](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/apps/desktop/docs/diagnostics/README.md)
- [Storage failure semantics](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/docs/subsystems/storage.md)

## 本机只读运行观察

在不启用插件、不修改 profile、不提交任何表单的前提下，打开了已运行的 DSH Desktop 窗口并读取 accessibility tree：

- Desktop 当前可见多个 Workspace；“matt_pocock_”出现在 Workspace 树中；
- “未分组”也真实存在，说明 cwd-less/未归属 Session 是产品一种合法状态；
- 右侧只有当前 Session 的栏位；左侧有“全局面板”；
- 插件页显示 `dsh-mattpocock-skills-deck`、版本 `1.8.0-rc.7` 与“启用”开关；
- 插件页的组件列表显示两个组件均“已关闭”；
- 没有观察到 MattSkillsDeck 自定义右侧栏或状态栏。

这与 profile manifest 和 operation log 一致：包已安装但 bundle 未选择。它只能证明宿主界面与安装状态，不能证明插件在 DSH 中已运行。

## 能力矩阵

所有结论固定针对 DSH Desktop `0.2.2-rc.5`。

| 能力 | 结论 | 契约/限制 | 证据类型 |
|---|---|---|---|
| 当前 Session 身份 | **原生支持** | session-scoped 槽位注入 `SessionId`；`sessions.retain` 获取 binding | 官方源码 + 本机代码/UI 静态事实 |
| 当前项目根 | **原生支持** | `Workspace.path` + `SessionSummary.cwd` canonical 匹配 | 官方源码 + 本机 `workspace.json` |
| 同项目多 Session | **原生支持** | 同一 Workspace 持有多 Session；每个 Session 独立 scope | 官方源码 + 本机 Workspace 数据 |
| 多项目切换 | **原生支持** | Workspace registry/list 与 session route | 官方源码 |
| Projectless/未分组 | **原生支持，但 fail closed** | cwd 缺失不归属 Workspace；不能猜项目 | 官方文档 + 本机 UI |
| Global panel 自动项目跟随 | **可用替代** | 没有 Session scope；需显式 Workspace 选择器或仅展示全局概览 | 官方源码 |
| 当前 Session 全文替换草稿 | **原生支持** | `inputActions.setDraft(text)` | 官方源码 + 本机随包实现 |
| 当前 Session 保留/追加/替换草稿 | **原生支持** | `requestDraftInitialization` 返回枚举 | 官方源码 |
| 新 Session 草稿 | **原生支持** | `uiWorkspace.startSession(workspaceId, options)` | 官方源码 |
| 指定目标项目 | **原生支持** | `workspaceId`；Session 的 cwd 与 Workspace path 必须一致 | 官方源码 |
| 保留用户已有草稿 | **原生支持** | `whenDraftExists: keep/append/replace`；附件始终保留 | 官方源码 |
| 不自动发送 | **原生支持** | draft API 与 `startSession` 不调用 prompt | 官方源码 |
| 草稿结果回读 | **原生支持，需组合低阶 API** | `requestDraftInitialization` 返回 applied/preserved/blocked；`startSession` 本身是 void | 官方源码 |
| 草稿跨切换/重载 | **原生支持** | per-session `dsh.conversation.<id>` localStorage | 官方源码 |
| 独立任务 Session 创建 | **原生支持** | `sessions.create` 只创建 blank；可选 Workspace/cwd/preset | 官方源码 |
| 独立任务执行 | **原生支持，但为显式第二步** | `SessionFace.prompt` queue/steer；不是草稿 API 的副作用 | 官方源码 |
| 运行状态 | **原生支持** | `SessionState.running/active/queue/pendingInput` | 官方源码 |
| 运行等待/事件 | **原生支持** | observeState / wait / events / follow | 官方源码 |
| 技能来源 | **原生支持** | `ctx.skills.registerProvider` / local provider roots | 官方源码 |
| 技能列表完整性 | **原生支持** | `SkillCatalogSnapshot.complete` 区分完整与部分 | 官方源码 |
| 插件配置 | **原生支持** | Config schema + Settings/Config Editor | 官方源码 |
| 非事件插件数据 | **原生支持/需选型** | 优先 storageDomain；无统一 per-plugin data dir | 官方源码 |
| 插件代码权限沙箱 | **不支持** | 插件与 Host 同 Electron Node-mode 进程 | 官方文档 |
| 当前默认 Agent 沙箱 | **危险全开放，不是插件边界** | profile 默认 `danger-full-access` | 本机 profile |
| 凭据访问 | **原生支持，通过专用服务** | `ctx.credentials`；直接读 `.credentials.yaml` 不应成为产品路径 | 官方源码 |
| 包安装失败恢复 | **原生支持** | manifest/lockfile 快照恢复；activation 失败如实报告 | 官方源码 |
| HMR 卸载/重载 | **原生支持** | effect disposer；client rebuild 会丢失 React state | 官方源码 |
| Desktop fatal recovery | **原生支持/宿主级** | 禁用第三方 bundle、备份 patch、重启 | 官方源码 |
| 插件业务数据自动备份 | **不支持** | 插件自行负责 schema/version/backup | 官方源码 + 设计推断 |

## 会改变首版承诺的假设

以下假设成立时，矩阵可直接用于首版；任一项失败都应降级或重做验收：

1. **当前 Desktop 内打包的 DSH Client API 与 tag `0.2.2-rc.5` 一致。** 当前 app package 的版本完全一致；若要修改页面，仍应以运行时握手和真实插件启用验证为准。
2. **MattSkillsDeck 的浏览器插件能注入 `sessions`、`workspaces`、`uiWorkspace`、`conversation` 与 `sidebarRightTabs`。** 当前上游只声明旧注入集，但它已调用其中部分 API；迁移后要显式加入所需服务并检查等待/释放。
3. **新/Session 草稿必须持久化在浏览器 store，而不是 Session log。** 若产品要求草稿可跨设备共享，这不是当前 DSH 功能。
4. **首版沿用“只填草稿、不自动发送”。** 若用户要求真正的自动执行，必须单独定义 prompt 确认、运行观察和失败语义。
5. **插件安装者知道第三方便携代码会以 Desktop 用户权限运行。** 若要求不可信插件隔离，需要新的宿主进程/权限架构，本版 DSH 不具备。
6. **项目身份以 Workspace canonical path 为准。** 若产品希望支持 GitHub 子目录或 linked worktree 的 Codex 式项目映射，需要先决定 DSH Workspace 是多项目还是同项目子目录，不能用 Git common-dir 猜。

## 仍需 DSH 原生验收

本票未启用插件，因此以下必须进入首版真实桌面验收：

1. 在固定 `0.2.2-rc.5` 上启用候选 bundle，确认 Host/Client 两行加载、右侧栏与输入区 dock 可见。
2. 在 `matt_pocock_` Workspace 的两个 Session 分别设置草稿，验证不串项目、不自动发送，重新选择 Session 后草稿保留。
3. 在已有草稿中依次执行 `keep`、`append`、`replace`，确认文本与附件语义和返回结果一致。
4. 从当前 Session 点“新会话”：验证目标 Workspace、blank 复用/创建、草稿和人工发送边界。
5. 在“未分组”Session 与缺少 cwd 的旧 Session 中验证 fail closed，不沿用最后项目。
6. 用两个 Workspace 验证 Global panel 的显式项目选择，不把最近活动项目冒充当前项目。
7. 创建独立任务 Session 并显式 prompt，使用 state/follow 观察 running、input-required、idle 和失败。
8. 验证 restart/HMR、禁用插件、插件 import 失败和插件数据 schema 不兼容时的可恢复提示。
9. 触发一次本项目写路径，核对项目根、数据根、确认、审计和备份；验证凭据不回显、不进入日志。

## 研究边界

- 已读取官方 tag 源码、官方文档、自安装 Desktop 的 app metadata、profile manifest、operation log、Workspace store 和实际 UI accessibility tree。
- 没有启用 MattSkillsDeck，没有修改 profile、patch、package、lockfile、凭据或用户数据。
- 没有发送消息，没有创建/删除 Session，没有触发插件 API。
- 结论中的“支持”是官方契约或静态设备事实；未把静态 API 或 disabled plugin 当成 DSH 原生运行通过。
