# V6 受控写入与收尾核对

适用于 #202。原生入口的实际加载和桌面交互归 #208。本文记录代码可达性，不能作为安装、合并、发布或部署凭据。

| 入口 | 可执行的动作 | 边界 |
| --- | --- | --- |
| Codex 侧栏和 MCP | sidebar-server.mjs 经项目宿主调用 node-host.mjs 的 callTool。deck_issue_patch 在 vendor 的 deckIssuePatch.js 里先处理评论、标签、负责人、字段和进度，最后关闭或重开 | 关闭只接受单个明确票号，混合字段与列表在调用 vendor 前拒绝。实际 gh issue close 再核仓库、票号及本次调用。重开不能继承原验收 |
| DSH | host/read-rpc.mjs 的 writeRequest 与 writeConfirm 进入 host/service.mjs。host/write-policy.mjs 构造单项 issue.close、issue.reopen、issue.edit 等计划 | 计划绑定工作区和仓库，确认一次性消费，执行前重查。不能把关闭夹入编辑，也不能把字段夹入关闭 |
| 批量 | 建图、创建子票或逐条调用已有工具 | 未发现独立批量关闭接口。逐张检查，每票单独核对回执，不承诺多票事务 |
| 侧栏收尾 | shared/mattskillsdeck/context-requests.mjs 的 complete 生成核对草稿 | 草稿不代签，不自动关闭。全关计数、本地 deck_issue_report 或行政关闭均不能作为研发通过证据 |
| 工厂执行者 | v4/cli.mjs 的 completion 工单号 [PR号] 只读复核，delivery 只读核对部署 | 隔离候选、研发验收、对外授权、实际交付分别记录。PR 复核查看同库 PR 的基线和头，不批准合入 |
| 推送与初始化发布 | Codex gitPush、initPublish、retryPush 和 DSH git.push | 旧接口不携带工单与可重查的交付授权，即使无运行也停止并保留本地候选 |
| PR 与自动合入 | DSH gh pr list/view、两端 PR 详情、核对草稿 | 未发现允许创建、合并 PR 或启用自动合入的宿主写接口。外部命令、用户手动操作和平台自动化只能对账 |

## 回执与恢复

当前两端均未提供可绑定目标并重查撤销状态的外部关闭授权。生产入口因此拒绝关闭，工具审批和一次性确认不能替代授权。获准路径仅在隔离替身中验证。

确认时重查验收、暂停、提交和原票身份。受控关闭在第一份修订目录独占登记同一 GitHub 节点与重开次数。写后回读原仓库和原节点。超时或回读不完整时检查原票、时间线和本地尝试记录，不向当前切换后的仓库补发。外部状态可能在最后一次核对与远端写入之间改变，GitHub 关闭接口不提供跨工厂与远端的原子事务。

在原项目使用工厂 CLI reconcile 工单号，只读回查行政关闭原因。现有两个宿主没有带独立行政授权和理由的关闭接口，不新增外部写权限。依赖不能凭行政关闭获得研发验收。实际交付以对应提交、环境、时间和成功回执为据。
