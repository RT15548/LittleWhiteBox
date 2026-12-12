import{t as B}from"./tts-relay-contract-CR-KHG87.js";import{C as J,S as H,_ as Q,m as W,p as x,r as X,t as ee,u as te}from"./config-Du1SIzes.js";import{t as ne}from"./api-address-CqS9QKi9.js";import{i as ae,n as le,t as C}from"./api-02cY_5Ob.js";var ie={female:"女声",male:"男声",neutral:"中性声"},_=Object.freeze(Object.fromEntries(W.map(l=>[l,ie[l]]))),oe=[["Zephyr","明亮","female"],["Puck","欢快","male"],["Charon","知性","male"],["Kore","坚定","female"],["Fenrir","激昂","male"],["Leda","年轻","female"],["Orus","坚定","male"],["Aoede","轻快","female"],["Callirrhoe","随和","female"],["Autonoe","明亮","female"],["Enceladus","气声","male"],["Iapetus","清晰","male"],["Umbriel","随和","male"],["Algieba","顺滑","male"],["Despina","顺滑","female"],["Erinome","清晰","female"],["Algenib","沙哑","male"],["Rasalgethi","知性","male"],["Laomedeia","欢快","female"],["Achernar","柔和","female"],["Alnilam","坚定","male"],["Schedar","平稳","male"],["Gacrux","成熟","female"],["Pulcherrima","直率","female"],["Achird","亲切","male"],["Zubenelgenubi","随性","male"],["Vindemiatrix","温柔","female"],["Sadachbia","活泼","male"],["Sadaltager","博学","male"],["Sulafat","温暖","female"]].map(([l,c,g])=>({value:l,name:l,gender:g,tags:[c]}));function se(l,c=""){const g=l.trim().toLowerCase();return oe.filter(y=>(!c||y.gender===c)&&`${y.name.toLowerCase()} ${y.tags[0]}`.includes(g))}var pe=`<template id="connection">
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
`,e=l=>document.getElementById(l),i={dirty:"请先保存连接设置。",recommended:"精选音色",empty:"没有匹配的音色。",searching:"正在搜索…",online:l=>`在线音色 · ${l}`,preview:"试听",favorite:"收藏",favorited:"已收藏",use:"设为默认",default:"默认朗读",remove:"移除",pullingModels:"正在拉取模型…",chooseModel:"选择模型",noModels:"服务返回了空列表，可以手填模型 ID。",pullTimeout:"拉取模型超时，可以重试或手填模型 ID。",modelKeyRequired:"请先填写 Gemini API Key。",defaultSpeechApi:"默认",defaultSpeechApiHint:l=>`当前地址默认使用 ${C.speechApiName(l)}：${C.speechApiHint[l]}`,defaultSpeechApiRule:"Google 官方地址默认使用 Interactions（流式），自定义地址默认使用 generateContent。"};function re(l,c){if(c!==x.auto)return C.speechApiHint[c];try{return i.defaultSpeechApiHint(J(H(l),c))}catch{return i.defaultSpeechApiRule}}function fe({showView:l,report:c,preview:g,pending:y,save:w}){let o,d,u,E="",f;function T(t,n="",a=!1){e(t).textContent=n,e(t).dataset.error=String(a)}const D=()=>({baseUrl:e("address").value.trim(),connection:e("delivery").value,speechApi:e("speech-api").value,apiKey:e("key").value.trim(),model:e("model").value.trim()}),S=()=>o&&Object.entries(D()).some(([t,n])=>n!==o[t]);function O(t,n){T("model-status",t,n),e("model-status").hidden=!t}function L(){f?.abort(),f=void 0,e("pulled-models").replaceChildren(),e("pulled-models").hidden=!0,O()}function V({baseUrl:t}){try{return H(t)}catch{e("address").setCustomValidity(C.invalidAddress),e("address").reportValidity()}}async function U(){const t=D(),n=V(t);if(!n)return;if(!t.apiKey&&Q(n)){O(i.modelKeyRequired,!0),e("key").focus();return}L();const a=new AbortController,s=AbortSignal.timeout(3e4);f=a,O(i.pullingModels),p();try{const h=await le(t,AbortSignal.any([a.signal,s]));if(f!==a)return;e("pulled-models").replaceChildren(new Option(i.chooseModel,""),...h.map(r=>new Option(r,r))),e("pulled-models").hidden=!h.length,O(h.length?"":i.noModels)}catch(h){f===a&&O(s.aborted?i.pullTimeout:h.message,!0)}finally{f===a&&(f=void 0,p())}}function K(t,n,a){const s=t.contains(document.activeElement)?document.activeElement:null,h=o?.favorites??[];t.replaceChildren(...n.map(r=>{const N=document.createElement("li");N.className="voice-row";const q=document.createElement("div"),P=document.createElement("strong");P.textContent=r.name,q.append(P);const $=[_[r.gender],...r.tags??[]].filter(Boolean);if($.length){const m=document.createElement("small");m.textContent=$.join(" · "),q.append(m)}const k=document.createElement("div");k.className="voice-actions";function I(m,v,Z,z=!1){const b=document.createElement("button");b.type="button",b.textContent=m,b.dataset.action=v,b.dataset.voice=r.value,b.disabled=z,b.setAttribute("aria-label",`${m}：${r.name}`),b.addEventListener("click",Z),k.append(b)}if(I(i.preview,"preview",()=>Y(r)),a){const m=o.defaultVoice===r.value;if(m){const v=document.createElement("span");v.className="current",v.textContent=i.default,k.append(v)}else I(i.use,"default",()=>w({defaultVoice:r.value}));I(i.remove,"remove",()=>w({favorites:h.filter(v=>v.value!==r.value),...m?{defaultVoice:""}:{}}))}else{const m=h.some(v=>v.value===r.value);I(m?i.favorited:i.favorite,"favorite",()=>M(r),m)}return N.append(q,k),N})),s&&([...t.querySelectorAll("button")].find(r=>!r.disabled&&r.dataset.voice===s.dataset.voice&&r.dataset.action===s.dataset.action)??t.querySelector("button"))?.focus({preventScroll:!0})}function A(){const t=u?.voices??se(e("query").value,e("gender").value);T("search-status",d?i.searching:E||(t.length?u?i.online(t.length):i.recommended:i.empty),!!(E&&!d)),e("featured").hidden=!u&&!d&&!E,e("more").hidden=!u?.next,e("more").disabled=!!d,K(e("results"),t,!1)}function p(t=!1){t&&(e("address").value=o.baseUrl,e("delivery").value=o.connection,e("speech-api").value=o.speechApi,e("model").value=o.model,e("key").value=o.apiKey);for(const a of["address","delivery","speech-api","key","model","reset-address"])e(a).disabled=!o||y()==="connection";e("speech-api-hint").textContent=re(e("address").value,e("speech-api").value),e("pull-models").disabled=e("address").disabled||!!f,e("pulled-models").disabled=e("model").disabled;const n=e("model").value.trim();e("pulled-models").value=[...e("pulled-models").options].some(a=>a.value===n)?n:"",e("save-connection").disabled=!!y()||!S()}function F(){const{favorites:t}=o;e("favorite-count").textContent=t.length||"",e("no-favorites").hidden=t.length!==0,K(e("saved-voices"),t,!0)}function M({value:t,name:n},a){!o||o.favorites.some(s=>s.value===t)||w({favorites:[...o.favorites,{value:t,name:n}]},{afterSave:a})}function R(){return!o||y()?!1:S()||!X(o)?(c(S()?i.dirty:C.configure,!0),l("connection"),e(S()?"save-connection":"key").focus(),!1):!0}function Y(t){R()&&(c(),g.start(t))}function j(){d?.abort(),d=void 0,u=void 0,E="",A()}async function G(t=!1){if(!R())return;c(),d?.abort();const n=new AbortController;d=n;const a=t?u.filters:{query:e("query").value,language:e("language").value,gender:e("gender").value};A();try{const s=await ae(o,{...a,pageToken:t?u.next:""},n.signal);if(d!==n)return;u={filters:a,next:s.next,voices:t?[...u.voices,...s.voices]:s.voices},E=""}catch(s){d===n&&(E=s.message)}finally{d===n&&(d=void 0,A())}}e("delivery").append(new Option("浏览器直连",B.direct),new Option("由酒馆发送",B.server)),e("gender").append(...Object.entries(_).map(([t,n])=>new Option(n,t))),e("speech-api").append(new Option(i.defaultSpeechApi,x.auto),...[x.generateContent,x.interactions].map(t=>new Option(C.speechApiName(t),t)));for(const t of ee)e("models").append(new Option(t,t));window.addEventListener("pagehide",()=>{d?.abort(),f?.abort()}),ne(te,()=>{e("address").setCustomValidity(""),L(),p()}),e("speech-api").addEventListener("change",()=>p()),e("key").addEventListener("input",()=>{L(),p()}),e("model").addEventListener("input",()=>p()),e("pull-models").addEventListener("click",()=>{U().catch(t=>console.error("[Gemini TTS]",t))}),e("pulled-models").addEventListener("change",()=>{e("pulled-models").value&&(e("model").value=e("pulled-models").value),p()}),e("delivery").addEventListener("change",()=>{e("address").setCustomValidity(""),L(),p()}),e("connection").addEventListener("submit",t=>{if(t.preventDefault(),!S())return;const n=D();V(n)&&w(n,{section:"connection",afterSave(){g.stop(),j()}})}),e("browse-voices").addEventListener("click",()=>l("library")),e("search").addEventListener("submit",t=>{t.preventDefault(),G().catch(n=>console.error("[Gemini TTS]",n))}),e("query").addEventListener("input",()=>{u||A()});for(const t of["language","gender"])e(t).addEventListener("change",()=>{u||d?G().catch(n=>console.error("[Gemini TTS]",n)):A()});return e("featured").addEventListener("click",j),e("more").addEventListener("click",()=>{G(!0).catch(t=>console.error("[Gemini TTS]",t))}),e("add-voice").addEventListener("submit",t=>{t.preventDefault();const n=e("voice-id").value,a=e("voice-name").value,s=n.trim();s&&M({value:s,name:a.trim()||s},()=>{e("voice-id").value===n&&e("voice-name").value===a&&e("add-voice").reset()})}),{refreshControls:p,update(t,n){o=t,p(!n||Object.hasOwn(n,"baseUrl")),(!n||Object.hasOwn(n,"favorites")||Object.hasOwn(n,"defaultVoice"))&&(F(),A())}}}export{pe as markup,fe as mount};
