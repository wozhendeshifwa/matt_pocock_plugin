# MattSkillsDeck Antigravity plugin

在当前 Antigravity 项目会话的 shell 中运行：

```text
node <插件安装根>/scripts/identity-helper.mjs
```

助手读取当前会话的 Antigravity 环境，向本机 ConversationService 核实 projectId，生成 60 秒内有效的一次性 `bridgeToken`。仅把该值作为 `open_mattskillsdeck({"bridgeToken":"…"})` 的参数；不要写入聊天消息、Issue、日志或截图。路径 `<插件安装根>` 是实际安装目录，例如全局插件目录中的 `mattskills-antigravity`，不能用仓库源目录代替。

只有插件 hook、MCP server 与助手的 `${PLUGIN_DATA}` 指向同一数据目录时才会绑定；助手 shell 没有此变量时按 Antigravity 2.36 默认用户数据目录查找。原生验收须验证这条路径相同。没有宿主身份、hook claim、唯一工作区或匹配的会话/项目时，面板保持未绑定且不读取项目数据。

项目读取每次都要求当前调用的 PreToolUse hook 从宿主环境独立查询 ConversationService，核对会话、项目、工作区并生成一次性、5 秒有效的读证明。App-only 调用没有 hook，或 hook 环境缺少会话、项目、语言服务器地址或 CSRF 时，读取会拒绝。切换宿主上下文会清空面板和撤销旧 view token。手动打开时仍可看公共说明并选择显示项目，但选择本身不授予读取权限。

此构建只提供只读视图。当前会话、新会话、双项目、视图撤销与宿主 hook 时序必须做 Antigravity 原生验收，测试通过不代表已在宿主中确认。

从旧的 `deck` MCP server 更新到 0.1.1 时，宿主可能仍保留旧工具 schema。重新发现插件后应看到 `mattskills-antigravity_deck_binding`，其 `open_mattskillsdeck` 参数包含 `bridgeToken`；旧的 `mattskills-antigravity_deck` 不具备绑定参数，不能用于验收。若宿主仍只显示旧 schema，应通过 Customizations 的插件启停或新会话刷新注册，再读回工具定义；复制插件文件本身不证明宿主已重新加载。

仅在隔离验收夹具中，可临时建立 `${PLUGIN_DATA}/binding-v1/native-probe-enabled` 空文件以记录 hook 输入的字段名与宿主环境变量存在性。诊断写入 `diagnostic/hook-shape.jsonl`，不记录参数值、token 或 CSRF，最多约 32 KiB；验收后移走启用文件。没有启用文件时不写诊断。
