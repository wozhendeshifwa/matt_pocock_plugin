# Antigravity App 2.36 插件与 MCP App 契约研究

日期：2026-11-30（Asia/Shanghai）  
对应票：[研究：核实 Antigravity App 插件、MCP App 与会话身份契约](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/131)  
状态：静态契约研究完成；未做插件安装、未做真实 MCP App 原生交互验收

## 结论摘要

1. Antigravity 的公开插件模型可以直接承载 MattSkillsDeck 所需的 skills、MCP server、MCP App、agents、rules 和 hooks。插件根目录使用 `plugin.json`，MCP server 定义使用根目录 `mcp_config.json`；安装后的插件代码位于只读目录，持久数据应放在 `${PLUGIN_DATA}`。见[插件构建规范](https://antigravity.google/docs/build-plugins/)和[插件管理说明](https://antigravity.google/docs/plugins)。
2. MCP App 可以在 Antigravity App 2.34+ 渲染 inline、`aux_pane` 侧栏、`global` 全页面和 file viewer。侧栏与全页面只在 Antigravity App 中渲染；CLI/IDE 仍只运行同一 MCP server 的纯文本工具。见[MCP Apps](https://antigravity.google/docs/mcp-apps/)。
3. MCP App 的公开 `hostContext` 提供 theme、styles、locale、timeZone、displayMode、containerDimensions、platform 等环境信息，但**不提供 conversationId、workspacePaths、cwd 或 projectId**。见 [McpUiHostContext](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiHostContext.html)。
4. Antigravity hooks 的公开输入确实包含 `conversationId`、`workspacePaths`、`transcriptPath`、`artifactDirectoryPath`、`modelName` 和 `lastUserInput`，但当前没有文档说明如何把这组 hook 上下文可靠地绑定到某个 MCP tool call 或 MCP App view。多 conversation 并发时，不能把“最后一次 hook 看到的工作区”安全地当成当前 MCP App 的项目。见[Hooks 输入契约](https://antigravity.google/docs/hooks)。
5. `app.sendMessage()` 会把一条 user message 发进当前或新 conversation；它不是“填入尚未发送的草稿”。全局视图没有 conversation，也不提供 message/updateModelContext 能力。`updateModelContext()` 会把内容作为下一条用户消息的附带 context pill，同样不是草稿注入。见 [MCP Apps SDK](https://apps.extensions.modelcontextprotocol.io/api/classes/app.App.html)。
6. 当前未跟踪的 `antigravity-plugin/` 有 31 个 skill 目录和基本 manifest，但不是可安装候选：构建与 MCP 配置引用了不存在的入口，缺少 README、安装/测试入口和真实 MCP App server。

## 基线与证据

本机目标：

- Antigravity App `2.36.0`，Windows 11 `10.0.26300`。
- `app.asar` 路径：`C:\Users\27263\AppData\Local\Programs\antigravity\resources\app.asar`
- `app.asar` SHA-256：`D2BC25EAB00F2FF6F14395E45F13347EEF605AF5A63F28DB7EDBFD2AB42A7571`
- 本机没有 `agy` 命令；因此本轮不能运行 `agy plugin validate`，CLI 验证仍待补。

官方契约证据：

- [Build plugins](https://antigravity.google/docs/build-plugins/)
- [Plugins](https://antigravity.google/docs/plugins/)
- [MCP Apps](https://antigravity.google/docs/mcp-apps/)
- [MCP](https://antigravity.google/docs/ide/mcp)
- [Hooks](https://antigravity.google/docs/hooks)
- [Customization discovery](https://antigravity.google/docs/customization-discovery)
- [Plugin JSON Schema](https://antigravity.google/schemas/v1/plugin.json)
- [MCP Apps host context](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiHostContext.html)
- [MCP Apps App API](https://apps.extensions.modelcontextprotocol.io/api/classes/app.App.html)

本机一手材料：

- 内置规范：`C:\Users\27263\.gemini\antigravity\builtin\skills\mcp-app-development\SKILL.md`
  - SHA-256：`617266D5C4946FACBF8B7197880A409DF530D824231FDE2A642B3DB282EB0AF8`
- 内置插件管理规范：`C:\Users\27263\.gemini\antigravity\builtin\skills\plugin\SKILL.md`
  - SHA-256：`61D4B73A11A2C14A88D909454F8FA435B6606B875D28B270B9267F7923866DFE`
- 已安装插件的落盘布局：`C:\Users\27263\.gemini\config\plugins\`
- 插件持久数据落盘布局：`C:\Users\27263\.gemini\antigravity\plugin_data\<plugin-name>\`

本地证据只证明当前 2.36.0 安装包的内容和目录形状；它不能替代真实安装、托盘菜单、权限确认和 MCP App iframe 的原生验收。

## 插件包模型

### Manifest

插件可以使用以下任一 manifest 位置：

- `<plugin-root>/plugin.json`
- `<plugin-root>/.antigravity-plugin/plugin.json`

后者的优先级更高，适合还需要支持 Claude/Cursor 等其他工具的多 provider 仓库。官方要求插件目录只有一个 coherent purpose，组件目录保持在插件根目录。来源：[Build plugins](https://antigravity.google/docs/build-plugins/)。

官方 schema 当前只必填 `name`，但严格验证和 Marketplace 对命名、版本、logo 有更多要求。推荐使用：

```json
{
  "$schema": "https://antigravity.google/schemas/v1/plugin.json",
  "name": "mattskills-antigravity",
  "displayName": "MattSkillsDeck",
  "version": "0.1.0",
  "description": "...",
  "logo": "assets/logo.svg",
  "suggestedPrompts": ["..."]
}
```

`name` 应为 lowercase kebab-case；`suggestedPrompts` 最多 3 条。`skills` 可作为 `skills/` 之外额外技能目录的声明。来源：[Plugin JSON Schema](https://antigravity.google/schemas/v1/plugin.json)、[Build plugins](https://antigravity.google/docs/build-plugins/)。

### 支持的组件

| 组件 | 默认位置 | 关键行为 |
| --- | --- | --- |
| Skills | `skills/<name>/SKILL.md` | 启动时仅加载 name/description，匹配后加载正文；插件 skill 命名为 `<plugin>:<skill>` |
| MCP servers | 根目录 `mcp_config.json` | server 名称为 `<plugin-name>_<server-key>` |
| Custom agents/subagents | `agents/<name>.md` 或 `agents/<name>/agent.md` | 可设 `subagent`、`mainAgent`、模型、工具白名单、`inheritMcp` |
| Rules | `rules/AGENTS.md` 或 `rules/<name>.md` | 插件启用时生效；根目录 `AGENTS.md` 不会作为 Antigravity plugin rule |
| Hooks | 根目录 `hooks.json` | 支持 SessionStart、PreToolUse、PostToolUse、PreInvocation、PostInvocation、Stop |

来源：[Build plugins](https://antigravity.google/docs/build-plugins/)、[Customization discovery](https://antigravity.google/docs/customization-discovery)。

### 安装与发现

已在当前 2.36.0 安装中确认的目录：

- 全局插件：`~/.gemini/config/plugins/<plugin-folder>/`
- 工作区插件：`<workspace>/.agents/plugins/<plugin-folder>/`
- 插件运行数据：`~/.gemini/antigravity/plugin_data/<plugin-name>/`

官方同时支持在 Antigravity App 中从本地目录或 GitHub URL 安装，以及把目录直接放入上述插件位置。来源：[Plugins](https://antigravity.google/docs/plugins/)、[Build plugins](https://antigravity.google/docs/build-plugins/)。

本机没有 `agy`，因此本轮以仓库和安装目录静态检查代替 CLI validation。开发门禁仍必须包含：

```text
agy plugin validate --strict <plugin-root>
agy plugin install <plugin-root>
agy plugin list --json
```

## Skills

官方 skill frontmatter 的稳定字段为：

- 必填 `name`：1–64 字符，lowercase kebab-case，并匹配父目录名。
- 必填 `description`：1–1,024 字符。
- 可选 `disable-model-invocation`。
- 可选 `license` / `compatibility`。

技能正文按需加载；脚本和参考资料应位于该 skill 目录内，并通过相对路径引用。工作区/个人同名 skill 优先于插件 skill，因此插件 skill 以 `<plugin>:<skill>` 命名空间隔离。来源：[Build plugins](https://antigravity.google/docs/build-plugins/)、[Customization discovery](https://antigravity.google/docs/customization-discovery)。

## MCP servers

插件根目录的 `mcp_config.json` 使用标准 `mcpServers` 结构。当前离线 MCP server 的推荐配置形态是：

```json
{
  "mcpServers": {
    "deck": {
      "command": "node",
      "args": [
        "${PLUGIN_ROOT}/scripts/mcp-server.mjs",
        "--data-dir",
        "${PLUGIN_DATA}"
      ]
    }
  }
}
```

已确认的路径变量：

- `${PLUGIN_ROOT}` 指向只读安装目录 `~/.gemini/config/plugins/<plugin-name>`，插件更新时整体替换。
- `${PLUGIN_DATA}` 指向持久的可写目录。App 2.36.0 的本机实际落点是 `~/.gemini/antigravity/plugin_data/<plugin-name>`。
- MCP server 进程自动获得 `PLUGIN_ROOT` 和 `PLUGIN_DATA` 环境变量。

来源：[Build plugins](https://antigravity.google/docs/build-plugins/)。本机目录是额外观察，不应替代官方变量。

官方推荐跨平台 server 使用 `"command": "node"`，因为这时会使用 Antigravity 自带 Node runtime。当前草稿硬编码 `C:\Program Files\nodejs\node.exe`，不满足跨平台和安装便携性。

官方插件构建页没有声明 `npm install` 或运行时安装依赖步骤。因此不能假定安装器会运行 `package.json` 的依赖安装；MCP server 和 App HTML 应采用自包含 bundling，或明确 vendor 所需运行时文件。这个结论属于**由公开安装契约推导出的工程约束**，仍需在真实安装中验证。

## MCP App

MCP App 是带 `ui://` HTML resource 的 MCP tool。资源 MIME 必须为 `text/html;profile=mcp-app`，HTML 上限 10 MiB。默认 CSP 为 `default-src 'none'`，内联 script/style 和 data/blob 资源可用；外部网络、frames 等必须显式声明。来源：[MCP Apps](https://antigravity.google/docs/mcp-apps/)、本机内置 `mcp-app-development` skill。

### 入口声明

```json
{
  "_meta": {
    "ui": {
      "resourceUri": "ui://mattskills/panel.html"
    },
    "com.google.antigravity/ui": {
      "entrypoints": [
        { "type": "aux_pane", "title": "MattSkillsDeck" },
        { "type": "global", "title": "MattSkillsDeck" }
      ]
    }
  }
}
```

入口行为：

- `aux_pane`：在 owning conversation 旁打开侧栏；手动从菜单打开时参数为 `{}`；同一 server/tool 共用一个 tab，重复调用更新现有 tab。
- `global`：从左侧 Plugins 打开全宽页面；参数为 `{}`；没有 conversation，也没有 message/updateModelContext 能力。
- inline：没有 `aux_pane`/`global` 的 UI tool 可在 conversation 中渲染。
- file：处理特定扩展名，不能与普通对话 tool 混用。

来源：[MCP Apps](https://antigravity.google/docs/mcp-apps/)。

### Host context

公开 host context 包含：

- `theme`：light/dark。
- `styles.variables` / `styles.css`：主题 token 与字体。
- `locale`、`timeZone`。
- `displayMode`、`availableDisplayModes`。
- `containerDimensions`。
- `platform`。
- `deviceCapabilities`、safe area、toolInfo。

Host 在主题、locale、尺寸等变化时发送 `host-context-changed`，App 应重新应用样式。来源：[McpUiHostContext](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiHostContext.html)、[MCP Apps SDK](https://apps.extensions.modelcontextprotocol.io/api/classes/app.App.html)。

**公开 host context 中没有 conversationId、workspacePaths、cwd、projectId 或 repository identity。** 2.36.0 内置 `mcp-app-development` skill 也没有声明这些字段；其 host context 说明仅包含 theme、styles、platform、displayMode、locale、timeZone 和 containerDimensions。因此“MCP App 自动跟随当前 conversation 的真实项目”不能被当作既有能力。

### App 能力

| API/能力 | 当前公开行为 | 对 MattSkillsDeck 的限制 |
| --- | --- | --- |
| `app.callServerTool()` | 只能调用同一 server、且对 app 可见的工具；每 view 最多 4 个并发 | 适合加载看板、保存 UI 状态、发起写计划 |
| `app.sendMessage()` | 发 text user message 到 owning conversation；新会话可带 `target:new` | 是“发送”，不是“填入未发送草稿” |
| `app.updateModelContext()` | 用户操作后，为下一条消息附 context pill | 不能静默挂载，也不能替代草稿 |
| `app.openLink()` | 外部 http/https | 不能借此绕过站内项目选择 |
| `toggle-aux-pane` | 打开 workspace file 的 side pane tab | 不是通用 tab controller |

来源：[MCP Apps](https://antigravity.google/docs/mcp-apps/)、[App API](https://apps.extensions.modelcontextprotocol.io/api/classes/app.App.html)、本机内置 `mcp-app-development` skill。

### 当前与新 conversation 的发送语义

- 侧栏 MCP App 属于一个 owning conversation；`sendMessage()` 默认把 text 作为 user message 发进该 conversation。
- `sendMessage` 可带 `_meta: {"com.google.antigravity/message":{"target":"new"}}`，在**同一 project** 新开后台 conversation，并在结果同一 `_meta` 下返回 `conversationId`。
- 官方只说明 text content；不能假定图片、附件、mention chips 或完整文件上下文都能由该调用携带。
- `global` 页面没有 conversation，因此 message/updateModelContext 都不可用。
- 当前公开契约没有“填入 composer 但不发送”的方法。

来源：[MCP Apps](https://antigravity.google/docs/mcp-apps/)、本机内置 `mcp-app-development` skill。新 conversation 的 project 继承仍须做一次真实 App 验收。

### 持久化

- App iframe 使用独立 origin；`localStorage`、IndexedDB、cookie 不可依赖，frame 关闭/重载时会丢失。
- 不应等待 teardown；Antigravity 当前不会发送 `ui/resource-teardown`，关闭时会移除 frame 并中止 in-flight tool calls。
- UI 状态和用户编辑应尽早通过 app-only MCP tool 保存。
- 服务端持久数据应放在 `${PLUGIN_DATA}`；插件代码目录是只读并在更新时替换。

来源：[MCP Apps](https://antigravity.google/docs/mcp-apps/)、本机内置 `mcp-app-development` skill。

## 项目与会话身份

### 公开身份的分布

| 数据源 | conversationId | workspacePaths | cwd/projectId | 是否可直接用于 MCP App |
| --- | --- | --- | --- | --- |
| MCP App hostContext | 无 | 无 | 无 | 否 |
| MCP server 进程 | 无公开字段 | 无公开字段 | 无公开字段 | 否 |
| Hook stdin | 有 | 有 | 有 mounted workspace paths；cwd 从路径推导 | 不是直接通道 |
| MCP tool 参数 | 只有调用方显式传入才存在 | 只有调用方显式传入才存在 | 只有调用方显式传入才存在 | 有条件 |
| Global MCP App | 没有 conversation | 无 | 无 | 否 |

来源：[McpUiHostContext](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiHostContext.html)、[Hooks](https://antigravity.google/docs/hooks)、[MCP Apps](https://antigravity.google/docs/mcp-apps/)。

### 可行但尚需验证的适配方向

1. **显式项目选择**  
   在 `aux_pane`/`global` 中显示 project selector；agent 启动面板时传入已确认的 workspace path。项目切换必须显式，不能把最近一次路径冒充当前项目。

2. **工作区级插件**  
   把插件放在 `<workspace>/.agents/plugins/<name>/`，server 可能从 `${PLUGIN_ROOT}` 推导所属工作区。但 Marketplace/全局安装位于 home 目录，不能依赖这个关系。该方案需要同时支持全局安装或明确只支持 workspace install。

3. **Hook 侧信道**  
   `SessionStart`/`PreToolUse` 等 hook 可把 `conversationId`、`workspacePaths` 写入 `${PLUGIN_DATA}`。这是当前最接近“自动项目跟随”的公开数据源，但存在并发竞态：hook 与 MCP tool call 没有公开的 call-id 关联，多个 conversation 同时运行时无法证明映射唯一。不得把最后写入值当确定身份。

4. **Agent 显式传参**  
   skill 要求主 agent 在调用面板工具时传入当前 workspace 和 conversation 标识。该项目标识来自 Antigravity 工具参数而非宿主自动注入；需要后续研究验证 agent 是否能稳定取得这些值。

这四个方向都影响架构决策，不应在 #131 内擅自选定。

## 当前草稿静态审计

审计对象：`C:\Users\27263\Desktop\matt_pocock_\antigravity-plugin\`

已确认：

- `plugin.json` 文件 SHA-256：`E881243515CC4B271C9119FDCFB0EE21ECADF1FEC2E2C00AAABD13DF66875058`
- `mcp_config.json` SHA-256：`EC56BB0921CBCA356F03F81C4EFA2558FD46E9A92FBBBCA11D3A5725F06D0117`
- `scripts/build.mjs` SHA-256：`2E7F455707CF6B4977EF27BD31446B83732BCC91AF3CC439FC1A20137A1E4B28`
- 有 31 个 `skills/*` 目录。
- 31 个 skill 的 name 都与目录名一致，description 长度均未超 1,024。
- `handoff` 和 `teach` 使用 Antigravity 未列出的 `argument-hint`；`pr` 使用未列出的 `metadata`。这些可能是被忽略的字段，需用 strict validator 确认。

阻塞问题：

- `scripts/build.mjs` 引用不存在的 `prototypes/upstream-port/antigravity-bridge.mjs`。
- `mcp_config.json` 引用不存在的 `prototypes/upstream-port/sidebar-server.mjs`。
- `package.json` 引用不存在的 `scripts/install.mjs` 和不存在的 `tests/*.test.mjs`。
- `scripts/build.mjs` 读取不存在的 `prototypes/upstream-port/dist/manifest.json`。
- `mcp_config.json` 硬编码 Windows Node 路径。
- 没有面向用户的 `README.md`。
- 没有 `assets/logo.svg`。
- 没有 `agents/`、`rules/`、`hooks.json`。
- 没有真实的 MCP App tool/resource 声明，也没有 UI resource server。
- `plugin.json` 未声明 `$schema`；不是硬错误，但不利于严格静态校验。

因此当前草稿只能作为源码候选，不能执行 `agy plugin install` 并宣称可用。

## 对后续决策的输入

### 架构决策

- 不能把 Antigravity 的 Conversation/Workspace 当成 Codex thread/cwd 的透明替代。
- 必须决定全局面板没有项目时的行为：显式选择、禁用，或只显示跨项目只读摘要。
- 必须决定项目身份的优先来源，并为缺失/冲突 fail closed。
- MCP server 需要自包含部署；插件 `package.json` 不是 Antigravity 的运行依赖契约。

### UI 原型决策

原型至少要覆盖：

- agent 自动打开 `aux_pane` 与用户从“+”菜单手动打开、参数为 `{}` 两种路径。
- 项目已知、项目缺失、项目切换、并发 conversation 的显示。
- `sendMessage()` 当前/新 conversation 与“发送”而非“草稿”的文案。
- `global` 页面禁用当前会话动作。
- theme/locale/窄宽变化。
- iframe 关闭重开后的状态恢复。

### 写入与验收

- App-only tool 的 MCP 权限是否仍逐次询问，需要真实 App 验收；官方 MCP 默认 Ask，但 MCP App 内部按钮的实际提示路径尚未测试。
- hook 只能作为候选侧信道；并发测试未过前，不得用它做自动项目绑定。
- 插件严格 validation、本地安装、MCP server ready、App 侧栏、当前/新 conversation 发送必须分开取证。
- `app.sendMessage` 是真实发送动作，测试必须由用户明确点击且不得写成草稿验证。

## 未验证项

- Antigravity App 2.36.0 实际安装该插件后的 Customizations、MCP、skills 和 App 面板表现。
- `agy plugin validate --strict` 的实际 finding；本机没有 `agy`。
- MCP App auto-open policy。
- App-only `tools/call` 在 UI 点击时的权限提示和审计行为。
- `sendMessage({target:new})` 的实际项目继承、返回的 conversationId 和并发会话表现。
- 全局插件与 workspace-scoped plugin 对 `${PLUGIN_ROOT}`/项目身份的实际差异。
- Hook 侧信道在单 conversation、多 conversation、swarm workers 同时运行时的竞态。
- Windows 上 bundled Node runtime、路径、CSP 和长路径行为。

这些未验证项不能由静态文档替代；应进入原型或最终原生验收。
