// Project resolution belongs to the host. A browser can edit the local plan
// and append material, but progress and evidence come from the actual executor.
export async function factoryOperation(projectRoot, write, command) {
  if (write) {
    if (!['create', 'pause', 'resume', 'revise', 'record'].includes(command?.op)) {
      throw new Error('Unsupported factory panel operation')
    }
  } else if (command !== undefined) throw new Error('Factory reads do not accept commands')
  const { readFactory, writeFactory } = await import('./store.mjs')
  return write ? writeFactory(projectRoot, command) : readFactory(projectRoot)
}
