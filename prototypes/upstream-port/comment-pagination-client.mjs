// Operate on the pinned client's detail and pagination handlers only. A
// response must never append to, reset, or re-cache a different ticket.
function guardResponses(source, start, end, setup) {
  const left = source.indexOf(start)
  const right = source.indexOf(end, left + start.length)
  if (left < 0 || right < 0 || source.lastIndexOf(start) !== left) {
    throw new Error('Upstream issue reader boundary changed: ' + start)
  }
  let body = source.slice(left + start.length, right)
  for (const handler of ['.then(function (res) {', '.catch(function (e) {']) {
    if (body.split(handler).length !== 2) throw new Error('Unexpected issue response handler: ' + start)
    body = body.replace(handler, handler + `
        if (st.msdDetailRequest !== request || st.cwd !== request.cwd) {
          return { ok: false, error: { kind: 'stale', message: '详情已切换' } }
        }`)
  }
  return source.slice(0, left) + start + setup + body + source.slice(right)
}

export function adaptCommentPagination(source) {
  for (const [before, after] of [
    ['commentsNodes.slice(0,50).map(', 'commentsNodes.map('],
    ['Math.min(50, commentsNodes.length)', 'commentsNodes.length'],
  ]) {
    if (source.split(before).length !== 2) throw new Error('Upstream comment renderer boundary changed: ' + before);
    source = source.replace(before, after);
  }
  // Invalidate pending pages even on a cache hit or a forced reload of
  // the same number. Failure/retry state also belongs to just this detail.
  source = guardResponses(source,
    'const fetchIssueDetail = function (st, n, opts) {', 'const clearIssueDetailCache =', `
      const request = { cwd: st.cwd }
      st.msdDetailRequest = request
      st.issueCommentsMoreLoading = false
      st.issueCommentsFailCount = 0`)
  return guardResponses(source,
    'const fetchIssueComments = function (st, n, after, opts) {', 'const submitIssueComment =', `
      const request = st.msdDetailRequest
      if (!request || !st.issueDetail || st.issueDetail.number !== Number(n)) {
        return Promise.resolve({ ok: false, error: { kind: 'stale', message: '详情已切换' } })
      }`)
}
