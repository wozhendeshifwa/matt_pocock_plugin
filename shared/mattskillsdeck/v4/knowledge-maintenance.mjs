import { draftReceipt } from './view-actions.mjs'
import { maintenanceDraft, tasks } from './knowledge-actions.mjs'

export function maintenanceView(React) {
  const h = React.createElement
  return function Maintenance({ t, language, factory, active, draft, setDraft, close }) {
    const { port, host } = factory
    const [pending, busy] = React.useState(false)
    const { item, note, task, notice, error, requested } = draft
    const text = maintenanceDraft({ ...draft, language, host })
    const location = React.useRef(null)
    const lock = React.useRef(false)
    React.useLayoutEffect(() => {
      location.current = active ? { port, text } : null
      return () => { location.current = null }
    }, [active, port, text])
    function change(fields) {
      if (lock.current) return
      setDraft({ ...draft, ...fields, notice: '', error: '', requested: false })
    }
    async function fill() {
      const expected = location.current
      if (!expected || !port.canPrefill || lock.current || requested) return
      lock.current = true
      busy(true)
      let dispatched = false
      const update = patch => setDraft(previous => previous?.item === item && previous?.note === note && previous?.task === task ?
        { ...previous, ...patch } : previous)
      try {
        const { identity } = draft
        const verify = () => {
          const current = port.captureTarget()
          if (!current || !identity) throw Error(t('当前聊天未绑定。', 'No bound conversation.'))
          if (['threadId', 'sessionId', 'workspaceId', 'projectId', 'projectRoot', 'cwd'].some(k => current[k] !== identity[k])) {
            throw Error(t('聊天或项目已切换，请在原聊天核对草稿。', 'Chat or project changed. Return to the original chat.'))
          }
        }
        verify()
        const now = await port.knowledge('documents')
        if (expected !== location.current) throw Error(t('页面已切换，请重新核对。', 'Page changed. Check again.'))
        if (!Array.isArray(now.terms) || !Array.isArray(now.adrs) || !now.revision || now.revision !== draft.revision) {
          throw Error(t('文档已经变化，请返回后刷新，重新选择目标。', 'Documents changed. Go back, refresh and select the target again.'))
        }
        verify()
        dispatched = true
        update({ requested: true, error: '' })
        const result = await port.prefill(text, identity)
        update({ notice: draftReceipt(result, t) })
      } catch (err) {
        update({ error: dispatched ? t('结果未知，请检查输入框，勿重复填入。', 'Check the composer before retrying.') :
          err.message || t('无法核对文档，请刷新。', 'Unable to verify documents. Refresh first.') })
      } finally { lock.current = false; busy(false) }
    }
    return h('div', { className: 'dk-stack' },
      h('div', { className: 'dk-row' }, h('h2', null, t('AI 维护', 'AI maintenance')),
        h('button', { type: 'button', onClick: close, className: 'dk-push', disabled: pending },
          t('返回文档', 'Back to documents'))),
      h('div', { className: 'dk-note' }, item ? (item.name || item.title) + ' · ' + item.file + ' #L' + item.line :
        t('本项目的术语表与决策记录', 'This project’s glossary and decisions')),
      h('label', null, t('维护方式', 'Action'),
        h('select', { value: task, disabled: pending, onChange: e => change({ task: e.target.value }) },
          Object.entries(tasks).map(([key, labels]) => h('option', { key, value: key }, t(...labels))))),
      h('label', null, t('具体要求', 'Request'),
        h('textarea', { value: note, maxLength: 1800, rows: 3, disabled: pending,
          placeholder: task === 'inspect' ? t('可选，例如核对已失效的决策', 'Optional, e.g. find outdated decisions') :
            t('写明目标及改动依据，例如合并哪些词条、保留哪种定义', 'Specify the changes and rationale'),
          onChange: e => change({ note: e.target.value }) })),
      task !== 'inspect' && !note.trim() && h('small', null, t('修改类请求需写明具体要求。', 'Describe the requested edits first.')),
      h('label', null, t('草稿预览', 'Preview'),
        h('textarea', { rows: 9, readOnly: true, className: 'dk-draft', value: text, onFocus: e => e.target.select() })),
      h('small', null, t('只追加到当前聊天，由你发送。面板不会直接改写文档。', 'Append only. You send the draft. This panel does not write files.')),
      h('div', { className: 'dk-row' },
        h('button', { className: 'dk-main', type: 'button', onClick: fill,
          disabled: !active || !port.canPrefill || pending || requested || (task !== 'inspect' && !note.trim()) },
          pending ? t('正在核对…', 'Checking…') : t('填入当前聊天', 'Fill current chat')),
        h('button', { type: 'button', disabled: pending, onClick: () => { setDraft(null); close() } },
          t('清除本页草稿', 'Clear local draft'))),
      !port.canPrefill && h('small', null, t('当前宿主不支持填入，请复制预览。', 'Copy the preview on this host.')),
      error && h('div', { role: 'alert', className: 'dk-note dk-warning' }, error),
      notice && h('div', { role: 'status', className: 'dk-note' }, notice))
  }
}
