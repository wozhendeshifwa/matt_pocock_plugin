import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bind, claimAppRead, claimAppWrite, consumeReadClaim, dataRoot, revoke } from './binding-store.mjs'
import { readProject } from './project-read.mjs'
import { confirmWrite, defaultRun, previewWrite, reconcileWrite } from './write-service.mjs'

const html = await readFile(new URL('../ui/panel.html', import.meta.url), 'utf8')
const revision = createHash('sha256').update(html).digest('hex').slice(0, 16)
const uri = `ui://mattskillsdeck/panel-${revision}.html`
const mimeType = 'text/html;profile=mcp-app'

const openTool = {
  name: 'open_mattskillsdeck', title: 'MattSkillsDeck',
  description: 'Open the MattSkillsDeck panel. Run the bundled identity-helper in the owning conversation and pass its one-time bridgeToken to bind project reads. Without it the panel is unbound.',
  inputSchema: { type: 'object', properties: { bridgeToken: { type: 'string' } }, additionalProperties: false },
  annotations: { readOnlyHint: true },
  _meta: { ui: { resourceUri: uri }, 'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'MattSkillsDeck' }] } },
}
const readTool = {
  name: 'mattskills_read', title: 'Read MattSkillsDeck project',
  description: 'Read the verified project bound to this panel. Requires the view token from the opener.',
  inputSchema: { type: 'object', required: ['viewToken', 'requestToken', 'kind'], properties: {
    viewToken: { type: 'string' }, requestToken: { type: 'string' }, kind: { type: 'string', enum: ['binding', 'board', 'map', 'issues', 'issue', 'prs', 'pr', 'git', 'diff', 'skills', 'settings', 'diagnostics'] },
    page: { type: 'integer', minimum: 1, maximum: 100 }, number: { type: 'integer', minimum: 1 }, state: { type: 'string', enum: ['all', 'open', 'closed'] }, label: { type: 'string' },
  }, additionalProperties: false },
  annotations: { readOnlyHint: true },
  _meta: { ui: { visibility: ['app'] } },
}
const appReadTool = {
  ...readTool,
  name: 'mattskills_app_read',
  description: 'Read the project bound by a verified opener from its MCP App. The view expires and each request token is single use.',
  inputSchema: { ...readTool.inputSchema, properties: {
    ...readTool.inputSchema.properties,
    kind: { type: 'string', enum: readTool.inputSchema.properties.kind.enum.filter(kind => kind !== 'binding') },
  } },
}
const appReadKeys = new Set(['viewToken', 'requestToken', 'kind', 'page', 'number', 'state', 'label'])
const appSendBindingTool = {
  name: 'mattskills_app_send_binding', title: 'Verify MattSkillsDeck send binding',
  description: 'Revalidate the opener-bound view immediately before an MCP App sends a message.',
  inputSchema: { type: 'object', required: ['viewToken', 'requestToken'], properties: {
    viewToken: { type: 'string' }, requestToken: { type: 'string' },
  }, additionalProperties: false },
  annotations: { readOnlyHint: true },
  _meta: { ui: { visibility: ['app'] } },
}
const revokeTool = { name: 'mattskills_revoke', title: 'Revoke MattSkillsDeck view',
  inputSchema: { type: 'object', required: ['viewToken'], properties: { viewToken: { type: 'string' } }, additionalProperties: false },
  _meta: { ui: { visibility: ['app'] } },
}
const previewTool = { name: 'mattskills_write_preview', title: 'Preview MattSkillsDeck write',
  inputSchema: { type: 'object', required: ['viewToken', 'requestToken', 'request'], properties: {
    viewToken: { type: 'string' }, requestToken: { type: 'string' }, request: { type: 'object' },
  }, additionalProperties: false }, annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
}
const confirmTool = { name: 'mattskills_write_confirm', title: 'Confirm MattSkillsDeck write once',
  inputSchema: { type: 'object', required: ['viewToken', 'requestToken', 'confirmationToken', 'planHash'], properties: {
    viewToken: { type: 'string' }, requestToken: { type: 'string' }, confirmationToken: { type: 'string' }, planHash: { type: 'string' },
  }, additionalProperties: false }, _meta: { ui: { visibility: ['app'] } },
}
const reconcileTool = { name: 'mattskills_write_reconcile', title: 'Read back uncertain MattSkillsDeck write',
  inputSchema: { type: 'object', required: ['viewToken', 'requestToken', 'operationId'], properties: {
    viewToken: { type: 'string' }, requestToken: { type: 'string' }, operationId: { type: 'string' },
    observedUrl: { type: 'string' },
  }, additionalProperties: false },
  annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
}
const appWriteNames = {
  mattskills_app_write_preview: 'mattskills_write_preview',
  mattskills_app_write_confirm: 'mattskills_write_confirm',
  mattskills_app_write_reconcile: 'mattskills_write_reconcile',
}
const appWriteTools = [previewTool, confirmTool, reconcileTool].map(tool => ({
  ...tool, name: tool.name.replace('mattskills_write_', 'mattskills_app_write_'),
  description: 'MCP App only: require a verified, scoped view and a fresh one-use request token.',
}))
const appWriteKeys = {
  mattskills_app_write_preview: new Set(['viewToken', 'requestToken', 'request']),
  mattskills_app_write_confirm: new Set(['viewToken', 'requestToken', 'confirmationToken', 'planHash']),
  mattskills_app_write_reconcile: new Set(['viewToken', 'requestToken', 'operationId', 'observedUrl']),
}

export async function handle(request, { root = null, reader = readProject, runner = defaultRun } = {}) {
  switch (request.method) {
    case 'initialize': return { protocolVersion: request.params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'mattskills-antigravity', version: '0.1.1' } }
    case 'ping': return {}
    case 'tools/list': return { tools: [openTool, readTool, appReadTool, appSendBindingTool, ...appWriteTools, previewTool, confirmTool, reconcileTool, revokeTool] }
    case 'resources/list': return { resources: [{ uri, name: 'MattSkillsDeck', mimeType }] }
    case 'resources/templates/list': return { resourceTemplates: [] }
    case 'resources/read':
      if (request.params?.uri !== uri) throw new Error('Unknown panel resource')
      return { contents: [{ uri, mimeType, text: html }] }
    case 'tools/call': {
      const name = request.params?.name
      const args = request.params?.arguments ?? {}
      if (name === 'open_mattskillsdeck') {
        if (!args.bridgeToken) return { content: [{ type: 'text', text: 'MattSkillsDeck 已打开。未绑定项目。' }], structuredContent: { status: 'unbound' } }
        try {
          const binding = await bind({ root: root ?? dataRoot(), token: args.bridgeToken })
          const { viewToken, ...publicBinding } = binding
          return { content: [{ type: 'text', text: 'MattSkillsDeck 已打开，项目绑定已验证。' }],
            structuredContent: { status: 'bound', binding: publicBinding },
            _meta: { 'com.google.antigravity/view-binding': { viewToken } } }
        } catch {
          return { content: [{ type: 'text', text: 'MattSkillsDeck 已打开；项目绑定未通过验证。' }], structuredContent: { status: 'unbound' } }
        }
      }
      if (name === 'mattskills_read') {
        const storeRoot = root ?? dataRoot()
        const view = await consumeReadClaim({ root: storeRoot, viewToken: args.viewToken, requestToken: args.requestToken })
        const result = await reader(view, args, { pluginDataRoot: storeRoot })
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { status: 'ok', data: result } }
      }
      if (name === 'mattskills_app_read') {
        if (!args || typeof args !== 'object' || Array.isArray(args) ||
            Object.keys(args).some(key => !appReadKeys.has(key)) ||
            !appReadTool.inputSchema.properties.kind.enum.includes(args.kind)) throw new Error('Invalid app read argument or scope')
        const storeRoot = root ?? dataRoot()
        await claimAppRead({ root: storeRoot, viewToken: args.viewToken, requestToken: args.requestToken })
        const view = await consumeReadClaim({ root: storeRoot, viewToken: args.viewToken, requestToken: args.requestToken, source: 'bound-view' })
        try {
          const result = await reader(view, args, { pluginDataRoot: storeRoot })
          return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { status: 'ok', data: result } }
        } catch {
          // The view was already verified. A page backend failure must not revoke unrelated pages.
          return { content: [{ type: 'text', text: '当前页面读取失败；其他页面仍可查看。' }],
            structuredContent: { status: 'unavailable' } }
        }
      }
      if (name === 'mattskills_app_send_binding') {
        if (!args || typeof args !== 'object' || Array.isArray(args) ||
            Object.keys(args).some(key => !appSendBindingTool.inputSchema.properties[key]) ||
            !args.viewToken || !args.requestToken) throw new Error('Invalid app send binding argument')
        const storeRoot = root ?? dataRoot()
        await claimAppRead({ root: storeRoot, viewToken: args.viewToken, requestToken: args.requestToken })
        const view = await consumeReadClaim({ root: storeRoot, viewToken: args.viewToken,
          requestToken: args.requestToken, source: 'bound-view' })
        const binding = { conversationId: view.conversationId, projectId: view.projectId, workspace: view.workspace }
        return { content: [{ type: 'text', text: JSON.stringify(binding) }],
          structuredContent: { status: 'ok', data: binding } }
      }
      if (Object.hasOwn(appWriteNames, name) || name === 'mattskills_write_preview' || name === 'mattskills_write_confirm' || name === 'mattskills_write_reconcile') {
        const storeRoot = root ?? dataRoot()
        const appWrite = Object.hasOwn(appWriteNames, name)
        if (appWrite) {
          const keys = appWriteKeys[name]
          if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !keys.has(key)) ||
              [...keys].some(key => key !== 'observedUrl' && !(key in args))) throw new Error('Invalid app write argument or scope')
          await claimAppWrite({ root: storeRoot, viewToken: args.viewToken, requestToken: args.requestToken })
        }
        const view = await consumeReadClaim({ root: storeRoot, viewToken: args.viewToken, requestToken: args.requestToken,
          source: appWrite ? 'bound-write' : 'hook' })
        const operation = appWrite ? appWriteNames[name] : name
        const result = operation === 'mattskills_write_preview'
          ? await previewWrite({ root: storeRoot, view, request: args.request, run: runner })
          : operation === 'mattskills_write_confirm'
            ? await confirmWrite({ root: storeRoot, view, confirmationToken: args.confirmationToken, planHash: args.planHash, run: runner })
            : await reconcileWrite({ root: storeRoot, view, operationId: args.operationId, observedUrl: args.observedUrl, run: runner })
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }
      }
      if (name === 'mattskills_revoke') {
        await revoke({ root: root ?? dataRoot(), token: args.viewToken })
        return { content: [{ type: 'text', text: 'Binding revoked.' }], structuredContent: { status: 'revoked' } }
      }
      throw new Error('Unknown tool')
    }
    default: throw new Error('Unsupported request')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for await (const line of createInterface({ input: process.stdin })) {
    let request
    try { request = JSON.parse(line) } catch { continue }
    if (request.id === undefined) continue
    try {
      const result = await handle(request)
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n')
    } catch (error) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: error.message } }) + '\n')
    }
  }
}
