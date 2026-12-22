import{t as $}from"./tts-relay-contract-CR-KHG87.js";import{C as Q,S as _,_ as W,p as L,r as X,t as Z,u as ee}from"./config-Du1SIzes.js";import{n as te,t as H}from"./catalog-DHF2x-V2.js";import{t as ne}from"./api-address-CqS9QKi9.js";import{i as oe,n as ie,t as E}from"./api-DM15e7RL.js";var ue=`<template id="connection">
        <h2>连接设置</h2>
        <form id="connection" class="connection connection-with-address">
            <div data-api-address></div>
            <label>请求方式
                <select id="delivery" disabled></select>
            </label>
            <label class="key">API Key
                <input id="key" type="password" autocomplete="off" spellcheck="false" disabled>
            </label>
            <label class="speech-api">朗读接口
                <select id="speech-api" aria-describedby="speech-api-hint" disabled></select>
            </label>
            <p id="speech-api-hint" class="connection-hint"></p>
            <div class="model-picker">
                <label for="model">合成模型</label>
                <input id="model" list="models" required spellcheck="false" autocomplete="off" placeholder="填写模型 ID" disabled>
                <datalist id="models"></datalist>
                <button id="pull-models" type="button" disabled>拉取模型</button>
                <select id="pulled-models" aria-label="选择拉取到的语音模型" hidden></select>
                <span id="model-status" role="status" hidden></span>
            </div>
            <button id="save-connection" type="submit" disabled>保存连接</button>
        </form>
</template>

<template id="guide-setup">
    <h3>第一次使用</h3>
    <ol>
        <li>在「连接设置」填 API Key，点「保存连接」。Google 官方的 Key 在 <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a> 获取；用第三方中转时，填中转的地址和 Key。</li>
        <li>在「音色库」试听，把喜欢的音色收藏起来。</li>
        <li>在「我的音色」设一个默认音色，供未指定音色的段落使用。</li>
    </ol>
</template>

<template id="guide-directives">
    <p>Gemini 会把情绪和语气提示当作朗读要求，可以直接写一句话，例如 <code>emotion=压低声音，带点委屈</code>。</p>
</template>

<template id="library">
            <form id="search" class="filters" role="search">
                <div class="find">
                    <input id="query" type="search" aria-label="搜索音色" placeholder="音色名或特点，如 柔和" autocomplete="off">
                    <button type="submit" class="accent">在线搜索</button>
                </div>
                <div class="refine">
                    <select id="language" aria-label="在线音色语言">
                        <option value="">不限语言</option>
                        <option value="cmn-CN">普通话</option>
                        <option value="en-US">美式英语</option>
                        <option value="en-GB">英式英语</option>
                        <option value="ja-JP">日语</option>
                    </select>
                    <select id="gender" aria-label="音色性别">
                        <option value="">不限性别</option>
                    </select>
                </div>
            </form>
            <div class="list-heading">
                <span id="search-status" role="status"></span>
                <button type="button" id="featured" class="plain" hidden>回到精选</button>
            </div>
            <ul class="voice-list" id="results"></ul>
            <button type="button" id="more" hidden>加载更多</button>
</template>

<template id="favorites">
            <form id="add-voice" class="add-voice">
                <input id="voice-id" aria-label="音色 ID" placeholder="音色 ID" required spellcheck="false">
                <input id="voice-name" aria-label="音色名称" placeholder="名称（选填）">
                <button type="submit">按 ID 收藏</button>
            </form>
            <div class="empty" id="no-favorites">
                <p>还没有收藏的音色</p>
                <button type="button" id="browse-voices">去选音色</button>
            </div>
            <ul class="voice-list" id="saved-voices"></ul>
</template>
`,e=r=>document.getElementById(r),i={dirty:"请先保存连接设置。",recommended:"精选音色",empty:"没有匹配的音色。",searching:"正在搜索…",online:r=>`在线音色 · ${r}`,preview:"试听",favorite:"收藏",favorited:"已收藏",use:"设为默认",default:"默认朗读",remove:"移除",pullingModels:"正在拉取模型…",chooseModel:"选择模型",noModels:"服务返回了空列表，可以手填模型 ID。",pullTimeout:"拉取模型超时，可以重试或手填模型 ID。",modelKeyRequired:"请先填写 Gemini API Key。",defaultSpeechApi:"默认",defaultSpeechApiHint:r=>`当前地址默认使用 ${E.speechApiName(r)}：${E.speechApiHint[r]}`,defaultSpeechApiRule:"Google 官方地址默认使用 Interactions（流式），自定义地址默认使用 generateContent。"};function ae(r,b){if(b!==L.auto)return E.speechApiHint[b];try{return i.defaultSpeechApiHint(Q(_(r),b))}catch{return i.defaultSpeechApiRule}}function pe({showView:r,report:b,preview:G,pending:I,save:S}){let a,d,c,y="",m;function K(t,n="",o=!1){e(t).textContent=n,e(t).dataset.error=String(o)}const x=()=>({baseUrl:e("address").value.trim(),connection:e("delivery").value,speechApi:e("speech-api").value,apiKey:e("key").value.trim(),model:e("model").value.trim()}),A=()=>a&&Object.entries(x()).some(([t,n])=>n!==a[t]);function C(t,n){K("model-status",t,n),e("model-status").hidden=!t}function w(){m?.abort(),m=void 0,e("pulled-models").replaceChildren(),e("pulled-models").hidden=!0,C()}function M({baseUrl:t}){try{return _(t)}catch{e("address").setCustomValidity(E.invalidAddress),e("address").reportValidity()}}async function U(){const t=x(),n=M(t);if(!n)return;if(!t.apiKey&&W(n)){C(i.modelKeyRequired,!0),e("key").focus();return}w();const o=new AbortController,l=AbortSignal.timeout(3e4);m=o,C(i.pullingModels),p();try{const f=await ie(t,AbortSignal.any([o.signal,l]));if(m!==o)return;e("pulled-models").replaceChildren(new Option(i.chooseModel,""),...f.map(s=>new Option(s,s))),e("pulled-models").hidden=!f.length,C(f.length?"":i.noModels)}catch(f){m===o&&C(l.aborted?i.pullTimeout:f.message,!0)}finally{m===o&&(m=void 0,p())}}function N(t,n,o){const l=t.contains(document.activeElement)?document.activeElement:null,f=a?.favorites??[];t.replaceChildren(...n.map(s=>{const D=document.createElement("li");D.className="voice-row";const T=document.createElement("div"),P=document.createElement("strong");P.textContent=s.name,T.append(P);const R=[H[s.gender],...s.tags??[]].filter(Boolean);if(R.length){const u=document.createElement("small");u.textContent=R.join(" · "),T.append(u)}const O=document.createElement("div");O.className="voice-actions";function k(u,v,J,z=!1){const h=document.createElement("button");h.type="button",h.textContent=u,h.dataset.action=v,h.dataset.voice=s.value,h.disabled=z,h.setAttribute("aria-label",`${u}：${s.name}`),h.addEventListener("click",J),O.append(h)}if(k(i.preview,"preview",()=>Y(s)),o){const u=a.defaultVoice===s.value;if(u){const v=document.createElement("span");v.className="current",v.textContent=i.default,O.append(v)}else k(i.use,"default",()=>S({defaultVoice:s.value}));k(i.remove,"remove",()=>S({favorites:f.filter(v=>v.value!==s.value),...u?{defaultVoice:""}:{}}))}else{const u=f.some(v=>v.value===s.value);k(u?i.favorited:i.favorite,"favorite",()=>V(s),u)}return D.append(T,O),D})),l&&([...t.querySelectorAll("button")].find(s=>!s.disabled&&s.dataset.voice===l.dataset.voice&&s.dataset.action===l.dataset.action)??t.querySelector("button"))?.focus({preventScroll:!0})}function g(){const t=c?.voices??te(e("query").value,e("gender").value);K("search-status",d?i.searching:y||(t.length?c?i.online(t.length):i.recommended:i.empty),!!(y&&!d)),e("featured").hidden=!c&&!d&&!y,e("more").hidden=!c?.next,e("more").disabled=!!d,N(e("results"),t,!1)}function p(t=!1){t&&(e("address").value=a.baseUrl,e("delivery").value=a.connection,e("speech-api").value=a.speechApi,e("model").value=a.model,e("key").value=a.apiKey);for(const o of["address","delivery","speech-api","key","model","reset-address"])e(o).disabled=!a||I()==="connection";e("speech-api-hint").textContent=ae(e("address").value,e("speech-api").value),e("pull-models").disabled=e("address").disabled||!!m,e("pulled-models").disabled=e("model").disabled;const n=e("model").value.trim();e("pulled-models").value=[...e("pulled-models").options].some(o=>o.value===n)?n:"",e("save-connection").disabled=!!I()||!A()}function F(){const{favorites:t}=a;e("favorite-count").textContent=t.length||"",e("no-favorites").hidden=t.length!==0,N(e("saved-voices"),t,!0)}function V({value:t,name:n},o){!a||a.favorites.some(l=>l.value===t)||S({favorites:[...a.favorites,{value:t,name:n}]},{afterSave:o})}function B(){return!a||I()?!1:A()||!X(a)?(b(A()?i.dirty:E.configure,!0),r("connection"),e(A()?"save-connection":"key").focus(),!1):!0}function Y(t){B()&&(b(),G.start(t))}function j(){d?.abort(),d=void 0,c=void 0,y="",g()}async function q(t=!1){if(!B())return;b(),d?.abort();const n=new AbortController;d=n;const o=t?c.filters:{query:e("query").value,language:e("language").value,gender:e("gender").value};g();try{const l=await oe(a,{...o,pageToken:t?c.next:""},n.signal);if(d!==n)return;c={filters:o,next:l.next,voices:t?[...c.voices,...l.voices]:l.voices},y=""}catch(l){d===n&&(y=l.message)}finally{d===n&&(d=void 0,g())}}e("delivery").append(new Option("浏览器直连",$.direct),new Option("由酒馆发送",$.server)),e("gender").append(...Object.entries(H).map(([t,n])=>new Option(n,t))),e("speech-api").append(new Option(i.defaultSpeechApi,L.auto),...[L.generateContent,L.interactions].map(t=>new Option(E.speechApiName(t),t)));for(const t of Z)e("models").append(new Option(t,t));window.addEventListener("pagehide",()=>{d?.abort(),m?.abort()}),ne(ee,()=>{e("address").setCustomValidity(""),w(),p()}),e("speech-api").addEventListener("change",()=>p()),e("key").addEventListener("input",()=>{w(),p()}),e("model").addEventListener("input",()=>p()),e("pull-models").addEventListener("click",()=>{U().catch(t=>console.error("[Gemini TTS]",t))}),e("pulled-models").addEventListener("change",()=>{e("pulled-models").value&&(e("model").value=e("pulled-models").value),p()}),e("delivery").addEventListener("change",()=>{e("address").setCustomValidity(""),w(),p()}),e("connection").addEventListener("submit",t=>{if(t.preventDefault(),!A())return;const n=x();M(n)&&S(n,{section:"connection",afterSave(){G.stop(),j()}})}),e("browse-voices").addEventListener("click",()=>r("library")),e("search").addEventListener("submit",t=>{t.preventDefault(),q().catch(n=>console.error("[Gemini TTS]",n))}),e("query").addEventListener("input",()=>{c||g()});for(const t of["language","gender"])e(t).addEventListener("change",()=>{c||d?q().catch(n=>console.error("[Gemini TTS]",n)):g()});return e("featured").addEventListener("click",j),e("more").addEventListener("click",()=>{q(!0).catch(t=>console.error("[Gemini TTS]",t))}),e("add-voice").addEventListener("submit",t=>{t.preventDefault();const n=e("voice-id").value,o=e("voice-name").value,l=n.trim();l&&V({value:l,name:o.trim()||l},()=>{e("voice-id").value===n&&e("voice-name").value===o&&e("add-voice").reset()})}),{refreshControls:p,update(t,n){a=t,p(!n||Object.hasOwn(n,"baseUrl")),(!n||Object.hasOwn(n,"favorites")||Object.hasOwn(n,"defaultVoice"))&&(F(),g())}}}export{ue as markup,pe as mount};
