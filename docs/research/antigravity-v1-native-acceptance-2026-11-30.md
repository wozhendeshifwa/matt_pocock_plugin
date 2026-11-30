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
| 当前包身份桥只读尝试 | 同会话绑定当前隔离项目 | 新会话确认 projectId 与工作区均属隔离项目；`identity-helper.mjs` 退出 0，随后打开工具仍显示“未绑定项目”。宿主注册缓存 `~/.gemini/antigravity/mcp/mattskills-antigravity_deck/open_mattskillsdeck.json` 保留旧空参数 schema，未声明 `bridgeToken`；其时间早于当前包脚本。此项未通过，待刷新隔离宿主的工具注册后重验。 |

权限仅选“本次允许”，没有改为全局始终允许。调用后的未绑定状态符合最小包 fail-closed 设计；它不证明身份桥、项目数据或写入能力已实现。

## 仍待验

- #145 最小包：当前 App 支持的 `.agents/plugins/` 手动安装与原生 aux pane 已通过。官方发布清单的 `agy` 1.5.20 二进制下载到工作区临时目录，SHA-512 核验通过；未运行安装器。本地最小包与已推送 GitHub 子目录 URL 的 `agy plugin validate --strict --json` 均退出 0；#146/#149 合并后的本地包也退出 0，识别 1 hook、1 MCP server、38 skills。
- 在两个独立的临时 `USERPROFILE`/`APPDATA`/`LOCALAPPDATA` 下，`agy plugin list --json` 初始为空；分别从当前本地包和已推送 GitHub 子目录 URL 执行 `agy plugin install`，退出 0，manifest 落在各自隔离配置根，列表显示启用。本地安装识别 38 skills、1 MCP server、1 hook；URL 安装取得当时已推送的最小包，识别 1 MCP server。逐个核对安装路径确在对应隔离目录内后，`agy plugin uninstall mattskills-antigravity` 均退出 0，列表归零且 manifest 消失。用户现有全局 `config.json` 散列前后相同。最终完整包的 URL 安装与 App 运行仍属 #150 门槛。
- #146：当前一次绑定尝试被旧工具注册缓存阻断；两个项目和两个会话的真实身份桥、hook 时序、view token、项目读取与切换/撤销仍待验。
- #147/#148/#149/#150：明确发送、所有受控写入、31 项技能与七项 profile、原生 swarm、主题/尺寸/语言、跨平台自动化及双轴审查。

本记录只写实际观察；本地包测试为 `node --test prototypes/antigravity-port/tests/package.test.mjs`，2/2 通过，属于自动化证据。
