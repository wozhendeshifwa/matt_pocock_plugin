# #219 / #224 版本复验读回

从共享工厂 `readFactory(root)` 或同一版本 CLI 的 `status` 取同一份快照。
按 `projectId`、`runId`、`revision`、`head` 区分运行与版本。
`runs[].progressSummary.counts` 仍分别统计实现任务、曾通过条件和当前通过条件。
历史按条件去重，`rows[].prior` 指向最近一次完整通过的版本、修订和凭据。
更早的报告可按修订查 `events` 与 `registrations`。复验不会给旧报告换版本。

## #225 与 #226 的读取约定

按 `rows[].id` 关联 `criteria[].id`，读取 `rows[].revalidation`。

| 字段 | 含义 |
| --- | --- |
| `state` | `current` 当前通过，`failed` 返工，`unaccepted` 尚无完整通过，`unknown` 历史通过但有效性待核实，`recheck` 历史通过后需要复验 |
| `conditions` | 本条件下的计划条目 ID 和检查 ID。旧计划为 `null`。输入映射只到外层条件，因此无法在同一条目组内证明某一项可单独免验 |
| `downstream` | 受依赖阻塞或输入变动路径影响的下游条件 ID |
| `reasons` | 输入键、证据缺口、调度问题、依赖或后续事件。展示时可结合 `row.impact.inputs` 对照前后摘要，结合 `row.issues` 定位门槛 |
| `redo` | 本条件在 `progressSummary.plan` 中的复验项。调度项用 `requestId` 找 `schedule.requests[].id`，用 `checkId` 对照具体检查。基础检查按 `method` 识别，反例带案例 ID |

调度前仍要核实暂停、`available`、`blockedBy`、执行身份、开工条件、最新工单和当前版本。
复验计划本身没有派发权。尚无完整通过时，结合 `row.status`、`execution` 和登记记录区分未开始、在途和待补证。
旧快照没有复验字段时先刷新，不能推断已验收或缺口为零。

## 隔离验证

在仓库根目录运行

```powershell
node --test shared/mattskillsdeck/v4/revalidation.test.mjs shared/mattskillsdeck/v4/execution.test.mjs shared/mattskillsdeck/v4/progress.test.mjs
```

- 独立票三项首次通过，历史与当前均为 3。仅变更已声明无关的 docs.txt 后仍为 3。变更 base.txt 后历史 3、当前 1，child 等待 base 并列出反例、测试、规格与质量审查。
- 删除原始文件使该分支失效。失败仍保留原通过记录，修复后重新取证恢复 3/3。未知文件让三项待核实，旧版同一文件和缺失的归档引用均被拒绝。缺证据原因只归对应条件。
- 隔离仓库的 Codex 实测夹具通过后，以不同报告器构建启动新进程。历史 1、当前 0，复验原因含 `a/host:codex:build`，新请求指向 Codex。这里使用模拟构建，双端原生实测留给 #227。
- 对照 #219 r285–286 的首次实施场景，切换版本再定义反例，无实施与取证的条件保持准备状态。未确认开工条件时不可派发，确认后 Codex 与 DSH 均能取子票提示，暂停后拒绝。
