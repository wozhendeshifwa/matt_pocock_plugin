import {
  ISSUE_ACTION_KIND,
  WAYFINDER_LABELS,
} from './constants.mjs'
import { mapExecutionRequest } from './map-execution-prompt.mjs'

export const ISSUE_ACTION_COMMON = '先读取最新正文、全部评论、标签、认领、父子与阻塞关系及已有实施记录，已完成先核验，新阻塞先处理；关联地图仅作背景，不扩大本次范围。'

const TYPE_ACTION = Object.freeze({
  [WAYFINDER_LABELS.GRILLING]: { kind: ISSUE_ACTION_KIND.DISCUSS, skill: 'grill-with-docs' },
  [WAYFINDER_LABELS.RESEARCH]: { kind: ISSUE_ACTION_KIND.RESEARCH, skill: 'research' },
  [WAYFINDER_LABELS.PROTOTYPE]: { kind: ISSUE_ACTION_KIND.PROTOTYPE, skill: 'prototype' },
  [WAYFINDER_LABELS.MAP]: { kind: ISSUE_ACTION_KIND.EXECUTE_MAP, skill: 'wayfinder' },
  [WAYFINDER_LABELS.TASK]: { kind: ISSUE_ACTION_KIND.EXECUTE_TASK, skill: 'triage' },
})

const STATE_ACTION = Object.freeze([
  ['wontfix', { kind: ISSUE_ACTION_KIND.EXECUTE, skill: null }],
  ['ready-for-human', { kind: ISSUE_ACTION_KIND.TAKEOVER, skill: 'grilling' }],
  ['needs-info', { kind: ISSUE_ACTION_KIND.SUPPLEMENT, skill: 'grilling' }],
  ['needs-triage', { kind: ISSUE_ACTION_KIND.DIAGNOSE, skill: 'triage' }],
  ['bug', { kind: ISSUE_ACTION_KIND.FIX, skill: 'diagnosing-bugs' }],
])

/**
 * Classify the primary issue action without host-specific prompt rendering.
 * Label facts remain descriptive; ambiguous role combinations fail closed.
 */
export function classifyIssueAction(labels = []) {
  const names = labels.map((label) => typeof label === 'string' ? label : label?.name).filter(Boolean)
  const typeLabels = names.filter((name) => Object.hasOwn(TYPE_ACTION, name))
  const roleConflict = typeLabels.length > 1

  if (roleConflict) return { kind: ISSUE_ACTION_KIND.DISCUSS, skill: 'grilling', roleConflict: true, labels: names }
  for (const name of typeLabels) return { ...TYPE_ACTION[name], roleConflict: false, labels: names }
  for (const [name, action] of STATE_ACTION) {
    if (names.includes(name)) return { ...action, roleConflict: false, labels: names }
  }
  return { kind: ISSUE_ACTION_KIND.EXECUTE, skill: null, roleConflict: false, labels: names }
}

export { mapExecutionRequest }
