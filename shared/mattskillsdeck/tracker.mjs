import {
  ISSUE_TYPE,
  STATE,
  WAYFINDER_LABELS,
} from './constants.mjs'

export {
  deriveDeck,
  parseProgress,
} from '../../vendor/mattskills-1.8.0-rc.7/shared/tracker/deck-derive.js'

function nodesOf(value) {
  if (Array.isArray(value)) return value
  if (value && Array.isArray(value.nodes)) return value.nodes
  return undefined
}

function normalizeState(value) {
  return String(value || '').toLowerCase() === STATE.CLOSED ? STATE.CLOSED : STATE.OPEN
}

function normalizeRef(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'number') {
    return { key: String(value), title: '', state: STATE.OPEN }
  }
  if (typeof value !== 'object') return null
  const key = value.key ?? value.number
  if (key === null || key === undefined || key === '') return null
  return {
    key: String(key),
    title: String(value.title || ''),
    state: normalizeState(value.state),
    ...(value.isPullRequest === undefined ? {} : { isPullRequest: value.isPullRequest }),
  }
}

function normalizeActor(value) {
  if (!value || typeof value !== 'object') return null
  const login = String(value.login || value.name || '')
  if (!login) return null
  return {
    login,
    ...(value.kind === undefined ? {} : { kind: String(value.kind) }),
    ...(value.name ? { name: String(value.name) } : {}),
    ...(value.avatarUrl || value.avatar_url ? { avatarUrl: String(value.avatarUrl || value.avatar_url) } : {}),
  }
}

function normalizeLabel(value) {
  const name = typeof value === 'string' ? value : String(value?.name || '')
  if (!name) return null
  return {
    name,
    color: typeof value === 'object' ? String(value.color || '') : '',
    ...(typeof value === 'object' && value.description ? { description: String(value.description) } : {}),
  }
}

/**
 * Normalize one backend issue into the shared tracker shape. Optional
 * capability fields stay absent when the source cannot distinguish an empty
 * value from an unsupported one.
 */
export function normalizeIssue(raw = {}) {
  const key = raw.key ?? raw.number ?? raw.id
  if (key === null || key === undefined || key === '') throw new Error('Issue key is required')

  const labels = nodesOf(raw.labels)?.map(normalizeLabel).filter(Boolean)
  const assignees = nodesOf(raw.assignees)?.map(normalizeActor).filter(Boolean)
  const blockedBy = nodesOf(raw.blockedBy)?.map(normalizeRef).filter(Boolean)
  const author = normalizeActor(raw.author || raw.user)
  const type = labels?.some((label) => label.name === WAYFINDER_LABELS.MAP)
    ? ISSUE_TYPE.MAP
    : ISSUE_TYPE.ISSUE

  const parent = raw.parentKey ?? raw.parent?.number ?? raw.parent?.key ?? null
  return {
    key: String(key),
    effortId: raw.effortId === null || raw.effortId === undefined ? '' : String(raw.effortId),
    type,
    title: String(raw.title || ''),
    state: normalizeState(raw.state),
    body: String(raw.body || ''),
    url: String(raw.url || ''),
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
    closedAt: raw.closedAt ? String(raw.closedAt) : null,
    parentKey: parent === null || parent === '' ? null : String(parent),
    ...(author ? { author } : {}),
    ...(assignees ? { assignees } : {}),
    ...(labels ? { labels } : {}),
    ...(blockedBy ? { blockedBy } : {}),
    ...(raw.dependenciesRead === undefined ? {} : { dependenciesRead: raw.dependenciesRead }),
    ...(raw.isPullRequest === undefined ? {} : { isPullRequest: raw.isPullRequest }),
    ...(raw.mergedAt === undefined ? {} : { mergedAt: raw.mergedAt ? String(raw.mergedAt) : null }),
    ...(raw.reviews === undefined ? {} : { reviews: Array.isArray(raw.reviews) ? raw.reviews : [] }),
  }
}
