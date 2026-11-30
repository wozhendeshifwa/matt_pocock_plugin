let locale = 'zh'
const original = new WeakMap()
const originalAttributes = new WeakMap()

const english = {
  '未绑定项目': 'Project not bound',
  '连接项目后可查看看板与地图。': 'Connect a project to view the board and map.',
  '公共内容': 'Public content',
  '插件提供任务技能和项目看板。项目选择只用于显示目标，不会授予会话权限。': 'The plugin provides task skills and a project board. Choosing a project only displays a target; it does not grant conversation access.',
  '项目标识': 'Project ID', '选择显示项目': 'Choose display project', '尚未选择。': 'Nothing selected.',
  '项目视图': 'Project views', '状态': 'State', '全部': 'All', '开放': 'Open', '关闭': 'Closed', '标签': 'Label', '筛选': 'Filter',
  '看板': 'Board', '地图': 'Map', '技能': 'Skills', '设置': 'Settings', '诊断': 'Diagnostics',
  '发送提示词': 'Send prompt', '提示词': 'Prompt', '发送目标': 'Destination', '当前会话': 'Current conversation',
  '同一项目的新会话': 'New conversation in this project', '检查目标和文本': 'Review destination and text',
  '复制提示词': 'Copy prompt', '已核对会话': 'Conversation reviewed', '确认发送消息': 'Confirm message',
  '确认后会在目标会话发送一条用户消息。': 'Confirmation sends one user message to the destination conversation.',
  '取消': 'Cancel', '确认并发送': 'Confirm and send',
  '写入操作': 'Write operations', '操作': 'Operation', '预览写入': 'Preview write',
  '结果待核对。': 'Result needs verification.', '已观察到的 Issue 或评论 URL（可省略）': 'Observed issue or comment URL (optional)',
  '刷新视图': 'Refresh view', '核对写入结果': 'Verify write result', '已核对实际结果': 'Actual result reviewed',
  '确认写入': 'Confirm write', '此操作可能覆盖现有内容或影响远端。请先核对目标与变化。': 'This may overwrite content or affect a remote. Review the target and changes.',
  '写入预览': 'Write preview', '确认并执行': 'Confirm and execute',
  '技能库': 'Skill library', '构建信息': 'Build information', '可恢复备份': 'Recoverable backups',
  '尚无已核实的备份。': 'No verified backups found.', '使用此备份恢复': 'Restore this backup',
  '恢复后移除受管理技能库': 'Restoring removes the managed skill library',
  '包内技能目录': 'Packaged skills directory', '受管理技能目录': 'Managed skills directory',
  '版本与重装说明': 'Version and reinstall instructions',
  '版本说明：此包提供 31 项任务技能、7 项编排 profile 和受控技能维护；实际宿主发现与运行仍需原生验收。': 'Release note: this package provides 31 task skills, 7 orchestration profiles, and controlled skill maintenance. Actual host discovery and execution still require native acceptance.',
  '任务技能（31）': 'Task skills (31)', '编排 profile（7）': 'Orchestration profiles (7)',
  '描述缺失': 'Description unavailable', '受管理副本已发现': 'Managed copy found',
  '包内提供；未核实独立安装或运行': 'Included in package; separate installation and runtime unverified',
  '未发现受管理技能库': 'Managed skill library not found', '已发现完整受管理技能库': 'Complete managed skill library found',
  '受管理技能库不完整': 'Managed skill library incomplete',
  '维护与回滚请使用下方写入操作的预览和确认。插件不会自动重新安装；需要重装时，请按 README 的本地目录或 GitHub URL 安装步骤操作。': 'Use the write preview and confirmation below for maintenance or rollback. The plugin does not reinstall itself. Follow the README local directory or GitHub URL instructions to reinstall.',
  '插件数据目录': 'Plugin data directory', '设置文件': 'Settings file', '诊断日志目录': 'Diagnostic log directory',
  '设置变更与恢复使用下方写入操作。当前语言选择只改变此面板显示；保存设置仍需预览和确认。': 'Use the write panel below to change or restore settings. The language selector changes this panel only; saving settings still needs preview and confirmation.',
  '已验证项目绑定': 'Verified project binding', '本页没有可显示的条目。': 'No entries on this page.',
  '目标与说明': 'Destination and notes', '阻塞关系': 'Blocking dependencies',
  '未知作者': 'Unknown author', '工作区状态': 'Workspace status', '最近提交': 'Recent commits',
  '未暂存改动': 'Unstaged changes', '已暂存改动': 'Staged changes', '说明': 'Description',
  '分支': 'Branches', '无': 'None', '未知': 'Unknown',
  '下一页': 'Next page', '返回列表': 'Back to list', '编辑建议提示词': 'Edit suggested prompt',
  '下一页评论': 'Next comments', '下一页子票': 'Next child issues', '加载中…': 'Loading…',
  '备份标识': 'Backup key', '维护内置技能库': 'Maintain built-in skills', '恢复技能库备份': 'Restore skill library backup',
  '修改设置': 'Change settings', '清空诊断日志': 'Clear diagnostic logs', '恢复配置备份': 'Restore settings backup',
  '正在准备写入预览…': 'Preparing write preview…', '正在提交并核对结果…': 'Submitting and verifying result…',
  '预览已过期。请重新预览并确认。': 'Preview expired. Preview and confirm again.',
  '已取消。编辑内容已保留。': 'Cancelled. Edits were retained.',
  '写入结果未知。重复写入已锁定。': 'Write result unknown. Repeat writes are locked.',
  '写入被拒绝。请重新检查目标并生成预览。': 'Write rejected. Check the target and preview again.',
  '提示词已复制。': 'Prompt copied.', '提示词已选中。请使用系统复制快捷键。': 'Prompt selected. Use the system copy shortcut.',
  '正在核对绑定与发送结果…': 'Verifying binding and delivery…',
  '预览已过期。请重新检查目标和文本。': 'Preview expired. Review destination and text again.',
  '发送确认已失效。请重新检查目标和文本。': 'Send confirmation expired. Review destination and text again.',
  '无法验证发送目标。请重新绑定会话，或手动复制提示词。': 'Cannot verify destination. Rebind the conversation or copy the prompt manually.',
  '宿主拒绝了发送请求。提示词已保留，可手动复制。': 'The host rejected the send request. The prompt was retained for manual copying.',
  '送达结果暂不明确。请先核对目标会话中的消息，再决定是否重新发送。': 'Delivery is uncertain. Check the target conversation before sending again.',
  '发送前可以编辑文本和核对目标。': 'Edit the text and review the destination before sending.',
  '宿主未提供消息能力。可手动复制提示词。': 'The host does not offer messaging. Copy the prompt manually.',
  '远端（默认 origin）': 'Remote (default: origin)', '本地分支': 'Local branch',
  '远端分支（留空使用本地分支名）': 'Remote branch (blank uses local branch)',
  'GitHub 仓库（owner/name）': 'GitHub repository (owner/name)',
  '创建 Issue': 'Create issue', '标题': 'Title', '正文': 'Body',
  '修改标签颜色': 'Change label color', '标签名称': 'Label name', '颜色（6 位 HEX）': 'Color (6-digit HEX)',
  '创建地图子票': 'Create map child issue', '创建 Wayfinder 地图': 'Create Wayfinder map',
  '阻塞 Issue 编号，每行一个（可省略）': 'Blocking issue numbers, one per line (optional)',
  '标签名称，每行一个（须含一个 Wayfinder 角色标签）': 'Label names, one per line (include a Wayfinder role)',
  '评论': 'Comment', '评论文本': 'Comment text',
  '修改标题或正文（含进度）': 'Edit title or body (including progress)',
  '新标题（可省略）': 'New title (optional)', '完整新正文（可省略）': 'Complete new body (optional)',
  '更新进度段落': 'Update progress section', '进度内容': 'Progress content',
  '添加标签': 'Add labels', '移除标签': 'Remove labels', '标签名称，每行一个': 'Label names, one per line',
  '添加认领人': 'Add assignees', '移除认领人': 'Remove assignees',
  'GitHub 用户名，每行一个': 'GitHub usernames, one per line',
  '设置父 Issue': 'Set parent issue', '父 Issue 编号': 'Parent issue number',
  '移除父 Issue': 'Remove parent issue', '添加阻塞依赖': 'Add blocking dependency',
  '移除阻塞依赖': 'Remove blocking dependency', '阻塞 Issue 编号': 'Blocking issue number',
  '暂存文件': 'Stage files', '取消暂存': 'Unstage files',
  '工作区相对路径，每行一个': 'Workspace-relative paths, one per line',
  '提交已暂存文件': 'Commit staged files', '提交说明': 'Commit message',
  '获取远端更新': 'Fetch remote', '快进拉取': 'Fast-forward pull',
  '远端分支（留空使用当前分支名）': 'Remote branch (blank uses current branch)',
  '推送指定分支': 'Push selected branch',
  '核对失败后重新推送到已有 origin': 'Retry push to existing origin after verification',
  '待核对推送的操作标识': 'Operation ID for push to verify',
  '首次发布 1/3 · 创建 GitHub 仓库': 'First publish 1/3 · Create GitHub repository',
  '首次发布 2/3 · 设置 origin': 'First publish 2/3 · Set origin',
  '首次发布 3/3 · 推送到 origin': 'First publish 3/3 · Push to origin',
  '仓库可见性': 'Repository visibility', '私有': 'Private', '公开': 'Public',
  '关闭 Issue': 'Close issue', '重新打开 Issue': 'Reopen issue',
  '初始化当前工作区 Git 仓库': 'Initialize workspace Git repository',
  '初始分支（默认 main）': 'Initial branch (default: main)',
  '完整设置（JSON 对象）': 'Complete settings (JSON object)',
  '修改日志开关': 'Change log switch', '日志开关（JSON 对象）': 'Log switch (JSON object)',
  '更新命名与交接': 'Update name and handoff', '完整交接状态（JSON 对象）': 'Complete handoff state (JSON object)',
  '修改工作区绑定': 'Change workspace binding', '完整绑定（JSON 对象）': 'Complete binding (JSON object)',
  '修改本地标签颜色': 'Change local label colors', '完整标签颜色（JSON 对象）': 'Complete label colors (JSON object)',
  '配置类型': 'Configuration type', '请选择': 'Select',
  '打开读回的 Issue 或评论': 'Open verified issue or comment',
  '另一项目或会话仍有结果待核对。请回到原会话查看。': 'A result in another project or conversation still needs verification. Return to its original conversation.',
  '先前的写入仍待核对。请查询实际结果。': 'An earlier write still needs verification. Check its actual result.',
  '原会话有同一操作待核对。请返回原会话查看。': 'The same operation needs verification in its original conversation.',
  '未能生成预览。请核对输入、项目绑定及宿主写入能力。': 'Could not prepare a preview. Check the input, project binding, and host write capability.',
  '未能生成预览。宿主调用失败：宿主未开放此工具': 'Could not prepare a preview. The host has not enabled this tool.',
  '未能生成预览。宿主调用失败：MCP 服务未就绪': 'Could not prepare a preview. The MCP server is not ready.',
  '未能生成预览。宿主调用失败：宿主权限拒绝': 'Could not prepare a preview. The host denied permission.',
  '未能生成预览。宿主调用失败：请求超时': 'Could not prepare a preview. The request timed out.',
  '未能生成预览。宿主调用失败：请检查宿主工具日志': 'Could not prepare a preview. Check the host tool log.',
  '未能生成预览。服务端拒绝：宿主未开放此工具': 'Could not prepare a preview. The server reports that the host has not enabled this tool.',
  '未能生成预览。服务端拒绝：MCP 服务未就绪': 'Could not prepare a preview. The server reports that the MCP service is not ready.',
  '未能生成预览。服务端拒绝：宿主权限拒绝': 'Could not prepare a preview. The server reports a permission denial.',
  '未能生成预览。服务端拒绝：请求超时': 'Could not prepare a preview. The server timed out.',
  '未能生成预览。服务端拒绝：请检查宿主工具日志': 'Could not prepare a preview. Check the host tool log for the server rejection.',
  '部分步骤已完成。请核对已完成的步骤和剩余工作，再创建新预览。': 'Some steps completed. Review them and the remaining work before a new preview.',
  '预览已失效。请重新预览并确认。': 'Preview invalidated. Preview and confirm again.',
  '已刷新视图。请核对实际状态或审计记录，确认后才可重新预览。': 'View refreshed. Check actual state or audit records before previewing again.',
  '正在只读核对写入结果…': 'Checking the write result without changing it…',
  '服务端未找到待核对记录。请检查实际对象后再解除当前面板的重试锁。': 'The server found no pending record. Check the actual object before unlocking retries in this panel.',
  '部分步骤已完成。其余结果仍待核对。': 'Some steps completed. Remaining results still need verification.',
  '服务端无法确认结果。重复写入仍锁定。': 'The server cannot verify the result. Repeat writes remain locked.',
  '核对暂不可用。请重试核对或重新绑定原项目。': 'Verification is unavailable. Retry it or rebind the original project.',
  '已解除待核对状态。再次执行需要重新预览和确认。': 'Pending state cleared. Execution again requires a new preview and confirmation.',
  '此工作区位于另一仓库内。请在仓库根目录打开项目。': 'This workspace is inside another repository. Open the project at its repository root.',
  '请先预览并确认初始化当前工作区。首次发布还需要本地提交。': 'Preview and confirm workspace initialization first. First publish also requires a local commit.',
  '当前仓库还没有提交。请先暂存文件并创建本地提交。': 'This repository has no commit. Stage files and create a local commit first.',
  '首次发布需要现有 Git 仓库和本地提交。请依次创建 GitHub 仓库、设置 origin 并推送，每步单独确认。': 'First publish requires a Git repository and local commit. Create the GitHub repository, set origin, and push, confirming each step separately.',
  '请核对保留的文本。再次发送仍需要重新预览并确认。': 'Review the retained text. Sending again requires a new preview and confirmation.',
  '当前无法验证原会话。可手动复制保留的提示词。': 'Cannot verify the original conversation. Copy the retained prompt manually.',
  '发送目标的绑定无法验证。请重新绑定当前会话。': 'Cannot verify the destination binding. Rebind the current conversation.',
  '新会话需要单独运行身份助手并打开面板。': 'Run the identity helper and open the panel separately in the new conversation.',
  '在当前会话运行插件身份助手，再调用 open_mattskillsdeck；手动打开的视图保持未绑定。': 'Run the plugin identity helper in the current conversation, then call open_mattskillsdeck. A manually opened view remains unbound.',
  '读取失败，请重新绑定。': 'Read failed. Rebind the conversation.',
  '项目读取未能重新验证当前会话；请重新绑定。': 'Project read could not reverify the current conversation. Rebind it.',
  '正在核对项目绑定…': 'Verifying project binding…',
  '宿主上下文已改变。为避免跨会话读取，请在当前会话重新绑定。': 'Host context changed. Rebind in the current conversation to prevent cross-conversation reads.',
  '宿主取消了工具调用，请重新绑定。': 'The host cancelled the tool call. Rebind.',
  '请输入 owner/repo 格式。': 'Enter owner/repo format.',
  '侧栏连接失败，请重新打开。': 'Sidebar connection failed. Reopen it.',
}

const patterns = [
  [/^插件版本：(.*)$/, 'Plugin version: $1'], [/^构建摘要：(.*)$/, 'Build digest: $1'],
  [/^来源提交：(.*)$/, 'Source commit: $1'], [/^冻结源摘要：(.*)$/, 'Frozen source digest: $1'],
  [/^来源：(.*)；补充技能：(.*)$/, 'Source: $1; supplemental skills: $2'],
  [/^实际状态：(.*)（(\d+)\/31 项任务技能）$/, 'Actual status: $1 ($2/31 task skills)'],
  [/^保存的语言：(.*)；主题：(.*)$/, 'Saved language: $1; theme: $2'],
  [/^日志目录备份：(\d+) 个。清空诊断日志请从设置页执行并先核对预览。$/, '$1 log directory backups. To clear diagnostic logs, use Settings and review the preview first.'],
  [/^本页可执行：(\d+)；依赖未知的条目不计入可执行。$/, 'Actionable on this page: $1; items with unknown dependencies are excluded.'],
  [/^备份 (.*)。$/, 'Backup: $1.'], [/^已验证步骤 (.*)。$/, 'Verified steps: $1.'],
  [/^结果待核对。请检查「(.*)」的实际状态，再确认是否需要重试。$/, 'Result needs verification. Check the actual state of "$1" before retrying.'],
  [/^服务端已读回并验证「(.*)」。$/, 'Server read back and verified "$1".'],
  [/^项目 (.*) · (.*) · (.*) · 来源会话 (.*)$/, 'Project $1 · $2 · $3 · source conversation $4'],
  [/^宿主确认已发送。新会话 (.*) 需要重新绑定后才能访问项目。$/, 'Host confirmed delivery. New conversation $1 must rebind before accessing the project.'],
  [/^宿主确认已发送到会话 (.*)。$/, 'Host confirmed delivery to conversation $1.'],
  [/^请填写「(.*)」。$/, 'Complete "$1".'],
  [/^「(.*)」需要有效的 JSON 对象。$/, '"$1" requires a valid JSON object.'],
  [/^「(.*)」需要 JSON 对象。$/, '"$1" requires a JSON object.'],
  [/^请填写有效的「(.*)」。$/, 'Enter a valid "$1".'],
  [/^显示目标：(.*)。仍未绑定会话，项目数据不可读取。$/, 'Display target: $1. Conversation not bound; project data cannot be read.'],
]

export function resolveLocale(value) {
  if (typeof value !== 'string') return 'zh'
  if (/^en(?:[-_]|$)/i.test(value)) return 'en'
  return 'zh'
}

export function getLocale() { return locale }

export function translate(value) {
  if (locale !== 'en') return value
  const direct = english[value]
  if (direct) return direct
  if (value.endsWith(':') && english[value.slice(0, -1)]) return `${english[value.slice(0, -1)]}:`
  for (const [pattern, replacement] of patterns) {
    if (pattern.test(value)) return value.replace(pattern, replacement)
  }
  return value
}

export function localizeDocument(root = document.body) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('pre, code, textarea, script, style')) continue
    const previous = original.get(node)
    const source = previous && node.nodeValue === previous.last ? previous.source : node.nodeValue
    const leading = source.match(/^\s*/)[0]
    const trailing = source.match(/\s*$/)[0]
    const translated = leading + translate(source.trim()) + trailing
    original.set(node, { source, last: translated })
    if (node.nodeValue !== translated) node.nodeValue = translated
  }
  for (const node of root.querySelectorAll('[aria-label], [placeholder]')) {
    const sources = originalAttributes.get(node) ?? {}
    for (const attribute of ['aria-label', 'placeholder']) {
      if (!node.hasAttribute(attribute)) continue
      if (!sources[attribute]) sources[attribute] = node.getAttribute(attribute)
      node.setAttribute(attribute, translate(sources[attribute]))
    }
    originalAttributes.set(node, sources)
  }
  document.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN'
}

export function setLocale(value) {
  locale = resolveLocale(value)
  localizeDocument()
  return locale
}
