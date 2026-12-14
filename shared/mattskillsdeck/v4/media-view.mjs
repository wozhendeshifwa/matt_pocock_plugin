import { useDraftVersion } from './draft-version.mjs'
import { sampleChanges } from './media-frames.mjs'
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
    const canRead = typeof globalThis.window?.URL?.createObjectURL === 'function'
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
    const disabled = scanning || reading || !active || stale || run.paused
    const video = useRef(null)
    const task = useRef(null)
    useEffect(() => () => { if (file) window.URL.revokeObjectURL(file.url) }, [file])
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
