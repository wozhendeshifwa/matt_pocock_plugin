const text = (name, label, options = {}) => ({ name, label, ...options })
const lines = (name, label) => text(name, label, { type: 'lines' })
const area = (name, label, optional = false) => text(name, label, { type: 'area', optional })
const integer = (name, label) => text(name, label, { type: 'number' })
const json = (label, initial) => text('value', label, { type: 'json', initial })
const remote = text('remote', '远端（默认 origin）', { optional: true })
const refs = [text('localBranch', '本地分支'), text('remoteBranch', '远端分支（留空使用本地分支名）', { optional: true })]
const repository = text('repository', 'GitHub 仓库（owner/name）')
const backup = text('backupKey', '备份标识')
const operation = (id, label, fields = []) => ({ id, label, fields })
const create = operation('issue.create', '创建 Issue', [text('title', '标题'), area('body', '正文')])
const color = operation('label.color', '修改标签颜色', [text('label', '标签名称'), text('color', '颜色（6 位 HEX）')])
function mapCreate(parent) {
  return {
    ...operation('map.create', parent ? '创建地图子票' : '创建 Wayfinder 地图', [
      ...create.fields,
      text('blockers', '阻塞 Issue 编号，每行一个（可省略）', { type: 'number-lines', optional: true }),
      text('labels', '标签名称，每行一个（须含一个 Wayfinder 角色标签）', { type: 'lines', initial: parent ? 'wayfinder:task' : 'wayfinder:map' }),
    ]),
    fixed: parent ? { parent } : undefined,
  }
}
const issue = [
  operation('issue.comment', '评论', [area('body', '评论文本')]),
  operation('issue.edit', '修改标题或正文（含进度）', [text('title', '新标题（可省略）', { optional: true }), area('body', '完整新正文（可省略）', true)]),
  operation('issue.progress', '更新进度段落', [area('progress', '进度内容')]),
  operation('issue.labels.add', '添加标签', [lines('labels', '标签名称，每行一个')]),
  operation('issue.labels.remove', '移除标签', [lines('labels', '标签名称，每行一个')]),
  operation('issue.assignees.add', '添加认领人', [lines('assignees', 'GitHub 用户名，每行一个')]),
  operation('issue.assignees.remove', '移除认领人', [lines('assignees', 'GitHub 用户名，每行一个')]),
  operation('issue.parent.set', '设置父 Issue', [integer('parent', '父 Issue 编号')]),
  operation('issue.parent.remove', '移除父 Issue'),
  operation('issue.dependency.add', '添加阻塞依赖', [integer('blocker', '阻塞 Issue 编号')]),
  operation('issue.dependency.remove', '移除阻塞依赖', [integer('blocker', '阻塞 Issue 编号')]),
  color,
]
const git = [
  operation('git.stage', '暂存文件', [text('paths', '工作区相对路径，每行一个', { type: 'lines', literal: true })]),
  operation('git.unstage', '取消暂存', [text('paths', '工作区相对路径，每行一个', { type: 'lines', literal: true })]),
  operation('git.commit', '提交已暂存文件', [area('message', '提交说明')]),
  operation('git.fetch', '获取远端更新', [remote]),
  operation('git.pull', '快进拉取', [remote, text('remoteBranch', '远端分支（留空使用当前分支名）', { optional: true })]),
  operation('git.push', '推送指定分支', [remote, ...refs]),
  operation('git.retryPush', '核对失败后重新推送到已有 origin', [...refs, text('priorOperationId', '待核对推送的操作标识')]),
  operation('git.publishCreate', '首次发布 1/3 · 创建 GitHub 仓库', [
    repository, text('visibility', '仓库可见性', { choices: ['', 'private', 'public'], choiceLabels: { private: '私有', public: '公开' } }),
  ]),
  operation('git.publishOrigin', '首次发布 2/3 · 设置 origin', [repository]),
  operation('git.publishPush', '首次发布 3/3 · 推送到 origin', refs),
]
const skills = [
  operation('skill.maintain', '维护内置技能库'),
  operation('skill.rollback', '恢复技能库备份', [backup]),
]

export function writeOperations(kind, data) {
  if (kind === 'issue' && Number.isSafeInteger(data.issue?.number)) {
    const status = data.issue.state === 'open' ? operation('issue.close', '关闭 Issue') : operation('issue.reopen', '重新打开 Issue')
    return [status, ...issue].map(action => ({ ...action, fixed: { issue: data.issue.number } }))
  }
  if (data.readUnavailable) return []
  if (kind === 'map') return [mapCreate(data.map?.number), create, color]
  if (kind === 'board' || kind === 'issues') return [create, color]
  if (kind === 'git') {
    if (data.parentRepository) return []
    if (data.initialized === false) return [
      operation('git.init', '初始化当前工作区 Git 仓库', [text('branch', '初始分支（默认 main）', { optional: true })]),
    ]
    if (data.headExists === false) return git.map(action => ({ ...action, disabled: action.id.startsWith('git.publish') }))
    return git
  }
  if (kind === 'skills') return skills
  if (kind === 'settings') return [
    operation('local.settings', '修改设置', [json('完整设置（JSON 对象）', { locale: data.locale, theme: data.theme })]),
    operation('local.logSwitch', '修改日志开关', [json('日志开关（JSON 对象）', { enabled: true })]),
    operation('local.logClear', '清空诊断日志'),
    operation('local.handoff', '更新命名与交接', [json('完整交接状态（JSON 对象）')]),
    operation('local.workspaceBinding', '修改工作区绑定', [json('完整绑定（JSON 对象）')]),
    operation('local.labelColors', '修改本地标签颜色', [json('完整标签颜色（JSON 对象）')]),
    operation('local.restore', '恢复配置备份', [
      text('kind', '配置类型', { choices: ['settings', 'logSwitch', 'handoff', 'workspaceBinding', 'labelColors'] }), backup,
    ]),
  ]
  return []
}

export function writeInput(action, values) {
  const input = { ...action.fixed }
  for (const field of action.fields) {
    const value = values[field.name]
    if (!value.trim()) {
      if (field.optional) continue
      throw new Error(`请填写「${field.label}」。`)
    }
    if (field.type === 'json') {
      let decoded
      try { decoded = JSON.parse(value) } catch { throw new Error(`「${field.label}」需要有效的 JSON 对象。`) }
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error(`「${field.label}」需要 JSON 对象。`)
      input[field.name] = decoded
    } else if (field.type === 'lines') {
      const entries = value.split(/\r?\n/).filter(line => line.trim())
      input[field.name] = field.literal ? entries : entries.map(line => line.trim())
    } else if (field.type === 'number' || field.type === 'number-lines') {
      const entries = value.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      if (entries.some(entry => !/^\d+$/.test(entry) || !Number.isSafeInteger(Number(entry)) || Number(entry) <= 0)) {
        throw new Error(`请填写有效的「${field.label}」。`)
      }
      input[field.name] = field.type === 'number' ? Number(value) : entries.map(Number)
    } else {
      input[field.name] = field.type === 'area' ? value : value.trim()
    }
  }
  return input
}
