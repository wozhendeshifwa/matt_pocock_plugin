// Manual recovery of a partial map fixture. All variables must name the existing dedicated fixture.
import { readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { confirmWrite, previewWrite, reconcileWrite } from '../scripts/write-service.mjs'

if (process.env.ANTIGRAVITY_WRITE_FIXTURE !== '1') throw new Error('Dedicated fixture opt-in required')
const temp = process.env.ANTIGRAVITY_MAP_RECOVERY_ROOT
const operationId = process.env.ANTIGRAVITY_MAP_OPERATION_ID
if (!temp || !operationId || !/^[a-f0-9]{64}$/.test(operationId)) throw new Error('Existing fixture checkpoint required')
const root = path.join(temp, 'plugin-data', 'binding-v1')
const view = { conversationId: 'fixture-conversation', projectId: 'fixture-project', workspace: await realpath(path.join(temp, 'project')) }
const repo = 'wozhendeshifwa/deck-git-acceptance-20261123'
const issue = 3
const blocker = 2
const parent = 1
const outcomes = []
async function perform(operation, input = {}) {
  const preview = await previewWrite({ root, view, request: { operation, input } })
  const result = await confirmWrite({ root, view, confirmationToken: preview.confirmationToken, planHash: preview.planHash })
  outcomes.push({ operation, status: result.status, evidence: result.evidence, detail: result.detail })
  if (result.status !== 'verified') throw new Error(`${operation}: ${result.detail}`)
}
try {
  const saved = JSON.parse(await readFile(path.join(temp, 'result.json'), 'utf8'))
  if (saved.repo !== repo || !saved.outcomes.some(item => item.operation === 'map.create' && item.evidence?.url.endsWith('/issues/3'))) throw new Error('Fixture checkpoint mismatch')
  await perform('issue.labels.add', { issue, labels: ['bug'] })
  const reconciled = await reconcileWrite({ root, view, operationId })
  outcomes.push({ operation: 'map.reconcile', status: reconciled.status, evidence: reconciled.evidence, detail: reconciled.detail })
  if (reconciled.status !== 'verified') throw new Error(`Map reconciliation: ${reconciled.detail}`)
  await perform('issue.parent.remove', { issue })
  await perform('issue.parent.set', { issue, parent })
  await perform('issue.dependency.remove', { issue, blocker })
  await perform('issue.dependency.add', { issue, blocker })
  await perform('issue.close', { issue })
  await perform('issue.close', { issue: blocker })
  await perform('issue.close', { issue: parent })
  await writeFile(path.join(temp, 'recovery-result.json'), JSON.stringify({ repo, temp, outcomes }, null, 2) + '\n')
  process.stdout.write(JSON.stringify({ repo, temp, outcomes }) + '\n')
} catch (error) {
  await writeFile(path.join(temp, 'recovery-result.json'), JSON.stringify({ repo, temp, outcomes, error: error.message }, null, 2) + '\n')
  process.stderr.write(JSON.stringify({ repo, temp, outcomes, error: error.message }) + '\n')
  process.exitCode = 1
}
