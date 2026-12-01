import { translate } from './locale.mjs'

function element(tag, text, className) {
  const node = document.createElement(tag)
  node.textContent = text
  if (className) node.className = className
  return node
}

function pathLine(container, label, value) {
  const row = element('p', '', 'managed-path')
  row.append(element('span', `${label}:`), ' ', element('code', value))
  container.append(row)
}

function restoreButton(operation, key) {
  const button = element('button', '使用此备份恢复')
  button.type = 'button'
  button.onclick = () => {
    const panel = document.querySelector('.write-panel')
    const select = panel.querySelector('select')
    select.value = operation
    select.dispatchEvent(new Event('change'))
    const backupKey = panel.querySelector('[data-name="backupKey"]')
    if (backupKey) backupKey.value = key
    const kind = panel.querySelector('[data-name="kind"]')
    if (kind) kind.value = 'settings'
    panel.scrollIntoView({ block: 'nearest' })
    select.focus()
  }
  return button
}

function backups(container, entries, operation) {
  const section = element('section', '', 'managed-backups')
  section.append(element('h3', '可恢复备份'))
  if (!entries.length) section.append(element('p', '尚无已核实的备份。'))
  for (const entry of entries) {
    const row = element('div', '', 'managed-backup')
    row.append(element('code', entry.key), element('p', entry.path), restoreButton(operation, entry.key))
    if (entry.state === 'absent') row.insertBefore(element('p', operation === 'skill.rollback'
      ? '恢复后移除受管理技能库' : '恢复后移除设置文件，设置恢复默认值'), row.lastChild)
    section.append(row)
  }
  container.append(section)
}

function buildDetails(container, build, version) {
  container.append(element('p', version ? `插件版本：${version}` : '构建信息'))
  container.append(element('p', `构建摘要：${build.sha256}`))
  container.append(element('p', `来源提交：${build.sourceCommit}`))
  container.append(element('p', `冻结源摘要：${build.vendorSha256}`))
}

export function renderManagement(container, kind, data) {
  container.replaceChildren()
  if (kind === 'skills') {
    const { catalog, installation } = data
    container.append(element('h2', '技能库'))
    buildDetails(container, data.build, data.version)
    container.append(element('p', '版本说明：此包提供 31 项任务技能、7 项编排 profile 和受控技能维护；实际宿主发现与运行仍需原生验收。'))
    container.append(element('p', `来源：${catalog.sources.baseline}；补充技能：${catalog.sources.supplemental.join('、')}`))
    const status = installation.status === 'absent' ? '未发现受管理技能库'
      : installation.status === 'present' ? '已发现完整受管理技能库' : '受管理技能库不完整'
    container.append(element('p', `实际状态：${translate(status)}（${installation.installed.length}/31 项任务技能）`))
    pathLine(container, '包内技能目录', data.paths.packagedSkills)
    pathLine(container, '受管理技能目录', data.paths.library)
    pathLine(container, '版本与重装说明', data.paths.readme)
    for (const [names, heading] of [[catalog.taskSkills, '任务技能（31）'], [catalog.orchestrationProfiles, '编排 profile（7）']]) {
      const group = element('section', '', 'skill-group')
      group.append(element('h3', heading))
      for (const name of names) {
        const item = element('details', '', 'skill-item')
        item.append(element('summary', name))
        item.append(element('p', catalog.descriptions[name]?.[document.documentElement.lang.startsWith('en') ? 'en' : 'zh'] ?? '描述缺失'))
        item.append(element('p', names === catalog.taskSkills && installation.installed.includes(name) ? '受管理副本已发现' : '包内提供；未核实独立安装或运行'))
        group.append(item)
      }
      container.append(group)
    }
    backups(container, data.backups, 'skill.rollback')
    container.append(element('p', '维护与回滚请使用下方写入操作的预览和确认。插件不会自动重新安装；需要重装时，请按 README 的本地目录或 GitHub URL 安装步骤操作。'))
    return
  }
  if (kind === 'settings') {
    container.append(element('h2', '设置'))
    container.append(element('p', `保存的语言：${data.locale}；主题：${data.theme}`))
    pathLine(container, '插件数据目录', data.paths.dataRoot)
    pathLine(container, '设置文件', data.paths.settings)
    pathLine(container, '诊断日志目录', data.paths.logs)
    backups(container, data.backups, 'local.restore')
    container.append(element('p', '设置变更与恢复使用下方写入操作。当前语言选择只改变此面板显示；保存设置仍需预览和确认。'))
    return
  }
  if (kind === 'diagnostics') {
    container.append(element('h2', '诊断'))
    buildDetails(container, data.build)
    pathLine(container, '插件数据目录', data.paths.dataRoot)
    pathLine(container, '诊断日志目录', data.paths.logs)
    container.append(element('p', `日志目录备份：${data.logBackups.length} 个。清空诊断日志请从设置页执行并先核对预览。`))
  }
}
