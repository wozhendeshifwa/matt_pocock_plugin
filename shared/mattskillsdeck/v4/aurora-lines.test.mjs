import test from 'node:test'
import assert from 'node:assert/strict'
import { createEvidence } from './aurora-evidence.mjs'
import { vocabulary } from './aurora-symbols.mjs'

const text = node => typeof node === 'string' ? node : node?.children?.map(text).join('') ?? ''
const find = (node, name) => [
  ...(node?.props?.className === name ? [node] : []),
  ...(node?.children ?? []).flatMap(child => find(child, name))
]

for (const lang of ['zh', 'en']) test('Dependencies show each condition before selection · ' + lang, () => {
  const t = vocabulary(lang)
  const criteria = ['a','b','c','d'].map((id, i) => ({
    id, text: 'Check ' + id + ' long title'.repeat(12), status: i ? 'blocked' : 'accepted',
    dependsOn: [[], ['a'], ['a'], ['a','b','c']][i], blockedBy: i ? ['a'] : []
  }))
  const state = []
  let slot
  const { Lines } = createEvidence({
    createElement: (type, props, ...children) => ({type, props, children: children.flat(Infinity)}),
    useRef: () => ({current: null}),
    useState(initial) {
      const key = slot++
      state[key] ??= initial
      return [state[key], next => { state[key] = typeof next === 'function' ? next(state[key]) : next }]
    }
  })
  const render = () => { slot = 0; return Lines({run: { criteria }, t}) }
  const tree = render()
  const nodes = find(tree, 'au-stop')
  assert.equal(nodes.length, criteria.length)
  nodes.forEach((node, i) => {
    const c = criteria[i]
    assert.ok(text(node).includes(t.label(c.status)))
    assert.ok(text(node).includes('Check ' + c.id))
    assert.ok(node.props['aria-label'].startsWith(c.id + ' · '))
  })
  const press = key => render().props.onKeyDown({key, preventDefault() {}})
  const original = globalThis.requestAnimationFrame
  try {
    globalThis.requestAnimationFrame = fn => fn()
    press('-')
    press('ArrowRight')
    assert.ok(text(find(render(), 'au-inspect')[0]).includes(criteria[1].text))
    for (const key of ['+', '+', '+', '0']) {
      press(key)
      assert.equal(find(render(), 'au-stop')[1].props['aria-pressed'], true)
    }
  } finally {
    if (original) globalThis.requestAnimationFrame = original
    else delete globalThis.requestAnimationFrame
  }
})
