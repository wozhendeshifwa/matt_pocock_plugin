import { factoryPrompt } from './factory-prompt.mjs'

const terms = {
  standard: ['常规', 'Standard'], parallel: ['并行', 'Parallel'], persistent: ['持续攻关', 'Persistent'],
  interactive: ['按需交互', 'Ask when needed'], autonomous: ['完全自主、静默输入', 'Autonomous'],
  stage: ['单阶段', 'Current stage'], workflow: ['全流程', 'Full workflow'],
  test: ['测试', 'Tests'], spec: ['规格审查', 'Specification review'], quality: ['质量审查', 'Quality review'],
  codex: ['Codex 原生', 'Native Codex'], dsh: ['DSH 原生', 'Native DSH'],
  prepared: ['已准备', 'Prepared'], ready: ['可接续', 'Ready'], running: ['执行中', 'Running'],
  waiting: ['等待中', 'Waiting'], blocked: ['受阻', 'Blocked'], paused: ['已暂停', 'Paused'],
  stale: ['已过期', 'Out of date'], rework: ['需返工', 'Needs rework'], accepted: ['已验收', 'Accepted'],
  pass: ['通过', 'Pass'], fail: ['失败', 'Fail'], progress: ['进展', 'Progress'], evidence: ['证据', 'Evidence'],
  create: ['创建', 'Create'], pause: ['暂停', 'Pause'], resume: ['解除暂停', 'Resume'],
  revise: ['修订', 'Revision'], record: ['记录', 'Record'],
  acceptance: ['验收', 'Acceptance'], counter: ['反例与修订', 'Counterexamples'],
  media: ['录屏', 'Recording'], experiment: ['试验', 'Experiments'], retro: ['复盘', 'Review'],
}

function wording(language) {
  const t = (zh, en) => language === 'en' ? en : zh
  t.term = key => Object.hasOwn(terms, key) ? t(...terms[key]) : key
  return t
}

function newRequestId() {
  // getRandomValues is also available in opaque-origin webviews.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
}

function createPreparation(React) {
  const h = React.createElement
  return function Preparation({ t, save, disabled, selection }) {
    const [map, setMap] = React.useState(selection?.map || '')
    const [title, setTitle] = React.useState(selection?.title || '')
    const empty = i => ({ id: 'c' + (i + 1), text: '', needs: ['test'], dependsOn: [] })
    const [criteria, setCriteria] = React.useState([empty(0)])
    const update = (index, patch) => setCriteria(items => items.map((item, i) => i === index ? { ...item, ...patch } : item))
    function toggle(i, field, id, label) {
      const ids = criteria[i][field]
      const checked = ids.includes(id)
      return h('label', { key: id },
        h('input', {
          type: 'checkbox', 'aria-label': criteria[i].id + ' ' + label, checked,
          onChange: () => update(i, { [field]: checked ? ids.filter(key => key !== id) : [...ids, id] }),
        }), label)
    }
    const [mode, setMode] = React.useState('autonomous')
    const [scope, setScope] = React.useState('workflow')
    const [strategy, setStrategy] = React.useState('standard')
    const input = (label, value, set, attrs) => h('label', null, label,
      h('input', { ...attrs, 'aria-label': label, value, onChange: e => set(e.target.value), required: true }))
    const select = (label, value, set, choices) => h('label', null, label,
      h('select', { 'aria-label': label, value, onChange: e => set(e.target.value) },
        choices.map(id => h('option', { key: id, value: id }, t.term(id)))))
    return h('form', {
      className: 'v4-card', onSubmit: e => {
        e.preventDefault()
        if (disabled) return
        save({
          op: 'create', map, title: title.trim(), mode, scope, strategy,
          criteria: criteria.map(item => ({ ...item, text: item.text.trim() })),
        })
      },
    },
      h('strong', null, t('准备地图运行', 'Prepare a map run')),
      h('div', { className: 'v4-meta' }, t('关联现有地图编号，仅保存到当前项目。', 'Link an existing map number. Saves only in this project.')),
      input(t('地图编号', 'Map number'), map, setMap, { inputMode: 'numeric', pattern: '[1-9][0-9]*', maxLength: 16 }),
      input(t('交付目标', 'Goal'), title, setTitle, { maxLength: 300 }),
      select(t('执行模式', 'Decisions'), mode, setMode, ['interactive', 'autonomous']),
      select(t('执行范围', 'Scope'), scope, setScope, ['stage', 'workflow']),
      select(t('执行策略', 'Strategy'), strategy, setStrategy, ['standard', 'parallel', 'persistent']),
      h('div', { className: 'v4-meta' }, {
        standard: t('按依赖逐项推进。', 'Work through dependencies in order.'),
        parallel: t('独立工作并行，冲突和集成串行。', 'Run independent work in parallel. Integrate in order.'),
        persistent: t('宿主会话内持续复查等待项，保存检查点。', 'Recheck waits and save checkpoints while the host session is active.'),
      }[strategy]),
      h('div', { className: 'v4-meta' }, t('每项需测试和独立的规格、质量审查。另勾选要求原生验证的宿主。', 'Each criterion needs tests and independent specification and quality reviews. Select required native checks.')),
      criteria.map((item, i) => h('div', { key: item.id, className: 'v4-stack' },
        input(t('验收条件 ', 'Criterion ') + (i + 1), item.text, text => update(i, { text }), { maxLength: 2000 }),
        h('div', { className: 'v4-row' }, toggle(i, 'needs', 'codex', 'Codex'), toggle(i, 'needs', 'dsh', 'DSH')),
        i > 0 && h('div', { className: 'v4-row' }, criteria.slice(0, i).map(prior =>
          toggle(i, 'dependsOn', prior.id, t('依赖 ', 'After ') + prior.id))))),
      h('div', { className: 'v4-row' },
        h('button', { type: 'button', disabled: disabled || criteria.length >= 100, onClick: () => setCriteria([...criteria, empty(criteria.length)]) },
          t('添加验收条件', 'Add criterion')),
        criteria.length > 1 && h('button', { type: 'button', disabled, onClick: () => setCriteria(criteria.slice(0, -1)) },
          t('移除最后一项', 'Remove last'))),
      h('button', { className: 'v4-primary', type: 'submit', disabled }, t('保存运行', 'Save run')))
  }
}

export function createFactoryView(React, extensions = {}) {
  const h = React.createElement
  const Preparation = createPreparation(React)
  const sections = Object.entries(extensions).map(([key, create]) => [key, create(React)])
  function RunSections({ t, ...props }) {
    const [section, setSection] = React.useState('acceptance')
    const [visited, setVisited] = React.useState([])
    return h('div', { className: 'v4-stack' },
      sections.length > 0 && h('div', { className: 'v4-row' },
        ['acceptance', ...Object.keys(extensions)].map(id => h('button', {
          type: 'button', key: id, 'aria-pressed': section === id,
          onClick() {
            setSection(id)
            if (!visited.includes(id)) setVisited([...visited, id])
          },
        }, t.term(id)))),
      section === 'acceptance' && h(Evidence, { t, ...props }),
      sections.map(([id, Component]) => visited.includes(id) && h('div', { key: id, hidden: section !== id },
        h(Component, { ...props, active: props.active && section === id }))))
  }
  function report(t, entry, key) {
    return h('div', { className: 'v4-stack v4-report', key },
      h('span', { className: 'v4-meta' }, [
        entry.at, entry.criterion, t.term(entry.op), t.term(entry.kind), t.term(entry.state),
        t.term(entry.result), entry.actor, entry.head,
      ].filter(Boolean).join(' · ')),
      entry.note || entry.proof,
      entry.op && h('details', null,
        h('summary', null, t('查看原记录', 'Show original')),
        h('pre', null, JSON.stringify(entry, null, 2))))
  }
  function Evidence({ t, run, snapshot, stale }) {
    return h('div', { className: 'v4-stack' },
      h('strong', null, t('验收与证据', 'Acceptance and evidence'), !stale && ' · ' +
        run.criteria.filter(item => item.status === 'accepted').length + ' / ' + run.criteria.length),
      h('details', { className: 'v4-meta' },
        h('summary', null, t('基线与版本', 'Baseline and version'), ' · r', snapshot.revision),
        t('基线 ', 'Baseline '), run.baseline, h('br'),
        t('读取时版本 ', 'Last read version '), snapshot.head),
      run.criteria.map(item => h('article', { key: item.id, className: 'v4-card' },
        h('strong', null, item.id + ' · ' + item.text),
        h('div', null, [stale ? t('待核对', 'Unverified') : t.term(item.status), item.actor, item.note].filter(Boolean).join(' · ')),
        item.dependsOn?.length > 0 && h('div', null, t('依赖 ', 'Depends on '), item.dependsOn.join(', ')),
        item.missing.length > 0 && h('div', null, t('缺少 ', 'Missing ') + item.missing.map(t.term).join(' · ')),
        item.evidence?.map((entry, i) => report(t, entry, i)))),
      h('details', null,
        h('summary', null, t('运行历史', 'Run history') + ' (' + run.events.length + ')'),
        [...run.events].reverse().map(entry => report(t, entry, entry.revision))))
  }
  return function FactoryView({ port, host, active, buildId, selection, language = 'zh' }) {
    const t = wording(language)
    const [snapshot, setSnapshot] = React.useState(null)
    const [map, setMap] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [notice, setNotice] = React.useState('')
    const [stale, setStale] = React.useState(false)
    const pending = React.useRef(null)
    const current = React.useRef(null)
    const disabled = !active || busy || stale
    const run = snapshot?.runs.find(item => item.map === map)
    const paused = run?.paused || run?.status === 'paused'
    let prompt, unavailable
    if (run) {
      try { prompt = factoryPrompt(snapshot, run, { host, language }) }
      catch (err) { unavailable = err.message }
    }
    const mayDraft = Boolean(prompt && !paused && !stale && run.status !== 'accepted')
    React.useLayoutEffect(() => {
      current.current = { active, snapshot, map }
      return () => { current.current = null }
    }, [active, snapshot, map])
    React.useLayoutEffect(() => {
      if (selection) setMap(selection.map)
      setNotice('')
    }, [selection])
    function checkSnapshot(next) {
      if (!next?.projectId || !Array.isArray(next.runs) || !Number.isInteger(next.revision) || !next.head ||
        (snapshot && next.projectId !== snapshot.projectId)) {
        throw new Error(t('无法确认项目或运行记录。', 'Cannot verify project or run data.'))
      }
      return next
    }
    async function perform(task, reading = false) {
      const allow = () => current.current?.active && (reading || current.current.map === map) && current.current.snapshot === snapshot
      if (!allow() || pending.current || (!reading && stale)) throw new Error(t('请刷新后重试。', 'Refresh and try again.'))
      const token = pending.current = {}
      setBusy(true)
      setError('')
      setNotice('')
      const verify = () => {
        if (pending.current !== token || !allow()) throw new Error(t('运行已切换。', 'Run changed.'))
      }
      try { return await task(verify) }
      catch (err) {
        if (pending.current === token) {
          setStale(true)
          setError(String(err.message || err) + t(' 请先刷新核对，不会自动重试。', ' Refresh first. No automatic retry.'))
        }
        throw err
      } finally {
        if (pending.current === token) { pending.current = null; setBusy(false) }
      }
    }
    // The view reports failures. Extensions also get a rejected promise so
    // they can keep their draft or selection open.
    const handled = promise => promise.catch(() => {})
    function refresh() {
      return handled(perform(async verify => {
        const next = checkSnapshot(await port.read())
        verify()
        setSnapshot(next)
        // A refresh while editing an unlinked map must not switch to a run
        // that was just created by a different client.
        setMap(previous => previous ?? next.runs[0]?.map ?? '')
        setStale(false)
      }, true))
    }
    React.useEffect(() => {
      if (active) refresh()
      return () => { pending.current = null }
    }, [active, port, selection])
    function write(action) {
      return perform(async verify => {
        const { projectId, revision } = snapshot
        const target = run ? run.map : action.map
        const command = { ...action, projectId, revision, requestId: newRequestId(), map: target, head: snapshot.head }
        // The user can pause a moving workspace. The project and run revision
        // still have to match, and resuming requires a fresh workspace check.
        if (command.op === 'pause') delete command.head
        const next = checkSnapshot(await port.write(command))
        verify()
        setSnapshot(next)
        setMap(target)
        return next
      })
    }
    const save = action => handled(write(action))
    function prefill(text) {
      return perform(async verify => {
        const identity = port.captureTarget?.()
        const latest = checkSnapshot(await port.read())
        verify()
        if (latest.revision !== snapshot.revision || latest.head !== snapshot.head || paused ||
          !latest.runs.some(item => item.map === run.map && !item.paused)) {
          throw new Error(t('运行已变化或暂停。', 'Run changed or is paused.'))
        }
        const result = await port.prefill(text, identity)
        verify()
        if (!['filled', 'requested'].includes(result?.status)) {
          throw new Error(t('无法确认是否填入，请检查输入框。', 'Draft result unknown. Check the composer.'))
        }
        setNotice(result.status === 'filled'
          ? t('已填入草稿，未发送。', 'Draft filled. Not sent.')
          : t('已请求填入，未发送。请核对聊天输入框。', 'Draft requested. Not sent. Check the composer.'))
        return result
      })
    }
    return h('section', { className: 'msd-v4 v4-stack' },
      h('div', { className: 'v4-row' },
        h('strong', null, t('软件工厂', 'Software factory')),
        h('span', { className: 'v4-meta' }, host === 'codex' ? 'Codex' : 'DSH', ' · V4 ', buildId),
        h('button', { type: 'button', onClick: refresh, disabled: busy }, t('刷新', 'Refresh'))),
      error && h('div', { role: 'alert' }, error),
      busy && h('div', { role: 'status' }, t('正在核对项目记录…', 'Checking project records…')),
      notice && h('div', { role: 'status' }, notice),
      snapshot && snapshot.runs.length > 0 && h('select', {
        'aria-label': t('选择运行', 'Select run'), value: run?.map || '', disabled: busy,
        onChange: e => { setMap(e.target.value); setNotice('') },
      }, snapshot.runs.map(item => h('option', { key: item.map, value: item.map }, '#' + item.map + ' · ' + item.title)),
      h('option', { value: '' }, t('＋ 新建运行', '+ New run'))),
      snapshot && !run && h(Preparation, {
        t, save, disabled, key: map, selection: selection?.map === map ? selection : undefined,
      }),
      run && h('section', { className: 'v4-stack' },
        h('strong', null, '#' + run.map + ' · ' + run.title),
        h('div', null, [stale ? t('待核对', 'Unverified') : t.term(run.status), ...[run.strategy, run.mode, run.scope].map(t.term)].join(' · ')),
        !stale && run.next.map((step, i) => h('div', { key: i }, step)),
        unavailable && h('div', { role: 'alert' }, unavailable),
        mayDraft && port.canPrefill === false &&
          h('div', { role: 'alert' }, t('草稿接口不可用，可在下方查看并手动复制。', 'Draft transport unavailable. Preview and copy the text below.')),
        mayDraft && h('details', null,
          h('summary', null, t('预览接续草稿', 'Preview continuation draft')),
          h('textarea', { 'aria-label': t('接续草稿', 'Continuation draft'), value: prompt, readOnly: true, rows: 8 })),
        h('div', { className: 'v4-row' },
          h('button', { type: 'button', className: 'v4-primary', disabled: disabled || !mayDraft || port.canPrefill === false,
            onClick: () => handled(prefill(prompt)) }, t('填入当前聊天', 'Fill current chat')),
          h('button', { type: 'button', disabled: disabled || run.status === 'accepted',
            onClick: () => save({ op: paused ? 'resume' : 'pause', map: run.map }) }, t.term(paused ? 'resume' : 'pause'))),
        h('div', { className: 'v4-meta' }, t('只追加草稿，不发送。暂停会记录在项目中，执行者下次检查时生效。', 'Appends a draft without sending. Pause takes effect when the executor checks status.')),
        h(RunSections, { key: run.map, t, run, snapshot, host, language, active, stale, write, prefill })))
  }
}
