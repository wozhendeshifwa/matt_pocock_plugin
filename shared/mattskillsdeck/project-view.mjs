// Host-neutral content description. Hosts own navigation, controls and styling.
import { projectMapLevels } from './project-map-levels.mjs'
const text = value => value == null ? '' : String(value)

function row(item, type) {
  return {
    type,
    number: item.number,
    key: item.key ?? item.number,
    effortId: text(item.effortId),
    title: text(item.title),
    state: type === 'pr' ? prState(item) : text(item.state),
    url: text(item.url),
    labels: Array.isArray(item.labels) ? item.labels.map(label => text(typeof label === 'string' ? label : label?.name)).filter(Boolean) : [],
    labelDetails: Array.isArray(item.labels) ? item.labels.map(label => ({
      name: text(label?.name ?? label), color: text(label?.color),
    })) : [],
    author: text(item.author?.login ?? item.author),
    updatedAt: text(item.updatedAt ?? item.updated_at),
    recommendation: text(item.recommendation),
    draft: item.draft === true,
    dependenciesKnown: item.dependencies?.known === true,
    dependencySummary: item.dependencies?.known === true
      ? (item.dependencies.blockedBy?.length ? `被 ${item.dependencies.blockedBy.map(blocker => `#${blocker.number}`).join('、')} 阻塞` : '')
      : item.dependencies ? '依赖未知' : '',
  }
}

function prState(item) {
  if (item.merged === true || item.mergedAt || item.merged_at) return 'merged'
  if (item.draft === true && String(item.state).toLowerCase() === 'open') return 'draft'
  return text(item.state).toLowerCase()
}

function section(label, body) {
  return { label, body: text(body) }
}

export function projectView(kind, data) {
  if (data.readUnavailable) return { kind, unavailable: text(data.readUnavailable), rows: [], sections: [] }
  if (['board', 'issues', 'map', 'prs'].includes(kind) && data.map === undefined) {
    const type = kind === 'prs' ? 'pr' : kind === 'map' ? 'map' : 'issue'
    return {
      kind,
      rows: (data.prs ?? data.issues ?? []).map(item => row(item, type)),
      sections: [],
      frontierCount: kind === 'board' ? (data.frontier?.length ?? 0) : null,
      page: data.page ?? 1,
      hasMore: data.hasMore === true,
    }
  }
  if (kind === 'issue') {
    const issue = data.issue ?? {}
    const blockedBy = data.dependencies?.blockedBy
    return {
      kind, title: text(issue.title), number: issue.number, state: text(issue.state), url: text(issue.url),
      labels: Array.isArray(issue.labels) ? issue.labels.map(text) : [],
      sections: [section('正文', issue.body), section('阻塞关系',
        data.dependencies?.known === true ? (blockedBy?.length ? blockedBy.map(item => `#${item.number}`).join('、') : '无') : '未知')],
      comments: (data.comments ?? []).map(comment => ({
        author: text(comment.user?.login), body: text(comment.body), url: text(comment.html_url),
        date: text(comment.created_at), association: text(comment.author_association),
      })),
      relations: {
        parent: data.parent ? row(data.parent, data.parent.labels?.includes('wayfinder:map') ? 'map' : 'issue') : null,
        parentKnown: data.parentKnown !== false,
        children: (data.children ?? []).map(item => row(item, item.labels?.includes('wayfinder:map') ? 'map' : 'issue')),
        childrenKnown: data.childrenKnown !== false,
        childrenPage: data.childrenPage ?? 1,
        childrenHasMore: data.childrenHasMore === true,
        childrenCapped: data.childrenCapped === true,
        blockedBy: data.dependencies?.known === true ? (blockedBy ?? []).map(item => row(item, 'issue')) : [],
      },
      rows: [], page: data.page ?? 1, hasMore: data.hasMore === true,
    }
  }
  if (kind === 'map' && data.map) return {
    kind, title: text(data.map.title), number: data.map.number, url: text(data.map.url),
    sections: [section('目标与说明', data.map.body)],
    rows: (data.tickets ?? []).map(item => row(item, 'issue')),
    layers: projectMapLevels(data.tickets ?? []).map(layer => ({ ...layer,
      title: (data.page > 1 || data.hasMore) && layer.number !== '?'
        ? `本页${layer.title}（全图未汇总）` : layer.title,
      tickets: layer.tickets.map(item => row(item, item.labels?.includes('wayfinder:map') ? 'map' : 'issue')) })),
    page: data.page ?? 1, hasMore: data.hasMore === true,
  }
  if (kind === 'pr') {
    const pr = data.pr ?? {}
    return {
      kind, title: text(pr.title), number: pr.number, state: prState(pr), url: text(pr.url),
      sections: [section('说明', pr.body), section('分支', `${text(pr.head)} → ${text(pr.base)}`)],
      rows: [],
    }
  }
  if (kind === 'git') return {
    kind, rows: [], sections: [section('工作区状态', data.status), section('最近提交', data.log)],
    initialized: data.initialized === true, headExists: data.headExists === true,
  }
  if (kind === 'diff') return {
    kind, rows: [], sections: [section('未暂存改动', data.working), section('已暂存改动', data.staged)],
  }
  throw new Error(`Unsupported project view: ${kind}`)
}
