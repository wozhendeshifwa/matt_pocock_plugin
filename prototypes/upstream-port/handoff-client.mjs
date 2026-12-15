// The board can stay mounted across chats. Discard stale replies, including
// an initial "latest" lookup that finishes after a new draft is accepted.
async function probeHandoffReady(st) {
  const ts = st.handoffTs
  const cwd = st.cwd || st.snapshot?.workspaceRoot
  if (!cwd || (ts && !handoffCwdMatches(st.handoffCwd, cwd))) return null
  const probe = st.handoffProbe = {}
  let file = null
  try {
    const reply = ts
      ? await host.call('wf.handoffResolve', { cwd, name: ts + '*' })
      : await host.call('wf.handoffLatest', { cwd })
    if (reply?.ok && typeof reply.file === 'string' && !/[\\/\x00-\x1f]/.test(reply.file) &&
        /\.md$/i.test(reply.file) && (!ts || reply.file.startsWith(ts + '-'))) file = reply.file
  } catch { /* A failed lookup must never open another document. */ }
  if (probe !== st.handoffProbe || ts !== st.handoffTs || !handoffCwdMatches(cwd, st.cwd || st.snapshot?.workspaceRoot)) return null
  st.handoffFile = file
  if (st.handoffReady !== !!file) { st.handoffReady = !!file; emit(st) }
  return file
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
    const creating = target === 'active'
    const ts = creating ? timeStampStr() : st.handoffTs
    let text
    if (creating) {
      text = promptText('tpl.handoff1', { project, ts, targetSession: session })
    } else {
      if (ts && st.handoffSession !== session) {
        throw new Error(en ? 'Return to the original chat to continue.' : '请回到发起交接的聊天中接续。')
      }
      st.handoffSearching = true
      const file = await probeHandoffReady(st)
      if (!file) return flash(st, tr('toast.handoffGrey'), 'warn')
      text = promptText('tpl.handoff2', { project, file, path: absHandoffPath(project, file) })
    }
    const result = await sendIssueActionDraft(st, target, text, { expectedIdentity, operationToken: token })
    if (creating) {
      // A failed or ambiguous prefill must not displace an earlier handoff.
      Object.assign(st, { handoffTs: ts, handoffSession: session, handoffCwd: project, handoffFile: null, handoffReady: false })
      // Keep the readiness hint up to date without overlapping scans. Opening
      // the next chat always rechecks the file, even after this window ends.
      let remaining = 120
      const poll = async () => {
        if (st.handoffTs !== ts || st.handoffFile || remaining-- <= 0) return
        if (!st.handoffSearching && await probeHandoffReady(st)) return
        timer.timeout(poll, 5000)
      }
      poll()
    } else {
      copyText(st, text, tr('toast.copiedHandoff'))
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
  source = source.slice(0, start) + probeHandoffReady.toString() + '\n' + fillHandoff.toString() + `
    const doHandoff = st => fillHandoff(st, 'active')
    const doHandoffOpen = st => fillHandoff(st, 'new')
` + source.slice(end)
  return source
    .replace('交接：发送 /handoff 生成交接文档', '在当前聊天填入交接草稿，由你核对后发送')
    .replace('Handoff: send /handoff to generate the handoff doc', 'Fill a handoff draft in this chat for you to review and send')
    .replace('请先点「交接」生成交接文档', '未找到交接文档，请先发送交接草稿并等待文档写好。')
    .replace('Click Handoff first to generate the handoff doc', 'Send the handoff draft and wait for the document to be saved.')
}
