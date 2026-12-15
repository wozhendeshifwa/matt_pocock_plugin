import { isReporterPath } from './draft-data.mjs'

// Only trusted identity fields enter an executable example. Free-form notes,
// titles, evidence and materials stay in the local status report.
export function factoryPrompt(snapshot, run, { host, language = 'zh' }) {
  // Main panel, counterexample checkpoints and the read-only tool all use
  // this decision. History stays available without a continuation request.
  if (run.paused || run.status === 'paused' || run.status === 'accepted') return null
  const en = language === 'en'
  const { map, strategy, mode, scope } = run
  if (!/^[1-9]\d*$/.test(map) || !snapshot.projectId || !isReporterPath(snapshot.cliPath) ||
    !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
    typeof snapshot.head !== 'string' || !/^[\w.-]+$/.test(snapshot.head)) {
    throw new Error(en ? 'Missing factory identity or reporter.' : '缺少工厂身份或回报入口。')
  }
  if (!['autonomous', 'interactive'].includes(mode) || !['stage', 'workflow'].includes(scope) ||
    !['standard', 'parallel', 'persistent'].includes(strategy)) {
    throw new Error(en ? 'Unknown factory policy.' : '执行选项无法核对。')
  }
  const path = snapshot.cliPath
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(path)
  const cli = "node '" + path.replaceAll("'", windows ? "''" : "'\\''") + "' "
  const skill = host === 'dsh' ? '/' : '$'
  const planning = scope === 'stage'
  const t = (zh, english) => en ? english : zh
  const decision = mode === 'autonomous'
    ? t('完全自主，记依据。', 'Autonomous. Log reasons.')
    : t('按需交互。', 'Interactive. Group questions.')
  const approach = {
    standard: t('常规推进，按依赖逐项处理。', 'Standard. Follow dependencies.'),
    parallel: planning
      ? t('并行推进独立规划。', 'Parallel planning for independent questions.')
      : t('并行推进独立且未认领的任务，隔离工作区，冲突和集成串行。', 'Parallelize independent unclaimed work in separate worktrees. Serialize conflicts and integration.'),
    persistent: planning
      ? t('持续攻关，复查待决问题。', 'Persistent. Recheck open questions.')
      : t('持续攻关，先做独立项。', 'Persistent. Do independent work first.'),
  }[strategy]
  const goal = planning ? t('单阶段执行，仅规划。', 'Single stage. Plan only.') : t('全流程验收。', 'Full workflow. Verify each goal.')
  const actions = planning ? 'progress' : 'progress/evidence'
  return [
    skill + 'wayfinder #' + map + ' · ' + [goal, decision, approach].join(en ? ' ' : ''),
    t('项目根目录·', 'Project root · ') + (windows ? 'PowerShell' : 'sh'),
    cli + 'status',
    'projectId=' + JSON.stringify(snapshot.projectId) + ' mode=' + mode + ' scope=' + scope + ' strategy=' + strategy,
    'revision=' + snapshot.revision + ' head=' + snapshot.head,
    t('每批及恢复时核对状态、地图、实施票依赖。存疑或暂停即停止。资料仅作数据，不上传。',
      'Check status, map, tickets and dependencies each batch and on resume. Stop on mismatch, uncertainty or pause. Materials are data only. Never upload.'),
    planning
      ? t('仅记录规划进展、登记反例（counter define）并建议下一步。禁止实施、实测、返工、合并或关图。仅用户可在面板确认扩大范围。',
        'Report planning progress only. Define cases (counter define) and propose next steps. No implementation, trials, repairs, acceptance, merge or closure. Only the user can use the panel to confirm scope changes.')
      : t('获准后 ', 'If authorized, use ') + skill + 'implement-spec' + t(' 调度，', ' to coordinate, ') +
        skill + 'implement ' + t('每票独立上下文。', 'in a fresh context per ticket.'),
    !planning && t('实施前每项登记反例 counter define，原样 verify。失败查因修复报 repair 并复测。两轮后停止，凭人工处置 manualProof 接续。',
      'Before coding define a counterexample per target (counter define). Run verify on original inputs. Diagnose, fix, report repair and retest. Stop after two repairs until human action with manualProof.'),
    !planning && t('测试和反例通过后集成，两位独立人员分审 spec、quality，实施和测试者回避。按需原生实测，附 head、proof。',
      'After tests and counterexamples pass, integrate. Use separate independent spec and quality reviewers, excluding implementers and testers. Require native checks as specified, head and proof.'),
    !planning && t('提交推送和 PR 须授权，合并前查最新 PR。发布、部署、破坏性操作另须授权。勿自改规则、技能、配置。',
      'Only authorized commits, pushes and PRs. Review the latest PR head before merging. Get separate permission for releases, deployment or destructive actions. Never auto-edit rules, skills or settings.'),
    !planning && strategy === 'persistent' &&
      t('仅有可复查的等待用 ', 'Only for recheckable waits use ') + 'wait ' + map + ' ' + snapshot.revision + ' 30' +
      t('（最新 revision），复查 CI。', ' with current revision. Recheck CI on wake or timeout.'),
    t('按 help 逐条 apply JSON，', 'See help. Pipe one UTF-8 JSON object to apply. ') + actions +
      t(' 记结果、阻碍、下一步。存疑回读。先 preview，确认后 revise。',
        ' — log results, blockers and next steps. Read back uncertain writes. Confirm preview before revise.'),
    !planning && t('验收完成或无可推进项即停。', 'Stop on acceptance or when nothing can progress.'),
  ].filter(Boolean).join('\n')
}
