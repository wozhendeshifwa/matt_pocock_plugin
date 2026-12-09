# MattSkillsDeck Antigravity plugin

在当前 Antigravity 项目会话的 shell 中运行：

```text
node <插件安装根>/scripts/identity-helper.mjs
```

助手读取当前会话的 Antigravity 环境，向本机 ConversationService 核实 projectId，生成 60 秒内有效的一次性 `bridgeToken`。仅把该值作为 `open_mattskillsdeck({"bridgeToken":"…"})` 的参数；不要写入聊天消息、Issue、日志或截图。路径 `<插件安装根>` 是实际安装目录，例如全局插件目录中的 `mattskills-antigravity`，不能用仓库源目录代替。

只有插件 hook、MCP server 与助手的 `${PLUGIN_DATA}` 指向同一数据目录时才会绑定；助手 shell 没有此变量时按 Antigravity 2.36 默认用户数据目录查找。原生验收须验证这条路径相同。没有宿主身份、hook claim、唯一工作区或匹配的会话/项目时，面板保持未绑定且不读取项目数据。

初次绑定由 `open_mattskillsdeck` 的 PreToolUse hook 从宿主环境独立查询 ConversationService，核对会话、项目和工作区。绑定后的 MCP App 只读、发送和写入请求不经过 Agent hook，而是逐次使用 opener 签发的短期 view token 与一次性请求证明；Agent 直接调用 App-only 工具由宿主可见性和插件 hook 拒绝。Agent 侧的受限工具仍要求当前调用的 hook 证明。缺少绑定、证明过期或撤销时，项目读写会拒绝。切换聊天时需以实际 pane 生命周期与重新绑定结果为准；手动打开时可看公共说明并选择显示项目，但选择本身不授予读取权限。

## 版本说明与重装

0.1.1 包含项目读视图、提示词确认发送、受控写入、31 项任务技能和七项编排 profile。面板的技能页显示包内来源与构建摘要、受管理技能库的实际状态及可用备份；设置与诊断页显示受限的数据目录和备份。自动化测试不等于 Antigravity 原生验收，未在宿主中验证的能力须按验收矩阵保留待验。

写入预览只读取目标并在插件私有数据目录保存短期确认计划，不修改项目文件或远端对象；真正的目标写入只在单独的确认工具中执行。预览工具的 `readOnlyHint` 仅描述这一目标副作用边界，宿主是否据此放行仍以原生验收为准。

重装时从已核实的本地目录或 GitHub URL 使用 Antigravity 的插件安装入口，先核对目标版本和来源，再按宿主提示重新发现插件。不要把源代码工作树当成已安装包。重装不会自动恢复 `${PLUGIN_DATA}` 中的设置或技能库；先保留该目录的备份，安装后从设置或技能页读回实际状态。技能库和本地配置的恢复须在面板中预览、确认，并以读回结果为准。

从旧的 `deck` MCP server 更新到 0.1.1 时，宿主可能仍保留旧工具 schema。重新发现插件后应看到 `mattskills-antigravity_deck_binding`，其 `open_mattskillsdeck` 参数包含 `bridgeToken`；旧的 `mattskills-antigravity_deck` 不具备绑定参数，不能用于验收。若宿主仍只显示旧 schema，应通过 Customizations 的插件启停或新会话刷新注册，再读回工具定义；复制插件文件本身不证明宿主已重新加载。

仅在隔离验收夹具中，可临时建立 `${PLUGIN_DATA}/binding-v1/native-probe-enabled` 空文件以记录 hook 输入的字段名与宿主环境变量存在性。诊断写入 `diagnostic/hook-shape.jsonl`，不记录参数值、token 或 CSRF，最多约 32 KiB；验收后移走启用文件。没有启用文件时不写诊断。
