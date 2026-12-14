// Project resolution belongs to the host. A browser can edit the local plan
// and append material, but progress and evidence come from the actual executor.
export async function factoryOperation(projectRoot, write, command, revisionOnly = false) {
  const { readFactory, readFactoryRevision, writeFactory } = await import('./store.mjs')
  if (typeof revisionOnly !== 'boolean' || (write && revisionOnly)) throw new Error('Invalid factory read mode')
  if (write) {
    const define = command?.op === 'counter' && command.action === 'define'
    if (!define && !['create', 'pause', 'resume', 'promote', 'revise', 'record'].includes(command?.op)) {
      throw new Error('Unsupported factory panel operation')
    }
  } else if (command !== undefined) throw new Error('Factory reads do not accept commands')
  if (revisionOnly) return readFactoryRevision(projectRoot)
  return write ? writeFactory(projectRoot, command) : readFactory(projectRoot)
}
