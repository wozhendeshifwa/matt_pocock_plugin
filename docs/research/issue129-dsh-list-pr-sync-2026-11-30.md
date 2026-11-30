# DSH 已关闭 Issue 折叠与 PR 同步修复（2026-11-30）

对应问题：[#129 修复 DSH 已关闭 Issue 折叠与 PR 数据同步](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/129)

## 结论

候选 `mattskillsdeck-dsh@0.1.0-local.19` 已修复两处 DSH 适配层数据形状偏差：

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

## 恢复

- 安装前备份：`.scratch/issue129/backup-desktop-20261130-145543`
- 验收态快照：`.scratch/issue129/profile-after-local19-20261130-150305`
- `package.json`、`pnpm-lock.yaml`、`cordis.patch.yml`、`cordis.yml`、`pnpm-workspace.yaml` 与备份 SHA-256 一致。
- profile 的活动缓存、插件数据和 plugin-manager 状态已替换回备份版本。
- `node_modules/mattskillsdeck-dsh` 已恢复为 `0.1.0-local.18`。
