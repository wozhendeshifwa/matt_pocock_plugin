# DSH 与 Codex 视觉一致验收（2026-11-30）

## 结论

用户已在真实 DSH Desktop 中完成最终并排检查并确认视觉一致。公共功能区域以 Codex 插件内容区为基准；DSH 与 Codex 现在渲染同一套适配后的 vendor React 视图、共享面板壳和插件主题覆盖，各自只保留宿主薄适配器。

## 候选

| 项目 | 实际值 |
| --- | --- |
| DSH | `0.2.2-rc.5` |
| Candidate | `mattskillsdeck-dsh@0.1.0-local.18` |
| Tarball | `.scratch/dsh-port/mattskillsdeck-dsh-0.1.0-local.18.tgz` |
| Size | `2,310,249` bytes |
| SHA-256 | `6ad9e67edba72a7ede6a68fb813e8e9b33c2b8ff008f910d2daf6faeec35b56f` |

## 自动检查

最终源码的 `npm run check` 退出 0：

- 186 个 JavaScript 文件语法通过。
- 沙箱回归 27 通过、0 失败、1 个 Windows symlink 权限用例按既定条件跳过。
- DSH 包与确定性 tarball 构建通过。
- 共享面板壳、同一插件主题覆盖、vendor 动作和宿主数据形状检查通过。
- DSH Host 技能、数据、写授权与恢复检查通过。
- DSH 版本管理 RPC 在真实临时 Git 仓库中返回 vendor 兼容的 `status`、`diff` 和 `log` 结构。
- Codex 侧栏的项目切换、RPC、写入政策、草稿注入、响应式视觉与资源 revision 回归全部通过。

## 原生观察

| 验收面 | 实际观察 |
| --- | --- |
| 顶层面板 | `看板 / 设置 / 状态 / 运行` 与 Codex 一致；DSH 不伪造 Codex 独有的“沙箱任务”页面 |
| 看板导航 | `列表 / 版本管理 / 拉取请求 / 技能 / 环境检查` 与 Codex 一致 |
| 项目身份 | 真实显示 `wozhendeshifwa/matt_pocock_plugin`，Issue 详情、标签、作者和正文可读 |
| Issue/PR | Issue 详情层级、底部直接动作与 PR 页签实际出现；数据来自真实 GitHub |
| 规格子票 | 真实规格显示 `3/3`、`2/2`、`5/5` 等完成数，并保留折叠与详情行为 |
| 窄侧栏 | 320px 内容宽度下导航、列表、标签、详情和动作仍可操作 |
| 草稿 | “填入当前聊天”原生实际成功，显示 `#37 · 已填入`，没有发送；验收输入已清空 |
| 版本管理 | `.18` 原生显示真实工作树 `C:/Users/27263/Desktop/matt_pocock_`、`main`、超前 0/落后 32、517 个未暂存改动、50 条提交历史和 11 个工作树；不再出现 `unknown endpoint` |

允许差异保持在已确认边界内：DSH 宿主外框、输入区状态胶囊位置、系统字体抗锯齿、必要的 Session/聊天术语，以及宿主恢复/权限提示。

## 证据

工作区保留以下本地证据，未加入源码提交：

- `evidence/codex-issue100-native.jpg`
- `evidence/dsh-issue100-native.jpg`
- `evidence/codex-issue100-plugin-crop.png`
- `evidence/dsh-issue100-plugin-crop.png`
- `evidence/issue100-plugin-diff.png`
- `evidence/dsh-local17-width320-final.jpg`

## 边界

本次只完成本地候选安装、原生验收、源码提交与分支推送；没有 npm 发布、生产部署或 GitHub Issue/PR 写操作。
