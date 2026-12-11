# 修复 DSH 共享 Issue 池漏掉地图及子票（2026-12-11）

对应问题：[#157 修复 DSH 列表漏掉地图及子票导致 Issue 完全空白](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/157)

## 结论

DSH Host 的 `snapshot()` 只把 `standaloneIssues` 放进共享 `issues` 池。当地图及地图子票占据仓库全部 Issue 时，DSH 面板得到空数组，显示“暂无”，而 GitHub、分页 RPC 与仓库绑定都正常。

修复后共享快照包含普通 Issue、地图和地图子票，PR 仍以 `isPullRequest` 标识并与 Issue 页面隔离。地图视图同时输出面板需要的状态、认领、阻塞、层级与统计形状，`deck` 使用原始领域地图票池派生。

## 复现

固定环境：

- DSH Desktop `0.2.2-rc.5`，`desktop` profile。
- 修复前安装：`mattskillsdeck-dsh@0.1.0-local.22`。
- 真实仓库：`wozhendeshifwa/xinzuoyepigai`。
- 复现时 GitHub 为 9 条 Issue：6 open、3 closed，均为地图 #1 或地图子票。

已安装 `.22` 与最新远端基线都表现为：

```text
githubIssueCount=9
snapshotIssueCount=0
pageIssueCount=9
```

DSH 原生界面同时显示 `0 可接 / 0 阻塞 / 0 已关闭` 和“暂无”。

## 根因

`snapshot()` 已完成全部 Issue 的标准化、父子收集、地图子票读取与计数，却在返回共享视图时使用：

```text
issues = standaloneIssues + pullRequests
```

`standaloneIssues` 明确排除地图与地图子票。该口径适合独立任务统计，但不能作为共享面板的完整 Issue 票池。分页 RPC 在远端基线中独立查询 GitHub，因此 `issuesPage` 仍返回 9 条，进一步表明缺失发生在共享快照边界，而不是 GitHub 读取或认证。

## 修复

- 共享 `snapshot().issues` 改为全部标准化 Issue 加 PR。
- `deck` 使用包含原始地图子票的领域地图派生，保留 frontier、claimed、blocked 与层级口径。
- 地图视图票转换为面板状态值，保留认领、阻塞与层级，并输出 `stats`。
- 新增“只有一张地图及子票、没有独立 Issue”的回归夹具。
- 分页专项测试更新为断言完整共享票池包含地图和地图子票；关闭筛选仍只返回真实 CLOSED 行。

## 自动验证

修复前，新的 Host 回归在共享票池断言处变红：

```text
actual: [3, 7]
expected: [1, 2, 3, 7]
```

修复后：

- `node prototypes/dsh-port/verify-host.mjs` 通过。
- 真实仓库最小只读回路从 `0/0/0` 变为 `snapshot=9 / page=9`。
- `node prototypes/dsh-port/verify-count-page.mjs` 通过，覆盖地图、子票、PR 隔离、关闭筛选、游标、刷新与失败。
- 完整 `npm run check` 通过。
- PR 的两轮 Windows 与 Ubuntu CI 全部通过。

## 候选与安装

- Candidate：`mattskillsdeck-dsh@0.1.0-local.23`
- Tarball：`.scratch/dsh-port/mattskillsdeck-dsh-0.1.0-local.23.tgz`
- Size：`2,312,525` bytes
- SHA-256：`ab3db95d43921c66c2b7475bb29e42a9b6484d4f124006ca48fcecdaff18da59`
- 安装前 profile 备份：`.scratch/issue157/backup-before-local23-20261211-202541`

profile 已通过 `pnpm add` 原地更新到 `.23`；已安装 `host/read-rpc.mjs` 与构建目录 SHA-256 一致，DSH 已重启。

## 原生验收

用户已在真实 DSH Desktop 中完成人工验证并明确确认通过。实现、自动检查、安装和人工验收均完成。
