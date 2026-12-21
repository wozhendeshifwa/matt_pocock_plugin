import { createFactoryView } from './factory-view.mjs'
import { extensions } from './extensions.mjs'

export function createFactoryPanel(React) {
  const component = createFactoryView(React, extensions)
  const listeners = new Set()
  const navigation = {
    subscribe(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    open(map, title, project, target, specification, dependencies) {
      for (const listener of listeners) listener({ map: String(map), title: String(title || ''), project, target, ...(specification && {specification}), ...(dependencies?.length && {dependencies}) })
    },
  }
  function bind(host, project, transport, actions, operations) {
    const canPrefill = Boolean(actions?.capabilities?.active && typeof actions.prefill === 'function')
    const port = {
      ...transport,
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
    return { component, host, project, port, navigation, buildId: MSD_FACTORY_BUILD_ID }
  }
  return { bind, navigation }
}
