# Issue #119：DSH 插件包、UI 槽位与本地运行契约

核对日期：2026-11-30

技能来源：已完整读取 `C:\Users\27263\.codex\skills\research\SKILL.md`，按只读备用规则执行。没有把提示词中的 `$research` 或文件可读当作宿主已经加载技能。

## 结论

本机最终基线是 **DeepSeek Harness Desktop / bundled DSH runtime `0.2.2-rc.5`**，Windows x64，安装目录为：

```text
C:\Users\27263\AppData\Local\Programs\DeepSeek Harness
```

Desktop 运行的是 DSH Web Client；第三方包通过 `dsh.bundle.patch` 插入 profile 行，并由 `dsh.client.platform: "web"` 暴露浏览器半。`desktop` profile 位于 `C:\Users\27263\.dsh\profiles\desktop`。当前安装的 `dsh-mattpocock-skills-deck` 为 `1.8.0-rc.7`，但它没有出现在该 profile 的 `dsh.profile.bundles` 中；插件页显示“启用 dsh-mattpocock-skills-deck”开关，插件操作记录最后一次 bundle 操作也是 `enabled:false`。因此本轮只能确认它**已安装但未激活**，不能把“插件本体已在 DSH Desktop 实际运行”写成通过。

对目标产品而言，DSH 提供的是比 Codex MCP Apps 更直接的宿主 UI：

| 能力面 | 结论 |
| --- | --- |
| manifest / patch / startup | 原生支持；使用 `dsh.bundle.patch`、profile `dsh.profile.bundles`、`dsh.client.platform: "web"` 与 Cordis 生命周期 |
| 右侧面板 | 原生支持；`ctx.sidebarRightTabs.register(...)` + session-scoped `sidebar.right.pane.tab` |
| 全局面板 | 原生支持；`sidebar.panellist` + root-scoped keyed `main` |
| 输入框底部 | 原生支持；session-scoped `conversation.input.dock` |
| 状态栏 | 可用替代；没有独立 statusbar API，使用 `conversation.input.dock` 承载胶囊状态栏 |
| 设置页 | 原生支持；`settings.plugins.tab` 与 `settings.section` |
| 详情/运行视图 | 可用替代；普通页面放在右侧栏或面板内部；`tool.view.cordis` 只服务 Cordis 工具的 business view |
| 主题 | 原生支持；`ctx.theme`、`ThemeSnapshot` 与 `--dsw-*` token |
| locale | 原生支持；`ctx.locale.register/bind` 与立即生效的语言切换 |
| 热重载 | 原生支持；Host HMR 与始终挂载的 client HMR transport，代码重建时组件状态会丢失 |
| 诊断日志 | 原生支持；`ctx.logger`、Desktop crash report、plugin-manager 日志均有宿主路径；没有统一的插件日志 UI |

## 本机基线

| 事实 | 值 | 证据类型 |
| --- | --- | --- |
| Desktop shell 可执行文件 | `0.2.2-rc.5` | 本机文件属性 |
| bundled DSH/runtime | `@deepseek-ai/dsh-desktop-runtime@0.2.2-rc.5`，`@deepseek-ai/dsh@0.2.2-rc.5` | `app.asar` 内的 `dsh/package.json`、`dsh/desktop-runtime.json` |
| Electron 内置 Node / pnpm | `24.21.0` / `11.28.5` | `resources/app.asar!dsh/desktop-runtime.json` |
| `app.asar` SHA-256 | `83056CD15D2BD3D42C076362DFB07D2C4B920D579F1C374680DD34BBF2A2877D` | 本机 `Get-FileHash` |
| Desktop profile | `C:\Users\27263\.dsh\profiles\desktop` | 本机 profile |
| profile bundles | `dsh-base`、`dsh-web-app`、experimental auto-review/voice、`dshmarket`、`dsh-context`、browser-skill、WorkBuddy | `profiles/desktop/package.json:14-24` |
| MattSkillsDeck 依赖 | `1.8.0-rc.7` | `profiles/desktop/package.json:11` |
| MattSkillsDeck 是否启用 | 否；只在依赖和已安装列表中出现，不在 bundle 选择中 | profile manifest + 插件页 + `plugin-operations/operations.jsonl` 的最后一次 `enabled:false` |

核对过程中 Desktop 从较早的 `0.2.2-rc.1` 文件状态完成了更新；最终 shell、bundled runtime、`runtime.json` 与 `desktop-runtime.json` 一致为 `0.2.2-rc.5`。矩阵以最终状态为准。后续实施和验收应重新记录版本并固定 `app.asar` 摘要，避免把不同 runtime 混在一次验收里。

本机加载入口链：

1. Electron shell 启动 `resources/app.asar/dsh` 中的 Desktop Host。
2. Desktop Host 用 `loadProfileDirectory('dsh', projectDir, installAnchor)` 读取应用自有的 `desktop` profile，再通过 `runProfile(...)` 启动 Web application。
3. profile manifest 按顺序组合 `dsh.profile.bundles`，之后应用 `profiles/desktop/cordis.patch.yml`。
4. 每个 bundle 的 `dsh.bundle.patch` 插入或覆盖 Loader 行；第三方包的 `package.json` 入口和 `dsh.client` 分别提供 Host 与浏览器半。

来源：[桌面启动入口](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/apps/desktop-host/src/index.ts)、[profile 与层顺序](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/boot/app-boot/README.md)、[插件发布教程](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/user/develop/basic/publish.md)。

## 包声明、加载与生命周期

### 包声明

当前 MattSkillsDeck 的声明符合 DSH `0.2.2-rc.5`：

- `dsh.bundle.patch: "./cordis.patch.yml"` 把包声明为可安装 bundle。
- patch 插入两个行：`dsh-mattpocock-skills-deck` 和 `dsh-mattpocock-skills-deck/tools`。
- `dsh.client.platform: "web"` 让 Desktop 的内嵌 Web Client 扫描 `./client` 导出；这里用 `web` 是正确语义，不是要求运行 `dsh web` 服务。
- `dsh.client.immediately: true` 仅表示首阶段预取/提早注册，不表示 Host 行或插件整体已经启动。
- `dsh.client.inject: []` 只是包级显示/HMR 边，不等于 Cordis 服务激活顺序；真正的服务依赖由模块导出的 `inject` 决定。
- `engines.dsh: ">=0.2.0-rc.2"` 接受当前 `0.2.2-rc.5`。

本地证据：[package.json](../../vendor/mattskills-1.8.0-rc.7/package.json#L50)、[cordis.patch.yml](../../vendor/mattskills-1.8.0-rc.7/cordis.patch.yml#L8)。官方证据：[bundle manifest 与 patch](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/user/develop/basic/publish.md#L13-L73)、[client 包扫描与 `dsh.client`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/subsystems/client-modules.md)。

### 启动与释放

- Loader 先等待 `inject` 声明的服务；`apply` 只在依赖可用后运行。
- `ctx.effect` 的 disposer 跟随插件 fiber；slot、右侧栏 tab 类型、locale 字典和 theme 注册都必须在 effect/fiber 生命周期内撤销。
- MattSkillsDeck Host 入口的动态登记使用 `ctx.inject(['subprocess', 'timer'], ...)` 等待必要服务；浏览器入口使用 `__injectOnce`/`ctx.inject(['sidebarRightTabs'])` 等待右栏控制器。
- 右侧栏类型与正文注册必须成对；type 的 `id` 对应 `sidebar.right.pane.tab` 的 key，缺少任意一半不会形成可用视图。

本地证据：[Host 入口](../../vendor/mattskills-1.8.0-rc.7/lib/index.js)、[浏览器注册](../../vendor/mattskills-1.8.0-rc.7/lib/client.js#L30052-L30106)。官方证据：[服务注入与等待](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/user/develop/framework/service.md)、[右侧栏类型注册](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/subsystems/sidebar-right.md#L34-L53)。

## 能力矩阵

下表固定适用于 DSH `0.2.2-rc.5`；“证据类型”区分官方文档、静态代码、本机运行与本机文件事实。

| UI / 契约面 | DSH 状态 | 证据类型 | DSH 入口与限制 | 对当前 Codex 版的含义 |
| --- | --- | --- | --- | --- |
| 插件 manifest / patch | **原生支持** | 官方文档 + 本机包静态事实 | npm 包声明 `dsh.bundle.patch`，profile 在 `dsh.profile.bundles` 中选择；缺 `dsh.bundle` 的包只能作为普通依赖 | 无需发明 Codex 式 MCP App manifest；保留现有 DSH 包声明和 patch |
| Host / Client 启动生命周期 | **原生支持** | 官方文档 + 本机包静态代码 | Loader 行 + Cordis `inject/apply/effect`；浏览器半由 `dsh.client` 扫描 | Host 数据服务和浏览器 UI 应继续拆成两个行，等待服务而不是静默返回 |
| 右侧面板 | **原生支持** | 官方文档 + 本机包静态代码 + 本机运行界面 | `ctx.sidebarRightTabs.register` 注册类型；session-scoped `sidebar.right.pane.tab` 注册正文 | 主看板/Issue/map 可以直接迁移；当前上游已有同一实现 |
| 全局面板 | **原生支持** | 官方文档 + 本机运行界面 | root-scoped `sidebar.panellist` 注册图标；同 `id` 在 root-scoped keyed `main` 注册页面 | DSH 的左侧“全局面板”是原生全局入口；当前插件尚未占用它 |
| 输入框底部 | **原生支持** | 官方文档 + 本机包静态代码 | session-scoped list `conversation.input.dock` | 可以直接承载状态胶囊、队列和会话级操作 |
| 状态栏（独立宿主槽位） | **可用替代** | 官方槽位 + 本机包静态映射 | 没有单独 statusbar API；用 `conversation.input.dock` 挂同一条胶囊 | 当前 `StatusBar` 的语义可直接搬到 dock；不应再塞进右侧面板标签 |
| 设置页 | **原生支持** | 官方文档 + 本机包静态代码 | `settings.plugins.tab` 提供插件区域内的设置页；`settings.section` 提供设置左栏直达页 | 当前 Codex 版被迫把 `SettingsPage` 塞入面板 tab；DSH 可恢复宿主设置入口 |
| 详情 / 运行视图 | **可用替代** | 官方文档 + 本机包静态代码 | 普通业务视图放右侧栏 tab；`tool.view.cordis` 只接受 `cordis_run` 的 package business view，不是任意插件详情宿位 | Issue 详情、map、运行面板可作为右侧栏内部页面；不能把 `tool.view.cordis` 当成通用 React 插槽 |
| 主题 | **原生支持** | 官方文档 + 本机包静态代码 | 插件注入 `ctx.theme`，消费 `--dsw-*` token 与 `ThemeSnapshot`；布局服务把主题应用到文档 | 当前 Codex 版的主题桥接大多可删除；保留少量兼容别名即可 |
| locale | **原生支持** | 官方文档 + 本机包静态代码 | `ctx.locale.register(ns, {zh,en})` / `bind(ns)`；切换立即刷新已挂载 slot，且更新 `<html lang>` | 当前 Codex 版自建的 locale bridge 不需要作为 DSH 主路径 |
| 热重载 | **原生支持** | 官方文档 + DSH composition 静态代码 | base 的 Host HMR 在 `profileContext` 存在时启用；Web bundle 始终挂载 `client-hmr`；启停插件不需刷新，重建会替换组件并丢失该组件 React state | 可快速迭代 UI 与配置，但持久队列、认证和运行任务不能依赖 HMR 保活 |
| 诊断日志 | **原生支持** | 官方文档 + 本机文件事实 | 插件使用 `ctx.logger`；Desktop crash report 位于 `app.getPath('logs')`；plugin-manager 详细日志位于 profile 下 `.plugin-manager/logs` | DSH 已有日志和恢复通道；界面内统一日志查看器仍要另做 |

### 右侧面板

DSH 0.2.2-rc.5 的右侧栏是每个 Session 的 docking surface。第三方注册包含两半：

1. `ctx.sidebarRightTabs.register({ id, kind, ... })` 声明 tab 类型；
2. `sidebar.right.pane.tab` 以该 `id` 为 key 注册正文。

`keepMounted` 可按 Session 保留已访问正文。正文获得 session、pane、tab、导航与 `actions`，因此可以直接承载看板、Issue 详情和运行页。当前 vendored MattSkillsDeck 已经使用完全相同的入口，`DECK_NATIVE_TYPE_ID` 同时绑定类型、正文和标题。

来源：[DSH 右侧栏契约](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/subsystems/sidebar-right.md#L11-L104)、[当前插件注册](../../vendor/mattskills-1.8.0-rc.7/lib/client.js#L30077-L30106)。

### 全局面板

DSH 左侧导航是 root scope：`sidebar.panellist` 添加导航项，同 `id` 在 keyed `main` 添加页面。这个入口跨 Session，适合产品级“打开看板”或全局首页；它与 Codex MCP Apps 的 `global` 入口语义接近，但实际由 DSH 的左侧导航承载，不是独立浏览器窗口。

当前 MattSkillsDeck 没有注册 `sidebar.panellist`/`main`，仅注册右侧栏；因此“全局面板”是宿主支持但产品尚未使用，不是宿主缺口。

来源：[DSH ui-sidebar](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-sidebar/README.md#L42-L44)、[slot 图](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/subsystems/slots.md#L13)。

### 输入框底部与状态栏

`conversation.input.dock` 是 session-scoped list；DSH 自身用它承载 queue 和 todo。当前 MattSkillsDeck 的 `StatusBar` 也注册到这个槽，所以状态栏与输入区底部的逻辑迁移是直接支持的。

限制是这里不是独立的全局 statusbar：它要求当前 Session，宿主没有提供跨会话常驻状态槽。若未来需要跨项目常驻状态，应另用 `sidebar.panellist` 或产品自己的持久状态页，不能把 Session dock 当作全局状态。

来源：[conversation slot 声明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-conversation/src/client/apply.ts#L352)、[渲染点](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx#L169)、[当前插件注册](../../vendor/mattskills-1.8.0-rc.7/lib/client.js#L30052-L30054)。

### 设置页

DSH 同时支持两个入口：

- `settings.section`：设置左栏的完整页面；
- `settings.plugins.tab`：设置 → 插件区域内的功能插件标签页。

当前 vendored 插件两者都已注册，并复用同一 `SettingsPage`。这比 Codex 版只能把设置作为右侧面板内部 tab 更贴近原产品。

来源：[DSH settings 契约](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-settings/README.md#L45-L47)、[plugins tab](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-settings-plugins/README.md#L30-L40)、[当前插件注册](../../vendor/mattskills-1.8.0-rc.7/lib/client.js#L30059-L30065)。

### 详情与运行

没有名为 `details` 的通用第三方详情 API 可以作为结论依据。推荐按内容选择：

- Issue、map、运行历史：注册一个右侧栏 tab，或作为看板内部视图；
- 来自 `cordis_run` 的包自有业务视图：使用 `tool.view.cordis`；
- 设置状态与项目后端选择：使用 `settings.section`。

当前插件确实注册了 `tool.view.cordis`，但它只适合 Cordis run card 的结果视图。若迁移后不再通过 `cordis_run` 启动，不能为了保留这条 `RunPanel` 注册而假装它会在普通插件详情上出现。

来源：[Cordis run card](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/extensions/ui-cordis/README.md#L36-L38)、[当前插件注册](../../vendor/mattskills-1.8.0-rc.7/lib/client.js#L30055-L30056)。

### 主题与 locale

主题和 locale 都不需要 Codex 式 bridge：

- 主题：`ctx.theme` 发布不可变 `ThemeSnapshot`，组件只读 `--dsw-*` token；第三方可以注册 alias-token override。
- locale：`ctx.locale.register` 注册字典，`ctx.locale.bind(ns)` 读取当前语言；slot 中已挂载文本会随语言切换更新，`<html lang>` 同步。

当前插件源码已经按这两个服务编写，属于可复用边界。迁移时只需保留 DSH 的 `locale`/`theme` 服务注入，不应把 Codex 的 CSS 变量或本地语言状态再套一层。

来源：[theme 文档](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-theme/README.md#L12-L44)、[locale 文档](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/locale/README.md#L34-L44)。

### 热重载

`0.2.2-rc.5` 的 base patch 在存在 `profileContext` 时启用 `dsh-hmr`；Web application patch 始终挂载 `dsh-client-hmr`。因此：

- 启用/禁用插件和 profile patch 更新可以在不刷新页面的情况下生效；
- client bundle 重建后会重启受影响插件，React state 会丢失，但 Session、Workspace 和连接状态保留；
- 失败会进入插件列表的同步错误，开发期可重试；
- 后台保存的队列不能依赖 HMR 保活，必须在收到 disposal 前持久化或交给独立 Host 服务。

来源：[Host HMR 开关](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/bundle/base/cordis.patch.yml#L27-L32)、[client HMR 行](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/bundle/web-app/cordis.patch.yml#L217-L223)、[行为说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/hmr/README.md#L12-L48)。

### 诊断日志

已经存在的日志边界：

- `ctx.logger(name)` 是插件日志服务；
- Desktop fatal/web-boot/renderer/main 报告写入 Windows 的 application `userData\logs`；
- plugin-manager 的 pnpm/安装/Loader 诊断保存在 profile 的 `.plugin-manager/logs`，最近操作另有 `userData/plugin-operations` 摘要；
- MattSkillsDeck 自己的调试日志保存在 profile 的 `.dsh-mattskillsdeck-cache/logs`，这是插件私有日志，不是 DSH 统一日志。

本机可读到上述路径和实际历史日志。没有发现 DSH 提供“把第三方插件日志集中显示在固定宿主设置页”的通用 API；若要产品内日志页，应继续使用插件自己的 SettingsPage，而不是假设宿主有对应 slot。

来源：[Desktop diagnostics](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/apps/desktop/docs/diagnostics/README.md#L24-L56)、[plugin-manager diagnostics](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/boot/plugin-manager/README.md#L134-L180)、[Cordis logger](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/cordis-api/context.md#L131-L138)。

## 对当前 Codex 版 MattSkillsDeck 的迁移含义

当前 Codex 版没有 DSH 的宿主槽位，因此把状态、设置、运行都收进同一个 MCP App 面板标签。DSH 允许恢复更接近上游的结构：

1. 主看板继续用 `sidebar.right.pane.tab`，这是已经验证的同一实现。
2. `StatusBar` 挂 `conversation.input.dock`，恢复输入区常驻状态。
3. `SettingsPage` 挂 `settings.plugins.tab`，可再提供 `settings.section` 直达。
4. Issue、地图和历史运行放右侧栏 tab 内；只有真正由 `cordis_run` 产生的结果才用 `tool.view.cordis`。
5. 若需要跨 Session 产品入口，另注册 `sidebar.panellist` + `main`；这属于新增产品形态，不是右侧栏迁移的自动结果。
6. theme、locale 和 HMR 采用 DSH 原生服务，不做 Codex MCP 式桥接。

因此，DSH 的首版 UI 不必一比一复制 Codex 的“单个内部多标签面板”；可以在保留组件业务逻辑的同时恢复 DSH 的宿主布局。是否采用这种拆分应由“首版能力对齐、降级与验收矩阵”决策票确认。

## 本机运行观察

在不启用插件、不修改 profile、不提交表单的前提下，读取了 Windows DSH Desktop 的 accessibility tree：

- 左侧存在标为“全局面板”的导航；
- 当前 Session 存在“对话 / 上下文”以及右侧栏“文件”标签、分栏、全屏和收起右侧栏控件；
- “插件”页在“已安装插件”中列出 `dsh-mattpocock-skills-deck`，同时提供“启用 dsh-mattpocock-skills-deck”开关；
- 捕获的当前视图没有 MattSkillsDeck 自定义看板 tab，和 profile 未选择 bundle 一致。

这次只读界面检查后，用户用物理 Escape 中止了 Computer Use；没有继续控制窗口。该中止不改变文件研究结论，也不能转写成插件 DSH 原生验收通过。

## 不确定性

| 项 | 当前证据 | 缺口 / 最小验证 |
| --- | --- | --- |
| MattSkillsDeck 在 DSH Desktop 的真实 UI | 已安装，当前未启用 | 在隔离 profile 或用户批准的受控启停中打开右侧栏，检查看板、标题、生命周期和关闭后释放 |
| 右侧栏真机外观 | DSH 当前会话已有右侧栏和文件 tab | 尚未观察 MattSkillsDeck 自定义 tab 的实际宽高、主题、滚动和重开 |
| Global panel | 宿主左侧有全局面板，官方有 `sidebar.panellist`/`main` 契约 | 当前插件未注册，需实现后验证项目身份、无 Session 和跨 Session 行为 |
| StatusBar | 官方 slot 与当前插件注册代码一致 | 需在插件启用后验证输入框上方位置、窄宽、portal 弹层与 locale |
| SettingsPage | 官方两种设置 slot 与当前插件注册一致 | 需验证插件页 tab、独立 section、保存/失败/返回与主题 |
| RunPanel / `tool.view.cordis` | 官方说明只服务 `cordis_run` | 需决定迁移后的运行入口；普通任务不能依赖该 slot |
| HMR | Host/client HMR 代码与当前 Desktop composition 均在 | 插件未启用，未做实际源码重建；验收时记录 disposed/remounted 与持久数据 |
| 诊断日志 | Desktop、manager、插件私有日志均有静态/本机路径 | 未人为制造插件错误；需验证失败是否同时出现在可定位的 Host 日志与应用提示 |

## 建议验收门槛

首版迁移至少要在固定 `0.2.2-rc.5` 或后续明确版本上完成：

1. 启用前的 profile、package manifest、lockfile 与 `cordis.patch.yml` 备份和 SHA。
2. 启动后右侧栏可打开并渲染真实 Issue；同 Session 关闭再打开状态可恢复，其他 Session 不串项目。
3. `conversation.input.dock` 中状态胶囊可见，窄栏不导致水平溢出，弹层不超出视口。
4. 设置页通过插件 tab 或 section 可达，主题与 locale 切换会刷新已挂载文字/颜色。
5. 运行视图只在实际任务的正确入口出现；不以 `tool.view.cordis` 冒充普通详情。
6. 一次可恢复的 HMR 启停/重建记录 disposal 与 remount，且持久数据不丢。
7. 一次受控插件失败产生可定位的 React/Client、Host 与 plugin-manager 证据。

## 来源索引

官方源码固定到 tag `dsh-v0.2.2-rc.5` / commit `9c2670d3bce5275e0d1610272958121af87787bb`：

- [Package and install a plugin](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/user/develop/basic/publish.md)
- [Profile boot and patch layers](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/boot/app-boot/README.md)
- [Client modules](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/subsystems/client-modules.md)
- [Web client slots](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/subsystems/slots.md)
- [Right sidebar](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/subsystems/sidebar-right.md)
- [Sidebar panels](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-sidebar/README.md)
- [Settings](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-settings/README.md)
- [Theme](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-theme/README.md)
- [Locale](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/locale/README.md)
- [Client HMR](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/hmr/README.md)
- [Desktop diagnostics](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/apps/desktop/docs/diagnostics/README.md)

本机与仓库证据：

- `C:\Users\27263\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe`
- `C:\Users\27263\AppData\Local\Programs\DeepSeek Harness\resources\app.asar`
- `C:\Users\27263\AppData\Local\Programs\DeepSeek Harness\resources\runtime\primary-runtime\runtime.json`
- `C:\Users\27263\.dsh\profiles\desktop\package.json`
- `C:\Users\27263\.dsh\profiles\desktop\cordis.patch.yml`
- `C:\Users\27263\.dsh\profiles\desktop\node_modules\dsh-mattpocock-skills-deck`
- `C:\Users\27263\.dsh\profiles\desktop\.plugin-manager\logs`
- `C:\Users\27263\.dsh\profiles\desktop\.dsh-mattskillsdeck-cache\logs`
- `C:\Users\27263\AppData\Roaming\@deepseek-ai\dsh-desktop\plugin-operations\operations.jsonl`
- [`vendor/mattskills-1.8.0-rc.7/package.json`](../../vendor/mattskills-1.8.0-rc.7/package.json)
- [`vendor/mattskills-1.8.0-rc.7/cordis.patch.yml`](../../vendor/mattskills-1.8.0-rc.7/cordis.patch.yml)
- [`vendor/mattskills-1.8.0-rc.7/lib/client.js`](../../vendor/mattskills-1.8.0-rc.7/lib/client.js)
- [`prototypes/upstream-port/README.md`](../../prototypes/upstream-port/README.md)
