import { parentPort, workerData } from 'node:worker_threads'
import { groups, measure } from './regression-cases.mjs'

const { runner, offset } = workerData
for (const fixture of groups[runner].slice(offset)) {
  const measured = await measure(runner, fixture)
  parentPort.postMessage(measured)
}
