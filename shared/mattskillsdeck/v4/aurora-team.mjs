import { identities } from './aurora-geometry.mjs'
import { createEnsembleMotion } from './aurora-motion.mjs'
import { symbols } from './aurora-symbols.mjs'

// Keep the latest signed work per actor and criterion. A review signature or
// a ticket assignment alone says nothing about who is executing a task.
export function participants(run) {
  if (!run) return []
  const byActor = new Map()
  const criteria = new Map(run.criteria.map(c => [c.id, c]))
  const events = [...run.events].reverse()
  for (const e of events) {
    if (!e.actor || e.unverified || !criteria.has(e.criterion)) continue
    if (!(e.op === 'progress' || (e.op === 'counter' && e.action !== 'define') ||
      (e.op === 'evidence' && !['spec', 'quality'].includes(e.kind)))) continue
    if (!byActor.has(e.actor)) byActor.set(e.actor, new Map())
    const duties = byActor.get(e.actor)
    if (!duties.has(e.criterion)) duties.set(e.criterion, { item: criteria.get(e.criterion), event: e })
  }
  return [...byActor].map(([name, duties]) => ({ name, duties: [...duties.values()] }))
}

export function createArt(React) {
  const { createElement: h, useEffect, useRef, useState } = React
  const { icon, control, mark } = symbols(h)
  function useReduced() {
    const [quiet, set] = useState(() => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    useEffect(() => {
      const media = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
      if (!media) return
      const change = () => set(media.matches)
      media.addEventListener?.('change', change)
      return () => media.removeEventListener?.('change', change)
    }, [])
    return quiet
  }

  // One canvas at a time. Text, navigation and focus work without graphics.
  function Field({ ids, detail, selected, paused, mono, open, hold = -1, direction = 1 }) {
    const node = useRef(null)
    const motion = useRef(null)
    const key = ids.join(',')
    const last = useRef(selected)
    useEffect(() => {
      if (!globalThis.CanvasRenderingContext2D || !globalThis.ResizeObserver || !globalThis.matchMedia) return
      const host = node.current
      let engine
      try {
        engine = createEnsembleMotion(host, detail ? [selected] : ids, { detail, onFrame(spread) {
          host.style.setProperty('--spread', Math.min(1, Math.max(0, (spread - .56) / .4)).toFixed(2))
        } })
      } catch { host.dataset.unavailable = 'true' }
      motion.current = engine
      last.current = selected
      return () => { engine?.destroy(); motion.current = null }
    }, [key, detail])
    useEffect(() => { motion.current?.pause(paused) }, [key, paused])
    useEffect(() => { motion.current?.mono(mono) }, [key, mono])
    useEffect(() => { motion.current?.setHold(hold) }, [key, hold])
    useEffect(() => { if (!detail) motion.current?.setOpen(open) }, [key, detail, open])
    useEffect(() => {
      if (detail && last.current !== selected) motion.current?.select(selected, direction)
      last.current = selected
    }, [selected, detail, direction])
    const cols = ids.length <= 3 ? ids.length : Math.ceil(Math.sqrt(ids.length))
    const rows = Math.ceil(ids.length / cols)
    return h('span', { className: 'au-field', ref: node, 'aria-hidden': true }, mark(),
      !detail && ids.length <= 25 && ids.map((_, i) => {
        const row = Math.floor(i / cols)
        const n = Math.min(cols, ids.length - row * cols)
        return h('b', { className: 'au-number', key: i, style: {
          left: (50 + (i % cols - (n - 1) / 2) * (ids.length <= 3 ? 30.3 : 100 / cols)) + '%',
          top: ((row + .5) * 100 / rows) + '%',
        } }, String(i + 1).padStart(2, '0'))
      }))
  }

  function Team({ run, t, pinned, pin, paused, pause, mono, gallery }) {
    const people = React.useMemo(() => participants(run), [run])
    const [hover, setHover] = useState(false)
    const [held, hold] = useState(-1)
    const ref = useRef(null)
    const escape = useRef(false)
    const quiet = useReduced()
    const open = pinned || hover
    const label = people.length ? t('参与记录 · ', 'Participants · ') + people.length : t('暂无执行者记录', 'No executor reports')
    const sub = run?.paused ? t('已暂停', 'Paused') : t('实时状态未知', 'Live status unknown')
    const ids = people.length ? people.map((_, i) => i % identities.length) : [0]
    const toggle = () => {
      escape.current = pinned
      pin(!pinned)
      setHover(false)
    }
    const close = () => {
      escape.current = true
      setHover(false); pin(false); hold(-1)
      ref.current?.focus({ preventScroll: true })
    }
    return h('section', { className: 'au-team', 'aria-label': t('智能体协作', 'Agent collaboration'),
      onKeyDown: e => { if (e.key === 'Escape' && open) { e.stopPropagation(); close() } },
      onBlur: e => { if (!e.currentTarget.contains(e.relatedTarget)) { setHover(false); escape.current = false } },
      onPointerLeave: e => {
        if (!e.currentTarget.matches(':focus-within')) setHover(false)
        escape.current = false
      },
    },
    h('div', { className: 'au-art' },
      h('button', { ref, type: 'button', className: 'au-core', 'data-aurora-action': 'team', onClick: toggle,
        'aria-label': label + ' · ' + t('点按固定分工', 'Pin participants'), 'aria-expanded': open, 'aria-pressed': pinned,
        onPointerEnter: e => { if (people.length && e.pointerType === 'mouse' && !escape.current) setHover(true) },
        onFocus: e => { if (people.length && !escape.current && e.target.matches(':focus-visible')) setHover(true) },
      }, h(Field, { ids, open: open && !!people.length, paused, mono, hold: held }))),
    h('div', { className: 'au-art-tools' },
      control('gallery', t('16 种形态', '16 forms'), 'spark', gallery),
      h('button', { className: 'au-caption', type: 'button', onClick: toggle, 'aria-expanded': open },
        icon('users', 15), label, people.length > 0 && h('span', null, sub), icon(open ? 'up' : 'down', 14)),
      !quiet && control('pause', paused ? t('恢复动效', 'Resume motion') : t('暂停动效', 'Pause motion'),
        paused ? 'play' : 'pause', () => pause(!paused), { 'aria-pressed': paused })),
    open && h('div', { className: 'au-roster' },
      !people.length && h('p', null, t('工厂还没有执行者回报。可以在形态库里观看分化。', 'No execution reports yet. Explore the form gallery.')),
      people.map(({ name, duties }, index) =>
        h('details', { key: name, 'data-aurora-actor': index, onFocus: () => hold(index), onBlur: () => hold(-1),
          onPointerEnter: () => hold(index), onPointerLeave: () => hold(-1) },
        h('summary', null, h('small', { className: 'au-index' }, String(index + 1).padStart(2, '0')),
          h('b', null, name), h('span', null, duties[0].event.criterion + ' · ' +
          t.label(duties[0].event.state || duties[0].event.result || duties[0].event.op)), h('time', null, t.time(duties[0].event.at))),
        duties.map(({ item, event }) => h('div', { key: item.id, className: 'au-duty' },
          h('strong', null, item.id + ' · ' + item.text),
          h('small', null, t.label(event.state || event.result || event.op), ' · r', event.revision, ' · ', t.time(event.at)),
          (event.note || event.actual) && h('p', null, event.note || event.actual)))))))
  }

  function Gallery({ t, paused, pause, mono, setMono, close }) {
    const [index, setIndex] = useState(0)
    const [direction, setDirection] = useState(1)
    const [tour, play] = useState(false)
    const quiet = useReduced()
    const [visible, setVisible] = useState(!document.hidden)
    useEffect(() => {
      const visibility = () => setVisible(!document.hidden)
      document.addEventListener('visibilitychange', visibility)
      return () => document.removeEventListener('visibilitychange', visibility)
    }, [])
    useEffect(() => {
      if (!tour || paused || quiet || !visible) return
      const timer = setTimeout(() => {
        if (index === identities.length - 1) play(false)
        else { setDirection(1); setIndex(index + 1) }
      }, 3500)
      return () => clearTimeout(timer)
    }, [index, tour, quiet, paused, visible])
    const choose = (id, delta) => {
      play(false)
      setDirection(delta || id - index)
      setIndex((id + identities.length) % identities.length)
    }
    return h('section', { className: 'au-gallery', onKeyDown: e => {
      if (e.key === 'Escape') close()
      if (e.key === 'ArrowLeft') choose(index - 1, -1)
      if (e.key === 'ArrowRight') choose(index + 1, 1)
    } },
    h('div', { className: 'au-row' }, control('back', t('返回工作台', 'Back to home'), 'left', close),
      h('h2', null, t('16 种形态', '16 forms')), h('span', { className: 'au-end' }, index + 1, ' / 16')),
    h('div', { className: 'au-art' }, h(Field, { ids: [0], detail: true, selected: index, direction, paused, mono })),
    h('h1', { 'aria-live': 'polite' }, identities[index][0], t(' · ' + identities[index][1], '')),
    h('p', null, t(identities[index][2], 'Original particle study')),
    h('div', { className: 'au-actions' },
      control('previous', t('上一个', 'Previous'), 'left', () => choose(index - 1, -1)),
      !quiet && h('button', { className: 'au-primary', type: 'button', 'data-aurora-action': 'play',
        onClick: () => {
          if (tour) { play(false); pause(true) }
          else { if (index === 15) setIndex(0); pause(false); play(true) }
        } }, icon(tour ? 'pause' : 'play'), tour ? t('暂停', 'Pause') : t('逐个播放', 'Play sequence')),
      control('next', t('下一个', 'Next'), 'chevron', () => choose(index + 1, 1)),
      h('button', { type: 'button', className: 'au-ghost', 'aria-pressed': mono,
        onClick: () => setMono(!mono) }, t('单色', 'Mono'))),
    h('div', { className: 'au-grid' }, identities.map(([name, title], id) =>
      h('button', { key: name, type: 'button', 'data-aurora-form': id, 'aria-pressed': index === id,
        onClick: () => choose(id) }, h('small', null, String(id + 1).padStart(2, '0')), t(title, name)))),
    h('p', null, t('形态仅用于视觉区分。参与人数不限。', 'Forms are visual identifiers. Team size is unrestricted.')))
  }
  return { Team, Gallery }
}
