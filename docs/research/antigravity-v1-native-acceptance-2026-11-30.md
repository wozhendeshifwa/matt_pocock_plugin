# Antigravity v1 原生验收记录（进行中）

日期：2026-11-30（Asia/Shanghai）  
关联：实施 #144、最小包 #145、整合 #150、草稿 PR #152  
状态：仅最小 MCP App 入口通过；其余矩阵仍待验。

## 环境与构建

- Windows 11，Antigravity.exe ProductVersion `2.36.0.0`。
- 候选集成提交 `26f6a4ed23bebb7ddae603331dfdec55d68101a9`；包 `build-info.json` 的摘要为 `abb6211e77c705f08cca7c3028f3996ba2f13a94070759108a926796a3a01157`。
- `antigravity-plugin/ui/panel.html` 与隔离项目安装副本 SHA-256 均为 `2c42913b85b64fa9a724189208e3c6ece13e30873dd254feda68d5180e7d2cf9`。
- 隔离项目目录：`C:\Users\27263\Desktop\matt_pocock_\.scratch\antigravity-v1-native-acceptance`；插件位于其 `.agents/plugins/mattskills-antigravity/`。会话 ID `e64e59c0-f793-4e0c-9e45-6091b3067967`，项目 ID `e5c1bbd2-7164-4c2d-b235-3ba5895d567e`。
- 既有 Docker Swarm 会话保持原样。未修改全局 `~/.gemini/config/plugins/` 或配置文件。

## 已执行的原生步骤

| 步骤 | 预期 | 所见 |
| --- | --- | --- |
| 工作区手动安装 | 宿主发现 `plugin.json` 与 MCP server | Antigravity 诊断显示 `mattskills-antigravity_deck` 已启用，`open_mattskillsdeck` 以 Lazy 模式注册；本地 MCP 工具描述存在。 |
| 首次自然语言请求 | Agent 找到入口 | Agent 只检查预先列出的 Eager 工具，误报“插件未安装或未启用”；这是 Agent 发现错误，尚不能作为宿主未安装证据。 |
| 明确 `call_mcp_tool` 调用 `open_mattskillsdeck({})` | 侧栏打开只读最小页 | 一次性 MCP 权限确认后工具返回“MattSkillsDeck 已打开。未绑定项目。”；右侧出现原生 `MattSkillsDeck` aux pane 标签。AX 树中 App iframe 文档含“未绑定项目／连接项目后可查看看板与地图”。通过。 |

权限仅选“本次允许”，没有改为全局始终允许。调用后的未绑定状态符合最小包 fail-closed 设计；它不证明身份桥、项目数据或写入能力已实现。

## 仍待验

- #145：完整包的本地与 GitHub URL 安装/回滚、严格 `agy plugin validate`。当前 App 支持的 `.agents/plugins/` 手动安装已通过；本机尚无 `agy` CLI。集成分支现已推送，可在后续干净配置中验证 URL 安装。
- #146：两个项目和两个会话的真实身份桥、hook 时序、view token、项目读取与切换/撤销。
- #147/#148/#149/#150：明确发送、所有受控写入、31 项技能与七项 profile、原生 swarm、主题/尺寸/语言、跨平台自动化及双轴审查。

本记录只写实际观察；本地包测试为 `node --test prototypes/antigravity-port/tests/package.test.mjs`，2/2 通过，属于自动化证据。
