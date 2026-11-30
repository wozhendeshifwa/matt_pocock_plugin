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

## 后续原生重验（同日）

- 隔离项目 A 新会话 `8790dd54-5834-441e-8268-d8b90efc6bea` 触发 `mattskills-antigravity_deck_binding/open_mattskillsdeck` 注册；宿主工具 JSON 实际声明 `bridgeToken:string`。Agent 首轮只查 Eager/已声明工具而误报缺失；跟进提示后用 Lazy `call_mcp_tool` 成功调用。
- 身份助手读得当前 projectId 和隔离工作区；新 opener 返回“项目绑定未通过验证”。独立 UI 截图与 AX 树均显示真实 aux pane“未绑定项目”。插件数据根仅见 `pending` 两项、`consumed` 一项、`claims` 零项；此证据将故障定位到 PreToolUse hook claim 未落盘，不能认定视图绑定成功。
- 已整合针对 `call_mcp_tool` 包装调用的 hook 修复，集成提交 `e538582`，重建包提交 `2b70f98`；候选包摘要 `83569e850b6ec33909e5b1890d54bb76a7aa7e1a9e1609a76d3fb3a7bef6edcb`，面板与隔离安装副本 SHA-256 同为 `979BEC02CA504AABB49F7BCB575DAFE9D35613AAEB6F9DDFB4C34B39929CF687`。自动化 36/36、`agy plugin validate --strict --json` 退出 0；修复后的真实 hook/绑定仍待新会话重验。
- 另一隔离会话 `1bd243e7-e47e-4d8a-9d20-af6c7d1ca647` 的宿主 Available skills 仅列本插件 15 项，纯技能显式读取 `SKILL.md` 成功；七 profile 不在该自动调用清单。随后源码核对发现包内恰有 23 项 `disable-model-invocation:true`（16 项任务技能、七 profile），与 38 减 15 相符。手动 `/` 发现与 worker 显式加载尚待原生确认；不据此宣称包丢失。
- 新会话 `67ecd69d-90a3-4f81-a402-033c8821a8b3` 再次通过 Lazy `call_mcp_tool` 调用 opener，但真实面板仍未绑定；数据根 `pending=3`、`consumed=2`、`claims=0`。工作区级 hook 临时安装于隔离项目 `.agents/hooks.json`；首次命令因相对路径多一层 `.agents` 而 `MODULE_NOT_FOUND`，修正后宿主确实执行 hook。此配置只用于诊断，不能替代正式安装插件 hook 的验收。
- 修正路径后的会话中，opener 返回“项目绑定未通过验证”，AX 树与截图显示真实面板“未绑定项目”。经显式开启的安全探针仅记录字段名称与布尔值：实际 `call_mcp_tool` 参数是 `ServerName`、`ToolName`、`Arguments`；hook 有 `conversationId`、`workspacePaths`、`stepIdx`，没有身份服务地址、CSRF、projectId 或 `PLUGIN_DATA` 环境变量。旧代码只解析小写参数，因此 `resolvedAction=null`、未产生 claim。诊断日志不含令牌值；隔离项目以外未安装诊断 hook。
- AI 根据用户预先授权作出的决定：保留一次性身份桥，但让 hook 以宿主会话/工作区核对身份助手已向 ConversationService 验证后写入的 pending 记录；不从模型参数推断 projectId。已提交源码 `bce0b97`、`0079395`，针对真实大写参数且无身份服务环境变量的自动化通过；新包摘要 `473b7198231b6adc785eaad5ad8c1d2b46dd7fa4b7f76f83e40ee24303cb2e7b`，严格校验识别 38 skills、1 MCP、1 hook。**该修正尚无原生成功证据**。
- 集成包完整自动化 49/49 在允许临时本地 Git 仓库写入的环境通过；普通沙箱的临时本地 push 用例退出 128，单独提权重跑通过。后两次 Computer Use 检测到实体 Esc 并中止，之后重开窗口返回画面与目标 App 不符，未再向其发送测试输入；身份桥原生复验仍待执行。

## 仍待验

- #145 最小包：当前 App 支持的 `.agents/plugins/` 手动安装与原生 aux pane 已通过。官方发布清单的 `agy` 1.5.20 二进制下载到工作区临时目录，SHA-512 核验通过；未运行安装器。本地最小包与已推送 GitHub 子目录 URL 的 `agy plugin validate --strict --json` 均退出 0；#146/#149 合并后的本地包也退出 0，识别 1 hook、1 MCP server、38 skills。
- 在两个独立的临时 `USERPROFILE`/`APPDATA`/`LOCALAPPDATA` 下，`agy plugin list --json` 初始为空；分别从当前本地包和已推送 GitHub 子目录 URL 执行 `agy plugin install`，退出 0，manifest 落在各自隔离配置根，列表显示启用。本地安装识别 38 skills、1 MCP server、1 hook；URL 安装取得当时已推送的最小包，识别 1 MCP server。逐个核对安装路径确在对应隔离目录内后，`agy plugin uninstall mattskills-antigravity` 均退出 0，列表归零且 manifest 消失。用户现有全局 `config.json` 散列前后相同。最终完整包的 URL 安装与 App 运行仍属 #150 门槛。
- #146：旧 schema 缓存已由新会话注册解除；第一次新 opener 的 hook claim 未发生，修复候选已安装但原生重试、两个项目和两个会话的绑定、view token、项目读取与切换/撤销仍待验。
- #147/#148/#149/#150：明确发送、所有受控写入、31 项技能与七项 profile、原生 swarm、主题/尺寸/语言、跨平台自动化及双轴审查。

本记录只写实际观察；本地包测试为 `node --test prototypes/antigravity-port/tests/package.test.mjs`，2/2 通过，属于自动化证据。

## 2026-12-01 续验

- 已将集成分支 `f1e7efb` 的候选包复制到隔离项目 `.agents/plugins/mattskills-antigravity`；复制前版本留在同目录的 `mattskills-antigravity.backup-20261201-before-refresh`，其 manifest 改为 `.bak`，避免重复扫描。新旧面板文件摘要不相同；新安装副本与构建源的 `ui/panel.html` SHA-256 均为 `0969F5D0D8B1DA9345667A75546A865423502F1B572AAF8CAE1A85503121B820`。这只证明文件复制，不证明宿主重新加载。
- Computer Use `list_apps` 返回真实 `Antigravity.exe` 窗口，辅助功能树列出隔离项目及其既有验收会话。第一次截图错误地显示 Codex；对该 Antigravity 窗口执行 `activate_window` 后，截图和辅助功能树一致。点击隔离项目的 `New Conversation in Project` 后，界面显示当前项目 `antigravity-v1-native-acceptance`、分支 `acceptance`。未触碰 Docker Swarm 会话。
- 准备输入一条仅调用 Lazy `open_mattskillsdeck({})` 的验收提示时，Computer Use 返回 `aborted before dispatch`。没有证据表明提示发出或插件工具运行。身份桥成功、面板项目读取以及其余原生矩阵仍待验。
- 重读界面确认输入框仍空白；再次尝试写入时 Computer Use 返回 `user input was detected in this window; call get_window_state before continuing`，未确认有草稿或发送。为保留用户当前窗口操作，本批暂停向该窗口输入。
- 用此前按官方 SHA-512 清单核对的 `agy` 1.5.20（本轮实测 SHA-512 `6211AFAF34960EF8B25650297D160362E1CC3FDAB13747F84DA1C33F32869A44165666F3FDBF813DC11796FCB9BBE7F7C0EAC43D1CCEE535BCE86B95D0AD3FC5`）对当前 `bcd7c4c` 本地完整包做独立配置根验收：初始 `plugin list --json` 为 `[]`；`plugin validate --strict --json` 退出 0，识别 38 skills、1 MCP、1 hook；`plugin install` 退出 0，manifest 落在隔离根，列表显示 0.1.1 已启用；`plugin uninstall mattskills-antigravity` 退出 0，列表回到 `[]`，隔离根无残留 plugin manifest。用户现用 `C:\Users\27263\.gemini\config\config.json` 的 SHA-256 前后同为 `E1CAD2A521C123C5E50582CED735C29AEC542D26DAD8CE5D6D60553296BFA684`。完整输出在 `.scratch/antigravity-v1-integration/.scratch/agy-local-acceptance-20261201/evidence.txt`；仅验证命令行隔离安装/卸载，未证明 App 加载和 URL 安装。#154 最终包生成后需对最终 SHA 重验。
- 完整包 GitHub URL 的隔离验收：`/tree/<commit SHA>/antigravity-plugin` 被 `agy` 误解释为分支，严格校验报 `Remote branch ... not found`；改为已推送的 `/tree/codex/antigravity-v1-integration/antigravity-plugin` 后严格校验退出 0，识别 38 skills、1 MCP、1 hook。其后的 URL 安装调用 `git clone` 时遇到 `schannel: failed to receive handshake, SSL/TLS connection failed`；在另一个隔离根重试连 URL 校验也遇到相同握手故障。独立 `git -c http.sslBackend=openssl ls-remote` 报 TLS `unexpected eof`。这属于当前 Git HTTPS 连通性故障，不是插件包校验失败，也不能算 URL 安装通过。两次失败均未安装插件；用户全局配置 SHA-256 未变。详情在 `.scratch/antigravity-v1-integration/.scratch/agy-urlbranch-acceptance-20261201/evidence.txt` 与 `agy-urlretry-acceptance-20261201/evidence.txt`。
