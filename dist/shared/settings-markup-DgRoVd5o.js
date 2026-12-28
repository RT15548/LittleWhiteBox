import{r as L}from"./constants-RJ4jNr01.js";import{i as N,n as S,s as R,t as k}from"./settings-DrQnNfNL.js";import{S as I,a as E,i as V,n as x,o as F,t as W,x as O,y as B}from"./vertex-config-1ty2Chil.js";import{j as D,k as K,t as v,v as H,y as U}from"./models-DvXwpOzN.js";import{a as G,o as z,r as C}from"./provider-resolution-CIFBWAiy.js";import{t as w}from"./installation-BLy5Dyn5.js";var b=e=>e==="main"?"xb-assistant":`xb-assistant-${e}`,M={show:"显示",hide:"隐藏"};function T(e=""){const t=e?e+"-":"";return`<div class="xb-assistant-inline-input">
        <input id="xb-assistant-${t}api-key" type="password" autocomplete="off" />
        <button id="xb-assistant-toggle-${t}key" type="button" class="secondary ghost">${M.show}</button>
    </div>`}function q(e,t){e.type=t?"text":"password",e.nextElementSibling.textContent=t?M.hide:M.show}function Y(e){e.nextElementSibling.addEventListener("click",()=>q(e,e.type==="password")),e.parentElement.addEventListener("focusout",t=>{e.parentElement.contains(t.relatedTarget)||q(e,!1)})}function J(e,t){e.value!==t&&(q(e,!1),e.value=t)}function Ee(e,t,s="main"){const n=e.querySelector(`#${b(s)}-base-url-hint`);n&&(n.hidden=t!=="google"&&t!=="google-vertex")}function Me(e,t,s,n="main"){const i=b(n),r=e.querySelector(`#${i}-model-list-auth-wrap`),a=e.querySelector(`#${i}-model-list-auth`);if(r&&(r.style.display=D(t)?"":"none"),!a)return;const o=K(t),c=o.some(l=>l.value===s)?o:[...o,{value:s,label:s}];a.replaceChildren(...c.map(l=>{const d=a.ownerDocument.createElement("option");return d.value=l.value,d.textContent=l.label,d})),a.value=s}function X(){return`<link rel="stylesheet" href="/${encodeURI(L)}/modules/agent-core/ui/web-settings.css">
    <div class="xb-assistant-web-settings"><label><span>${S.provider}</span>
        <select id="xb-assistant-web-provider">${k.map(({id:e,label:t})=>`<option value="${e}">${t}</option>`).join("")}</select>
    </label>${k.map(({id:e,label:t})=>`<label id="xb-assistant-${e}-key-wrap">
        <span>${t} ${S.key}</span>
        ${T(e)}
    </label>`).join("")}<div id="xb-assistant-exa-backend-note" class="xb-web-backend-note" hidden>
        <small>${S.exaBackend}</small>
        <button id="xb-assistant-exa-install-guide" class="xb-web-guide-button" type="button" aria-haspopup="dialog">${w.open}</button>
    </div>
    <dialog id="xb-assistant-exa-install-dialog" class="xb-web-install-dialog" aria-labelledby="xb-assistant-exa-install-title">
        <header><h3 id="xb-assistant-exa-install-title">${w.title}</h3>
            <button type="button" id="xb-assistant-exa-install-close" class="xb-web-guide-button" autofocus>${w.close}</button></header>
        <ol id="xb-assistant-exa-install-steps"></ol>
    </dialog></div>
    <button type="button" id="xb-assistant-save-web">${v.saveWeb}</button>`}function qe(e,{getSaved:t,getDraft:s,isPending:n,onEdit:i,save:r}){const a=e.querySelector("[data-web-services]");if(!a)return;const o=l=>a.querySelector("#xb-assistant-"+l);Z(a),a.matches("details")&&a.addEventListener("toggle",()=>{t()&&(s().webOpen=a.open)});function c(l,d){const p=s();d===t()[l]&&!n(l)?delete p.webChanges[l]:p.webChanges[l]=d,p.webOpen=!0,i()}o("web-provider").addEventListener("change",()=>{c("webProvider",o("web-provider").value),Q(a,t(),s().webChanges)});for(const{id:l}of k)o(l+"-api-key").addEventListener("input",d=>c(l+"ApiKey",N(d.target.value))),Y(o(l+"-api-key"));o("save-web").addEventListener("click",()=>r({...s().webChanges}))}function Z(e){const t=e.querySelector("#xb-assistant-exa-install-dialog");if(!t)return;const s=t.ownerDocument;e.querySelector("#xb-assistant-exa-install-steps").replaceChildren(...w.steps.map(n=>{const i=s.createElement("li");if(i.textContent=n.text,n.code){const r=s.createElement("code");r.textContent=n.code,i.append(r)}return i})),e.querySelector("#xb-assistant-exa-install-guide").addEventListener("click",()=>t.showModal()),e.querySelector("#xb-assistant-exa-install-close").addEventListener("click",()=>t.close())}function Q(e,t,s){const n=R(s,t),i=e.querySelector("#xb-assistant-web-provider");i&&(i.value=n.webProvider);const r=e.querySelector("#xb-assistant-exa-backend-note");r&&(r.hidden=n.webProvider!=="exa");const a=e.querySelector("#xb-assistant-exa-install-dialog");n.webProvider!=="exa"&&a?.open&&a.close();for(const{id:o}of k){const c=e.querySelector(`#xb-assistant-${o}-key-wrap`),l=e.querySelector(`#xb-assistant-${o}-api-key`);c&&(c.style.display=n.webProvider===o?"":"none"),l&&J(l,n[`${o}ApiKey`])}}var $=Object.freeze({title:"采样参数",temperature:"温度",defaults:"使用接口默认",enable:"启用",enabled:"已启用",disabled:"未启用"}),_=[{key:"temperature",label:$.temperature,min:0,max:2,step:.05,value:1},...B];function ee(e="main"){const t=b(e);return`${e==="main"?`<link rel="stylesheet" href="/${encodeURI(L)}/modules/agent-core/ui/sampling-settings.css">`:""}
    <details class="xb-sampling" data-sampling-scope="${e}">
        <summary><span class="xb-sampling-title">${$.title}</span><span class="xb-sampling-summary"></span><span class="xb-sampling-chevron" aria-hidden="true">⌄</span></summary>
        <div class="xb-sampling-fields">${_.map(s=>{const n=`${t}-${s.key}`,i=s.key==="temperature"?`${t}-send-temperature`:`${n}-enabled`;return`<div class="xb-sampling-row" data-sampling-key="${s.key}">
                <label class="xb-sampling-name" for="${n}">${s.label}</label>
                <input id="${n}" type="number" min="${s.min}" ${s.max===void 0?"":`max="${s.max}"`} step="${s.step===1?1:"any"}" inputmode="${s.step===1?"numeric":"decimal"}" required>
                <label class="xb-sampling-toggle" title="${$.enable}${s.label}"><input id="${i}" type="checkbox" role="switch" aria-label="${$.enable}${s.label}"><span aria-hidden="true"></span></label>
            </div>`}).join("")}</div>
    </details>`}function Ae(e,t,s,n="main"){const i=b(n),r=O(s);for(const a of I(t)){const o=e.querySelector(`#${i}-${a.key}`),c=e.querySelector(`#${i}-${a.key}-enabled`);if(!o||!c)continue;const l=o.value!==""&&o.validity?.valid!==!1?Number(o.value):r[a.key]?.value??a.value;!Object.hasOwn(r,a.key)&&!c.checked&&l===a.value||(r[a.key]={enabled:c.checked,value:l})}return r}function A(e){const t=[];for(const s of e.querySelectorAll("[data-sampling-key]")){if(s.hidden)continue;const n=s.querySelector('input[type="checkbox"]'),i=s.querySelector('input[type="number"]');i.disabled=!n.checked,s.dataset.enabled=String(n.checked),s.querySelector(".xb-sampling-toggle").title=n.checked?$.enabled:$.disabled,n.checked&&t.push(`${s.querySelector(".xb-sampling-name").textContent} ${i.value}`)}e.querySelector(".xb-sampling-summary").textContent=t.join(" · ")||$.defaults}function Le(e,{provider:t,temperature:s,sendTemperature:n,sampling:i},r="main"){const a=e.querySelector(`[data-sampling-scope="${r}"]`);if(!a)return;const o=new Set(t==="google-vertex"?[]:["temperature",...I(t).map(l=>l.key)]);a.hidden=!o.size;const c=O(i);for(const l of _){const d=a.querySelector(`[data-sampling-key="${l.key}"]`);d.hidden=!o.has(l.key);const p=l.key==="temperature",u=d.querySelector('input[type="number"]');u.value=String(p?s??l.value:c[l.key]?.value??l.value),d.querySelector('input[type="checkbox"]').checked=p?n!==!1:c[l.key]?.enabled===!0,u.disabled=d.hidden||!d.querySelector('input[type="checkbox"]').checked}A(a)}function Pe(e,t,s){for(const n of e.querySelectorAll(`[data-sampling-scope="${s}"]`))n.addEventListener("input",()=>{A(n),t()}),n.addEventListener("change",()=>{A(n),t()})}function Ce(e){for(const t of e.querySelectorAll('.xb-sampling input[type="number"]'))if(!t.disabled&&t.validity?.valid===!1)return t.closest("details").open=!0,t.reportValidity(),!1;return!0}var g=new WeakMap;function te(e="main"){const t=b(e);return`<div id="${t}-vertex" style="display:none">
        <label><span>${x.auth}</span><select id="${t}-vertex-authMode">${W.map(s=>`<option value="${s.value}">${s.label}</option>`).join("")}</select></label>
        <label data-vertex-standard><span>${x.account}</span><input id="${t}-vertex-serviceAccountJson" type="password" autocomplete="off" spellcheck="false" /></label>
        <label data-vertex-standard><span>${x.chooseFile}</span><input id="${t}-vertex-file" type="file" accept=".json,application/json" aria-describedby="${t}-vertex-import" /></label>
        <div id="${t}-vertex-import" class="xb-assistant-inline-status" role="status" hidden></div>
        <label data-vertex-standard><span>${x.project}</span><input id="${t}-vertex-projectId" type="text" placeholder="${x.projectPlaceholder}" spellcheck="false" /></label>
        <label data-vertex-standard><span>${x.location}</span><input id="${t}-vertex-location" type="text" spellcheck="false" /></label>
        <label><span>${x.streamArguments}</span><select id="${t}-vertex-streamFunctionCallArguments"><option value="true">${x.streamOn}</option><option value="false">${x.streamOff}</option></select></label>
    </div>`}function Ie(e,t,s="main"){const n=E(t),i=b(s);return E(Object.fromEntries(Object.entries(n).map(([r,a])=>[r,r==="streamFunctionCallArguments"?(e.querySelector(`#${i}-vertex-${r}`)?.value??String(a))!=="false":e.querySelector(`#${i}-vertex-${r}`)?.value??a])))}function f(e,t="",s="error"){const n=e.querySelector('[role="status"]');n.textContent=t,n.hidden=!t;for(const i of["loading","success","error"])n.classList.toggle(`is-${i}`,!!t&&s===i)}function se(e){return g.has(e)}function Oe(e,t="main",s){const n=e.querySelector(`#${b(t)}-vertex`);return se(s??n)?(n.querySelector('[role="status"]').scrollIntoView?.({block:"nearest"}),!0):!1}function Te(e,t="main"){const s=e.querySelector(`#${b(t)}-vertex`);s?.querySelector('[role="status"].is-success')&&f(s)}function _e(e,t,s,n="main",i){const r=b(n),a=E(s),o=t===V,c=e.querySelector(`#${r}-vertex`);if(c){const p=g.get(i);p&&o&&a.authMode==="service-account"?(p.section=c,f(c,x.reading,"loading")):(g.delete(i??c),f(c)),c.style.display=o?"contents":"none";for(const[u,m]of Object.entries(a)){const h=e.querySelector(`#${r}-vertex-${u}`);h&&(h.value=m)}for(const u of c.querySelectorAll("[data-vertex-standard]"))u.style.display=a.authMode==="service-account"?"":"none"}const l=e.querySelector(`#${r}-base-url`)?.closest("label");l&&(l.style.display=o&&a.authMode!=="relay"?"none":"");const d=e.querySelector(`#${r}-api-key`)?.closest("label");d&&(d.style.display=o&&a.authMode==="service-account"?"none":"")}function je(e,t,{scope:s="main",onImportStart:n,getOwner:i}={}){const r=b(s),a=e.querySelector(`#${r}-vertex`);e.querySelector(`#${r}-vertex-serviceAccountJson`).addEventListener("input",()=>{g.delete(i?.()??a),f(a)});for(const o of Object.keys(E())){const c=["authMode","streamFunctionCallArguments"].includes(o)?"change":"input";e.querySelector(`#${r}-vertex-${o}`).addEventListener(c,()=>t(o))}e.querySelector(`#${r}-vertex-file`).addEventListener("change",async o=>{const c=o.currentTarget,l=c.files?.[0];if(!l)return;c.value="";const d=i?.()??a,p={section:a};g.set(d,p),f(a,x.reading,"loading"),n?.();let u;try{u=await l.text()}catch{u=null}if(g.get(d)!==p)return;g.delete(d);const m=p.section;if(!m.isConnected)return;if(u===null)return f(m,x.readFailed);try{F(u)}catch(j){f(m,j.message);return}const h=m.querySelector(`#${r}-vertex-serviceAccountJson`);h.value=u,h.dispatchEvent(new m.ownerDocument.defaultView.Event("input",{bubbles:!0})),f(m,x.imported,"success")})}function y(e=""){return String(e||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}var ne="协议",ae=[64e3,128e3,256e3,512e3,1e6];function Ne(e){const t=e.querySelector("#xb-assistant-context-window").value;for(const s of e.querySelectorAll("[data-window-size]"))s.setAttribute("aria-pressed",String(t===s.dataset.windowSize))}function Re(e,t){e("service-footer").hidden=!!t.editing||!t.edited;const{models:s}=t.service,n=e("service-models"),i=n.ownerDocument,r=!!e("remove-model");e("model-count").textContent=s.length?"已添加模型 · "+s.length:v.empty,e("undo-model").hidden=!t.removed,n.replaceChildren(...s.map(a=>{const o=i.createElement("div"),c=a.displayName||a.model,l=i.createElement("button");l.type="button",l.dataset.editModel=a.id,l.setAttribute("aria-label","编辑 "+c);const d=i.createElement("span");if(d.textContent=c,a.displayName){const m=i.createElement("small");m.textContent=a.model,d.append(m)}if(l.append(d),o.append(l),r)return o;const p=i.createElement("span");p.textContent="编辑",l.append(p);const u=i.createElement("button");return u.type="button",u.dataset.deleteModel=a.id,u.title="删除 "+c,u.setAttribute("aria-label",u.title),u.innerHTML=P("delete"),o.append(u),o}))}function ie(e){return e%1e6===0?e/1e6+"M":e%1e3===0?e/1e3+"K":String(e)}function le(e="前端直连"){return[{label:e,options:C.filter(t=>!t.directProvider)},{label:"酒馆后端",options:C.filter(t=>t.directProvider)}]}function Ve(e){if(!e)return;const t=G(e.value),s=`${e.id}-hint`;let n=e.nextElementSibling?.id===s?e.nextElementSibling:null;if(!t){n?.remove(),e.removeAttribute("aria-describedby");return}n||(n=e.ownerDocument.createElement("small"),n.id=s,e.after(n),e.setAttribute("aria-describedby",s)),n.textContent=`酒馆后端的兼容性因版本而异。遇到 400 错误时，可试试直连「${z(t)}」。`}function oe(e,t){const s=`${b(e)}-provider`,n=le(t).map(({label:i,options:r})=>`<optgroup label="${y(i)}">${r.map(a=>`<option value="${y(a.value)}">${y(a.label)}</option>`).join("")}</optgroup>`).join("");return`<label>
        <span>${ne}</span>
        <select id="${s}">${n}</select>
    </label>`}function re(e="main"){const t=b(e);return`<label id="${t}-model-list-auth-wrap" style="display: none">
        <span>获取列表时的验证方式</span>
        <select id="${t}-model-list-auth"></select>
    </label>`}function ce(e="main"){const t=b(e);return`<label>
        <span>Base URL</span>
        <input id="${t}-base-url" type="text" aria-describedby="${t}-base-url-hint" />
        <small id="${t}-base-url-hint" hidden>填写服务地址，不要在末尾加 /v1；系统默认使用 /v1beta。</small>
    </label>`}function de(e){const t=b(e);return`<label id="${t}-tool-mode-wrap"><span>Tool 调用格式</span><select id="${t}-tool-mode"></select></label>`}function P(e){return`<svg viewBox="0 0 24 24" aria-hidden="true">${{add:'<path d="M12 5v14" /><path d="M5 12h14" />',rename:'<path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />',save:'<path d="M5 21h14a1 1 0 0 0 1-1V7.5L16.5 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1Z" /><path d="M8 21v-7h8v7" /><path d="M8 4v5h7" />',saving:'<path class="xb-assistant-save-spinner" d="M12 3a9 9 0 1 1-8.2 5.3" />',success:'<path d="M20 6 9 17l-5-5" />',error:'<path d="M18 6 6 18" /><path d="M6 6l12 12" />',delete:'<path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6" /><path d="M10 11v6" /><path d="M14 11v6" />'}[e]||""}</svg>`}function ue(e={}){const t=String(e?.status||"idle");return t==="saving"?"saving":t==="success"?"success":t==="error"?"error":"save"}function be(e={}){const t=String(e?.status||"idle");return t==="saving"?{className:"xb-assistant-save-button is-saving",title:"正在保存配置"}:t==="success"?{className:"xb-assistant-save-button is-success",title:"配置已保存"}:t==="error"?{className:"xb-assistant-save-button is-error",title:y(e?.error||"保存失败")}:{className:"xb-assistant-save-button",title:"保存配置"}}function pe(e,t,{className:s="xb-assistant-icon-button",disabled:n=!1}={}){const i=be(t);e.className=`${s} ${i.className}`,e.title=i.title,e.setAttribute("aria-label",t?.status==="error"&&e.dataset.retry?e.dataset.retry:i.title),e.setAttribute("aria-busy",String(t?.status==="saving")),e.toggleAttribute("disabled",n||t?.status==="saving"),e.innerHTML=P(ue(t))}function Fe(e,t={}){if(!e?.querySelector)return;const{configSave:s={},inlineToastText:n="",isBusy:i=!1,configLoadError:r=""}=t,a=String(r||"").trim(),o=i||!!a||String(s?.status||"")==="saving",c=s.retry?null:e.querySelector("[data-xb-agent-config-fields]")?.dataset.saveTarget,l=e.querySelector("#xb-assistant-save");l&&pe(l,c==="service"&&s.status!=="success"?s:{},{disabled:o});const d=e.querySelector("#xb-assistant-save-web");if(d){const u=c==="web"?s.status:"idle";d.textContent=u==="saving"?v.savingWeb:u==="success"?v.savedWeb:v.saveWeb}const p=e.querySelector(".xb-assistant-toast-inline");p&&(p.textContent=a||String(n||""));for(const u of e.querySelectorAll("[data-xb-agent-config-fields], [data-xb-agent-config-action]"))u.toggleAttribute("disabled",o)}function me(){return`<link rel="stylesheet" href="/${encodeURI(L)}/modules/agent-core/ui/model-services.css">`}function ve(e){const t="main";return`
        <label><span>供应商名称</span><input id="xb-assistant-service-name" aria-describedby="xb-assistant-service-name-error" autocomplete="off" /></label>
        <small id="xb-assistant-service-name-error" role="alert" hidden></small>
        ${oe(t,e)}
        ${ce(t)}
        <label>
            <span>API Key</span>
            ${T()}
        </label>
        ${te(t)}
        ${re(t)}`}function xe(){return`
        <div class="xb-service-actions xb-model-add-actions">
            <button type="button" id="xb-assistant-pull-models">${v.fetchModels}</button>
            <button type="button" id="xb-assistant-add-model">${v.addModel}</button>
        </div>`}function fe({allowRemoval:e=!1}={}){const t="main",s=b(t),n=`
            <label class="xb-assistant-checkbox-row">
                <span>${y(H.label)}</span>
                <span class="xb-assistant-checkbox-control">
                    <input id="${s}-model-image-input" type="checkbox" />
                </span>
            </label>`;return`
        <label><span>模型 ID</span><input id="xb-assistant-model" aria-describedby="xb-assistant-model-error" autocomplete="off" /></label>
        <small id="xb-assistant-model-error" role="alert" hidden></small>
        <label><span>显示名称</span><input id="xb-assistant-display-name" placeholder="默认使用模型 ID" /></label>
        <div class="xb-service-grid" id="xb-assistant-model-options">
            <label><span>上下文窗口（Token）</span><input id="xb-assistant-context-window" type="number" min="1" step="1" inputmode="numeric" required /></label>
            <div class="xb-window-sizes">${ae.map(i=>`<button type="button" data-window-size="${i}">${ie(i)}</button>`).join("")}</div>
            <label>
                <span>最大输出 Token</span>
                <input id="${s}-max-tokens" type="number" min="1" step="1" inputmode="numeric" required />
            </label>
            ${n}
            ${de(t)}
            <label id="${b(t)}-responses-instruction-role-wrap" style="display: none">
                <span>系统提示词角色</span>
                <select id="${b(t)}-responses-instruction-role"></select>
                <small>如果中转不支持 developer，请选 system。</small>
            </label>
            <label>
                <span id="${b(t)}-reasoning-label"></span>
                <select id="${b(t)}-reasoning-mode"></select>
                <small id="${b(t)}-reasoning-capability"></small>
            </label>
            <label id="${b(t)}-reasoning-budget-wrap">
                <span>思考 Token 预算</span>
                <input id="${b(t)}-reasoning-budget" type="number" step="1" inputmode="numeric" />
                <small>支持 -1 时表示由模型自动决定</small>
            </label>
            ${ee(t)}
        </div>
        ${e?`<button type="button" id="xb-assistant-remove-model" hidden>${v.deleteModel}</button>`:""}
        <div class="xb-model-footer"><button type="button" id="xb-assistant-apply-model"></button></div>`}function ye({inlineErrors:e=!1}={}){return`
        <div id="xb-assistant-service-footer" class="xb-model-footer">
            <button type="button" id="xb-assistant-undo-model" hidden>撤销删除</button>
            <button type="button" id="xb-assistant-save" class="xb-assistant-icon-button xb-assistant-save-button" ${e?'data-retry="重新保存"':""} aria-label="保存配置" title="保存配置">${P("save")}</button>
        </div>`}function We(e={}){const{executionScope:t,showInlineToast:s=!0,showAssistantPermissions:n=!1,showWebSettings:i=!0,configSave:r={},configLoadError:a="",inlineToastText:o="",isBusy:c=!1}=e,l=e.scopes??[t||"main"],d=String(a||"").trim(),p=d||c||r.status==="saving"?"disabled":"",u=n?`
            <label>
                <span>${y(U)}</span>
                <select id="xb-assistant-permission-mode"></select>
            </label>`:"";return`<section class="xb-assistant-config">
        ${me()}
        <fieldset class="xb-assistant-config-fields" data-xb-agent-config-fields ${p}>
        <div class="xb-model-services">
            ${l.map(m=>`<div class="xb-model-line"><span>${v[m]||v.execution}</span><button type="button" data-model-scope="${y(m)}"></button></div>`).join("")}
            <details data-services>
                <summary>${v.services}</summary>
                <div class="xb-assistant-config-page" data-config-page-panel="main">
                    <div id="xb-assistant-service-overview" class="xb-service-grid">
                        <div class="xb-service-actions">
                            <select id="xb-assistant-service" aria-label="供应商"></select>
                            <button type="button" id="xb-assistant-add-service">${v.addService}</button>
                        </div>
                        <details id="xb-assistant-connection">
                            <summary><span id="xb-assistant-connection-label"></span><span>${v.connection}</span></summary>
                            <div class="xb-service-grid">
                                ${ve(e.directProviderLabel)}
                                <button type="button" id="xb-assistant-delete-service">${v.deleteService}</button>
                            </div>
                        </details>
                        ${xe()}
                        <strong id="xb-assistant-model-count"></strong>
                        <div id="xb-assistant-service-models"></div>
                    </div>
                    <div id="xb-assistant-model-editor" class="xb-service-grid" hidden>
                        <div class="xb-model-list-head">
                            <strong id="xb-assistant-editor-title"></strong>
                            <button type="button" id="xb-assistant-cancel-model">取消</button>
                        </div>
                        ${fe()}
                    </div>
                    ${ye()}
                </div>
            </details>
            ${i?`<details data-web-services><summary>${S.title}</summary>
                ${X()}
            </details>`:""}
            ${u}
        </div>
            </fieldset>
            ${s?`<div class="xb-assistant-toast xb-assistant-toast-inline" id="xb-assistant-toast" aria-live="polite">${y(d||o)}</div>`:""}
        </section>
    `}export{J as A,Le as C,Q as D,X as E,Me as M,Y as O,Ae as S,qe as T,Oe as _,P as a,_e as b,me as c,Ve as d,Re as f,Te as g,te as h,fe as i,Ee as j,b as k,Fe as l,je as m,We as n,ye as o,Ne as p,ve as r,le as s,xe as t,pe as u,se as v,Ce as w,Pe as x,Ie as y};
