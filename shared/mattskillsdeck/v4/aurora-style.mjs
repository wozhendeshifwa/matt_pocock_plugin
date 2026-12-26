export const css = `
.mattskills-shell[data-aurora] {
  container-type:inline-size; isolation:isolate; min-width:0; overflow:hidden;
  --ink:var(--dsw-alias-label-primary,#151d30); --muted:var(--dsw-alias-label-secondary,#56647b);
  --paper:var(--dsw-alias-bg-base,#fff); --line:color-mix(in srgb,var(--ink) 12%,var(--paper));
  --blue:light-dark(#2458e5,#8baeff); --wash:color-mix(in srgb,var(--blue) 6%,var(--paper));
  --fresh:light-dark(#057857,#70dfc4); --warn:light-dark(#a74a16,#ffb78d);
  --art-filter:none; --blend:multiply; --unit:14px; --gap:16px;
  --face:"Segoe UI Variable","Segoe UI","Noto Sans SC","Microsoft YaHei UI","PingFang SC",sans-serif;
}
.mattskills-shell[data-aurora][data-optics=dark] {
  --blue:#91b4ff; --fresh:#70dfc4; --warn:#ffb78d; --art-filter:invert(1) hue-rotate(180deg) saturate(1.35); --blend:screen;
}
.mattskills-shell[data-aurora][data-optics=light] { --blue:#2458e5; --fresh:#057857; --warn:#a74a16 }
.au {display:contents; color:var(--ink); font:var(--unit)/1.57 var(--face); font-variant-numeric:tabular-nums}
.au *, .au *:before, .au *:after {box-sizing:border-box}
.au [hidden],.au:has(.au-menu) ~ .mattskills-tabpanel {display:none!important}
.au :is(button,input,select) {font:inherit; color:inherit; min-width:0; margin:0}
.au button {appearance:none; border:0; display:inline-flex; align-items:center; justify-content:center; gap:6px;
  background:transparent; padding:0; cursor:pointer; border-radius:9px; box-shadow:none; text-align:inherit}
.au button:disabled {opacity:.48; cursor:default}
.au button:not(:disabled):hover {color:var(--blue); background:var(--wash)}
.au button[aria-pressed=true]:not(.au-core) {color:var(--blue);background:var(--wash)}
.au :is(button,input,select,summary,[tabindex]):focus-visible {outline:2px solid var(--blue);outline-offset:-2px}
.au svg {flex:none;display:block}
.au :is(h1,h2,h3,p) {margin:0;overflow-wrap:anywhere}
.au :is(h1,h2,h3,strong,b) {font-weight:600;color:var(--ink)}
.au h1 {font-size:clamp(21px,4.4cqw,28px);letter-spacing:-.032em;line-height:1.35;margin:8px 0}
.au h2 {font-size:calc(var(--unit) + 1px);line-height:1.45}
.au h3 {font-size:12px;color:var(--muted);margin:10px 0 4px}
.au p {color:var(--muted);line-height:1.58}
.au :is(small,time),.au .au-end {font-size:12px;line-height:18px;color:var(--muted)}
.au .au-end {margin-inline-start:auto}
.au .au-row,.au .au-head,.au .au-actions,.au .au-kicker,.au .au-tabs {display:flex;align-items:center;gap:8px;min-width:0}
.au .au-head {flex:none;min-height:49px;padding:6px 12px;gap:5px;border-bottom:1px solid var(--line);background:var(--paper)}
.au .au-brand {flex:0 1 auto;justify-content:flex-start;min-width:0;padding:2px;letter-spacing:-.025em}
.au .au-brand b {font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.au .au-version {flex:none;white-space:nowrap;color:var(--blue);font-size:11px;font-weight:600;
  background:var(--wash);padding:1px 7px;border-radius:16px;margin-inline-end:auto}
.au .au-tool {width:32px;height:32px;flex:none;color:var(--muted);font-weight:500}
.au .au-tabs {flex:none;order:10;justify-content:space-around;gap:1px;padding:4px max(3px,1cqw) 5px;
  background:color-mix(in srgb,var(--paper) 90%,transparent);backdrop-filter:blur(18px);border-top:1px solid var(--line)}
.au .au-tabs button {min-height:49px;flex:1 1 0;min-width:0;font-size:12px;flex-direction:column;gap:3px;
  line-height:16px;font-weight:500;color:var(--muted);padding:3px 0;overflow-wrap:anywhere}
.au .au-tabs .is-active {color:var(--blue);background:var(--wash);font-weight:600}
.au .au-screen {min-height:0;flex:1 1 auto;overflow:auto;overscroll-behavior:contain;background:var(--paper);
  scrollbar-width:thin;padding:var(--gap) clamp(12px,4.4cqw,30px) 20px;overflow-wrap:anywhere}
.au .au-screen[data-aurora-view=home] {display:flex;flex-direction:column;padding-top:4px}
.au .au-screen[data-aurora-view=home] > * {flex:none}
.au .au-team {order:-1;position:relative;margin-bottom:12px;min-width:0}
.au .au-art {position:relative;height:clamp(164px,26.5dvh,268px);isolation:isolate;overflow:hidden;background:var(--paper)}
.au .au-core,.au .au-core:hover:not(:disabled),.au .au-field {display:block;position:absolute;inset:0;
  width:100%;height:100%;background:transparent;border:none;padding:0;overflow:hidden;border-radius:10px}
.au .au-field {pointer-events:none}
.au .au-field canvas {mix-blend-mode:var(--blend)}
.au .au-field canvas {width:100%;height:100%;display:block;filter:var(--art-filter)}
.au .au-field > svg {position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:26%;height:56%;opacity:.85}
.au .au-field:has(canvas):not([data-unavailable]) > svg {display:none}
.au .au-art-tools {display:flex;align-items:center;justify-content:center;gap:4px}
.au .au-number {position:absolute;transform:translate(-50%,-50%);opacity:var(--spread,0);font-size:12px;
  padding:2px 4px;color:var(--blue);text-shadow:0 0 4px var(--paper),0 0 4px var(--paper);border-radius:50%;background:var(--paper)}
.au .au-index {color:var(--blue);font-variant-numeric:tabular-nums}
.au .au-art-tools .au-tool {border:1px solid var(--line);border-radius:50%;backdrop-filter:blur(12px);background:color-mix(in srgb,var(--paper) 80%,transparent)}
.au .au-caption {display:flex;margin-inline:auto;color:var(--muted);font-size:12px;padding:4px 9px;min-height:30px;flex-wrap:wrap}
.au .au-caption span {border-left:1px solid var(--line);padding-inline-start:8px}
.au .au-roster {max-height:clamp(144px,32dvh,380px);overflow:auto;scrollbar-width:thin;padding:4px 0}
.au .au-roster summary,.au .au-event summary {cursor:pointer;display:flex;align-items:center;gap:9px;padding:9px 2px;list-style:none}
.au summary::-webkit-details-marker {display:none}
.au summary:hover,.au summary:hover b {color:var(--blue)}
.au .au-roster details+details {border-top:1px solid var(--line)}
.au .au-roster summary {font-size:12px;color:var(--muted);flex-wrap:wrap}
.au .au-roster b {font-size:var(--unit);margin-right:auto}
.au .au-duty,.au .au-detail,.au .au-inspect {background:var(--wash);padding:12px;border-radius:12px;margin-bottom:6px;white-space:pre-wrap}
.au .au-duty > * {display:block}
.au .au-kicker {color:var(--blue);font-size:13px;font-weight:550;line-height:22px;flex-wrap:wrap}
.au [data-state=paused],.au [data-state=blocked],.au [data-state=stale] {color:var(--muted)}
.au [data-state=accepted],.au [data-state=pass] {color:var(--fresh)}
.au [data-state=rework],.au [data-state=fail] {color:var(--warn)}
.au .au-kicker :is(select,span) {margin-left:auto;color:var(--muted);max-width:42%}
.au .au-kicker select {border:1px solid var(--line);background:var(--paper);border-radius:9px;padding:3px 6px;width:auto}
.au .au-story h1 {text-wrap:balance}
.au .au-story p {display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.au .au-actions {margin:14px 0 0;gap:10px;flex-wrap:wrap}
.au .au-primary,.au .au-ghost {min-height:37px;border-radius:24px;font-weight:550;font-size:var(--unit);padding:6px 16px;gap:8px}
.au .au-primary {background:#295ff6;color:white;box-shadow:0 2px 5px #154fe619}
.au .au-primary:hover:not(:disabled) {color:#fff;background:#1749dc}
.au .au-primary:focus-visible {outline-color:white}
.au .au-ghost {border:1px solid var(--line);background:var(--paper)}
.au .au-link {color:var(--blue);font-size:13px;gap:3px;min-height:29px}
.au :is(.au-meter,.au-events,.au-issues,.au-lines) {margin-top:20px}
.au .au-meter {padding:12px clamp(11px,3.5cqw,22px);border:1px solid var(--line);border-radius:18px;box-shadow:0 3px 10px #14386e05}
.au .au-meter .au-row {gap:6px;flex-wrap:wrap}
.au .au-meter .au-row > span {font-size:13px;color:var(--muted)}
.au .au-count {margin:11px 0;color:var(--muted)}
.au .au-count strong {font-size:30px;letter-spacing:-.06em;line-height:1.1}
.au .au-count small,.au .au-byline {display:block}
.au .au-chain {margin-left:auto;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;max-width:100%;gap:2px}
.au .au-node {gap:5px;flex-direction:column;padding:3px 0;width:clamp(22px,6.8cqw,37px)}
.au .au-node small {font-size:11px;line-height:14px}
.au .au-history {border-top:1px solid var(--line);padding-top:7px}
.au .au-events > .au-row,.au .au-issues > .au-row {margin-bottom:7px}
.au .au-event {position:relative;padding-inline-start:5px}
.au .au-event:not(:last-child)::before {content:"";position:absolute;top:calc(50% + 10px);left:14px;height:calc(100% - 20px);width:1px;background:var(--line)}
.au .au-event[open]::before {display:none}
.au .au-event summary > span {flex:1;color:var(--muted);font-size:13px}
.au .au-event summary time {flex:none;font-size:11.5px}
.au .au-event code {display:block;overflow-wrap:anywhere;font-size:12px}
.au .au-entry {display:flex;width:100%;justify-content:flex-start;gap:9px;padding:10px 4px;text-align:start;line-height:1.5}
.au .au-entry+.au-entry {border-top:1px solid var(--line);border-radius:0}
.au .au-entry span {flex:1;overflow-wrap:anywhere}
.au .au-menu input {flex:1;background:var(--wash);border:1px solid var(--line);padding:7px 10px;border-radius:10px}
.au .au-links,.au .au-grid {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.au .au-links button,.au .au-grid button {justify-content:flex-start;min-height:35px;line-height:1.4;padding:6px 8px;font-size:13px;background:color-mix(in srgb,var(--ink) 3%,var(--paper))}
.au .au-links svg {color:var(--blue)}
.au .au-foot {display:block;margin-top:12px}
.au .au-gallery {text-align:center}
.au .au-gallery .au-actions {justify-content:center}
.au .au-gallery .au-art {height:clamp(180px,32dvh,396px)}
.au .au-grid {grid-template-columns:repeat(4,minmax(0,1fr));margin-block:20px;gap:6px}
.au .au-grid button {justify-content:center;flex-wrap:wrap;gap:3px}
.au .au-grid small {font-size:10px}
.au .au-map {margin:12px 0;overflow:auto;max-height:45dvh;scrollbar-width:thin;background:radial-gradient(var(--line) .65px,transparent .9px);background-size:13px 13px}
.au .au-map path {opacity:.54}
.au .au-map path.au-lit {opacity:1;stroke-width:2.6}
.au .au-map .au-stop {position:absolute;box-sizing:border-box;height:68px;padding:6px 9px;gap:3px;
  flex-direction:column;align-items:stretch;justify-content:flex-start;text-align:left;border:1px solid var(--line);
  background:var(--paper);font-size:13px;line-height:17px;color:var(--ink)}
.au .au-stop-meta {display:flex;align-items:center;gap:4px;font-size:12px;white-space:nowrap;color:var(--muted)}
.au .au-stop-meta b {flex:1;overflow:hidden;text-overflow:ellipsis;color:var(--ink)}
.au .au-stop-meta svg {flex:none}
.au .au-stop-title {display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;
  overflow:hidden;overflow-wrap:anywhere;white-space:normal}
.au .au-map .au-stop:hover {border-color:var(--blue)}
.au .au-map .au-stop[aria-pressed=true] {outline:2px solid var(--blue);outline-offset:1px}
.mattskills-shell[data-aurora] .mattskills-tabpanel {min-width:0;scrollbar-width:thin}
.mattskills-shell [data-draft-toolbar] {display:flex;flex-wrap:wrap;gap:6px;padding:8px 12px 0}

.mattskills-shell[data-aurora] [data-mattskills-panel=board] {
  font-family:var(--face);
  --beam:linear-gradient(105deg,var(--blue),color-mix(in srgb,var(--blue) 55%,var(--fresh)),var(--fresh));
  & [data-draft-toolbar] {
    position:relative;isolation:isolate;gap:8px;padding:14px 12px;
    background:radial-gradient(ellipse at 4% 0%,var(--wash),transparent 75%),var(--paper);
  }
  & [data-draft-toolbar]::after {
    content:"";position:absolute;inset:auto 14px 0;height:2px;background:var(--beam);opacity:.6;
    mask-image:linear-gradient(90deg,transparent,black 20%,black 75%,transparent)
  }
  & [data-draft-toolbar] button {
    flex:1 0 auto;min-height:36px;color:var(--blue);font:600 13px var(--face);
    background:var(--paper);border:1px solid color-mix(in srgb,var(--blue) 22%,var(--paper));border-radius:12px;
    box-shadow:0 2px 8px color-mix(in srgb,var(--blue) 6%,transparent)
  }
  & [data-draft-toolbar] button:hover {background:var(--wash);border-color:var(--blue)}
  & .dsws-chip[aria-pressed] {border-color:transparent!important;color:var(--muted)!important;background:transparent!important;font-size:11px!important}
  & .dsws-chip[aria-pressed=true], & .dsws-tab.on {color:var(--blue)!important;background:var(--wash)!important;font-weight:600}
  & [data-compact-board] {color:var(--muted);font-family:var(--face)}
  & [data-board-section] h3 {display:flex;align-items:center;gap:9px;color:var(--ink);letter-spacing:.02em}
  & [data-board-section] h3::before {
    content:"";width:15px;height:15px;border-radius:60% 40% 55% 45%;transform:rotate(-32deg);
    background:conic-gradient(from 10deg,var(--blue),var(--fresh),var(--blue));mask:radial-gradient(transparent 38%,black 43%)
  }
  & [data-board-item] {border:1px solid var(--line)!important;border-radius:16px;margin:10px 0;padding:10px!important;
    background:linear-gradient(155deg,var(--wash),var(--paper) 50%);box-shadow:0 3px 12px #14386e06}
  & [data-board-item] [data-board-item] {border:none!important;border-radius:0;background:transparent;box-shadow:none;padding:8px 0!important;margin:4px 0}
  & [data-board-item] .dsws-aggrow {background:transparent!important;border:none!important;padding:3px 0!important;color:var(--ink)}
  & [data-board-item] .dsws-aggrow:hover {background:var(--wash)!important}
  & [data-board-item] .dsws-idnum {color:var(--blue)!important;border:none!important;background:transparent;font:600 12px/1.7 var(--face)}
  & [data-board-item] .dsws-tt-wrap {font:600 14px/1.55 var(--face);color:var(--ink)}
  & [data-board-item] button.dsws-btn {color:var(--muted);background:transparent;border-color:transparent;border-radius:9px}
  & [data-board-item] button[data-open-factory] {color:var(--blue);background:var(--wash)!important;font-weight:600}
  & [data-board-item] button[data-open-acceptance] {color:var(--blue)}
  & [data-board-item] button.dsws-btn:hover {background:var(--wash)!important;border-color:var(--line);color:var(--blue)}
  & [data-board-item] .msd-measures {color:var(--muted);font-size:11px;gap:4px 8px}
  & .dsws-tags .dsws-chip:empty {display:none!important}
  & .dsws-tags .dsws-chip:not(.dsws-blocked) {background:var(--wash)!important;color:var(--blue)!important;border-color:transparent!important}
  & .msd-progress span:not(:has(b)) {justify-content:center;color:var(--blue);font-weight:600}
  & .msd-progress span:has(b)::after {content:"";height:3px;border-radius:4px;background:var(--beam) left/var(--done) 100% no-repeat,var(--line)}
  & .msd-progress {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin-block:9px}
  & .msd-progress span {display:flex;flex-direction:column;gap:3px}
  & .msd-progress b {color:var(--ink);font:600 14px/1.35 var(--face)}
  & .msd-measures strong {color:var(--warn);font-weight:500}
  & .msd-measures button {margin-left:auto}
}
.mattskills-shell[data-aurora] .dsws-aggrow {border-radius:12px!important;line-height:1.55}
.mattskills-shell[data-aurora] :is(.dsws-tab,.dsws-btn) {border-radius:9px}
.mattskills-shell[data-aurora] .dsws-tab.on {color:var(--blue)}
.mattskills-shell[data-aurora] .v4-card {border-radius:16px;box-shadow:0 3px 10px #14386e05}
.mattskills-shell[data-aurora] .msd-v4 {font-family:var(--face);font-size:var(--unit);line-height:1.55}
@container (max-width:370px) {
  .au .au-head {gap:2px;padding-inline:6px}
  .au .au-actions {gap:7px}
  .au .au-actions :is(.au-primary,.au-ghost) {padding-inline:11px}
  .au .au-count .au-chain {gap:0}
  .au .au-count {flex-wrap:wrap;column-gap:3px}
  .au .au-node {width:22px}
  .au .au-grid button {flex-direction:column}
  .au .au-row {flex-wrap:wrap}
}
@container (min-width:560px) {
  .au .au-story {display:grid;align-items:center;grid-template-columns:minmax(0,1fr) auto;gap:0 20px}
  .au .au-story .au-actions {grid-area:1/2/4/3;margin:0;flex-direction:column}
  .au .au-story .au-actions button {width:100%}
  .au .au-tabs button {flex-direction:row;gap:6px;font-size:13px;min-height:40px}
  .au .au-links {grid-template-columns:repeat(3,minmax(0,1fr))}
}
@media (max-height:660px) {
  .au .au-head {min-height:41px;padding-block:3px}
  .au .au-team .au-art {height:140px}
  .au .au-team {margin-bottom:5px}
  .au .au-tabs button {min-height:40px;gap:2px}
}
@media (forced-colors:active) {
  .au button {border:1px solid ButtonText}
  .au .au-field {mix-blend-mode:normal}
  .au .au-map path {stroke:CanvasText}
}
`
