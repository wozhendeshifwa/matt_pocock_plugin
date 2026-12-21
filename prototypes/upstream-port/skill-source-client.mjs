// Keep source notices outside the frozen vendor bundle. Missing anchors fail the
// build so an upstream upgrade cannot silently drop the provenance boundary.
export function adaptSkillSourceDisplay(source) {
  function replace(before, after) {
    if (source.split(before).length !== 2) throw new Error('Skill source display boundary changed: ' + before);
    source = source.replace(before, () => after);
  }
  replace('const cached = pixelDetailCache[name];', 'const cached = null; // Re-read current project source on every detail open.');
  replace('"sd.miss": "这篇没有随包原文"', '"sd.miss": "未找到技能正文"');
  replace('"sd.missBody": "包里没有这一篇，不编内容。下面保留短描述："', '"sd.missBody": "当前来源缺少可读正文。下方仅显示目录简介。"');
  replace('"sd.miss": "No bundled copy for this one"', '"sd.miss": "Skill document unavailable"');
  replace('"sd.missBody": "There is no bundled copy for this one, so nothing is made up. Short description kept:"', '"sd.missBody": "The current source has no readable document. Only the catalog description is shown."');
  replace('h("div", { key: "rows" }, items.map(function(it) {',
    'h("p", { key: "source-notice", role: "note", "data-skill-source-notice": true }, tr("sd.listTitle").includes("技能") ? "目录列出本插件技能；当前项目来源请看详情。随包正文是参考，不代表宿主已加载。" : "Plugin skill catalog. See details for this project’s source. Bundled rules are reference material, not proof of host loading."),\n    h("div", { key: "rows" }, items.map(function(it) {');
  return source;
}
