export const knowledgeCSS = `
.dk {
  --k-text:var(--dsw-alias-label-primary,#192336);--k-dim:var(--dsw-alias-label-secondary,#57677a);
  --k-paper:var(--dsw-alias-bg-base,#fff);--k-line:color-mix(in srgb,var(--k-text) 13%,var(--k-paper));
  --k-accent:var(--blue,light-dark(#2659d9,#91b4ff));--k-pale:color-mix(in srgb,var(--k-accent) 7%,var(--k-paper));
  --k-positive:var(--fresh,light-dark(#076851,#73dcc6));--k-alert:var(--warn,light-dark(#9a461b,#ffb88c));
  --k-quiet:color-mix(in srgb,var(--k-text) 4%,var(--k-paper));
  font:14px/1.6 var(--face,"Segoe UI","Microsoft YaHei UI",sans-serif);
  color:var(--k-text);background:var(--k-paper);container-type:inline-size;
  padding:14px clamp(10px,4%,22px) 24px;overflow-wrap:anywhere;margin-inline:auto;max-width:860px
}
.dk *{box-sizing:border-box;min-width:0}
.dk [hidden]{display:none!important}
.dk :is(h1,h2,h3,p){margin:0;color:inherit;line-height:1.5}
.dk h1{font-size:20px;font-weight:650;letter-spacing:.01em}
.dk h2{font-size:15px;font-weight:600}
.dk :is(small,.dk-meta){font-size:12px;color:var(--k-dim);line-height:1.6}
.dk :is(button,select,input,textarea){font:inherit;color:inherit;background:var(--k-paper);border:1px solid var(--k-line);border-radius:9px;padding:7px 10px;max-width:100%;line-height:1.5;margin:0}
.dk button{display:inline-flex;align-items:center;gap:6px;text-align:left;justify-content:center;cursor:pointer;min-height:34px;font-size:13px}
.dk :is(button,input,textarea,select,summary):focus-visible{outline:2px solid var(--k-accent);outline-offset:1px}
.dk button:disabled{opacity:.53;cursor:default}
.dk button:not(:disabled):hover{color:var(--k-accent);background:var(--k-pale)}
.dk :is(select,input,textarea){width:100%}
.dk textarea{resize:vertical;display:block;min-height:75px}
.dk summary{cursor:pointer;line-height:1.7}
.dk button.dk-main{background:var(--k-accent);color:var(--k-paper);border-color:transparent;font-weight:600}
.dk button.dk-sub{background:var(--k-pale);color:var(--k-accent);border-color:transparent}
.dk .dk-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.dk .dk-push{margin-inline-start:auto}
.dk.dk-stack,.dk .dk-stack{display:flex;flex-direction:column;align-items:stretch;gap:11px}
.dk label{display:grid;gap:5px}
.dk .dk-rail{display:flex;gap:6px;padding:3px;border-radius:11px;background:var(--k-quiet)}
.dk .dk-rail button{flex:1 0 auto;border:none;background:transparent;line-height:1.4;padding:7px 4px;color:var(--k-dim)}
.dk .dk-rail button[aria-pressed=true]{font-weight:650;background:var(--k-paper);color:var(--k-accent);box-shadow:0 1px 4px var(--k-line)}
.dk .dk-note{padding:10px 12px;border-radius:9px;font-size:13px;background:var(--k-pale);color:var(--k-text);white-space:pre-wrap}
.dk .dk-warning{color:var(--k-alert);background:color-mix(in srgb,var(--k-alert) 7%,var(--k-paper))}
.dk .dk-search{display:flex;align-items:center;gap:7px}
.dk .dk-search select{width:auto;max-width:42%}
.dk .dk-search input{flex:1}
.dk .dk-item{border-bottom:1px solid var(--k-line)}
.dk .dk-title{background:transparent;border:none;display:flex;align-items:center;gap:8px;text-align:left;width:100%;min-height:47px;padding:9px 2px;font-size:14px;font-weight:550}
.dk .dk-title>span:first-child{flex:1}
.dk .dk-title[aria-expanded=true]{color:var(--k-accent);font-weight:650}
.dk .dk-title:after{content:'';width:6px;height:6px;flex:none;border:solid var(--k-dim);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:0 5px 0 2px}
.dk .dk-title[aria-expanded=true]:after{transform:rotate(-135deg)}
.dk .dk-chip{padding:2px 7px;background:var(--k-quiet);color:var(--k-dim);border-radius:6px;font-weight:500;font-size:12px;flex:none}
.dk [data-tone=good]{color:var(--k-positive);background:color-mix(in srgb,var(--k-positive) 9%,var(--k-paper))}
.dk [data-tone=warn]{color:var(--k-alert);background:color-mix(in srgb,var(--k-alert) 9%,var(--k-paper))}
.dk .dk-body{padding:2px 2px 16px;gap:9px}
.dk .dk-paragraph,.dk pre{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}
.dk pre{font:12px/1.75 Consolas,monospace;margin:6px 0;padding:10px;background:var(--k-quiet);border-radius:7px}
.dk .dk-link{justify-content:flex-start;font-size:13px;line-height:1.55;padding:5px 9px;color:var(--k-accent);border:none;background:var(--k-pale)}
.dk .dk-lines{padding:0;border-radius:9px;overflow:hidden;background:var(--k-quiet)}
.dk .dk-line{display:flex;padding:3px 7px;gap:7px;white-space:pre-wrap;font-size:13px}
.dk .dk-line b{min-width:1em;text-align:center;user-select:none}
.dk .dk-blank{padding:18px 8px;line-height:1.7;text-align:center;color:var(--k-dim)}
.dk .dk-group{border-top:1px solid var(--k-line);padding-top:10px}
.dk .dk-group b{font-size:13px}
.dk .dk-draft{font-size:13px;line-height:1.65}
@container(max-width:330px){
  .dk .dk-rail{gap:2px}.dk .dk-rail button{padding:6px 2px;font-size:12px}
  .dk .dk-row{gap:5px}.dk h1{font-size:18px}.dk .dk-search select{max-width:41%}
}
@container(max-width:233px){.dk .dk-rail{display:grid;grid-template-columns:1fr 1fr}}
@media(pointer:coarse){.dk button,.dk input,.dk select{min-height:44px}.dk :is(input,textarea){font-size:16px}}
`
