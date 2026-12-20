import { createHash } from 'node:crypto'

const ordered = values => [...new Set(values)].sort()
const text = value => typeof value === 'string' && !!value.trim()
const names = values => Array.isArray(values) && values.every(text)
const dictionary = value => value && typeof value === 'object' && !Array.isArray(value)

function digest(value) {
  const json = JSON.stringify(value, (_, current) => dictionary(current)
    ? Object.fromEntries(Object.keys(current).sort().map(key => [key, current[key]]))
    : current)
  return createHash('sha256').update(json).digest('hex')
}

// Only compare values furnished by the verified caller. Module names do not
// authorize reads. Raw settings and source files never enter the manifest.
function featureInputs(item, facts) {
  const inputs = {
    specification: digest(item.text),
    goal: digest(facts.goal ?? item.text),
    acceptance: digest(ordered(facts.acceptance ?? [])),
    changes: digest(ordered(facts.changes ?? [])),
    scope: digest(facts.host ?? 'shared'),
  }
  const gaps = []
  const missing = what => gaps.push(item.id + ' 缺少' + what)
  const modules = names(facts.modules) ? ordered(facts.modules) : []
  if (!modules.length) missing('实现范围')
  for (const path of modules) {
    const value = facts.resources?.[path]
    if (text(value)) inputs['module:' + path] = digest(value)
    else missing('模块版本 ' + path)
  }
  if (!dictionary(facts.config)) missing('有效配置映射')
  else for (const [name, value] of Object.entries(facts.config)) inputs['config:' + name] = digest(value)
  const mapped = names(facts.inputDependencies)
  if (!mapped) missing('实际输入依赖映射，排期无法证明无关')
  const dependsOn = ordered(mapped ? facts.inputDependencies : item.dependsOn ?? [])
  return { id: item.id, inputs, checks: [], dependsOn, gaps }
}

function requirementInputs(check) {
  const { method, runner, stage, evidence, scenario, expected, host } = check
  const inputs = {
    method: digest({ method, runner, stage, evidence }), host: digest(host),
    scenario: digest(scenario), expected: digest(expected),
  }
  for (const source of check.sources) {
    inputs['source:' + source.id + ':' + source.criterion] = digest([source.revision, source.method])
  }
  for (const ref of check.originals) inputs['original:' + ref.criterion + '/' + ref.method] = digest(ref)
  return inputs
}

function checkResources(check, id, facts) {
  const { runner, host } = check
  const version = facts.methods?.[runner]
  // The built-in contract is versioned by the definition above. An explicit
  // runner manifest additionally describes the installed implementation.
  if (text(version)) check.inputs[id + '/method:' + runner] = digest(version)
  else if (facts.methods !== undefined) check.gaps.push(id + ' 缺少检查方法版本 ' + runner)
  if (host === 'unknown' || host === 'shared') return
  const resources = facts.hosts?.[host]
  if (!dictionary(resources) || !Object.keys(resources).length) check.gaps.push(id + ' 缺少宿主资源 ' + host)
  else for (const [name, value] of Object.entries(resources)) {
    if (text(value)) check.inputs[id + '/host:' + host + ':' + name] = digest(value)
    else check.gaps.push(id + ' 缺少宿主摘要 ' + host + ' ' + name)
  }
}

function linkDependencies(byId) {
  const active = new Set()
  function visit(feature) {
    if (feature.fingerprint) return
    active.add(feature.id)
    for (const id of feature.dependsOn) {
      const input = byId.get(id)
      if (!input || active.has(id)) {
        feature.gaps.push(feature.id + ' 缺少有效依赖或存在循环 ' + id)
        continue
      }
      visit(input)
      feature.inputs['dependency:' + id] = input.fingerprint
      if (input.gaps.length) feature.gaps.push(feature.id + ' 的依赖有映射缺口 ' + id)
    }
    active.delete(feature.id)
    feature.checks.sort()
    feature.fingerprint = digest(feature.inputs)
  }
  for (const id of ordered(byId.keys())) visit(byId.get(id))
}

function verificationVersion({ projectId, head, map, features, checks, gaps }) {
  const versions = rows => Object.fromEntries(rows.map(row => [row.id, {
    fingerprint: row.fingerprint,
    links: ordered(row.checks ?? row.criteria),
    dependencies: ordered(row.dependsOn ?? []),
    gaps: ordered(row.gaps),
  }]))
  return digest({ projectId, head, map, features: versions(features), checks: versions(checks), gaps })
}

export function verificationIndex({ projectId, head }, run, checks, context, decisions) {
  const features = run.criteria.map(item => featureInputs(item, context[item.id] ?? {}))
  const byId = new Map(features.map(feature => [feature.id, feature]))
  for (const { id, criterion, status, reason } of decisions) {
    if (status === 'uncertain') byId.get(criterion).gaps.push(criterion + ' 待核实采纳 ' + id + ' ' + reason)
  }
  for (const check of checks) {
    check.inputs = requirementInputs(check)
    check.gaps = []
    for (const id of check.criteria) {
      const feature = byId.get(id)
      if (check.host === 'unknown' && !feature.gaps.includes(id + ' 原验收宿主范围缺失或冲突')) {
        feature.gaps.push(id + ' 原验收宿主范围缺失或冲突')
      }
      feature.checks.push(check.id)
      checkResources(check, id, context[id] ?? {})
      for (const [key, value] of Object.entries(feature.inputs)) check.inputs[id + '/' + key] = value
    }
    check.fingerprint = digest(check.inputs)
  }
  for (const check of checks) {
    for (const id of check.criteria) byId.get(id).inputs['check:' + check.id] = check.fingerprint
  }
  // A check sees the full dependency but not the unrelated sibling checks
  // of its own criterion. The feature includes all of its local requirements.
  linkDependencies(byId)
  for (const check of checks) {
    for (const id of check.criteria) {
      const feature = byId.get(id)
      for (const input of feature.dependsOn) {
        const key = 'dependency:' + input
        if (feature.inputs[key]) check.inputs[id + '/' + key] = feature.inputs[key]
      }
      check.gaps.push(...feature.gaps)
    }
    check.fingerprint = digest(check.inputs)
  }
  const gaps = ordered([...features, ...checks].flatMap(row => row.gaps))
  const index = { projectId, head, map: run.map, features, checks, gaps }
  return { ...index, version: verificationVersion(index) }
}

function differences(previous, current) {
  const before = new Map(previous.map(row => [row.id, row.inputs]))
  const after = new Map(current.map(row => [row.id, row.inputs]))
  return ordered([...before.keys(), ...after.keys()]).flatMap(id => {
    const a = before.get(id) ?? {}
    const b = after.get(id) ?? {}
    const changed = ordered([...Object.keys(a), ...Object.keys(b)]).filter(key => a[key] !== b[key])
    return changed.length ? [{ id, changed }] : []
  })
}

// The public fields are consumed by runners as well as by the comparison.
// Reconstruct their digests from the recorded definition, including every
// origin. A partial row must not be trusted merely because its inputs survived.
function intactRequirement(row) {
  if (![row.method, row.host, row.runner, row.stage, row.scenario, row.expected].every(text) ||
      !names(row.evidence) || !row.evidence.length ||
      !Array.isArray(row.originals) || !Array.isArray(row.sources)) return false
  const origins = [...row.originals, ...row.sources]
  if (!origins.length || !origins.every(o => o && text(o.method) && row.criteria.includes(o.criterion)) ||
      !row.sources.every(s => text(s.id) && Number.isSafeInteger(s.revision))) return false
  const inputs = requirementInputs(row)
  // A criterion id itself may start with "original:" or "source:".
  const origin = /^source:[^/]+\/\d+\/\d+:|^original:[^/]+\/(?:test|spec|quality|codex|dsh|counter:.+)$/
  const references = keys => Object.keys(keys).filter(key => origin.test(key)).length
  return references(inputs) === origins.length && references(row.inputs) === origins.length &&
    Object.entries(inputs).every(([name, value]) => row.inputs[name] === value)
}

export function comparable(index) {
  if (!index || !text(index.version) || !names(index.gaps)) return false
  for (const [key, links] of [['features', 'checks'], ['checks', 'criteria']]) {
    if (!Array.isArray(index[key]) || !index[key].length ||
        new Set(index[key].map(row => row?.id)).size !== index[key].length || index[key].some(row =>
      !row || !text(row.id) || !dictionary(row.inputs) || !names(row[links]) || !row[links].length ||
      !names(row.gaps) || row.fingerprint !== digest(row.inputs))) return false
  }
  return index.features.every(feature => names(feature.dependsOn)) &&
    index.checks.every(intactRequirement) && index.version === verificationVersion(index)
}

// Lists changed inputs, not reusable results. Evidence and task identity are
// checked separately by the acceptance gate.
export function diffVerification(previous, current) {
  if (!comparable(current)) return { features: [], checks: [], gaps: ['当前检查缺少输入映射'] }
  const same = comparable(previous) && previous.projectId === current.projectId && previous.map === current.map
  const prior = same ? previous : { features: [], checks: [], gaps: ['缺少同项目同任务的完整版本与输入映射'] }
  return {
    features: differences(prior.features, current.features),
    checks: differences(prior.checks, current.checks),
    gaps: ordered([...prior.gaps, ...current.gaps]),
  }
}
