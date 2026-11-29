# DSH 首版原生验收记录（2026-11-30）

对应验收票：[验收：DSH Desktop 首版原生矩阵与回滚](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/126)

## 结论

候选 `mattskillsdeck-dsh@0.1.0-local.8` 已在 Windows 上的 DeepSeek Harness `desktop` profile 实际安装、启动并完成代表性原生交互。自动化检查、真实 GitHub 只读数据、项目/草稿隔离、设置、主题、locale、技能和隔离 Git 写入均有实际证据。

当前仍有 **一个 P0 原生写入门槛未完成**：没有在测试 GitHub 仓库真实提交评论或标签。只验证了完整预览、固定 argv、过期时间和取消路径；关闭预览没有执行写操作。该动作涉及向第三方创建可表示的内容，不能把 UI 预览或自动化契约写成真实写入成功，也不能代替必要的人工确认。

## 候选与环境

| 项目 | 实际值 |
| --- | --- |
| DSH | `0.2.2-rc.5`，设置页显示 `Current version: 0.2.2-rc.5` |
| Candidate | `mattskillsdeck-dsh@0.1.0-local.8` |
| Tarball | `.scratch/dsh-port/mattskillsdeck-dsh-0.1.0-local.8.tgz` |
| Size | `1,625,424` bytes |
| SHA-256 | `3f5c0ca477f3ccef525d909e76fa1c32b5fa4d533fbe6c96935fb4300c755bcc` |
| Deterministic build | `verify-package.mjs` 两次构建 SHA-256 相同 |
| Profile install | 插件页显示版本 `.8`，来源为上述本地 tarball，组件为“1 total · 1 running” |
| Profile backup | `.scratch/issue126/backup-20261130-0155/`，含安装前 manifest hashes |

DSH 启动时会报告既有 `dsh-codex-subscription@3.2.6` 与 `0.2.2-rc.5` 不兼容并把该插件禁用；此问题早于本候选安装，不是 MattSkillsDeck 的加载失败。

截图：

- [候选版本与运行状态](../assets/dsh-issue118-native/plugin-version-running.jpg)
- [真实地图详情](../assets/dsh-issue118-native/real-map-detail.jpg)
- [新 Session 草稿](../assets/dsh-issue118-native/new-session-draft.jpg)

## 自动检查

`npm run check` 在集成分支退出 0：

- 183 个 JavaScript 文件语法通过。
- same-chat MCP recovery 15/15。
- connector recovery 15/15。
- shared MattSkillsDeck logic 8/8。
- sandbox regressions 27 通过、0 失败、1 个 Windows symlink 权限用例按既定条件跳过。
- DSH package build 与 deterministic artifact 通过。
- DSH host skills/data/write/recovery 通过。
- shared skill catalog `31/31` 通过。
- skill transaction recovery 3/3。
- 既有 Codex 侧栏的视觉、项目切换、RPC、写入政策、草稿注入和资源 revision 检查全部通过。

## DSH 原生观察

| 验收面 | 实际观察 | 状态 |
| --- | --- | --- |
| 安装与加载 | 插件详情显示 `.8`、本地 tarball 来源和 1 个运行中组件；Host/Client 组成的面板实际出现并可交互 | 通过（以组件与 UI 加载为证据） |
| 真实 GitHub 看板 | 主项目实际读取 9 张地图、123 个 Issue；状态 dock 与 `gh` 当前状态一致：开放 2、可执行 0、已认领 107、阻塞 0；刷新后出现 #100 | 通过 |
| Issue 详情 | 真实 Issue 的正文、标签、作者和评论可读 | 通过 |
| 地图 | #118 详情显示目的地、4 条决策、分层子票、原生阻塞关系和迷雾；当前为开放 1、可执行 0、已认领 1、阻塞 0 | 通过 |
| PR 只读 | Pull Requests 列表显示真实 merged 项；详情显示正文与评论，未出现关闭或合并控件 | 通过 |
| 项目身份 | Greeting 与 `/wayfinder` 两个 Session 位于同一 Workspace，均显示 `C:\Users\27263\Desktop\matt_pocock_` 并读取同一项目数据 | 通过 |
| Session 草稿隔离 | Session A 写 `ACCEPTANCE-SESSION-B`、Session C 写 `ACCEPTANCE-SESSION-C`；切换后各自只保留自己的值 | 通过 |
| 跨 Workspace | `native-write-repo` Session 显示测试仓库路径，切回主项目后路径与数据均切换，没有串项目 | 通过 |
| Projectless | 未分组 Session 显示“当前 Session 未关联可用的 Workspace；请从项目会话打开看板。” | 通过（fail closed） |
| 当前草稿 | 已实际观察 append 保留旧文本、keep 保留原文、replace 替换原文；三者均未自动发送 | 通过 |
| 新 Session 草稿 | 从地图详情点击“新 Session 草稿”后打开主 Workspace 的新 Session；已有 `$triage` 文本保留，map prompt 被追加，发送按钮可点击但未点击 | 通过 |
| 设置 | 设置页显示 `Tracker: github`、`data: ready · storageDomain`、`profile plugin-data/wozhendeshifwa.mattskillsdeck · write-audit.jsonl · DSH profile diagnostics`、`skills: 31/31 · complete=true`、`plugin: enabled 0.1.0-local.8` | 通过 |
| 设置持久化 | 关闭并用不同 locale/theme 再次打开设置后，GitHub、storageDomain、31/31 和 `.8` 仍一致 | 通过 |
| Locale | 从中文切到 English 后，插件设置变为 `Tracker`、`Save settings`、`Logs and recovery...`；随后恢复中文 | 通过 |
| 主题 | 在深色下实际查看插件设置，文本和控件继承 DSH 深浅主题；随后恢复浅色 | 通过 |
| 技能 | 技能页显示 `complete=true · 31/31`，技能详情正文可读；“当前草稿”可生成未发送草稿 | 通过 |
| 版本控制读取 | 隔离仓库中 status、diff、log、branches 均可见 | 通过 |
| Git 受控写入 | 在 `native-write-repo` 中通过 UI 预览并确认 stage、commit；仓库状态随后干净，提交为 `83c9e83 test: DSH controlled write`，上一提交为 `3fc9939 fixture baseline` | 通过 |
| Git 审计 | `write-audit.jsonl` 有 `git.stage`、`git.commit` 两条 `confirmed-once` 成功记录，只含项目/计划哈希和结果 | 通过 |
| GitHub 写 | #100 上实际生成 `issue.comment · external-github` 预览，显示 canonical project root、到期时间和 `api repos/.../issues/100/comments --method POST`；点击“返回”取消，没有提交 | **未完成真实提交** |
| 响应式 | 已实际缩窄 DSH 窗口，确认 Git 控件换行、页面局部滚动且操作仍可达；随后恢复窗口 | 通过 |
| Markdown 降级 | 切到 Markdown 后实际读取返回 preview-only 不可用；随后恢复 GitHub | 通过 |
| 非 GitHub Workspace | `native-write-repo` 无 GitHub 远端时，Board 明确报错，但 Git 与 Skills 页仍可访问 | 通过 |

## 受控写入审计

实际 `write-audit.jsonl`：

```json
{"ts":"2026-11-29T18:27:07.115Z","operation":"git.stage","category":"git-write","projectHash":"65d36af8ebd9","planHash":"dc5060caba99","confirmation":"confirmed-once","ok":true,"errorKind":""}
{"ts":"2026-11-29T18:27:15.003Z","operation":"git.commit","category":"git-write","projectHash":"65d36af8ebd9","planHash":"18a01185b1e7","confirmation":"confirmed-once","ok":true,"errorKind":""}
```

隔离仓库保留在 `.scratch/issue126/native-write-repo`，用于复核提交和审计；它不属于产品代码。

## 恢复

安装前 profile 备份为：

`.scratch/issue126/backup-20261130-0155/`

该目录包含 `package.json`、`pnpm-lock.yaml`、`cordis.patch.yml`、`cordis.yml`、`pnpm-workspace.yaml`、旧 MattSkills cache 和 `manifest.sha256`。验收结束后已逐文件恢复并核对上述 manifest 哈希，另把安装候选期间的 profile 保存到 `.scratch/issue126/with-candidate-20261130-1830/`。完整停止 DSH 后重新启动，插件管理页不再列出本地候选，原有会话和工作区恢复可用；临时 `native-write-repo` Workspace 已从 registry 移除，原始 registry 备份为 `.scratch/issue126/workspace-with-test-20261130.json`。候选自有的 `.dsh/plugin-data/wozhendeshifwa.mattskillsdeck` 已完整移出活动 profile，保留在 `.scratch/issue126/plugin-data-after-native-20261130/`。候选 tarball 与构建元数据仍保留，便于重新安装。

## 未测或明确限制

- 未对真实测试 GitHub 仓库提交评论或标签；因此 GitHub 写 P0 不能标记为原生通过。
- 未人为制造 DSH import/start 失败来触发宿主 recovery UI；插件的自身 storage domain 已实际重开并恢复为 ready。
- `dsh web` 交互、GitLab、真实 Markdown 写入和远程发布/部署不在本次门槛。
- 本轮没有执行 npm 发布、远程部署或破坏性清理。
