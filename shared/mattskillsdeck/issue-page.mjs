import { LIST_PAGE_QUERY, LIST_PAGE_QUERY_WITH_LABELS, PAGE_ISSUE_FRAGMENT } from '../../vendor/mattskills-1.8.0-rc.7/lib/tracker/backends/github/queries.js'
import { normalizeIssue } from './tracker.mjs'

const fail = (kind, message) => ({ ok: false, error: { kind, message } })

// The native parent edge is needed by both hosts when a historical child is
// rendered outside the initial snapshot. Keep the query and cursor contract
// beside the shared Issue shape, rather than in a host RPC adapter.
export async function listIssuePage({ repo, cwd, state, labels: rawLabels, limit, cursor, run }) {
  const labels = [...new Set((Array.isArray(rawLabels) ? rawLabels : []).filter(label => typeof label === 'string').map(label => label.trim()).filter(Boolean))]
  const states = state === 'open' ? ['OPEN'] : state === 'closed' ? ['CLOSED'] : ['OPEN', 'CLOSED']
  const first = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 200) : 50
  const after = typeof cursor === 'string' ? cursor.trim() : ''
  const base = labels.length ? LIST_PAGE_QUERY_WITH_LABELS : LIST_PAGE_QUERY
  const fragment = `nodes{ ${PAGE_ISSUE_FRAGMENT} }`
  if (!base.includes(fragment)) return fail('parse', 'GitHub page query shape changed')
  const query = base.replace(fragment, `nodes{ ${PAGE_ISSUE_FRAGMENT} parent{number} }`)
  const [owner, name] = String(repo || '').split('/')
  if (!owner || !name) return fail('not-found', 'GitHub repository is missing')
  const args = ['api', 'graphql', '-f', `query=${query}`, '-F', `owner=${owner}`, '-F', `name=${name}`, '-F', `first=${first}`, '-F', `after=${after}`]
  for (const item of states) args.push('-F', `states[]=${item}`)
  for (const label of labels) args.push('-F', `labels[]=${label}`)
  let response
  try { response = await run('gh', args, cwd) } catch (error) { return fail('network', String(error?.message || error)) }
  const stderr = String(response?.stderr || '')
  if (response?.exitCode !== 0) {
    const message = `gh api graphql exited ${response?.exitCode}: ${stderr.slice(0, 400)}`
    return fail(after && /cursor/i.test(message) ? 'not-found' : 'network', message)
  }
  let data
  try { data = JSON.parse(String(response?.stdout || '')) } catch { return fail('parse', 'GitHub page response is not JSON') }
  if (data?.errors) {
    const message = `GitHub page query failed: ${JSON.stringify(data.errors).slice(0, 400)}`
    return fail(after && /cursor/i.test(message) ? 'not-found' : 'parse', message)
  }
  const connection = data?.data?.repository?.issues
  if (!Array.isArray(connection?.nodes) || !Number.isSafeInteger(connection.totalCount) || connection.totalCount < 0) {
    return fail('parse', 'GitHub page response is incomplete')
  }
  const nextCursor = connection.pageInfo?.hasNextPage === true ? connection.pageInfo.endCursor : null
  if (connection.pageInfo?.hasNextPage === true && (typeof nextCursor !== 'string' || !nextCursor)) {
    return fail('parse', 'GitHub page response has no next cursor')
  }
  const items = []
  for (const row of connection.nodes) {
    try {
      const issue = normalizeIssue(row)
      items.push({ ...issue, number: Number(row.number || issue.key), state: String(issue.state || '').toUpperCase() })
    } catch { return fail('parse', 'GitHub page has an invalid Issue row') }
  }
  return { ok: true, items, total: connection.totalCount, nextCursor }
}
