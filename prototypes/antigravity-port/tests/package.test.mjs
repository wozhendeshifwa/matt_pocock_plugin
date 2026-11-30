import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Script } from 'node:vm'
import { buildPlugin } from '../build.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))

async function packagePaths(directory, prefix = '') {
  const paths = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name)
    if (entry.isDirectory()) paths.push(...await packagePaths(path.join(directory, entry.name), relative))
    else {
      assert.equal(entry.isFile(), true, `Unexpected package entry: ${relative}`)
      paths.push(relative)
    }
  }
  return paths.sort()
}

async function exchange(server, request) {
  const response = new Promise((resolve, reject) => {
    let data = ''
    server.stdout.on('data', chunk => {
      data += chunk
      const newline = data.indexOf('\n')
      if (newline !== -1) resolve(JSON.parse(data.slice(0, newline)))
    })
    server.once('error', reject)
    server.once('exit', code => reject(new Error(`Server exited ${code}`)))
  })
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, ...request }) + '\n')
  return response
}

test('built package opens a read-only Antigravity MCP App resource', async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'antigravity-package-'))
  let server
  try {
    const result = await buildPlugin({ root, output })
    assert.equal(result.output, output)
    const manifest = JSON.parse(await readFile(path.join(output, 'plugin.json'), 'utf8'))
    const config = JSON.parse(await readFile(path.join(output, 'mcp_config.json'), 'utf8'))
    assert.equal(manifest.name, 'mattskills-antigravity')
    assert.equal(manifest.version, '0.1.1')
    assert.deepEqual(Object.keys(config.mcpServers), ['deck_binding'])
    assert.equal(config.mcpServers.deck_binding.command, 'node')
    assert.deepEqual(config.mcpServers.deck_binding.args, ['${PLUGIN_ROOT}/scripts/mcp-server.mjs'])
    server = spawn(process.execPath, [path.join(output, 'scripts/mcp-server.mjs')], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const initialized = await exchange(server, {
      method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    })
    assert.equal(initialized.result.serverInfo.name, 'mattskills-antigravity')
    assert.equal(initialized.result.serverInfo.version, manifest.version)
    const listed = await exchange(server, { method: 'tools/list' })
    const opener = listed.result.tools.find(tool => tool.name === 'open_mattskillsdeck')
    const sendBinding = listed.result.tools.find(tool => tool.name === 'mattskills_app_send_binding')
    const writePreview = listed.result.tools.find(tool => tool.name === 'mattskills_app_write_preview')
    const writeConfirm = listed.result.tools.find(tool => tool.name === 'mattskills_app_write_confirm')
    assert.deepEqual(sendBinding.inputSchema.required, ['viewToken', 'requestToken'])
    assert.deepEqual(sendBinding._meta.ui.visibility, ['app'])
    assert.equal(writePreview.annotations.readOnlyHint, true)
    assert.equal(writeConfirm.annotations?.readOnlyHint, undefined)
    assert.deepEqual(opener.inputSchema.properties, { bridgeToken: { type: 'string' } })
    assert.match(opener.description, /bridgeToken/)
    assert.deepEqual(opener._meta['com.google.antigravity/ui'].entrypoints, [
      { type: 'aux_pane', title: 'MattSkillsDeck' },
    ])
    const resource = await exchange(server, {
      method: 'resources/read', params: { uri: opener._meta.ui.resourceUri },
    })
    assert.equal(resource.result.contents[0].mimeType, 'text/html;profile=mcp-app')
    const html = resource.result.contents[0].text
    assert.match(html, /MattSkillsDeck/)
    assert.match(html, /childrenPage/)
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    assert.equal(scripts.length, 1)
    assert.doesNotThrow(() => new Script(scripts[0][1], { filename: 'panel.html' }))
    const call = await exchange(server, { method: 'tools/call', params: { name: 'open_mattskillsdeck', arguments: {} } })
    assert.match(call.result.content[0].text, /未绑定项目/)
    const rejected = await exchange(server, { method: 'tools/call', params: { name: 'write_issue', arguments: {} } })
    assert.match(rejected.error.message, /Unknown tool/)
    assert.deepEqual((await readdir(output)).sort(), [
      'README.md', 'build-info.json', 'hooks.json', 'host-adaptation.md', 'LICENSE',
      'mcp_config.json', 'plugin.json', 'scripts', 'skill-catalog.json', 'skills', 'ui',
    ].sort())
    const info = JSON.parse(await readFile(path.join(output, 'build-info.json'), 'utf8'))
    assert.deepEqual(await packagePaths(output), [...Object.keys(info.files), 'build-info.json'].sort())
    for (const [relative, expected] of Object.entries(info.files)) {
      const actual = createHash('sha256').update(await readFile(path.join(output, relative))).digest('hex')
      assert.equal(actual, expected, `Package file changed after build: ${relative}`)
    }
    for (const relative of ['scripts/project-read.mjs', 'scripts/write-service.mjs']) {
      const source = await readFile(path.join(output, relative), 'utf8')
      assert.doesNotMatch(source, /from\s*["'](?:\.\.\/|.*(?:shared|vendor)\/)/)
      assert.doesNotMatch(source, /import\s*["'](?:\.\.\/|.*(?:shared|vendor)\/)/)
    }
    const packagedRead = await import(pathToFileURL(path.join(output, 'scripts/project-read.mjs')).href)
    const packagedWrite = await import(pathToFileURL(path.join(output, 'scripts/write-service.mjs')).href)
    assert.equal((await packagedRead.readProject({ workspace: 'fixture', conversationId: 'c', projectId: 'p' }, { kind: 'binding' })).projectId, 'p')
    assert.equal(typeof packagedWrite.previewWrite, 'function')
  } finally {
    server?.kill()
    await rm(output, { recursive: true, force: true })
  }
})

test('build is deterministic and refuses an unrelated directory', async () => {
  const first = await mkdtemp(path.join(os.tmpdir(), 'antigravity-first-'))
  const second = await mkdtemp(path.join(os.tmpdir(), 'antigravity-second-'))
  try {
    const one = await buildPlugin({ root, output: first })
    const two = await buildPlugin({ root, output: second })
    assert.equal(one.sha256, two.sha256)
    assert.equal(createHash('sha256').update(await readFile(path.join(first, 'scripts/mcp-server.mjs'))).digest('hex'),
      createHash('sha256').update(await readFile(path.join(second, 'scripts/mcp-server.mjs'))).digest('hex'))
    await assert.rejects(buildPlugin({ root, output: first }), /already exists/)
    const committed = await readFile(path.join(root, 'antigravity-plugin/build-info.json'), 'utf8')
    assert.equal(await readFile(path.join(first, 'build-info.json'), 'utf8'), committed)
  } finally {
    await rm(first, { recursive: true, force: true })
    await rm(second, { recursive: true, force: true })
  }
})
