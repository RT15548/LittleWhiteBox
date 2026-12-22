import{t as D}from"./tts-relay-contract-CR-KHG87.js";import{f as z,m as H,r as G,s as J,x as Q,y as W}from"./config-Dd3VQWBV.js";import{r as X,t as U}from"./api-C7VP4SK5.js";import{n as Z,t as ee}from"./catalog-DaITLn1T.js";import{t as te}from"./api-address-CqS9QKi9.js";var se=`<template id="connection">
        <h2>连接设置</h2>
        <form id="connection" class="connection connection-with-address">
            <div data-api-address></div>
            <label>请求方式
                <select id="delivery" disabled></select>
            </label>
            <label class="key">API Key
                <input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="粘贴 Fish Audio API Key" disabled>
            </label>
            <label class="model">合成模型
                <input id="model" list="models" required spellcheck="false" autocomplete="off" disabled>
                <datalist id="models"></datalist>
            </label>
            <button id="save-connection" type="submit" disabled>保存连接</button>
        </form>
</template>

<template id="guide-setup">
    <h3>第一次使用</h3>
    <ol>
        <li>在「连接设置」填 API Key，点「保存连接」。Fish 官方的 Key 在 <a href="https://fish.audio/app/api-keys" target="_blank" rel="noopener noreferrer">Fish Audio API Keys</a> 获取；用第三方接口时，填它的地址和 Key。</li>
        <li>在「音色库」试听，把喜欢的音色收藏起来。</li>
        <li>在「我的音色」把一个音色设为默认。不设也能读，会用 Fish 的默认声音。</li>
    </ol>
</template>

<template id="guide-directives">
    <p>Fish 会把情绪和语气提示变成 <code>[开心]</code> 这样的标签放在这段开头。</p>
</template>

<template id="library">
            <form id="search" class="filters" role="search">
                <div class="find">
                    <input id="query" type="search" aria-label="搜索音色" placeholder="搜索音色，如 御姐、温柔" autocomplete="off">
                    <button type="submit" class="accent">在线搜索</button>
                </div>
                <div class="refine">
                    <div class="gender" role="group" aria-label="按性别筛选">
                        <button type="button" data-gender="" aria-pressed="true">全部</button>
                        <button type="button" data-gender="female" aria-pressed="false">女声</button>
                        <button type="button" data-gender="male" aria-pressed="false">男声</button>
                    </div>
                    <select id="language" aria-label="音色语言">
                        <option value="zh">中文</option>
                        <option value="">不限语言</option>
                        <option value="ja">日语</option>
                        <option value="en">英语</option>
                    </select>
                    <select id="sort" aria-label="音色排序">
                        <option value="task_count">热度</option>
                        <option value="score">综合分</option>
                        <option value="created_at">最新</option>
                    </select>
                </div>
            </form>
            <div class="list-heading">
                <span id="search-status" role="status"></span>
                <button type="button" id="recommendations" class="plain" hidden>回到推荐</button>
            </div>
            <ul class="voice-list" id="results"></ul>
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
    <dialog id="rename-voice">
        <form id="rename-form">
            <label>音色名称 <input id="rename-name" required></label>
            <div class="voice-actions">
                <button type="button" id="cancel-rename">取消</button>
                <button type="submit" class="accent">保存名称</button>
            </div>
        </form>
    </dialog>
</template>
`,t=s=>document.getElementById(s),r={recommended:"推荐音色",noRecommendations:"推荐里没有匹配的音色，可以试试在线搜索。",searching:"正在搜索在线音色…",online:s=>s?`在线音色 · ${s}`:"没有找到匹配的音色，试试别的关键词。",dirty:"请先保存上方的连接设置。",invalidModel:"请输入有效的模型 ID。使用 Fish 官方地址时，请从建议列表中选择。",favorited:s=>`已收藏「${s}」`,alreadySaved:s=>`「${s}」已在我的音色里`,defaultVoice:s=>`已用「${s}」朗读`,renamed:s=>`已改名为「${s}」`,removed:s=>`已移除「${s}」`,playback:"试听",favorite:"收藏",favoriteSaved:"已收藏",use:"设为默认",current:"默认朗读",rename:"改名",remove:"移除"};function le({showView:s,report:u,preview:K,pending:m,save:f}){let a,O="",p=!1,E,b,A,P;function N(e,n="",l=!1){const i=t(e);i.textContent=n,i.dataset.error=String(l)}const C=ee((e,n,l)=>{b=e,A=l,e==="results"&&(E=n),y()},(e,n)=>X(e,n,a));function y(){const e=E??Z(t("query").value,O);N("search-status",b==="loading"?r.searching:b==="failed"?A?.message??U.catalogUnavailable:E?r.online(e.length):e.length?r.recommended:r.noRecommendations,b==="failed"),t("recommendations").hidden=!p,$(t("results"),e,!1)}function $(e,n,l){const i=e.contains(document.activeElement)?document.activeElement:null,k=new Set(a.favorites.map(o=>o.value)),L=a.defaultVoice;e.replaceChildren(...n.map(o=>{const F=document.createElement("li");F.className="voice-row";const q=document.createElement("div"),j=document.createElement("strong");if(j.textContent=o.name,q.append(j),o.tags?.length){const d=document.createElement("small");d.textContent=o.tags.slice(0,3).join(" · "),q.append(d)}const S=document.createElement("div");S.className="voice-actions";function g(d,B,T,Y=!1){const c=document.createElement("button");c.type="button",c.dataset.action=B,c.dataset.voice=o.value,c.textContent=d,c.setAttribute("aria-label",`${d}：${o.name}`),c.disabled=Y,c.addEventListener("click",T),S.append(c)}if(g(r.playback,"preview",()=>M(o)),l){if(L===o.value){const d=document.createElement("span");d.className="current",d.textContent=r.current,S.append(d)}else g(r.use,"default",()=>f({defaultVoice:o.value},{message:r.defaultVoice(o.name)}));g(r.rename,"rename",()=>V(o)),g(r.remove,"remove",()=>f(J(a,o.value),{message:r.removed(o.name)}))}else{const d=k.has(o.value);g(d?r.favoriteSaved:r.favorite,"favorite",()=>x(o),d)}return F.append(q,S),F})),i&&[...e.querySelectorAll("button")].find(o=>!o.disabled&&o.dataset.voice===i.dataset.voice&&o.dataset.action===i.dataset.action)?.focus({preventScroll:!0})}function R(){const e=a.favorites;t("favorite-count").textContent=e.length||"",t("no-favorites").hidden=e.length!==0,$(t("saved-voices"),e,!0)}function I(){return{baseUrl:t("address").value.trim(),connection:t("delivery").value,apiKey:t("key").value.trim(),model:t("model").value.trim()}}function h(){return a&&Object.entries(I()).some(([e,n])=>n!==a[e])}function v(e=!1){e&&(t("address").value=a.baseUrl,t("delivery").value=a.connection,t("key").value=a.apiKey,t("model").value=a.model);for(const n of["address","delivery","key","model","reset-address"])t(n).disabled=!a||m()==="connection";t("save-connection").disabled=!!m()||!h()}function x(e,n){if(!a||m())return;const{value:l,name:i}=e,k=a,L=G(k,{value:l,name:i});if(!L.favorites){u(r.alreadySaved(k.favorites.find(o=>o.value===l).name));return}f(L,{message:r.favorited(i),afterSave:n})}function V(e){!a||m()||(P=e.value,t("rename-name").value=e.name,t("rename-voice").showModal(),t("rename-name").select())}function M(e){if(!(!a||m())){if(h()||!a.apiKey){u(h()?r.dirty:U.keyRequired,!0),s("connection"),t(h()?"save-connection":"key").focus();return}u(),K.start(e)}}function w(){if(!a||m()==="connection")return;const{baseUrl:e,connection:n}=I();if(e!==a.baseUrl||n!==a.connection){u(r.dirty,!0),s("connection"),t("save-connection").focus();return}u(),p=!0,C.run({query:t("query").value,language:t("language").value,gender:O,sort:t("sort").value}).catch(l=>console.error("[Fish TTS]",l))}function _(){C.cancel(),p=!1,E=void 0,b=void 0,A=void 0,y()}for(const e of z)t("models").append(new Option(e,e));t("delivery").append(new Option("浏览器直连",D.direct),new Option("由酒馆发送",D.server)),window.addEventListener("pagehide",C.cancel),t("key").addEventListener("input",()=>v()),t("model").addEventListener("input",()=>v()),t("delivery").addEventListener("change",()=>v()),te(H,()=>v()),t("connection").addEventListener("submit",e=>{if(e.preventDefault(),!h())return;const n=I();let l;try{l=W(n.baseUrl,n.connection===D.server)}catch{u(U.invalidAddress,!0),t("address").focus();return}if(!Q(l,n.model)){u(r.invalidModel,!0),t("model").focus();return}const i=a;f(n,{section:"connection",afterSave(){K.stop(),(i.baseUrl!==n.baseUrl||i.connection!==n.connection)&&_()}})});for(const e of document.querySelectorAll("[data-gender]"))e.addEventListener("click",()=>{O=e.dataset.gender;for(const n of document.querySelectorAll("[data-gender]"))n.setAttribute("aria-pressed",String(n===e));p?w():y()});t("search").addEventListener("submit",e=>{e.preventDefault(),w()}),t("query").addEventListener("input",()=>{p||y()});for(const e of["language","sort"])t(e).addEventListener("change",w);return t("recommendations").addEventListener("click",_),t("browse-voices").addEventListener("click",()=>s("library")),t("add-voice").addEventListener("submit",e=>{e.preventDefault();const n=t("voice-id").value,l=t("voice-name").value,i=n.trim();i&&x({value:i,name:l.trim()||i},()=>{t("voice-id").value===n&&t("voice-name").value===l&&t("add-voice").reset()})}),t("cancel-rename").addEventListener("click",()=>t("rename-voice").close()),t("rename-form").addEventListener("submit",e=>{e.preventDefault();const n=t("rename-name").value.trim();if(!n)return;const l=a.favorites.map(i=>i.value===P?{...i,name:n}:i);t("rename-voice").close(),f({favorites:l},{message:r.renamed(n)})}),{refreshControls:v,update(e,n){a=e,v(!n||Object.hasOwn(n,"baseUrl")),(!n||Object.hasOwn(n,"favorites")||Object.hasOwn(n,"defaultVoice"))&&(R(),y())}}}export{se as markup,le as mount};
