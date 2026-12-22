import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { DSH_PACKAGE_NAME } from '../package-identity.mjs'

export const VENDOR_SKILL_NAMES = Object.freeze([
  'ask-matt',
  'code-review',
  'codebase-design',
  'diagnosing-bugs',
  'domain-modeling',
  'grill-me',
  'grill-with-docs',
  'grilling',
  'handoff',
  'implement',
  'implement-spec',
  'improve-codebase-architecture',
  'pr',
  'prototype',
  'research',
  'retro',
  'setup-matt-pocock-skills',
  'tdd',
  'teach',
  'to-questionnaire',
  'to-spec',
  'to-tickets',
  'triage',
  'wait-what',
  'wayfinder',
  'wizard',
  'writing-for-agents',
])

export const SUPPLEMENTAL_SKILL_NAMES = Object.freeze([
  'git-guardrails-claude-code',
  'migrate-to-shoehorn',
  'scaffold-exercises',
  'setup-pre-commit',
])

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function parseScalar(value) {
  const text = value.trim()
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1)
  }
  if (text === 'true') return true
  if (text === 'false') return false
  return text
}

function parseFrontmatter(raw, locator) {
  const text = raw.replace(/^\uFEFF/, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text)
  if (!match) throw new Error(`${locator}: missing YAML frontmatter`)
  const fields = new Map()
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const separator = line.indexOf(':')
    if (separator <= 0) throw new Error(`${locator}: malformed frontmatter line`)
    const key = line.slice(0, separator).trim()
    const value = parseScalar(line.slice(separator + 1))
    fields.set(key, value)
  }
  const name = String(fields.get('name') || '')
  const description = String(fields.get('description') || '')
  if (!SKILL_NAME.test(name)) throw new Error(`${locator}: invalid skill name '${name}'`)
  if (!description.trim()) throw new Error(`${locator}: missing skill description`)
  return {
    name,
    description,
    whenToUse: fields.has('when-to-use') ? String(fields.get('when-to-use') || '') : undefined,
    invocation: {
      modelInvocable: fields.get('disable-model-invocation') !== true,
      userInvocable: fields.get('user-invocable') !== false,
    },
    content: text.slice(match[0].length).trim(),
  }
}

async function discover(directory, names, source, rank, options) {
  const candidates = []
  const missing = []
  let root
  try {
    root = await realpath(directory)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    return { candidates, missing: [...names], complete: false }
  }
  for (const name of names) {
    options.signal?.throwIfAborted()
    const locator = path.join(root, name, 'SKILL.md')
    try {
      const actual = await realpath(locator)
      const relative = path.relative(root, actual)
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`${locator}: outside skill root`)
      const raw = await readFile(actual, 'utf8')
      const parsed = parseFrontmatter(raw, actual)
      if (parsed.name !== name) throw new Error(`${locator}: expected skill '${name}', got '${parsed.name}'`)
      candidates.push({
        path: actual,
        name,
        description: parsed.description,
        ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
        invocation: parsed.invocation,
        source,
        provider: DSH_PACKAGE_NAME,
        rank,
        locator: actual,
        resourceBase: { kind: 'directory', path: path.dirname(actual) },
        metadata: { catalog: source === 'bundled' ? 'vendor-1.8.0-rc.7' : 'supplemental' },
      })
    } catch (error) {
      if (error?.code === 'ENOENT' || /expected skill|invalid skill|missing skill description|missing YAML|malformed frontmatter/.test(String(error?.message))) {
        missing.push(name)
        continue
      }
      throw error
    }
  }
  return { candidates, missing, complete: missing.length === 0 }
}

export function createSkillCatalog({
  vendorSkillsDir,
  supplementalSkillsDir,
  readFileImpl = readFile,
  discoverImpl = discover,
} = {}) {
  if (!vendorSkillsDir) throw new Error('vendorSkillsDir is required')

  async function observation(options = {}) {
    const vendor = await discoverImpl(vendorSkillsDir, VENDOR_SKILL_NAMES, 'bundled', 350, options)
    const supplemental = supplementalSkillsDir
      ? await discoverImpl(supplementalSkillsDir, SUPPLEMENTAL_SKILL_NAMES, 'custom', 340, options)
      : { candidates: [], missing: [...SUPPLEMENTAL_SKILL_NAMES], complete: false }

    const byName = new Map()
    for (const candidate of [...vendor.candidates, ...supplemental.candidates]) {
      if (!byName.has(candidate.name)) byName.set(candidate.name, candidate)
    }
    const expected = [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES]
    const missing = [...new Set([...vendor.missing, ...supplemental.missing])]
    return {
      candidates: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)),
      complete: vendor.complete && supplemental.complete && byName.size === expected.length,
      missing,
      counts: {
        available: byName.size,
        vendor: vendor.candidates.length,
        supplemental: supplemental.candidates.length,
        expected: expected.length,
      },
    }
  }

  return {
    name: DSH_PACKAGE_NAME,
    async list(options) {
      const result = await observation(options)
      return { candidates: result.candidates, complete: result.complete }
    },
    async get(candidate, options = {}) {
      if (!candidate?.locator) return undefined
      const actual = await realpath(String(candidate.locator))
      const roots = [vendorSkillsDir, supplementalSkillsDir].filter(Boolean)
      const allowed = await Promise.all(roots.map(root => realpath(root).catch(() => null)))
      if (!allowed.some(root => root && !path.relative(root, actual).startsWith('..') && !path.isAbsolute(path.relative(root, actual)))) return undefined
      const raw = await readFileImpl(actual, { encoding: 'utf8', signal: options.signal })
      const parsed = parseFrontmatter(raw, actual)
      if (parsed.name !== candidate.name) return undefined
      const { rank: _rank, locator: _locator, ...summary } = candidate
      const result = { ...summary, content: parsed.content, metadata: candidate.metadata }
      if (options.includeTranslation) {
        // Only a matching sibling belongs to this source. In particular, do
        // not combine a local override with an unrelated bundled translation.
        const sibling = path.join(path.dirname(actual), 'SKILL.zh.md')
        try {
          const translation = await realpath(sibling)
          if (translation === sibling) {
            const rawZh = await readFileImpl(translation, { encoding: 'utf8', signal: options.signal })
            const zh = parseFrontmatter(rawZh, translation)
            if (zh.name === candidate.name && zh.content) result.contentZh = zh.content
          }
        } catch {
          options.signal?.throwIfAborted()
          // A missing or malformed optional translation keeps the primary text.
        }
      }
      return result
    },
    async summary(options) {
      const result = await observation(options)
      return {
        complete: result.complete,
        counts: result.counts,
        missing: result.missing,
      }
    },
    parseFrontmatter,
  }
}
