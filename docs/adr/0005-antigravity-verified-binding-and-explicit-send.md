# Antigravity 使用验证绑定和自包含宿主适配器

状态：已采纳，2026-11-30。

Antigravity MCP App 的公开 host context 不含 conversation、project、workspace 或 cwd，`sendMessage()` 又只能发送真实用户消息。因此不能复用 Codex 的 thread/cwd 跟随和未发送草稿注入，也不能把最后一次 hook 观察值当成当前项目。Antigravity 采用独立薄适配器：插件内的 identity helper 生成一次性 bridge token，PreToolUse hook 把 token 与 conversation/project/workspace 原子绑定，MCP server 验证后签发可撤销的 view token；App-only 调用只携带 view token，所有项目敏感读取和写入前都由 server 再验证。手动侧栏和 `global` 入口保持 unbound，只允许显式项目选择或只读；新会话在 bootstrap 前不得获得写权限，任何缺失、冲突、过期或 replay 都 fail closed。

MCP App 客户端只负责渲染、局部视图状态、`callServerTool()`、显式确认和错误展示，不能直接执行 Git/GitHub、读取任意文件或自行授权。MCP server 是插件自带、独立于 Codex/DSH server 的宿主 transport，负责工具与 UI resource、能力协商、身份、确认、审计和写后读回；业务能力来自共享应用服务。

提示词在插件侧栏内编辑，用户明确确认后通过 `app.sendMessage()` 发到当前或新会话。产品必须写“确认并发送”，不能写“已填入草稿”或“未发送”，因为 Antigravity 没有等价的公开草稿注入 API。

`prototypes/antigravity-port/` 是唯一可编辑源，根目录 `vendor/mattskills-1.8.0-rc.7` 和 `shared/mattskillsdeck/` 是构建输入。可复现构建生成自包含的 `antigravity-plugin/` 安装包；生成文件不得手改，必须记录源提交、vendor 摘要和构建摘要。安装根不依赖仓库其他目录、运行时 npm 安装或网络下载，以兼容只读 `${PLUGIN_ROOT}`；可写状态放 `${PLUGIN_DATA}`。本地目录与 GitHub URL 的具体安装 URL 形态仍须原生验收。

## Considered Options

- **直接使用 MCP App host context**：公开契约没有项目或会话身份；不可行。
- **使用最后一次 hook 或最近打开的 conversation**：存在确定的多会话竞态；不采用。
- **只靠用户每次显式选择项目**：可作为 global/manual 的安全 fallback，但不能满足受控会话自动跟随；不单独采用。
- **直接复用 Codex `sidebar-server` 与草稿注入语义**：身份、发送和 UI 生命周期不兼容；不采用。
- **插件自带薄 MCP server + 一次性身份桥 + 确认后发送**：安全边界可验证，且保留共享业务能力；采用。

## Consequences

- 身份桥、App-only tool hook、Windows 原子写、新会话继承和 swarm worker 绑定必须分别做原生并发实验；静态检查不能代替。
- 验证绑定成功不等于写入授权；每次外部写仍需预览、逐次确认、固定 argv、审计和写后读回。
- skills 同时承载 31 项 Task skills 与七项 Orchestration profiles；custom agents 只用于宿主强制工具隔离，hooks 只承担身份、安全拒绝和生命周期记录。
- 生成安装包会增加仓库体积和重复文件；这是支持无构建 GitHub URL 安装、只读插件根和确定性交付的代价。

决策全文见 [Issue #135](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/135)，身份事实见 [Antigravity identity bridge 研究](https://github.com/wozhendeshifwa/matt_pocock_plugin/blob/8e88918ff1ed22420bc236abcbcc3a56665597b2/docs/research/antigravity-identity-bridge-2026-11-30.md)。
