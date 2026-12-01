// Manual fixture only: ANTIGRAVITY_WRITE_FIXTURE=1 node tests/external-write-acceptance.mjs
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, realpath, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { confirmWrite, previewWrite } from '../scripts/write-service.mjs'

if (process.env.ANTIGRAVITY_WRITE_FIXTURE !== '1') throw new Error('Dedicated fixture opt-in required')
const repo = 'wozhendeshifwa/deck-git-acceptance-20261123'
const temp = await mkdtemp(path.join(os.tmpdir(), 'antigravity-external-write-'))
const workspace = path.join(temp, 'project')
const root = path.join(temp, 'plugin-data', 'binding-v1')
await mkdir(workspace)
const exec = promisify(execFile)
await exec('git', ['init', '-b', 'fixture'], { cwd: workspace })
await exec('git', ['remote', 'add', 'origin', `https://github.com/${repo}.git`], { cwd: workspace })
const view = { conversationId: 'fixture-conversation', projectId: 'fixture-project', workspace: await realpath(workspace) }
const outcomes = []
async function perform(operation, input = {}) {
  let preview
  for (let attempt = 0; attempt < 3; attempt++) {
    try { preview = await previewWrite({ root, view, request: { operation, input } }); break }
    catch (error) { if (attempt === 2) throw error }
  }
  const result = await confirmWrite({ root, view, confirmationToken: preview.confirmationToken, planHash: preview.planHash })
  outcomes.push({ operation, target: result.target, status: result.status, evidence: result.evidence, detail: result.detail })
  if (result.status !== 'verified') throw new Error(`${operation}: ${result.detail}`)
  return result
}
try {
  const unique = new Date().toISOString().replaceAll(':', '-')
  let issue = Number(process.env.ANTIGRAVITY_RESUME_ISSUE || 0)
  if (process.env.ANTIGRAVITY_MAP_FIXTURE === '1') {
    if (!issue) throw new Error('Map fixture requires an existing parent issue number')
    await perform('issue.reopen', { issue })
    const blocker = await perform('issue.create', { title: `Antigravity #148 blocker ${unique}`, body: 'Isolated map blocker fixture.' })
    const blockerNumber = Number(blocker.evidence.url.match(/\/issues\/(\d+)$/)?.[1])
    const mapped = await perform('map.create', { title: `Antigravity #148 map ${unique}`, body: 'Isolated map relationship fixture.',
      parent: issue, blockers: [blockerNumber], labels: ['bug'] })
    const child = Number(mapped.evidence.url.match(/\/issues\/(\d+)$/)?.[1])
    await perform('issue.parent.remove', { issue: child })
    await perform('issue.parent.set', { issue: child, parent: issue })
    await perform('issue.dependency.remove', { issue: child, blocker: blockerNumber })
    await perform('issue.dependency.add', { issue: child, blocker: blockerNumber })
    await perform('issue.close', { issue: child })
    await perform('issue.close', { issue: blockerNumber })
    await perform('issue.close', { issue })
    await writeFile(path.join(temp, 'result.json'), JSON.stringify({ repo, temp, outcomes }, null, 2) + '\n')
    process.stdout.write(JSON.stringify({ repo, temp, outcomes }) + '\n')
    process.exit(0)
  }
  if (process.env.ANTIGRAVITY_EXTENDED_ISSUE === '1') {
    if (!issue) throw new Error('Extended fixture requires an existing issue number')
    await perform('issue.reopen', { issue })
    await perform('issue.labels.add', { issue, labels: ['bug'] })
    await perform('issue.labels.remove', { issue, labels: ['bug'] })
    await perform('issue.assignees.add', { issue, assignees: ['wozhendeshifwa'] })
    await perform('issue.assignees.remove', { issue, assignees: ['wozhendeshifwa'] })
    await perform('issue.progress', { issue, progress: 'Fixture write service confirmed the progress section.' })
    await perform('label.color', { label: 'bug', color: 'ABCDEF' })
    await perform('label.color', { label: 'bug', color: 'D73A4A' })
    await perform('issue.close', { issue })
    await writeFile(path.join(temp, 'result.json'), JSON.stringify({ repo, temp, outcomes }, null, 2) + '\n')
    process.stdout.write(JSON.stringify({ repo, temp, outcomes }) + '\n')
    process.exit(0)
  }
  if (!issue) {
    const created = await perform('issue.create', { title: `Antigravity #148 fixture ${unique}`, body: 'Isolated write confirmation acceptance. May be closed after checks.' })
    issue = Number(created.evidence.url.match(/\/issues\/(\d+)$/)?.[1])
    await perform('issue.comment', { issue, body: 'Confirmed comment readback from isolated fixture.' })
    await perform('issue.edit', { issue, title: `Antigravity #148 fixture checked ${unique}` })
  }
  await perform('issue.close', { issue })
  await perform('issue.reopen', { issue })
  await perform('issue.close', { issue })
  await writeFile(path.join(temp, 'result.json'), JSON.stringify({ repo, temp, outcomes }, null, 2) + '\n')
  process.stdout.write(JSON.stringify({ repo, temp, outcomes }) + '\n')
} catch (error) {
  await writeFile(path.join(temp, 'result.json'), JSON.stringify({ repo, temp, outcomes, error: error.message }, null, 2) + '\n')
  process.stderr.write(JSON.stringify({ repo, temp, outcomes, error: error.message }) + '\n')
  process.exitCode = 1
}
