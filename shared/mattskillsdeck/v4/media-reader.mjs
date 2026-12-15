// Only consume the File explicitly selected in this panel. No URL source, audio or transport.
export async function openFrameReader(file, signal) {
  const { Input, BlobSource, VideoSampleSink, WEBM, MP4 } = await import('./mediabunny-1.66.7.mjs')
  signal.throwIfAborted()
  const input = new Input({ source: new BlobSource(file), formats: [WEBM, MP4] })
  const release = () => input.dispose()
  signal.addEventListener('abort', release, { once: true })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !await track.canDecode()) throw new Error('Unsupported codec')
    const width = await track.getDisplayWidth(), height = await track.getDisplayHeight()
    const first = await track.getFirstTimestamp()
    const duration = Math.round((await track.computeDuration() - first) * 1000) / 1000
    if (!(width > 0 && height > 0 && width * height <= 36e6 && Number.isFinite(duration) && duration > 0)) {
      throw new Error('Invalid video track')
    }
    const sink = new VideoSampleSink(track)
    async function draw(canvas, position, direction = 0) {
      const ts = first + position
      const render = frame => {
        try {
          signal.throwIfAborted()
          const scale = Math.min(1, 960 / Math.max(width,height))
          canvas.width = Math.max(1, Math.round(width * scale))
          canvas.height = Math.max(1, Math.round(height * scale))
          frame.draw(canvas.getContext('2d'), 0, 0, canvas.width, canvas.height)
          return Math.max(0, frame.timestamp - first)
        } finally { frame.close() }
      }
      if (direction > 0) {
        for await (const frame of sink.samples(ts)) {
          if (frame.timestamp > ts + 0.0000005) return render(frame)
          frame.close()
        }
        return position
      }
      // PTS, not an assumed frame rate. WebCodecs timestamps have microsecond precision.
      const frame = await sink.getSample(Math.max(first, ts - (direction < 0 ? 0.000002 : 0)))
      if (!frame) throw new Error('Missing frame')
      return render(frame)
    }
    async function sample(times, context, consume, abort) {
      let i = 0
      const { width:w, height:h } = context.canvas
      for await (const frame of sink.samplesAtTimestamps(times.map(t => first + t))) {
        if (!frame) throw new Error('Missing frame')
        try {
          signal.throwIfAborted()
          abort.throwIfAborted()
          frame.draw(context, 0, 0, w, h)
          consume(times[i++])
        } finally { frame.close() }
      }
      if (i !== times.length) throw new Error('Incomplete scan')
    }
    return { width, height, duration, draw, sample }
  } catch (error) {
    signal.removeEventListener('abort', release)
    release()
    throw error
  }
}
