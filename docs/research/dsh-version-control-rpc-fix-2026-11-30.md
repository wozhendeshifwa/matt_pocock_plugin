# DSH 版本管理 RPC 连接失败修复（2026-11-30）

## 症状

`mattskillsdeck-dsh@0.1.0-local.17` 的版本管理页显示“读取该项时连接中断”，展开的原始说明为 `unknown endpoint`。

## 根因

共享 vendor 视图调用 `wf.gitStatus`、`wf.gitDiff` 和 `wf.gitLog`，DSH read RPC 虽然会剥掉 `wf.` 前缀，但允许列表和 handler 只有旧文本接口 `gitRead`。请求在进入 Git 前就被拒绝，因此不是 Git、网络或 20 秒子进程超时。

## 修复

- DSH Host 直接复用冻结 vendor 的 `createVersionControl`，通过 DSH `subprocess` 与 `timer` 服务执行只读 Git 命令。
- `gitStatus`、`gitDiff`、`gitLog` 使用与 Codex 相同的解析和结构化回包。
- 所有 `cwd` 先经过注册 Workspace 的 canonical path 校验；不增加任意目录访问。
- 保留旧 `gitRead` 接口以兼容既有调用。

## 回归

`prototypes/dsh-port/verify-version-control.mjs` 创建真实临时 Git 仓库，通过 `/api/dsws` 驱动三条 vendor RPC，并断言状态、逐文件 diff 和提交历史。修复前稳定复现 `unknown endpoint`，修复后通过。

最终 `npm run check` 通过 188 个语法文件、沙箱 27 通过/1 条件跳过、DSH 包构建、版本管理 RPC、Host 与全部 Codex 回归。

## 原生复验

`0.1.0-local.18` 已安装到 DSH `desktop` profile 并重启。插件页显示 `v0.1.0-local.18`、组件“共 1 个 · 1 运行中”；版本管理页实际读取真实仓库状态并显示 `main`、超前 0/落后 32、517 个未暂存改动、50 条提交历史和 11 个工作树。

本次只修复版本管理的只读连接和结构化取数；没有执行 Git 写操作，也没有发布、部署或提交外部变更。
