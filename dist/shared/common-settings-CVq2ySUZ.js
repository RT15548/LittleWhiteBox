var W=`<template id="reading">
    <h2>朗读设置</h2>
    <form>
        <fieldset disabled>
            <div class="tts-common-options">
                <label><input type="checkbox" name="autoSpeak"> AI 回复后自动朗读</label>
                <label><input type="checkbox" name="showFloorButton"> 显示楼层播放器</label>
                <label><input type="checkbox" name="showFloatingButton"> 显示悬浮播放器</label>
            </div>
            <label class="tts-common-speed" for="tts-common-speed">语速
                <input id="tts-common-speed" type="range" name="speed" min="0.5" max="2" step="0.1">
                <output for="tts-common-speed"></output>
            </label>
            <h3>文本过滤</h3>
            <p>适用于自动、楼层和悬浮朗读。起始或结束可以单独留空。</p>
            <div class="tts-common-rule-header">
                <strong>跳过区间</strong>
                <button type="button" data-add-rule="skipRanges">添加跳过规则</button>
            </div>
            <div data-rules="skipRanges"></div>
            <div class="tts-common-rule-header">
                <label><input type="checkbox" name="readRangesEnabled"> 只读区间（仅朗读匹配内容）</label>
                <button type="button" data-add-rule="readRanges">添加只读规则</button>
            </div>
            <div data-rules="readRanges"></div>
            <div class="tts-common-actions">
                <button class="tts-common-primary" type="submit">保存朗读设置</button>
                <span role="status"></span>
            </div>
        </fieldset>
    </form>
</template>

<template id="cache">
    <h2>本机缓存</h2>
    <dl class="tts-common-stats">
        <div><dt>缓存条数</dt><dd data-stat="count">—</dd></div>
        <div><dt>占用空间</dt><dd data-stat="sizeMB">—</dd></div>
        <div><dt>命中</dt><dd data-stat="hits">—</dd></div>
        <div><dt>未命中</dt><dd data-stat="misses">—</dd></div>
    </dl>
    <form>
        <fieldset disabled>
            <div class="tts-common-limits">
                <label>保留天数<input type="number" name="days" min="1" required></label>
                <label>最大条数<input type="number" name="maxEntries" min="10" required></label>
                <label>最大容量 (MB)<input type="number" name="maxMB" min="10" step="any" required></label>
            </div>
            <div class="tts-common-actions">
                <button class="tts-common-primary" type="submit">保存缓存设置</button>
                <span role="status" data-cache-save-status></span>
            </div>
        </fieldset>
    </form>
    <div class="tts-common-actions">
        <button type="button" data-cache-action="refresh">刷新统计</button>
        <button type="button" data-cache-action="clear-expired">清理过期</button>
        <button type="button" data-cache-action="clear-all">清空本机缓存</button>
        <span role="status" data-cache-action-status></span>
    </div>
</template>

<template id="guide">
    <section class="tts-common-guide">
        <div data-guide-slot="setup"></div>
        <h3>开始朗读</h3>
        <p>AI 每次回复完会自动朗读。也可以点回复旁的播放器随时开始、暂停或重读。自动朗读开关和语速在「朗读设置」。</p>
        <h3>只读想听的部分</h3>
        <p>想跳过状态栏，在「朗读设置 → 文本过滤」添加跳过规则；想只读对白，勾选「只读区间」并添加规则。改完保存朗读设置。</p>
        <details>
            <summary>进阶：给段落换音色、加情绪</summary>
            <p>不用这些写法也能正常朗读。想让不同段落用不同声音或语气时，让 AI 在要读的那段前面另起一行写：</p>
            <p><code>[tts:speaker=音色名;emotion=情绪;context=语气提示]</code></p>
            <p>每条指令开始新的一段。三项只写需要的，用分号隔开；音色填「我的音色」里的名字，省略则用默认音色。</p>
            <p>正文里写 <code>[voice:情绪:要读的话]</code> 会显示成语音气泡，点一下用默认音色播放，情绪可以省略。</p>
            <div data-guide-slot="directives"></div>
        </details>
    </section>
</template>

<template id="rule">
    <div class="tts-common-rule">
        <input type="text" name="start" aria-label="起始" placeholder="起始">
        <input type="text" name="end" aria-label="结束" placeholder="结束">
        <button type="button" data-remove-rule>删除</button>
    </div>
</template>
`,O=window.location.origin;function q(s,a){window.parent.postMessage({type:`xb-tts:${s}`,payload:a},O)}function $(s){window.addEventListener("message",a=>{if(a.source!==window.parent||a.origin!==O)return;const{type:d,payload:o}=a.data??{};typeof d=="string"&&d.startsWith("xb-tts:")&&s(d.slice(7),o)})}function _(s){const a=new Map;let d=0;return $((o,c)=>{if(o==="config"&&s(c,null),o!=="config-saved"&&o!=="config-save-error")return;const i=a.get(c.requestId);i&&(a.delete(c.requestId),o==="config-saved"?(s(c,i.patch),i.resolve(c)):i.reject(new Error(c.message)))}),{ready:()=>q("ready"),save(o){return new Promise((c,i)=>{const b=++d;a.set(b,{patch:o,resolve:c,reject:i}),q("save-config",{requestId:b,patch:o})})}}}var l=Object.freeze({emptyRules:"暂无规则",saved:"已保存",cacheUpdated:"统计已刷新",cacheCleared:"本机缓存已清空",expiredCleared:s=>`已清理 ${s} 条过期录音`,confirmClear:"清空所有语音后端在本机保存的录音？之后再播放需要重新合成。",cacheFailed:"无法清理本机缓存，请重试。",statsUnavailable:"无法读取缓存统计，请重试。"}),L=["autoSpeak","showFloorButton","showFloatingButton","readRangesEnabled"],y=["skipRanges","readRanges"],M=["days","maxEntries","maxMB"];function T({reading:s,cache:a,guide:d,guidePart:o=()=>null,save:c,readSpeed:i,speedPatch:b}){const j=new DOMParser().parseFromString(W,"text/html"),w=e=>j.getElementById(e).content.cloneNode(!0);for(const[e,t]of Object.entries({reading:s,cache:a,guide:d}))t.classList.add("tts-common-settings"),t.append(w(e));for(const e of d.querySelectorAll("[data-guide-slot]")){const t=o(e.dataset.guideSlot);t?e.replaceWith(t):e.remove()}const m=s.querySelector("form"),g=a.querySelector("form"),v=m.elements.namedItem("speed"),U=m.querySelector("output"),C=()=>{U.textContent=`${Number(v.value).toFixed(1)}x`};v.addEventListener("input",C);const S=Object.fromEntries(y.map(e=>[e,s.querySelector(`[data-rules="${e}"]`)]));function E(e,t={start:"",end:""}){const n=w("rule").firstElementChild;for(const r of["start","end"])n.querySelector(`[name="${r}"]`).value=t[r]??"";return e.append(n),n}function k(e){if(e.childElementCount)return;const t=document.createElement("p");t.dataset.emptyRules="",t.textContent=l.emptyRules,e.append(t)}for(const e of y){const t=S[e],n=s.querySelector(`[data-add-rule="${e}"]`);n.addEventListener("click",()=>{t.querySelector("[data-empty-rules]")?.remove(),E(t).querySelector("input").focus()}),t.addEventListener("click",r=>{const u=r.target.closest("[data-remove-rule]");if(!u)return;const f=u.parentElement,x=f.nextElementSibling||f.previousElementSibling;f.remove(),k(t),(x?.querySelector("[data-remove-rule]")??n).focus()})}function R(e){for(const t of L)m.elements.namedItem(t).checked=e[t];v.value=i(e),C();for(const t of y){const n=S[t];n.replaceChildren();for(const r of e[t])E(n,r);k(n)}}function N(){const e=Object.fromEntries(L.map(t=>[t,m.elements.namedItem(t).checked]));for(const t of y)e[t]=Array.from(S[t].querySelectorAll(".tts-common-rule"),n=>({start:n.querySelector('[name="start"]').value.trim(),end:n.querySelector('[name="end"]').value.trim()})).filter(n=>n.start||n.end);return{...e,...b(Number(v.value))}}function A(e){for(const t of M)g.elements.namedItem(t).value=e.cache[t]}function F(e){for(const t of a.querySelectorAll("[data-stat]")){const n=t.dataset.stat;t.textContent=e?n==="sizeMB"?`${e[n]} MB`:e[n]:"—"}}function I(e,t,n){const r=e.querySelector("fieldset"),u=e.querySelector('[role="status"]');return e.addEventListener("submit",async f=>{if(f.preventDefault(),r.disabled)return;const x=t();r.disabled=!0,u.textContent="";try{n(await c(x)),u.textContent=l.saved}catch(P){u.textContent=P.message}finally{r.disabled=!1}}),()=>{r.disabled=!1}}const z=I(m,N,R),D=I(g,()=>({cache:Object.fromEntries(M.map(e=>[e,g.elements.namedItem(e).valueAsNumber]))}),A),p=a.querySelector("[data-cache-action-status]"),B=[...a.querySelectorAll("[data-cache-action]")],h=e=>{for(const t of B)t.disabled=!e};for(const e of B)e.addEventListener("click",()=>{const t=e.dataset.cacheAction;t==="clear-all"&&!window.confirm(l.confirmClear)||(h(!1),p.textContent="",q("cache-action",{action:t}))});return $((e,t)=>{e==="cache-result"&&(h(!0),F(t.stats),t.failed?p.textContent=l.cacheFailed:t.action==="refresh"?p.textContent=t.stats?l.cacheUpdated:l.statsUnavailable:p.textContent=t.action==="clear-all"?l.cacheCleared:l.expiredCleared(t.removed))}),h(!1),e=>{R(e),A(e),F(e.cacheStats),p.textContent=e.cacheStats?"":l.statsUnavailable,z(),D(),h(!0)}}export{q as i,_ as n,$ as r,T as t};
