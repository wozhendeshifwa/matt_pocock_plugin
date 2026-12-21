import {
  LIST_PAGE_QUERY as page,
  LIST_PAGE_QUERY_WITH_LABELS as filteredPage,
  PAGE_ISSUE_FRAGMENT,
} from '../../vendor/mattskills-1.8.0-rc.7/lib/tracker/backends/github/queries.js'
import { normalizeIssue as normalizeGitHubIssue } from './tracker.mjs'

// Both hosts need the native edge even when a child's parent is on a different
// page. Only change the top-level Issue projection of the two frozen queries.
function withParent(query) {
  const projection = `nodes{ ${PAGE_ISSUE_FRAGMENT} }`
  if (query.split(projection).length !== 2) throw new Error('GitHub page query shape changed')
  return query.replace(projection, `nodes{ ${PAGE_ISSUE_FRAGMENT} repository{nameWithOwner} parent{number repository{nameWithOwner}} }`)
}

export const LIST_PAGE_QUERY = withParent(page)
export const LIST_PAGE_QUERY_WITH_LABELS = withParent(filteredPage)

// GitHub allows a parent to live in a different repository. A numeric key
// alone is sufficient only inside the same repository and effort.
export function normalizeIssue(row) {
  const issue = normalizeGitHubIssue(row)
  if (!row.parent) return { ...issue, parentStatus: 'none' }
  const repo = row.repository?.nameWithOwner
  const owner = row.parent.repository?.nameWithOwner
  if (!repo || !owner || !Number.isSafeInteger(row.parent.number) || row.parent.number <= 0) {
    return { ...issue, parentKey: null, parentStatus: 'unknown' }
  }
  if (repo.toLowerCase() !== owner.toLowerCase()) {
    return { ...issue, parentKey: null, parentStatus: 'external', externalParent: `${owner}#${row.parent.number}` }
  }
  return { ...issue, parentStatus: 'local' }
}
