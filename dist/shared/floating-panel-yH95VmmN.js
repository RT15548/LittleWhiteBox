import{n as A}from"./async-errors-C4kfchr9.js";import{a as Ae}from"./image-save-core-DYDr6ZYc.js";import{Gt as ae,Qt as z,Xt as P,Zt as nt,en as ot}from"./gallery-cache-CDHxYAhr.js";import{Ft as Ne,Mt as y}from"./draw-common-B8vSBVQb.js";import{g as rt,h as at,t as Pe}from"./floor-image-job-BkAFM5sV.js";import{a as De,d as Fe,i as H,o as fe,s as R,t as Oe,u as Me}from"./novel-draw-BB40N2i5.js";import{s as it}from"./max-images-override-CyT8Z-7G.js";import{i as _,n as xe,o as $e,r as st}from"./draw-run-controls-BFxfnEby.js";import{n as be,t as lt}from"./message-toolbar-DqDV3oLB.js";import{a as dt,c as ze,d as ct,f as ut,i as Se,l as Ge,m as pt,o as ft,p as we,r as qe,s as Ie,t as _e,u as gt}from"./draw-run-ui-state-DXi8VFwb.js";import{getContext as G}from"../../../../../extensions.js";var pe={empty:"暂无画师串预设",unnamed:"未命名",thumbnailFailed:"画师串预设预览加载失败"},K=64;function mt(e){const t=e.ownerDocument,n=t.defaultView;let o=[],r=null,l=0,a=!1,c;function p(C,k,E){const f=t.createElement(C);return f.className=k,E!==void 0&&(f.textContent=E),f}function L(){r=null;const C=e.clientWidth;if(a||!C||!o.length)return;l=C;const k=e.contains(t.activeElement)?t.activeElement:null,E=e.scrollTop,f=parseFloat(n.getComputedStyle(e).gap),m=n.getComputedStyle(o[0].card),w=parseFloat(m.borderLeftWidth)+parseFloat(m.borderRightWidth),F=I=>I.image.naturalWidth?I.image.naturalWidth/I.image.naturalHeight:1,x=I=>(C-f*(I.length-1)-w*I.length)/I.reduce(($,V)=>$+F(V),0),le=[];let N=[];function de(I){const $=p("div","nd-preset-photo-row"),V=x(N),ue=I&&(N.length===1||V>K*1.25)?Math.min(V,K):V;for(const X of N)X.card.style.width=`${F(X)*ue+w}px`,X.image.style.setProperty("height",`${ue}px`,"important"),X.image.style.setProperty("max-height",`${ue}px`,"important"),$.append(X.card);le.push($),N=[]}for(const I of o.filter($=>$.image))N.length>=3&&x([...N,I])<K*.85&&x(N)<=K*1.25&&de(!1),N.push(I),x(N)<=K&&de(!1);N.length&&de(!0);const ce=p("div","nd-preset-tags");for(const I of o.filter($=>!$.image))ce.append(I.card);ce.childElementCount&&le.push(ce),e.replaceChildren(...le),e.scrollTop=E,k?.focus({preventScroll:!0})}function S(){a||r!==null||!o.length||(r=n.requestAnimationFrame(L))}const D=new n.ResizeObserver(()=>{e.clientWidth!==l&&S()});return D.observe(e),{render(C,k){c?.abort(),c=new n.AbortController;const E=e.contains(t.activeElement)?t.activeElement.dataset.presetId:null;o=C.map(f=>{const m=p("div","nd-preset-card");m.classList.toggle("active",f.id===k),m.dataset.presetId=f.id,m.tabIndex=0,m.setAttribute("role","button"),m.setAttribute("aria-pressed",String(f.id===k));const w=f.name||pe.unnamed;m.title=w,m.setAttribute("aria-label",w),m.addEventListener("keydown",x=>{x.key!=="Enter"&&x.key!==" "||(x.preventDefault(),m.click())});const F={card:m,image:null};if(m.classList.toggle("nd-preset-text",!f.thumbnail),f.thumbnail){const x=p("img","nd-preset-thumb");F.image=x,x.alt="",x.loading="lazy",x.decoding="async",x.style.setProperty("width","100%","important"),x.addEventListener("load",S,{signal:c.signal}),x.addEventListener("error",()=>{console.warn(pe.thumbnailFailed,{presetId:f.id}),x.remove(),F.image=null,m.style.removeProperty("width"),m.classList.add("nd-preset-text"),S()},{once:!0,signal:c.signal}),x.src=f.thumbnail,m.append(x)}return m.append(p("span","nd-preset-check","✓"),p("div","nd-preset-name",w)),F}),e.replaceChildren(...o.map(f=>f.card)),o.length||e.append(p("div","nd-preset-empty",pe.empty)),E&&o.find(f=>f.card.dataset.presetId===E)?.card.focus({preventScroll:!0}),S()},destroy(){a=!0,D.disconnect(),c?.abort(),r!==null&&n.cancelAnimationFrame(r),o=[]}}}var Ue="xb_novel_float_pos",W=8e3,vt="novelai",J=new WeakMap,i={IDLE:"idle",SUBMITTING:"submitting",ACCEPTED:"accepted",UNCERTAIN:"uncertain",QUEUED:"queued",LLM:"llm",GEN:"gen",COOLDOWN:"cooldown",RECONNECTING:"reconnecting",CANCELLING:"cancelling",BACKEND_LEGACY:"backend_legacy",SUCCESS:"success",PARTIAL:"partial",ERROR:"error"},ht=[{value:"default",label:"跟随预设",width:null,height:null},{value:"auto",label:"AI 自动（按构图）",width:null,height:null},{value:"832x1216",label:"832 × 1216  竖图",width:832,height:1216},{value:"1216x832",label:"1216 × 832  横图",width:1216,height:832},{value:"1024x1024",label:"1024 × 1024  方图",width:1024,height:1024},{value:"768x1280",label:"768 x 1280  大竖",width:768,height:1280},{value:"1280x768",label:"1280 x 768  大横",width:1280,height:768}],g=new Map,Y=new Map,M=null,s=null,b=null,T=i.IDLE,U=null,v={success:0,total:0,error:null,startTime:0},O=null,Z=null,ne=0,h={},Le=!1,ge=null,Be=74,We=98,xt=`

/* ═══════════════════════════════════════════════════════════════════════════
   楼层按钮样式
   ═══════════════════════════════════════════════════════════════════════════ */
.nd-float.nd-novel {
    position: relative;
    user-select: none;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}

.nd-novel .nd-capsule{
    box-sizing: border-box;
    width: ${Be}px;
    height: var(--nd-h);
    background: var(--nd-bg);
    border: 1px solid var(--nd-border);
    border-radius: 17px;
    position: relative;
    overflow: hidden;
    transition: all 0.35s cubic-bezier(0.4, 0, 0.2, 1);
}

.nd-float.nd-novel:hover .nd-capsule {
    background: var(--nd-bg-hover);
    border-color: var(--nd-border-hover);
}

.nd-float.nd-novel.working .nd-capsule { border-color: var(--nd-warning); }
.nd-float.nd-novel.cooldown .nd-capsule { border-color: var(--nd-info); background: color-mix(in srgb, var(--nd-info) 10%, var(--nd-bg)); }
.nd-float.nd-novel.success .nd-capsule { border-color: var(--nd-success); background: color-mix(in srgb, var(--nd-success) 10%, var(--nd-bg)); }
.nd-float.nd-novel.partial .nd-capsule { border-color: var(--nd-warning); background: color-mix(in srgb, var(--nd-warning) 10%, var(--nd-bg)); }
.nd-float.nd-novel.error .nd-capsule { border-color: var(--nd-error); background: color-mix(in srgb, var(--nd-error) 10%, var(--nd-bg)); }

/* 非空闲状态：胶囊右侧多出 24px，放常驻菜单按钮（生成中也能打开菜单/设置） */
.nd-float.nd-novel.working .nd-capsule,
.nd-float.nd-novel.cooldown .nd-capsule,
.nd-float.nd-novel.success .nd-capsule,
.nd-float.nd-novel.partial .nd-capsule,
.nd-float.nd-novel.error .nd-capsule { width: ${We}px; }

.nd-novel .nd-inner{
    display: grid;
    width: 100%;
    height: 100%;
    grid-template-areas: "s";
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    pointer-events: none;
}

.nd-novel .nd-layer{
    grid-area: s;
    min-width: 0;
    min-height: 0;
    display: flex;
    align-items: center;
    width: 100%;
    height: 100%;
    transition: opacity 0.2s, transform 0.2s;
    pointer-events: auto;
}

.nd-novel .nd-layer-idle{ opacity: 1; visibility: visible; transform: translateY(0); }

.nd-float.nd-novel.working .nd-layer-idle,
.nd-float.nd-novel.cooldown .nd-layer-idle,
.nd-float.nd-novel.success .nd-layer-idle,
.nd-float.nd-novel.partial .nd-layer-idle,
.nd-float.nd-novel.error .nd-layer-idle {
    opacity: 0;
    visibility: hidden;
    transform: translateY(-100%);
    pointer-events: none;
}

.nd-novel .nd-btn-draw{
    flex: 1;
    height: 100%;
    border: none;
    background: transparent;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    color: var(--nd-text-primary);
    transition: background 0.15s;
    font-size: 16px;
}
.nd-novel .nd-btn-draw:hover { background: var(--nd-bg-active); }
.nd-novel .nd-btn-draw:active{ transform: scale(0.92); }

.nd-novel button { margin: 0; padding: 0; box-shadow: none; }
.nd-novel button:focus-visible { outline: 2px solid var(--nd-text-secondary); outline-offset: -3px; }
.nd-novel .nd-icon { display: block; width: 16px; height: 16px; flex-shrink: 0; pointer-events: none; }
.nd-novel .nd-arrow { display: flex; align-items: center; justify-content: center; }
.nd-novel .nd-arrow .nd-icon { width: 12px; height: 12px; }

.nd-novel .nd-auto-dot{
    position: absolute;
    top: 7px;
    right: 6px;
    width: 6px;
    height: 6px;
    background: var(--nd-success);
    border-radius: 50%;
    box-shadow: 0 0 6px var(--nd-success);
    opacity: 0;
    transform: scale(0);
    transition: all 0.2s;
}
.nd-float.nd-novel.auto-on .nd-auto-dot { opacity: 1; transform: scale(1); }

.nd-novel .nd-sep{ width: 1px; height: 12px; background: var(--nd-border); }

.nd-novel .nd-btn-menu {
    width: 24px;
    height: 100%;
    border: none;
    background: transparent;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--nd-text-secondary);
    font-size: 8px;
    opacity: 1;
    transition: opacity 0.25s, transform 0.25s;
}
.nd-float.nd-novel:hover .nd-btn-menu { opacity: 1; }
.nd-novel .nd-btn-menu:hover { background: var(--nd-bg-active); color: var(--nd-text-primary); }

/* 常驻菜单按钮：只在非空闲状态显示（空闲时由 idle 层自己的菜单按钮负责） */
.nd-novel .nd-btn-menu-persist {
    display: none;
    position: absolute;
    top: 0;
    right: 0;
    z-index: 2;
    box-sizing: border-box;
    border-left: 1px solid var(--nd-border);
}
.nd-float.nd-novel.working .nd-btn-menu-persist,
.nd-float.nd-novel.cooldown .nd-btn-menu-persist,
.nd-float.nd-novel.success .nd-btn-menu-persist,
.nd-float.nd-novel.partial .nd-btn-menu-persist,
.nd-float.nd-novel.error .nd-btn-menu-persist { display: flex; }

.nd-novel .nd-arrow{ transition: transform 0.2s; }
.nd-float.nd-novel.expanded .nd-arrow { transform: rotate(180deg); }

.nd-novel .nd-layer-active {
    box-sizing: border-box;
    border: 0;
    background: transparent;
    padding: 0 6px;
    opacity: 0;
    visibility: hidden;
    transform: translateY(100%);
    justify-content: center;
    gap: 6px;
    font-size: 14px;
    font-weight: 600;
    color: var(--nd-text-primary);
    cursor: pointer;
    pointer-events: none;
    transition: opacity 0.2s, transform 0.2s, padding-right 0.35s cubic-bezier(0.4, 0, 0.2, 1);
}

.nd-float.nd-novel.working .nd-layer-active,
.nd-float.nd-novel.cooldown .nd-layer-active,
.nd-float.nd-novel.success .nd-layer-active,
.nd-float.nd-novel.partial .nd-layer-active,
.nd-float.nd-novel.error .nd-layer-active {
    opacity: 1;
    visibility: visible;
    transform: translateY(0);
    pointer-events: auto;
    padding-right: 30px; /* 原 6px + 常驻菜单按钮 24px，文字区宽度保持不变 */
}

.nd-float.nd-novel.cooldown .nd-layer-active { color: var(--nd-info); }
.nd-float.nd-novel.success .nd-layer-active { color: var(--nd-success); }
.nd-float.nd-novel.partial .nd-layer-active { color: var(--nd-warning); }
.nd-float.nd-novel.error .nd-layer-active { color: var(--nd-error); }

.nd-novel .nd-spin{ display: inline-block; animation: nd-spin 1.5s linear infinite; }
.nd-novel .nd-status-icon{ flex-shrink: 0; }
.nd-novel .nd-status-text{ min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@keyframes nd-spin { to { transform: rotate(360deg); } }

.nd-novel .nd-countdown{ font-variant-numeric: tabular-nums; min-width: 36px; text-align: center; }

/* 详情弹窗 - 向下展开（楼层按钮用） */
.nd-novel .nd-detail {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    background: var(--nd-bg-solid);
    border: 1px solid var(--nd-border);
    border-radius: 12px;
    padding: 12px 16px;
    font-size: 12px;
    color: var(--nd-text-secondary);
    white-space: nowrap;
    box-shadow: var(--nd-shadow-lg);
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.15s ease, visibility 0.15s;
    z-index: 100;
}

.nd-float.nd-novel.show-detail .nd-detail {
    opacity: 1;
    visibility: visible;
    transform: none;
}

.nd-novel .nd-detail-row{ display: flex; align-items: center; gap: 10px; padding: 3px 0; }
.nd-novel .nd-detail-row + .nd-detail-row{ margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--nd-border-subtle); }
.nd-novel .nd-detail-icon{ opacity: 0.6; font-size: 13px; }
.nd-novel .nd-detail-label{ color: var(--nd-text-muted); }
.nd-novel .nd-detail-value{ margin-left: auto; font-weight: 600; color: var(--nd-text-primary); }
.nd-novel .nd-detail-value.success{ color: var(--nd-success); }
.nd-novel .nd-detail-value.warning{ color: var(--nd-warning); }
.nd-novel .nd-detail-value.error{ color: var(--nd-error); }

/* Content sets the height; only a long preset list scrolls. */
.nd-novel .nd-menu {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    --nd-menu-gap: 8px;
    width: 300px;
    max-width: calc(100vw - 16px);
    display: flex;
    flex-direction: column;
    max-height: 70vh;
    overflow: hidden;
    background: var(--nd-bg-solid);
    border: 1px solid var(--nd-border);
    border-radius: 12px;
    padding: 14px;
    box-sizing: border-box;
    box-shadow: var(--nd-shadow-lg);
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.15s ease, visibility 0.15s;
    z-index: 100;
}

.nd-float.nd-novel.expanded .nd-menu {
    opacity: 1;
    visibility: visible;
    transform: none;
}

.nd-novel .nd-quick-controls{
    display: grid;
    grid-template-columns: minmax(0, 1fr) repeat(2, 37px);
    gap: var(--nd-menu-gap);
    flex-shrink: 0;
}
.nd-novel .nd-card, .nd-novel .nd-controls { display: contents; }
.nd-novel .nd-card > .nd-row:last-child { grid-column: 2 / -1; }

.nd-novel .nd-row{
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    min-width: 0;
    margin: 0;
}

.nd-novel .nd-label{
    font-size: 11px;
    color: var(--nd-text-muted);
    flex-shrink: 0;
    padding: 0;
}

.nd-novel .nd-select {
    flex: 1;
    width: 100%;
    min-width: 0;
    background: var(--nd-bg-active);
    border: 1px solid var(--nd-border-subtle);
    color: var(--nd-text-primary);
    font-size: 11px;
    height: 34px;
    min-height: 34px;
    border-radius: 6px;
    padding: 6px 8px;
    margin: 0;
    box-sizing: border-box;
    outline: none;
    cursor: pointer;
    text-align: left;
    text-align-last: left;
    transition: border-color 0.2s;
    vertical-align: middle;
    -webkit-appearance: none;
    -moz-appearance: none;
    appearance: none;
}
.nd-novel .nd-select:hover { border-color: var(--nd-border-hover); }
.nd-novel .nd-select:focus { border-color: var(--nd-text-muted); }
.nd-novel .nd-select option { background: var(--nd-bg-solid); color: var(--nd-text-primary); text-align: left; }
.nd-novel .nd-select.size{ font-family: "SF Mono", "Menlo", "Consolas", monospace; font-size: 11px; }
${gt}
.nd-novel .nd-max-images-input { height: 34px; background: var(--nd-bg-active); text-align: left; }
.nd-novel .nd-max-images-input:hover { border-color: var(--nd-border-hover); }
.nd-novel .nd-max-images-input:focus { border-color: var(--nd-text-muted); }

.nd-novel .nd-auto{
    grid-column: 1;
    min-width: 0;
    width: 100%;
    display: flex;
    align-items: center;
    gap: var(--nd-menu-gap);
    height: 34px;
    box-sizing: border-box;
    padding: 0 12px;
    background: var(--nd-bg-active);
    border: 1px solid var(--nd-border-subtle);
    border-radius: var(--nd-radius-sm);
    cursor: pointer;
    transition: all 0.15s;
}
.nd-novel .nd-auto:hover { background: var(--nd-bg-active); }
.nd-novel .nd-auto.on{ background: color-mix(in srgb, var(--nd-success) 8%, var(--nd-bg)); border-color: var(--nd-success); }

.nd-novel .nd-dot{
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--nd-text-muted);
    transition: all 0.2s;
}
.nd-novel .nd-auto.on .nd-dot{ background: var(--nd-success); box-shadow: 0 0 8px var(--nd-success); }

.nd-novel .nd-auto-text{ font-size: 12px; color: var(--nd-text-muted); }
.nd-novel .nd-auto:hover .nd-auto-text{ color: var(--nd-text-secondary); }
.nd-novel .nd-auto.on .nd-auto-text{ color: var(--nd-success); }

.nd-novel .nd-gear, .nd-novel .nd-controls .draw-theme-toggle{
    width: 100%;
    min-width: 0;
    height: 34px;
    padding: 0;
    margin: 0;
    box-sizing: border-box;
    border: 1px solid var(--nd-border-subtle);
    border-radius: var(--nd-radius-sm);
    background: var(--nd-bg-active);
    color: var(--nd-text-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    transition: all 0.15s;
}
.nd-novel .nd-gear:hover { background: var(--nd-bg-active); color: var(--nd-text-secondary); }

/* ═══════════════════════════════════════════════════════════════════════════
   画师串预设网格
   ═══════════════════════════════════════════════════════════════════════════ */
.nd-novel .nd-preset-grid {
    flex: 0 1 auto;
    min-height: 0;
    max-height: 310px;
    margin-top: 12px;
    display: flex;
    flex-direction: column;
    gap: var(--nd-menu-gap);
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
}
.nd-novel .nd-preset-photo-row, .nd-novel .nd-preset-tags {
    display: flex;
    align-items: flex-start;
    gap: var(--nd-menu-gap);
    flex-shrink: 0;
}
.nd-novel .nd-preset-tags { flex-wrap: wrap; }

.nd-novel .nd-preset-card {
    position: relative;
    flex: 0 0 auto;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    border: 1px solid var(--nd-border-subtle);
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.03);
    overflow: hidden;
    cursor: pointer;
    -webkit-user-select: none;
    user-select: none;
    transition: border-color 0.15s, background 0.15s, transform 0.1s;
}
.nd-novel .nd-preset-card:hover { border-color: var(--nd-border-hover); background: var(--nd-bg-active); }
.nd-novel .nd-preset-card:focus-visible { outline: 2px solid var(--nd-border-hover); outline-offset: -2px; }
.nd-novel .nd-preset-card:active { transform: scale(0.96); }
.nd-novel .nd-preset-card.active {
    border: 1px solid var(--nd-success);
    background: var(--nd-bg-active);
}

/* Row layout sets explicit pixel heights; keep host chat-image rules out of previews. */
.nd-novel .nd-preset-thumb {
    width: 100% !important;
    height: 64px;
    max-height: none;
    min-height: 0;
    object-fit: contain;
    margin: 0 !important;
    padding: 0 !important;
    border: none !important;
    border-radius: 0 !important;
    display: block;
    pointer-events: none;
}

.nd-novel .nd-preset-check {
    position: absolute;
    top: 2px;
    right: 2px;
    z-index: 2;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--nd-success);
    color: #0b1712;
    font-size: 9px;
    font-weight: 700;
    display: none;
    align-items: center;
    justify-content: center;
    pointer-events: none;
}
.nd-novel .nd-preset-card.active .nd-preset-check { display: flex; }

.nd-novel .nd-preset-name {
    font-size: 11px;
    line-height: 1.4;
    color: var(--nd-text-secondary);
    padding: 5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
}
.nd-novel .nd-preset-card.active .nd-preset-name { color: var(--nd-text-primary); }
.nd-novel .nd-preset-text { min-height: 31px; }
.nd-novel .nd-preset-text .nd-preset-name { padding: 6px 24px 6px 10px; }
.nd-novel .nd-preset-text .nd-preset-check { top: 50%; right: 5px; transform: translateY(-50%); }

.nd-novel .nd-preset-empty {
    text-align: center;
    color: var(--nd-text-muted);
    font-size: 11px;
    padding: 16px 0;
}
@media (max-width: 360px), (pointer: coarse) {
    .nd-novel .nd-card > .nd-row, .nd-novel .nd-card > .nd-row:last-child { grid-column: 1 / -1; }
}
@media (pointer: coarse) {
    .nd-novel .nd-quick-controls { grid-template-columns: minmax(0, 1fr) repeat(2, 44px); }
    .nd-novel .nd-select.size, .nd-novel .nd-max-images-input { height: 44px; min-height: 44px; font-size: 16px; }
    .nd-novel .nd-auto, .nd-novel .nd-gear, .nd-novel .nd-controls .draw-theme-toggle { height: 44px; }
    .nd-novel .nd-preset-text { min-height: 44px; }
    .nd-novel .nd-preset-text .nd-preset-name { padding-top: 13px; padding-bottom: 13px; }
}

/* ═══════════════════════════════════════════════════════════════════════════
   悬浮按钮样式（固定定位，可拖拽）
   ═══════════════════════════════════════════════════════════════════════════ */
.nd-floating-global.nd-novel {
    position: fixed;
    z-index: ${nt.floating};
    user-select: none;
    transition: transform 0.25s ease;
}

/* 貼邊半藏：膠囊一半移出螢幕；吸附時隱藏跳圖鈕 */
.nd-floating-global.nd-novel.nd-docked-left { transform: translateX(-50%); }
.nd-floating-global.nd-novel.nd-docked-right { transform: translateX(50%); }
.nd-floating-global.nd-novel[class*="nd-docked"] .nd-img-jump { display: none; }

.nd-floating-global.nd-novel .nd-capsule {
    background: var(--nd-bg-solid);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16);
    touch-action: none;
    cursor: grab;
}

/* 跳圖上下鈕：絕對定位在膠囊外，不影響膠囊尺寸與拖曳 */
.nd-floating-global.nd-novel .nd-img-jump {
    touch-action: none;
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    width: 34px;
    height: 26px;
    border: none;
    border-radius: 11px;
    background: transparent;
    color: var(--nd-text-muted);
    font-size: 12px;
    line-height: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    box-shadow: none;
    z-index: 1;
    padding: 0;
    transition: color 0.15s, background 0.15s;
}
.nd-floating-global.nd-novel .nd-img-jump-prev { bottom: calc(100% + 4px); }
.nd-floating-global.nd-novel .nd-img-jump-next { top: calc(100% + 4px); }
.nd-floating-global.nd-novel .nd-img-jump:hover { color: var(--nd-text-primary); background: var(--nd-bg-active); }
.nd-novel .nd-img-jump-prev .nd-icon { transform: rotate(180deg); }

.nd-floating-global.nd-novel .nd-capsule:active { cursor: grabbing; }

${ut}
@media (prefers-reduced-motion: reduce) {
    .nd-novel, .nd-novel * { transition: none !important; animation: none !important; }
}
`;function ye(){if(ot(),Le)return;Le=!0;const e=document.createElement("style");e.id="nd-float-styles",e.textContent=xt,document.head.appendChild(e)}function d(e,t,n){const o=document.createElement(e);return t&&(o.className=t),n!==void 0&&(o.textContent=n),o}function u(e){return z(e==="chevron"?"chevron-down":e,"nd-icon")}function Ce(){const e=d("span","nd-arrow");return e.appendChild(u("chevron")),e}function je(){const e=d("button","nd-btn-menu nd-btn-menu-persist");return e.title="展开菜单",e.appendChild(Ce()),e}function ee(e){if(!e)return;const t=R().overrideSize||"default";e.replaceChildren(),ht.forEach(n=>{const o=document.createElement("option");o.value=n.value,o.textContent=n.label,n.value===t&&(o.selected=!0),e.appendChild(o)})}function te(e){if(!e)return;J.has(e)||J.set(e,mt(e));const t=R();J.get(e).render(t.paramsPresets||[],t.selectedParamsPresetId)}function ke(e){J.get(e)?.destroy(),J.delete(e)}var Q=ct({getOverride:()=>R().overrideMaxImages,getPresetMaxImages:()=>{const e=R();return it(e.paramsPresets,e.selectedParamsPresetId)},persistOverride:(e,{okText:t})=>Fe(n=>{n.overrideMaxImages=e},t),listInputs:()=>[...g.values()].map(e=>e.$cache?.maxImagesInput).concat(h.maxImagesInput),notify:e=>P.warning(e)});function me(e,t){e.classList.toggle("on",t),e.setAttribute("aria-pressed",String(t)),e.querySelector(".nd-auto-text").textContent=t?"自动配图":"手动配图"}function Ye(e){const t=d("div","nd-menu"),n=d("div","nd-card"),o=d("label","nd-row");o.appendChild(d("span","nd-label","尺寸"));const r=d("select","nd-select size nd-size-select");ee(r),o.appendChild(r),n.append(o,Q.createRow());const l=d("div","nd-controls"),a=d("button","nd-auto nd-auto-toggle");a.type="button",a.append(d("span","nd-dot"),d("span","nd-auto-text")),me(a,e);const c=d("button","nd-gear nd-settings-btn");c.type="button",c.title="打开设置",c.appendChild(z("sliders")),l.append(a,c);const p=d("div","nd-preset-grid");te(p);const L=d("div","nd-quick-controls");return L.append(n,l),t.append(L,p),t}function bt(e){return{messageId:e,root:null,state:i.IDLE,result:{success:0,total:0,error:null,startTime:0},autoResetTimer:null,cooldownRafId:null,cooldownEndTime:0,$cache:{},_cleanup:null}}function wt(e){const t=R().mode==="auto",n=document.createElement("div");n.className=`nd-float nd-novel lwb-draw-ui${t?" auto-on":""}`,n.dataset.messageId=e;const o=d("div","nd-capsule"),r=d("div","nd-inner"),l=d("div","nd-layer nd-layer-idle"),a=d("button","nd-btn-draw");a.title="点击生成配图",a.appendChild(u("palette")),a.appendChild(d("span","nd-auto-dot"));const c=d("div","nd-sep"),p=d("button","nd-btn-menu");p.title="展开菜单",p.appendChild(Ce()),l.append(a,c,p);const L=d("button","nd-layer nd-layer-active");L.append(d("span","nd-status-icon"),d("span","nd-status-text",y.analysis)),r.append(l,L),o.append(r,je());const S=d("div","nd-detail"),D=d("div","nd-detail-row");D.append(z("images","nd-detail-icon"),d("span","nd-detail-label","结果"),d("span","nd-detail-value nd-result","-"));const C=d("div","nd-detail-row nd-error-row");C.style.display="none",C.append(z("circle-info","nd-detail-icon"),d("span","nd-detail-label","原因"),d("span","nd-detail-value error nd-error","-"));const k=d("div","nd-detail-row");k.append(z("clock","nd-detail-icon"),d("span","nd-detail-label","耗时"),d("span","nd-detail-value nd-time","-")),S.append(D,C,k);const E=Ye(t);return n.append(o,S,E),n}function yt(e){const t=e.root;t&&(e.$cache={statusIcon:t.querySelector(".nd-status-icon"),statusText:t.querySelector(".nd-status-text"),result:t.querySelector(".nd-result"),errorRow:t.querySelector(".nd-error-row"),error:t.querySelector(".nd-error"),time:t.querySelector(".nd-time"),sizeSelect:t.querySelector(".nd-size-select"),maxImagesInput:t.querySelector(`.${Ge}`),autoToggle:t.querySelector(".nd-auto-toggle"),presetGrid:t.querySelector(".nd-preset-grid")})}function j(e,t,n={}){const o=g.get(e);if(!o?.root)return;const r=o.root;o.state=t,o.autoResetTimer&&(clearTimeout(o.autoResetTimer),o.autoResetTimer=null),t!==i.COOLDOWN&&o.cooldownRafId&&(cancelAnimationFrame(o.cooldownRafId),o.cooldownRafId=null,o.cooldownEndTime=0),r.classList.remove("working","cooldown","success","partial","error","show-detail");const{statusIcon:l,statusText:a}=o.$cache;switch(a&&(a.className="nd-status-text"),t){case i.IDLE:o.result={success:0,total:0,error:null,startTime:0};break;case i.SUBMITTING:r.classList.add("working"),o.result.startTime||(o.result.startTime=Date.now()),l&&(l.replaceChildren(u("upload")),l.className="nd-status-icon nd-spin"),a&&(a.textContent=y.submitting);break;case i.ACCEPTED:r.classList.add("working"),o.result.startTime||(o.result.startTime=Date.now()),l&&(l.replaceChildren(u(["analysis","retry"].includes(qe(n))?"spinner":"palette")),l.className="nd-status-icon nd-spin"),a&&(a.textContent=_e(n));break;case i.UNCERTAIN:r.classList.add("working"),o.result.startTime||(o.result.startTime=Date.now()),l&&(l.replaceChildren(u("rotate")),l.className="nd-status-icon nd-spin"),a&&(a.textContent=y.uncertain);break;case i.QUEUED:r.classList.add("working"),o.result.startTime||(o.result.startTime=Date.now()),l&&(l.replaceChildren(u("clock")),l.className="nd-status-icon"),a&&(a.textContent=y.queued),o.result.total=n.total||o.result.total||0;break;case i.LLM:r.classList.add("working"),o.result.startTime||(o.result.startTime=Date.now()),l&&(l.replaceChildren(u("spinner")),l.className="nd-status-icon nd-spin"),a&&(a.textContent=Ne(n));break;case i.GEN:r.classList.add("working"),l&&(l.replaceChildren(u("palette")),l.className="nd-status-icon nd-spin"),a&&(a.textContent=`${n.current||0}/${n.total||0}`),o.result.total=n.total||0;break;case i.COOLDOWN:r.classList.add("cooldown"),l&&(l.replaceChildren(u("spinner")),l.className="nd-status-icon nd-spin"),kt(o,n);break;case i.RECONNECTING:r.classList.add("working"),l&&(l.replaceChildren(u("rotate")),l.className="nd-status-icon nd-spin"),a&&(a.textContent=y.reconnecting);break;case i.CANCELLING:r.classList.add("working"),l&&(l.replaceChildren(u("spinner")),l.className="nd-status-icon nd-spin"),a&&(a.textContent=y.cancelling);break;case i.BACKEND_LEGACY:r.classList.add("working"),l&&(l.replaceChildren(u("share-from-square")),l.className="nd-status-icon"),a&&(a.textContent=y.legacy);break;case i.SUCCESS:r.classList.add("success"),l&&(l.replaceChildren(u("check")),l.className="nd-status-icon"),a&&(a.textContent=`${n.success}/${n.total}`),o.result.success=n.success,o.result.total=n.total,o.autoResetTimer=setTimeout(()=>j(e,i.IDLE),W);break;case i.PARTIAL:r.classList.add("partial"),l&&(l.replaceChildren(u("triangle-exclamation")),l.className="nd-status-icon"),a&&(a.textContent=`${n.success}/${n.total}`),o.result.success=n.success,o.result.total=n.total,o.autoResetTimer=setTimeout(()=>j(e,i.IDLE),W);break;case i.ERROR:r.classList.add("error"),l&&(l.replaceChildren(u("xmark")),l.className="nd-status-icon"),a&&(a.textContent=n.unknown?y.unknown:y.error),o.result.error=n.error,o.autoResetTimer=setTimeout(()=>j(e,i.IDLE),W);break}}async function B(e,t={}){const n=fe(e);if(n){oe(e,n.state,n.data);return}const o=xe(e),r=await st(e).catch(()=>null);if(!r||!_(o))return;e=G().chat.indexOf(o.message);const l=fe(e);if(l){oe(e,l.state,l.data);return}const a=G(),c=String(a?.chatId||""),p=a?.chat?.[Number(e)];if(!c||!p)return;const L=Number.isInteger(p.swipe_id)?p.swipe_id:0,S=Number.isSafeInteger(r.swipeIndex)?r.swipeIndex:L,D=r.provider||t?.provider||vt,C=r.runId||t?.runId||"",k={chatId:c,messageId:e,swipeIndex:S,provider:D,runId:C},E=dt({detail:t,pending:r.pending,...k}),f=ft(E,r,k),m=g.get(e);if(m){const w=Ie({currentState:m.state,pending:r.pending,detail:f,...k});(w!==m.state||w===i.ACCEPTED&&Se(E))&&j(e,w,f)}if(s&&Number(e)===H()){const w=Ie({currentState:T,pending:r.pending,detail:f,...k});r.pending&&(U=Number(e)),(w!==T||w===i.ACCEPTED&&Se(E))&&q(w,f)}}function Ct(e={}){const t=at(e,G());if(!t)return;const n=H();(g.has(t.messageId)||s&&t.messageId===n)&&A(B(t.messageId,e),{source:import.meta.url,operation:"syncDrawRunActivity"})}function dn(){const e=H();if(s){const t=e>=0?fe(e):null;t?(U=e,q(t.state,t.data)):q(i.IDLE)}e>=0&&A(B(e),{source:import.meta.url,operation:"refreshDrawRunUiState"})}function He({cooldownUntil:e,duration:t}={}){const n=Number(e);return Number.isFinite(n)&&n>0?n:Date.now()+Math.max(0,Number(t)||0)}function kt(e,t){e.cooldownRafId&&cancelAnimationFrame(e.cooldownRafId),e.cooldownEndTime=He(t);function n(){if(!e.cooldownEndTime)return;const o=Math.max(0,e.cooldownEndTime-Date.now()),r=e.$cache?.statusText;if(r&&(r.textContent=`${(o/1e3).toFixed(1)}s`,r.className="nd-status-text nd-countdown"),o<=0){e.cooldownRafId=null,e.cooldownEndTime=0;return}e.cooldownRafId=requestAnimationFrame(n)}e.cooldownRafId=requestAnimationFrame(n)}function Et(e){const t=g.get(e);if(!t?.root)return;const{result:n,errorRow:o,error:r,time:l}=t.$cache,{result:a,state:c}=t,p=a.startTime?((Date.now()-a.startTime)/1e3).toFixed(1):"-";c===i.SUCCESS||c===i.PARTIAL?(n&&(n.textContent=`${a.success}/${a.total} 成功`,n.className=`nd-detail-value ${c===i.SUCCESS?"success":"warning"}`),o&&(o.style.display=c===i.PARTIAL?"flex":"none"),r&&c===i.PARTIAL&&(r.textContent=`${a.total-a.success} 张失败`)):c===i.ERROR&&(n&&(n.textContent=a.error?.label||ae.redrawFailed,n.className="nd-detail-value error"),o&&(o.style.display="flex"),r&&(r.textContent=a.error?.desc||"未知错误")),l&&(l.textContent=`${p}s`)}async function Tt(e){const t=g.get(e);if(!(!t||t.state!==i.IDLE))try{await De({messageId:e,onStateChange:(n,o,r)=>{oe(r,n,o)}})}catch(n){if(n.drawTaskReported)return;n instanceof Pe||$e(n)?P.info(n.message):(console.error(n),P.error(n.message))}}async function St(e){const t=xe(e);try{await ze({cancel:()=>Oe(e,{target:t}),isCurrent:()=>_(t),getState:()=>g.get(G().chat.indexOf(t.message))?.state,setState:n=>j(G().chat.indexOf(t.message),n)})&&_(t)&&P.info("正在中止"),_(t)&&await B(G().chat.indexOf(t.message))}catch(n){console.error("[NovelDraw] 中止失败:",n),P.error(ae.cancelFailed)}}function It(e){const{messageId:t,root:n}=e;n.querySelector(".nd-btn-draw")?.addEventListener("click",a=>{a.stopPropagation(),A(Tt(t),{source:import.meta.url,operation:"callback"})}),n.querySelectorAll(".nd-btn-menu").forEach(a=>a.addEventListener("click",c=>{c.stopPropagation(),n.classList.remove("show-detail"),n.classList.contains("expanded")||(Lt(t),Rt(t),At(t)),n.classList.toggle("expanded")})),n.querySelector(".nd-layer-active")?.addEventListener("click",a=>{a.stopPropagation();const c=e.state;[i.SUBMITTING,i.ACCEPTED,i.UNCERTAIN,i.QUEUED,i.LLM,i.GEN,i.COOLDOWN,i.RECONNECTING,i.BACKEND_LEGACY].includes(c)?A(St(t),{source:import.meta.url,operation:"callback"}):[i.SUCCESS,i.PARTIAL,i.ERROR].includes(c)&&(Et(t),n.classList.toggle("show-detail"))}),e.$cache.presetGrid?.addEventListener("click",async a=>{const c=a.target.closest(".nd-preset-card");if(!c)return;a.stopPropagation();const p=c.dataset.presetId;p&&p!==R().selectedParamsPresetId&&await Qe(p),n.classList.remove("expanded")}),e.$cache.sizeSelect?.addEventListener("change",async a=>{await Ve(a.target.value)});const o=Q.bind(e.$cache.maxImagesInput);e.$cache.autoToggle?.addEventListener("click",async()=>{await Xe()}),n.querySelector(".nd-settings-btn")?.addEventListener("click",a=>{a.stopPropagation(),n.classList.remove("expanded"),A(Me(),{source:import.meta.url,operation:"callback"})});const r=a=>{n.contains(a.target)||n.classList.remove("expanded","show-detail")};document.addEventListener("click",r,{passive:!0});const l=Ae({document,container:n.querySelector(".nd-controls")});e._cleanup=()=>{ke(e.$cache.presetGrid),l?.destroy(),o.destroy(),document.removeEventListener("click",r),e.autoResetTimer&&clearTimeout(e.autoResetTimer),e.autoResetTimer=null,e.cooldownRafId&&cancelAnimationFrame(e.cooldownRafId),e.cooldownRafId=null,e.cooldownEndTime=null}}function Lt(e){te(g.get(e)?.$cache?.presetGrid)}function Rt(e){const t=g.get(e)?.$cache?.sizeSelect;ee(t)}function At(e){Q.fill(g.get(e)?.$cache?.maxImagesInput)}async function Ee(e,t,n){const o=await Fe(e,t);return o&&typeof n=="function"&&n(),o}async function Qe(e){return Ee(t=>{t.selectedParamsPresetId=e},"预设已切换",tt)}async function Ve(e){return Ee(t=>{t.overrideSize=e},"尺寸已切换",Qt)}async function Xe(){const e=R().mode==="auto"?"manual":"auto";return Ee(t=>{t.mode=e},e==="auto"?"自动配图已开启":"自动配图已关闭",Xt)}function ve(e,t){if(g.has(t)){const r=g.get(t);if(r.root?.isConnected)return A(B(t),{source:import.meta.url,operation:"mountFloorPanel"}),r;r._cleanup?.(),g.delete(t)}ye();const n=bt(t),o=wt(t);return n.root=o,lt(t,o,{position:"right",id:`novel-draw-${t}`})?(yt(n),It(n),g.set(t,n),A(B(t),{source:import.meta.url,operation:"mountFloorPanel"}),n):(ke(o.querySelector(".nd-preset-grid")),null)}function Nt(){M||(M=new IntersectionObserver(e=>{const t=[];for(const n of e){if(!n.isIntersecting)continue;const o=n.target,r=Number(o.getAttribute("mesid"));Y.has(r)&&(t.push({el:o,mid:r}),Y.delete(r),M.unobserve(o))}t.length>0&&requestAnimationFrame(()=>{for(const{el:n,mid:o}of t)ve(n,o)})},{rootMargin:"300px"}))}function Pt(e,t,n={}){if(R().showFloorButton===!1)return null;const{force:o=!1}=n;if(ye(),g.has(t)){const l=g.get(t);if(l.root?.isConnected)return l;l._cleanup?.(),g.delete(t)}if(o)return ve(e,t);const r=e.getBoundingClientRect();return r.top<window.innerHeight+500&&r.bottom>-500?ve(e,t):(Nt(),Y.set(t,!0),M.observe(e),null)}function cn(e,t){M?.unobserve(e),Y.delete(t);const n=g.get(t);!n||!e.contains(n.root)||(n.autoResetTimer&&clearTimeout(n.autoResetTimer),n.cooldownRafId&&cancelAnimationFrame(n.cooldownRafId),n._cleanup?.(),be(t,n.root),g.delete(t))}function oe(e,t,n={}){let o=g.get(e);if(!o?.root?.isConnected){const r=document.querySelector(`.mes[mesid="${e}"]`);r&&(o=Pt(r,e,{force:!0}))}o&&j(e,t,n),s&&e===H()&&(U=e,q(t,n))}function Dt(){try{const t=localStorage.getItem(Ue);if(t)return JSON.parse(t)}catch(t){console.warn({source:import.meta.url,operation:"getFloatingPosition"},t)}const e=document.getElementById("xiaobaix-debug-mini");if(e){const t=e.getBoundingClientRect();return{left:t.left,top:t.bottom+8}}return{left:window.innerWidth-110,top:window.innerHeight-80}}var ie=null;function se(e){s&&(ie=e,s.classList.toggle("nd-docked-left",e==="left"),s.classList.toggle("nd-docked-right",e==="right"))}function Te(){if(!s)return;const e=parseFloat(s.style.left)||0,t=parseFloat(s.style.top)||0;try{localStorage.setItem(Ue,JSON.stringify({left:Math.round(e),top:Math.round(t),docked:ie||""}))}catch(n){console.warn({source:import.meta.url,operation:"saveFloatingPosition"},n)}}function he(){if(!s)return;const e=Dt(),t=we(),n=T===i.IDLE?Be:We,o=s.offsetHeight||34,r=30,l=e.docked==="left"?t.left:e.docked==="right"?t.right-n:e.left;s.style.left=`${Math.max(t.left,Math.min(l,t.right-n))}px`,s.style.top=`${Math.max(t.top+r,Math.min(e.top,t.bottom-o-r))}px`,se(e.docked==="left"||e.docked==="right"?e.docked:null)}function re(){Z&&(cancelAnimationFrame(Z),Z=null),ne=0}function Ft(e){re(),ne=He(e);function t(){if(!ne)return;const n=Math.max(0,ne-Date.now()),o=h.statusText;if(o&&(o.textContent=`${(n/1e3).toFixed(1)}s`,o.className="nd-status-text nd-countdown"),n<=0){re();return}Z=requestAnimationFrame(t)}Z=requestAnimationFrame(t)}function q(e,t={}){if(!s)return;const n=T===i.IDLE;T=e,n!==(e===i.IDLE)&&he(),O&&(clearTimeout(O),O=null),e!==i.COOLDOWN&&re(),s.classList.remove("working","cooldown","success","partial","error","show-detail");const{statusIcon:o,statusText:r}=h;if(!(!o||!r))switch(r.className="nd-status-text",e){case i.IDLE:U=null,v={success:0,total:0,error:null,startTime:0};break;case i.SUBMITTING:s.classList.add("working"),v.startTime||(v.startTime=Date.now()),o.replaceChildren(u("upload")),o.className="nd-status-icon nd-spin",r.textContent=y.submitting;break;case i.ACCEPTED:s.classList.add("working"),v.startTime||(v.startTime=Date.now()),o.replaceChildren(u(["analysis","retry"].includes(qe(t))?"spinner":"palette")),o.className="nd-status-icon nd-spin",r.textContent=_e(t);break;case i.UNCERTAIN:s.classList.add("working"),v.startTime||(v.startTime=Date.now()),o.replaceChildren(u("rotate")),o.className="nd-status-icon nd-spin",r.textContent=y.uncertain;break;case i.QUEUED:s.classList.add("working"),v.startTime||(v.startTime=Date.now()),o.replaceChildren(u("clock")),o.className="nd-status-icon",r.textContent=y.queued;break;case i.LLM:s.classList.add("working"),v.startTime||(v.startTime=Date.now()),o.replaceChildren(u("spinner")),o.className="nd-status-icon nd-spin",r.textContent=Ne(t);break;case i.GEN:s.classList.add("working"),o.replaceChildren(u("palette")),o.className="nd-status-icon nd-spin",r.textContent=`${t.current||0}/${t.total||0}`,v.total=t.total||0;break;case i.COOLDOWN:s.classList.add("cooldown"),o.replaceChildren(u("spinner")),o.className="nd-status-icon nd-spin",Ft(t);break;case i.RECONNECTING:s.classList.add("working"),o.replaceChildren(u("rotate")),o.className="nd-status-icon nd-spin",r.textContent=y.reconnecting;break;case i.CANCELLING:s.classList.add("working"),o.replaceChildren(u("spinner")),o.className="nd-status-icon nd-spin",r.textContent=y.cancelling;break;case i.BACKEND_LEGACY:s.classList.add("working"),o.replaceChildren(u("share-from-square")),o.className="nd-status-icon",r.textContent=y.legacy;break;case i.SUCCESS:s.classList.add("success"),o.replaceChildren(u("check")),o.className="nd-status-icon",r.textContent=`${t.success}/${t.total}`,v.success=t.success,v.total=t.total,O=setTimeout(()=>q(i.IDLE),W);break;case i.PARTIAL:s.classList.add("partial"),o.replaceChildren(u("triangle-exclamation")),o.className="nd-status-icon",r.textContent=`${t.success}/${t.total}`,v.success=t.success,v.total=t.total,O=setTimeout(()=>q(i.IDLE),W);break;case i.ERROR:s.classList.add("error"),o.replaceChildren(u("xmark")),o.className="nd-status-icon",r.textContent=t.unknown?y.unknown:y.error,v.error=t.error,O=setTimeout(()=>q(i.IDLE),W);break}}function Ot(){const{detailResult:e,detailErrorRow:t,detailError:n,detailTime:o}=h;if(!e)return;const r=v.startTime?((Date.now()-v.startTime)/1e3).toFixed(1):"-";T===i.SUCCESS||T===i.PARTIAL?(e.textContent=`${v.success}/${v.total} 成功`,e.className=`nd-detail-value ${T===i.SUCCESS?"success":"warning"}`,t.style.display=T===i.PARTIAL?"flex":"none",T===i.PARTIAL&&(n.textContent=`${v.total-v.success} 张失败`)):T===i.ERROR&&(e.textContent=v.error?.label||ae.redrawFailed,e.className="nd-detail-value error",t.style.display="flex",n.textContent=v.error?.desc||"未知错误"),o.textContent=`${r}s`}function Mt(e){if(!(e.button!==0||b||!e.target.closest(".nd-capsule, .nd-img-jump"))){if(ie){se(null),Te(),e.preventDefault();return}b={startX:e.clientX,startY:e.clientY,startLeft:s.getBoundingClientRect().left,startTop:s.getBoundingClientRect().top,pointerId:e.pointerId,moved:!1,originalTarget:e.target};try{e.currentTarget.setPointerCapture(e.pointerId)}catch(t){console.warn({source:import.meta.url,operation:"onFloatingPointerDown"},t)}e.preventDefault()}}function $t(e){if(!b||b.pointerId!==e.pointerId)return;const t=e.clientX-b.startX,n=e.clientY-b.startY;if(!b.moved&&(Math.abs(t)>3||Math.abs(n)>3)&&(b.moved=!0),b.moved){const o=we(),r=s.offsetWidth||88,l=s.offsetHeight||36,a=30;s.style.left=`${Math.max(o.left,Math.min(b.startLeft+t,o.right-r))}px`,s.style.top=`${Math.max(o.top+a,Math.min(b.startTop+n,o.bottom-l-a))}px`}e.preventDefault()}function zt(e){if(!b||b.pointerId!==e.pointerId)return;const{moved:t,originalTarget:n}=b;if(b=null,e.currentTarget.hasPointerCapture(e.pointerId)&&e.currentTarget.releasePointerCapture(e.pointerId),t){const o=parseFloat(s.style.left)||0,r=s.offsetWidth||88,l=28,a=we();let c=null;o<=a.left+l?c="left":o>=a.right-r-l&&(c="right"),c&&(s.style.left=`${c==="left"?a.left:a.right-r}px`),se(c),Te()}else Ke(n)}function Re(e){if(!b||b.pointerId!==e.pointerId)return;const{startLeft:t,startTop:n}=b;b=null,s.style.left=`${t}px`,s.style.top=`${n}px`,e.currentTarget.hasPointerCapture(e.pointerId)&&e.currentTarget.releasePointerCapture(e.pointerId)}function Gt(e){if(e.target.closest(".nd-capsule, .nd-img-jump")&&(e.preventDefault(),e.stopPropagation(),e.detail===0)){if(ie){se(null),Te();return}Ke(e.target)}}function qt(){return[...document.querySelectorAll("#chat .mes .mes_text .xb-nd-img")].filter(e=>e.offsetHeight>0&&e.offsetWidth>0&&e.querySelector("img"))}function _t(e){const t=window.innerHeight/2;let n=null,o=1/0;for(const r of qt()){const l=r.getBoundingClientRect();if(e<0&&l.bottom<t-1){const a=t-l.bottom;a<o&&(o=a,n=r)}else if(e>0&&l.top>t+1){const a=l.top-t;a<o&&(o=a,n=r)}}n&&n.scrollIntoView({behavior:"smooth",block:"center"})}function Ke(e){e.closest(".nd-img-jump")?_t(e.closest(".nd-img-jump-prev")?-1:1):e.closest(".nd-btn-draw")?A(Ut(),{source:import.meta.url,operation:"routeFloatingClick"}):e.closest(".nd-btn-menu")?(s.classList.remove("show-detail"),s.classList.contains("expanded")||(Wt(),jt(),Yt()),s.classList.toggle("expanded")):e.closest(".nd-layer-active")&&([i.SUBMITTING,i.ACCEPTED,i.UNCERTAIN,i.QUEUED,i.LLM,i.GEN,i.COOLDOWN,i.RECONNECTING,i.BACKEND_LEGACY].includes(T)?A(Bt(),{source:import.meta.url,operation:"routeFloatingClick"}):[i.SUCCESS,i.PARTIAL,i.ERROR].includes(T)&&(Ot(),s.classList.toggle("show-detail")))}async function Ut(){if(T!==i.IDLE)return;const e=H();if(e<0){P.warning("没有可配图的AI消息");return}U=e;try{await De({messageId:e,onStateChange:(t,n,o)=>{oe(o,t,n)}})}catch(t){if(t.drawTaskReported)return;t instanceof Pe||$e(t)?P.info(t.message):(console.error(t),P.error(t.message))}}async function Bt(){const e=U,t=xe(e);try{e>=0&&await ze({cancel:()=>Oe(e,{target:t}),isCurrent:()=>_(t)&&U===G().chat.indexOf(t.message),getState:()=>T,setState:q})&&_(t)&&P.info("正在中止"),e>=0&&_(t)&&await B(G().chat.indexOf(t.message))}catch(n){console.error("[NovelDraw] 中止失败:",n),P.error(ae.cancelFailed)}}function Wt(){te(h.presetGrid)}function jt(){ee(h.sizeSelect)}function Yt(){Q.fill(h.maxImagesInput)}function Ht(){s&&(h={capsule:s.querySelector(".nd-capsule"),statusIcon:s.querySelector(".nd-status-icon"),statusText:s.querySelector(".nd-status-text"),detailResult:s.querySelector(".nd-result"),detailErrorRow:s.querySelector(".nd-error-row"),detailError:s.querySelector(".nd-error"),detailTime:s.querySelector(".nd-time"),sizeSelect:s.querySelector(".nd-size-select"),maxImagesInput:s.querySelector(`.${Ge}`),autoToggle:s.querySelector(".nd-auto-toggle"),presetGrid:s.querySelector(".nd-preset-grid")})}function Je(e){s&&!s.contains(e.target)&&s.classList.remove("expanded","show-detail")}function Ze(){if(s)return;const e=R();if(e.showFloatingButton!==!0)return;ye();const t=e.mode==="auto";s=document.createElement("div"),s.className=`nd-float nd-novel lwb-draw-ui nd-floating-global${t?" auto-on":""}`,s.id="nd-floating-global";const n=d("div","nd-detail"),o=d("div","nd-detail-row");o.append(z("images","nd-detail-icon"),d("span","nd-detail-label","结果"),d("span","nd-detail-value nd-result","-"));const r=d("div","nd-detail-row nd-error-row");r.style.display="none",r.append(z("circle-info","nd-detail-icon"),d("span","nd-detail-label","原因"),d("span","nd-detail-value error nd-error","-"));const l=d("div","nd-detail-row");l.append(z("clock","nd-detail-icon"),d("span","nd-detail-label","耗时"),d("span","nd-detail-value nd-time","-")),n.append(o,r,l);const a=Ye(t),c=d("div","nd-capsule"),p=d("div","nd-inner"),L=d("div","nd-layer nd-layer-idle"),S=d("button","nd-btn-draw");S.title="点击为最后一条AI消息生成配图",S.appendChild(u("palette")),S.appendChild(d("span","nd-auto-dot"));const D=d("div","nd-sep"),C=d("button","nd-btn-menu");C.title="展开菜单",C.appendChild(Ce()),L.append(S,D,C);const k=d("button","nd-layer nd-layer-active");k.append(d("span","nd-status-icon"),d("span","nd-status-text",y.analysis)),p.append(L,k),c.append(p,je());const E=d("button","nd-img-jump nd-img-jump-prev");E.appendChild(u("chevron")),E.title="跳到上一张图片";const f=d("button","nd-img-jump nd-img-jump-next");f.appendChild(u("chevron")),f.title="跳到下一张图片",s.append(n,a,E,c,f),document.body.appendChild(s),Ht(),he(),s.addEventListener("pointerdown",Mt,{passive:!1}),s.addEventListener("pointermove",$t,{passive:!1}),s.addEventListener("pointerup",zt,{passive:!1}),s.addEventListener("pointercancel",Re),s.addEventListener("lostpointercapture",Re),s.addEventListener("click",Gt),h.presetGrid?.addEventListener("click",async w=>{const F=w.target.closest(".nd-preset-card");if(!F)return;w.stopPropagation();const x=F.dataset.presetId;x&&x!==R().selectedParamsPresetId&&await Qe(x),s?.classList.remove("expanded")}),h.sizeSelect?.addEventListener("change",async w=>{await Ve(w.target.value)}),h.maxImagesBinding=Q.bind(h.maxImagesInput),h.themeSwitch=Ae({document,container:s.querySelector(".nd-controls")}),h.popovers=pt(s,he),h.autoToggle?.addEventListener("click",async()=>{await Xe()}),s.querySelector(".nd-settings-btn")?.addEventListener("click",()=>{s.classList.remove("expanded"),A(Me(),{source:import.meta.url,operation:"callback"})}),document.addEventListener("click",Je,{passive:!0});const m=H();m>=0&&A(B(m),{source:import.meta.url,operation:"createFloatingButton"})}function et(){ke(h.presetGrid),h.popovers?.destroy(),h.themeSwitch?.destroy(),h.maxImagesBinding?.destroy(),re(),O&&(clearTimeout(O),O=null),document.removeEventListener("click",Je),s?.remove(),s=null,b=null,T=i.IDLE,h={}}function tt(){g.forEach(e=>{te(e?.$cache?.presetGrid)}),te(h.presetGrid),Vt()}function Qt(){g.forEach(e=>{ee(e.$cache?.sizeSelect)}),ee(h.sizeSelect)}function Vt(){Q.updateAll()}function Xt(){const e=R().mode==="auto";g.forEach(t=>{t.root&&(t.root.classList.toggle("auto-on",e),t.$cache.autoToggle&&me(t.$cache.autoToggle,e))}),s&&(s.classList.toggle("auto-on",e),h.autoToggle&&me(h.autoToggle,e))}function un(){tt()}function pn(e,t){t&&!s?Ze():!t&&s&&et(),e||(g.forEach((n,o)=>{n.autoResetTimer&&clearTimeout(n.autoResetTimer),n.cooldownRafId&&cancelAnimationFrame(n.cooldownRafId),n._cleanup?.(),n.root&&be(o,n.root)}),g.clear(),Y.clear(),M?.disconnect(),M=null)}function fn(){const e=R();ge??=rt(Ct),e.showFloatingButton===!0&&Ze()}function gn(){ge?.(),ge=null,g.forEach((e,t)=>{e.autoResetTimer&&clearTimeout(e.autoResetTimer),e.cooldownRafId&&cancelAnimationFrame(e.cooldownRafId),e._cleanup?.(),e.root&&be(t,e.root)}),g.clear(),Y.clear(),M?.disconnect(),M=null,et()}export{i as FloatState,ht as SIZE_OPTIONS,Ze as createFloatingButton,et as destroyFloatingButton,gn as destroyFloatingPanel,Pt as ensureNovelDrawPanel,fn as initFloatingPanel,dn as refreshDrawRunUiState,un as refreshPresetSelect,un as refreshPresetSelectAll,cn as releaseNovelDrawPanel,q as setFloatingState,oe as setStateForMessage,Vt as updateAllMaxImagesInputs,tt as updateAllPresetSelects,Qt as updateAllSizeSelects,Xt as updateAutoModeUI,pn as updateButtonVisibility};
