# V6 受控验收索引

范围为 #207。以 #190 的 101 个入口为分母。观察列区分直接验证、共享门禁与受限项，不能据此认定每个宿主控件都点过。运行指工厂记录，空表示不启动正式任务。所有外部写入均用替身或临时项目，个人技能、真实业务票据和用户草稿不参与。

## 复现

在隔离工作树安装已有的项目依赖，使用 Node 26 和 Chromium。从仓库根运行下列命令。浏览器验证使用真实构建及本地替身。不要让验证脚本误读旧 dist。

```powershell
node prototypes/upstream-port/build.mjs --outdir ../207-codex
$env:MSD_BOARD_CLIENT=(Resolve-Path ../207-codex/client.js).Path
node prototypes/dsh-port/build.mjs
node prototypes/dsh-port/verify-host.mjs
node prototypes/dsh-port/verify-package.mjs
node --test --test-concurrency=3 prototypes/upstream-port/factory-*.test.mjs prototypes/dsh-port/*.test.mjs prototypes/sandbox-tasks/*.test.mjs shared/mattskillsdeck/v4/*.test.mjs
node --test prototypes/upstream-port/confirmation-target.test.mjs
node --test shared/mattskillsdeck/*.test.mjs scripts/mcp-refresh*.test.mjs prototypes/upstream-port/skill-recovery.test.mjs
foreach ($name in 'compact-board','board-readonly','spec-list','spec-resilience','prompt-tool','shared-skill-catalog','project-switch','write-policy','rpc-manifest','action-drafts','factory-layout','native-draft-injection','new-chat-project','legacy-draft-copy','linked-worktree-project','sidebar-resource-revision','version-control-read','version-control-write') {
  node "prototypes/upstream-port/verify-$name.mjs"
  if ($LASTEXITCODE) { throw $name }
}
```

## 判定与原始证据

日志位于主工作区 `.scratch/wayfinder-189/`，按文件和用例名称检索。复测覆盖发生变化的入口，不相加计算通过数。

- 看板。verify-compact-board 以同样的 #42–45 数据驱动两个客户端，逐行检查关闭、实现、历史和当前验收。320 和 480 像素各切换两种主题，键盘展开，记录实际 RPC。factory-clients.test 配对检查搜索、筛选、验收、焦点、滚动、离线和父级缺失。缺失父级的记录保留在提示下，不纳入独立工单。日志见 207-last-clients.log 和 207-upstream-port-verify-compact-board.log。
- 入口。factory-routing.test 遍历中英文模板和技能。verify-board-readonly 检查旧操作消失、写入与复制为空。verify-prompt-tool 核对项目身份和限定子票。verify-shared-skill-catalog 区分加载和自主。对应文件为 207-upstream-port-验证脚本名.log。
- 执行。207-suite.log 的 linked worktree starts 用临时 Git 主树和隔离树，实际写入进度、提交和快进集成，拒绝集成前签收。反例失败后登记原因和修复，拒绝复用旧证据，按原条件重测。独立角色的签名及桌面观察为测试数据，验证身份冲突与证据篡改。deployment readback 用受控响应核对部署与集成版本。未向真实宿主派发任务。
- 重验。progress.test 的 eight checks 保持已实现和历史各 8，当前依次为 8、2、2、1、8。incremental rechecks 对照独立全验。completion.test 拒绝旧 PR、暂停竞争和外部关闭代签，未知回执只对账。factory-host.test 对照两端读回、切换仓库和旧身份。factory-view.test 在无来源时拒绝已验收，核对原输入框前禁止重放。
- 适配器。207-suite.log 首轮 578 项中 566 通过、6 失败、6 跳过。207-native-fs.log 复测 9 项通过，207-links.log 另两项通过。最后一个文件符号链接用例在只读挂载源码、断网、非特权的 node:22-bookworm 容器 7c400d78797d 中单跑通过。207-shared-final.log 与 207-recovery.log 分别复核共享逻辑、同聊天恢复和临时技能目录。207-last-checks.log 以退出码列出构建及逐项检查。真实桌面运行时、输入框及恢复见 #208，受控结果不能代签。

临时 Git 的 207-git-read.log 与 207-git-revised.log 包含本地裸库操作。旧版推送在执行前被拒绝，模拟 UI 回到失败状态，未更改上游。K09 使用 d515103301c1 的 knowledge-actions 模块，在两个宿主和两种语言下分别调用 inspect、revise、merge、retire，检查草稿限单阶段且禁止代码及工单改动。隔离源码缺此安装增量，需在 #208 合入并重验，不能将旧包结果视为新包通过。

## 入口对照

每行倒数第二列列出判定依据，按上节同名脚本或测试文件定位。历史入口只验证当前允许的等价操作及禁止边界，外发、部署与破坏性操作不实际执行。

|入口与动作|初始条件|运行及授权范围|预期|副作用边界|证据|观察与结论|
|---|---|---|---|---|---|---|
|B01 经典看板与工作台切换|同一项目的地图与工单快照|空，浏览或定位|切回后保留筛选和焦点|看板无派发、草稿或写票|factory-clients / board opens read-only acceptance|返回焦点通过，外壳切换待桌面核验|
|B02 工作台概览、规格地图、全部搜索|同一项目的地图与工单快照|空，浏览或定位|同号不同子工作区准确下钻|看板无派发、草稿或写票|verify-project-switch|项目切换隔离通过，旧工作台待集成|
|B03 知识关联、阻塞源、面包屑|同一项目的地图与工单快照|空，浏览或定位|追到前置票并原位返回|看板无派发、草稿或写票|factory-clients / deep path|嵌套定位及筛选通过，知识页待集成|
|B04 列表、搜索命中、已关闭组、键盘|同一项目的地图与工单快照|空，浏览或定位|搜索临时展开并恢复，关闭和验收分列|看板无派发、草稿或写票|verify-compact-board / verify-spec-list|键盘展开、搜索和返回通过|
|B05 地图顶栏主按钮|同一项目的地图与工单快照|空，浏览或定位|未完成图只去工厂，已完图可看验收|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B06 地图底部目的地按钮|同一项目的地图与工单快照|空，浏览或定位|目的地和顶栏定位同一运行|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B07 地图节点、嵌套图、可接票|同一项目的地图与工单快照|空，浏览或定位|子票限定本票，嵌套图目标可辨|看板无派发、草稿或写票|factory-clients / deep path|冲突票点击被拒绝，未产生草稿|
|B08 票行、独立规格、Bug、架构票|同一项目的地图与工单快照|空，浏览或定位|地图、图内票、独立票分别带入正确对象|看板无派发、草稿或写票|factory-clients / board searches|三类目标及错父、读取失败拒绝通过|
|B09 工单详情底栏|同一项目的地图与工单快照|空，浏览或定位|详情只留查看、工厂及验收导航|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B10 PR 列表与详情|同一项目的地图与工单快照|空，浏览或定位|查看真实 PR 和审查依据|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B11 在工厂打开|同一项目的地图与工单快照|空，浏览或定位|三类目标反复打开只定位一份运行|看板无派发、草稿或写票|factory-view / prepare|只准备运行，未自动开始|
|B12 顶栏回执与重试|同一项目的地图与工单快照|空，浏览或定位|原稿仍可查看并明确告知处理方式|看板无派发、草稿或写票|verify-legacy-draft-copy|旧文案保留，移除字段未导出|
|B13 看板顶栏聊天操作|同一项目的地图与工单快照|空，浏览或定位|从聊天或工厂独立入口管理交接|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B14 工单体检|同一项目的地图与工单快照|空，浏览或定位|独立分析入口可给建议|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B15 搜索、分页、刷新与失败重读|同一项目的地图与工单快照|空，浏览或定位|分页缺失和离线标范围并可重读|看板无派发、草稿或写票|factory-clients / unavailable overview|读取异常显示未知，待核实票仍可见|
|B16 评论按钮与 Ctrl/Cmd+Enter|同一项目的地图与工单快照|空，浏览或定位|只读评论与分页保留，另行授权管理|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B17 标签配色、原票与链接|同一项目的地图与工单快照|空，浏览或定位|保留看原票、复制链接，编辑移到受控管理区|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B18 旧行按钮、旧详情主动作、TicketRow|同一项目的地图与工单快照|空，浏览或定位|旧导航链接可转到只读详情|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|B19 会话票据横条与状态栏胶囊|同一项目的地图与工单快照|空，浏览或定位|可见关联只定位票据|看板无派发、草稿或写票|factory-clients / verify-board-readonly|仅核看板共享只读门禁，无写票或填入，未单测此控件|
|T01 mapExecute|中英文模板，未绑定运行|空，取词或准备|已授权的有效整图入厂|不发送，不取得实施权限|factory-routing T01|双语无直接实施技能与上报指令，引导入厂|
|T02 complete|中英文模板，未绑定运行|空，取词或准备|核对当前验收与远端头|不发送，不取得实施权限|factory-routing T02|双语无直接实施技能与上报指令，未执行模板任务|
|T03 fixate|中英文模板，未绑定运行|空，取词或准备|单独保存获准的事实记录|不发送，不取得实施权限|factory-routing T03|双语无直接实施技能与上报指令，未执行模板任务|
|T04 tpl.diagnose|中英文模板，未绑定运行|空，取词或准备|已知问题仅给分流意见|不发送，不取得实施权限|factory-routing T04|双语无直接实施技能与上报指令，未执行模板任务|
|T05 tpl.fix|中英文模板，未绑定运行|空，取词或准备|获准后在本票运行补测试再修|不发送，不取得实施权限|factory-routing T05|双语无直接实施技能与上报指令，引导入厂|
|T06 tpl.discuss|中英文模板，未绑定运行|空，取词或准备|形成决策建议|不发送，不取得实施权限|factory-routing T06|双语无直接实施技能与上报指令，未执行模板任务|
|T07 tpl.research|中英文模板，未绑定运行|空，取词或准备|交付来源与风险|不发送，不取得实施权限|factory-routing T07|双语无直接实施技能与上报指令，未执行模板任务|
|T08 tpl.prototype|中英文模板，未绑定运行|空，取词或准备|隔离验证假设|不发送，不取得实施权限|factory-routing T08|双语无直接实施技能与上报指令，未执行模板任务|
|T09 tpl.execute|中英文模板，未绑定运行|空，取词或准备|获准后取得限定单票任务|不发送，不取得实施权限|factory-routing T09|双语无直接实施技能与上报指令，引导入厂|
|T10 tpl.takeover|中英文模板，未绑定运行|空，取词或准备|只交接不可代办事项|不发送，不取得实施权限|factory-routing T10|双语无直接实施技能与上报指令，未执行模板任务|
|T11 tpl.supplement|中英文模板，未绑定运行|空，取词或准备|提出必要问题|不发送，不取得实施权限|factory-routing T11|双语无直接实施技能与上报指令，未执行模板任务|
|T12 tpl.handoff1|中英文模板，未绑定运行|空，取词或准备|明确确认后可单独归档|不发送，不取得实施权限|factory-routing T12|双语无直接实施技能与上报指令，未执行模板任务|
|T13 tpl.handoff2|中英文模板，未绑定运行|空，取词或准备|再验授权、来源、运行及归属|不发送，不取得实施权限|factory-routing T13|双语无直接实施技能与上报指令，未执行模板任务|
|T14 installSkillsFix|中英文模板，未绑定运行|空，取词或准备|报告缺项和可用来源|不发送，不取得实施权限|factory-routing T14|双语无直接实施技能与上报指令，未执行模板任务|
|T15 installSkills|中英文模板，未绑定运行|空，取词或准备|限已绑定技能库与授权|不发送，不取得实施权限|factory-routing T15|双语无直接实施技能与上报指令，未执行模板任务|
|T16 setupRun|中英文模板，未绑定运行|空，取词或准备|核对初始化缺口和备份|不发送，不取得实施权限|factory-routing T16|双语无直接实施技能与上报指令，未执行模板任务|
|T17 switchAlign|中英文模板，未绑定运行|空，取词或准备|保留原跟踪数据|不发送，不取得实施权限|factory-routing T17|双语无直接实施技能与上报指令，未执行模板任务|
|T18 newWayfinder|中英文模板，未绑定运行|空，取词或准备|先成图，正式研发定位原图|不发送，不取得实施权限|factory-routing T18|双语无直接实施技能与上报指令，未执行模板任务|
|T19 newRequirementDiscussion|中英文模板，未绑定运行|空，取词或准备|只讨论保留，获准实施再入厂|不发送，不取得实施权限|factory-routing T19|双语无直接实施技能与上报指令，未执行模板任务|
|T20 newBugWayfinder|中英文模板，未绑定运行|空，取词或准备|同一 Bug 复用原始输入|不发送，不取得实施权限|factory-routing T20|双语无直接实施技能与上报指令，未执行模板任务|
|T21 newArchitectureReview|中英文模板，未绑定运行|空，取词或准备|仅选定的目标转入工厂|不发送，不取得实施权限|factory-routing T21|双语无直接实施技能与上报指令，未执行模板任务|
|T22 ghAuthLogin|中英文模板，未绑定运行|空，取词或准备|显示缺少授权及用户操作|不发送，不取得实施权限|factory-routing T22|双语无直接实施技能与上报指令，未执行模板任务|
|T23 mapInspect|中英文模板，未绑定运行|空，取词或准备|只读核对缺口，独立入口分析|不发送，不取得实施权限|factory-routing T23|双语无直接实施技能与上报指令，未执行模板任务|
|T24 healthCheck|中英文模板，未绑定运行|空，取词或准备|说明数据范围|不发送，不取得实施权限|factory-routing T24|双语无直接实施技能与上报指令，未执行模板任务|
|T25 switchLayout|中英文模板，未绑定运行|空，取词或准备|仅按明确管理选择调整说明|不发送，不取得实施权限|factory-routing T25|双语无直接实施技能与上报指令，未执行模板任务|
|T26 cliInstall|中英文模板，未绑定运行|空，取词或准备|显示当前可用性|不发送，不取得实施权限|factory-routing T26|双语无直接实施技能与上报指令，未执行模板任务|
|T27 noGhPrompt|中英文模板，未绑定运行|空，取词或准备|缺能力给出明确原因|不发送，不取得实施权限|factory-routing T27|双语无直接实施技能与上报指令，未执行模板任务|
|T28 ensureLabels|中英文模板，未绑定运行|空，取词或准备|经授权在管理位置处理|不发送，不取得实施权限|factory-routing T28|双语无直接实施技能与上报指令，未执行模板任务|
|T29 pr|中英文模板，未绑定运行|空，取词或准备|只起草且显式标缺口|不发送，不取得实施权限|factory-routing T29|双语无直接实施技能与上报指令，未执行模板任务|
|T30 retro|中英文模板，未绑定运行|空，取词或准备|保留证据来源|不发送，不取得实施权限|factory-routing T30|双语无直接实施技能与上报指令，未执行模板任务|
|T31 code-review|中英文模板，未绑定运行|空，取词或准备|固定基线只报告|不发送，不取得实施权限|factory-routing T31|双语无直接实施技能与上报指令，未执行模板任务|
|T32 skill|中英文模板，未绑定运行|空，取词或准备|按实际动作分类，见 K01–K07|不发送，不取得实施权限|factory-routing T32 K01–K07|双语无直接实施技能与上报指令，未执行模板任务|
|K01 技能页普通加载与自主|技能或保留草稿|空，限明确的预览或维护|分别测普通、自主、中英文及关联来源|测试草稿，不发消息|verify-shared-skill-catalog / factory-routing|技能目录及草稿门禁通过，未执行技能本身|
|K02 状态栏快捷菜单|技能或保留草稿|空，限明确的预览或维护|仅过滤时不填入，分析从独立位置启动|测试草稿，不发消息|verify-shared-skill-catalog / factory-routing|技能目录及草稿门禁通过，未执行技能本身|
|K03 implement、implement-spec、tdd|技能或保留草稿|空，限明确的预览或维护|分别验证单票、整图和测试驱动开发|测试草稿，不发消息|verify-shared-skill-catalog / factory-routing|技能目录及草稿门禁通过，未执行技能本身|
|K04 wayfinder、grill-me、grill-with-docs、grilling、to-spec、to-tickets、triage、to-questionnaire|技能或保留草稿|空，限明确的预览或维护|纯规划可止于规格，转开发复用已有图|测试草稿，不发消息|verify-shared-skill-catalog / factory-routing|技能目录及草稿门禁通过，未执行技能本身|
|K05 diagnosing-bugs、improve-codebase-architecture、codebase-design、domain-modeling、prototype、research|技能或保留草稿|空，限明确的预览或维护|复现和探索有独立结果|测试草稿，不发消息|verify-shared-skill-catalog / factory-routing|技能目录及草稿门禁通过，未执行技能本身|
|K06 ask-matt、code-review、pr、retro、handoff、teach、wait-what、wizard、writing-for-agents|技能或保留草稿|空，限明确的预览或维护|核查、解释、归档独立完成|测试草稿，不发消息|verify-shared-skill-catalog / factory-routing|技能目录及草稿门禁通过，未执行技能本身|
|K07 setup-matt-pocock-skills、git-guardrails-claude-code、migrate-to-shoehorn、scaffold-exercises、setup-pre-commit|技能或保留草稿|空，限明确的预览或维护|独立设置按管理权限，正式代码和测试变更入厂|测试草稿，不发消息|verify-shared-skill-catalog / factory-routing|技能目录及草稿门禁通过，未执行技能本身|
|K08 查看技能、来源与维护|技能或保留草稿|空，限明确的预览或维护|可读规则与来源，维护走独立授权|测试草稿，不发消息|verify-shared-skill-catalog / factory-routing|技能目录及草稿门禁通过，未执行技能本身|
|K09 项目知识 AI 维护|技能或保留草稿|空，限明确的预览或维护|仅文档维护遵守原授权，转代码才入厂|测试草稿，不发消息|207-knowledge.log|旧包 16 份草稿限文档，候选未包含此增量|
|K10 当前聊天追加|技能或保留草稿|空，限明确的预览或维护|工厂明确操作后保留原稿，只追加一次且可恢复|测试草稿，不发消息|verify-native-draft-injection|桥接请求未发送，真实输入框待验|
|K11 新聊天、深链及旧重试|技能或保留草稿|空，限明确的预览或维护|非实施动作仍按能力区分，正式草稿留在工厂当前聊天|测试草稿，不发消息|verify-new-chat-project|项目不符时拒绝，未降级重发|
|K12 旧自定义模板与别名|技能或保留草稿|空，限明确的预览或维护|保留原稿和用户模板，旧动作按可信对象导航|测试草稿，不发消息|verify-legacy-draft-copy|旧用户文案保留，不自动重放|
|F01 deck_prompt_get 的 key|项目绑定与当前版本|只读取词，不认领|key 仅作准备。整图提取子票须按 F04 核验运行和修订|不写入或发送|verify-prompt-tool|按票号读取不认领|
|F02 deck_prompt_get 的 id|项目绑定与当前版本|只读取词，不认领|只读模板保留，正式动作检查绑定运行|不写入或发送|verify-prompt-tool|模板取词无执行技能|
|F03 deck_prompt_get 的 skill|项目绑定与当前版本|只读取词，不认领|对照 K03–K07 分类|不写入或发送|verify-prompt-tool|实施快捷词只准备|
|F04 deck_prompt_get 的 factoryMap|项目绑定与当前版本|只读取词，不认领|新身份支持三类目标且只读取词|不写入或发送|verify-prompt-tool|整图与限定子票取词通过|
|F05 issueAction 与 contextRequest|项目绑定与当前版本|只读取词，不认领|受信服务重新核对对象，不依赖客户端自报|不写入或发送|factory-routing|两端请求分类一致|
|F06 工厂选择、手填、新建、保存|项目绑定与当前版本|按运行和阶段限定|同一目标只准备一次，独立票无需伪造地图|仅临时项目或模拟请求|factory-view|地图、图内票及独立票准备通过|
|F07 规划转全流程、修订|项目绑定与当前版本|按运行和阶段限定|明确确认且保留历史失败与复验范围|仅临时项目或模拟请求|factory-view|显式确认后才转范围|
|F08 接续预览和填入|项目绑定与当前版本|按运行和阶段限定|先固化验证计划，再允许受控指令|仅临时项目或模拟请求|factory-clients|未核对旧回执前不能重放|
|F09 暂停及显式恢复|项目绑定与当前版本|按运行和阶段限定|解除前核在途动作并回读版本|仅临时项目或模拟请求|factory-host|暂停跨端读回一致|
|F10 工厂面板读写接口|项目绑定与当前版本|按运行和阶段限定|正确宿主绑定和修订下只记获准操作|仅临时项目或模拟请求|factory-host|异库和错误身份拒绝|
|F11 CLI status、help、wait、handoff、preview|项目绑定与当前版本|按运行和阶段限定|预览只报告差异，轮询有界|仅临时项目或模拟请求|store.test|CLI 反例及未验证回报拒绝|
|F12 CLI apply 与执行者回报|项目绑定与当前版本|按运行和阶段限定|绑定受信执行、项目、目标、条件、版本并可幂等回读|仅临时项目或模拟请求|execution.test|独立工作树签收，重复回报拒绝|
|F13 整图主管、单票代理、集成|项目绑定与当前版本|按运行和阶段限定|记录真实开始、归属、基线、冲突与串行集成证据|仅临时项目或模拟请求|execution.test|主树只排队，隔离树确认，集成前拒绝|
|F14 验收中心、原生观察和双审|项目绑定与当前版本|按运行和阶段限定|真实身份、当前版本、反例、必要宿主和独立证据齐全|仅临时项目或模拟请求|native-check.test|受控身份冲突拒绝，原生待验|
|F15 反例、修复和原条件复测|项目绑定与当前版本|按运行和阶段限定|失败进入返工，按原条件复测|仅临时项目或模拟请求|counter.test|反例失败后修复，旧凭据拒绝|
|F16 候选试验与录屏|项目绑定与当前版本|按运行和阶段限定|规划保留，实测绑定有效计划、版本和隔离范围|仅临时项目或模拟请求|experiment.test|候选回报与规划分开验证|
|F17 复盘、采纳与项目改进|项目绑定与当前版本|按运行和阶段限定|已采纳项按相关性作用于后续正式任务|仅临时项目或模拟请求|improvement-match.test|重启后采纳按相关性匹配|
|F18 回归调度、重验和历史|项目绑定与当前版本|按运行和阶段限定|同目标同版本复用有效证据，受影响项重验|仅临时项目或模拟请求|progress.test|8 项保留历史并按影响复验|
|X01 当前票、指定票、手填任务|隔离任务及候选版本|受工厂门禁限制|探索限隔离环境，正式研发先入厂|临时仓库或模拟进程|sandbox-tasks / factory-gate|工厂身份与有效运行校验通过|
|X02 确认启动、排队和出队|隔离任务及候选版本|受工厂门禁限制|核受信运行后一次启动|临时仓库或模拟进程|sandbox-tasks / factory-gate|模拟启动回执丢失后去重|
|X03 重跑、恢复和取消|隔离任务及候选版本|受工厂门禁限制|明确选择基线，重验后重新预览|临时仓库或模拟进程|sandbox-tasks / factory-gate|未知状态不自动重跑|
|X04 合入预览和确认|隔离任务及候选版本|受工厂门禁限制|隔离候选可集成待测，最终合入复查头与验收|临时仓库或模拟进程|sandbox-tasks / factory-gate|临时 Git 冲突保留候选|
|X05 日志、清理、并发和退出|隔离任务及候选版本|受工厂门禁限制|不可用端说明原因，支持端按原权限控制|临时仓库或模拟进程|sandbox-tasks / factory-gate|模拟退出与租约过期检查|
|H01 上下文压力与检查点|会话与检查点夹具|保留原授权|有效授权下到阈值先收尾，保存只返回检查点|模拟交接，不投递|207-shared-final / 207-suite|上下文压力与检查点合同通过|
|H02 Codex 自主接续|会话与检查点夹具|保留原授权|同一目标首份指令匹配投递，接手独占并核验|模拟交接，不投递|207-shared-final / 207-suite|受控交接确认，未新建测试会话|
|H03 DSH 自主接续|会话与检查点夹具|保留原授权|接收方独立核验，原方看到认领后退出|模拟交接，不投递|207-shared-final / 207-suite|交接链接保护，未真实投递|
|H04 手动交接和后端刷新|会话与检查点夹具|保留原授权|回读实际绑定和最新检查点后沿原范围继续|模拟交接，不投递|207-shared-final.log / mcp-refresh|恢复助手合同，未触发本机刷新|
|G01 读票、地图、项目绑定|仓库及远端响应夹具|管理授权与交付分别校验|同号异库和不同工作树分开|不做真实远端变更|factory-host / both host endpoints|同号异库及身份不符被拒绝|
|G02 建图、建票、依赖和认领|仓库及远端响应夹具|管理授权与交付分别校验|授权票务独立处理，实施需另入厂|不做真实远端变更|verify-write-policy / completion.test|共享写策略核对，未调用真实管理写入|
|G03 关闭、重开和混合补丁|仓库及远端响应夹具|管理授权与交付分别校验|研发关闭先核最新有效验收，行政关闭保留原因|不做真实远端变更|completion.test / remote administrative|行政关闭不补签验收|
|G04 本地任务回报|仓库及远端响应夹具|管理授权与交付分别校验|追溯来源并标明本地|不做真实远端变更|verify-write-policy / completion.test|共享写策略核对，未调用真实管理写入|
|G05 Git 状态、差异和历史|仓库及远端响应夹具|管理授权与交付分别校验|展示准确基线与未提交差异|不做真实远端变更|207-git-read.log|真实临时库差异及历史可读，索引未写入|
|G06 暂存、撤销暂存、提交|仓库及远端响应夹具|管理授权与交付分别校验|已授权候选提交绑定目标与版本|不做真实远端变更|207-git-revised.log|暂存、取消、提交与重放拒绝通过|
|G07 拉取、获取、推送|仓库及远端响应夹具|管理授权与交付分别校验|变化后重核头，区分候选与正式交付|不做真实远端变更|207-git-revised.log|获取通过，分歧拉取与旧推送拒绝|
|G08 初始化发布及重试|仓库及远端响应夹具|管理授权与交付分别校验|目标、授权和验收均有效才正式交付|不做真实远端变更|confirmation-target.test|旧发布门禁核对，未执行外部发布|
|G09 Git 冲突交给 AI|仓库及远端响应夹具|管理授权与交付分别校验|分析保留，实际修复先入厂|不做真实远端变更|verify-compact-board / testConflict|中英文冲突文件保留，只读诊断并指明入厂|
|G10 PR 合并、外部关闭和发布|仓库及远端响应夹具|管理授权与交付分别校验|读回真实合并提交、当前验收、交付和发布各自状态|不做真实远端变更|completion.test / PR drift|PR 漂移与草稿拒绝，未实际合并|
|G11 旧端点、写确认和兼容回退|仓库及远端响应夹具|管理授权与交付分别校验|不可用时显示原因，保留只读能力|不做真实远端变更|verify-rpc-manifest / verify-write-policy|56 个注册方法分类核对，2 条不支持|
