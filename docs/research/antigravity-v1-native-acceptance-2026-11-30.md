# Antigravity v1 原生验收记录（进行中）

日期：2026-11-30（Asia/Shanghai）  
关联：实施 #144、最小包 #145、整合 #150、草稿 PR #152  
状态：入口、项目绑定及部分只读页面通过；写入预览被宿主拒绝，其余矩阵仍待验。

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
- 统一共享内容候选 `299da18` 的 Antigravity 专项测试 67/67、仓库完整检查通过并推送草稿 PR #152；其后双轴审查指出三宿主完整 `ProjectContent` 接入仍未达到 #154 验收，且只读 Git 可能触发仓库 `core.fsmonitor`。这两项已进入独立修复工作树，当前包不能视为最终验收包。macOS 自动化已加入 CI 矩阵，结果待读回。
- 原生控制重试时，`mcp__node_repl` 初始化 `@oai/sky` 与 `cua_repl` 获取状态均在建立窗口绑定前返回 `failed to write kernel assets: 系统找不到指定的路径。 (os error 3)`；重置两个 JS kernel 后仍相同。此为控制器故障，不是 Antigravity 插件故障。获准的只读 Win32 `PrintWindow` 截图 `.scratch/antigravity-window-readonly.png` 显示真实 Antigravity 窗口当前选中隔离项目 `antigravity-v1-native-acceptance` 和旧会话 `Generate Bridge Token and Deck Binding`，旧会话仍报告“项目绑定未通过验证”。本轮未发送输入、未重载新包、未观察到绑定成功。
- 备用 Windows UI Automation 直接找到隔离项目的 `New Conversation in Project`，新建会话并从 composer 项目选择器读回 `antigravity-v1-native-acceptance`、分支 `acceptance`；草稿为空，逐字核对只读身份桥提示后才发送。第一次 Agent 把 Antigravity 内置 `call_mcp_tool` 错当 PowerShell 命令；纠正提示后它实际发现该内置工具。第一次真实工具调用被 PreToolUse 拒绝，而最新 pending 哈希已有一次对应 claim。核对隔离项目 `.agents/hooks.json` 与正式插件 `hooks.json` 后确定二者同为 `pretool-claim.mjs`，导致重复的一次性 claim。AI 根据用户预先授权作出的决定：把仅供诊断的项目级 hooks 文件移至同目录 `hooks.json.disabled-20261201-duplicate-claim` 保留可恢复备份，正式插件 hook 保持启用。
- 去重后同一隔离会话用新令牌再次调用 Lazy `open_mattskillsdeck`，**工具实际返回“MattSkillsDeck 已打开，项目绑定已验证”**；右侧真实 aux pane 出现 MattSkillsDeck UI。然而面板同时显示“未绑定项目／项目读取未能重新验证当前会话；请重新绑定”，并报 `ENOENT` 缺少 `binding-v1/read-claims/<hash>.json`。这证明 opener 的一次性绑定链通过，但 MCP App 自身的数据读取未通过，不能记作项目看板/地图/Issue 验收。只读截图在集成工作树 `.scratch/antigravity-native-binding-read-failure.png`，SHA-256 `1308582CB6D09875CBB2738C98581179A94B05AC09C26D2A2C6BE17EBA78A186`；修复工作在 #146 独立工作树，最终包仍待重建和重新加载。
- GitHub 分支 URL 的完整包在独立 `USERPROFILE`/`APPDATA`/`LOCALAPPDATA` 下再次严格校验、安装、列表读回、卸载均退出 0，识别的包仍是已推送的 `299da18` 构建（38 skills、1 MCP、1 hook）；用户全局 `config.json` SHA-256 前后同为 `E1CAD2A521C123C5E50582CED735C29AEC542D26DAD8CE5D6D60553296BFA684`。这解除了此前 URL 安装的间歇 TLS 阻碍，但不等于尚未构建的最终源提交已安装；输出在 `.scratch/agy-url-final-retry-20261201/trace-install-output.txt`。
- #146 的候选包（包含 App-only `mattskills_app_read`）先复制备份，再覆盖隔离项目安装目录；138 个候选文件逐一与安装副本做 SHA-256 比对，零差异。备份目录最初仍含 `plugin.json`，导致宿主同时启动备份包 MCP 进程；已把该备份清单改名为 `plugin.json.bak`，保留备份而不再参与扫描。随后在同一验收会话的调用出现 `server ... is not allowed in this context`；新建隔离项目会话后，opener 再次实际返回“项目绑定已验证”。
- **实际面板仍未读取成功。** 新会话的 Agent 自述“issue list appears to have loaded”，但独立 UI Automation 读取真实 MCP App 文档仍显示“未绑定项目／项目读取未能重新验证当前会话”及旧 `mattskills_read` 的 `read-claims` ENOENT。只读进程核对：旧活动 MCP 进程 PID 6760 的创建时间早于包覆盖，另有一只指向备份包的 PID 11996。因此文件已更新不等于已加载，Agent 自述也不能替代面板证据。下一步仅刷新隔离项目的 MattSkillsDeck MCP 进程并重验；刷新前按 `docs/agents/mcp-refresh-recovery.md` 预置原 Codex 会话恢复助手。
- 预置原 Codex 会话 `01a22be6-c62f-74e0-ab20-b9d3091b929e` 的短期 connector 恢复 lease、独立隐藏 watcher 与已确认就绪的 guardian 后，只停止 PID 6760；新活动插件 MCP PID 23196 于 03:25:06 启动。Codex 原会话未中断，lease 到期状态 `expired`、无恢复请求及投递，guardian 未发送消息。备份包 PID 11996 未用于验收。新会话首次 Agent 回答“已验证”却没有真实侧栏，补充明确要求实际打开后，右侧 MCP App 才实际显示“已验证项目绑定”、项目 ID `e5c1bbd2-7164-4c2d-b235-3ba5895d567e` 与隔离工作区路径；看板提示该临时项目无 GitHub origin。点 Git 页后真实显示 `No commits yet on acceptance`、未跟踪 `.agents/`、`.scratch/`、`profile/`，证明当前项目本地 Git 读取通过；无 GitHub origin 的 Issue 列表未验。
- 在同一原生侧栏点“技能”后，绑定 UI 退回“未绑定项目”，错误为 `mattskills_app_read ... Plugin data unavailable`。该错误来自 `project-read.mjs` 技能/设置/诊断分支直接要求 `process.env.PLUGIN_DATA`，而当前 MCP server 的绑定目录通过经过验证的 `dataRoot()` 回退取得；这是另一个真实宿主差异。AI 根据用户预先授权作出的决定：把可信 `storeRoot` 从 MCP server 传给只读服务，不扩大 Agent hook 权限。源码修复与受控定向测试已通过，**新修复尚未安装到原生宿主复验**。错误截图 `.scratch/antigravity-skills-data-root-error.png` SHA-256 `7C12A3498A14F10BC76E082970C011B6B734DAA1F420396146114B72B6535E2A`。
- 最终候选包 `f6e1656758287da55e386ccd93852f428eabd36667d162840fa4020185b7dd94` 以隔离项目 `.scratch/plugin-backups/mattskills-before-final-20261201` 保存旧副本后覆盖安装，138 文件逐一核对无差异。第二个一次性恢复 lease `d3ea10e5-a8b4-4bc9-97e5-88d01875cf19` 的 watcher/guardian 就绪后，仅停止旧 MCP PID 23196；新活动 PID 20284 于 03:42:55 启动。Codex 原聊天未中断；lease 到期，无恢复请求或投递。原验收聊天真实调用 opener 后，右侧 MCP App 读回“已验证项目绑定”、隔离项目 ID/路径、看板“当前工作区没有 GitHub origin”；技能页显示包构建摘要与 31 项任务技能、7 项编排 profile 的完整列表，旧 `Plugin data unavailable` 错误不再出现。受管理技能库显示 0/31，属于该临时项目未执行技能安装，不能据此宣称技能实际运行成功。
- 原生安全负例：在原验收聊天向 Agent 提供两个明确的假 64 位令牌，要求通过内置 `call_mcp_tool` 直呼 `mattskills_app_read`。真实工具层返回 `invalid_args: tool mattskills_app_read is not enabled for server mattskills-antigravity_deck_binding`，未到服务端也未读项目数据。说明当前 Antigravity 2.36 的 Agent 工具清单对该 App-only 工具实施隔离；仍在源码 hook 中增加对所有 App-only 名称的显式拒绝作为纵深防护，修复需随下一包原生复验。切换到**同一隔离项目的另一聊天**后，原 MattSkillsDeck pane 不再显示，旧绑定未在新聊天侧栏保留；新聊天正文的“未绑定项目”仅是 Agent 旧回答，不能当作当前 pane 状态。跨项目和发送/写入仍待验。
- 切回原验收聊天时，原 MattSkillsDeck pane 重新显示且项目绑定仍可读；这只证明宿主按聊天保留原 pane，不能证明旧 token 在别的聊天可用。Git 页准确列出新增的隔离 `native-write-fixture.txt`。Git 操作下拉弹窗会使 `Get-Process.MainWindowHandle` 暂时指向无辅助功能树的 413×424 菜单窗，并非 App 崩溃；弹窗关闭后原窗口句柄恢复。默认操作为“暂存文件”，路径输入读回准确为 `native-write-fixture.txt`，但点“预览写入”后 UI 显示“未能生成预览。请核对输入、项目绑定及宿主写入能力。”；未出现确认对话框、未执行暂存。原生 Git 写入仍未通过，需要查明服务端或宿主调用失败原因并在最终包重验。
- 重新加载 `6202f5c` 包后，旧聊天的工具列表对 opener 返回 `invalid_args: tool open_mattskillsdeck is not enabled`，其旧 pane 同时显示 `MCP_SERVER_STATUS_ERROR`；新建**同一隔离项目**聊天重新注册。第一次 Agent 在反复列目录约 6 分钟后被取消，第二条精准提供安装路径的消息先进入宿主 Queued Messages，显式点 `Send now` 后才实际运行。新的真实 opener 回执与 pane 均显示“已验证项目绑定”、隔离项目 ID/路径，看板仍如实提示无 GitHub origin；活动 MCP PID `4908`，创建于 04:08:26，指向活动插件目录。旧 pane 错误不能当作新包失败，也不能把排队消息当成已发送。
- **新绑定有效期内**，Git 页读回同一个未跟踪测试文件；只填写 `native-write-fixture.txt` 并点击“预览写入”仍显示通用失败，无确认对话框及 Git index 变化，排除单纯 view 过期。只读检查当前插件数据根 `binding-v1/read-claims` 的最新请求均为 `bound-view`，没有 `bound-write`；这只能说明该次写预览未留下服务端 App write claim，不能单凭此区分宿主拦截、工具参数拒绝或更早的客户端失败。已把预览工具标成只读 hint 并准备再包复验；确认工具仍保留写入属性。该源码修正尚无原生结果。
- 第四次恢复 lease `07195f78-6db2-4b1d-a092-d383918b3d67` watcher/guardian 已就绪后，只停止旧活动 MCP PID 4908；新活动 PID 19280 于 04:30:10 从活动插件目录启动，Codex 原聊天未中断，lease 到期且无请求/投递。新 Antigravity 项目聊天首次误把内置 `call_mcp_tool` 当成 CLI 搜索，纠正后真实调用一次被 PreToolUse 拒绝，回执 `MattSkillsDeck binding could not be verified.`。插件内建的短期脱敏 hook 探针仅在该隔离项目数据根临时启用：记录 `call_mcp_tool`、`action=open`、Arguments 仅含字段名 `bridgeToken`、会话/工作区/cwd/stepIdx 均存在、`PLUGIN_DATA` 不存在；不记录 token/CSRF 值。再次生成一次性 bridge 并立刻调用后，`pending` 与 `claims` 同一摘要分别在 04:40:42/04:40:45 创建，真实 opener 回执与右侧 MCP App 均显示已验证的隔离项目 ID/路径。探针标记已删除，脱敏日志留在插件数据根备查。
- 在此新鲜且真实绑定下，最终候选 `a13aef0` 的 Git 页再次读到 `native-write-fixture.txt`，点单文件“预览写入”仍返回同一通用失败，且 `read-claims` 最新项只有 `bound-view`，没有 `bound-write`；`git status --short -- native-write-fixture.txt` 仍为 `??`。因此只读 hint 并未解决故障，不能声明 #148 原生写入通过。下一步在面板中加入仅显示安全失败类别的诊断（不回显任意宿主错误或 token），再重建/重载以区分宿主与服务端路径。

## 2026-12-01 安全分类诊断

- 第五次一次性恢复助手就绪后，只刷新隔离项目活动 MCP PID 19280；新活动 PID 10596 于 04:48:32 从活动插件目录启动。恢复 lease 到期，原 Codex 聊天没有中断，没有恢复请求或投递。新候选 `bfc9843` 的包摘要 `1404c56b8b755c62af939ecb727c7658f96297c9e094a05254337a8f9a7aedaa`，138 文件复制到隔离项目活动插件目录并逐个核对一致，旧副本位于 `.scratch/plugin-backups/mattskills-before-bfc9843`。此前 Antigravity 专项 80/80、严格包校验通过；完整仓库检查和此提交的 CI 另记。
- 当前隔离项目聊天 `MattSkillsDeck MCP Bridge Token Execution` 的真实 opener 回执与右侧面板显示“已验证项目绑定”，Git 页读到未跟踪的 `native-write-fixture.txt`。只填此路径并调用“暂存文件”的“预览写入”后，安全分类提示为 **“宿主调用失败：宿主权限拒绝”**。这来自 `app.callServerTool` 的拒绝分支，而非服务端返回的错误分支；没有确认对话框、没有 `bound-write` claim，`git status --short -- native-write-fixture.txt` 仍是 `??`。截图位于主工作区 `.scratch/antigravity-preview-permission-denied.png`，SHA-256 `1CB9D38A3C93FB66C529486DA1E97E06E60D51698D3480EA4B0DADCA54C9C707`。这定位到宿主调用权限层，但尚不能确定宿主为何拒绝。
- 一次不成功的 Agent 重绑尝试把新生成的一次性 bridge token 印在隔离项目聊天正文中，未按要求调用工具。该令牌没有写入本记录，已超时；未见外传证据。后续沿用实际成功的聊天，不复制或引用该令牌。
- AI 根据用户预先授权作出的决定：保留预览的安全分类提示，继续只读调查宿主权限和完成独立的原生显示验收；未擅自修改 Antigravity 安全或隐私设置，也未执行任何目标写入。
