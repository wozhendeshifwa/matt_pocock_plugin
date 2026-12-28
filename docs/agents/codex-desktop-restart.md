# Codex 桌面应用计划重启

适用于本机 Windows 商店版 ChatGPT 中的 Codex。用户授权整应用重启时，使用独立的 PowerShell 7 助手请求正常退出并重新激活已注册应用。Codex 负责恢复运行中的回合。助手不会发送消息、模拟输入、调度唤醒、修改模型或注册常驻服务。仅刷新 Deck 后端时遵循 [MCP 刷新流程](mcp-refresh-recovery.md)。

## 安装与检查

在仓库根目录运行 `./scripts/test-codex-desktop-restart.ps1`，然后运行 `./scripts/install-codex-desktop-restart.ps1`。安装位置为当前用户的 `%LOCALAPPDATA%\MattSkillsDeck\CodexRestart`。内容相同时保持原样，更新时通过文件替换保留可恢复的 .bak。助手运行期间安装锁会阻止更新。

## 由当前聊天执行

1. 核实用户授权、项目和实际运行的原任务。检查其他活跃聊天、写入、审批和暂停状态。存在冲突就停止。在工作区内保存进度、验证结果、边界及可执行的下一步。确认可使用本机 Deck 工具，记录当前回合和检查点位置。
2. 从 Codex 桌面当前聊天的 PowerShell 环境直接调用下面的命令。需要当前用户的本机进程和文件访问权限。额外的终端父进程、缺失的会话或无法核实的进程链会导致准备失败。

~~~powershell
$helper = Join-Path $env:LOCALAPPDATA 'MattSkillsDeck\CodexRestart\codex-desktop-restart.ps1'
$receipt = & $helper -Mode Prepare -Checkpoint .scratch/current-progress.md
$receipt | ConvertTo-Json
~~~

3. 记下返回的 id。每次命令调用重新设置 `$helper` 和 `$id`。核实回执中的聊天、回合、进程和限时助手。进度文件在验收前需保持不变。再次检查当前聊天仍独占执行且无未决写入或用户暂停。只有已核实这些条件，才使用 `& $helper -Mode Restart -Id $id -Exclusive`。该开关表示调用方已检查其他聊天，脚本无法独立获知所有云端或其他聊天的执行状态。
4. 如不再重启，在发出重启请求前调用 `& $helper -Mode Cancel -Id $id`。两个决定只能有一个成功。意图有效期 180 秒，最后 45 秒保留给退出和启动。失败或结果未知时先查原始记录，不重复操作。
5. 自动恢复后在原会话核实用户最新要求、原项目、任务和实际加载资源。调用 `deck_context_pressure`，再执行 `& $helper -Mode Verify -Id $id`。要求原回合紧接原生 `resume_interrupted_task`、旧进程离线、新进程启动、检查点及回执匹配。最后完成检查点中剩余工作，不能只凭启动凭据宣布成功。

每次运行的私有记录在安装目录的 `runs\<id>`，含进程身份、检查点路径与摘要、一次性决定、正常退出返回值、离线和启动记录。若验收失败，核实该目录和原会话日志。助手不会强杀进程、反复启动或覆盖草稿。普通手动停止、系统断电、无原生恢复能力的版本均不属于本机制的恢复承诺。
