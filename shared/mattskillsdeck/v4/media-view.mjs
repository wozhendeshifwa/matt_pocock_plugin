import { draftReceipt } from './view-actions.mjs'
import { useDraftVersion } from './draft-version.mjs'
import { sampleChanges } from './media-frames.mjs'
import { openFrameReader } from './media-reader.mjs'
import { draft, interval, isMediaRecord, material, readSegment, sampleReport, seconds, subtitleReport } from './media-record.mjs'
import { readSubtitles } from './media-subtitles.mjs'

export function createMediaView(React) {
  const h = React.createElement
  const { useState, useRef, useEffect } = React
  const note = text => h('div', { className: 'v4-meta' }, text)
  const button = (label, onClick, disabled, className) => h('button', {
    key: label, type: 'button', disabled, onClick, className,
  }, label)

  function DraftActions({ build, label, fillLabel, t, disabled, canPrefill, prefill, perform }) {
    const [expanded, setExpanded] = useState(false)
    let text, problem
    if (expanded) {
      try { text = build() }
      catch (e) { problem = e.message }
    }
    return h('div', { className: 'v4-stack' },
      h('div', { className: 'v4-row' },
        h('button', { type: 'button', 'aria-expanded': expanded, onClick: () => setExpanded(!expanded) },
          (expanded ? t('收起', 'Hide ') : t('预览', 'Preview ')) + label),
        button(fillLabel, () => perform(() => prefill(build())), disabled || !canPrefill)),
      expanded && (problem ? note(problem) : h('textarea', {
        'aria-label': label, readOnly: true, rows: 8, value: text, onFocus: e => e.target.select(),
        style: { width: '100%', minWidth: 0, boxSizing: 'border-box' },
      })))
  }

  function Editor({ snapshot, run, write, prefill, active, baseline, cancel, t, perform, setFeedback, canPrefill, stale }) {
    const version = useDraftVersion(React, snapshot, run, null, !!baseline)
    const canRead = typeof globalThis.window?.URL?.createObjectURL === 'function' || typeof globalThis.VideoDecoder === 'function'
    const [form, setForm] = useState({
      source: '', start: '', end: '', clue: '', observation: '', sameScene: false,
      steps: baseline?.entry.steps || '', goal: baseline?.entry.goal || '',
    })

    const [subtitles, setSubtitles] = useState(null)
    const [subtitleProblem, setSubtitleProblem] = useState('')
    const [reading, setReading] = useState(false)
    const [file, setFile] = useState(null)
    const [clip, setClip] = useState(null)
    const [scan, setScan] = useState(null)
    const [scanning, setScanning] = useState(false)
    const [unavailable, setUnavailable] = useState(false)
    const [frames, setFrames] = useState(false)
    const [position, setPosition] = useState(0)
    const [seeking, setSeeking] = useState(false)
    const reader = useRef(null)
    const preview = useRef(null)
    const disabled = scanning || reading || seeking || !active || stale || run.paused
    const video = useRef(null)
    const task = useRef(null)
    useEffect(() => () => { if (file?.url) window.URL.revokeObjectURL(file.url) }, [file])
    useEffect(() => {
      if (!frames || !file) return
      const job = new AbortController()
      const timer = setTimeout(() => { job.abort(); setUnavailable(true) }, 15000)
      async function open() {
        try {
          const handle = await openFrameReader(file.local, job.signal)
          job.signal.throwIfAborted()
          const first = await handle.draw(preview.current, 0)
          job.signal.throwIfAborted()
          reader.current = handle
          setPosition(first)
          const { width, height, duration } = handle
          const { name, size, lastModified: modified } = file.local
          setClip({ name, size, modified, width, height, duration })
          setForm(prev => ({ ...prev, start: prev.start || '0', end: prev.end || String(Math.min(2, duration)) }))
        } catch {
          if (!job.signal.aborted) { job.abort(); setUnavailable(true) }
        } finally { clearTimeout(timer) }
      }
      open()
      return () => { clearTimeout(timer); job.abort(); reader.current = null }
    }, [file, frames])
    useEffect(() => {
      if (!active) video.current?.pause()
      return () => task.current?.abort()
    }, [active, file])

    function clearSubtitles() {
      setFeedback(null)
      setSubtitleProblem('')
      setSubtitles(null)
    }
    async function importSubtitles(input) {
      const file = input.files?.[0]
      if (!file) return
      version.touch()
      input.value = ''
      clearSubtitles()
      setReading(true)
      try { setSubtitles(await readSubtitles(file, t)) }
      catch (e) { setSubtitleProblem(e.message) }
      finally { setReading(false) }
    }
    function select(input) {
      const selected = input.files?.[0]
      if (!selected) return
      version.touch()
      input.value = ''
      clearSubtitles()
      setUnavailable(false)
      setScan(null)
      setClip(null)
      setForm({ ...form, sameScene: false, observation: '', source: selected.name, start: '', end: '' })
      let url
      try { url = window.URL.createObjectURL(selected) } catch { /* use selected File directly */ }
      setFile({ url, local: selected })
      setFrames(!url)
    }
    function switchToFrames() {
      setClip(null)
      setScan(null)
      setFrames(true)
    }
    async function locate(time, direction = 0) {
      if (!Number.isFinite(time) || time < 0 || time >= clip.duration) {
        return setFeedback({ error: t('定位时间超出视频范围。', 'Time is outside the clip.') })
      }
      if (!frames) {
        video.current.pause()
        video.current.currentTime = time
        return
      }
      setFeedback(null)
      setSeeking(true)
      const handle = reader.current
      try {
        const next = await handle.draw(preview.current, time, direction)
        if (handle === reader.current) setPosition(next)
      } catch {
        if (handle === reader.current) setFeedback({ error: t('无法定位该帧。', 'Cannot seek to this frame.') })
      } finally { setSeeking(false) }
    }
    function loaded(el) {
      if (!Number.isFinite(el.duration) || !el.videoWidth || el.duration < 0.001) return switchToFrames()
      const { name, size, lastModified: modified } = file.local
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
        const result = await sampleChanges(frames ? preview.current : video.current, range, controller.signal, t, reader.current)
        if (!controller.signal.aborted) setScan(result)
      } catch (e) {
        if (!controller.signal.aborted) setFeedback({ error: e.message })
      } finally {
        setScanning(false)
      }
    }

    const currentEntry = () => material(form, clip, scan, baseline, t, subtitles)
    const excerpt = form.start && form.end && subtitleReport({ subtitles, start: +form.start, end: +form.end }, t)
    function save() {
      return perform(async () => {
        const entry = currentEntry()
        await write({ op: 'record', section: 'media', entry })
        return t('片段记录已保存。', 'Segment recorded.')
      })
    }
    function update(key, value) {
      version.touch()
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
      file && !frames && h('video', {
        key: file.url, src: file.url, ref: video, preload: 'auto', controls: !scanning, muted: true, playsInline: true,
        disableRemotePlayback: true, controlsList: 'noremoteplayback',
        style: { width: '100%', maxHeight: 240 }, onLoadedData: e => loaded(e.currentTarget),
        onError: switchToFrames,
      }),
      file && !frames && typeof globalThis.VideoDecoder === 'function' &&
        button(t('切换逐帧查看', 'Switch to frame view'), switchToFrames, disabled),
      frames && !unavailable && h('div', { className: 'v4-stack' },
        !clip && note(t('正在本机解码…', 'Decoding locally…')),
        h('canvas', { ref: preview, hidden: !clip, 'aria-label': t('录屏画面', 'Recording frame'),
          style: { width: '100%', maxHeight: 320, objectFit: 'contain', backgroundColor: '#000' } }),
        clip && note(t('当前帧 ' + seconds(position) + ' 秒', 'Current frame ' + seconds(position) + ' s')),
        clip && h('div', { className: 'v4-row' },
          button(t('上一帧', 'Previous frame'), () => locate(position, -1), disabled || position <= 0),
          button(t('下一帧', 'Next frame'), () => locate(position, 1), disabled),
          button(t('定位到起点', 'Go to start'), () => locate(+form.start), disabled || !form.start))),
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
          button(t('定位 ' + seconds(peak.time) + ' 秒', 'Seek ' + seconds(peak.time) + ' s'), () => locate(peak.time), disabled)))),
      h('label', null, t('本地字幕（可选）', 'Local subtitles (optional)'),
        h('input', { type: 'file', accept: '.vtt,.srt', 'aria-label': t('选择本地字幕', 'Choose local subtitles'),
          disabled, onChange: e => importSubtitles(e.target), style: { width: '100%', boxSizing: 'border-box' } })),
      note(t('VTT / SRT · UTF-8 · 最多 1 MiB。仅引用重叠的前 8 条，每条最多 180 字符。',
        'VTT / SRT · UTF-8 · Up to 1 MiB. Only the first 8 overlapping cues, up to 180 characters each.')),
      reading && note(t('正在读取字幕…', 'Reading subtitles…')),
      subtitleProblem && note(t('未使用字幕。', 'Subtitles skipped. ') + subtitleProblem),
      subtitles && h('div', { className: 'v4-stack' },
        h('div', { className: 'v4-meta', style: { whiteSpace: 'pre-wrap' } },
          excerpt || t('当前时段内没有匹配的字幕。', 'No cues match this range.')),
        button(t('移除字幕', 'Remove subtitles'), clearSubtitles, disabled)),
      field('clue', t('口述原话或备注', 'Spoken words or notes')),
      field('observation', t('人工核对的观察', 'Manually checked observation')),
      field('steps', t('复现步骤与条件', 'Steps and conditions')),
      field('goal', t('验收目标', 'Acceptance target')),
      baseline && h('label', null, h('input', {
        type: 'checkbox', checked: form.sameScene, disabled, onChange: e => update('sameScene', e.target.checked),
      }), t('已按修前条件复现同一场景', 'Reproduced the same scenario under the original conditions')),
      version.warning(t, t('已按当前版本重新核对录屏', 'Rechecked recording against current version'), disabled,
        () => { setForm({ ...form, sameScene: false }); setFeedback(null) }),
      button(t('保存片段记录', 'Save segment'), save, disabled || version.changed, 'v4-primary'),
      h(DraftActions, {
        build: () => draft(run.map, { entry: currentEntry(), head: version.head ?? '' }, baseline, t, version.changed),
        label: t('录屏草稿', 'Recording draft'), fillLabel: t('填入草稿', 'Fill draft'), disabled: disabled || version.changed, canPrefill, perform, prefill, t,
      }))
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
    const canPrefill = props.canPrefill !== false && typeof props.prefill === 'function'
    const capability = useRef(0)
    useEffect(() => {
      capability.current++
      setFeedback(null)
    }, [canPrefill, props.snapshot.head])
    async function perform(action) {
      const current = capability.current
      setPending(true)
      setFeedback(null)
      try {
        const notice = await action()
        if (current === capability.current) setFeedback({ notice })
      } catch (e) { setFeedback({ error: e?.message || String(e) }) }
      finally { setPending(false) }
    }
    async function prefill(text) {
      return draftReceipt(await props.prefill(text), t)
    }
    function compare(id) {
      setFeedback(null)
      setComparisonId(id)
    }
    return h('div', { className: 'v4-stack', style: { overflowWrap: 'anywhere', minWidth: 0 } },
      !canPrefill && note(t('草稿接口不可用。可预览草稿并手动复制。', 'Draft transport unavailable. Preview and copy the text manually.')),
      h(Editor, { ...props, active: active && !pending, key: selected?.requestId ?? null, t, baseline: selected,
        cancel: () => compare(null), perform, prefill, setFeedback, canPrefill }),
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
          entry.subtitles && note(subtitleReport(entry, t)),
          entry.clue && note(t('原话或备注 ', 'Clue ') + entry.clue),
          entry.observation && note(t('人工观察 ', 'Reported observation ') + entry.observation),
          entry.steps && note(t('复现 ', 'Steps ') + entry.steps),
          entry.goal && note(t('目标 ', 'Target ') + entry.goal),
          head !== props.snapshot.head && note(t('旧版本记录，需重验。', 'Earlier revision. Recheck the evidence.')),
          entry.baselineId && !before && note(t('缺少关联的修前记录。', 'Original segment missing.')),
          (!entry.baselineId || before) && h(DraftActions, {
            build: () => draft(run.map, record, before, t, head !== props.snapshot.head),
            label: entry.baselineId ? t('对照草稿', 'Comparison draft') : t('复现草稿', 'Reproduction draft'),
            fillLabel: entry.baselineId ? t('填入对照草稿', 'Draft comparison') : t('填入复现草稿', 'Draft reproduction'),
            disabled: pending || !active || props.stale || run.paused, canPrefill, prefill, perform, t,
          }),
          !entry.baselineId && !selected && button(t('开始修后对照', 'Compare after fix'), () => compare(requestId), pending || !active))
      }))
  }
  return function MediaView(props) {
    return h(Clips, { ...props, key: JSON.stringify([props.snapshot.projectId, props.run.map]) })
  }
}
