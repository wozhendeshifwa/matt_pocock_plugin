# MattSkillsDeck

在支持的宿主中查看、派发和追踪工程任务。

## Language

**项目看板**：
当前项目的任务卡和任务会话进度的统一视图。同一项目的聊天共享同一份看板。

**任务卡**：
看板中对应一个 Issue 的条目，汇集推荐动作和相关执行进度。

**派发**：
用户预览并确认任务动作后，交由独立任务会话执行。

**任务会话**：
为一张任务卡执行已确认动作的独立会话。用户可以留在原聊天中查看任务卡的进度。

**宿主草稿**：
Codex 聊天输入框中可由用户编辑、尚未发送的内容。

**提示词注入**：
在 Codex 中，将生成的提示词填入当前或新聊天的宿主草稿，供用户编辑并自行发送。
_Avoid_：派发、任务执行

**宿主绑定**：
宿主适配器验证并固化的一次会话或项目作用域关系；只有 **宿主绑定** 能把当前界面与项目敏感动作关联。
_Avoid_：最近项目、最后一个 hook 值

**提示词发送**：
将用户在插件侧栏内编辑并确认的提示词作为真实用户消息发往当前或新会话；它不是未发送的 **宿主草稿**。
_Avoid_：提示词注入、草稿填充

## Swarm 编排

**Swarm**：
Antigravity 原生多 agent 协作会话；由用户授权的 coordinator 组织多个 **Worker**。
_Avoid_：并行 subagent、后台任务、多 agent 框架

**技能库**：
插件统一发现、版本化和校验的 **Task skill** 与 **Orchestration profile** 集合。
_Avoid_：agent 列表、工具列表

**Task skill**：
描述一项工作如何执行的、用户可直接选择的工程能力。
_Avoid_：Worker、Orchestration profile

**Orchestration profile**：
描述 **Worker** 的职责、交付边界和完成报告的复用角色合同。
_Avoid_：swarm agent type、custom agent

**Worker**：
由 coordinator 在 **Swarm** 中创建，并通过 **Orchestration profile** 与 **Worker brief** 获得角色的 agent 实例。
_Avoid_：custom agent、subagent、agent type

**Worker brief**：
给单个 **Worker** 的公开任务边界、所属范围、完成条件和禁止事项。
_Avoid_：prompt、task message

**临时集成分支**：
在本地串行汇集 **Worker** 提交、供独立验证和审查、默认不发布的临时分支。
_Avoid_：main branch、PR branch
