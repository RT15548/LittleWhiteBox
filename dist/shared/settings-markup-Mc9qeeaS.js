import{r as P}from"./constants-RJ4jNr01.js";import{n as k,s as _,t as M}from"./settings-CN8mGin1.js";import{S as I,a as q,i as N,n as v,o as R,t as V,x as O,y as j}from"./vertex-config-1ty2Chil.js";import{A as D,O as B,_ as W,t as $,v as F}from"./models-JDGOzkCu.js";import{a as H,o as U,r as C}from"./provider-resolution-bStCLBD5.js";import{t as w}from"./installation-BLy5Dyn5.js";function G(){return`<link rel="stylesheet" href="/${encodeURI(P)}/modules/agent-core/ui/web-settings.css">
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
        <button id="xb-assistant-exa-install-guide" class="xb-web-guide-button" type="button" aria-haspopup="dialog">${w.open}</button>
    </div>
    <dialog id="xb-assistant-exa-install-dialog" class="xb-web-install-dialog" aria-labelledby="xb-assistant-exa-install-title">
        <header><h3 id="xb-assistant-exa-install-title">${w.title}</h3>
            <button type="button" id="xb-assistant-exa-install-close" class="xb-web-guide-button" autofocus>${w.close}</button></header>
        <ol id="xb-assistant-exa-install-steps"></ol>
    </dialog></div>`}function be(e){const t=e.querySelector("#xb-assistant-exa-install-dialog");if(!t)return;const s=t.ownerDocument;e.querySelector("#xb-assistant-exa-install-steps").replaceChildren(...w.steps.map(a=>{const n=s.createElement("li");if(n.textContent=a.text,a.code){const l=s.createElement("code");l.textContent=a.code,n.append(l)}return n})),e.querySelector("#xb-assistant-exa-install-guide").addEventListener("click",()=>t.showModal()),e.querySelector("#xb-assistant-exa-install-close").addEventListener("click",()=>t.close())}function me(e,t,s){const a=_(s,t),n=e.querySelector("#xb-assistant-web-provider");n&&(n.value=a.webProvider);const l=e.querySelector("#xb-assistant-exa-backend-note");l&&(l.hidden=a.webProvider!=="exa");const i=e.querySelector("#xb-assistant-exa-install-dialog");a.webProvider!=="exa"&&i?.open&&i.close();for(const{id:r}of M){const c=e.querySelector(`#xb-assistant-${r}-key-wrap`),d=e.querySelector(`#xb-assistant-${r}-api-key`);c&&(c.style.display=a.webProvider===r?"":"none"),d&&(d.value=a[`${r}ApiKey`])}}var p=e=>e==="main"?"xb-assistant":`xb-assistant-${e}`;function ve(e,t,s="main"){const a=e.querySelector(`#${p(s)}-base-url-hint`);a&&(a.hidden=t!=="google"&&t!=="google-vertex")}function xe(e,t,s,a="main"){const n=p(a),l=e.querySelector(`#${n}-model-list-auth-wrap`),i=e.querySelector(`#${n}-model-list-auth`);if(l&&(l.style.display=D(t)?"":"none"),!i)return;const r=B(t),c=r.some(d=>d.value===s)?r:[...r,{value:s,label:s}];i.replaceChildren(...c.map(d=>{const o=i.ownerDocument.createElement("option");return o.value=d.value,o.textContent=d.label,o})),i.value=s}var h=Object.freeze({title:"采样参数",temperature:"温度",defaults:"使用接口默认",enable:"启用",enabled:"已启用",disabled:"未启用"}),T=[{key:"temperature",label:h.temperature,min:0,max:2,step:.05,value:1},...j];function z(e="main"){const t=p(e);return`${e==="main"?`<link rel="stylesheet" href="/${encodeURI(P)}/modules/agent-core/ui/sampling-settings.css">`:""}
    <details class="xb-sampling" data-sampling-scope="${e}">
        <summary><span class="xb-sampling-title">${h.title}</span><span class="xb-sampling-summary"></span><span class="xb-sampling-chevron" aria-hidden="true">⌄</span></summary>
        <div class="xb-sampling-fields">${T.map(s=>{const a=`${t}-${s.key}`,n=s.key==="temperature"?`${t}-send-temperature`:`${a}-enabled`;return`<div class="xb-sampling-row" data-sampling-key="${s.key}">
                <label class="xb-sampling-name" for="${a}">${s.label}</label>
                <input id="${a}" type="number" min="${s.min}" ${s.max===void 0?"":`max="${s.max}"`} step="${s.step===1?1:"any"}" inputmode="${s.step===1?"numeric":"decimal"}" required>
                <label class="xb-sampling-toggle" title="${h.enable}${s.label}"><input id="${n}" type="checkbox" role="switch" aria-label="${h.enable}${s.label}"><span aria-hidden="true"></span></label>
            </div>`}).join("")}</div>
    </details>`}function ge(e,t,s,a="main"){const n=p(a),l=O(s);for(const i of I(t)){const r=e.querySelector(`#${n}-${i.key}`),c=e.querySelector(`#${n}-${i.key}-enabled`);if(!r||!c)continue;const d=r.value!==""&&r.validity?.valid!==!1?Number(r.value):l[i.key]?.value??i.value;!Object.hasOwn(l,i.key)&&!c.checked&&d===i.value||(l[i.key]={enabled:c.checked,value:d})}return l}function A(e){const t=[];for(const s of e.querySelectorAll("[data-sampling-key]")){if(s.hidden)continue;const a=s.querySelector('input[type="checkbox"]'),n=s.querySelector('input[type="number"]');n.disabled=!a.checked,s.dataset.enabled=String(a.checked),s.querySelector(".xb-sampling-toggle").title=a.checked?h.enabled:h.disabled,a.checked&&t.push(`${s.querySelector(".xb-sampling-name").textContent} ${n.value}`)}e.querySelector(".xb-sampling-summary").textContent=t.join(" · ")||h.defaults}function ye(e,{provider:t,temperature:s,sendTemperature:a,sampling:n},l="main"){const i=e.querySelector(`[data-sampling-scope="${l}"]`);if(!i)return;const r=new Set(t==="google-vertex"?[]:["temperature",...I(t).map(d=>d.key)]);i.hidden=!r.size;const c=O(n);for(const d of T){const o=i.querySelector(`[data-sampling-key="${d.key}"]`);o.hidden=!r.has(d.key);const u=d.key==="temperature",b=o.querySelector('input[type="number"]');b.value=String(u?s??d.value:c[d.key]?.value??d.value),o.querySelector('input[type="checkbox"]').checked=u?a!==!1:c[d.key]?.enabled===!0,b.disabled=o.hidden||!o.querySelector('input[type="checkbox"]').checked}A(i)}function fe(e,t,s){for(const a of e.querySelectorAll(`[data-sampling-scope="${s}"]`))a.addEventListener("input",()=>{A(a),t()}),a.addEventListener("change",()=>{A(a),t()})}function $e(e){for(const t of e.querySelectorAll('.xb-sampling input[type="number"]'))if(!t.disabled&&t.validity?.valid===!1)return t.closest("details").open=!0,t.reportValidity(),!1;return!0}var f=new WeakMap;function Y(e="main"){const t=p(e);return`<div id="${t}-vertex" style="display:none">
        <label><span>${v.auth}</span><select id="${t}-vertex-authMode">${V.map(s=>`<option value="${s.value}">${s.label}</option>`).join("")}</select></label>
        <label data-vertex-standard><span>${v.account}</span><input id="${t}-vertex-serviceAccountJson" type="password" autocomplete="off" spellcheck="false" /></label>
        <label data-vertex-standard><span>${v.chooseFile}</span><input id="${t}-vertex-file" type="file" accept=".json,application/json" aria-describedby="${t}-vertex-import" /></label>
        <div id="${t}-vertex-import" class="xb-assistant-inline-status" role="status" hidden></div>
        <label data-vertex-standard><span>${v.project}</span><input id="${t}-vertex-projectId" type="text" placeholder="${v.projectPlaceholder}" spellcheck="false" /></label>
        <label data-vertex-standard><span>${v.location}</span><input id="${t}-vertex-location" type="text" spellcheck="false" /></label>
        <label><span>${v.streamArguments}</span><select id="${t}-vertex-streamFunctionCallArguments"><option value="true">${v.streamOn}</option><option value="false">${v.streamOff}</option></select></label>
    </div>`}function he(e,t,s="main"){const a=q(t),n=p(s);return q(Object.fromEntries(Object.entries(a).map(([l,i])=>[l,l==="streamFunctionCallArguments"?(e.querySelector(`#${n}-vertex-${l}`)?.value??String(i))!=="false":e.querySelector(`#${n}-vertex-${l}`)?.value??i])))}function x(e,t="",s="error"){const a=e.querySelector('[role="status"]');a.textContent=t,a.hidden=!t;for(const n of["loading","success","error"])a.classList.toggle(`is-${n}`,!!t&&s===n)}function J(e){return f.has(e)}function Se(e,t="main",s){const a=e.querySelector(`#${p(t)}-vertex`);return J(s??a)?(a.querySelector('[role="status"]').scrollIntoView?.({block:"nearest"}),!0):!1}function ke(e,t="main"){const s=e.querySelector(`#${p(t)}-vertex`);s?.querySelector('[role="status"].is-success')&&x(s)}function we(e,t,s,a="main",n){const l=p(a),i=q(s),r=t===N,c=e.querySelector(`#${l}-vertex`);if(c){const u=f.get(n);u&&r&&i.authMode==="service-account"?(u.section=c,x(c,v.reading,"loading")):(f.delete(n??c),x(c)),c.style.display=r?"contents":"none";for(const[b,m]of Object.entries(i)){const y=e.querySelector(`#${l}-vertex-${b}`);y&&(y.value=m)}for(const b of c.querySelectorAll("[data-vertex-standard]"))b.style.display=i.authMode==="service-account"?"":"none"}const d=e.querySelector(`#${l}-base-url`)?.closest("label");d&&(d.style.display=r&&i.authMode!=="relay"?"none":"");const o=e.querySelector(`#${l}-api-key`)?.closest("label");o&&(o.style.display=r&&i.authMode==="service-account"?"none":"")}function qe(e,t,{scope:s="main",onImportStart:a,getOwner:n}={}){const l=p(s),i=e.querySelector(`#${l}-vertex`);e.querySelector(`#${l}-vertex-serviceAccountJson`).addEventListener("input",()=>{f.delete(n?.()??i),x(i)});for(const r of Object.keys(q())){const c=["authMode","streamFunctionCallArguments"].includes(r)?"change":"input";e.querySelector(`#${l}-vertex-${r}`).addEventListener(c,()=>t(r))}e.querySelector(`#${l}-vertex-file`).addEventListener("change",async r=>{const c=r.currentTarget,d=c.files?.[0];if(!d)return;c.value="";const o=n?.()??i,u={section:i};f.set(o,u),x(i,v.reading,"loading"),a?.();let b;try{b=await d.text()}catch{b=null}if(f.get(o)!==u)return;f.delete(o);const m=u.section;if(!m.isConnected)return;if(b===null)return x(m,v.readFailed);try{R(b)}catch(E){x(m,E.message);return}const y=m.querySelector(`#${l}-vertex-serviceAccountJson`);y.value=b,y.dispatchEvent(new m.ownerDocument.defaultView.Event("input",{bubbles:!0})),x(m,v.imported,"success")})}function g(e=""){return String(e||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}var K="协议",X=[64e3,128e3,256e3,512e3,1e6];function Ee(e){const t=e.querySelector("#xb-assistant-context-window").value;for(const s of e.querySelectorAll("[data-window-size]"))s.setAttribute("aria-pressed",String(t===s.dataset.windowSize))}function Me(e,t){e("service-footer").hidden=!!t.editing||!t.edited;const{models:s}=t.service,a=e("service-models"),n=a.ownerDocument;e("model-count").textContent=s.length?"已添加模型 · "+s.length:$.empty,e("undo-model").hidden=!t.removed,a.replaceChildren(...s.map(l=>{const i=n.createElement("div"),r=l.displayName||l.model,c=n.createElement("button");c.type="button",c.dataset.editModel=l.id,c.setAttribute("aria-label","编辑 "+r);const d=n.createElement("span");if(d.textContent=r,l.displayName){const b=n.createElement("small");b.textContent=l.model,d.append(b)}const o=n.createElement("span");o.textContent="编辑",c.append(d,o);const u=n.createElement("button");return u.type="button",u.dataset.deleteModel=l.id,u.title="删除 "+r,u.setAttribute("aria-label",u.title),u.innerHTML=L("delete"),i.append(c,u),i}))}function Z(e){return e%1e6===0?e/1e6+"M":e%1e3===0?e/1e3+"K":String(e)}function Q(e="前端直连"){return[{label:e,options:C.filter(t=>!t.directProvider)},{label:"酒馆后端",options:C.filter(t=>t.directProvider)}]}function Ae(e){if(!e)return;const t=H(e.value),s=`${e.id}-hint`;let a=e.nextElementSibling?.id===s?e.nextElementSibling:null;if(!t){a?.remove(),e.removeAttribute("aria-describedby");return}a||(a=e.ownerDocument.createElement("small"),a.id=s,e.after(a),e.setAttribute("aria-describedby",s)),a.textContent=`酒馆后端的兼容性因版本而异。遇到 400 错误时，可试试直连「${U(t)}」。`}function ee(e,t){const s=`${p(e)}-provider`,a=Q(t).map(({label:n,options:l})=>`<optgroup label="${g(n)}">${l.map(i=>`<option value="${g(i.value)}">${g(i.label)}</option>`).join("")}</optgroup>`).join("");return`<label>
        <span>${K}</span>
        <select id="${s}">${a}</select>
    </label>`}function te(e="main"){const t=p(e);return`<label id="${t}-model-list-auth-wrap" style="display: none">
        <span>获取列表时的验证方式</span>
        <select id="${t}-model-list-auth"></select>
    </label>`}function se(e="main"){const t=p(e);return`<label>
        <span>Base URL</span>
        <input id="${t}-base-url" type="text" aria-describedby="${t}-base-url-hint" />
        <small id="${t}-base-url-hint" hidden>填写服务地址，不要在末尾加 /v1；系统默认使用 /v1beta。</small>
    </label>`}function ae(e){const t=p(e);return`<label id="${t}-tool-mode-wrap"><span>Tool 调用格式</span><select id="${t}-tool-mode"></select></label>`}function L(e){return`<svg viewBox="0 0 24 24" aria-hidden="true">${{add:'<path d="M12 5v14" /><path d="M5 12h14" />',rename:'<path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />',save:'<path d="M5 21h14a1 1 0 0 0 1-1V7.5L16.5 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1Z" /><path d="M8 21v-7h8v7" /><path d="M8 4v5h7" />',saving:'<path class="xb-assistant-save-spinner" d="M12 3a9 9 0 1 1-8.2 5.3" />',success:'<path d="M20 6 9 17l-5-5" />',error:'<path d="M18 6 6 18" /><path d="M6 6l12 12" />',delete:'<path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6" /><path d="M10 11v6" /><path d="M14 11v6" />'}[e]||""}</svg>`}function ne(e={}){const t=String(e?.status||"idle");return t==="saving"?"saving":t==="success"?"success":t==="error"?"error":"save"}function ie(e={}){const t=String(e?.status||"idle");return t==="saving"?{className:"xb-assistant-save-button is-saving",title:"正在保存配置"}:t==="success"?{className:"xb-assistant-save-button is-success",title:"配置已保存"}:t==="error"?{className:"xb-assistant-save-button is-error",title:g(e?.error||"保存失败")}:{className:"xb-assistant-save-button",title:"保存配置"}}function le(e,t,{className:s="xb-assistant-icon-button",disabled:a=!1}={}){const n=ie(t);e.className=`${s} ${n.className}`,e.title=n.title,e.setAttribute("aria-label",n.title),e.setAttribute("aria-busy",String(t?.status==="saving")),e.toggleAttribute("disabled",a||t?.status==="saving"),e.innerHTML=L(ne(t))}function Pe(e,t={}){if(!e?.querySelector)return;const{configSave:s={},inlineToastText:a="",isBusy:n=!1,configLoadError:l=""}=t,i=String(l||"").trim(),r=n||!!i||String(s?.status||"")==="saving",c=e.querySelector("[data-xb-agent-config-fields]"),d=c?.dataset.saveTarget,o=e.querySelector("#xb-assistant-save");o&&le(o,d==="service"&&s.status!=="success"?s:{},{disabled:r});const u=e.querySelector("#xb-assistant-save-web");if(u){const m=d==="web"?s.status:"idle";u.textContent=m==="saving"?$.savingWeb:m==="success"?$.savedWeb:$.saveWeb}const b=e.querySelector("#xb-assistant-toast");b&&(b.textContent=i||String(a||"")),c?.toggleAttribute("disabled",r)}function Le(e={}){const{executionScope:t,showInlineToast:s=!0,showAssistantPermissions:a=!1,showWebSettings:n=!0,configSave:l={},configLoadError:i="",inlineToastText:r="",isBusy:c=!1}=e,d=e.scopes??[t||"main"],o="main",u=p(o),b=String(i||"").trim(),m=b||c||l.status==="saving"?"disabled":"",y=a?`
            <label>
                <span>${g(F)}</span>
                <select id="xb-assistant-permission-mode"></select>
            </label>`:"",E=`
            <label class="xb-assistant-checkbox-row">
                <span>${g(W.label)}</span>
                <span class="xb-assistant-checkbox-control">
                    <input id="${p(o)}-model-image-input" type="checkbox" />
                </span>
            </label>`;return`<section class="xb-assistant-config">
        <link rel="stylesheet" href="/${encodeURI(P)}/modules/agent-core/ui/model-services.css">
        <fieldset class="xb-assistant-config-fields" data-xb-agent-config-fields ${m}>
        <div class="xb-model-services">
            ${d.map(S=>`<div class="xb-model-line"><span>${$[S]||$.execution}</span><button type="button" data-model-scope="${g(S)}"></button></div>`).join("")}
            <details data-services>
                <summary>模型服务</summary>
                <div class="xb-assistant-config-page" data-config-page-panel="main">
                    <div id="xb-assistant-service-overview" class="xb-service-grid">
                        <div class="xb-service-actions">
                            <select id="xb-assistant-service" aria-label="供应商"></select>
                            <button type="button" id="xb-assistant-add-service">新增供应商</button>
                        </div>
                        <details id="xb-assistant-connection">
                            <summary><span id="xb-assistant-connection-label"></span><span>连接设置</span></summary>
                            <div class="xb-service-grid">
                                <label><span>供应商名称</span><input id="xb-assistant-service-name" aria-describedby="xb-assistant-service-name-error" autocomplete="off" /></label>
                                <small id="xb-assistant-service-name-error" role="alert" hidden></small>
                                ${ee(o,e.directProviderLabel)}
                                ${se(o)}
                                <label>
                                    <span>API Key</span>
                                    <div class="xb-assistant-inline-input">
                                        <input id="${u}-api-key" type="password" />
                                        <button id="${u}-toggle-key" type="button" class="secondary ghost">显示</button>
                                    </div>
                                </label>
                                ${Y(o)}
                                ${te(o)}
                                <button type="button" id="xb-assistant-delete-service">删除供应商</button>
                            </div>
                        </details>
                        <div class="xb-service-actions xb-model-add-actions">
                            <button type="button" id="xb-assistant-pull-models">获取模型列表</button>
                            <button type="button" id="xb-assistant-add-model">手动添加模型</button>
                        </div>
                        <strong id="xb-assistant-model-count"></strong>
                        <div id="xb-assistant-service-models"></div>
                    </div>
                    <div id="xb-assistant-model-editor" class="xb-service-grid" hidden>
                        <div class="xb-model-list-head">
                            <strong id="xb-assistant-editor-title"></strong>
                            <button type="button" id="xb-assistant-cancel-model">取消</button>
                        </div>
                        <label><span>模型 ID</span><input id="xb-assistant-model" aria-describedby="xb-assistant-model-error" autocomplete="off" /></label>
                        <small id="xb-assistant-model-error" role="alert" hidden></small>
                        <label><span>显示名称</span><input id="xb-assistant-display-name" placeholder="默认使用模型 ID" /></label>
                        <div class="xb-service-grid" id="xb-assistant-model-options">
                            <label><span>上下文窗口（Token）</span><input id="xb-assistant-context-window" type="number" min="1" step="1" inputmode="numeric" required /></label>
                            <div class="xb-window-sizes">${X.map(S=>`<button type="button" data-window-size="${S}">${Z(S)}</button>`).join("")}</div>
                            <label>
                                <span>最大输出 Token</span>
                                <input id="${u}-max-tokens" type="number" min="1" step="1" inputmode="numeric" required />
                            </label>
                            ${E}
                            ${ae(o)}
                            <label id="${p(o)}-responses-instruction-role-wrap" style="display: none">
                                <span>系统提示词角色</span>
                                <select id="${p(o)}-responses-instruction-role"></select>
                                <small>如果中转不支持 developer，请选 system。</small>
                            </label>
                            <label>
                                <span id="${p(o)}-reasoning-label"></span>
                                <select id="${p(o)}-reasoning-mode"></select>
                                <small id="${p(o)}-reasoning-capability"></small>
                            </label>
                            <label id="${p(o)}-reasoning-budget-wrap">
                                <span>思考 Token 预算</span>
                                <input id="${p(o)}-reasoning-budget" type="number" step="1" inputmode="numeric" />
                                <small>支持 -1 时表示由模型自动决定</small>
                            </label>
                            ${z(o)}
                        </div>
                        <div class="xb-model-footer"><button type="button" id="xb-assistant-apply-model"></button></div>
                    </div>
                    <div id="xb-assistant-service-footer" class="xb-model-footer">
                        <button type="button" id="xb-assistant-undo-model" hidden>撤销删除</button>
                        <button type="button" id="xb-assistant-save" class="xb-assistant-icon-button xb-assistant-save-button" aria-label="保存配置" title="保存配置">${L("save")}</button>
                    </div>
                </div>
            </details>
            ${n?`<details data-web-services><summary>联网服务</summary>
                ${G()}
                <button type="button" id="xb-assistant-save-web">${$.saveWeb}</button>
            </details>`:""}
            ${y}
        </div>
            </fieldset>
            ${s?`<div class="xb-assistant-toast xb-assistant-toast-inline" id="xb-assistant-toast" aria-live="polite">${g(b||r)}</div>`:""}
        </section>
    `}export{be as C,xe as S,ge as _,le as a,p as b,Ee as c,ke as d,Se as f,fe as g,we as h,Pe as i,qe as l,he as m,L as n,Ae as o,J as p,Q as r,Me as s,Le as t,Y as u,ye as v,me as w,ve as x,$e as y};
