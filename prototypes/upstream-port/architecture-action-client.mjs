// Add a project-scoped architecture draft beside the existing requirement and bug actions.
export function adaptArchitectureAction(source) {
  function once(before, after) {
    if (source.split(before).length !== 2) throw new Error('Architecture action boundary changed: ' + before.slice(0, 80));
    source = source.replace(before, () => after);
  }

  once("        'panel.newBugTitle': '新会话中打开 /wayfinder 新增 BUG 单 prompt（继承当前工作区）',",
    "        'panel.newBugTitle': '新会话中打开 /wayfinder 新增 BUG 单 prompt（继承当前工作区）',\n        'panel.newArchitecture': '+ 架构优化',\n        'panel.newArchitectureTitle': '在同项目的新聊天中填入架构优化草稿；不会自动发送',");
  once("        'panel.newBugTitle': 'Open a /wayfinder new-BUG prompt in a new session (same workspace)',",
    "        'panel.newBugTitle': 'Open a /wayfinder new-BUG prompt in a new session (same workspace)',\n        'panel.newArchitecture': '+ Architecture',\n        'panel.newArchitectureTitle': 'Fill an architecture improvement draft in a new chat for this project; nothing is sent automatically',");

  const bugButton = "    h('button', { className: 'dsws-btn', 'data-priority': 1, onMouseMove: function (e) { tabsTip(e, tr('panel.newBugTitle'), 1) }";
  const architectureButton = `    h('button', { className: 'dsws-btn', type: 'button', 'data-architecture-action': '', 'data-priority': 3, 'aria-label': tr('panel.newArchitecture'), title: tr('panel.newArchitectureTitle'), onMouseMove: function (e) { tabsTip(e, tr('panel.newArchitectureTitle'), 3) }, onMouseLeave: tabsTipOff, onClick: function () {
      const text = promptTextFor(s, 'newArchitectureReview', { related: '' });
      const title = promptLang() === 'en' ? '[New] Architecture improvement' : '[New] 架构优化';
      openTextInNewSession(s, text, title);
    }, style: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', fontSize: 11, flex: 'none', background: 'transparent', border: '1px solid #60a5fa', color: '#60a5fa', fontWeight: 600 } }, [
      Ic({ n: 'branch', size: 11 }),
      h('span', null, tr('panel.newArchitecture')),
    ]),
`;
  once(bugButton, architectureButton + bugButton);
  return source;
}
