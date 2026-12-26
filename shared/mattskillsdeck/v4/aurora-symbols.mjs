// Original Aurora outline vocabulary. The text is always the accessible label.
const paths = {
  home: 'M3 10 12 3 21 10V20H15V14H9V20H3Z',
  board: 'M3 4H21V20H3Z M9 4V20 M15 4V20 M6 8V11 M12 8V15 M18 8V10',
  factory: 'M3 9 12 4 21 9 12 14Z M3 13 12 18 21 13 M3 17 12 22 21 17',
  code: 'M7 6 1 12 7 18 M17 6 23 12 17 18 M14 3 10 21',
  skills: 'M12 2 14.6 9.4 22 12 14.6 14.6 12 22 9.4 14.6 2 12 9.4 9.4Z',
  settings: 'M4 6H8M12 6H20M4 12H14M18 12H20M4 18H6M10 18H20 M8 4H12V8H8Z M14 10H18V14H14Z M6 16H10V20H6Z',
  search: 'M17 10A7 7 0 1 1 3 10 7 7 0 1 1 17 10 M15 15 21 21',
  more: 'M5 11v2m7-2v2m7-2v2',
  up: 'M6 15 12 9 18 15',
  down: 'M6 9 12 15 18 9',
  left: 'M15 6 9 12 15 18',
  chevron: 'M9 6 15 12 9 18',
  arrow: 'M3 12H21M14 5 21 12 14 19',
  map: 'M3 3H9V9H3Z M15 15H21V21H15Z M3 15H9V21H3Z M6 9V15 M9 6H18V15',
  book: 'M12 6C8 3 5 3 2 4V19C6 18 9 18 12 21C15 18 18 18 22 19V4C19 3 16 3 12 6V21',
  clock: 'M21 12A9 9 0 1 1 3 12 9 9 0 1 1 21 12 M12 6V12L16 14',
  branch: 'M8 5A2 2 0 1 1 4 5 2 2 0 1 1 8 5M8 19A2 2 0 1 1 4 19 2 2 0 1 1 8 19M20 6A2 2 0 1 1 16 6 2 2 0 1 1 20 6M6 7V17M6 16C6 11 18 14 18 8',
  review: 'M3 5H21V18H10L5 22V18H3Z M7 11 11 14 17 8',
  check: 'M4 12 9 17 20 6',
  pass: 'M21 12A9 9 0 1 1 3 12 9 9 0 1 1 21 12 M8 12 11 15 16 9',
  fail: 'M10.6 3.2Q12 1.8 13.4 3.2L20.8 10.6Q22.2 12 20.8 13.4L13.4 20.8Q12 22.2 10.6 20.8L3.2 13.4Q1.8 12 3.2 10.6ZM9.6 9.6 14.4 14.4M14.4 9.6 9.6 14.4',
  blocked: 'M8 3H16L21 8V16L16 21H8L3 16V8ZM8 12H16',
  retest: 'M4 10A8.3 8.3 0 1 1 5 16M4 4V10H10M12 8V12L15 14',
  missing: 'M14 3H6A2 2 0 0 0 4 5V19Q4 21 6 21H18Q20 21 20 19V9ZM14 3V9H20M9.8 11.4C10 8.8 14.6 8.8 14.3 11.9Q14.3 13 12 14.1V14.5M12 17.3V17.5',
  run: 'M21 12A9 9 0 1 1 3 12 9 9 0 1 1 21 12M10 8 16 12 10 16Z',
  target: 'M21 12A9 9 0 1 1 3 12 9 9 0 1 1 21 12 M16 12A4 4 0 1 1 8 12 4 4 0 1 1 16 12',
  alert: 'M12 2 22 12 12 22 2 12Z M12 8V12M12 15V15.2',
  play: 'M6 4 20 12 6 20Z',
  pause: 'M8 5V19M16 5V19',
  close: 'M5 5 19 19 M19 5 5 19',
  expand: 'M14 3H21V10 M21 3 14 10 M3 14V21H10 M3 21 10 14',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12Z M15 12A3 3 0 1 1 9 12 3 3 0 1 1 15 12',
  pulse: 'M1 12H6L9 4 14 20 17 12H23',
  panel: 'M3 4H21V20H3Z M15 4V20',
  layers: 'M3 8 12 3 21 8 12 13Z M3 12 12 17 21 12M3 16 12 21 21 16',
  users: 'M12 8A4 4 0 1 1 4 8 4 4 0 1 1 12 8 M1 20Q2 10 14 16L16 20 M16 5Q22 8 16 11M18 15Q22 16 22 20',
  spark: 'M9 5 11 11 17 13 11 15 9 21 7 15 1 13 7 11ZM18 2V8M15 5H21',
  options: 'M3 7H7M12 7H21M3 17H13M18 17H21M12 7A2.5 2.5 0 1 1 7 7 2.5 2.5 0 1 1 12 7M18 17A2.5 2.5 0 1 1 13 17 2.5 2.5 0 1 1 18 17',
  modules: 'M3 3H10V10H3Z M14 3H21V10H14Z M3 14H10V21H3Z M14 14H21V21H14Z',
  route: 'M7 6A2.5 2.5 0 1 1 2 6 2.5 2.5 0 1 1 7 6 M17 18A2.5 2.5 0 1 1 22 18 2.5 2.5 0 1 1 17 18 M7 6H17A3 3 0 1 1 17 12H7A3 3 0 0 0 7 18H17',
  refresh: 'M20 9A8.2 8.2 0 1 0 20 15M20 4V9H15',
  restart: 'M4 10A8 8 0 1 1 4 15 M4 4V10H10',
}
export const iconFromPath = path => Object.keys(paths).find(name => paths[name] === path)
export function symbols(h) {
  function icon(name, size = 17) {
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: paths[name] || paths.target }))
  }
  function mark() {
    return h('svg', { width: 25, height: 25, viewBox: '0 0 34 34', fill: 'none', strokeWidth: 2.2, 'aria-hidden': true },
      h('path', { stroke: '#3276ff', d: 'M7 26C-1 23 8 10 16 4C22-.5 27 12 31 23C34 32 20 31 7 26Z' }),
      h('path', { stroke: '#5070ff', d: 'M8 24C3 21 12 10 17 8C24 5 26 17 27 23C28 29 13 27 8 24Z' }),
      h('path', { stroke: '#7454fb', d: 'M12 23C8 21 14 12 18 12C22 12 23 18 23 22C23 26 14 24 12 23Z' }))
  }
  function control(id, text, symbol, onClick, options = {}) {
    return h('button', { type: 'button', className: 'au-tool', title: text, 'aria-label': text,
      'data-aurora-action': id, onClick, ...options }, icon(symbol))
  }
  return { icon, mark, control }
}
const labels = {
  prepared: ['已准备', 'Prepared', 'target'], ready: ['可接续', 'Ready', 'run'],
  running: ['上报执行中', 'Reported running', 'run'], waiting: ['等待中', 'Waiting', 'clock'],
  blocked: ['受阻', 'Blocked', 'blocked'], paused: ['已暂停', 'Paused', 'pause'],
  stale: ['待复验', 'Recheck', 'retest'], rework: ['需返工', 'Rework', 'fail'],
  accepted: ['已验收', 'Accepted', 'pass'], pass: ['通过', 'Pass', 'pass'], fail: ['未通过', 'Failed', 'fail'],
  create: ['建立运行', 'Created', 'target'], pause: ['暂停运行', 'Paused', 'pause'],
  resume: ['解除暂停', 'Resumed', 'run'], promote: ['转入全流程', 'Full workflow', 'arrow'],
  revise: ['修订条件', 'Revised', 'retest'], progress: ['上报进展', 'Progress', 'pulse'],
  evidence: ['提交凭据', 'Evidence', 'review'], counter: ['反例', 'Counterexample', 'retest'],
  record: ['记录', 'Record', 'layers'], spec: ['规格审查', 'Specification review', 'review'],
  quality: ['质量审查', 'Quality review', 'code'], test: ['测试', 'Tests', 'target'],
  codex: ['Codex 原生', 'Native Codex', 'panel'], dsh: ['DSH 原生', 'Native DSH', 'panel'],
}
export function vocabulary(language) {
  const t = (zh, en) => language === 'en' ? en : zh
  t.label = key => Object.hasOwn(labels, key) ? t(...labels[key]) : key || t('未知', 'Unknown')
  t.icon = key => Object.hasOwn(labels, key) ? labels[key][2] : 'missing'
  t.time = value => Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(language === 'en' ? 'en-GB' : 'zh-CN',
      { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    : t('时间未知', 'Time unavailable')
  return t
}
