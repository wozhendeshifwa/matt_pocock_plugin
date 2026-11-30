import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'

const app = new App({ name: 'MattSkillsDeck', version: '0.1.0' }, {})

function applyHostContext(context) {
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
}

app.onhostcontextchanged = applyHostContext
app.connect().then(() => applyHostContext(app.getHostContext())).catch(() => {
  document.querySelector('.state p').textContent = '侧栏连接失败，请重新打开。'
})
