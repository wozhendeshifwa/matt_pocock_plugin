# Codex 与插件共用 Matt Pocock 技能库

2026-11-28，用户要求对齐最新 mattpocock，并要求 Codex 和插件尽量使用同一技能库。这次授权将本机插件参考来源从 FeatherHunter 副本调整为官方 `https://github.com/mattpocock/skills.git` 的 main；历史来源快照和冻结 vendor 保留。

本机共用目录为 `C:/Users/27263/.codex/skills`（其他机器遵循 CODEX_HOME）。插件目录仍显示原有 27 项，直接读取其中同名文件；同时维护 Codex 原已安装的 4 项官方辅助技能，合计 31 项。不引入官方 in-progress 技能，不修改其他技能、模型提供方或 MCP 配置。

`scripts/update-mattpocock-skills.mjs` 通过已有事务维护器校验完整文件、摘要和相对引用，更新变更目录并保留旧版。成功后创建 `CODEX_HOME/mattpocock-library.json`，作为机器级明确共用绑定。存在不同绑定时先拒绝，不静默改源。未启用共用绑定的机器继续原有来源；新 project-worker 读取绑定后使用官方来源、共用目标、同一把源锁和目标锁，启动及使用前检查也更新这份目录。

官方 skills/engineering、skills/productivity 和 skills/misc 通过固定映射读取，普通 RPC 不能选择来源或写入目标。共用规则以 shared-installed 显示，不把过时 vendor 备用正文当作需要重新决策的同名规则。文件已安装与当前聊天已加载分开记录：actualLoad 保持 unknown，工具要求核验继续沿用原有边界。

本次核验官方版本 1.3.2，revision 为 `bbadaa631c37af594e5a05c9cefacd9956136b18`。独立 Git blob 对比确认 31 项、88 个文件字节一致，插件 27 项全部解析为同一 Codex 目录。更新旧版备份在 `C:/Users/27263/.codex/skills/.mattskills-maintenance/2e836569-7e9d-4eae-b1d4-bb7d449915a3/backup`。逐文件核对证据为 `.scratch/shared-skills-verification.json`。

真实 project-worker 的两次 skill.prepare 都为 up-to-date、零正文下载；skill.readDoc 返回 `C:/Users/27263/.codex/skills/tdd/SKILL.md`、shared-installed、actualLoad unknown。该验收启动独立 worker，没有刷新或打断其他项目已运行的后端，也没有宣称已有聊天重新加载了规则。

验证通过：verify-shared-skills（分组来源、辅助技能、共用路径、必要引用、备份、升级、离线保留、绑定拒绝）、verify-production-skill-binding、verify-skill-updates、verify-skill-sources、verify-request-preparation，以及 npm run check。沙箱内全套检查首次因 Git/MSYS 权限失败；主机侧重跑成功，既有一项 Windows 无 symlink 权限用例按原测试要求跳过。

手动更新入口：`node scripts/update-mattpocock-skills.mjs`。已有后端需要下次重新启动才能加载新的接线；已有聊天的技能上下文是否刷新须由宿主验证。

随后用户要求全部技能都显示在技能栏：目录扩展为全部 31 项，4 项辅助技能补齐中英文描述。前端目录、技能提示词转换、使用前准备和后端默认注册表统一使用 managed-skill-catalog；冻结 vendor 文件继续不改。verify-shared-skill-catalog 使用真实构建及临时共用文件，验证中英文页面 31 行、4 项新增技能详情、同一文件路径和 $技能名 草稿动作，并接入 npm run check。

代码审查发现扩容后的 P1：事务恢复仍限制最多 27 项，使 31 项事务中断后无法恢复。已改为使用 NAMES.size；skill-recovery.test.mjs 覆盖 31 项切换中断时离线回滚并成功重试、31 项已提交事务保留新版并清理日志，以及超限日志拒绝且保留现有文件。修复前前两项失败，修复后 3/3 通过，已接入项目检查。
