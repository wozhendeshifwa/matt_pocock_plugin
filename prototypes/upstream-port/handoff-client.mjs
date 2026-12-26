function handoffTarget(cwd) {
  try {
    const id = ctx.get('codexActions')?.captureTarget?.()
    const session = id?.threadId || id?.sessionId
    const project = id?.projectRoot || id?.cwd
    if (!session || !handoffCwdMatches(project, cwd)) return null
    return JSON.stringify([session, id.projectId || id.workspaceId, project, id.cwd, id.projectEpoch])
  } catch { return null }
}

// Project epochs are transport-local. Keep the durable keys stable across reloads.
function handoffStorage(target) {
  const [session, workspace, project] = JSON.parse(target)
  const key = 'msd.manual-handoff.' + JSON.stringify([workspace, project])
  const pending = key + '.pending.' + session
  const opened = file => key + '.opened.' + file
  return {
    stamp: () => localStorage.getItem(pending),
    remember: ts => localStorage.setItem(pending, ts),
    opened: file => localStorage.getItem(opened(file)) !== null,
    reserve: file => localStorage.setItem(opened(file), '1'),
  }
}

// The board can stay mounted across chats. Discard stale replies, including
// an initial "latest" lookup that finishes after a new draft is accepted.
async function probeHandoffReady(st) {
  const cwd = st.cwd || st.snapshot?.workspaceRoot
  if (!cwd) return null
  const target = handoffTarget(cwd)
  if (!target || (st.handoffTs && target !== st.handoffOrigin)) return null
  const storage = handoffStorage(target)
  let ts
  try {
    ts = storage.stamp()
    if (ts && !/^\d{8}-\d{6}-\d{3}$/.test(ts)) return null
    if (ts && ts !== st.handoffTs) {
      Object.assign(st, { handoffTs: ts, handoffOrigin: target, handoffFile: null, handoffReady: false })
      watchHandoff(st, ts)
    }
  } catch { return null }
  const probe = st.handoffProbe = {}
  let file = null
  try {
    const reply = ts
      ? await host.call('wf.handoffResolve', { cwd, name: ts + '*' })
      : await host.call('wf.handoffLatest', { cwd })
    if (reply?.ok && typeof reply.file === 'string' && !/[\\/\x00-\x1f]/.test(reply.file) &&
        /\.md$/i.test(reply.file) && (!ts || reply.file.startsWith(ts + '-'))) file = reply.file
  } catch { /* A failed lookup must never open another document. */ }
  if (target !== handoffTarget(cwd) || probe !== st.handoffProbe || ts !== (st.handoffTs ?? null) || !handoffCwdMatches(cwd, st.cwd || st.snapshot?.workspaceRoot)) return null
  if (file) {
    try { if (storage.opened(file)) st.handoffOpened = file } catch { file = null }
  }
  if (target !== st.handoffTarget || file !== st.handoffFile || cwd !== st.handoffFileCwd) {
    Object.assign(st, { handoffTarget: target, handoffFile: file, handoffFileCwd: cwd, handoffReady: !!file })
    emit(st)
  }
  return file === st.handoffOpened ? null : file
}

// Resume the same bounded lookup after a sidebar reload. Never open from a timer.
function watchHandoff(st, ts) {
  let remaining = 120
  const poll = async () => {
    if (st.handoffTs !== ts || st.handoffFile || remaining-- <= 0) return
    if (!st.handoffSearching && await probeHandoffReady(st)) return
    timer.timeout(poll, 5000)
  }
  timer.timeout(poll, 5000)
}

function HandoffButtons({ st, sid }) {
  const operations = ctx.get('draftOperations')
  React.useSyncExternalStore(operations.subscribe, operations.getSnapshot)
  const ref = React.useRef(null)
  React.useEffect(() => {
    const panel = ref.current.closest('[data-mattskills-panel="board"]')
    const check = () => {
      if (!panel?.hidden && !st.handoffSearching) probeHandoffReady(st)
    }
    check()
    if (!panel) return
    const observer = new MutationObserver(check)
    observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] })
    return () => observer.disconnect()
  }, [st, st.cwd, sid])
  const actions = ctx.get('codexActions')
  const target = handoffTarget(st.cwd)
  const ready = st.handoffReady && st.handoffFile && st.handoffFile !== st.handoffOpened &&
    handoffCwdMatches(st.handoffFileCwd, st.cwd) &&
    target && target === st.handoffTarget && (!st.handoffTs || target === st.handoffOrigin)
  const button = { type: 'button', className: 'dsws-btn' }
  return React.createElement(React.Fragment, null,
    React.createElement('button', { ...button, ref, disabled: operations.pending, onClick: () => doHandoff(st) }, tr('nav.handoff')),
    React.createElement('button', { ...button, disabled: operations.pending || !ready || !canFillIssueActionDraft(actions, 'new'),
      'data-handoff-file': ready && !operations.pending ? st.handoffFile : undefined,
      onClick: () => doHandoffOpen(st) }, promptLang() === 'en' ? 'Accept handoff' : '接受交接'))
}

// Inlined in the shared renderer. A draft requests a skill when the user
// sends it. Creating the editable draft does not run skill maintenance.
async function fillHandoff(st, target) {
  const operations = ctx.get('draftOperations')
  const token = operations.begin()
  if (!token) return
  const en = promptLang() === 'en'
  try {
    const expectedIdentity = ctx.get('codexActions')?.captureTarget?.()
    const project = expectedIdentity?.projectRoot || expectedIdentity?.cwd || st.cwd || st.snapshot?.workspaceRoot
    if (!project || (st.cwd && !handoffCwdMatches(project, st.cwd))) {
      throw new Error(en ? 'Check the current project first.' : '请先核对当前项目。')
    }
    const session = expectedIdentity?.threadId || expectedIdentity?.sessionId
    const origin = handoffTarget(project)
    if (!origin) throw new Error(en ? 'Check the current chat.' : '请先核对当前聊天。')
    const creating = target === 'active'
    const ts = creating ? timeStampStr() : st.handoffTs
    const storage = handoffStorage(origin)
    let text, beforeOpen
    if (creating) {
      text = promptText('tpl.handoff1', { project, ts, targetSession: session })
    } else {
      if (origin !== st.handoffTarget || (ts && st.handoffOrigin !== origin)) {
        throw new Error(en ? 'Return to the original chat to continue.' : '请回到发起交接的聊天中接续。')
      }
      const expected = st.handoffFile
      if (!expected || expected === st.handoffOpened || !handoffCwdMatches(st.handoffFileCwd, project)) return
      st.handoffSearching = true
      const file = await probeHandoffReady(st)
      if (file !== expected) return flash(st, tr('toast.handoffGrey'), 'warn')
      // A host can open the session even if the draft receipt is lost.
      beforeOpen = () => {
        if (storage.opened(file) || storage.stamp() !== (ts ?? null) || origin !== handoffTarget(project)) {
          throw new Error(tr('toast.handoffGrey'))
        }
        storage.reserve(file)
        st.handoffOpened = file
      }
      text = promptText('tpl.handoff2', { project, file, path: absHandoffPath(project, file) })
    }
    // Codex performs asynchronous identity checks before dispatch. DSH opens
    // synchronously on entry into the verified workspace draft adapter.
    const actions = ctx.get('codexActions')
    if (beforeOpen && !actions.capabilities.supportsBeforeOpen) {
      if (!canFillIssueActionDraft(actions, 'new') || (actions.host === 'dsh' &&
          typeof ctx.get('uiWorkspace')?.connectWorkspace !== 'function')) {
        throw new Error(en ? 'New chat unavailable.' : '当前无法打开新会话。')
      }
      beforeOpen()
    }
    const result = await sendIssueActionDraft(st, target, text, { expectedIdentity, operationToken: token, beforeOpen })
    if (creating) {
      // A failed or ambiguous prefill must not displace an earlier handoff.
      Object.assign(st, { handoffTs: ts, handoffOrigin: origin, handoffFile: null, handoffReady: false })
      storage.remember(ts)
      watchHandoff(st, ts)
      probeHandoffReady(st)
    }
    const message = result.status === 'filled'
      ? (en ? 'Draft filled. Review before sending.' : '已填入草稿，请核对后发送。')
      : (en ? 'Draft requested. Check the input before sending.' : '已请求填入草稿，请核对输入框后发送。')
    flash(st, message, 'ok')
  } catch (error) {
    flash(st, String(error.message || error), 'warn')
  } finally {
    st.handoffSearching = false
    operations.end(token)
  }
}

export function adaptHandoff(source) {
  const start = source.indexOf('    const probeHandoffReady = function (st) {')
  const end = source.indexOf('    // #361：在新会话中打开', start)
  if (start < 0 || end < 0) throw new Error('Handoff draft boundary changed')
  const helpers = [handoffTarget, handoffStorage, probeHandoffReady, watchHandoff, HandoffButtons, fillHandoff].join('\n')
  source = source.slice(0, start) + helpers + `
    const doHandoff = st => fillHandoff(st, 'active')
    const doHandoffOpen = st => fillHandoff(st, 'new')
` + source.slice(end)
  return source
    .replace('交接：发送 /handoff 生成交接文档', '在当前聊天填入交接草稿，由你核对后发送')
    .replace('Handoff: send /handoff to generate the handoff doc', 'Fill a handoff draft in this chat for you to review and send')
    .replace('请先点「交接」生成交接文档', '未找到交接文档，请先发送交接草稿并等待文档写好。')
    .replace('Click Handoff first to generate the handoff doc', 'Send the handoff draft and wait for the document to be saved.')
}
