import{r as C}from"./constants-RJ4jNr01.js";import{$ as w,A as Q,K as ee,M as te,O as se,Q as N,W as ae,Y as ie,Z as _,a as ne,et as S,f as le,i as oe,j as M,k as x,n as T,nt as R,p as re,v as ce}from"./provider-resolution-C4iAYOxC.js";import{t as k}from"./installation-S-HFMGPj.js";function de(){return`<link rel="stylesheet" href="/${encodeURI(C)}/modules/agent-core/ui/web-settings.css">
    <div class="xb-assistant-web-settings"><label><span>${S.provider}</span>
        <select id="xb-assistant-web-provider">${w.map(({id:e,label:t})=>`<option value="${e}">${t}</option>`).join("")}</select>
    </label>${w.map(({id:e,label:t})=>`<label id="xb-assistant-${e}-key-wrap">
        <span>${t} ${S.key}</span>
        <div class="xb-assistant-inline-input">
            <input id="xb-assistant-${e}-api-key" type="password" autocomplete="off" />
            <button id="xb-assistant-toggle-${e}-key" type="button" class="secondary ghost">${S.show}</button>
        </div>
    </label>`).join("")}<div id="xb-assistant-exa-backend-note" class="xb-web-backend-note" hidden>
        <small>${S.exaBackend}</small>
        <button id="xb-assistant-exa-install-guide" class="xb-web-guide-button" type="button" aria-haspopup="dialog">${k.open}</button>
    </div>
    <dialog id="xb-assistant-exa-install-dialog" class="xb-web-install-dialog" aria-labelledby="xb-assistant-exa-install-title">
        <header><h3 id="xb-assistant-exa-install-title">${k.title}</h3>
            <button type="button" id="xb-assistant-exa-install-close" class="xb-web-guide-button" autofocus>${k.close}</button></header>
        <ol id="xb-assistant-exa-install-steps"></ol>
    </dialog></div>`}function Me(e){const t=e.querySelector("#xb-assistant-exa-install-dialog");if(!t)return;const s=t.ownerDocument;e.querySelector("#xb-assistant-exa-install-steps").replaceChildren(...k.steps.map(a=>{const i=s.createElement("li");if(i.textContent=a.text,a.code){const l=s.createElement("code");l.textContent=a.code,i.append(l)}return i})),e.querySelector("#xb-assistant-exa-install-guide").addEventListener("click",()=>t.showModal()),e.querySelector("#xb-assistant-exa-install-close").addEventListener("click",()=>t.close())}function Pe(e,t){return R({webProvider:e.querySelector("#xb-assistant-web-provider")?.value,...Object.fromEntries(w.map(({id:s})=>[`${s}ApiKey`,e.querySelector(`#xb-assistant-${s}-api-key`)?.value]))},t)}function Ee(e,t){const s=R(t),a=e.querySelector("#xb-assistant-web-provider");a&&(a.value=s.webProvider);const i=e.querySelector("#xb-assistant-exa-backend-note");i&&(i.hidden=s.webProvider!=="exa");const l=e.querySelector("#xb-assistant-exa-install-dialog");s.webProvider!=="exa"&&l?.open&&l.close();for(const{id:n}of w){const o=e.querySelector(`#xb-assistant-${n}-key-wrap`),d=e.querySelector(`#xb-assistant-${n}-api-key`);o&&(o.style.display=s.webProvider===n?"":"none"),d&&(d.value=s[`${n}ApiKey`])}}var u=e=>e==="main"?"xb-assistant":`xb-assistant-${e}`,qe=e=>e==="openai-compatible"||e==="sillytavern-openai-compatible";function Le(e,t,s="main"){const a=e.querySelector(`#${u(s)}-base-url-hint`);a&&(a.hidden=t!=="google"&&t!=="google-vertex")}function Ie(e,t,s,a="main"){const i=u(a),l=e.querySelector(`#${i}-model-list-auth-wrap`),n=e.querySelector(`#${i}-model-list-auth`);if(l&&(l.style.display=ee(t)?"":"none"),!n)return;const o=ae(t),d=o.some(r=>r.value===s)?o:[...o,{value:s,label:s}];n.replaceChildren(...d.map(r=>{const c=n.ownerDocument.createElement("option");return c.value=r.value,c.textContent=r.label,c})),n.value=s}var f=Object.freeze({title:"采样参数",temperature:"温度",defaults:"使用接口默认",enable:"启用",enabled:"已启用",disabled:"未启用"}),j=[{key:"temperature",label:f.temperature,min:0,max:2,step:.05,value:1},...ie];function ue(e="main"){const t=u(e);return`${e==="main"?`<link rel="stylesheet" href="/${encodeURI(C)}/modules/agent-core/ui/sampling-settings.css">`:""}
    <details class="xb-sampling" data-sampling-scope="${e}">
        <summary><span class="xb-sampling-title">${f.title}</span><span class="xb-sampling-summary"></span><span class="xb-sampling-chevron" aria-hidden="true">⌄</span></summary>
        <div class="xb-sampling-fields">${j.map(s=>{const a=`${t}-${s.key}`,i=s.key==="temperature"?`${t}-send-temperature`:`${a}-enabled`;return`<div class="xb-sampling-row" data-sampling-key="${s.key}">
                <label class="xb-sampling-name" for="${a}">${s.label}</label>
                <input id="${a}" type="number" min="${s.min}" ${s.max===void 0?"":`max="${s.max}"`} step="${s.step===1?1:"any"}" inputmode="${s.step===1?"numeric":"decimal"}" required>
                <label class="xb-sampling-toggle" title="${f.enable}${s.label}"><input id="${i}" type="checkbox" role="switch" aria-label="${f.enable}${s.label}"><span aria-hidden="true"></span></label>
            </div>`}).join("")}</div>
    </details>`}function Oe(e,t,s,a="main"){const i=u(a),l=_(s);for(const n of N(t)){const o=e.querySelector(`#${i}-${n.key}`),d=e.querySelector(`#${i}-${n.key}-enabled`);if(!o||!d)continue;const r=o.value!==""&&o.validity?.valid!==!1?Number(o.value):l[n.key]?.value??n.value;!Object.hasOwn(l,n.key)&&!d.checked&&r===n.value||(l[n.key]={enabled:d.checked,value:r})}return l}function O(e){const t=[];for(const s of e.querySelectorAll("[data-sampling-key]")){if(s.hidden)continue;const a=s.querySelector('input[type="checkbox"]'),i=s.querySelector('input[type="number"]');i.disabled=!a.checked,s.dataset.enabled=String(a.checked),s.querySelector(".xb-sampling-toggle").title=a.checked?f.enabled:f.disabled,a.checked&&t.push(`${s.querySelector(".xb-sampling-name").textContent} ${i.value}`)}e.querySelector(".xb-sampling-summary").textContent=t.join(" · ")||f.defaults}function Te(e,{provider:t,temperature:s,sendTemperature:a,sampling:i},l="main"){const n=e.querySelector(`[data-sampling-scope="${l}"]`);if(!n)return;const o=new Set(t==="google-vertex"?[]:["temperature",...N(t).map(r=>r.key)]);n.hidden=!o.size;const d=_(i);for(const r of j){const c=n.querySelector(`[data-sampling-key="${r.key}"]`);c.hidden=!o.has(r.key);const b=r.key==="temperature",p=c.querySelector('input[type="number"]');p.value=String(b?s??r.value:d[r.key]?.value??r.value),c.querySelector('input[type="checkbox"]').checked=b?a!==!1:d[r.key]?.enabled===!0,p.disabled=c.hidden||!c.querySelector('input[type="checkbox"]').checked}O(n)}function Ce(e,t,s){for(const a of e.querySelectorAll(`[data-sampling-scope="${s}"]`))a.addEventListener("input",()=>{O(a),t()}),a.addEventListener("change",()=>{O(a),t()})}function Ne(e){for(const t of e.querySelectorAll('.xb-sampling input[type="number"]'))if(!t.disabled&&t.validity?.valid===!1)return t.closest("details").open=!0,t.reportValidity(),!1;return!0}var A=new WeakMap;function be(e="main"){const t=u(e);return`<div id="${t}-vertex" style="display:none">
        <label><span>${x.auth}</span><select id="${t}-vertex-authMode">${se.map(s=>`<option value="${s.value}">${s.label}</option>`).join("")}</select></label>
        <label data-vertex-standard><span>${x.account}</span><input id="${t}-vertex-serviceAccountJson" type="password" autocomplete="off" spellcheck="false" /></label>
        <label data-vertex-standard><span>${x.chooseFile}</span><input id="${t}-vertex-file" type="file" accept=".json,application/json" /></label>
        <label data-vertex-standard><span>${x.project}</span><input id="${t}-vertex-projectId" type="text" placeholder="${x.projectPlaceholder}" spellcheck="false" /></label>
        <label data-vertex-standard><span>${x.location}</span><input id="${t}-vertex-location" type="text" spellcheck="false" /></label>
        <label><span>${x.streamArguments}</span><select id="${t}-vertex-streamFunctionCallArguments"><option value="true">${x.streamOn}</option><option value="false">${x.streamOff}</option></select></label>
    </div>`}function _e(e,t,s="main"){const a=M(t),i=u(s);return M(Object.fromEntries(Object.entries(a).map(([l,n])=>[l,l==="streamFunctionCallArguments"?(e.querySelector(`#${i}-vertex-${l}`)?.value??String(n))!=="false":e.querySelector(`#${i}-vertex-${l}`)?.value??n])))}function Re(e,t,s,a="main"){const i=u(a),l=M(s),n=t===Q,o=e.querySelector(`#${i}-vertex`);if(o){A.delete(o),o.style.display=n?"contents":"none";for(const[c,b]of Object.entries(l)){const p=e.querySelector(`#${i}-vertex-${c}`);p&&(p.value=b)}for(const c of o.querySelectorAll("[data-vertex-standard]"))c.style.display=l.authMode==="service-account"?"":"none"}const d=e.querySelector(`#${i}-base-url`)?.closest("label");d&&(d.style.display=n&&l.authMode!=="relay"?"none":"");const r=e.querySelector(`#${i}-api-key`)?.closest("label");r&&(r.style.display=n&&l.authMode==="service-account"?"none":"")}function je(e,t,s,a=["main","delegate"]){for(const i of a){const l=u(i);for(const n of Object.keys(M()))e.querySelector(`#${l}-vertex-${n}`)?.addEventListener(["authMode","streamFunctionCallArguments"].includes(n)?"change":"input",t);e.querySelector(`#${l}-vertex-file`)?.addEventListener("change",async n=>{const o=n.currentTarget,d=o.files?.[0];if(!d)return;const r=e.querySelector(`#${l}-vertex`),c={};A.set(r,c);try{const b=await d.text();if(!o.isConnected||A.get(r)!==c)return;te(b),e.querySelector(`#${l}-vertex-serviceAccountJson`).value=b,t()}catch{o.isConnected&&A.get(r)===c&&s?.(x.invalidAccount)}finally{o.value=""}})}}function v(e=""){return String(e||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}var pe="手动填写",ge="连接方式";function xe(e="前端直连"){return[{label:e,options:T.filter(t=>!t.directProvider)},{label:"酒馆后端",options:T.filter(t=>t.directProvider)}]}function De(e){if(!e)return;const t=oe(e.value),s=`${e.id}-hint`;let a=e.nextElementSibling?.id===s?e.nextElementSibling:null;if(!t){a?.remove(),e.removeAttribute("aria-describedby");return}a||(a=e.ownerDocument.createElement("small"),a.id=s,e.after(a),e.setAttribute("aria-describedby",s)),a.textContent=`酒馆后端的兼容性因版本而异。遇到 400 错误时，可试试直连「${ne(t)}」。`}function me(e,t){const s=`${u(e)}-provider`,a=xe(t).map(({label:i,options:l})=>`<optgroup label="${v(i)}">${l.map(n=>`<option value="${v(n.value)}">${v(n.label)}</option>`).join("")}</optgroup>`).join("");return`<label>
        <span>${ge}</span>
        <select id="${s}">${a}</select>
    </label>`}function ve(e="main"){const t=u(e);return`<label id="${t}-model-list-auth-wrap" style="display: none">
        <span>模型列表鉴权</span>
        <select id="${t}-model-list-auth"></select>
    </label>`}function $e(e="main"){const t=u(e);return`<label>
        <span>Base URL</span>
        <input id="${t}-base-url" type="text" aria-describedby="${t}-base-url-hint" />
        <small id="${t}-base-url-hint" hidden>填写服务地址，不要在末尾加 /v1；系统默认使用 /v1beta。</small>
    </label>`}function fe(e,t,s=!1){const a=u(e);return`${$e(e)}
    <label>
        <span>API Key</span>
        <div class="xb-assistant-inline-input">
            <input id="${a}-api-key" type="password" />
            <button id="${a}-toggle-key" type="button" class="secondary ghost">显示</button>
        </div>
    </label>
    ${me(e,t)}
    ${ve(e)}
    <label>
        <span>Model</span>
        <input id="${a}-model" type="text" />
    </label>
    ${be(e)}
    <div class="xb-assistant-inline-input xb-assistant-model-row">
        <label class="xb-assistant-grow">
            <span>已拉取模型</span>
            <select id="${a}-model-pulled">
                <option value="">${pe}</option>
            </select>
        </label>
        <button id="${a}-pull-models" type="button" class="secondary" ${s?"disabled":""}>拉取模型</button>
    </div>
    <div class="xb-assistant-inline-status" id="${a}-model-pull-status" aria-live="polite" hidden></div>
    ${e==="main"?`<details class="xb-assistant-model-list-editor">
        <summary>编辑模型列表</summary>
        <label><span>每行一个模型</span><textarea id="${a}-saved-models" rows="5" spellcheck="false"></textarea></label>
    </details>`:""}
    <label>
        <span>最大输出 Token</span>
        <input id="${a}-max-tokens" type="number" min="1" step="1" inputmode="numeric" />
    </label>`}function ye(e){const t=u(e);return`<label id="${t}-tool-mode-wrap"><span>Tool 调用格式</span><select id="${t}-tool-mode"></select></label>`}function $(e){return`<svg viewBox="0 0 24 24" aria-hidden="true">${{add:'<path d="M12 5v14" /><path d="M5 12h14" />',rename:'<path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />',save:'<path d="M5 21h14a1 1 0 0 0 1-1V7.5L16.5 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1Z" /><path d="M8 21v-7h8v7" /><path d="M8 4v5h7" />',saving:'<path class="xb-assistant-save-spinner" d="M12 3a9 9 0 1 1-8.2 5.3" />',success:'<path d="M20 6 9 17l-5-5" />',error:'<path d="M18 6 6 18" /><path d="M6 6l12 12" />',delete:'<path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6" /><path d="M10 11v6" /><path d="M14 11v6" />'}[e]||""}</svg>`}function he({isBusy:e,saveButton:t,saveIcon:s,saveDisabled:a}){return`<div class="xb-assistant-preset-row is-list">
                <div class="preset-list-header">
                    <div class="preset-list-title">
                        <button id="xb-assistant-preset-collapse" type="button" class="preset-list-toggle" title="折叠 / 展开" aria-label="折叠预设列表" aria-expanded="true" aria-controls="xb-assistant-preset-list"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>
                        <span class="xb-assistant-preset-title" id="xb-assistant-preset-title">已存预设</span>
                    </div>
                    <input id="xb-assistant-preset-name" type="hidden" />
                    <div class="xb-assistant-preset-tools" aria-label="API 预设操作">
                        <button id="xb-assistant-new-preset" type="button" class="xb-assistant-text-button" title="新增预设" aria-label="新增预设" ${e?"disabled":""}>${$("add")}<span>新建</span></button>
                        <button id="xb-assistant-save" type="button" class="xb-assistant-icon-button ${t.className}" title="${t.title}" aria-label="${t.title}" ${a}>${$(s)}</button>
                    </div>
                </div>
                <div id="xb-assistant-preset-list" class="preset-list" role="list" aria-labelledby="xb-assistant-preset-title"></div>
            </div>`}function D(e={}){const t=String(e?.status||"idle");return t==="saving"?"saving":t==="success"?"success":t==="error"?"error":"save"}function B(e={}){const t=String(e?.status||"idle");return t==="saving"?{className:"xb-assistant-save-button is-saving",title:"正在保存配置"}:t==="success"?{className:"xb-assistant-save-button is-success",title:"配置已保存"}:t==="error"?{className:"xb-assistant-save-button is-error",title:v(e?.error||"保存失败")}:{className:"xb-assistant-save-button",title:"保存配置"}}function Se(e,t,{className:s="xb-assistant-icon-button",disabled:a=!1}={}){const i=B(t);e.className=`${s} ${i.className}`,e.title=i.title,e.setAttribute("aria-label",i.title),e.setAttribute("aria-busy",String(t?.status==="saving")),e.toggleAttribute("disabled",a||t?.status==="saving"),e.hasAttribute("data-text-save")?e.textContent=i.title:e.innerHTML=$(D(t))}function Be(e,t={}){if(!e?.querySelector)return;const{configSave:s={},inlineToastText:a="",isBusy:i=!1,canDeletePreset:l=!0,configLoadError:n=""}=t,o=String(n||"").trim(),d=i||!!o||String(s?.status||"")==="saving";["#xb-assistant-save","#xb-assistant-delegate-save","#xb-assistant-logistics-save"].forEach(c=>{const b=e.querySelector(c);b&&Se(b,s,{disabled:d,className:b.hasAttribute("data-text-save")?"xb-assistant-text-button":"xb-assistant-icon-button"})}),["#xb-assistant-preset-select","#xb-assistant-logistics-preset-select","#xb-assistant-new-preset","#xb-assistant-rename-preset","#xb-assistant-pull-models","#xb-assistant-delegate-pull-models","#xb-assistant-logistics-pull-models"].forEach(c=>{e.querySelector(c)?.toggleAttribute("disabled",i)}),e.querySelector("#xb-assistant-delete-preset")?.toggleAttribute("disabled",i||!l);const r=e.querySelector("#xb-assistant-toast");r&&(r.textContent=o||String(a||"")),e.querySelector("[data-xb-agent-config-fields]")?.toggleAttribute("disabled",!!o)}function Ve(e={}){const{configSave:t={},runtimeText:s="",inlineToastText:a="",showInlineToast:i=!0,showAssistantPermissions:l=!0,showImageInput:n=!1,showDelegateSettings:o=!0,showLogisticsSettings:d=o,showWebSettings:r=!0,activePage:c="main",delegatePresetHint:b="DelegateRun 分身会使用这里的独立 API 配置；可以和主助手使用不同 Provider、Base URL、模型和 Tool 调用格式。",isBusy:p=!1,canDeletePreset:V=!0,configLoadError:F="",presetLayout:H="select"}=e,P=String(F||"").trim(),m=B(t),E=D(t),h=p||P||String(t?.status||"")==="saving"?"disabled":"",U=p||!V?"disabled":"",y=d&&c==="logistics"?"logistics":o&&c==="delegate"?"delegate":"main",q=y==="main",L=y==="delegate",W=l?`
            <label>
                <span>${v(re)}</span>
                <select id="xb-assistant-permission-mode"></select>
            </label>`:"",G=g=>n?`
            <label class="xb-assistant-checkbox-row">
                <span>${v(le.label)}</span>
                <span class="xb-assistant-checkbox-control">
                    <input id="${u(g)}-model-image-input" type="checkbox" />
                </span>
            </label>`:"",I=(g,Z="",J="")=>`
            ${fe(g,e.directProviderLabel,p)}
            ${ue(g)}
            ${Z}
            ${ye(g)}
            ${G(g)}
            ${J}
            <label>
                <span>Reasoning 模式</span>
                <select id="${u(g)}-reasoning-mode"></select>
                <small id="${u(g)}-reasoning-capability"></small>
            </label>
            <label id="${u(g)}-reasoning-effort-wrap">
                <span>思考强度</span>
                <select id="${u(g)}-reasoning-effort"></select>
            </label>
            <label id="${u(g)}-reasoning-budget-wrap">
                <span>思考 Token 预算</span>
                <input id="${u(g)}-reasoning-budget" type="number" step="1" inputmode="numeric" />
                <small>支持 -1 时表示由模型自动决定</small>
            </label>`,z=o?`
            <div class="xb-assistant-config-tabs" role="tablist" aria-label="API 配置分页">
                <button id="xb-assistant-config-tab-main" type="button" class="xb-assistant-config-tab ${q?"is-active":""}" data-config-page="main" role="tab" aria-selected="${q?"true":"false"}">主助手 API</button>
                <button id="xb-assistant-config-tab-delegate" type="button" class="xb-assistant-config-tab ${L?"is-active":""}" data-config-page="delegate" role="tab" aria-selected="${L?"true":"false"}">分身 API</button>
                ${d?`<button id="xb-assistant-config-tab-logistics" type="button" class="xb-assistant-config-tab ${y==="logistics"?"is-active":""}" data-config-page="logistics" role="tab" aria-selected="${y==="logistics"}">${ce}</button>`:""}
            </div>`:"",Y=o?`
            <div class="xb-assistant-config-page" data-config-page-panel="delegate" ${L?"":"hidden"}>
                <p class="xb-assistant-config-note">${v(b)}</p>
                <div class="xb-assistant-preset-row">
                    <select id="xb-assistant-delegate-preset-select" class="xb-assistant-preset-field" aria-label="已存预设"></select>
                    <div class="xb-assistant-preset-tools is-single" aria-label="分身 API 预设操作">
                        <button id="xb-assistant-delegate-save" type="button" class="xb-assistant-icon-button ${m.className}" title="${m.title}" aria-label="${m.title}" ${h}>${$(E)}</button>
                    </div>
                </div>
                ${I("delegate")}
            </div>`:"",K=d?`
            <div class="xb-assistant-config-page" data-config-page-panel="logistics" ${y==="logistics"?"":"hidden"}>
                <div class="xb-assistant-preset-row">
                    <select id="xb-assistant-logistics-preset-select" class="xb-assistant-preset-field" aria-label="已存预设"></select>
                    <button id="xb-assistant-logistics-save" type="button" data-text-save class="xb-assistant-text-button ${m.className}" ${h}>${m.title}</button>
                </div>
                ${I("logistics")}
            </div>`:"",X=H==="list"?he({isBusy:p,saveButton:m,saveIcon:E,saveDisabled:h}):`<div class="xb-assistant-preset-row">
                <select id="xb-assistant-preset-select" class="xb-assistant-preset-field" aria-label="已存预设"></select>
                <input id="xb-assistant-preset-name" type="hidden" />
                <div class="xb-assistant-preset-tools" aria-label="API 预设操作">
                    <button id="xb-assistant-new-preset" type="button" class="xb-assistant-icon-button" title="新增预设" aria-label="新增预设" ${p?"disabled":""}>${$("add")}</button>
                    <button id="xb-assistant-rename-preset" type="button" class="xb-assistant-icon-button" title="重命名预设" aria-label="重命名预设" ${p?"disabled":""}>${$("rename")}</button>
                    <button id="xb-assistant-save" type="button" class="xb-assistant-icon-button ${m.className}" title="${m.title}" aria-label="${m.title}" ${h}>${$(E)}</button>
                    <button id="xb-assistant-delete-preset" type="button" class="xb-assistant-icon-button" title="删除预设" aria-label="删除预设" ${U}>${$("delete")}</button>
                </div>
            </div>`;return`
        <section class="xb-assistant-config">
            <fieldset class="xb-assistant-config-fields" data-xb-agent-config-fields ${P?"disabled":""}>
            ${z}
            <div class="xb-assistant-config-page" data-config-page-panel="main" ${q?"":"hidden"}>
            ${X}
            ${I("main",r?de():"",W)}
            </div>
            ${Y}
            ${K}
            <div class="xb-assistant-runtime" id="xb-assistant-runtime">${v(s)}</div>
            </fieldset>
            ${i?`<div class="xb-assistant-toast xb-assistant-toast-inline" id="xb-assistant-toast" aria-live="polite">${v(P||a)}</div>`:""}
        </section>
    `}export{Ee as C,Pe as S,u as _,xe as a,Ie as b,De as c,_e as d,Re as f,Ne as g,Te as h,$ as i,je as l,Oe as m,pe as n,Be as o,Ce as p,Ve as r,Se as s,ge as t,be as u,qe as v,Me as x,Le as y};
