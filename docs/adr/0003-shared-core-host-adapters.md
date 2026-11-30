# 共享领域核心与宿主薄适配器

DSH 首版需要复用当前 Codex 版 MattSkillsDeck 的领域能力，同时使用 DSH 原生的 Session、Workspace、UI slot、技能、设置和安装机制。直接复制整包会长期维护两套 tracker、地图和提示词；继续把 Codex 条件分支塞进 DSH 包则会让两个宿主互相牵制。

决定采用共享领域核心加两个宿主薄适配器：

- `shared/mattskillsdeck/` 承载共享 tracker 数据形状、Issue/map/PR 纯逻辑、提示词目录、层级与依赖计算、版本控制解析和工具业务契约；
- `prototypes/dsh-port/` 承载 DSH 原生 slots、Session/Workspace、草稿、skills、settings、plugin manager 和写授权；
- `prototypes/upstream-port/` 继续承载 Codex 的 MCP Apps、thread/cwd、`ui/message`、MCP tools 与现有安全闸；
- 冻结的 `vendor/mattskills-1.8.0-rc.7` 保持只读兼容基线，新 DSH 包由 `prototypes/dsh-port/build.mjs` 以可复现构建复用，不整体覆盖 vendor。

第一阶段优先抽出稳定数据和协议边界，不强制一次重写全部 React 页面。目的不是建立一个大而全框架，而是让新增 DSH 实现不必复制领域代码，并与 Codex 修复共享回归。

## Considered Options

- **只扩展 `1.7.51` 稳定包**：npm 通道较简单，但会丢失 rc7 的中文技能、规格子票、权限与出站能力；不采用。
- **直接把 `1.9.0-beta.33` 作为首版**：模块化程度更高，但 npm `latest`/`beta` 仍是 beta，无法满足固定首版基线；只作未来参考。
- **维护两个独立包**：短期边界清楚，但 tracker、提示词和地图逻辑会双写；不采用为长期路线。
- **共享核心 + 两个薄适配器**：初期抽取成本更高，但能保留当前产品能力并限制宿主差异；采用。

## Consequences

- DSH 包必须以 `vendor/mattskills-1.8.0-rc.7` 的精确摘要和当前 Codex 回归作为构建门槛。
- 现有 Codex 适配继续可用；任何共享改动都要同时通过 Codex 检查。
- DSH 的 Session/Workspace 和代码执行权限不能伪装成 Codex thread 或沙箱。
- 首版先完成领域/协议/session 端口，视图抽取可以逐步进行。
- 自动任务、PR 写操作、SandboxTaskView 和跨设备草稿不因宿主“能做”而自动进入首版。

完整功能与验收边界见 [DSH 首版规格与验收矩阵](../specs/dsh-plugin-v1.md)。

2026-11-30
