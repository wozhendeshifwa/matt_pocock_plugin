import { createInterface } from 'node:readline'
import { claim, claimRead, dataRoot } from './binding-store.mjs'
import { getConversation } from './identity-helper.mjs'

export async function checkHook(input, env = process.env, fetcher = fetch) {
  const name = input?.toolCall?.name ?? ''
  const opener = /open_mattskillsdeck$/.test(name)
  const reader = /mattskills_read$/.test(name)
  if (!opener && !reader) return { decision: 'allow' }
  if (opener && !input.toolCall.args?.bridgeToken) return { decision: 'allow' }
  try {
    // Project identity must come from the host's ConversationService, never from
    // the helper's pending record or the model's tool arguments.
    const identity = await getConversation(env, fetcher)
    if (identity.conversationId !== input.conversationId || (input.projectId && identity.projectId !== input.projectId)) throw new Error('Hook identity mismatch')
    const scope = { root: dataRoot(env), ...identity, workspacePaths: input.workspacePaths,
      cwd: input.cwd, toolCallId: input.toolCall.id }
    if (opener) await claim({ ...scope, token: input.toolCall.args.bridgeToken })
    else await claimRead({ ...scope, viewToken: input.toolCall.args?.viewToken, requestToken: input.toolCall.args?.requestToken })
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
