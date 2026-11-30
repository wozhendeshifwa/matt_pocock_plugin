import { createInterface } from 'node:readline'
import { appendFile, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { authorize, claim, claimRead, dataRoot, pendingIdentity } from './binding-store.mjs'

const serverName = 'mattskills-antigravity_deck_binding'
const directPrefix = `mcp_${serverName}_`

function object(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value === 'string' && value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch { return {} }
  }
  return {}
}

export function resolveMcpCall(input) {
  const name = input?.toolCall?.name ?? ''
  const args = object(input?.toolCall?.args)
  const directTool = name.startsWith(directPrefix) ? name.slice(directPrefix.length) : null
  if (directTool === 'open_mattskillsdeck') return { action: 'open', args }
  if (/^(?:mattskills_app_read|app_send_binding|app_write_(?:preview|confirm|reconcile))$/.test(directTool ?? '')) return { action: 'app-only', args: {} }
  if (/^mattskills_(read|write_preview|write_confirm|reconcile)$/.test(directTool ?? '')) return { action: 'read', args }
  if (name !== 'call_mcp_tool') return { action: null, args: {} }
  const server = args.ServerName ?? args.serverName ?? args.server_name ?? args.server
  const tool = args.ToolName ?? args.toolName ?? args.tool_name ?? args.tool
  if (server !== serverName) return { action: null, args: {} }
  const parameters = object(args.Arguments ?? args.arguments ?? args.parameters ?? args.toolArgs ?? args.tool_args ?? args.args)
  if (tool === 'open_mattskillsdeck') return { action: 'open', args: parameters }
  if (/^(?:mattskills_app_read|app_send_binding|app_write_(?:preview|confirm|reconcile))$/.test(tool)) return { action: 'app-only', args: {} }
  if (/^mattskills_(read|write_preview|write_confirm|reconcile)$/.test(tool)) return { action: 'read', args: parameters }
  return { action: null, args: {} }
}

function shape(value) {
  const obj = object(value)
  return Object.fromEntries(Object.entries(obj).map(([key, child]) => [key,
    child && typeof child === 'object' && !Array.isArray(child) ? Object.keys(child) : typeof child]))
}

async function probe(input, env) {
  // The opt-in marker is created only in the isolated native acceptance data root.
  // Record field names and presence flags, never argument values, tokens or CSRF.
  let root
  try { root = dataRoot(env); await stat(path.join(root, 'native-probe-enabled')) } catch { return }
  const entry = {
    at: new Date().toISOString(), toolCallName: input?.toolCall?.name ?? null,
    argsShape: shape(input?.toolCall?.args),
    hasConversationId: Boolean(input?.conversationId), hasWorkspacePaths: Array.isArray(input?.workspacePaths),
    hasCwd: Boolean(input?.cwd), hasToolCallId: Boolean(input?.toolCall?.id),
    hasStepIdx: Number.isSafeInteger(input?.stepIdx),
    hasLsAddress: Boolean(env.ANTIGRAVITY_LS_ADDRESS), hasCsrf: Boolean(env.ANTIGRAVITY_CSRF_TOKEN),
    hasProjectId: Boolean(env.ANTIGRAVITY_PROJECT_ID), hasPluginData: Boolean(env.PLUGIN_DATA),
    resolvedAction: resolveMcpCall(input).action,
  }
  const directory = path.join(root, 'diagnostic')
  const log = path.join(directory, 'hook-shape.jsonl')
  await mkdir(directory, { recursive: true })
  const existing = await stat(log).catch(error => {
    if (error.code === 'ENOENT') return { size: 0 }
    throw error
  })
  if (existing.size < 32_000) await appendFile(log, JSON.stringify(entry) + '\n')
}

export async function checkHook(input, env = process.env) {
  await probe(input, env).catch(() => {})
  const call = resolveMcpCall(input)
  if (!call.action) return { decision: 'allow' }
  if (call.action === 'app-only') return { decision: 'deny', reason: 'MattSkillsDeck App-only tool cannot be called by an Agent.' }
  if (call.action === 'open' && !call.args.bridgeToken) return { decision: 'allow' }
  try {
    // The helper verifies ConversationService before issuing the pending record.
    // Hooks have no language-server credentials in the App, so compare the host
    // conversation/workspace against that record (or the bound view for reads).
    const root = dataRoot(env)
    const identity = call.action === 'open'
      ? await pendingIdentity({ root, token: call.args.bridgeToken })
      : await authorize({ root, token: call.args.viewToken })
    if (identity.conversationId !== input.conversationId || (input.projectId && identity.projectId !== input.projectId)) throw new Error('Hook identity mismatch')
    // The documented host payload has stepIdx and workspacePaths, but does not
    // promise toolCall.id or cwd. Keep the claim tied to that host metadata.
    if (!Number.isSafeInteger(input.stepIdx) || input.stepIdx < 0 ||
        !Array.isArray(input.workspacePaths) || input.workspacePaths.length !== 1) throw new Error('Incomplete host scope')
    const scope = { root, ...identity, workspacePaths: input.workspacePaths,
      cwd: input.workspacePaths[0], toolCallId: `${input.conversationId}:${input.stepIdx}` }
    if (call.action === 'open') await claim({ ...scope, token: call.args.bridgeToken })
    else await claimRead({ ...scope, viewToken: call.args.viewToken, requestToken: call.args.requestToken })
    return { decision: 'allow' }
  } catch {
    return { decision: 'deny', reason: 'MattSkillsDeck binding could not be verified.' }
  }
}

if (process.argv[1]?.endsWith('pretool-claim.mjs')) {
  try {
    let input = ''
    for await (const line of createInterface({ input: process.stdin })) input += line
    process.stdout.write(JSON.stringify(await checkHook(JSON.parse(input))) + '\n')
  } catch {
    process.stdout.write(JSON.stringify({ decision: 'deny', reason: 'MattSkillsDeck hook failed.' }) + '\n')
  }
}
