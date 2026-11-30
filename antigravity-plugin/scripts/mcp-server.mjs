import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const html = await readFile(new URL('../ui/panel.html', import.meta.url), 'utf8')
const revision = createHash('sha256').update(html).digest('hex').slice(0, 16)
const uri = `ui://mattskillsdeck/panel-${revision}.html`
const mimeType = 'text/html;profile=mcp-app'

export function handle(request) {
  switch (request.method) {
    case 'initialize':
      return {
        protocolVersion: request.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'mattskills-antigravity', version: '0.1.0' },
      }
    case 'ping': return {}
    case 'tools/list':
      return { tools: [{
        name: 'open_mattskillsdeck',
        title: 'MattSkillsDeck',
        description: 'Open the MattSkillsDeck panel. Project features require a verified binding.',
        inputSchema: { type: 'object', additionalProperties: false },
        annotations: { readOnlyHint: true },
        _meta: {
          ui: { resourceUri: uri },
          'com.google.antigravity/ui': {
            entrypoints: [{ type: 'aux_pane', title: 'MattSkillsDeck' }],
          },
        },
      }] }
    case 'resources/list':
      return { resources: [{ uri, name: 'MattSkillsDeck', mimeType }] }
    case 'resources/templates/list':
      return { resourceTemplates: [] }
    case 'resources/read':
      if (request.params?.uri !== uri) throw new Error('Unknown panel resource')
      return { contents: [{ uri, mimeType, text: html }] }
    case 'tools/call':
      if (request.params?.name !== 'open_mattskillsdeck') throw new Error('Unknown tool')
      return { content: [{ type: 'text', text: 'MattSkillsDeck 已打开。未绑定项目。' }] }
    default:
      throw new Error('Unsupported request')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for await (const line of createInterface({ input: process.stdin })) {
    let request
    try { request = JSON.parse(line) } catch { continue }
    if (request.id === undefined) continue
    try {
      const result = handle(request)
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n')
    } catch (error) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: error.message } }) + '\n')
    }
  }
}
