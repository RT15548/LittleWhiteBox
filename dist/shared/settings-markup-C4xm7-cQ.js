import{r as D}from"./constants-RJ4jNr01.js";import{n as k,s as F,t as M}from"./settings-CN8mGin1.js";import{A as G,D as ae,f as ne,k as H,l as ie,m as le,p as P,u as x}from"./reasoning-capabilities-DsUOATpC.js";import{B as oe,H as re,N as E,_ as ce,a as de,g as ue,j as O,o as pe,r as B,x as be}from"./provider-resolution-D8O6QaWO.js";import{t as A}from"./installation-BLy5Dyn5.js";function V(){return`<link rel="stylesheet" href="/${encodeURI(D)}/modules/agent-core/ui/web-settings.css">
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
    </dialog></div>`}function Oe(e){const t=e.querySelector("#xb-assistant-exa-install-dialog");if(!t)return;const s=t.ownerDocument;e.querySelector("#xb-assistant-exa-install-steps").replaceChildren(...A.steps.map(a=>{const n=s.createElement("li");if(n.textContent=a.text,a.code){const l=s.createElement("code");l.textContent=a.code,n.append(l)}return n})),e.querySelector("#xb-assistant-exa-install-guide").addEventListener("click",()=>t.showModal()),e.querySelector("#xb-assistant-exa-install-close").addEventListener("click",()=>t.close())}function Te(e,t){return F({webProvider:e.querySelector("#xb-assistant-web-provider")?.value,...Object.fromEntries(M.map(({id:s})=>[`${s}ApiKey`,e.querySelector(`#xb-assistant-${s}-api-key`)?.value]))},t)}function _e(e,t){const s=F(t),a=e.querySelector("#xb-assistant-web-provider");a&&(a.value=s.webProvider);const n=e.querySelector("#xb-assistant-exa-backend-note");n&&(n.hidden=s.webProvider!=="exa");const l=e.querySelector("#xb-assistant-exa-install-dialog");s.webProvider!=="exa"&&l?.open&&l.close();for(const{id:i}of M){const o=e.querySelector(`#xb-assistant-${i}-key-wrap`),d=e.querySelector(`#xb-assistant-${i}-api-key`);o&&(o.style.display=s.webProvider===i?"":"none"),d&&(d.value=s[`${i}ApiKey`])}}var p=e=>e==="main"?"xb-assistant":`xb-assistant-${e}`;function Ce(e,t,s="main"){const a=e.querySelector(`#${p(s)}-base-url-hint`);a&&(a.hidden=t!=="google"&&t!=="google-vertex")}function Re(e,t,s,a="main"){const n=p(a),l=e.querySelector(`#${n}-model-list-auth-wrap`),i=e.querySelector(`#${n}-model-list-auth`);if(l&&(l.style.display=re(t)?"":"none"),!i)return;const o=oe(t),d=o.some(r=>r.value===s)?o:[...o,{value:s,label:s}];i.replaceChildren(...d.map(r=>{const c=i.ownerDocument.createElement("option");return c.value=r.value,c.textContent=r.label,c})),i.value=s}var $=Object.freeze({title:"采样参数",temperature:"温度",defaults:"使用接口默认",enable:"启用",enabled:"已启用",disabled:"未启用"}),U=[{key:"temperature",label:$.temperature,min:0,max:2,step:.05,value:1},...ae];function ge(e="main"){const t=p(e);return`${e==="main"?`<link rel="stylesheet" href="/${encodeURI(D)}/modules/agent-core/ui/sampling-settings.css">`:""}
    <details class="xb-sampling" data-sampling-scope="${e}">
        <summary><span class="xb-sampling-title">${$.title}</span><span class="xb-sampling-summary"></span><span class="xb-sampling-chevron" aria-hidden="true">⌄</span></summary>
        <div class="xb-sampling-fields">${U.map(s=>{const a=`${t}-${s.key}`,n=s.key==="temperature"?`${t}-send-temperature`:`${a}-enabled`;return`<div class="xb-sampling-row" data-sampling-key="${s.key}">
                <label class="xb-sampling-name" for="${a}">${s.label}</label>
                <input id="${a}" type="number" min="${s.min}" ${s.max===void 0?"":`max="${s.max}"`} step="${s.step===1?1:"any"}" inputmode="${s.step===1?"numeric":"decimal"}" required>
                <label class="xb-sampling-toggle" title="${$.enable}${s.label}"><input id="${n}" type="checkbox" role="switch" aria-label="${$.enable}${s.label}"><span aria-hidden="true"></span></label>
            </div>`}).join("")}</div>
    </details>`}function Ne(e,t,s,a="main"){const n=p(a),l=H(s);for(const i of G(t)){const o=e.querySelector(`#${n}-${i.key}`),d=e.querySelector(`#${n}-${i.key}-enabled`);if(!o||!d)continue;const r=o.value!==""&&o.validity?.valid!==!1?Number(o.value):l[i.key]?.value??i.value;!Object.hasOwn(l,i.key)&&!d.checked&&r===i.value||(l[i.key]={enabled:d.checked,value:r})}return l}function T(e){const t=[];for(const s of e.querySelectorAll("[data-sampling-key]")){if(s.hidden)continue;const a=s.querySelector('input[type="checkbox"]'),n=s.querySelector('input[type="number"]');n.disabled=!a.checked,s.dataset.enabled=String(a.checked),s.querySelector(".xb-sampling-toggle").title=a.checked?$.enabled:$.disabled,a.checked&&t.push(`${s.querySelector(".xb-sampling-name").textContent} ${n.value}`)}e.querySelector(".xb-sampling-summary").textContent=t.join(" · ")||$.defaults}function je(e,{provider:t,temperature:s,sendTemperature:a,sampling:n},l="main"){const i=e.querySelector(`[data-sampling-scope="${l}"]`);if(!i)return;const o=new Set(t==="google-vertex"?[]:["temperature",...G(t).map(r=>r.key)]);i.hidden=!o.size;const d=H(n);for(const r of U){const c=i.querySelector(`[data-sampling-key="${r.key}"]`);c.hidden=!o.has(r.key);const b=r.key==="temperature",g=c.querySelector('input[type="number"]');g.value=String(b?s??r.value:d[r.key]?.value??r.value),c.querySelector('input[type="checkbox"]').checked=b?a!==!1:d[r.key]?.enabled===!0,g.disabled=c.hidden||!c.querySelector('input[type="checkbox"]').checked}T(i)}function Be(e,t,s){for(const a of e.querySelectorAll(`[data-sampling-scope="${s}"]`))a.addEventListener("input",()=>{T(a),t()}),a.addEventListener("change",()=>{T(a),t()})}function Ve(e){for(const t of e.querySelectorAll('.xb-sampling input[type="number"]'))if(!t.disabled&&t.validity?.valid===!1)return t.closest("details").open=!0,t.reportValidity(),!1;return!0}var w=new WeakMap;function me(e="main"){const t=p(e);return`<div id="${t}-vertex" style="display:none">
        <label><span>${x.auth}</span><select id="${t}-vertex-authMode">${ie.map(s=>`<option value="${s.value}">${s.label}</option>`).join("")}</select></label>
        <label data-vertex-standard><span>${x.account}</span><input id="${t}-vertex-serviceAccountJson" type="password" autocomplete="off" spellcheck="false" /></label>
        <label data-vertex-standard><span>${x.chooseFile}</span><input id="${t}-vertex-file" type="file" accept=".json,application/json" /></label>
        <label data-vertex-standard><span>${x.project}</span><input id="${t}-vertex-projectId" type="text" placeholder="${x.projectPlaceholder}" spellcheck="false" /></label>
        <label data-vertex-standard><span>${x.location}</span><input id="${t}-vertex-location" type="text" spellcheck="false" /></label>
        <label><span>${x.streamArguments}</span><select id="${t}-vertex-streamFunctionCallArguments"><option value="true">${x.streamOn}</option><option value="false">${x.streamOff}</option></select></label>
    </div>`}function De(e,t,s="main"){const a=P(t),n=p(s);return P(Object.fromEntries(Object.entries(a).map(([l,i])=>[l,l==="streamFunctionCallArguments"?(e.querySelector(`#${n}-vertex-${l}`)?.value??String(i))!=="false":e.querySelector(`#${n}-vertex-${l}`)?.value??i])))}function Fe(e,t,s,a="main"){const n=p(a),l=P(s),i=t===ne,o=e.querySelector(`#${n}-vertex`);if(o){w.delete(o),o.style.display=i?"contents":"none";for(const[c,b]of Object.entries(l)){const g=e.querySelector(`#${n}-vertex-${c}`);g&&(g.value=b)}for(const c of o.querySelectorAll("[data-vertex-standard]"))c.style.display=l.authMode==="service-account"?"":"none"}const d=e.querySelector(`#${n}-base-url`)?.closest("label");d&&(d.style.display=i&&l.authMode!=="relay"?"none":"");const r=e.querySelector(`#${n}-api-key`)?.closest("label");r&&(r.style.display=i&&l.authMode==="service-account"?"none":"")}function Ge(e,t,s,a=["main","delegate"]){for(const n of a){const l=p(n);for(const i of Object.keys(P()))e.querySelector(`#${l}-vertex-${i}`)?.addEventListener(["authMode","streamFunctionCallArguments"].includes(i)?"change":"input",t);e.querySelector(`#${l}-vertex-file`)?.addEventListener("change",async i=>{const o=i.currentTarget,d=o.files?.[0];if(!d)return;const r=e.querySelector(`#${l}-vertex`),c={};w.set(r,c);try{const b=await d.text();if(!o.isConnected||w.get(r)!==c)return;le(b),e.querySelector(`#${l}-vertex-serviceAccountJson`).value=b,t()}catch{o.isConnected&&w.get(r)===c&&s?.(x.invalidAccount)}finally{o.value=""}})}}function xe(){return E.map(({value:e,label:t})=>`<option value="${e}">${t}</option>`).join("")}function v(e=""){return String(e||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}var ve="手动填写",$e="协议";function fe(e="前端直连"){return[{label:e,options:B.filter(t=>!t.directProvider)},{label:"酒馆后端",options:B.filter(t=>t.directProvider)}]}function He(e){if(!e)return;const t=de(e.value),s=`${e.id}-hint`;let a=e.nextElementSibling?.id===s?e.nextElementSibling:null;if(!t){a?.remove(),e.removeAttribute("aria-describedby");return}a||(a=e.ownerDocument.createElement("small"),a.id=s,e.after(a),e.setAttribute("aria-describedby",s)),a.textContent=`酒馆后端的兼容性因版本而异。遇到 400 错误时，可试试直连「${pe(t)}」。`}function ye(e,t){const s=`${p(e)}-provider`,a=fe(t).map(({label:n,options:l})=>`<optgroup label="${v(n)}">${l.map(i=>`<option value="${v(i.value)}">${v(i.label)}</option>`).join("")}</optgroup>`).join("");return`<label>
        <span>${$e}</span>
        <select id="${s}">${a}</select>
    </label>`}function he(e="main"){const t=p(e);return`<label id="${t}-model-list-auth-wrap" style="display: none">
        <span>模型列表鉴权</span>
        <select id="${t}-model-list-auth"></select>
    </label>`}function Se(e="main"){const t=p(e);return`<label>
        <span>Base URL</span>
        <input id="${t}-base-url" type="text" aria-describedby="${t}-base-url-hint" />
        <small id="${t}-base-url-hint" hidden>填写服务地址，不要在末尾加 /v1；系统默认使用 /v1beta。</small>
    </label>`}function ke(e,t,s=!1){const a=p(e);return`${Se(e)}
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
    ${me(e)}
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
    </label>`}function Ae(e){const t=p(e);return`<label id="${t}-tool-mode-wrap"><span>Tool 调用格式</span><select id="${t}-tool-mode"></select></label>`}function h(e){return`<svg viewBox="0 0 24 24" aria-hidden="true">${{add:'<path d="M12 5v14" /><path d="M5 12h14" />',rename:'<path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />',save:'<path d="M5 21h14a1 1 0 0 0 1-1V7.5L16.5 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1Z" /><path d="M8 21v-7h8v7" /><path d="M8 4v5h7" />',saving:'<path class="xb-assistant-save-spinner" d="M12 3a9 9 0 1 1-8.2 5.3" />',success:'<path d="M20 6 9 17l-5-5" />',error:'<path d="M18 6 6 18" /><path d="M6 6l12 12" />',delete:'<path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6" /><path d="M10 11v6" /><path d="M14 11v6" />'}[e]||""}</svg>`}function we({isBusy:e,saveIcon:t}){return`<div class="xb-assistant-preset-row is-list">
                <div class="preset-list-header">
                    <div class="preset-list-title">
                        <button id="xb-assistant-preset-collapse" type="button" class="preset-list-toggle" title="折叠 / 展开" aria-label="折叠预设列表" aria-expanded="true" aria-controls="xb-assistant-preset-list"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>
                        <span class="xb-assistant-preset-title" id="xb-assistant-preset-title">已存预设</span>
                    </div>
                    <input id="xb-assistant-preset-name" type="hidden" />
                    <div class="xb-assistant-preset-tools" aria-label="API 预设操作">
                        <button id="xb-assistant-new-preset" type="button" class="xb-assistant-text-button" title="新增预设" aria-label="新增预设" ${e?"disabled":""}>${h("add")}<span>新建</span></button>
                        ${t("xb-assistant")}
                    </div>
                </div>
                <div id="xb-assistant-preset-list" class="preset-list" role="list" aria-labelledby="xb-assistant-preset-title"></div>
            </div>`}function W(e={}){const t=String(e?.status||"idle");return t==="saving"?"saving":t==="success"?"success":t==="error"?"error":"save"}function z(e={}){const t=String(e?.status||"idle");return t==="saving"?{className:"xb-assistant-save-button is-saving",title:"正在保存配置"}:t==="success"?{className:"xb-assistant-save-button is-success",title:"配置已保存"}:t==="error"?{className:"xb-assistant-save-button is-error",title:v(e?.error||"保存失败")}:{className:"xb-assistant-save-button",title:"保存配置"}}function Me(e,t,{className:s="xb-assistant-icon-button",disabled:a=!1}={}){const n=z(t);e.className=`${s} ${n.className}`,e.title=n.title,e.setAttribute("aria-label",n.title),e.setAttribute("aria-busy",String(t?.status==="saving")),e.toggleAttribute("disabled",a||t?.status==="saving"),e.innerHTML=h(W(t))}function Ue(e,t={}){if(!e?.querySelector)return;const{configSave:s={},inlineToastText:a="",isBusy:n=!1,configLoadError:l=""}=t,i=String(l||"").trim(),o=n||!!i||String(s?.status||"")==="saving";["#xb-assistant-save","#xb-assistant-delegate-save","#xb-assistant-logistics-save"].forEach(r=>{const c=e.querySelector(r);c&&Me(c,s,{disabled:o})}),e.querySelector("[data-agent-execution]")?.toggleAttribute("disabled",n);for(const{value:r}of E){const c=g=>e.querySelector(`#${p(r)}-${g}`);for(const g of["preset-select","new-preset","pull-models"])c(g)?.toggleAttribute("disabled",n);c("rename-preset")?.toggleAttribute("disabled",n||!c("preset-select").value);const b=c("delete-preset");b?.toggleAttribute("disabled",n||b.options.length<=1)}const d=e.querySelector("#xb-assistant-toast");d&&(d.textContent=i||String(a||"")),e.querySelector("[data-xb-agent-config-fields]")?.toggleAttribute("disabled",!!i||s?.status==="saving")}function We(e={}){const{configSave:t={},runtimeText:s="",inlineToastText:a="",showInlineToast:n=!0,showAssistantPermissions:l=!0,showImageInput:i=!1,showDelegateSettings:o=!0,showLogisticsSettings:d=o,showWebSettings:r=!0,showRoleTabs:c=!0,activePage:b="main",delegatePresetHint:g="",isBusy:f=!1,configLoadError:Y="",presetLayout:K="select",executionScope:y}=e,q=String(Y||"").trim(),L=z(t),X=f||q||String(t?.status||"")==="saving"?"disabled":"",J=f?"disabled":"",S=d&&b==="logistics"?"logistics":o&&b==="delegate"?"delegate":"main",I=S==="main",_=S==="delegate",Z=l?`
            <label>
                <span>${v(ce)}</span>
                <select id="xb-assistant-permission-mode"></select>
            </label>`:"",Q=u=>i?`
            <label class="xb-assistant-checkbox-row">
                <span>${v(ue.label)}</span>
                <span class="xb-assistant-checkbox-control">
                    <input id="${p(u)}-model-image-input" type="checkbox" />
                </span>
            </label>`:"",C=(u,m="",se="")=>`
            ${ke(u,e.directProviderLabel,f)}
            ${ge(u)}
            ${m}
            ${Ae(u)}
            ${Q(u)}
            ${se}
            <label>
                <span>Reasoning 模式</span>
                <select id="${p(u)}-reasoning-mode"></select>
                <small id="${p(u)}-reasoning-capability"></small>
            </label>
            <label id="${p(u)}-reasoning-effort-wrap">
                <span>思考强度</span>
                <select id="${p(u)}-reasoning-effort"></select>
            </label>
            <label id="${p(u)}-reasoning-budget-wrap">
                <span>思考 Token 预算</span>
                <input id="${p(u)}-reasoning-budget" type="number" step="1" inputmode="numeric" />
                <small>支持 -1 时表示由模型自动决定</small>
            </label>`,ee=c&&o&&!y?`
            <div class="xb-assistant-config-tabs" role="tablist" aria-label="API 配置分页">
                <button id="xb-assistant-config-tab-main" type="button" class="xb-assistant-config-tab ${I?"is-active":""}" data-config-page="main" role="tab" aria-selected="${I?"true":"false"}">${E[0].label}</button>
                <button id="xb-assistant-config-tab-delegate" type="button" class="xb-assistant-config-tab ${_?"is-active":""}" data-config-page="delegate" role="tab" aria-selected="${_?"true":"false"}">${E[1].label}</button>
                ${d?`<button id="xb-assistant-config-tab-logistics" type="button" class="xb-assistant-config-tab ${S==="logistics"?"is-active":""}" data-config-page="logistics" role="tab" aria-selected="${S==="logistics"}">${be}</button>`:""}
            </div>`:"",R=u=>`<button id="${u}-save" type="button" class="xb-assistant-icon-button ${L.className}" title="${L.title}" aria-label="${L.title}" ${X}>${h(W(t))}</button>`,N=u=>{const m=p(u);return`<div class="xb-assistant-preset-row">
            <select id="${m}-preset-select" class="xb-assistant-preset-field" aria-label="已存预设"></select>
            ${u==="main"?'<input id="xb-assistant-preset-name" type="hidden" />':""}
            <div class="xb-assistant-preset-tools" aria-label="API 预设操作">
                <button id="${m}-new-preset" type="button" class="xb-assistant-icon-button" title="新增预设" aria-label="新增预设" ${f?"disabled":""}>${h("add")}</button>
                <button id="${m}-rename-preset" type="button" class="xb-assistant-icon-button" title="重命名预设" aria-label="重命名预设" ${f?"disabled":""}>${h("rename")}</button>
                ${R(m)}
                <span class="xb-assistant-icon-button" style="position:relative" title="${O.deletePreset}">
                    ${h("delete")}
                    <select id="${m}-delete-preset" aria-label="${O.deletePreset}" style="position:absolute;inset:0;width:100%;height:100%;min-width:0;min-height:0;opacity:0;cursor:pointer" ${J}></select>
                </span>
            </div>
        </div>`},j=(u,m="")=>`
        <div class="xb-assistant-config-page" data-config-page-panel="${u}" ${S===u?"":"hidden"}>
            ${m?`<p class="xb-assistant-config-note">${v(m)}</p>`:""}
            ${N(u)}
            ${C(u)}
        </div>`,te=K==="list"?we({isBusy:f,saveIcon:R}):N("main");return`
        <section class="xb-assistant-config">
            <fieldset class="xb-assistant-config-fields" data-xb-agent-config-fields ${q||t?.status==="saving"?"disabled":""}>
            ${y?`<div class="xb-agent-execution">
                <label class="xb-agent-execution-choice"><span>${O.execution}</span><select data-agent-execution="${v(y)}">${xe()}</select></label>
                <small data-agent-execution-model aria-live="polite"></small>
            </div>`:""}
            ${ee}
            <div class="xb-assistant-config-page" data-config-page-panel="main" ${I?"":"hidden"}>
            ${te}
            ${C("main",r&&!y?V():"",Z)}
            </div>
            ${o?j("delegate",y||!c?"":g):""}
            ${d?j("logistics"):""}
            ${r&&y?V():""}
            <div class="xb-assistant-runtime" id="xb-assistant-runtime">${v(s)}</div>
            </fieldset>
            ${n?`<div class="xb-assistant-toast xb-assistant-toast-inline" id="xb-assistant-toast" aria-live="polite">${v(q||a)}</div>`:""}
        </section>
    `}export{_e as C,Te as S,Ve as _,h as a,Re as b,Me as c,me as d,De as f,je as g,Ne as h,We as i,He as l,Be as m,ve as n,fe as o,Fe as p,xe as r,Ue as s,$e as t,Ge as u,p as v,Oe as x,Ce as y};
