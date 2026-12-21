const PANEL_SIZE = 50

// The tracker exposes an array. The shared detail panel renders nodes and
// requests another 50 using the count already displayed as its cursor.
export function firstCommentPage(raw, nodes) {
  if (!Array.isArray(raw) || raw.some(row => typeof row?.body !== 'string')) {
    throw new Error('GitHub issue comments are missing or incomplete')
  }
  // The CLI list can be capped. For a full page, get the authoritative
  // first page and its Link header before offering continuation.
  if (raw.length >= PANEL_SIZE) return null
  return { nodes, pageInfo: { hasNextPage: false, endCursor: null } }
}

export function commentWindow(payload) {
  if (Object.hasOwn(payload, 'after')) {
    const cursor = payload.after ?? ''
    const offset = Number(cursor)
    if (typeof cursor !== 'string' || !/^(?:[1-9]\d*)?$/.test(cursor) || !Number.isSafeInteger(offset) || offset % PANEL_SIZE !== 0) {
      throw new Error('invalid comment cursor')
    }
    return { page: offset / PANEL_SIZE + 1, pageSize: PANEL_SIZE }
  }
  // Preserve the original page-based RPC for callers outside the panel.
  const page = Number(payload.page ?? 1)
  const pageSize = Number(payload.pageSize ?? 20)
  if (!Number.isSafeInteger(page) || page <= 0) throw new Error('comment page is required')
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100 || !Number.isSafeInteger(page * pageSize)) {
    throw new Error('comment page size is invalid')
  }
  return { page, pageSize }
}

export function parseCommentPage(response, { page, pageSize }, normalize) {
  const boundary = response.search(/\r?\n\r?\n/)
  if (boundary < 0 || !/^HTTP\/[\d.]+ 200\b/.test(response)) throw new Error('invalid comment response')
  const headers = response.slice(0, boundary)
  const hasNextPage = /^Link:[^\r\n]*;\s*rel="next"/im.test(headers)
  const rows = JSON.parse(response.slice(boundary))
  if (!Array.isArray(rows) || rows.length > pageSize || (hasNextPage && rows.length !== pageSize)
    || rows.some(row => typeof row?.body !== 'string' || !row.created_at)) {
    throw new Error('incomplete comment page')
  }
  // Fetch exactly pageSize. Asking for one extra shifts the start of every
  // following REST page and drops a comment at each page boundary.
  return { nodes: normalize(rows), pageInfo: { hasNextPage, endCursor: hasNextPage ? String(page * pageSize) : null } }
}
