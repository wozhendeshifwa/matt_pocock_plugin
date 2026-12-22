# 侧栏预填与实际派发分开

已采纳。2026-12-14 明确工厂的记录与执行边界。V6 沿用此边界，正式实施入口见 [ADR-0007](0007-agent-prompt-scope.md)。

Codex 在当前聊天通过 `ui/message` 与 `send: false` 请求追加草稿。「新会话」通过 `ui/open-link` 打开 `codex://new`，带上已核对的项目、工作目录与预填原文。DSH 独立使用 `requestDraftInitialization`，工厂使用追加模式。两端都需保留已有草稿，预览内容与实际请求一致，用户自行发送。

## 软件工厂

工厂只向当前聊天提供草稿。缺少接口时可复制预览。回执未知时先核对输入框，禁止自动重试。创建运行仅保存计划，预填仅请求宿主草稿。实际执行由已授权的宿主会话负责，进展和验收来自执行者的本地回报。持续攻关依赖活动会话，面板只检查新记录，不派发任务或启动常驻进程。

## 其它入口

旧 `sidebar-probe` 的独立任务会话与结果回显仍归原探针。Issue #1 仅作该探针的只读验收夹具。原版动作依据见 [上游对照](../research/upstream-parity.md)。Antigravity 的确认发送边界见 [ADR-0005](0005-antigravity-verified-binding-and-explicit-send.md)。
