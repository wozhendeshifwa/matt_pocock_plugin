export {
  ACTOR_KIND,
  BACKEND_KIND,
  CLOSED_REASON,
  ERROR_KIND,
  FIELD_TYPE,
  ISSUE_TYPE,
  SNAP_MODE,
  STATE,
} from '../../vendor/mattskills-1.8.0-rc.7/shared/tracker/constants.js'

export const WAYFINDER_LABELS = Object.freeze({
  MAP: 'wayfinder:map',
  RESEARCH: 'wayfinder:research',
  PROTOTYPE: 'wayfinder:prototype',
  GRILLING: 'wayfinder:grilling',
  TASK: 'wayfinder:task',
})

export const ISSUE_ACTION_KIND = Object.freeze({
  DIAGNOSE: 'diagnose',
  SUPPLEMENT: 'supplement',
  TAKEOVER: 'takeover',
  DISCUSS: 'discuss',
  RESEARCH: 'research',
  PROTOTYPE: 'prototype',
  EXECUTE_MAP: 'execute-map',
  EXECUTE_TASK: 'execute-task',
  FIX: 'fix',
  EXECUTE: 'execute',
})
