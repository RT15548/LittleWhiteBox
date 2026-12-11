import{r as D}from"./constants-RJ4jNr01.js";import{n as k,s as V,t as M}from"./settings-CN8mGin1.js";import{A as F,D as ae,f as ne,k as G,l as ie,m as le,p as P,u as m}from"./reasoning-capabilities-DsUOATpC.js";import{B as oe,H as re,N as E,_ as ce,a as de,g as ue,j as U,o as be,r as j,x as pe}from"./provider-resolution-Ci4TtXCs.js";import{t as A}from"./installation-BLy5Dyn5.js";function B(){return`<link rel="stylesheet" href="/${encodeURI(D)}/modules/agent-core/ui/web-settings.css">
    <div class="xb-assistant-web-settings"><label><span>${k.provider}</span>
        <select id="xb-assistant-web-provider">${M.map(({id:e,label:t})=>`<option value="${e}">${t}</option>`).join("")}</select>
    </label>${M.map(({id:e,label:t})=>`<label id="xb-assistant-${e}-key-wrap">
        <span>${t} ${k.key}</span>
        <div class="xb-assistant-inline-input">
            <input id="xb-assistant-${e}-api-key" type="password" autocomplete="off" />
            <button id="xb-assistant-toggle-${e}-key" type="button" class="secondary ghost">${k.show}</button>
        </div>
    </label>`).join("")}<div id="xb-assistant-exa-backend-note" class="xb-web-backend-note" hidden>
        <small>${k.exaBackend}</small>
        <button id="xb-assistant-exa-install-guide" class="xb-web-guide-button" type="button" aria-haspopup="dialog">${A.open}</button>
    </div>
    <dialog id="xb-assistant-exa-install-dialog" class="xb-web-install-dialog" aria-labelledby="xb-assistant-exa-install-title">
        <header><h3 id="xb-assistant-exa-install-title">${A.title}</h3>
            <button type="button" id="xb-assistant-exa-install-close" class="xb-web-guide-button" autofocus>${A.close}</button></header>
        <ol id="xb-assistant-exa-install-steps"></ol>
    </dialog></div>`}function Te(e){const t=e.querySelector("#xb-assistant-exa-install-dialog");if(!t)return;const s=t.ownerDocument;e.querySelector("#xb-assistant-exa-install-steps").replaceChildren(...A.steps.map(a=>{const i=s.createElement("li");if(i.textContent=a.text,a.code){const l=s.createElement("code");l.textContent=a.code,i.append(l)}return i})),e.querySelector("#xb-assistant-exa-install-guide").addEventListener("click",()=>t.showModal()),e.querySelector("#xb-assistant-exa-install-close").addEventListener("click",()=>t.close())}function Ce(e,t){return V({webProvider:e.querySelector("#xb-assistant-web-provider")?.value,...Object.fromEntries(M.map(({id:s})=>[`${s}ApiKey`,e.querySelector(`#xb-assistant-${s}-api-key`)?.value]))},t)}function _e(e,t){const s=V(t),a=e.querySelector("#xb-assistant-web-provider");a&&(a.value=s.webProvider);const i=e.querySelector("#xb-assistant-exa-backend-note");i&&(i.hidden=s.webProvider!=="exa");const l=e.querySelector("#xb-assistant-exa-install-dialog");s.webProvider!=="exa"&&l?.open&&l.close();for(const{id:n}of M){const r=e.querySelector(`#xb-assistant-${n}-key-wrap`),d=e.querySelector(`#xb-assistant-${n}-api-key`);r&&(r.style.display=s.webProvider===n?"":"none"),d&&(d.value=s[`${n}ApiKey`])}}var b=e=>e==="main"?"xb-assistant":`xb-assistant-${e}`;function Re(e,t,s="main"){const a=e.querySelector(`#${b(s)}-base-url-hint`);a&&(a.hidden=t!=="google"&&t!=="google-vertex")}function Ne(e,t,s,a="main"){const i=b(a),l=e.querySelector(`#${i}-model-list-auth-wrap`),n=e.querySelector(`#${i}-model-list-auth`);if(l&&(l.style.display=re(t)?"":"none"),!n)return;const r=oe(t),d=r.some(o=>o.value===s)?r:[...r,{value:s,label:s}];n.replaceChildren(...d.map(o=>{const c=n.ownerDocument.createElement("option");return c.value=o.value,c.textContent=o.label,c})),n.value=s}var f=Object.freeze({title:"采样参数",temperature:"温度",defaults:"使用接口默认",enable:"启用",enabled:"已启用",disabled:"未启用"}),H=[{key:"temperature",label:f.temperature,min:0,max:2,step:.05,value:1},...ae];function ge(e="main"){const t=b(e);return`${e==="main"?`<link rel="stylesheet" href="/${encodeURI(D)}/modules/agent-core/ui/sampling-settings.css">`:""}
    <details class="xb-sampling" data-sampling-scope="${e}">
        <summary><span class="xb-sampling-title">${f.title}</span><span class="xb-sampling-summary"></span><span class="xb-sampling-chevron" aria-hidden="true">⌄</span></summary>
        <div class="xb-sampling-fields">${H.map(s=>{const a=`${t}-${s.key}`,i=s.key==="temperature"?`${t}-send-temperature`:`${a}-enabled`;return`<div class="xb-sampling-row" data-sampling-key="${s.key}">
                <label class="xb-sampling-name" for="${a}">${s.label}</label>
                <input id="${a}" type="number" min="${s.min}" ${s.max===void 0?"":`max="${s.max}"`} step="${s.step===1?1:"any"}" inputmode="${s.step===1?"numeric":"decimal"}" required>
                <label class="xb-sampling-toggle" title="${f.enable}${s.label}"><input id="${i}" type="checkbox" role="switch" aria-label="${f.enable}${s.label}"><span aria-hidden="true"></span></label>
            </div>`}).join("")}</div>
    </details>`}function je(e,t,s,a="main"){const i=b(a),l=G(s);for(const n of F(t)){const r=e.querySelector(`#${i}-${n.key}`),d=e.querySelector(`#${i}-${n.key}-enabled`);if(!r||!d)continue;const o=r.value!==""&&r.validity?.valid!==!1?Number(r.value):l[n.key]?.value??n.value;!Object.hasOwn(l,n.key)&&!d.checked&&o===n.value||(l[n.key]={enabled:d.checked,value:o})}return l}function I(e){const t=[];for(const s of e.querySelectorAll("[data-sampling-key]")){if(s.hidden)continue;const a=s.querySelector('input[type="checkbox"]'),i=s.querySelector('input[type="number"]');i.disabled=!a.checked,s.dataset.enabled=String(a.checked),s.querySelector(".xb-sampling-toggle").title=a.checked?f.enabled:f.disabled,a.checked&&t.push(`${s.querySelector(".xb-sampling-name").textContent} ${i.value}`)}e.querySelector(".xb-sampling-summary").textContent=t.join(" · ")||f.defaults}function Be(e,{provider:t,temperature:s,sendTemperature:a,sampling:i},l="main"){const n=e.querySelector(`[data-sampling-scope="${l}"]`);if(!n)return;const r=new Set(t==="google-vertex"?[]:["temperature",...F(t).map(o=>o.key)]);n.hidden=!r.size;const d=G(i);for(const o of H){const c=n.querySelector(`[data-sampling-key="${o.key}"]`);c.hidden=!r.has(o.key);const p=o.key==="temperature",g=c.querySelector('input[type="number"]');g.value=String(p?s??o.value:d[o.key]?.value??o.value),c.querySelector('input[type="checkbox"]').checked=p?a!==!1:d[o.key]?.enabled===!0,g.disabled=c.hidden||!c.querySelector('input[type="checkbox"]').checked}I(n)}function De(e,t,s){for(const a of e.querySelectorAll(`[data-sampling-scope="${s}"]`))a.addEventListener("input",()=>{I(a),t()}),a.addEventListener("change",()=>{I(a),t()})}function Ve(e){for(const t of e.querySelectorAll('.xb-sampling input[type="number"]'))if(!t.disabled&&t.validity?.valid===!1)return t.closest("details").open=!0,t.reportValidity(),!1;return!0}var w=new WeakMap;function xe(e="main"){const t=b(e);return`<div id="${t}-vertex" style="display:none">
        <label><span>${m.auth}</span><select id="${t}-vertex-authMode">${ie.map(s=>`<option value="${s.value}">${s.label}</option>`).join("")}</select></label>
        <label data-vertex-standard><span>${m.account}</span><input id="${t}-vertex-serviceAccountJson" type="password" autocomplete="off" spellcheck="false" /></label>
        <label data-vertex-standard><span>${m.chooseFile}</span><input id="${t}-vertex-file" type="file" accept=".json,application/json" /></label>
        <label data-vertex-standard><span>${m.project}</span><input id="${t}-vertex-projectId" type="text" placeholder="${m.projectPlaceholder}" spellcheck="false" /></label>
        <label data-vertex-standard><span>${m.location}</span><input id="${t}-vertex-location" type="text" spellcheck="false" /></label>
        <label><span>${m.streamArguments}</span><select id="${t}-vertex-streamFunctionCallArguments"><option value="true">${m.streamOn}</option><option value="false">${m.streamOff}</option></select></label>
    </div>`}function Fe(e,t,s="main"){const a=P(t),i=b(s);return P(Object.fromEntries(Object.entries(a).map(([l,n])=>[l,l==="streamFunctionCallArguments"?(e.querySelector(`#${i}-vertex-${l}`)?.value??String(n))!=="false":e.querySelector(`#${i}-vertex-${l}`)?.value??n])))}function Ge(e,t,s,a="main"){const i=b(a),l=P(s),n=t===ne,r=e.querySelector(`#${i}-vertex`);if(r){w.delete(r),r.style.display=n?"contents":"none";for(const[c,p]of Object.entries(l)){const g=e.querySelector(`#${i}-vertex-${c}`);g&&(g.value=p)}for(const c of r.querySelectorAll("[data-vertex-standard]"))c.style.display=l.authMode==="service-account"?"":"none"}const d=e.querySelector(`#${i}-base-url`)?.closest("label");d&&(d.style.display=n&&l.authMode!=="relay"?"none":"");const o=e.querySelector(`#${i}-api-key`)?.closest("label");o&&(o.style.display=n&&l.authMode==="service-account"?"none":"")}function Ue(e,t,s,a=["main","delegate"]){for(const i of a){const l=b(i);for(const n of Object.keys(P()))e.querySelector(`#${l}-vertex-${n}`)?.addEventListener(["authMode","streamFunctionCallArguments"].includes(n)?"change":"input",t);e.querySelector(`#${l}-vertex-file`)?.addEventListener("change",async n=>{const r=n.currentTarget,d=r.files?.[0];if(!d)return;const o=e.querySelector(`#${l}-vertex`),c={};w.set(o,c);try{const p=await d.text();if(!r.isConnected||w.get(o)!==c)return;le(p),e.querySelector(`#${l}-vertex-serviceAccountJson`).value=p,t()}catch{r.isConnected&&w.get(o)===c&&s?.(m.invalidAccount)}finally{r.value=""}})}}function me(){return E.map(({value:e,label:t})=>`<option value="${e}">${t}</option>`).join("")}function v(e=""){return String(e||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}var ve="手动填写",$e="协议";function fe(e="前端直连"){return[{label:e,options:j.filter(t=>!t.directProvider)},{label:"酒馆后端",options:j.filter(t=>t.directProvider)}]}function He(e){if(!e)return;const t=de(e.value),s=`${e.id}-hint`;let a=e.nextElementSibling?.id===s?e.nextElementSibling:null;if(!t){a?.remove(),e.removeAttribute("aria-describedby");return}a||(a=e.ownerDocument.createElement("small"),a.id=s,e.after(a),e.setAttribute("aria-describedby",s)),a.textContent=`酒馆后端的兼容性因版本而异。遇到 400 错误时，可试试直连「${be(t)}」。`}function ye(e,t){const s=`${b(e)}-provider`,a=fe(t).map(({label:i,options:l})=>`<optgroup label="${v(i)}">${l.map(n=>`<option value="${v(n.value)}">${v(n.label)}</option>`).join("")}</optgroup>`).join("");return`<label>
        <span>${$e}</span>
        <select id="${s}">${a}</select>
    </label>`}function he(e="main"){const t=b(e);return`<label id="${t}-model-list-auth-wrap" style="display: none">
        <span>模型列表鉴权</span>
        <select id="${t}-model-list-auth"></select>
    </label>`}function Se(e="main"){const t=b(e);return`<label>
        <span>Base URL</span>
        <input id="${t}-base-url" type="text" aria-describedby="${t}-base-url-hint" />
        <small id="${t}-base-url-hint" hidden>填写服务地址，不要在末尾加 /v1；系统默认使用 /v1beta。</small>
    </label>`}function ke(e,t,s=!1){const a=b(e);return`${Se(e)}
    <label>
        <span>API Key</span>
        <div class="xb-assistant-inline-input">
            <input id="${a}-api-key" type="password" />
            <button id="${a}-toggle-key" type="button" class="secondary ghost">显示</button>
        </div>
    </label>
    ${ye(e,t)}
    ${he(e)}
    <label>
        <span>Model</span>
        <input id="${a}-model" type="text" />
    </label>
    ${xe(e)}
    <div class="xb-assistant-inline-input xb-assistant-model-row">
        <label class="xb-assistant-grow">
            <span>已拉取模型</span>
            <select id="${a}-model-pulled">
                <option value="">${ve}</option>
            </select>
        </label>
        <button id="${a}-pull-models" type="button" class="secondary" ${s?"disabled":""}>拉取模型</button>
    </div>
    <div class="xb-assistant-inline-status" id="${a}-model-pull-status" aria-live="polite" hidden></div>
    <details class="xb-assistant-model-list-editor">
        <summary>编辑模型列表</summary>
        <label><span>每行一个模型</span><textarea id="${a}-saved-models" rows="5" spellcheck="false"></textarea></label>
    </details>
    <label>
        <span>最大输出 Token</span>
        <input id="${a}-max-tokens" type="number" min="1" step="1" inputmode="numeric" />
    </label>`}function Ae(e){const t=b(e);return`<label id="${t}-tool-mode-wrap"><span>Tool 调用格式</span><select id="${t}-tool-mode"></select></label>`}function S(e){return`<svg viewBox="0 0 24 24" aria-hidden="true">${{add:'<path d="M12 5v14" /><path d="M5 12h14" />',rename:'<path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />',save:'<path d="M5 21h14a1 1 0 0 0 1-1V7.5L16.5 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1Z" /><path d="M8 21v-7h8v7" /><path d="M8 4v5h7" />',saving:'<path class="xb-assistant-save-spinner" d="M12 3a9 9 0 1 1-8.2 5.3" />',success:'<path d="M20 6 9 17l-5-5" />',error:'<path d="M18 6 6 18" /><path d="M6 6l12 12" />',delete:'<path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6" /><path d="M10 11v6" /><path d="M14 11v6" />'}[e]||""}</svg>`}function W(e,t){return`<button id="${e}-update-preset" class="xb-assistant-text-button" type="button" ${t?"disabled":""}>${U.updatePreset}</button>`}function we({isBusy:e}){return`<div class="xb-assistant-preset-row is-list">
                <div class="preset-list-header">
                    <div class="preset-list-title">
                        <button id="xb-assistant-preset-collapse" type="button" class="preset-list-toggle" title="折叠 / 展开" aria-label="折叠预设列表" aria-expanded="true" aria-controls="xb-assistant-preset-list"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>
                        <span class="xb-assistant-preset-title" id="xb-assistant-preset-title">已存预设</span>
                    </div>
                    <input id="xb-assistant-preset-name" type="hidden" />
                    <div class="xb-assistant-preset-tools" aria-label="API 预设操作">
                        <button id="xb-assistant-new-preset" type="button" class="xb-assistant-text-button" title="新增预设" aria-label="新增预设" ${e?"disabled":""}>${S("add")}<span>新建</span></button>
                        ${W("xb-assistant",e)}
                    </div>
                </div>
                <div id="xb-assistant-preset-list" class="preset-list" role="list" aria-labelledby="xb-assistant-preset-title"></div>
            </div>`}function Me(e={}){const t=String(e?.status||"idle");return t==="saving"?"saving":t==="success"?"success":t==="error"?"error":"save"}function z(e={}){const t=String(e?.status||"idle");return t==="saving"?{className:"xb-assistant-save-button is-saving",title:"正在保存配置"}:t==="success"?{className:"xb-assistant-save-button is-success",title:"配置已保存"}:t==="error"?{className:"xb-assistant-save-button is-error",title:v(e?.error||"保存失败")}:{className:"xb-assistant-save-button",title:"保存配置"}}function Pe(e,t,{className:s="xb-assistant-icon-button",disabled:a=!1}={}){const i=z(t);e.className=`${s} ${i.className}`,e.title=i.title,e.setAttribute("aria-label",i.title),e.setAttribute("aria-busy",String(t?.status==="saving")),e.toggleAttribute("disabled",a||t?.status==="saving"),e.hasAttribute("data-text-save")?e.textContent=i.title:e.innerHTML=S(Me(t))}function We(e,t={}){if(!e?.querySelector)return;const{configSave:s={},inlineToastText:a="",isBusy:i=!1,configLoadError:l=""}=t,n=String(l||"").trim(),r=i||!!n||String(s?.status||"")==="saving";["#xb-assistant-save","#xb-assistant-delegate-save","#xb-assistant-logistics-save"].forEach(o=>{const c=e.querySelector(o);c&&Pe(c,s,{disabled:r,className:c.hasAttribute("data-text-save")?"xb-assistant-text-button":"xb-assistant-icon-button"})}),["[data-agent-execution]","#xb-assistant-preset-select","#xb-assistant-delegate-preset-select","#xb-assistant-logistics-preset-select","#xb-assistant-new-preset","#xb-assistant-rename-preset","#xb-assistant-pull-models","#xb-assistant-delegate-pull-models","#xb-assistant-logistics-pull-models"].forEach(o=>{e.querySelector(o)?.toggleAttribute("disabled",i)});for(const o of E){const c=b(o.value),p=e.querySelector(`#${c}-preset-select`)?.value||e.querySelector(`#${c}-preset-name`)?.value;for(const g of["new","rename","update","delete"])e.querySelector(`#${c}-${g}-preset`)?.toggleAttribute("disabled",i||g!=="new"&&!p)}const d=e.querySelector("#xb-assistant-toast");d&&(d.textContent=n||String(a||"")),e.querySelector("[data-xb-agent-config-fields]")?.toggleAttribute("disabled",!!n||s?.status==="saving")}function ze(e={}){const{configSave:t={},runtimeText:s="",inlineToastText:a="",showInlineToast:i=!0,showAssistantPermissions:l=!0,showImageInput:n=!1,showDelegateSettings:r=!0,showLogisticsSettings:d=r,showWebSettings:o=!0,showRoleTabs:c=!0,activePage:p="main",delegatePresetHint:g="DelegateRun 分身会使用这里的独立 API 配置；可以和主助手使用不同 Provider、Base URL、模型和 Tool 调用格式。",isBusy:$=!1,configLoadError:Y="",presetLayout:K="select",executionScope:y}=e,q=String(Y||"").trim(),O=z(t),X=$||q||String(t?.status||"")==="saving"?"disabled":"",J=$?"disabled":"",h=d&&p==="logistics"?"logistics":r&&p==="delegate"?"delegate":"main",L=h==="main",T=h==="delegate",Z=l?`
            <label>
                <span>${v(ce)}</span>
                <select id="xb-assistant-permission-mode"></select>
            </label>`:"",Q=u=>n?`
            <label class="xb-assistant-checkbox-row">
                <span>${v(ue.label)}</span>
                <span class="xb-assistant-checkbox-control">
                    <input id="${b(u)}-model-image-input" type="checkbox" />
                </span>
            </label>`:"",C=(u,x="",se="")=>`
            ${ke(u,e.directProviderLabel,$)}
            ${ge(u)}
            ${x}
            ${Ae(u)}
            ${Q(u)}
            ${se}
            <label>
                <span>Reasoning 模式</span>
                <select id="${b(u)}-reasoning-mode"></select>
                <small id="${b(u)}-reasoning-capability"></small>
            </label>
            <label id="${b(u)}-reasoning-effort-wrap">
                <span>思考强度</span>
                <select id="${b(u)}-reasoning-effort"></select>
            </label>
            <label id="${b(u)}-reasoning-budget-wrap">
                <span>思考 Token 预算</span>
                <input id="${b(u)}-reasoning-budget" type="number" step="1" inputmode="numeric" />
                <small>支持 -1 时表示由模型自动决定</small>
            </label>`,ee=c&&r&&!y?`
            <div class="xb-assistant-config-tabs" role="tablist" aria-label="API 配置分页">
                <button id="xb-assistant-config-tab-main" type="button" class="xb-assistant-config-tab ${L?"is-active":""}" data-config-page="main" role="tab" aria-selected="${L?"true":"false"}">${E[0].label}</button>
                <button id="xb-assistant-config-tab-delegate" type="button" class="xb-assistant-config-tab ${T?"is-active":""}" data-config-page="delegate" role="tab" aria-selected="${T?"true":"false"}">${E[1].label}</button>
                ${d?`<button id="xb-assistant-config-tab-logistics" type="button" class="xb-assistant-config-tab ${h==="logistics"?"is-active":""}" data-config-page="logistics" role="tab" aria-selected="${h==="logistics"}">${pe}</button>`:""}
            </div>`:"",_=u=>{const x=b(u);return`<div class="xb-assistant-preset-row">
            <select id="${x}-preset-select" class="xb-assistant-preset-field" aria-label="已存预设"></select>
            ${u==="main"?'<input id="xb-assistant-preset-name" type="hidden" />':""}
            <div class="xb-assistant-preset-tools" aria-label="API 预设操作">
                <button id="${x}-new-preset" type="button" class="xb-assistant-icon-button" title="新增预设" aria-label="新增预设" ${$?"disabled":""}>${S("add")}</button>
                <button id="${x}-rename-preset" type="button" class="xb-assistant-icon-button" title="重命名预设" aria-label="重命名预设" ${$?"disabled":""}>${S("rename")}</button>
                ${W(x,$)}
                <button id="${x}-delete-preset" type="button" class="xb-assistant-icon-button" title="删除预设" aria-label="删除预设" ${J}>${S("delete")}</button>
            </div>
        </div>`},R=u=>`<button id="${b(u)}-save" type="button" data-text-save class="xb-assistant-text-button ${O.className}" ${X}>${O.title}</button>`,N=(u,x="")=>`
        <div class="xb-assistant-config-page" data-config-page-panel="${u}" ${h===u?"":"hidden"}>
            ${x?`<p class="xb-assistant-config-note">${v(x)}</p>`:""}
            ${_(u)}
            ${C(u)}
            ${R(u)}
        </div>`,te=K==="list"?we({isBusy:$}):_("main");return`
        <section class="xb-assistant-config">
            <fieldset class="xb-assistant-config-fields" data-xb-agent-config-fields ${q||t?.status==="saving"?"disabled":""}>
            ${y?`<div class="xb-agent-execution">
                <label class="xb-agent-execution-choice"><span>${U.execution}</span><select data-agent-execution="${v(y)}">${me()}</select></label>
                <small data-agent-execution-model aria-live="polite"></small>
            </div>`:""}
            ${ee}
            <div class="xb-assistant-config-page" data-config-page-panel="main" ${L?"":"hidden"}>
            ${te}
            ${C("main",o&&!y?B():"",Z)}
            ${R("main")}
            </div>
            ${r?N("delegate",y||!c?"":g):""}
            ${d?N("logistics"):""}
            ${o&&y?B():""}
            <div class="xb-assistant-runtime" id="xb-assistant-runtime">${v(s)}</div>
            </fieldset>
            ${i?`<div class="xb-assistant-toast xb-assistant-toast-inline" id="xb-assistant-toast" aria-live="polite">${v(q||a)}</div>`:""}
        </section>
    `}export{_e as C,Ce as S,Ve as _,S as a,Ne as b,Pe as c,xe as d,Fe as f,Be as g,je as h,ze as i,He as l,De as m,ve as n,fe as o,Ge as p,me as r,We as s,$e as t,Ue as u,b as v,Te as x,Re as y};
