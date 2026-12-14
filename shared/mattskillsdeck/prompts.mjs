import { mapExecutionRequest } from './map-execution-prompt.mjs'

export const ISSUE_ACTION_COMMON = '先读取最新正文、全部评论、标签、认领、父子与阻塞关系及已有实施记录，已完成先核验，新阻塞先处理；关联地图仅作背景，不扩大本次范围。Issue 操作优先 deck_ 工具，仅认领未被占用且本次获准执行的任务，及时用 deck_issue_report 上报。技能按实际可用来源读取规则，技能名注入不等于已加载。结束前把真实状态及未完成的下一步写入正文；单阶段诊断不关闭待修任务，整票验收通过才关闭，关闭时在所属地图 Decisions so far 追加票名、链接与一句话结论。'

export { mapExecutionRequest }
