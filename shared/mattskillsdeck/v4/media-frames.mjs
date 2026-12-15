// Seek to sample centres. Times are requested positions, not decoded frame PTS.
function seek(video, time, signal, t) {
  return new Promise((resolve, reject) => {
    function finish(error) {
      clearTimeout(timeout)
      signal.removeEventListener('abort', aborted)
      video.removeEventListener('seeked', ready)
      video.removeEventListener('error', failed)
      if (error) reject(error)
      else resolve()
    }
    const aborted = () => finish(signal.reason)
    const failed = () => finish(new Error(t('无法定位该帧，请缩短区间或改用可定位的视频。', 'Cannot seek. Try a shorter range or a seekable video.')))
    const ready = () => video.readyState >= 2 && Math.abs(video.currentTime - time) < 0.002 ? finish() : failed()
    const timeout = setTimeout(failed, 4000)
    signal.addEventListener('abort', aborted)
    video.addEventListener('seeked', ready)
    video.addEventListener('error', failed)
    try { video.currentTime = time } catch { failed() }
  })
}

export async function sampleChanges(video, { start, end }, signal, t, reader = null) {
  const canvas = video.ownerDocument.createElement('canvas')
  const w = reader?.width ?? video.videoWidth, h = reader?.height ?? video.videoHeight
  const scale = Math.min(1, 240 / Math.max(w, h))
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error(t('无法提取视频帧，可播放后手动记录观察。', 'Frame sampling is unavailable. Play the video and enter observations manually.'))
  const count = Math.max(2, Math.min(120, Math.ceil(60 * (end - start))))
  let previous
  const changes = []
  const times = Array.from({ length: count }, (_, i) => start + (end - start) * (i + 0.5) / count)
  function consume(time) {
    const { width, height } = canvas
    const frame = ctx.getImageData(0, 0, width, height).data
    if (previous) {
      let changed = 0
      for (let i = 0; i < frame.length; i += 4) {
        const difference = Math.abs(previous[i] - frame[i]) + Math.abs(previous[i + 1] - frame[i + 1]) + Math.abs(previous[i + 2] - frame[i + 2])
        if (difference >= 72) changed++
      }
      if (changed) changes.push({ time, changed })
    }
    previous = frame
  }
  if (reader) {
    await reader.sample(times, ctx, consume, signal)
  } else {
    video.pause()
    for (const time of times) {
      signal.throwIfAborted()
      await seek(video, time, signal, t)
      signal.throwIfAborted()
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      consume(time)
    }
  }
  const peaks = changes.sort((a, b) => b.changed - a.changed).slice(0, 4).sort((a, b) => a.time - b.time)
  return { count, pixels: canvas.width * canvas.height, peaks }
}
