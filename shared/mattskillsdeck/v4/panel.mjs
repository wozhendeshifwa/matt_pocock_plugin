import { isReporterPath } from './draft-data.mjs'
import { createFactoryView } from './factory-view.mjs'
import { createKnowledgeView } from './knowledge-view.mjs'
import { createAurora, boardBridge } from './aurora.mjs'
import { extensions } from './extensions.mjs'

export function createFactoryPanel(React) {
  const component = createFactoryView(React, extensions)
  const Knowledge = createKnowledgeView(React)
  const Aurora = createAurora(React)
  const listeners = new Set()
  const navigation = {
    subscribe(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    async open(request) {
      if (listeners.size !== 1) throw Error('请重新打开当前项目侧栏。')
      return [...listeners][0](request)
    },
  }
  function bind(host, project, transport, actions, operations) {
    const canPrefill = Boolean(actions?.capabilities?.active && typeof actions.prefill === 'function')
    const port = {
      ...transport,
      async intake() {
        const { projectId, cliPath, workerId } = await transport.read()
        if (workerId || !/^[a-f0-9]{64}$/.test(projectId) || !isReporterPath(cliPath))
          throw Error('请在主项目核对工厂绑定。')
        return { projectId, cliPath }
      },
      canPrefill,
      captureTarget: () => actions?.captureTarget?.(),
      async prefill(text, expectedIdentity) {
        if (!expectedIdentity || !canPrefill) {
          throw new Error(actions?.capabilities?.reason || '宿主未提供当前聊天的草稿接口。')
        }
        const operationToken = operations.begin()
        if (!operationToken) throw new Error('已有草稿请求正在进行。')
        try {
          const result = await actions.prefill('active', text, { expectedIdentity, operationToken })
          if (result?.target !== 'active') throw new Error('无法确认草稿目标，请检查输入框。')
          return result
        } finally { operations.end(operationToken) }
      },
    }
    return { component, Knowledge, Aurora, boardBridge, host, project, port, navigation, buildId: MSD_FACTORY_BUILD_ID }
  }
  return { bind, navigation }
}
