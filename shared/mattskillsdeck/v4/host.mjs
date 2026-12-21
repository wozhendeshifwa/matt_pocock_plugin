// Project resolution belongs to the host. A browser can edit the local plan
// and append material, but progress and evidence come from the actual executor.
export async function boundFactoryOperation(root, write, args, verifyHost) {
  const { repositoryBinding } = await import('./workspace.mjs')
  const binding = await repositoryBinding(root, write)
  if ((write || args.expectedBinding !== undefined) && args.expectedBinding !== binding) {
    throw new Error('Project binding changed. 工作区或远端已变更，请重新打开工厂。')
  }
  async function check() {
    if (await repositoryBinding(root) !== binding) throw new Error('工作区或远端已变更，请在原项目核对。')
    await verifyHost()
    if (await repositoryBinding(root) !== binding) throw new Error('工作区或远端已变更，请在原项目核对。')
  }
  await verifyHost()
  const snapshot = await factoryOperation(root, write, args.command, args.revisionOnly, check)
  if (args.verifyTarget !== undefined) {
    const run = snapshot.runs?.find(item=>item.map === args.verifyTarget)
    if (snapshot.workerId || !run || run.paused || write) throw new Error('运行已变化或暂停。')
    const {checkRemoteTarget} = await import('./issue-identity.mjs')
    const {checkRegressions} = await import('./acceptance-plan.mjs')
    if (run.scope==='workflow') checkRegressions(run.schedule)
    await checkRemoteTarget(root, run.target, run.createdAt,run.nodes,run)
    const latest=await factoryOperation(root,false)
    if (latest.revision!==snapshot.revision || latest.head!==snapshot.head) throw Error('核验期间版本变化，请刷新。')
  }
  await check()
  return { ...snapshot, binding }
}

export async function factoryOperation(projectRoot, write, command, revisionOnly = false, verify) {
  const { readFactory, readFactoryRevision, writeFactory } = await import('./store.mjs')
  if (typeof revisionOnly !== 'boolean' || (write && revisionOnly)) throw new Error('Invalid factory read mode')
  if (write) {
    const define = command?.op === 'counter' && command.action === 'define'
    if (!define && !['create', 'pause', 'resume', 'promote', 'revise', 'record'].includes(command?.op)) {
      throw new Error('Unsupported factory panel operation')
    }
  } else if (command !== undefined) throw new Error('Factory reads do not accept commands')
  if (revisionOnly) return readFactoryRevision(projectRoot)
  return write ? writeFactory(projectRoot, command, verify) : readFactory(projectRoot)
}
