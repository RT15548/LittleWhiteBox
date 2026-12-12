import{t as $}from"./tts-relay-contract-CR-KHG87.js";import{f as H,m as G,r as J,s as Q,x as W,y as X}from"./config-Dd3VQWBV.js";import{r as N,t as U}from"./api-BairGkHm.js";import{t as Z}from"./api-address-CqS9QKi9.js";var ee=[["7f92f8afb8ec43bf81429cc1c9199cb1","AD学姐","御姐 · 女友感"],["fbe02f8306fc4d3d915e9871722a39d5","嘉岚3.0","柔和 · 顺滑"],["faccba1a8ac54016bcfc02761285e67f","温柔动听女声","温柔 · 舒缓"],["6ce7ea8ada884bf3889fa7c7fb206691","御女茉莉","御女 · 轻柔"],["5c353fdb312f4888836a9a5680099ef0","女大学生","日常 · 明亮"],["a1417155aa234890aab4a18686d12849","毕业季温情女学生","温情 · 柔和"],["bf6c479f5a384b8d857310030035824b","活力女声","自然 · 叙事"],["57eab548c7ed4ddc974c4c153cb015b2","女主播","亲切 · 清晰"],["b7f6ea6bf21246de894f6b9b499add43","陶衿","沉稳 · 温柔"],["e46d11a7ce9147de9eca8f4c778d1883","工商旅游001女","清晰 · 专业"],["c5c17c9709384ba9a4b294662a2af0b1","千早爱音","清亮 · 少女"],["0eb38bc974e1459facca38b359e13511","赛马娘","元气 · 偏快"],["54a5170264694bfc8e9ad98df7bd89c3","丁真","温和 · 松弛"],["c7cbda1c101c4ce8906c046f01eca1a2","董宇辉","温暖 · 沉稳"],["4f201abba2574feeae11e5ebf737859e","王琨声音模型","清晰 · 干练"],["59cb5986671546eaa6ca8ae6f29f6d22","央视配音","专业 · 旁白"],["dd43b30d04d9446a94ebe41f301229b5","宣传片（大气浑厚）","低沉 · 浑厚"],["6fc59d2b56cf402eb572934114c8d8aa","仿真人男声（故事旁白）","沉稳 · 叙事"],["21082ac382d945e29aea354e90380f11","仿真人男声（日常活力）","自然 · 热情"],["b4bdf5dc66004241a21ff2df165bf442","影视解说","有张力 · 自信"],["bbfff76fd7c74f35a04a33366574f2d6","江湖","沉稳 · 书卷气"],["80cf680e668c44fc8d5795f80d903f7a","贾小军","纪录片 · 低沉"],["ca8fb681ce2040958c15ede5eef86177","郑翔洲","干练 · 有力"],["7c66db6e457c4d53b1fe428a8c547953","郭德纲","松弛 · 口语"]].map(([o,l,u],d)=>{const m=d<12;return{value:o,name:l,gender:m?"female":"male",tags:[m?"女声":"男声",u]}});function te(o,l){const u=o.trim().toLowerCase();return ee.filter(d=>(!l||d.gender===l)&&`${d.name} ${d.tags.join(" ")}`.toLowerCase().includes(u))}function ne(o,l=N){let u;function d(){u?.abort(),u=null}return{cancel:d,async run(m){d();const a=new AbortController;u=a,o("loading");try{const b=await l(m,a.signal);u===a&&o("results",b)}catch(b){u===a&&o("failed",void 0,b)}finally{u===a&&(u=null)}}}}var se=`<template id="connection">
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
`,t=o=>document.getElementById(o),s={recommended:"推荐音色",noRecommendations:"推荐里没有匹配的音色，可以试试在线搜索。",searching:"正在搜索在线音色…",online:o=>o?`在线音色 · ${o}`:"没有找到匹配的音色，试试别的关键词。",dirty:"请先保存上方的连接设置。",invalidModel:"请输入有效的模型 ID。使用 Fish 官方地址时，请从建议列表中选择。",favorited:o=>`已收藏「${o}」`,alreadySaved:o=>`「${o}」已在我的音色里`,defaultVoice:o=>`已用「${o}」朗读`,renamed:o=>`已改名为「${o}」`,removed:o=>`已移除「${o}」`,playback:"试听",favorite:"收藏",favoriteSaved:"已收藏",use:"设为默认",current:"默认朗读",rename:"改名",remove:"移除"};function ce({showView:o,report:l,preview:u,pending:d,save:m}){let a,b="",y=!1,L,h,C,K;function R(e,n="",c=!1){const r=t(e);r.textContent=n,r.dataset.error=String(c)}const O=ne((e,n,c)=>{h=e,C=c,e==="results"&&(L=n),g()},(e,n)=>N(e,n,a));function g(){const e=L??te(t("query").value,b);R("search-status",h==="loading"?s.searching:h==="failed"?C?.message??U.catalogUnavailable:L?s.online(e.length):e.length?s.recommended:s.noRecommendations,h==="failed"),t("recommendations").hidden=!y,P(t("results"),e,!1)}function P(e,n,c){const r=e.contains(document.activeElement)?document.activeElement:null,S=new Set(a.favorites.map(i=>i.value)),w=a.defaultVoice;e.replaceChildren(...n.map(i=>{const F=document.createElement("li");F.className="voice-row";const q=document.createElement("div"),_=document.createElement("strong");if(_.textContent=i.name,q.append(_),i.tags?.length){const f=document.createElement("small");f.textContent=i.tags.slice(0,3).join(" · "),q.append(f)}const A=document.createElement("div");A.className="voice-actions";function k(f,T,Y,z=!1){const v=document.createElement("button");v.type="button",v.dataset.action=T,v.dataset.voice=i.value,v.textContent=f,v.setAttribute("aria-label",`${f}：${i.name}`),v.disabled=z,v.addEventListener("click",Y),A.append(v)}if(k(s.playback,"preview",()=>B(i)),c){if(w===i.value){const f=document.createElement("span");f.className="current",f.textContent=s.current,A.append(f)}else k(s.use,"default",()=>m({defaultVoice:i.value},{message:s.defaultVoice(i.name)}));k(s.rename,"rename",()=>M(i)),k(s.remove,"remove",()=>m(Q(a,i.value),{message:s.removed(i.name)}))}else{const f=S.has(i.value);k(f?s.favoriteSaved:s.favorite,"favorite",()=>j(i),f)}return F.append(q,A),F})),r&&[...e.querySelectorAll("button")].find(i=>!i.disabled&&i.dataset.voice===r.dataset.voice&&i.dataset.action===r.dataset.action)?.focus({preventScroll:!0})}function V(){const e=a.favorites;t("favorite-count").textContent=e.length||"",t("no-favorites").hidden=e.length!==0,P(t("saved-voices"),e,!0)}function I(){return{baseUrl:t("address").value.trim(),connection:t("delivery").value,apiKey:t("key").value.trim(),model:t("model").value.trim()}}function E(){return a&&Object.entries(I()).some(([e,n])=>n!==a[e])}function p(e=!1){e&&(t("address").value=a.baseUrl,t("delivery").value=a.connection,t("key").value=a.apiKey,t("model").value=a.model);for(const n of["address","delivery","key","model","reset-address"])t(n).disabled=!a||d()==="connection";t("save-connection").disabled=!!d()||!E()}function j(e,n){if(!a||d())return;const{value:c,name:r}=e,S=a,w=J(S,{value:c,name:r});if(!w.favorites){l(s.alreadySaved(S.favorites.find(i=>i.value===c).name));return}m(w,{message:s.favorited(r),afterSave:n})}function M(e){!a||d()||(K=e.value,t("rename-name").value=e.name,t("rename-voice").showModal(),t("rename-name").select())}function B(e){if(!(!a||d())){if(E()||!a.apiKey){l(E()?s.dirty:U.keyRequired,!0),o("connection"),t(E()?"save-connection":"key").focus();return}l(),u.start(e)}}function D(){if(!a||d()==="connection")return;const{baseUrl:e,connection:n}=I();if(e!==a.baseUrl||n!==a.connection){l(s.dirty,!0),o("connection"),t("save-connection").focus();return}l(),y=!0,O.run({query:t("query").value,language:t("language").value,gender:b,sort:t("sort").value}).catch(c=>console.error("[Fish TTS]",c))}function x(){O.cancel(),y=!1,L=void 0,h=void 0,C=void 0,g()}for(const e of H)t("models").append(new Option(e,e));t("delivery").append(new Option("浏览器直连",$.direct),new Option("由酒馆发送",$.server)),window.addEventListener("pagehide",O.cancel),t("key").addEventListener("input",()=>p()),t("model").addEventListener("input",()=>p()),t("delivery").addEventListener("change",()=>p()),Z(G,()=>p()),t("connection").addEventListener("submit",e=>{if(e.preventDefault(),!E())return;const n=I();let c;try{c=X(n.baseUrl,n.connection===$.server)}catch{l(U.invalidAddress,!0),t("address").focus();return}if(!W(c,n.model)){l(s.invalidModel,!0),t("model").focus();return}const r=a;m(n,{section:"connection",afterSave(){u.stop(),(r.baseUrl!==n.baseUrl||r.connection!==n.connection)&&x()}})});for(const e of document.querySelectorAll("[data-gender]"))e.addEventListener("click",()=>{b=e.dataset.gender;for(const n of document.querySelectorAll("[data-gender]"))n.setAttribute("aria-pressed",String(n===e));y?D():g()});t("search").addEventListener("submit",e=>{e.preventDefault(),D()}),t("query").addEventListener("input",()=>{y||g()});for(const e of["language","sort"])t(e).addEventListener("change",D);return t("recommendations").addEventListener("click",x),t("browse-voices").addEventListener("click",()=>o("library")),t("add-voice").addEventListener("submit",e=>{e.preventDefault();const n=t("voice-id").value,c=t("voice-name").value,r=n.trim();r&&j({value:r,name:c.trim()||r},()=>{t("voice-id").value===n&&t("voice-name").value===c&&t("add-voice").reset()})}),t("cancel-rename").addEventListener("click",()=>t("rename-voice").close()),t("rename-form").addEventListener("submit",e=>{e.preventDefault();const n=t("rename-name").value.trim();if(!n)return;const c=a.favorites.map(r=>r.value===K?{...r,name:n}:r);t("rename-voice").close(),m({favorites:c},{message:s.renamed(n)})}),{refreshControls:p,update(e,n){a=e,p(!n||Object.hasOwn(n,"baseUrl")),(!n||Object.hasOwn(n,"favorites")||Object.hasOwn(n,"defaultVoice"))&&(V(),g())}}}export{se as markup,ce as mount};
