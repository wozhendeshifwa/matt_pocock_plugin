import { createInterface } from 'node:readline'
import { claim, dataRoot } from './binding-store.mjs'

export async function checkHook(input, env = process.env) {
  // The matcher is intentionally broad until the native tool name is observed.
  if (!/open_mattskillsdeck$/.test(input?.toolCall?.name ?? '')) return { decision: 'allow' }
  try {
    await claim({
      root: dataRoot(env), token: input.toolCall.args?.bridgeToken,
      conversationId: input.conversationId, workspacePaths: input.workspacePaths,
      cwd: input.cwd, toolCallId: input.toolCall.id,
    })
    return { decision: 'allow' }
  } catch {
    // Manual opening with {} is allowed as an unbound view. The server will deny project reads.
    if (!input.toolCall.args?.bridgeToken) return { decision: 'allow' }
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
