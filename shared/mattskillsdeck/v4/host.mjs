// Project resolution belongs to the host. A browser can edit the local plan
// and append material, but progress and evidence come from the actual executor.
export async function factoryOperation(projectRoot, write, command, revisionOnly = false, knowledge) {
  if (knowledge !== undefined) {
    if (write || command !== undefined || revisionOnly !== false || !['documents', 'changes', 'reviews'].includes(knowledge)) {
      throw new Error('Invalid project knowledge request')
    }
    if (knowledge === 'reviews') {
      const { readFactory } = await import('./store.mjs')
      const { domainReviews, domainReviewCount } = await import('./knowledge-changes.mjs')
      const snapshot = await readFactory(projectRoot)
      const maps = snapshot.runs.map(({ map, title }) => ({ map, title }))
      return { revision: snapshot.revision, head: snapshot.head, maps,
        reviews: domainReviews(snapshot), total: domainReviewCount(snapshot) }
    }
    const { readKnowledge, readKnowledgeFiles } = await import('./knowledge-docs.mjs')
    if (knowledge === 'documents') return readKnowledge(projectRoot)
    const { knowledgeChanges } = await import('./knowledge-changes.mjs')
    const scan = await readKnowledgeFiles(projectRoot)
    const diff = await knowledgeChanges(projectRoot, scan)
    return { ...diff, revision: scan.revision, warnings: [...new Set([...scan.warnings, ...diff.warnings])] }
  }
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
