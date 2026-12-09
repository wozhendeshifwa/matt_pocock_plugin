# 共享领域核心、UI 视图与宿主薄适配器

状态：已采纳，2026-11-30 扩展为三宿主边界。

Codex、DSH 与 Antigravity 的会话、项目身份、UI slot、提示词出口、写入确认和安装方式不同，但看板、Issue、地图、提示词目录和版本控制语义相同。直接复制整包会长期维护多套 tracker、地图和提示词；把宿主条件分支塞进一个包则会继续互相牵制。

决定采用共享领域与应用服务、共享 UI 视图（共享语义 UI）和三个宿主薄适配器：

- `shared/mattskillsdeck/` 承载宿主无关的数据形状、Issue/map/PR 业务逻辑、提示词目录、层级与依赖计算、版本控制解析、应用服务合同、语义视图数据和中性设计端口；
- `prototypes/dsh-port/` 承载 DSH 原生 slots、Session/Workspace、草稿、skills、settings、plugin manager 和写授权；
- `prototypes/upstream-port/` 继续承载 Codex 的 MCP Apps、thread/cwd、`ui/message`、MCP tools 与现有安全闸；
- `prototypes/antigravity-port/` 承载 Antigravity 的 MCP server、MCP App、身份桥、hooks、确认写入与安装/构建；它消费共享应用服务，不导入 Codex 或 DSH adapter；
- 冻结的 `vendor/mattskills-1.8.0-rc.7` 保持只读兼容基线，各构建从该源和共享层生成自包含安装包，不整体覆盖 vendor。

共享操作只接收已验证的**宿主绑定**和显式宿主能力；不读取 Codex thread、DSH Session、Antigravity hook 或任何 token。宿主适配器负责把这些事实验证后转换成稳定合同。缺少或冲突时 fail closed。

公共功能共享同一套适配后的 React 内容组件和语义视图数据；宿主外壳、主题 token 映射、侧栏注册、提示词出口、项目选择器和确认流程由适配器注入。不得在任一 adapter 中长期维护第二套 `msd-*` 页面靠 CSS 仿制另一宿主。

Codex 与 DSH 的视觉一致验收以当前 Codex 插件内容区为基准：在相同数据、320px 内容宽度、主题和 locale 下，层级、文本、控件顺序、尺寸、间距和颜色一致。允许差异仅限宿主外框与标签、DSH 输入区状态胶囊位置、系统字体抗锯齿、必要的宿主术语及宿主恢复/权限提示。

Antigravity 使用自己的原生主题、术语与布局，不要求像素级复刻；共享组件只保证信息层级和行为语义一致。

## Considered Options

- **只扩展 `1.7.51` 稳定包**：npm 通道较简单，但会丢失 rc7 的中文技能、规格子票、权限与出站能力；不采用。
- **直接把 `1.9.0-beta.33` 作为首版**：模块化程度更高，但 npm `latest`/`beta` 仍是 beta，无法满足固定首版基线；只作未来参考。
- **维护三个独立包**：短期边界清楚，但 tracker、提示词和地图逻辑会多写；不采用为长期路线。
- **保留 DSH 独立页面并复制 Codex 样式**：能较快接近外观，但组件树、状态和后续修复会持续分叉；不采用。
- **把 Codex server 或 Antigravity MCP App 当成跨宿主运行时**：忽略身份、草稿、确认和生命周期差异；不采用。
- **共享核心 + 三个薄适配器**：初期抽取成本更高，但能保留产品能力并限制宿主差异；采用。

## Consequences

- 各宿主包必须以 `vendor/mattskills-1.8.0-rc.7` 的精确摘要和各自 adapter 检查作为构建门槛。
- 现有 Codex 与 DSH 适配继续可用；共享改动至少通过 Codex 回归和受影响宿主的合同测试。
- DSH 的 Session/Workspace 和代码执行权限不能伪装成 Codex thread 或沙箱。
- 共享 UI 的变更必须接受 Codex/DSH 视觉回归与 Antigravity 原生语义/交互检查；只改一端的页面结构视为回退。
- 各 Host 把项目、仓库、规格子票、PR 能力、提示词出口和写入确认转换成共享视图所需的稳定数据形状。
- 实际持久化由宿主拥有；共享层只定义数据形状、版本、不变量和迁移接口。
- 自动任务、PR 写操作、SandboxTaskView 和跨设备草稿不因宿主“能做”而自动进入首版。

## 当前实现边界（2026-12-01）

`shared/mattskillsdeck/project-view.mjs` 提供语义投影；`project-content.mjs` 在 Antigravity 中渲染 React 列表与详情。`project-identity.mjs` 的标题组件和 `project-body.mjs` 的正文组件也接入 Codex/DSH 的适配后客户端：列表行、地图子票和 Issue 详情使用共享标题；地图 Destination/Notes 与 Issue 已加载正文使用共享正文。构建时从共享源注入，不修改冻结 vendor。

`project-row.mjs` 让三宿主共用列表行容器、标题层和标签/动作层的 React 结构。`project-detail-content.mjs` 和 `project-content.mjs` 还共用地图层级、依赖、Issue 详情及评论的内容结构，采用中性 `msd-*` 类和颜色变量；Codex/DSH 经宿主映射保留原视觉。Codex/DSH 的分页、排序、多 effort 标识、键盘处理与详情缓存仍由各自适配器负责。PR/Git 的宿主写入流程保持独立；Antigravity 原生窗口的完整矩阵仍待验收。

Antigravity 的验证绑定、真实发送和自包含插件边界见 [ADR-0005](0005-antigravity-verified-binding-and-explicit-send.md)。

DSH 的功能与验收边界见 [DSH 首版规格与验收矩阵](../specs/dsh-plugin-v1.md)，Antigravity 的边界见 [Antigravity 首版规格](../specs/antigravity-plugin-v1.md)。

2026-11-30
