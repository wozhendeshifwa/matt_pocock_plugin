import { prepare, dataRoot } from './binding-store.mjs'

export async function getConversation(env = process.env, fetcher = fetch, { conversationId = env.ANTIGRAVITY_CONVERSATION_ID, requireEnvProject = true } = {}) {
  const expectedProjectId = env.ANTIGRAVITY_PROJECT_ID
  const address = env.ANTIGRAVITY_LS_ADDRESS
  const csrf = env.ANTIGRAVITY_CSRF_TOKEN
  if (!conversationId || (requireEnvProject && !expectedProjectId) || !address || !csrf) throw new Error('Antigravity conversation environment unavailable')
  if (env.ANTIGRAVITY_CONVERSATION_ID && env.ANTIGRAVITY_CONVERSATION_ID !== conversationId) throw new Error('Hook conversation mismatch')
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/.test(address)) throw new Error('Invalid local language server address')
  const response = await fetcher(`http://${address}/product.v1.ConversationService/GetConversation`, {
    method: 'POST', headers: {
      'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': csrf,
    }, body: JSON.stringify({ conversationId }), signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error('Conversation verification failed')
  const body = await response.json()
  const conversation = body.conversation ?? body
  const projectId = conversation.metadata?.projectId
  if (conversation.id !== conversationId || !projectId || (expectedProjectId && projectId !== expectedProjectId)) throw new Error('Conversation project mismatch')
  return { conversationId, projectId }
}

export async function runIdentityHelper({ env = process.env, cwd = process.cwd(), fetcher = fetch, now = Date.now() } = {}) {
  const identity = await getConversation(env, fetcher)
  return prepare({ root: dataRoot(env), ...identity, cwd, now })
}

if (process.argv[1]?.endsWith('identity-helper.mjs')) {
  try { process.stdout.write(JSON.stringify(await runIdentityHelper()) + '\n') }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1 }
}
