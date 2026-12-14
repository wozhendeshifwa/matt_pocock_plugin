import { sampleChanges } from './media-frames.mjs'
import { draft, interval, isMediaRecord, material, readSegment, sampleReport, seconds } from './media-record.mjs'

export function createMediaView(React) {
  const h = React.createElement
  const { useState, useRef, useEffect } = React
  const note = text => h('div', { className: 'v4-meta' }, text)
  const button = (label, onClick, disabled, className) => h('button', {
    key: label, type: 'button', disabled, onClick, className,
  }, label)

  function Editor({ snapshot, run, write, prefill, active, baseline, cancel, t, perform, setFeedback }) {
    const canRead = typeof globalThis.window?.URL?.createObjectURL === 'function'
    const [form, setForm] = useState({
      source: '', start: '', end: '', clue: '', observation: '', sameScene: false,
      steps: baseline?.entry.steps || '', goal: baseline?.entry.goal || '',
    })

    const [file, setFile] = useState(null)
    const [clip, setClip] = useState(null)
    const [scan, setScan] = useState(null)
    const [scanning, setScanning] = useState(false)
    const [unavailable, setUnavailable] = useState(false)
    const disabled = scanning || !active
    const video = useRef(null)
    const task = useRef(null)
    useEffect(() => () => { if (file) window.URL.revokeObjectURL(file.url) }, [file])
    useEffect(() => {
      if (!active) video.current?.pause()
      return () => task.current?.abort()
    }, [active, file])

    function select(input) {
      const selected = input.files?.[0]
      if (!selected) return
      input.value = ''
      setFeedback(null)
      setUnavailable(false)
      setScan(null)
      setClip(null)
      setForm({ ...form, sameScene: false, observation: '', source: selected.name, start: '', end: '' })
      try {
        const url = window.URL.createObjectURL(selected)
        setFile({ url, name: selected.name, size: selected.size, modified: selected.lastModified })
      } catch {
        setFile(null)
        setUnavailable(true)
      }
    }
    function loaded(el) {
      if (!Number.isFinite(el.duration) || !el.videoWidth || el.duration < 0.001) return setUnavailable(true)
      const { name, size, modified } = file
      const duration = Math.floor(el.duration * 1000) / 1000
      setClip({ name, size, modified, duration, width: el.videoWidth, height: el.videoHeight })
      setForm(prev => ({ ...prev, start: '0', end: String(Math.min(2, duration)) }))
    }

    async function extract() {
      const controller = new AbortController()
      task.current = controller
      setFeedback(null)
      setScan(null)
      setScanning(true)
      try {
        const range = readSegment(form, clip.duration, t)
        const result = await sampleChanges(video.current, range, controller.signal, t)
        if (!controller.signal.aborted) setScan(result)
      } catch (e) {
        if (!controller.signal.aborted) setFeedback({ error: e.message })
      } finally {
        setScanning(false)
      }
    }

    function submit(save) {
      return perform(async () => {
        const entry = material(form, clip, scan, baseline, t)
        if (!save) return prefill(draft(run.map, { entry, head: snapshot.head ?? '' }, baseline, t))
        await write({ op: 'record', section: 'media', entry })
        return t('片段记录已保存。', 'Segment recorded.')
      })
    }
    function update(key, value) {
      if (key === 'start' || key === 'end') setScan(null)
      setFeedback(null)
      const sameScene = form.sameScene && !['source', 'start', 'end', 'steps', 'goal'].includes(key)
      setForm({ ...form, sameScene, [key]: value })
    }
    const field = (key, label, type) => h('label', null, label,
      h(type ? 'input' : 'textarea', {
        type, 'aria-label': label, value: form[key], disabled, step: type === 'number' ? 0.001 : undefined,
        maxLength: key === 'source' ? 512 : 1000, rows: 2,
        style: { width: '100%', boxSizing: 'border-box' },
        onChange: event => update(key, event.target.value),
      }))
    return h('div', { className: 'v4-stack' },
      baseline && h('div', { className: 'v4-card' },
        h('strong', null, t('修后对照 · ', 'Compare against ') + baseline.entry.source + ' · ' + interval(baseline.entry) + ' s'),
        note(baseline.entry.observation || baseline.entry.clue),
        note(sampleReport(baseline.entry.scan, t)),
        button(t('取消对照', 'Cancel comparison'), cancel, disabled)),
      note(t('仅在本机预览，不上传、不自动转写音频。保存文字和采样摘要，不保存视频。',
        'Local preview only. No uploads or transcription. Saves notes and sample statistics, never video.')),
      canRead && h('input', {
        type: 'file', accept: 'video/*', 'aria-label': t('选择本地录屏', 'Choose local recording'), disabled,
        style: { width: '100%', boxSizing: 'border-box' }, onChange: e => select(e.target),
      }),
      canRead && !file && !unavailable && note(t('尚未读取视频。可先填写素材位置与线索。', 'No video loaded. You can enter a reference and clues first.')),
      (!canRead || unavailable) && note(t('无法读取本地视频，可填写线索。请检查格式与宿主权限。',
        'Cannot read this video. Check the format and host permissions, or enter clues manually.')),
      file && h('video', {
        key: file.url, src: file.url, ref: video, preload: 'auto', controls: !scanning, muted: true, playsInline: true,
        disableRemotePlayback: true, controlsList: 'noremoteplayback',
        style: { width: '100%', maxHeight: 240 }, onLoadedData: e => loaded(e.currentTarget),
        onError: () => { setUnavailable(true); setClip(null); setScan(null) },
      }),
      clip && note(clip.width + ' × ' + clip.height + ' · ' + seconds(clip.duration) + ' s'),
      field('source', t('素材位置', 'Source'), 'text'),
      note(t('填写文件名或项目内相对路径。', 'Use a filename or project-relative path.')),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 6 } },
        field('start', t('起点（秒）', 'Start (s)'), 'number'), field('end', t('终点（秒）', 'End (s)'), 'number')),
      clip && note(t('建议选择不超过 2 秒的片段，每秒约采样 60 次，共最多 120 次。', 'For best results select up to 2 seconds. About 60 samples/s, capped at 120.')),
      clip && button(scanning ? t('提取中…', 'Sampling…') : t('提取片段变化', 'Sample changes'), extract, disabled),
      scan && h('div', { className: 'v4-stack' },
        note(sampleReport(scan, t)),
        note(t('画面变化不代表缺陷，抽样可能漏帧。', 'Changes may be expected. Sampling can miss frames.')),
        h('div', { className: 'v4-row' }, scan.peaks.map(peak =>
          button(t('定位 ' + seconds(peak.time) + ' 秒', 'Seek ' + seconds(peak.time) + ' s'), () => {
            video.current.pause()
            video.current.currentTime = peak.time
          }, disabled)))),
      field('clue', t('口述原话或备注', 'Spoken words or notes')),
      field('observation', t('人工核对的观察', 'Manually checked observation')),
      field('steps', t('复现步骤与条件', 'Steps and conditions')),
      field('goal', t('验收目标', 'Acceptance target')),
      baseline && h('label', null, h('input', {
        type: 'checkbox', checked: form.sameScene, disabled, onChange: e => update('sameScene', e.target.checked),
      }), t('已按修前条件复现同一场景', 'Reproduced the same scenario under the original conditions')),
      h('div', { className: 'v4-row' },
        button(t('保存片段记录', 'Save segment'), () => submit(true), disabled, 'v4-primary'),
        button(t('填入草稿', 'Fill draft'), () => submit(false), disabled)))
  }

  function Clips(props) {
    const { run, language, active } = props
    const [comparisonId, setComparisonId] = useState(null)
    const [pending, setPending] = useState(false)
    const [feedback, setFeedback] = useState(null)
    const t = (zh, en) => language === 'en' ? en : zh
    const records = (run.records ?? []).filter(isMediaRecord)
    const byId = new Map(records.map(record => [record.requestId, record]))
    const selected = byId.get(comparisonId)
    async function perform(action) {
      setPending(true)
      setFeedback(null)
      try { setFeedback({ notice: await action() }) }
      catch (e) { setFeedback({ error: e?.message || String(e) }) }
      finally { setPending(false) }
    }
    async function prefill(text) {
      const result = await props.prefill(text)
      if (result?.status === 'filled') return t('已填入草稿，未发送。', 'Draft filled. Not sent.')
      if (result?.status === 'requested') return t('已请求填入，未发送。请核对聊天输入框。', 'Draft requested. Not sent. Check the composer.')
      throw new Error(t('无法确认是否填入，请检查输入框。', 'Draft result unknown. Check the composer.'))
    }
    function compare(id) {
      setFeedback(null)
      setComparisonId(id)
    }
    return h('div', { className: 'v4-stack', style: { overflowWrap: 'anywhere', minWidth: 0 } },
      h(Editor, { ...props, active: active && !pending, key: selected?.requestId ?? null, t, baseline: selected,
        cancel: () => compare(null), perform, prefill, setFeedback }),
      feedback?.error && h('div', { role: 'alert' }, feedback.error),
      feedback?.notice && h('div', { role: 'status' }, feedback.notice),
      records.slice().reverse().map(record => {
        const { requestId, entry, head, at } = record
        const linked = byId.get(entry.baselineId)
        const before = linked?.entry.baselineId === null ? linked : null
        return h('div', { className: 'v4-card', key: requestId },
          h('strong', null, (entry.baselineId ? t('修后对照 · ', 'After · ') : t('修前 · ', 'Before · ')) + entry.source + ' · ' + interval(entry) + ' s'),
          note([requestId, head, at].filter(v => typeof v === 'string').join(' · ')),
          entry.baselineId && note(t('修前关联 ', 'Before ') + entry.baselineId + (before ? ' · ' + before.entry.source + ' · ' + interval(before.entry) + ' s' : '')),
          !entry.clip && note(t('未读取视频，时段待核实。', 'Video not read. Verify this time range.')),
          note(sampleReport(entry.scan, t)),
          entry.clue && note(t('原话或备注 ', 'Clue ') + entry.clue),
          entry.observation && note(t('人工观察 ', 'Reported observation ') + entry.observation),
          entry.steps && note(t('复现 ', 'Steps ') + entry.steps),
          entry.goal && note(t('目标 ', 'Target ') + entry.goal),
          head !== props.snapshot.head && note(t('旧版本记录，需重验。', 'Earlier revision. Recheck the evidence.')),
          entry.baselineId && !before && note(t('缺少关联的修前记录。', 'Original segment missing.')),
          (!entry.baselineId || before) && button(entry.baselineId ? t('填入对照草稿', 'Draft comparison') : t('填入复现草稿', 'Draft reproduction'),
            () => perform(() => prefill(draft(run.map, record, before, t, head !== props.snapshot.head))), pending || !active),
          !entry.baselineId && !selected && button(t('开始修后对照', 'Compare after fix'), () => compare(requestId), pending || !active))
      }))
  }
  return function MediaView(props) {
    return h(Clips, { ...props, key: JSON.stringify([props.snapshot.projectId, props.run.map]) })
  }
}
