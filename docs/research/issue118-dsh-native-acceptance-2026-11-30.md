# DSH 首版原生验收记录（2026-11-30）

对应验收票：[验收：DSH Desktop 首版原生矩阵与回滚](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/126)

## 结论

候选 `mattskillsdeck-dsh@0.1.0-local.10` 已在 Windows 上的 DeepSeek Harness `desktop` profile 实际安装、启动并重新完成受版本变更影响的代表性原生交互。自动化检查、真实 GitHub 只读数据、项目/草稿隔离、设置、125% 受控布局、主题、locale、技能详情、隔离 Git 写入和 PR 只读均有实际证据。

真实 GitHub 写门槛已完成：用户在动作时明确确认后，`.10` 通过 DSH 原生界面执行固定预览，向 `wozhendeshifwa/deck-remote-acceptance-44` Issue #3 成功创建[公开评论](https://github.com/wozhendeshifwa/deck-remote-acceptance-44/issues/3#issuecomment-7267605075)。`gh` 独立读回正文、目标与作者一致；原项目 `wozhendeshifwa/matt_pocock_plugin#100` 仍为 5 条评论且更新时间未变；审计新增 `issue.comment · external-github · confirmed-once · ok:true`。随后已正常退出 DSH、恢复安装前 profile 并重启验证，首版原生门槛全部完成。

## 候选与环境

| 项目 | 实际值 |
| --- | --- |
| DSH | `0.2.2-rc.5`，设置页显示 `Current version: 0.2.2-rc.5` |
| Candidate | `mattskillsdeck-dsh@0.1.0-local.10` |
| Tarball | `.scratch/dsh-port/mattskillsdeck-dsh-0.1.0-local.10.tgz` |
| Size | `1,626,562` bytes |
| SHA-256 | `96a1e5d3e41bca01d79f3c80a21dc615741fe920ffff06219d6edefa7f6970ab` |
| Deterministic build | `verify-package.mjs` 两次构建 SHA-256 相同 |
| Profile install | 插件页显示版本 `.10`，来源为上述本地 tarball，组件为“1 total · 1 running” |
| Profile backup | `C:\Users\27263\Desktop\matt_pocock_\.scratch\issue126\backup-before-local9-20261130\`，含安装前 manifest、lockfile、Workspace registry 和 cache |

DSH 启动时会报告既有 `dsh-codex-subscription@3.2.6` 与 `0.2.2-rc.5` 不兼容并把该插件禁用；此问题早于本候选安装，不是 MattSkillsDeck 的加载失败。

截图：

- [`.10` 候选版本与运行组件](../assets/dsh-issue118-native/plugin-version-running-local10.png)
- [`.10` 设置与 31 技能](../assets/dsh-issue118-native/settings-local10.png)
- [`.10` 地图完整自主模式](../assets/dsh-issue118-native/map-full-mode-local10.png)
- [`.10` 125% 缩放地图](../assets/dsh-issue118-native/map-highzoom-local10.png)
- [`.10` 125% 缩放设置](../assets/dsh-issue118-native/settings-highzoom-local10.png)
- [`.10` 新 Session 草稿](../assets/dsh-issue118-native/new-session-local10.png)
- [`.10` 深色主题](../assets/dsh-issue118-native/theme-dark-local10.png)
- [`.10` 英文 locale](../assets/dsh-issue118-native/locale-en-local10.png)
- [`.10` PR 只读详情](../assets/dsh-issue118-native/pr-readonly-local10.png)
- [`.10` 当前草稿 keep](../assets/dsh-issue118-native/draft-keep-local10.jpg)
- [`.10` 当前草稿 replace](../assets/dsh-issue118-native/draft-replace-local10.jpg)
- [`.10` 技能详情正文](../assets/dsh-issue118-native/skill-detail-local10.jpg)
- [`.10` 宿主无原生缩放菜单](../assets/dsh-issue118-native/native-zoom-unavailable-local10.jpg)
- [`.10` GitHub 写预览](../assets/dsh-issue118-native/github-write-preview-local10.jpg)
- [`.10` GitHub 写成功](../assets/dsh-issue118-native/github-write-success-local10.jpg)
- [恢复后插件管理器不含 `.10`](../assets/dsh-issue118-native/profile-restored-plugin-manager.jpg)
- [恢复后原始工作区与会话](../assets/dsh-issue118-native/profile-restored-workspace.jpg)

## 自动检查

最终源码候选的 `npm run check` 在集成分支退出 0：

- 183 个 JavaScript 文件语法通过。
- same-chat MCP recovery 15/15。
- connector recovery 15/15。
- shared MattSkillsDeck logic 8/8，包括 `autonomous`、`full` 与 `review`/`interactive` 地图模式回归。
- sandbox regressions 27 通过、0 失败、1 个 Windows symlink 权限用例按既定条件跳过。
- DSH package build 与 deterministic artifact 通过。
- DSH host skills/data/write/recovery 通过，包括审计依赖强制、敏感设置 allowlist、RPC `details` 和 workspace/argv 边界。
- shared skill catalog `31/31` 通过。
- skill transaction recovery 3/3。
- 既有 Codex 侧栏的视觉、项目切换、RPC、写入政策、草稿注入和资源 revision 检查全部通过。

## DSH 原生观察

| 验收面 | 实际观察 | 状态 |
| --- | --- | --- |
| 安装与加载 | `.10` 插件详情显示本地 tarball 来源和 1 个运行中组件；设置返回 `data: ready · storageDomain`，Client 面板、地图、设置和 PR 视图实际挂载。DSH 插件管理器将 Host/Client bundle 合并显示为一个组件 | 通过 |
| 真实 GitHub 看板 | 主项目实际读取真实地图、Issue 和 dock 统计：开放 2、可执行 0、已认领 107、阻塞 0；地图页列出真实地图，刷新后保持可用 | 通过 |
| Issue 详情 | 真实 Issue 的正文、标签、作者和评论可读；`.10` 测试 Issue #3 可打开、生成评论预览并完成下一行的真实外部写 | 通过 |
| 地图 | #118 详情显示目的地、4 条决策、分层子票、原生阻塞关系和迷雾；当前为开放 1、可执行 0、已认领 1、阻塞 0 | 通过 |
| 地图模式 | `.10` 默认显示“完整自主”；写入当前草稿的文本以“完全自主、静默输入”开头，状态为“已填入草稿，未发送” | 通过 |
| PR 只读 | Pull Requests 列表显示真实 open/merged 项；#128 详情显示正文与评论，未出现关闭或合并控件 | 通过 |
| 项目身份 | Greeting 与 `/wayfinder` 两个 Session 位于同一 Workspace，均显示 `C:\Users\27263\Desktop\matt_pocock_` 并读取同一项目数据 | 通过 |
| Session 草稿隔离 | Session A 写 `ACCEPTANCE-SESSION-B`、Session C 写 `ACCEPTANCE-SESSION-C`；切换后各自只保留自己的值 | 通过 |
| 跨 Workspace | `github-write-repo` Session 显示隔离测试仓库路径与测试数据；切回 `matt_pocock_` 后恢复 9 张真实地图、真实 Issue/PR 和对应 dock，没有串项目 | 通过 |
| Projectless | 未分组 Session 显示“当前 Session 未关联可用的 Workspace；请从项目会话打开看板。” | 通过（fail closed） |
| 当前草稿 | `.10` 已实际观察 append 保留已有输入且不自动发送；原生 keep 保留 `ACCEPTANCE-KEEP-LOCAL10` 并提示“保留已有草稿，未发送”；随后 replace 清除该值、填入 #100 的 `$triage` 请求并提示“已填入草稿，未发送”，未触发发送 | 通过 |
| 新 Session 草稿 | `.10` 从 #118 详情点击“新 Session 草稿”后打开主 Workspace 的新 Session；输入框直接出现完整自主 map prompt，发送按钮可点击但未点击；测试后已清空 | 通过 |
| 设置 | 设置页显示 `Tracker: github`、`data: ready · storageDomain`、`profile plugin-data/wozhendeshifwa.mattskillsdeck · write-audit.jsonl · DSH profile diagnostics`、`skills: 31/31 · complete=true`、`plugin: enabled 0.1.0-local.10`；同时明确显示更新、日志和全局面板降级说明 | 通过 |
| 设置持久化 | 关闭并重新打开，以及切换主题/locale 后，GitHub、storageDomain、31/31 和 `.10` 保持一致 | 通过 |
| Locale | `.10` 从中文切到 English 后，插件设置即时变为 `Tracker`、`Save settings`、`Logs: use DSH profile diagnostics...`、`Global panel: deferred...`；随后恢复中文 | 通过 |
| 主题 | `.10` 在深色下实际查看插件设置，文本、边框和控件继承 DSH 主题；随后恢复浅色 | 通过 |
| 技能 | `.10` 设置与 Host 返回 `31/31 · complete=true`；原生打开 `ask-matt` 详情后显示“已读取技能正文”及完整说明，标题与正文均可读 | 通过 |
| 版本控制读取 | 隔离仓库中 status、diff、log、branches 均可见 | 通过 |
| Git 受控写入 | `.10` 在 `github-write-repo` 中新增 `local10-write.txt`，通过 UI 分别预览并确认 stage、commit；仓库状态刷新后干净，提交为 `d969b56 test: DSH local10 controlled write` | 通过 |
| Git 审计 | `.10` `write-audit.jsonl` 新增 `git.stage`、`git.commit` 两条 `confirmed-once` 成功记录，只含项目/计划哈希和结果 | 通过 |
| GitHub 写 | 用户动作时明确确认后，`.10` 在测试仓库 #3 执行固定 `issue.comment · external-github` 预览并成功提交公开评论；界面显示“写操作已完成”且评论数变为 1。`gh` 独立读回[评论](https://github.com/wozhendeshifwa/deck-remote-acceptance-44/issues/3#issuecomment-7267605075)，正文和来源 issue 一致；原项目 #100 仍为 5 条评论且更新时间未变 | 通过 |
| 响应式 | 在真实 DSH renderer 中应用 125% CSS zoom，地图页与插件设置仍可读取、滚动和操作；设置字段与按钮在换行后可达。该证据属于受控布局检查。DSH `0.2.2-rc.5` 的“应用”和“编辑”菜单均无缩放项，`Ctrl+Shift++`、`Ctrl+=` 也未改变布局；因此该宿主没有可操作的原生缩放入口 | 受控通过；原生缩放入口不存在，已记录边界 |
| Profile 恢复 | 正常退出 DSH 后恢复 5 个 profile manifest、55 个 cache 文件与 `workspace.json`，哈希与安装前备份一致；临时测试 Workspace 已从 registry 消失。重启后插件管理器滚动到底未见 `mattskillsdeck-dsh` / `0.1.0-local.10`，原 `dsh-mattpocock-skills-deck` 仍启用；`matt_pocock_` 与原有会话可正常打开，失效候选页签已关闭 | 通过 |
| Markdown 降级 | 切到 Markdown 后实际读取返回 preview-only 不可用；随后恢复 GitHub | 通过 |

## 受控写入审计

实际 `write-audit.jsonl`：

```json
{"ts":"2026-11-29T19:27:24.061Z","operation":"git.stage","category":"git-write","projectHash":"d9cf31a84e23","planHash":"b6a6b32ebe43","confirmation":"confirmed-once","ok":true,"errorKind":""}
{"ts":"2026-11-29T19:27:30.486Z","operation":"git.commit","category":"git-write","projectHash":"d9cf31a84e23","planHash":"f9445d451045","confirmation":"confirmed-once","ok":true,"errorKind":""}
{"ts":"2026-11-30T03:07:22.428Z","operation":"issue.comment","category":"external-github","projectHash":"d9cf31a84e23","planHash":"4cc2c4b79626","confirmation":"confirmed-once","ok":true,"errorKind":""}
```

隔离仓库保留在 `.scratch/issue126/github-write-repo`，用于复核提交和审计；它不属于产品代码。

## 恢复

`.10` 安装前 profile 备份为：

`C:\Users\27263\Desktop\matt_pocock_\.scratch\issue126\backup-before-local9-20261130\`

已正常退出全部 DSH 进程，并把恢复前的验收态另存到 `.scratch/issue126/profile-after-acceptance-20261130/`。恢复时写入安装前的 5 个 profile manifest、完整 `.dsh-mattskillsdeck-cache` 与 `.dsh/storages/workspace.json`，逐文件哈希和 55 个 cache 文件均与备份一致。活动候选数据已移到 `.scratch/issue126/candidate-plugin-data-local10-20261130/`，恢复前 cache 另存为 `.scratch/issue126/candidate-cache-active-before-restore-20261130/`，没有直接删除。

重启后确认临时 `github-write-repo` Workspace 已不再出现在 registry，原 `matt_pocock_` 工作区与会话正常；插件管理器未列出 `.10`，原 `dsh-mattpocock-skills-deck` 仍在。候选 tarball、截图、审计副本与构建元数据均保留。

## 未测或明确限制

- 真实 GitHub 写已完成并独立读回；目标测试 Issue 保持 open，原项目 #100 未发生评论写入。发布、部署和真实 GitHub 写之外的外部变更仍未执行。
- DSH `0.2.2-rc.5` 未提供原生缩放入口，且尝试的宿主快捷键未生效；保留 125% CSS 受控布局结果，不把它写成原生高缩放通过。规格已把该门槛改为“宿主提供缩放入口时验证原生高缩放，否则记录能力边界”。
- DSH 插件管理器已原生显示既有 `dsh-codex-subscription` 的兼容性“异常”并保持可恢复的禁用状态；候选自身没有故意制造 import/start 失败。候选 storage domain 已实际关闭/重开并恢复 `ready`。
- `dsh web` 交互、GitLab、真实 Markdown 写入和远程发布/部署不在本次门槛。
- 本轮没有执行 npm 发布、远程部署或破坏性清理。
