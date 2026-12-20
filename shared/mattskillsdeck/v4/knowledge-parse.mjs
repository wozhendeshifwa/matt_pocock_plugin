import { createHash } from 'node:crypto'
import { posix } from 'node:path'

const key = text => text.normalize('NFC').toLowerCase().trim()
const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 20)
const link = /\[([^\]\n]{1,256})\]\(([^)\n]{1,512})\)/g
const plain = text => text.replace(link, '$1').replace(/\*\*|__|`/g, '').trim()
const aliases = text => plain(text).split(/[、,，;；]/).map(part => part.trim()).filter(Boolean)
const heading = /^(#{1,6})\s+(.+)$/

// Ignore examples when interpreting metadata or references. Retain source line
// numbers, and keep the complete, original ADR available for reading as text.
function lines(text) {
  let fence = '', comment = false
  return text.split(/\r\n?|\n/).map(raw => {
    const line = raw.trim()
    if (fence) {
      if (line.startsWith(fence) && /^(?:`+|~+)$/.test(line)) fence = ''
      return ''
    }
    if (comment || line.startsWith('<!--')) {
      comment = !line.includes('-->')
      return ''
    }
    fence = line.match(/^(`{3,}|~{3,})/)?.[0] ?? ''
    return fence ? '' : line
  })
}

function termStart(line, next, inDefinition) {
  const value = line.replace(/^(?:[-*+]|\d+\.)\s+/, '')
  const bold = value.match(/^(\*\*|__|`)(.{1,128}?)\1(.*)$/)
  if (bold) {
    const rest = bold[3].trim()
    if (!rest || /^[:：—–-]/.test(rest) || /[:：]$/.test(bold[2])) {
      return [bold[2].replace(/[:：]$/, ''), rest.replace(/^[:：—–-]\s*/, ''), true]
    }
  }
  if (next && /^[:：]\s*\S/.test(next) && value.length <= 128) return [value, '', true]
  // In a marked entry an ordinary colon is prose ("例如：…"). An explicit
  // marker, list item or paragraph break can introduce the next entry.
  if (inDefinition && line === value) return
  const pair = value.match(/^([^:：|]{1,128}?)(?:[:：](?!\/\/)|\s+[—–-]\s+)(.*)$/)
  if (pair && (line !== value || !/[。！？]/.test(pair[1]))) return pair.slice(1)
}

function glossary({ file, text }, warnings, limit) {
  const source = lines(text), terms = [], names = new Map()
  let current, columns
  const overflow = '术语过多，仅加载前 ' + limit + ' 条。'
  function finish() {
    if (!current) return
    const { name, parts, avoid, line } = current
    current = undefined
    const definition = parts.join('\n').trim()
    if (!name || !definition) return
    if (terms.length >= limit) {
      warnings.push(overflow)
      return
    }
    if (name.length > 128) {
      if (!warnings.includes('已跳过名称过长的术语。')) warnings.push('已跳过名称过长的术语。')
      return
    }
    const identity = key(name)
    const index = names.get(identity) ?? 0
    names.set(identity, index + 1)
    const id = 'term-' + hash(identity + '\0' + index)
    terms.push({ id, name, definition, avoid, file, line, related: [] })
  }
  for (const [i, raw] of source.entries()) {
    if (!raw) continue
    if (terms.length >= limit) {
      warnings.push(overflow)
      break
    }
    const line = i + 1
    if (raw.includes('|')) {
      const cells = raw.replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
      const headings = cells.map(cell => key(plain(cell)))
      const name = headings.findIndex(cell => /^(术语|词条|名称|term|name)$/.test(cell))
      const definition = headings.findIndex(cell => /^(定义|含义|描述|释义|definition|meaning|description)$/.test(cell))
      if (name >= 0 && definition >= 0) {
        finish()
        columns = { name, definition, avoid: headings.findIndex(cell => /^(avoid|避免|禁用词|避免使用)$/.test(cell)) }
        continue
      }
      if (columns) {
        if (!cells.every(cell => /^:?-+:?$/.test(cell))) {
          current = { name: plain(cells[columns.name] ?? ''), parts: [cells[columns.definition] ?? ''],
            avoid: aliases(cells[columns.avoid] ?? ''), line }
          finish()
        }
        continue
      }
    }
    columns = undefined
    const title = raw.match(heading)
    if (title) {
      finish()
      if (title[1].length > 1 && !/^(language|glossary|terms|terminology|术语表|术语|术语定义|领域术语)$/i.test(title[2])) {
        current = { name: plain(title[2]), parts: [], avoid: [], line, marked: true }
      }
      continue
    }
    const avoid = raw.match(/^(?:[-*+]\s+)?[*_]{0,2}(?:avoid|避免(?:使用)?|禁用词|不要使用)[*_]{0,2}\s*[:：][*_]{0,2}\s*(.*)$/i)
    if (avoid) {
      current?.avoid.push(...aliases(avoid[1]))
      continue
    }
    if (current && /^(?:定义|释义|definition)\s*[:：]/i.test(raw)) {
      current.parts.push(raw.replace(/^[^:：]+[:：]\s*/, ''))
      continue
    }
    const example = /^(?:例如|示例|举例|例子|examples?|e\.g\.)\s*[:：]/i.test(raw)
    const pair = termStart(raw, source[i + 1], current && (example || current.marked && source[i - 1]))
    if (pair) {
      finish()
      const [name, definition, marked] = pair
      current = { name: plain(name), parts: [definition.trim()], avoid: [], line, marked }
    } else if (current) current.parts.push(raw.replace(/^[:：]\s*/, ''))
  }
  finish()
  return terms
}

const states = [
  ['superseded', /^(?:superseded|replaced|已?被.{0,180}(?:取代|替代|替换)|已(?:取代|替代|替换))/i],
  ['deprecated', /^(?:deprecated|obsolete|retired|withdrawn|已?弃用|已?废弃|已?作废|已?失效)/i],
  ['rejected', /^(?:rejected|declined|未采纳|已?拒绝|已?否决)/i],
  ['proposed', /^(?:proposed|pending|draft|suggested|提议中?|提案|草案|待定|待采纳|待审核|拟议)/i],
  ['accepted', /^(?:accepted|approved|adopted|已?采纳|已?接受|已?批准|已?通过|生效)/i],
]

function stateToken(value) {
  const text = value.trim().replace(/^["'_[（(【\s]+/, '').replace(/^(?:(?:now|subsequently)\s+|现(?:在)?|当前)/i, '')
  for (const [name, pattern] of states) {
    const match = pattern.exec(text)
    if (!match) continue
    const rest = text.slice(match[0].length).trimStart()
    if (!rest || /^[,.!。！:：，;；(（【)\]）】"'_—-]|^(?:on|by|since|as of)\b|^\d{4}[-/.年]/i.test(rest)) return name
  }
  return 'unknown'
}

function resolvedStatus(declared) {
  if (declared.has('superseded')) return 'superseded'
  if (declared.has('deprecated')) return 'deprecated'
  return declared.size === 1 ? [...declared][0] : 'unknown'
}

// Only interpret qualifiers in the declaration itself. An older requirement
// described after the opening sentence may have a different status.
function statusOf(value) {
  const first = stateToken(value)
  if (first === 'unknown') return first
  const results = new Set([first])
  const sentence = value.slice(0, 512).split(/[。.!！?？]/, 1)[0]
  for (const part of sentence.split(/[,，;；(（【—]/).slice(1)) {
    const qualifier = stateToken(part)
    if (qualifier !== 'unknown') results.add(qualifier)
  }
  return resolvedStatus(results)
}

function dateOf(text) {
  const match = text.match(/(?:^|\D)(\d{4})[-/.年](\d\d?)[-/.月](\d\d?)(?!\d)/)
  if (!match) return ''
  const date = match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0')
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) ? date : ''
}

const history = /^(历史|原始记录|旧版|变更记录|更新记录|history\b|historical\b|changelog\b|change log\b|previous\b)/i
const statusLabel = /^(?:状态|决策状态|status)(?:\s*[:：])?$/i
const dateLabel = /^(?:日期|决策日期|date)(?:\s*[:：])?$/i
const why = /^(?:理由|决策理由|原因|动机|为什么|依据|rationale|why|motivation|reason(?:s)?|justification)(?:$|[:：])/i
const context = /^(?:背景|上下文|问题|决策|决定|方案|context|decision|drivers|problem)(?:$|[:：])/i

function decision({ file, text }) {
  const source = lines(text)
  const stem = posix.basename(file).slice(0, -3)
  const index = source.findIndex(line => /^#\s+/.test(line))
  const declared = source.find(line => /^title\s*:/i.test(line))
  const title = plain(index >= 0 ? source[index].slice(1) : declared?.replace(/^title\s*:\s*/i, '') || stem)
  const number = /^(?:adr[- _#]*)?(\d{1,12})(?!\d)/i.exec(stem)?.[1]
    ?? /^(?:adr[- _#]*)?(\d{1,12})(?!\d)/i.exec(title)?.[1] ?? ''
  const declarations = new Set()
  let date = '', section = '', intro = true, end = source.length
  let summary = '', priority = 0
  for (const [i, raw] of source.entries()) {
    if (!raw || raw === '---' || i === index) continue
    const header = raw.match(heading)
    const value = plain(header?.[2] ?? raw).replace(/^(?:[-*+>]\s+|_+)/, '').replace(/_+(?=[:：])/, '')
    if (history.test(value) && (header || /[:：]/.test(value))) {
      end = i
      break
    }
    if (header) {
      section = value
      intro = false
    }
    const label = value.match(/^(?:状态|决策状态|status)\s*[:：]\s*(.+)$/i)
    const dateLine = value.match(/^(?:日期|决策日期|date)\s*[:：]\s*(.+)$/i)
    if (statusLabel.test(value) || dateLabel.test(value)) {
      section = value
      continue
    }
    const metadata = statusLabel.test(section) || dateLabel.test(section)
    const replacement = /^(?:superseded|replaced)\s+by\b/i.test(value)
    if (intro || metadata || ((!section || header) && (label || dateLine || replacement))) {
      const candidate = statusOf(label?.[1] ?? value)
      if (label || dateLine || metadata
        || candidate !== 'unknown' || /^\d{4}[-/.年]\d/.test(value)) {
        if (!dateLine && !dateLabel.test(section) && (label || statusLabel.test(section) || candidate !== 'unknown')) {
          declarations.add(candidate)
        }
        date ||= dateOf(value)
        if (metadata || header) section = ''
        if (!summary && candidate !== 'unknown') {
          summary = value.replace(/^[^。.!！]{1,120}[。.!！]\s*/, '')
        }
        continue
      }
    }
    if (header || /^(?:title|authors?|deciders?|supersedes|replaces|取代|替代)\s*[:：]/i.test(value)) continue
    intro = false
    const rank = why.test(section) || why.test(value) ? 3 : context.test(section) ? 2 : 1
    if (priority < rank) {
      priority = rank
      summary = value.replace(/^(?:理由|决策理由|原因|rationale|why|reasons?)\s*[:：]\s*/i, '')
    }
  }
  const status = resolvedStatus(declarations)
  const id = 'adr-' + hash(file)
  const adr = { id, number, title, status, date, summary: summary.slice(0, 360), body: text, file,
    line: index + 1 || 1, related: [] }
  return { adr, evidence: source.slice(0, end).join('\n') }
}

// Resolve only to already-read nodes. An untrusted link never becomes an I/O
// request. Explicit links have priority over plain references in dense graphs.
function uniqueBy(items, makeKey) {
  const map = new Map()
  for (const item of items) {
    const name = makeKey(item)
    if (name) map.set(name, map.has(name) ? null : item)
  }
  return map
}

// Bounded longest match without compiling user-controlled vocabulary into a
// giant expression. "Worker brief" wins over "Worker", never "WorkerBee".
function termMatcher(names) {
  const root = new Map()
  const latin = char => char && /[a-z0-9_]/.test(char)
  for (const [name, item] of names) {
    if (!item || name.length < 2 || name.length > 128) continue
    let node = root
    for (let i = 0; i < name.length; i++) {
      const char = name[i]
      if (!node.has(char)) node.set(char, new Map())
      node = node.get(char)
    }
    node.set(null, item)
  }
  return function* matches(text) {
    for (let i = 0; i < text.length; i++) {
      if (latin(text[i]) && latin(text[i - 1])) continue
      let node = root, term, end
      for (let j = i; (node = node.get(text[j])); j++) {
        if (node.has(null) && !(latin(text[j]) && latin(text[j + 1]))) {
          term = node.get(null)
          end = j
        }
      }
      if (term) {
        yield term
        i = end
      }
    }
  }
}

function associate(terms, decisions, warnings) {
  const adrs = decisions.map(({ adr }) => adr)
  const files = new Map(adrs.map(adr => [adr.file, adr]))
  const byNumber = uniqueBy(adrs, adr => adr.number.replace(/^0+(?=\d)/, ''))
  const names = uniqueBy(terms, term => key(term.name))
  const anchors = uniqueBy(terms, term => key(term.name).replace(/\s+/g, '-'))
  let capped = false
  function connect(from, to) {
    if (!to || to === from || from.related.includes(to.id)) return
    if (from.related.length >= 64 || to.related.length >= 64) {
      capped = true
      return
    }
    from.related.push(to.id)
    to.related.push(from.id)
  }
  const entries = [
    ...terms.map(term => [term, term.definition]),
    ...decisions.map(({ adr, evidence }) => [adr, evidence]),
  ]
  for (const [item, text] of entries) {
    for (const [, label, target] of text.matchAll(link)) {
      let path
      try { path = decodeURIComponent(target) } catch { continue }
      if (/^\/|[:\\?\x00-\x1f]/.test(path)) continue
      const [file, anchor] = path.split('#')
      const resolved = file ? posix.join(posix.dirname(item.file), file) : item.file
      if (/^glossary\.md$/i.test(resolved)) {
        connect(item, anchors.get(key(anchor ?? '')) ?? names.get(key(label)))
      } else connect(item, files.get(resolved))
    }
  }
  const matches = termMatcher(names)
  for (const [item, text] of entries) {
    const body = key(plain(text))
    for (const match of body.matchAll(/\badr[- #_]*0*(\d{1,12})(?!\d)/g)) {
      connect(item, byNumber.get(match[1]))
    }
    if (!names.size) continue
    for (const term of matches(body)) {
      connect(item, term)
      if (item.related.length >= 64 && capped) break
    }
  }
  if (capped) warnings.push('关联较多，每项最多展示 64 个关联。')
}

export function parseKnowledge(files, warnings, termLimit) {
  const terms = [], decisions = []
  for (const source of files) {
    if (source.file.startsWith('docs/adr/')) decisions.push(decision(source))
    else terms.push(...glossary(source, warnings, termLimit))
  }
  associate(terms, decisions, warnings)
  return { terms, adrs: decisions.map(({ adr }) => adr) }
}
