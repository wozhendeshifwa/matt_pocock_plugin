import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'
import { issueActionRequest } from '../../../shared/mattskillsdeck/issue-actions.mjs'
import { mountPromptComposer } from './prompt-composer.mjs'
import { readSendBinding, sameBinding } from './prompt-send.mjs'
import { mountWritePanel } from './write-panel.mjs'
import { renderManagement } from './management.mjs'
import { localizeDocument, resolveLocale, setLocale } from './locale.mjs'

const app = new App({ name: 'MattSkillsDeck', version: '0.1.1' }, {})
const state = document.querySelector('.state')
const title = state.querySelector('strong')
const description = state.querySelector('p')
const nav = document.querySelector('nav')
const filters = document.querySelector('.filters')
const content = document.querySelector('.content')
const publicSection = document.querySelector('.public')
const views = ['board', 'map', 'issues', 'prs', 'git', 'diff', 'skills', 'settings', 'diagnostics']
const labels = { board: '看板', map: '地图', issues: 'Issue', prs: 'PR', git: 'Git', diff: 'Diff', skills: '技能', settings: '设置', diagnostics: '诊断' }
let viewToken = null
let epoch = 0
let readSequence = 0
let listState = null
let hostBinding = null
let manualLocale = false
let hostLocale = 'zh'
let currentManagement = null
const language = document.querySelector('.language-choice')
language.onchange = () => {
  manualLocale = true
  setLocale(language.value)
  if (currentManagement) renderManagement(content, currentManagement.kind, currentManagement.data)
  localizeDocument()
}
let localizeQueued = false
new MutationObserver(() => {
  if (localizeQueued) return
  localizeQueued = true
  queueMicrotask(() => { localizeQueued = false; localizeDocument() })
}).observe(document.body, { childList: true, characterData: true, subtree: true })
localizeDocument()
const writePanel = mountWritePanel({ app, nextToken: randomToken, refresh: load })
const composer = mountPromptComposer({
  app,
  verifyBinding: verifySendBinding,
  onUnverified(origin) {
    if (sameBinding(origin, hostBinding)) unbound('发送目标的绑定无法验证。请重新绑定当前会话。')
  },
  onNewConversation(origin) {
    if (sameBinding(origin, hostBinding)) unbound('新会话需要单独运行身份助手并打开面板。')
  },
})

async function verifySendBinding() {
  const token = viewToken
  const currentEpoch = epoch
  if (!token) return null
  // This read requires a new host-side hook claim. The cached view token is only the proposed scope.
  const binding = await readSendBinding(app, token, randomToken())
  return currentEpoch === epoch && token === viewToken ? binding : null
}

function applyHostContext(context) {
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
  hostLocale = resolveLocale(context?.locale)
  if (!manualLocale) {
    language.value = hostLocale
    setLocale(hostLocale)
  }
}

function unbound(message = '在当前会话运行插件身份助手，再调用 open_mattskillsdeck；手动打开的视图保持未绑定。') {
  const oldToken = viewToken
  viewToken = null
  hostBinding = null
  composer.setBinding(null)
  writePanel.setView(null)
  epoch++
  listState = null
  nav.hidden = true
  filters.hidden = true
  publicSection.hidden = false
  title.textContent = '未绑定项目'
  description.textContent = message
  content.replaceChildren()
  if (oldToken) app.callServerTool({ name: 'mattskills_revoke', arguments: { viewToken: oldToken } }).catch(() => {})
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function showError(message) { content.textContent = message }

function filtersFromForm() {
  return { state: document.querySelector('.state-filter').value, label: document.querySelector('.label-filter').value.trim() }
}

function display(data, kind) {
  content.replaceChildren()
  currentManagement = ['skills', 'settings', 'diagnostics'].includes(kind) ? { kind, data } : null
  if (currentManagement) {
    renderManagement(content, kind, data)
    return
  }
  if (data.readUnavailable) {
    content.textContent = data.readUnavailable
    return
  }
  if (['board', 'issues', 'map', 'prs'].includes(kind) && data.map === undefined) {
    const rows = data.issues ?? data.prs ?? []
    if (!rows.length) content.append('本页没有可显示的条目。')
    if (kind === 'board') {
      const summary = document.createElement('p')
      summary.textContent = `本页可执行：${data.frontier?.length ?? 0}；依赖未知的条目不计入可执行。`
      content.append(summary)
    }
    for (const row of rows) {
      const button = document.createElement('button')
      button.className = 'item'
      button.textContent = `#${row.number} ${row.title} · ${row.state}${row.recommendation ? ` · ${row.recommendation}` : ''}`
      button.onclick = () => load(data.prs ? 'pr' : kind === 'map' ? 'map' : 'issue', { number: row.number })
      content.append(button)
    }
    if (data.hasMore) {
      const next = document.createElement('button')
      next.textContent = '下一页'
      next.onclick = () => load(kind, { ...(listState?.extra ?? {}), page: (data.page ?? 1) + 1 })
      content.append(next)
    }
    return
  }
  if (listState) {
    const back = document.createElement('button')
    back.textContent = '返回列表'
    back.onclick = () => load(listState.kind, listState.extra)
    content.append(back)
  }
  const issue = kind === 'issue' ? data.issue : data.map && { ...data.map, labels: ['wayfinder:map'] }
  if (issue?.title && issue.url) {
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.textContent = '编辑建议提示词'
    edit.onclick = () => composer.open({
      key: issue.url,
      label: issue.title,
      prompt: issueActionRequest(issue, issue.url).text,
    })
    content.append(edit)
  }
  const pre = document.createElement('pre')
  pre.textContent = JSON.stringify(data, null, 2)
  content.append(pre)
  if (kind === 'map' && data.map && Array.isArray(data.tickets)) {
    for (const ticket of data.tickets) {
      const button = document.createElement('button')
      button.className = 'item'
      button.textContent = `#${ticket.number} ${ticket.title}`
      button.onclick = () => load('issue', { number: ticket.number })
      content.append(button)
    }
  }
  if (data.hasMore && ((kind === 'map' && data.map) || kind === 'issue')) {
    const next = document.createElement('button')
    next.textContent = kind === 'issue' ? '下一页评论' : '下一页子票'
    next.onclick = () => load(kind, { number: kind === 'issue' ? data.issue.number : data.map.number, page: (data.page ?? 1) + 1 })
    content.append(next)
  }
}

async function load(kind, extra = {}) {
  if (!viewToken) return false
  composer.cancelPreview()
  const token = viewToken
  const currentEpoch = epoch
  const requestSequence = ++readSequence
  const scope = { ...hostBinding, viewToken: token }
  writePanel.setView(scope)
  const listing = ['board', 'issues', 'map', 'prs'].includes(kind) && extra.number === undefined
  if (listing) listState = { kind, extra: { ...extra } }
  filters.hidden = !['board', 'issues', 'map'].includes(kind)
  showError('加载中…')
  try {
    const response = await app.callServerTool({ name: 'mattskills_read', arguments: { viewToken: token, requestToken: randomToken(), kind, ...extra } })
    if (currentEpoch !== epoch || token !== viewToken || requestSequence !== readSequence) return false
    if (response.isError || response.structuredContent?.status !== 'ok') throw new Error('读取失败，请重新绑定。')
    const data = response.structuredContent.data
    if (kind === 'settings' && !manualLocale && data.locale !== 'auto') {
      language.value = resolveLocale(data.locale)
      setLocale(data.locale)
    }
    display(data, kind)
    writePanel.setView(scope, kind, extra, data)
    return true
  } catch (error) {
    if (currentEpoch !== epoch || requestSequence !== readSequence) return false
    unbound('项目读取未能重新验证当前会话；请重新绑定。')
    showError(error.message)
    return false
  }
}

app.ontoolinput = () => unbound('正在核对项目绑定…')
app.ontoolresult = result => {
  unbound()
  const token = result.structuredContent?.status === 'bound' ? result._meta?.['com.google.antigravity/view-binding']?.viewToken : null
  const binding = result.structuredContent?.binding
  if (!token || !sameBinding(binding, binding)) return
  viewToken = token
  hostBinding = binding
  composer.setBinding(binding)
  epoch++
  nav.hidden = false
  publicSection.hidden = true
  title.textContent = '已验证项目绑定'
  description.textContent = `${result.structuredContent.binding.projectId} · ${result.structuredContent.binding.workspace}`
  load('board', filtersFromForm())
}
app.onhostcontextchanged = context => {
  applyHostContext(context)
  if (viewToken) unbound('宿主上下文已改变。为避免跨会话读取，请在当前会话重新绑定。')
}
app.ontoolcancelled = () => unbound('宿主取消了工具调用，请重新绑定。')
for (const kind of views) {
  const button = document.createElement('button')
  button.textContent = labels[kind]
  button.onclick = () => load(kind, ['board', 'issues', 'map'].includes(kind) ? filtersFromForm() : {})
  nav.append(button)
}
document.querySelector('.apply-filter').onclick = () => load(listState?.kind && ['board', 'issues', 'map'].includes(listState.kind) ? listState.kind : 'board', filtersFromForm())
document.querySelector('.choose-project').onclick = () => {
  const choice = document.querySelector('.project-choice').value.trim()
  document.querySelector('.chosen-project').textContent = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(choice)
    ? `显示目标：${choice}。仍未绑定会话，项目数据不可读取。` : '请输入 owner/repo 格式。'
}
app.connect().then(() => applyHostContext(app.getHostContext())).catch(() => {
  unbound('侧栏连接失败，请重新打开。')
})
