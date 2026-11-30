# DSH 已关闭 Issue 折叠与 PR 同步修复（2026-11-30）

对应问题：[#129 修复 DSH 已关闭 Issue 折叠与 PR 数据同步](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/129)

## 结论

候选 `mattskillsdeck-dsh@0.1.0-local.19` 已修复两处 DSH 适配层数据形状偏差（第二轮复核见文末“复核”一节；最终候选与交付状态见“全仓计数与历史分页”一节）：

- 已关闭 Issue 在“全部”筛选中默认收进“已关闭 N（已加载 X）”折叠行，不再混入常显开放列表；展开折叠行后按需显示关闭项。
- 真实 GitHub PR 进入共享视图的票池，PR 页可显示开放、已关闭和已合并状态，并可进入只读详情。

## 根因

1. 领域层状态使用小写 `open/closed`，共享面板快照使用大写 `OPEN/CLOSED`。DSH 适配层把领域值直接交给面板，导致关闭项落入开放分组。
2. DSH Host 把 PR 放在独立的 `snapshot.pullRequests`，而共享 PR 页从 `snapshot.issues` 和地图子票中读取。PR 数据存在，但前端静默看到空列表。
3. 共享视图从 PR 页打开详情时只传裸编号。DSH Host 需要自行识别 PR 并重新读取 `mergedAt`，否则已合并 PR 会退化成普通关闭项。

## 修复

- 在 DSH 快照边界把领域小写状态转换为面板大写状态；领域计数仍使用原始小写值。
- PR 行保留 `snapshot.pullRequests` 兼容字段，同时加入共享 `snapshot.issues` 票池；主 Issue 列表仍按 `isPullRequest` 排除 PR，PR 页复用同一池。
- PR 详情在未显式传入 `isPullRequest` 时，根据 `/pull/<number>` URL 或 `MERGED` 原始状态识别 PR，并读取完整 PR 详情。

## 自动验证

`node prototypes/dsh-port/verify-host.mjs` 通过，覆盖：

- DSH 快照中的关闭 Issue 为 `CLOSED`，且不进入开放分组。
- PR 同时存在兼容字段和共享票池中，状态为 `CLOSED` 且保留 `mergedAt`。
- 裸 PR 编号详情自动识别为 PR，并返回合并时间。

`npm run check` 在最终生产代码上通过：

- 188 个 JavaScript 文件语法通过。
- DSH 包与确定性构建通过。
- DSH Host、版本管理 RPC、共享视觉一致和技能目录通过。
- Codex 侧栏回归、项目身份、草稿、写入政策与沙箱回归通过；Windows symlink 权限用例按既有条件跳过。

## 原生验证

固定环境：DSH Desktop `0.2.2-rc.5`，`desktop` profile。

| 项目 | 实际观察 |
| --- | --- |
| 候选 | `mattskillsdeck-dsh@0.1.0-local.19` |
| Tarball | `.scratch/dsh-port/mattskillsdeck-dsh-0.1.0-local.19.tgz` |
| SHA-256 | `976f5935dc8e0a91868c2d91718c20f4667740fa706d36b74aab83f9d78da59b` |
| 默认列表 | 真实仓库显示“可接 1、阻塞 1、已关闭 14”；关闭项仅显示为“已关闭 14（已加载 14）”折叠行 |
| 展开关闭项 | 点击折叠行后显示 `#1`、`#2`、`#25` 等关闭 Issue，确认是按需展开而非默认混入 |
| PR 列表 | 显示真实 `#128`、`#117`、`#110`、`#74`、`#59`，状态均为“已合并” |
| PR 详情 | 打开 `#128` 后显示已合并状态、完整正文、0 条评论和 `read-only` 提示 |

本轮未执行 PR 写操作，也未发布、部署或推送 npm 包。

## 本机状态

- 安装前备份仍保留在：`.scratch/issue129/backup-desktop-20261130-145543`
- 临时验收态快照：`.scratch/issue129/profile-after-local19-20261130-150305`
- 初次验收后曾恢复 `0.1.0-local.18`，随后按用户确认重新安装并保留 `0.1.0-local.19`。
- 重新启动后默认列表显示开放项和“已关闭 14（已加载 14）”折叠行，关闭项未混入开放列表。

## 复核（第二轮回填，2026-11-30）

前一轮报告的两条症状按当时的 `local.19` 证据成立。本轮按“先复现再定位”的要求重新建立反馈回路，复核 `6730a03` 的实施，并发现一处同类残留缺陷。

### 复现回路

`node .scratch/issue129/loop-129.mjs <packageRoot>`：用桩 `gh`/`git` 驱动真实 `createReadRpc`，断言面板真正读取的边界（`snapshot.issues` 的 `state`/`isPullRequest`、裸编号 `issueDetail`、`gh` 失败必须报错）。

- 基线 `8b2a593`（`6730a03` 之前，独立 worktree `.scratch/issue129/repro-before`）：7 条症状全红。
- `main` `84e5d64`（含 `6730a03`）：7 条全绿；3 次重复运行结论稳定。
- 变异最小化：只加大写状态时仅折叠类通过（PR 3 条仍红）；只加 PR 进池时仅 PR 类通过（折叠 6 条仍红）。两处改动都必要。

### 真实仓库证据

`node .scratch/issue129/real-snapshot-129.mjs <packageRoot> <out>` 对真实 `wozhendeshifwa/matt_pocock_plugin` 跑同一 RPC：

| 代码 | Issue 行 | 常显（非 CLOSED） | 折叠（CLOSED） | PR 行 | 状态取值 |
| --- | --- | --- | --- | --- | --- |
| `8b2a593` 修前 | 42 | 42 | 0 | 0 | `closed`/`open` 小写 |
| `84e5d64` 修后 | 47 | 2（#129、#100） | 40 | 5（#128/#117/#110/#74/#59，均 CLOSED + `mergedAt`） | `CLOSED`/`OPEN` |

证据文件：`.scratch/issue129/real-snapshot-129-prefix.json`、`.scratch/issue129/real-snapshot-129-fixed.json`。

### 新发现并修复的残留缺陷

`wf.issuesPage` 从同一份混合票池分页，只按 `state`/`labels` 过滤，未排除 PR。共享面板把页数据行并入 Issue 列表时不做 `isPullRequest` 过滤（`vendor/mattskills-1.8.0-rc.7/lib/client.js` 的 `issuePageRowsOf` ~10623 与 ~22359），因此“已关闭”筛选、折叠行展开和滚到底会把已合并 PR 当成已关闭 Issue 列出，`total` 也把 PR 计入。

- 红：`node .scratch/issue129/evidence-129-issues-page.mjs prototypes/dsh-port` 在 `84e5d64` 上 3 条失败。
- 修复：`8ceb42a`，在 `issuesPage` 的过滤链最前面排除 `isPullRequest === true`；分页、`state`/`labels` 过滤与 `mapTickets` 不变。
- 绿：同一脚本转绿；`verify-host.mjs` 增加对应回归断言（关闭页只含 Issue、`total` 只计 Issue、`limit`/`cursor` 分页不变）。
- 真实仓库复核：`node .scratch/issue129/real-page-129.mjs` → 关闭页 40 条全是 `CLOSED` Issue、`total 40`、PR 泄漏 0；无筛选页 42 条 Issue、`total 42`、PR 泄漏 0；快照仍有 5 条 PR 供 PR 页使用（`.scratch/issue129/real-page-129-fixed.json`）。

### 自动验证（本轮）

- `npm run check` 在 `9f218d2` 上通过：188 个文件语法、沙箱回归、侧栏构建、DSH 包确定性构建、视觉一致、版本管理 RPC、DSH Host、技能目录与全部 Codex 侧栏回归。
- `verify-package.mjs` 连续两次得到相同摘要：`fc423a5484d94c876322e9b17a5cdcf2e59fdc9844236b614476326d878f070f`（2310448 字节）。

### 候选与本机状态（本轮）

- 候选版本升到 `0.1.0-local.20`（`prototypes/dsh-port/package.json`、`package-identity.mjs`、`docs/specs/dsh-plugin-v1.md`）。
- Tarball：`.scratch/dsh-port/mattskillsdeck-dsh-0.1.0-local.20.tgz`，SHA-256 `fc423a5484d94c876322e9b17a5cdcf2e59fdc9844236b614476326d878f070f`。
- `desktop` profile 已改为安装 `.20` 并在 `node_modules/mattskillsdeck-dsh` 中落地（`version` 为 `0.1.0-local.20`，`host/read-rpc.mjs` 与构建产物逐字节一致）。
- 安装前备份：`.scratch/issue129/backup-before-local20-20261130`（含 `package.json`、lockfile、cordis 配置与 `.19` 的 `node_modules` 副本）。
- 本轮未做 PR 写操作，未发布、未部署、未推送 npm 包。

## 验收复核（2026-11-30）

- 重新运行 `node .scratch/issue129/loop-129.mjs .scratch/issue129/repro-before/prototypes/dsh-port`，基线复现 7 条失败。相同脚本以 `prototypes/dsh-port` 为输入全部通过，模拟 GitHub 读取失败时返回错误。`node .scratch/issue129/evidence-129-issues-page.mjs prototypes/dsh-port` 的 4 条分页隔离断言也通过。
- GitHub `main` 指向 `9f218d2`，包含状态转换、PR 快照与详情、Issue 分页隔离和 `local.20` 版本变更。重新计算的候选包 SHA-256 与上节一致。
- DSH Desktop 原生看板确认默认关闭折叠行及关闭筛选。关闭筛选显示 14/14，包含 #25、#32 等 Issue。PR 页显示 #128、#117、#110、#74、#59。打开 #128 后读到已合并、正文、评论 (0) 与 `read-only`。原生仓库样本为已合并 PR。手动刷新后看板继续显示数据，未制造远端变更或故障。
- Codex 当前正式 MattSkillsDeck 侧栏正常加载同一仓库，显示默认关闭折叠行及真实已合并 PR。原 `theme-trace` 旧绑定症状本次未出现。两端均恢复到列表视图。
- 在受控 RPC 回路中，首次读取后向桩 GitHub 增加一条开放 PR 和一条关闭 PR。`wf.refresh` 立即返回新增记录，并通过状态与 `mergedAt` 区分开放、关闭、已合并。随后令 GitHub 读取失败，`wf.refresh` 返回明确错误。
- 完整 `npm run check` 通过。首次受限运行遇到 Windows 临时目录路径大小写及 Git 子进程限制，改用工作区临时目录并在授权环境重跑后通过。已有的 Windows 符号链接权限用例按条件跳过。

## 全仓计数与历史分页（第三轮，2026-11-30）

第二轮原生验收后发现，DSH 的关闭折叠行只显示已加载的 14 条，而同仓库 Codex 侧栏显示全仓已关闭 130 条。`host/read-rpc.mjs` 只把未挂地图的 Issue 快照用于主列表与 `issuesPage`，且没有提供 `deck.counts`；共享列表还隐藏部分已完成的规格子票。旧的“完整关闭历史已验收”结论不成立。

按规格 [#143](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/143) 和唯一实施票 [#129](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/129)，集成分支 `codex/issue129-count-page-parity` 增加共享 Issue 计数/分页读取、DSH Host 同形状 RPC，以及关闭地图和子票的按需展示。PR 继续使用独立页签。筛选、刷新和游标错误都在边界回归中验证；多标签 OR 筛选的历史尚未读全时显示 `?`，不伪报精确总数。

- 最终候选：`mattskillsdeck-dsh@0.1.0-local.21`；tarball SHA-256 `544136c82848139ca20b1855eab7ef105af65ca6e5ac9e3b0f220b233386f560`。
- 本机 DSH Desktop 已安装并重启该候选。刷新后显示已关闭 134，GitHub 同时实测 134；关闭视图显示“已加载 79 / 共 134”。已关闭子票 #98 的正文、关闭状态及所属规格 #82 可读取；PR 页仍列出 #128。随后关闭 #129、#143，GitHub 已关闭总数增至 136。
- 集成分支经独立双轴审查及返工。并入同期主线后，Windows CI 暴露验收脚本把 `RUNNER~1` 与 `RunnerAdmin` 短/长路径当作不同目录；改用 `realpath` 同目录断言。最终 Windows、Ubuntu CI 均通过。
- [PR #151](https://github.com/wozhendeshifwa/matt_pocock_plugin/pull/151) 已合并至远端 `main`，合并提交 `eeb50fb9bbb8fc51c49f380ca0bfe9a4f7a709f6`。Issue #129 与规格 #143 已更新正文、上报并关闭。
- 本地主工作树有其他未提交改动，未强行同步远端 `main`；这不影响已安装的 DSH 候选或远端合并结果。
