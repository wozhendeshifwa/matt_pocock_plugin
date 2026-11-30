# Swarm 是技能库之上的原生编排层

状态：已采纳，2026-11-30。

Antigravity 的 `/swarm` 作为插件原生、受用户授权的多 agent 编排机制，不另建 swarm 引擎。技能库同时承载现有 31 项 Task skills，以及 `swarm-orchestrator` 和 researcher、implementer、verifier、standards reviewer、spec reviewer、integrator 六类 Orchestration profiles；两层共享来源、版本和完整性校验。

Worker 是使用 Orchestration profile 与 Worker brief 的通用 swarm 实例，不是 custom agent 类型。每个 Worker 只能组合一个 profile 和零至两个兼容 Task skills，由 orchestrator 预先确定并记录；缺失或非法组合必须 fail closed，Worker 不得嵌套创建 subagent/helper 或再次启动 swarm。Profile 与 brief 是协作合同，不是宿主强制的工具沙箱；需要强制工具隔离时，应使用带工具配置的 custom subagent 或 `/run-workflow`。

只有 `implement-spec` 能在需求已决定、存在二至四个互不冲突 editing streams、至少一个独立 verifier，且用户明确授权时加载 `swarm-orchestrator`。默认最多四个 editing workers、每批一个 verifier，并以分阶段方式增加 integrator 和两条独立审查轴。作者在隔离 workspace/branch 提交；integrator 串行合入本地临时集成分支并接受验证。默认不写 main、不 push、不创建或更新 PR。

## Considered Options

- **独立 swarm 产品与执行器**：需要重复 skill、调度、状态和集成逻辑，也绕开 Antigravity 原生能力；不采用。
- **把 swarm 规则散落到每项 skill**：短期直接，但机制会快速漂移，且会把 HITL skill 误导为可并行执行；不采用。
- **把 custom agents 当 swarm worker types**：与当前 `/swarm add` 契约不符；不采用。
- **技能库承载任务层与编排层**：共享版本与发现机制，同时保留机制和权限边界；采用。

## Consequences

- 31 是 Task skills 数量，七项 Orchestration profiles 另外计数。
- 原生 `[done]`、branch 和 worker 可见性仍需真实 Antigravity 验收；插件必须自行验证集成分支、证据、失败和清理，不能假定宿主提供结构化完成事件。
- v1 只依赖 `main` board 的公开工具面；channels、narrator、monitor 和内部 sidecar 文件不是产品门槛。
- 测试与审查返工共享最多两轮；达到上限后如实标记 blocked，不隐藏在后台续跑。

决策细节见 [Issue #137](https://github.com/wozhendeshifwa/matt_pocock_plugin/issues/137)，事实边界见 [Antigravity 原生 swarm 契约（研究分支）](https://github.com/wozhendeshifwa/matt_pocock_plugin/blob/9f57240/docs/research/antigravity-native-swarm-contract-2026-11-30.md)。
