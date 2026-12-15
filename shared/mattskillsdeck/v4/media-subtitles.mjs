const maxCues = 8
const maxText = 180
const validName = name => typeof name === 'string' && name.length <= 255 && !/[\\/:\u0000-\u001f]/.test(name) && /\.(vtt|srt)$/i.test(name)

function timestamp(value) {
  const match = /^(?:(\d{2,4}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value)
  if (!match) return NaN
  const [, hours = '0', minutes, seconds, millis] = match
  return +hours * 3600 + +minutes * 60 + +seconds + +millis / 1000
}

export async function readSubtitles(file, t) {
  if (!validName(file.name) || file.size > 1024 * 1024) {
    throw new Error(t('请选择不超过 1 MiB 的本地 UTF-8 字幕。', 'Choose local UTF-8 subtitles up to 1 MiB.'))
  }
  const body = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  const cues = []
  for (const block of body.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)) {
    const lines = block.trim().split('\n')
    if (/^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue
    const index = lines[0].includes('-->') ? 0 : 1
    const timing = /^(\S+)\s+-->\s+(\S+)/.exec(lines[index] || '')
    if (!timing) continue
    const start = timestamp(timing[1]), end = timestamp(timing[2])
    const text = lines.slice(index + 1).join(' ').trim()
    if (start < end && text && !text.includes('-->')) cues.push({ start, end, text })
  }
  if (!cues.length) throw new Error(t('字幕中没有可用的时间段。', 'No timed cues found in these subtitles.'))
  return { name: file.name, cues: cues.sort((a, b) => a.start - b.start) }
}

// Validate both freshly parsed data and stored records. Never spread a complete cue or file into a draft.
export function subtitleExcerpt(source, range) {
  if (!validName(source?.name) || !Array.isArray(source.cues) || !(range.start < range.end)) return null
  let truncated = source.truncated === true
  const cues = []
  for (const cue of source.cues) {
    if (!Number.isFinite(cue?.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.start >= cue.end ||
        cue.start >= range.end || cue.end <= range.start || typeof cue.text !== 'string' || !cue.text.trim()) continue
    if (cues.length === maxCues) { truncated = true; break }
    const { start, end, text } = cue
    const shortened = text.length > maxText
    if (shortened) truncated = true
    cues.push({ start, end, text: shortened ? text.slice(0, maxText - 1).replace(/[\ud800-\udbff]$/, '') + '…' : text })
  }
  return cues.length ? { name: source.name, cues, truncated } : null
}
