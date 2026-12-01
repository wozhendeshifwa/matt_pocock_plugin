# Antigravity #148 写入服务阶段验收（2026-11-30）

## 边界与来源

- 对照 `docs/specs/antigravity-plugin-v1.md`、#148 和 #138 写入合同。该页记录服务端、可安装包与隔离夹具证据；Antigravity 原生窗口验收留在 #144 总集成阶段。
- 所有 GitHub 写入仅发生于私有夹具 `wozhendeshifwa/deck-git-acceptance-20261123`；本地 Git 写入仅发生于测试建立的临时工作树和 bare remote。主项目仓库及用户配置未参与写入验收。
- AI 根据用户预先授权作出的决定：将 Git 首次发布分为建仓、设置固定 origin、推送显式分支三次单独确认；没有新建真实外部发布仓库。

## 已观察到的行为

| 范围 | 证据 | 结果 |
| --- | --- | --- |
| 单次确认、作用域变化、PR 拒绝、状态失效、持久未知锁与只读核对 | `prototypes/antigravity-port/tests/writes.test.mjs` | 受控测试通过；跨会话同目标锁隐藏原会话操作 ID。 |
| Issue 创建、评论、改标题、关重开 | [夹具 #1](https://github.com/wozhendeshifwa/deck-git-acceptance-20261123/issues/1)；`C:/Users/27263/AppData/Local/Temp/antigravity-external-write-zazWAH/result.json` 与 `...-M5OpBz/result.json` | 六次服务预览、确认和远端读回成功；一次关闭预览遇临时 CLI 读失败，未执行写，随后恢复。 |
| 标签增删、认领撤销、`## 进度` 正文段、标签颜色变更与恢复 | 同一夹具 #1；`C:/Users/27263/AppData/Local/Temp/antigravity-external-write-VM5FZ4/result.json` | 九步均读回成功；`bug` 标签颜色恢复原值 `D73A4A`，Issue 最终关闭。 |
| 地图组合、父子和依赖关系 | [夹具 #2](https://github.com/wozhendeshifwa/deck-git-acceptance-20261123/issues/2)、[夹具 #3](https://github.com/wozhendeshifwa/deck-git-acceptance-20261123/issues/3)；`C:/Users/27263/AppData/Local/Temp/antigravity-external-write-Zi3yg7/result.json`、`recovery-result.json` 和审计 | 组合创建实际完成子票、父级和依赖；首次将 GitHub `blockedBy.nodes` 误读为数组而标记部分成功。修复后只读核对原操作并解锁，补标签，父级/依赖增删逐项读回；#1、#2、#3 最终关闭。 |
| Git stage、unstage、commit、fetch、快进 pull、显式分支 push、未初始化仓库 init | `prototypes/antigravity-port/tests/writes.test.mjs` | 临时仓库和 bare remote 的 index、HEAD、远端 ref 读回通过。Git for Windows 的本地 IPC 需在沙箱外运行测试。 |
| 已安装包技能维护 | 同上，从 `antigravity-plugin/scripts/write-service.mjs` 调用 | 实际安装包有 38 项技能目录，维护动作仅复制固定 31 项任务技能。 |

## 待完成门槛

- 原生 Antigravity 中的 App-only 绑定、预览/确认 UI、重载后的恢复和安装态操作尚未验收。
- 首次外部建仓与非默认分支首推未运行：需要专用新建仓库夹具的权限和隔离分支策略；当前仅受控模拟建仓、临时 bare remote 推送。
- `git.retryPush` 有针对未核对 origin 和引用的前置检查，但尚未完成远端失败后的真实回放验收。服务阻止重复创建和评论的盲重试；结果未知时保留持久锁，须只读核对实际对象。
