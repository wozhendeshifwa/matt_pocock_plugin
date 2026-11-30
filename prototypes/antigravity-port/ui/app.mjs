import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'

const app = new App({ name: 'MattSkillsDeck', version: '0.1.0' }, {})
const state = document.querySelector('.state')
const title = state.querySelector('strong')
const description = state.querySelector('p')
const nav = document.querySelector('nav')
const content = document.querySelector('.content')
const views = ['board', 'map', 'issues', 'prs', 'git', 'skills', 'settings']
const labels = { board: '看板', map: '地图', issues: 'Issue', prs: 'PR', git: 'Git', skills: '技能', settings: '设置' }
let viewToken = null

function applyHostContext(context) {
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
}

function showError(message) {
  content.textContent = message
}

function display(data, kind) {
  content.replaceChildren()
  if (kind === 'board' || kind === 'issues' || kind === 'map' || kind === 'prs') {
    const rows = data.issues ?? data.prs ?? []
    if (!rows.length) { content.textContent = '没有可显示的条目。'; return }
    for (const row of rows) {
      const button = document.createElement('button')
      button.className = 'item'
      button.textContent = `#${row.number} ${row.title} · ${row.state}`
      button.onclick = () => load(data.prs ? 'pr' : kind === 'map' ? 'map' : 'issue', { number: row.number })
      content.append(button)
    }
    const next = document.createElement('button')
    next.textContent = '下一页'
    next.onclick = () => load(kind, { page: (data.page ?? 1) + 1 })
    content.append(next)
    return
  }
  const pre = document.createElement('pre')
  pre.textContent = JSON.stringify(data, null, 2)
  content.append(pre)
}

async function load(kind, extra = {}) {
  if (!viewToken) return
  showError('加载中…')
  try {
    const response = await app.callServerTool({ name: 'mattskills_read', arguments: { viewToken, kind, ...extra } })
    if (response.isError || response.structuredContent?.status !== 'ok') throw new Error('读取失败，请重新绑定。')
    display(response.structuredContent.data, kind)
  } catch (error) { showError(error.message) }
}

app.ontoolresult = result => {
  viewToken = result.structuredContent?.status === 'bound' ? result._meta?.['com.google.antigravity/view-binding']?.viewToken : null
  nav.hidden = !viewToken
  content.replaceChildren()
  if (!viewToken) {
    title.textContent = '未绑定项目'
    description.textContent = '在当前会话运行插件身份助手，再调用 open_mattskillsdeck；手动打开的视图保持只读未绑定。'
    return
  }
  title.textContent = '已验证项目绑定'
  description.textContent = `${result.structuredContent.binding.projectId} · ${result.structuredContent.binding.workspace}`
  load('board')
}
app.onhostcontextchanged = applyHostContext
for (const kind of views) {
  const button = document.createElement('button')
  button.textContent = labels[kind]
  button.onclick = () => load(kind)
  nav.append(button)
}
app.connect().then(() => applyHostContext(app.getHostContext())).catch(() => {
  title.textContent = '连接失败'
  description.textContent = '侧栏连接失败，请重新打开。'
})
