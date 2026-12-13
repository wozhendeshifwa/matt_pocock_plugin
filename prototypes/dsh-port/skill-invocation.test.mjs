import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dshSkillText } from './host/skill-invocation.mjs'
import { VENDOR_SKILL_NAMES, SUPPLEMENTAL_SKILL_NAMES } from './host/skill-catalog.mjs'

const names = [...VENDOR_SKILL_NAMES, ...SUPPLEMENTAL_SKILL_NAMES]

test('DSH drafts use slash invocations for registered skills without changing unrelated text', () => {
  const source = '$improve-codebase-architecture\n先用 $to-spec、$to-tickets，再按 $implement-spec 实施。\n价格 $100，变量 $unknown，路径 C:/to-spec。'
  assert.equal(dshSkillText(source, names), '/improve-codebase-architecture\n先用 /to-spec、/to-tickets，再按 /implement-spec 实施。\n价格 $100，变量 $unknown，路径 C:/to-spec。')
})
