import{n as Y,t as se}from"./async-errors-C4kfchr9.js";import{t as P}from"./image-save-core-DYDr6ZYc.js";import{A as je,At as M,Ct as w,E as $e,Ot as Ie,U as Te,Yt as j,a as De,k as re,lt as Be,o as ze}from"./gallery-cache-EUw7AR7e.js";import{C as ne,E as le}from"./character-forms-DaxGaDVQ.js";import{u as Ge}from"./character-reference-files-C08b2xiD.js";import{t as C}from"./gallery-image-codec-DmOMOV2D.js";import{u as qe,z as ie}from"./draw-common-CPjdWase.js";import{t as Pe}from"./textarea-autofit-OixiAzbB.js";import{a as Me,i as _e,r as Ue}from"./agent-settings-surface-DcdZSbfT.js";import{a as Je,c as Oe,i as He,l as Re,n as Ye,o as Ve,r as We,s as Ke}from"./api-preset-page-VtTlDDtV.js";import{d as Xe,i as Qe,o as Ze}from"./last-tab-DsmBCczj.js";function pt({getSettingsDocument:E,updateStatusText:h,runSaveButtonTask:_,withSaveTimeout:S,onCharacterChange:U=()=>{},danbooruReady:L,buildChatGalleryCallbacks:V,mountCharacterReference:W,getWorldbooks:K=()=>w().worldbooks,setWorldbooks:X=i=>{w().worldbooks=i}}){const i=globalThis.document,f=e=>E()?.getElementById(e),g=e=>E()?.querySelector(e),Q=e=>Array.from(E()?.querySelectorAll(e)||[]),oe=e=>f(e)?.value||"",de=(e,a)=>{const t=f(e);t&&(t.value=String(a))};let b=null,B=null,N=null;function ce(e,a){return V?V(e,a):{onUse:(t,s,l)=>Y(l?.savedUrl?ie(s,l,{slotId:t}):qe(s,t),{source:import.meta.url,operation:"useGalleryImage"}),onSave:se(async(t,s)=>{const l=await re(t);l&&await ie(a,l,{slotId:e,savedUrl:s}),await A()},{source:import.meta.url,operation:"saveGalleryImage"}),onDelete:A,onBecameEmpty:A}}function Z(e=0){return!Number.isFinite(e)||e<=0?"0 MB":`${(e/1024/1024).toFixed(1)} MB`}function z(){const e=g("#sd-gallery-save-as-jpeg-metadata-row");e&&(e.style.display=g("#sd-gallery-save-as-jpeg")?.checked===!0?"flex":"none")}async function A(){const e=f("sd-gallery-container"),a=f("sd-gallery-empty"),t=f("sd-gallery-count"),s=f("sd-gallery-size"),l=f("sd-gallery-cache-days");if(!e||!a||!t||!s)return;l&&(l.value=String(w().cacheDays)),z(),e.textContent="加载中...",a.style.display="none";let r={};try{r=await $e()}catch(c){console.warn("[Draw settings] getGallerySummary failed:",c)}const n=Object.keys(r),o=n.reduce((c,p)=>c+(r[p]?.count||0),0),u=n.reduce((c,p)=>c+(r[p]?.totalSize||0),0);if(t.textContent=String(o),s.textContent=Z(u),!n.length){e.textContent="",a.style.display="block";return}n.sort((c,p)=>(r[p].latestTimestamp||0)-(r[c].latestTimestamp||0)),e.replaceChildren();for(const c of n){const p=r[c],m=p.slots||{},y=Object.keys(m).sort((T,O)=>(m[O]?.latestTimestamp||0)-(m[T]?.latestTimestamp||0)),v=i.createElement("div");v.className="gallery-char-card";const x=i.createElement("div");x.className="gallery-char-head";const d=i.createElement("div");d.className="gallery-char-name",d.textContent=c;const $=i.createElement("div");$.className="gallery-char-meta",$.textContent=`${p.count||0} 张 · ${y.length} 组 · ${Z(p.totalSize||0)}`,x.append(d,$);const I=i.createElement("div");I.className="gallery-slots",y.slice(0,8).forEach((T,O)=>{const D=i.createElement("button");D.type="button",D.className="gallery-slot-btn",D.addEventListener("click",se(async()=>{await Te(m[T].latestImgId,ce,A)},{source:import.meta.url,operation:"callback"}));const G=i.createElement("img");G.className="gallery-slot-thumb",G.alt="",re(m[T]?.latestImgId).then(q=>{q&&(G.src=je(q))}).catch(q=>{console.warn({source:import.meta.url,operation:"renderGalleryManagement"},q)});const H=i.createElement("div");H.className="gallery-slot-title",H.textContent=`图组 ${O+1}`;const R=i.createElement("div");R.className="gallery-slot-sub",R.textContent=`${m[T]?.count||1} 个版本`,D.append(G,H,R),I.appendChild(D)}),v.append(x,I),e.appendChild(v)}}function ee({keepEmpty:e=!1}={}){const a=new Map((w().characterTags||[]).map(t=>[String(t.id||""),t]).filter(([t])=>t));return Q(".sd-char-card").map((t,s)=>{const l={...a.get(String(t.dataset.characterId||""))||{}};return delete l.groupId,We({...l,id:t.dataset.characterId||`sd-char-${Date.now()}-${s}`,enabled:Oe(t),name:String(t.querySelector('[data-sd-char-field="name"]')?.value||"").trim(),aliases:String(t.querySelector('[data-sd-char-field="aliases"]')?.value||"").split(",").map(r=>r.trim()).filter(Boolean),type:String(t.querySelector('[data-sd-char-field="type"]')?.value||"girl").trim()||"girl",appearance:String(t.querySelector('[data-sd-char-field="appearance"]')?.value||"").trim(),negativeTags:String(t.querySelector('[data-sd-char-field="negativeTags"]')?.value||"").trim(),danbooruTag:L?String(t.querySelector('[data-sd-char-field="danbooruTag"]')?.value||"").trim():l.danbooruTag,outfits:ne(t.querySelector('[data-sd-char-field="outfits"]')?.value||""),dynamicStates:ne(t.querySelector('[data-sd-char-field="dynamicStates"]')?.value||"")},t,{keepEmpty:e})}).filter(t=>e||t.name||t.appearance||t.danbooruTag||t.negativeTags||t.aliases.length||t.outfits?.length||t.dynamicStates?.length||t.forms?.length)}function pe(){return b?b.getCharacters():ee()}function me(){return b?b.getGroups():w().characterGroups||[]}function F(){const e=E(),a=g("#sd-shared-character-list"),t=g("#sd-shared-character-toolbar");return!e||!a||!t?null:(b?.document===e||(b?.destroy(),B?.dispose(),B=Pe(a),b=Ve({document:e,listHostCharacters:Me,getActiveAvatars:_e,listElement:a,toolbarElement:t,searchInput:g("#sd-char-search"),readCharacters:ee,renderCard:he,renderEmpty:ve,onChange:U,notify:{success:s=>j.success(s),warning:s=>j.warning(s),error:s=>j.error(s)}})),b)}function ue(){fe(),b?.destroy(),b=null,B?.dispose(),B=null}function ye(){const e=E(),a=g("#sd-group-preset-root"),t=b;return!e||!a||!t?null:N?.document===e?(N.render(),N):(N?.destroy(),N=Ye({document:e,container:a,getLibrary:()=>t.getLibrary(),syncGroupEnabled:(s,l)=>t.syncGroupEnabled(s,l),runtime:Ue,settings:{get:w},toast:(s,l)=>{(j[l]||j.info).call(j,s)}}),N)}function fe(){N?.destroy(),N=null}function ge(e=[],a){const t=F();t&&t.render({characters:e,groups:a??t.getGroups()})}function ve(){const e=i.createElement("div");e.className="char-empty sd-char-empty";const a=i.createElement("i");a.className="fa-solid fa-user-plus";const t=i.createElement("strong");t.textContent="暂无角色配置";const s=i.createElement("p");return s.textContent="添加角色，保存外貌与服装标签。",e.append(a,t,s),e}function he({character:e,ordinal:a}){const t=a-1,s=i.createElement("details");s.className="sd-char-card",s.open=!e.name,s.dataset.characterId=String(e.id||`sd-char-${t+1}`);const l=i.createElement("summary");l.className="sd-char-card-header";const r=i.createElement("div");r.className="sd-char-card-title";const n=i.createElement("i");n.className="fa-solid fa-user-group";const o=i.createElement("span");o.textContent=e.name||`角色 ${t+1}`,r.append(n,o);const u=i.createElement("button");u.className="btn btn-danger btn-sm",u.type="button",u.dataset.sdCharDelete=s.dataset.characterId;const c=i.createElement("i");c.className="fa-solid fa-trash";const p=i.createElement("span");p.textContent="删除",u.append(c,p);const m=i.createElement("div");m.className="btn-group";const y=Ke(i,s,{enabled:e.enabled!==!1,label:`角色 ${t+1}${e.name?` ${e.name}`:""}`});if(m.append(y),L){const d=i.createElement("button");d.className="btn btn-sm",d.type="button",d.dataset.sdCharDanbooru=s.dataset.characterId,L()||(d.disabled=!0,d.style.opacity="0.35");const $=i.createElement("i");$.className="fa-solid fa-magnifying-glass";const I=i.createElement("span");I.textContent="Danbooru",d.append($,I),m.append(d)}m.append(u),l.append(r,m);const v=i.createElement("div");v.className="form-row",v.append(k("角色名","name",e.name||"","例如 芙蕾雅"),k("类型","type",e.type||"girl","例如 girl / boy"));const x=k("形态名称（可选）","formName",e.formName||"","形态名称");if(s.append(l,v,...W?[W(E(),e)]:[],k("别名（逗号分隔）","aliases",(e.aliases||[]).join(", "),"例如 小芙, Freya"),x,He({document:i,createField:k,values:e}),...L?[k("Danbooru Tag","danbooruTag",e.danbooruTag||"","可选，用于兼容原有角色提示逻辑")]:[],k("服装参考（每行一套，行首加 # 停用）","outfits",le(e.outfits||[]),"校服 = white shirt, pleated skirt",{multiline:!0}),k(`${Ze.title}（每行一条，行首加 # 停用）`,"dynamicStates",le(e.dynamicStates||[]),"脸红 = blush, looking away",{multiline:!0}),Je({document:i,forms:e.forms||[],createField:k})),L){const d=i.createElement("div");d.className="danbooru-panel hidden",d.dataset.charId=s.dataset.characterId,s.appendChild(d)}return s.appendChild(Xe(i)),s.addEventListener("input",d=>{d.target.dataset.sdCharField==="name"&&(o.textContent=d.target.value||`角色 ${t+1}`)}),s}function k(e,a,t,s,l={}){const r=i.createElement("div");r.className="form-group";const n=i.createElement("label");n.className="form-label",n.textContent=e,r.appendChild(n);const o=i.createElement(l.multiline?"textarea":"input");return o.className="input",o.dataset[l.dataKey||"sdCharField"]=a,o.placeholder=s,l.multiline?(o.rows=1,o.setAttribute("data-autofit",""),o.textContent=String(t||"")):(o.type="text",o.value=String(t||"")),r.appendChild(o),r}function be(){F()?.addCharacter()}function xe(){const e=F(),a=e?e.getCharacters({keepEmpty:!0}):[];if(!a.length){j.warning("没有角色可清除");return}confirm(`确定清空全部 ${a.length} 个角色？分组会保留；点击“保存角色”前不会真正生效。`)&&e.clearCharacters()}function we(){F()?.openExportDialog()}async function Ee(e){const a=e?.files?.[0];try{a&&await F()?.importFile(a)}finally{e&&(e.value="")}}function ke(e=""){F()?.deleteCharacters([String(e||"")])}function te(e={start:"",end:""}){const a=f("sd-filter-rules-list");if(!a)return;const t=i.createElement("div");t.className="filter-rule-row";const s=i.createElement("input");s.type="text",s.placeholder="起始标记",s.value=String(e.start||""),s.dataset.sdFilterField="start";const l=i.createElement("span");l.className="rule-arrow",l.textContent="→";const r=i.createElement("input");r.type="text",r.placeholder="结束标记",r.value=String(e.end||""),r.dataset.sdFilterField="end";const n=i.createElement("input");n.type="checkbox",n.className="rule-keep",n.title="发给 AI",n.setAttribute("aria-label","发给 AI"),n.checked=e.keep===!0,n.dataset.sdFilterField="keep";const o=i.createElement("button");o.type="button",o.className="btn-del-rule",o.textContent="×",o.addEventListener("click",()=>t.remove()),t.append(Qe(i),s,l,r,n,o),a.appendChild(t)}function Ce(e=[]){const a=f("sd-filter-rules-list");a&&(a.textContent="",(Array.isArray(e)&&e.length?e:Ge).forEach(t=>te(t)))}function Se(){return Q("#sd-filter-rules-list .filter-rule-row").map(e=>{const a={start:String(e.querySelector('[data-sd-filter-field="start"]')?.value||"").trim(),end:String(e.querySelector('[data-sd-filter-field="end"]')?.value||"").trim()};return e.querySelector('[data-sd-filter-field="keep"]')?.checked&&(a.keep=!0),a}).filter(e=>e.start||e.end)}function Ne(e,a){const t=JSON.parse(e);if(!t.entries||typeof t.entries!="object")throw new Error("不是有效的世界书文件（缺少 entries 字段）");const s=[];for(const[l,r]of Object.entries(t.entries)){if(!r||typeof r!="object")continue;const n=String(r.content||"").trim();n&&s.push({uid:Number(l),comment:String(r.comment||""),key:Array.isArray(r.key)?r.key:r.key?[r.key]:[],keysecondary:Array.isArray(r.keysecondary)?r.keysecondary:[],constant:r.constant===!0,disable:r.disable===!0,content:n,order:r.order??100})}if(!s.length)throw new Error("世界书中无有效条目（所有条目缺少 content）");return{name:a,uploadedAt:Date.now(),entries:s}}async function ae(e){const a=K()||{},t=Array.isArray(a.uploadedBooks)?[...a.uploadedBooks]:[],s=[];let l=0;for(const r of Array.from(e||[])){if(!r.name.toLowerCase().endsWith(".json")){s.push(`${r.name}: 不是 .json 文件`);continue}try{const n=Ne(await r.text(),r.name),o=t.findIndex(u=>u.name===n.name);o>=0?t[o]=n:t.push(n),l++}catch(n){s.push(`${r.name}: ${n?.message||"解析失败"}`)}}if(X({...a,uploadedBooks:t}),J(t),l>0&&h("sd-worldbook-status","success",`已读取 ${l} 个世界书，请点击保存配置`),s.length){const r=f("sd-wb-entries");if(r){const n=r.ownerDocument.createElement("p");n.className="form-hint",n.style.color="var(--danger)",n.textContent=s.join(`
`),r.replaceChildren(n)}}}function J(e=[]){const a=f("sd-wb-uploaded-list");if(!a)return;const t=Array.isArray(e)?e:[];if(!t.length){const r=a.ownerDocument.createElement("p");r.className="form-hint",r.textContent="尚未上传世界书",a.replaceChildren(r);const n=f("sd-wb-entries");if(n){const o=n.ownerDocument.createElement("p");o.className="form-hint",o.textContent="请先上传世界书",n.replaceChildren(o)}return}const s=a.ownerDocument,l=t.map((r,n)=>{const o=Array.isArray(r.entries)?r.entries:[],u=o.filter(x=>!x.disable).length,c=s.createElement("div");c.className="wb-book-item",c.dataset.index=String(n);const p=s.createElement("span");p.className="wb-book-name",p.textContent=r.name||`世界书 ${n+1}`;const m=s.createElement("span");m.className="wb-book-count",m.textContent=`${u}/${o.length} 条目`;const y=s.createElement("button");y.className="wb-book-delete",y.dataset.index=String(n),y.type="button",y.title="移除";const v=s.createElement("i");return v.className="fa-solid fa-xmark",y.append(v),c.append(p,m,y),c});a.replaceChildren(...l),a.querySelectorAll(".wb-book-item").forEach(r=>{r.addEventListener("click",n=>{if(n.target.closest(".wb-book-delete"))return;const o=t[Number(r.dataset.index)];o&&Ae(o)})}),a.querySelectorAll(".wb-book-delete").forEach(r=>{r.addEventListener("click",n=>{n.stopPropagation();const o=K()||{},u=Array.isArray(o.uploadedBooks)?[...o.uploadedBooks]:[];u.splice(Number(r.dataset.index),1),X({...o,uploadedBooks:u}),J(u),h("sd-worldbook-status","","已移除，请点击保存配置")})})}function Ae(e){const a=f("sd-wb-entries");if(!a)return;const t=Array.isArray(e.entries)?e.entries:[];if(!t.length){const n=a.ownerDocument.createElement("p");n.className="form-hint",n.textContent=`${e.name||"世界书"}: 无条目`,a.replaceChildren(n);return}const s=a.ownerDocument,l=s.createElement("p");l.className="form-hint",l.style.marginBottom="8px",l.textContent=`${e.name||"世界书"} (${t.length} 条)`;const r=t.map(n=>{const o=n.disable?"disabled":n.constant?"constant":"normal",u=n.disable?"已禁用":n.constant?"常驻":"关键词触发",c=(n.key||[]).filter(Boolean).join(", "),p=s.createElement("div");p.className="wb-entry-item";const m=s.createElement("div");m.className=`wb-lamp ${o}`,m.title=u;const y=s.createElement("div");y.className="wb-entry-info";const v=s.createElement("div");if(v.className="wb-entry-title",v.textContent=n.comment||"(未命名)",y.append(v),c){const d=s.createElement("div");d.className="wb-entry-keys",d.textContent=`关键词: ${c}`,y.append(d)}const x=s.createElement("div");return x.className="wb-entry-preview",x.textContent=String(n.content||"").slice(0,200),y.append(x),p.append(m,y),p});a.replaceChildren(l,...r)}function Le(){const e=f("sd-wb-dropzone"),a=f("sd-wb-file-input");!e||!a||(e.addEventListener("click",()=>a.click()),e.addEventListener("dragover",t=>{t.preventDefault(),e.classList.add("dragover")}),e.addEventListener("dragleave",()=>e.classList.remove("dragover")),e.addEventListener("drop",t=>{t.preventDefault(),e.classList.remove("dragover"),t.dataTransfer?.files?.length&&Y(ae(t.dataTransfer.files),{source:import.meta.url,operation:"callback"})}),a.addEventListener("change",()=>{a.files?.length&&Y(ae(a.files),{source:import.meta.url,operation:"callback"}),a.value=""}))}function Fe(){g("#sd-gallery-refresh")?.addEventListener("click",async()=>{await A()}),g("#sd-gallery-save-cache-days")?.addEventListener("click",async e=>{const a=Ie(oe("sd-gallery-cache-days"),w().cacheDays);await _(e.currentTarget,()=>M(t=>{t.cacheDays=a},"自动清理设置已保存",{notify:!1,silent:!1}),{statusElementId:"sd-gallery-status",pendingText:"正在保存...",successText:`自动清理已设为 ${a} 天`,errorText:"保存失败，请重试"})&&de("sd-gallery-cache-days",a)}),g("#sd-gallery-save-as-jpeg")?.addEventListener("change",async e=>{const a=e.currentTarget,t=a.checked===!0;a.disabled=!0;const s=await S(M(l=>{l.saveAsJpeg=t},"已保存",{notify:!1,silent:!1}));h("sd-gallery-status",s?"success":"error",s?C.saved:C.saveFailed),a.checked=w().saveAsJpeg===!0,a.disabled=!1,z()}),g("#sd-gallery-save-as-jpeg-metadata")?.addEventListener("change",async e=>{const a=e.currentTarget,t=a.checked===!0;a.disabled=!0;const s=await S(M(l=>{l.saveAsJpegMetadata=t},"已保存",{notify:!1,silent:!1}));h("sd-gallery-status",s?"success":"error",s?C.saved:C.saveFailed),a.checked=w().saveAsJpegMetadata===!0,a.disabled=!1}),z(),Re({autoSave:g("#sd-gallery-auto-save"),folder:g("#sd-gallery-save-by-folder"),openButton:g("#sd-gallery-open-folder"),getSettings:w,saveSettings:e=>S(M(e,"已保存",{notify:!1,silent:!1})),report:(e,a)=>h("sd-gallery-status",e==="info"?"":e,a),openFolder:Be}),g("#sd-gallery-clear-expired")?.addEventListener("click",async()=>{h("sd-gallery-status","","正在清理...");try{h("sd-gallery-status","success",`已清理/瘦身 ${await ze(w().cacheDays)} 条`),await A()}catch(e){console.warn("[Draw settings] clearExpiredCache failed:",e),h("sd-gallery-status","error","清理失败，请重试")}}),g("#sd-gallery-clear-all")?.addEventListener("click",async()=>{if(confirm("确定清空全部图片记录？已保存到服务器的文件不会被删除。")){h("sd-gallery-status","","正在清空...");try{await De(),h("sd-gallery-status","success","已清空"),await A()}catch(e){console.warn("[Draw settings] clearAllCache failed:",e),h("sd-gallery-status","error","清空失败，请重试")}}})}return{bindGallery:Fe,renderGalleryManagement:A,syncJpegMetadataRow:z,ensureCharacterLibraryUi:F,destroyCharacterLibraryUi:ue,ensureGroupPresetBinding:ye,renderCharacterTagList:ge,get characterLibraryUi(){return b},getSharedCharacterTagsFromForm:pe,getSharedCharacterGroupsFromForm:me,addCharacterTagDraft:be,clearCharacterTagsDraft:xe,exportSharedCharacterTags:we,importSharedCharacterTags:Ee,deleteCharacterTagDraft:ke,renderFilterRuleRow:te,renderFilterRules:Ce,collectFilterRules:Se,renderUploadedBooks:J,bindWorldbookUploadEvents:Le}}function mt(E,{danbooru:h=!1}={}){const _={filter:`
                <details class="card prompt-advanced-card">
                    <summary class="prompt-card-header">
                        <div class="card-title"><i class="fa-solid fa-filter"></i> 消息过滤规则</div>
                        <span class="chain-toggle-icon" aria-hidden="true"></span>
                    </summary>
                    <p class="form-hint" style="margin-bottom:8px;">发送前过滤 RP 消息中匹配的思考块等干扰内容；起始留空表示从消息开头过滤；结束留空表示过滤到消息末尾。<br>默认匹配内容既不供 AI 读取，也不插入图片；勾选「发给 AI」后供 AI 读取，但不允许插入图片。常用于对话美化等。</p>
                    <div class="filter-rule-head" aria-hidden="true"><span>发给 AI</span></div>
                    <div id="sd-filter-rules-list"></div>
                    <div class="btn-group" style="margin-top:8px;">
                        <button id="sd-filter-add" class="btn btn-sm">+ 添加规则</button>
                        <button id="sd-filter-reset" class="btn btn-sm">恢复默认</button>
                    </div>
                    <div class="action-status-row">
                        <div class="btn-group">
                            <button id="sd-filter-save" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> 保存规则</button>
                        </div>
                        <div id="sd-filter-status" class="status-text"></div>
                    </div>
                </details>
`,worldbook:`
                <div class="view-header">
                    <h2 class="view-title">世界书</h2>

                </div>

                <div class="card">
                    <div class="card-title">酒馆当前世界书</div>
                    <label class="check-row"><input type="checkbox" id="sd-shared-use-worldinfo"> 使用酒馆当前世界书</label>
                    <p class="form-hint" style="margin-left:12px;">使用 SillyTavern 当前已启用的世界书，按酒馆原生规则扫描蓝灯、绿灯条目后注入。</p>
                </div>

                <div class="card">
                    <div class="card-title">画图上传世界书</div>
                    <label class="check-row"><input type="checkbox" id="sd-wb-enabled"> 启用画图上传世界书</label>
                    <p class="form-hint" style="margin-left:12px;">支持常驻、关键词、禁用的简化过滤；可与酒馆当前世界书同时开启。</p>
                    <p class="form-hint" style="margin-top:12px;">支持酒馆导出的 .json 世界书文件，可多选。</p>
                    <input type="file" id="sd-wb-file-input" multiple accept=".json" style="display:none;">
                    <div id="sd-wb-dropzone" class="wb-dropzone">
                        <i class="fa-solid fa-cloud-arrow-up" style="font-size:24px;opacity:0.5;"></i>
                        <p>点击或拖拽 .json 文件到此处</p>
                    </div>
                    <div id="sd-wb-uploaded-list" class="wb-book-list" style="margin-top:12px;"></div>
                </div>

                <div class="card">
                    <div class="card-title">过滤设置</div>
                    <div class="form-group">
                        <label class="form-label">过滤模式</label>
                        <select id="sd-wb-filter-mode" class="input">
                            <option value="auto">自动 (简化关键词过滤)</option>
                            <option value="all_active">全部激活条目</option>
                        </select>
                        <p class="form-hint">自动模式：常驻条目始终注入；普通条目按关键词匹配；禁用条目排除。该过滤是画图模块简化规则，不完全等同酒馆原生世界书。</p>
                    </div>
                </div>

                <div class="card">
                    <div class="card-title">条目预览</div>
                    <p class="form-hint">点击已上传的世界书可预览其条目</p>
                    <div id="sd-wb-entries" class="wb-entry-list">
                        <p class="form-hint">请先上传世界书</p>
                    </div>
                </div>

                <div class="action-status-row">
                    <div class="btn-group">
                        <button class="btn btn-primary" type="button" data-sd-save-shared="" data-sd-status="sd-worldbook-status"><i class="fa-solid fa-floppy-disk"></i> 保存配置</button>
                    </div>
                    <div id="sd-worldbook-status" class="status-text"></div>
                </div>
`,characters:`
                <div class="view-header">
                    <h2 class="view-title">角色标签</h2>

                </div>

                <div class="char-management-layout sticky-tools"><div class="char-quick-tools"><input aria-label="搜索角色" id="sd-char-search" type="text" class="input" placeholder="搜索角色、别名或标签"><button id="sd-shared-char-add" class="btn btn-sm" type="button"><i class="fa-solid fa-plus"></i> 添加角色</button><button class="btn btn-sm btn-primary" type="button" data-sd-save-shared=""><i class="fa-solid fa-floppy-disk"></i> 保存角色</button></div>
                    <details class="draw-disclosure char-library-options"><summary>角色库设置</summary><aside class="char-management-sidebar">
                        <div class="card">
                            <div class="card-title">角色概览</div>
                            <div class="char-summary-grid">
                                <div class="char-summary-item">
                                    <div class="char-summary-label">总角色数</div>
                                    <div id="sd-draw-summary-characters-side" class="char-summary-value accent">0</div>
                                </div>
                                <div class="char-summary-item">
                                    <div class="char-summary-label">当前预设</div>
                                    <div id="sd-draw-summary-preset" class="char-summary-value">默认</div>
                                </div>
                            </div>
                        </div>
                        <div class="card">
                            <div class="card-title">导入与导出</div>
                            <div class="btn-group">

                                <button id="sd-shared-char-clear" class="btn btn-danger btn-sm" type="button"><i class="fa-solid fa-trash-can"></i> 清除全部</button>
                                <button id="sd-shared-char-export" class="btn btn-sm" type="button"><i class="fa-solid fa-upload"></i> 导出</button>
                                <label class="btn btn-sm" style="cursor:pointer;"><i class="fa-solid fa-download"></i> 导入<input type="file" id="sd-shared-char-import" accept=".json" style="display:none;"></label>

                            </div>
                            <p class="form-hint" style="margin-top:10px;">角色名、别名、外观、服装参考、动态标签、角色负向标签都会被画图流程直接使用。</p>
                        </div>
                        <div class="card">
                            <div id="sd-group-preset-root"></div>
                        </div>
${h?`                        <div class="card">
                            <div class="card-title">Danbooru 资源库</div>
                            <label class="check-row">
                                <input type="checkbox" id="sd-danbooru-local">
                                <span>启用本地角色库</span>
                            </label>
                            <div id="sd-danbooru-local-status" class="status-text">未加载</div>
                            <p class="form-hint">启用后可离线搜索角色官方 tag，并自动填入固定外貌。</p>
                        </div>
`:""}
                    </aside></details>

                    <section class="char-management-main">
                        <div class="card char-list-card">
                            <div class="char-list-card-header">
                                <div>
                                    <div class="card-title">角色列表</div>

                                </div>
                                <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">

                                    <div id="sd-draw-character-result-count" class="char-list-count">0 / 0</div>
                                </div>
                            </div>
                            <div id="sd-shared-character-toolbar"></div>
                            <div class="char-list-body">
                                <div id="sd-shared-character-list" class="char-grid"></div>
                            </div>
                        </div>
                    </section>
                </div>
`,gallery:`
                <div class="view-header">
                    <h2 class="view-title">图片管理</h2>

                </div>

                <div class="card" style="margin-bottom:20px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;">
                        <div style="display:flex;gap:32px;">
                            <div style="text-align:center;">
                                <div style="font-size:28px;font-weight:700;color:var(--accent);" id="sd-gallery-count">0</div>
                                <div style="font-size:11px;color:var(--text-secondary);margin-top:2px;">图片数量</div>
                            </div>
                            <div style="text-align:center;">
                                <div style="font-size:28px;font-weight:700;" id="sd-gallery-size">0 MB</div>
                                <div style="font-size:11px;color:var(--text-secondary);margin-top:2px;">占用空间</div>
                            </div>
                        </div>
                        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                            <div style="display:flex;align-items:center;gap:6px;background:var(--bg-input);padding:6px 10px;border-radius:8px;border:1px solid var(--border);">
                                <span style="font-size:12px;color:var(--text-secondary);">自动清理</span>
                                <input id="sd-gallery-cache-days" type="number" class="input" style="width:50px;padding:4px 6px;min-height:28px;text-align:center;" value="3" min="1" max="30">
                                <span style="font-size:12px;color:var(--text-secondary);">天</span>
                                <button id="sd-gallery-save-cache-days" class="btn btn-sm btn-icon" style="min-height:28px;width:28px;padding:0;"><i class="fa-solid fa-check"></i></button>
                            </div>
                            <div id="sd-gallery-status" class="status-text" style="flex:1 1 220px;min-width:180px;margin-top:0;"></div>
                            <button id="sd-gallery-clear-expired" class="btn btn-sm"><i class="fa-solid fa-broom"></i> 清理过期</button>
                            <button id="sd-gallery-clear-all" class="btn btn-sm btn-danger"><i class="fa-solid fa-trash"></i> 清空全部</button>
                            <button id="sd-gallery-refresh" class="btn btn-sm"><i class="fa-solid fa-arrows-rotate"></i> 刷新</button>
                        </div>
                    </div>
                    <div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-top:12px;font-size:12px;color:var(--text-secondary);">
                        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                            <input id="sd-gallery-save-as-jpeg" type="checkbox" aria-describedby="sd-gallery-jpeg-hint">
                            <span data-gallery-jpeg-label></span>
                        </label>
                        <span id="sd-gallery-jpeg-hint" data-gallery-jpeg-hint></span>
                    </div>
                    <div id="sd-gallery-save-as-jpeg-metadata-row" style="display:none;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-top:6px;padding-left:22px;font-size:12px;color:var(--text-secondary);">
                        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                            <input id="sd-gallery-save-as-jpeg-metadata" type="checkbox" aria-describedby="sd-gallery-jpeg-metadata-hint">
                            <span data-gallery-jpeg-metadata-label></span>
                        </label>
                        <span id="sd-gallery-jpeg-metadata-hint" data-gallery-jpeg-metadata-hint></span>
                    </div>
                    <div style="display:grid;gap:8px;margin-top:8px;font-size:12px;color:var(--text-secondary);">
                        <div>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input id="sd-gallery-auto-save" type="checkbox" aria-describedby="sd-gallery-auto-save-hint">
                                <span data-image-save-auto-label></span>
                            </label>
                            <span id="sd-gallery-auto-save-hint" data-image-save-auto-hint style="display:block;margin-left:22px;"></span>
                        </div>
                        <div>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input id="sd-gallery-save-by-folder" type="checkbox" aria-describedby="sd-gallery-save-by-folder-hint">
                                <span data-image-save-folder-label></span>
                            </label>
                            <span id="sd-gallery-save-by-folder-hint" data-image-save-folder-hint style="display:block;margin-left:22px;"></span>
                        </div>
                        <div><button id="sd-gallery-open-folder" class="btn btn-sm" type="button">打开文件夹</button></div>
                    </div>
                </div>

                <div id="sd-gallery-container" class="gallery-grid"></div>
                <div id="sd-gallery-empty" class="gallery-empty" style="display:none;">
                    <i class="fa-solid fa-images"></i>
                    <div>暂无图片</div>
                    <p>楼层里生成的配图会出现在这里，点击缩略图可打开共享图库查看历史版本</p>
                </div>
`};for(const S of E.querySelectorAll("[data-draw-shared-section]"))S.innerHTML=_[S.dataset.drawSharedSection];for(const[S,U]of[["gallery-jpeg-label",C.label],["gallery-jpeg-hint",`${C.hint} ${C.warning}`],["gallery-jpeg-metadata-label",C.keepMetadataLabel],["gallery-jpeg-metadata-hint",C.keepMetadataHint],["image-save-auto-label",P.autoLabel],["image-save-auto-hint",P.autoHint],["image-save-folder-label",P.folderLabel],["image-save-folder-hint",P.folderHint]])E.querySelectorAll(`[data-${S}]`).forEach(L=>{L.textContent=U})}export{pt as n,mt as t};
