export function dshSkillText(value, names) {
  const known = new Set(names)
  return String(value ?? '').replace(/\$([a-z][a-z0-9-]*)(?![a-z0-9-])/g, (match, name) =>
    known.has(name) ? '/' + name : match)
}
