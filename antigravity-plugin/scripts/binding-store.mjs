import { createHash, randomBytes } from 'node:crypto'
import { mkdir, open, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const BRIDGE_MS = 60_000
const VIEW_MS = 10 * 60_000
const READ_CLAIM_MS = 5_000
const tokenPattern = /^[a-f0-9]{64}$/

export const hashToken = token => createHash('sha256').update(token).digest('hex')
export const newToken = () => randomBytes(32).toString('hex')

export function dataRoot(env = process.env) {
  // Agent shell commands do not receive PLUGIN_DATA, while plugin hooks and MCP servers do.
  // The fallback is the Antigravity 2.36 user plugin-data location; native acceptance must
  // verify it resolves to the same directory as the host-provided PLUGIN_DATA.
  const pluginData = env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'mattskills-antigravity')
  if (!path.isAbsolute(pluginData)) throw new Error('PLUGIN_DATA unavailable')
  return path.resolve(pluginData, 'binding-v1')
}

export async function canonical(p) {
  if (!p || !path.isAbsolute(p)) throw new Error('Missing absolute workspace path')
  return realpath(p)
}

function within(root, child) {
  const relative = path.relative(root, child)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

async function record(root, group, key, value) {
  await mkdir(path.join(root, group), { recursive: true, mode: 0o700 })
  const file = path.join(root, group, `${key}.json`)
  const handle = await open(file, 'wx', 0o600)
  try { await handle.writeFile(JSON.stringify(value)) } finally { await handle.close() }
}

async function read(root, group, key) {
  return JSON.parse(await readFile(path.join(root, group, `${key}.json`), 'utf8'))
}

export async function prepare({ root, conversationId, projectId, cwd, now = Date.now() }) {
  if (!conversationId || !projectId) throw new Error('Conversation and project required')
  const workspace = await canonical(cwd)
  const token = newToken()
  const hash = hashToken(token)
  await record(root, 'pending', hash, { conversationId, projectId, workspace, issuedAt: now, expiresAt: now + BRIDGE_MS })
  return { bridgeToken: token, expiresAt: new Date(now + BRIDGE_MS).toISOString(), projectId, candidateRoot: workspace, mode: 'conversation' }
}

export async function pendingIdentity({ root, token }) {
  if (!tokenPattern.test(token || '')) throw new Error('Invalid bridge token')
  const { conversationId, projectId } = await read(root, 'pending', hashToken(token))
  if (!conversationId || !projectId) throw new Error('Incomplete pending identity')
  return { conversationId, projectId }
}

export async function claim({ root, token, conversationId, projectId, workspacePaths, cwd, toolCallId, now = Date.now() }) {
  if (!tokenPattern.test(token || '') || !conversationId || !projectId || !toolCallId || !Array.isArray(workspacePaths) || workspacePaths.length !== 1) throw new Error('Incomplete hook scope')
  const hash = hashToken(token)
  const pending = await read(root, 'pending', hash)
  if (pending.expiresAt <= now || pending.issuedAt > now || pending.conversationId !== conversationId || pending.projectId !== projectId) throw new Error('Bridge scope expired or mismatched')
  const workspace = await canonical(workspacePaths[0])
  const hookCwd = await canonical(cwd)
  if (workspace !== pending.workspace || !within(workspace, hookCwd)) throw new Error('Workspace mismatch')
  await record(root, 'claims', hash, { conversationId, projectId, workspace, cwd: hookCwd, toolCallId, observedAt: now })
}

export async function bind({ root, token, now = Date.now() }) {
  if (!tokenPattern.test(token || '')) throw new Error('Invalid bridge token')
  const hash = hashToken(token)
  // Exclusive creation burns the bridge before any further read. A failed bind cannot be replayed.
  await record(root, 'consumed', hash, { consumedAt: now })
  const pending = await read(root, 'pending', hash)
  const hook = await read(root, 'claims', hash)
  if (pending.expiresAt <= now || pending.issuedAt > now || hook.observedAt < pending.issuedAt || hook.observedAt > now ||
      pending.conversationId !== hook.conversationId || pending.projectId !== hook.projectId || pending.workspace !== hook.workspace ||
      !hook.toolCallId || !within(hook.workspace, hook.cwd)) throw new Error('Bridge claim mismatch')
  if (await canonical(hook.workspace) !== hook.workspace) throw new Error('Workspace changed')
  const viewToken = newToken()
  await record(root, 'views', hashToken(viewToken), {
    conversationId: pending.conversationId, projectId: pending.projectId, workspace: hook.workspace,
    issuedAt: now, expiresAt: now + VIEW_MS, appRead: true, appWrite: true,
  })
  return { viewToken, conversationId: pending.conversationId, projectId: pending.projectId, workspace: hook.workspace, expiresAt: new Date(now + VIEW_MS).toISOString() }
}

export async function authorize({ root, token, now = Date.now() }) {
  if (!tokenPattern.test(token || '')) throw new Error('Unbound view')
  const key = hashToken(token)
  const view = await read(root, 'views', key)
  if (view.expiresAt <= now || view.issuedAt > now) throw new Error('View expired')
  try { await stat(path.join(root, 'revoked', `${key}.json`)); throw new Error('View revoked') } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (await canonical(view.workspace) !== view.workspace) throw new Error('Workspace changed')
  return view
}

export async function claimRead({ root, viewToken, requestToken, conversationId, projectId, workspacePaths, cwd, toolCallId, now = Date.now() }) {
  if (!tokenPattern.test(requestToken || '') || !conversationId || !projectId || !toolCallId || !Array.isArray(workspacePaths) || workspacePaths.length !== 1) throw new Error('Incomplete read scope')
  const view = await authorize({ root, token: viewToken, now })
  const workspace = await canonical(workspacePaths[0])
  const hookCwd = await canonical(cwd)
  if (view.conversationId !== conversationId || view.projectId !== projectId || view.workspace !== workspace || !within(workspace, hookCwd)) throw new Error('Read scope mismatch')
  await record(root, 'read-claims', hashToken(requestToken), {
    viewHash: hashToken(viewToken), conversationId, projectId, workspace, toolCallId, observedAt: now,
  })
}

// An MCP App call does not pass through Agent PreToolUse. Its proof is the
// opener-issued, hook-verified view; each request still receives a unique,
// short-lived claim and is consumed exactly once.
async function claimAppRequest({ root, viewToken, requestToken, source, capability, now }) {
  if (!tokenPattern.test(requestToken || '')) throw new Error('Missing request proof')
  const view = await authorize({ root, token: viewToken, now })
  if (view[capability] !== true) throw new Error('App capability unavailable')
  await record(root, 'read-claims', hashToken(requestToken), {
    source, viewHash: hashToken(viewToken),
    conversationId: view.conversationId, projectId: view.projectId,
    workspace: view.workspace, observedAt: now,
  })
}

export async function claimAppRead({ root, viewToken, requestToken, now = Date.now() }) {
  return claimAppRequest({ root, viewToken, requestToken, source: 'bound-view', capability: 'appRead', now })
}

export async function claimAppWrite({ root, viewToken, requestToken, now = Date.now() }) {
  return claimAppRequest({ root, viewToken, requestToken, source: 'bound-write', capability: 'appWrite', now })
}

export async function consumeReadClaim({ root, viewToken, requestToken, source = 'hook', now = Date.now() }) {
  if (!tokenPattern.test(requestToken || '')) throw new Error('Missing request proof')
  const key = hashToken(requestToken)
  await record(root, 'read-consumed', key, { consumedAt: now })
  const proof = await read(root, 'read-claims', key)
  const view = await authorize({ root, token: viewToken, now })
  const sourceMatches = source === 'hook'
    ? !proof.source && Boolean(proof.toolCallId)
    : (source === 'bound-view' && proof.source === 'bound-view' && view.appRead === true) ||
      (source === 'bound-write' && proof.source === 'bound-write' && view.appWrite === true)
  if (proof.observedAt > now || now - proof.observedAt > READ_CLAIM_MS ||
      !sourceMatches ||
      proof.viewHash !== hashToken(viewToken) || proof.conversationId !== view.conversationId ||
      proof.projectId !== view.projectId || proof.workspace !== view.workspace) throw new Error('Read proof mismatch')
  return view
}

export async function revoke({ root, token }) {
  await authorize({ root, token })
  await record(root, 'revoked', hashToken(token), { revokedAt: Date.now() }).catch(error => {
    if (error.code !== 'EEXIST') throw error
  })
}
