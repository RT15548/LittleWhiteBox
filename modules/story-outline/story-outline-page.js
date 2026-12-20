import { mountTextApiSettings } from '../text-api/settings-ui.js';
import { DOMPurify } from '../../../../../../lib.js';
import { tryParseJson } from '../../shared/common/json-candidate.js';
const D = { stage: 0, deviationScore: 0, simulationTarget: 5, meta: { truth: null, onion_layers: null, timeline: null, user_guide: null }, world: {}, maps: { outdoor: { nodes: [] }, indoor: null }, sceneSetup: null, contacts: { strangers: [], contacts: [{ name: "{{characterName}}", avatar: "", color: "#555", location: "在线", info: "", online: true, worldbookUid: "__CHARACTER_CARD__", messages: [], summarizedCount: 0 }] } };
let charSmsHistory = { messages: [], summarizedCount: 0, summaries: {} };
const $ = (t) => document.getElementById(t), $$ = (t) => document.querySelectorAll(t), isMob = () => innerWidth <= 550, escHtml = (t) => t.replace(/[&<>"']/g, ((t2) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[t2])), h = (t) => escHtml(String(t ?? "")), stripXml = (t) => t ? t.replace(/<(\w+)[^>]*>[\s\S]*?<\/\1>/g, "").replace(/<[^>]+\/?>/g, "").trim() : "", parseLinks = (t) => h(t).replace(/\*\*([^*]+)\*\*/g, '<span class="loc-lk" data-loc="$1">$1</span>'), PARENT_ORIGIN = (() => {
  try {
    return new URL(document.referrer).origin;
  } catch {
    return window.location.origin;
  }
})(), post = (t, e = {}) => parent.postMessage({ source: "LittleWhiteBox-OutlineFrame", type: t, ...e }, PARENT_ORIGIN), syncSimDueUI = () => {
  const t = (Number(D.simulationTarget) || 0) <= 0;
  $("btn-simulate")?.classList.toggle("btn-due", t), $("world-sim-ok")?.classList.toggle("btn-due", t);
}, BtnState = { load: (t, e) => {
  t.disabled = true, t._o = t.innerHTML, t.innerHTML = DOMPurify.sanitize(`<i class="fa-solid fa-spinner fa-spin"></i> ${e}`);
}, reset: (t, e) => {
  t.disabled = false, t.innerHTML = DOMPurify.sanitize(e || t._o);
} }, Req = { _p: {}, _id: 0, create(t) {
  const e = t + "_" + ++this._id;
  return this._p[t] = { id: e }, e;
}, get(t) {
  return this._p[t];
}, match(t) {
  const e = t?.split("_")[0];
  return this._p[e]?.id === t ? this._p[e] : null;
}, set(t, e) {
  Object.assign(this._p[t] || {}, e);
}, clear(t) {
  delete this._p[t];
} }, openM = (t) => $(t).classList.add("act"), closeM = (t) => $(t).classList.remove("act"), dirMap = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0], northeast: [1, -1], northwest: [-1, -1], southeast: [1, 1], southwest: [-1, 1] };
let playerLocation = "未知", curNode = null, drag = false, scale = 1, offX = 0, offY = 0, seed = 123456789, nodes = [], lines = [], anim = false, chatTgt = null, invTgt = null, selLoc = null, selectedMapValue = "current";
const inner = $("inner"), svg = $("lines"), mapWrap = $("mapWrap"), popup = $("mob-pop"), chat = $("chat"), sidePop = $("side-pop"), rand = () => (seed = (9301 * seed + 49297) % 233280) / 233280, getCurInside = () => D.maps?.indoor?.[playerLocation] || null, snaps = () => [$("pop-hd")?.offsetHeight || 0, 0.3 * innerHeight, 0.65 * innerHeight];
let popH = 0, popDrag = false, popSY = 0, popSH = 0, popLv = 1;
const getStoredTheme = () => localStorage.getItem("lwb-theme") || "light", setTheme = (t) => {
  document.documentElement.setAttribute("data-theme", t), localStorage.setItem("lwb-theme", t);
}, toggleTheme = () => {
  const t = "dark" === getStoredTheme() ? "light" : "dark";
  setTheme(t);
};
(() => {
  const t = getStoredTheme();
  "dark" === t && setTheme("dark");
})();
$("btn-theme")?.addEventListener("click", toggleTheme);
const inds = popup.querySelectorAll(".pop-h-ind span"), setPopH = (t) => {
  const e = snaps();
  popH = Math.max(e[0], Math.min(0.85 * innerHeight, t)), popup.style.height = popH + "px", popLv = e.map(((t2, e2) => [e2, Math.abs(popH - t2)])).sort(((t2, e2) => t2[1] - e2[1]))[0][0], inds.forEach(((t2, e2) => t2.classList.toggle("act", e2 === popLv)));
}, snapTo = (t) => {
  popLv = Math.max(0, Math.min(2, t)), setPopH(snaps()[popLv]);
}, openPop = (t = 1) => {
  popup.classList.add("act"), snapTo(t);
};
$("side-pop-handle").onclick = () => sidePop.classList.toggle("act"), $("pop-hd").onmousedown = (t) => {
  popDrag = true, popSY = t.clientY, popSH = popH || snaps()[1], popup.classList.add("drag"), t.preventDefault();
}, $("pop-hd").ontouchstart = (t) => {
  t.preventDefault(), popDrag = true, popSY = t.touches[0].clientY, popSH = popH || snaps()[1], popup.classList.add("drag");
}, document.onmousemove = (t) => {
  popDrag && setPopH(popSH + popSY - t.clientY);
}, document.ontouchmove = (t) => {
  popDrag && t.touches.length && (t.preventDefault(), setPopH(popSH + popSY - t.touches[0].clientY));
};
const endDrag = () => {
  popDrag && (popDrag = false, popup.classList.remove("drag"), snapTo(popLv));
};
document.onmouseup = endDrag, document.ontouchend = endDrag, document.ontouchcancel = endDrag;
const bindLinks = (t) => t.querySelectorAll(".loc-lk").forEach(((t2) => t2.onclick = (e) => {
  e.stopPropagation();
  const s = t2.dataset.loc, o = nodes.find(((t3) => t3.name === s));
  if (o) return panTo(o), void showInfo(o);
  const a = getCurInside(), n = a?.nodes?.find(((t3) => t3.name === s));
  n && ($("info-t").textContent = n.name, $("info-c").textContent = n.info || "暂无信息...", $("tip").classList.add("show"), $("btn-goto").classList.remove("show"), isMob() && ($("mob-info-t").textContent = n.name, $("mob-info-c").textContent = n.info || "暂无信息...", popup.classList.contains("act") || openPop(1)));
})), bindFold = (t) => t.querySelector(".fold-h").onclick = () => t.classList.toggle("exp");
$$(".modal-bd,.modal-x,.m-cancel").forEach(((t) => t.onclick = () => t.closest(".modal").classList.remove("act")));
const cardId = '__CHARACTER_CARD__';
const target = ({ worldbook, worldbookUid }) => ({ worldbook, worldbookUid });
const matches = (contact, ref) => !!contact && !!ref && contact.worldbook === ref.worldbook && contact.worldbookUid === ref.worldbookUid;
const contactsForSave = () => D.contacts.contacts.filter(c => c.worldbookUid !== cardId);
const busySms = () => !!Req.get('sms') || !!Req.get('loadsms');
function renderMsgs() {
    if (!chatTgt) return;
    const messages = chatTgt.messages || [], count = chatTgt.summarizedCount || 0;
    const pending = Req.get('sms');
    const items = messages.map((m, i) =>
        (count && i === count ? '<div class="chat-divider">—— 以上为已总结消息 ——</div>' : '') +
        '<div class="chat-msg ' + (m.type === 'sent' ? 'sent' : 'recv') + '"><div>' + h(m.text) + '</div></div>');
    if (pending?.tgt === chatTgt && pending.text) {
        items.push('<div class="chat-msg sent"><div>' + h(pending.text) + '</div></div><div class="chat-msg recv typing">正在输入…</div>');
    }
    $('chat-msgs').innerHTML = DOMPurify.sanitize(items.join('') || '<div class="chat-emp">暂无消息，开始聊天吧</div>');
    $('chat-msgs').scrollTop = $('chat-msgs').scrollHeight;
    $('chat-in').disabled = $('chat-send').disabled = $('chat-clr').disabled = busySms();
    $('chat-back').disabled = messages.length <= count || busySms();
    $('chat-compress').disabled = messages.length - count < 2 || busySms();
}

function openChat(contact) {
    // Reopening the same conversation joins the in-flight send. Loading
    // another snapshot here would race the reply and show the older history.
    const sending = Req.get('sms')?.tgt;
    chatTgt = matches(sending, contact) ? sending : { ...contact };
    $('chat-av').textContent = contact.avatar;
    $('chat-av').style.background = contact.color;
    $('chat-nm').textContent = contact.name;
    $('chat-st').textContent = contact.online ? '● 在线' : contact.location;
    $('chat-in').value = '';
    chat.classList.add('act');
    if (chatTgt === sending) {
        Req.clear('loadsms');
        renderMsgs();
        return;
    }
    const requestId = Req.create('loadsms');
    Req.set('loadsms', { tgt: chatTgt });
    renderMsgs();
    post('LOAD_SMS_HISTORY', { requestId, ...target(contact) });
}

function sms(type, extra = {}) {
    if (!chatTgt || busySms()) return;
    const requestId = Req.create('sms');
    Req.set('sms', { tgt: chatTgt, text: extra.userMessage });
    post(type, { requestId, ...target(chatTgt), ...extra });
    renderMsgs();
}

function sendMsg() {
    const userMessage = $('chat-in').value.trim();
    if (!userMessage || busySms()) return;
    sms('SEND_SMS', { userMessage });
    $('chat-in').value = '';
}
$('chat-x').onclick = () => { chat.classList.remove('act'); chatTgt = null; };
$('chat-back').onclick = () => sms('EDIT_SMS');
$('chat-clr').onclick = () => {
    if (chatTgt && confirm('确认清空与 ' + chatTgt.name + ' 的短信？')) sms('EDIT_SMS', { clear: true });
};
$('chat-compress').onclick = () => {
    if (confirm('确认压缩未总结的短信？')) sms('COMPRESS_SMS');
};
$('chat-send').onclick = sendMsg;
const chatIn = $("chat-in");
["keydown", "keypress", "keyup"].forEach(((t) => chatIn.addEventListener(t, ((t2) => t2.stopPropagation())))), chatIn.addEventListener("keydown", ((t) => {
  "Enter" !== t.key || t.shiftKey || (t.preventDefault(), sendMsg());
}));
const openInv = (t) => {
  invTgt = t, selLoc = null, $("inv-t").textContent = `邀请：${t.name}`, $("loc-list").innerHTML = DOMPurify.sanitize((D.maps.outdoor?.nodes || []).map(((t2) => `<div class="loc-i" data-n="${h(t2.name)}"><div class="loc-i-nm">${h(t2.name)}</div><div class="loc-i-info">${h(t2.info || "")}</div></div>`)).join("")), $$("#loc-list .loc-i").forEach(((t2) => t2.onclick = () => {
    $$("#loc-list .loc-i").forEach(((t3) => t3.classList.remove("sel"))), t2.classList.add("sel"), selLoc = t2.dataset.n;
  })), openM("m-invite");
};
$("inv-ok").onclick = () => {
  if (!selLoc || !invTgt) return;
  const t = $("inv-ok");
  BtnState.load(t, "询问中...");
  const requestId = Req.create('invite');
  Req.set('invite', { contact: invTgt });
  post('SEND_INVITE', { requestId, ...target(invTgt), targetLocation: selLoc });
};
let addCtState = { uid: "", name: "", keys: [] };
const resetAddCt = (clearUid = true) => {
  Req.clear("uidck");
  addCtState = { uid: "", name: "", keys: [] }, clearUid && ($("add-uid").value = ""), $("add-name").value = "", $("add-name").innerHTML = '<option value="">-- 请选择 --</option>', $("name-select-group").style.display = "none", $("uid-check-err").classList.remove("vis"), $("add-ct-ok").disabled = true, BtnState.reset($("btn-check-uid"), '<i class="fa-solid fa-search"></i> 检查');
}, showUidErr = (t) => {
  $("uid-check-err").textContent = t, $("uid-check-err").classList.add("vis");
};
$('add-book').onchange = $('add-uid').oninput = () => resetAddCt(false);
$("btn-check-uid").onclick = () => {
  const t = $("add-uid").value.trim();
  t ? ($("uid-check-err").classList.remove("vis"), BtnState.load($("btn-check-uid"), "检查中"), $("name-select-group").style.display = "none", $("add-ct-ok").disabled = true, addCtState.uid = t, post("CHECK_WORLDBOOK_UID", { uid: t, worldbook: $("add-book").value, requestId: Req.create("uidck") })) : showUidErr("请输入UID");
}, $("btn-add-ct").onclick = () => {
  resetAddCt(), openM("m-add-ct");
}, $("add-ct-ok").onclick = () => {
  const t = addCtState.uid || $("add-uid").value.trim(), e = addCtState.name || $("add-name").value.trim();
  if (t && e) post('ADD_CONTACT', { uid: t, name: e, worldbook: addCtState.worldbook });
};
const genAddCt = (strangerName, strangerInfo, btn, npcType) => {
    if (Req.get('npcgen')) return;
    BtnState.load(btn, '添加中');
    const requestId = Req.create('npcgen');
    Req.set('npcgen', { btn });
    post('GENERATE_NPC', { requestId, strangerName, strangerInfo, npcType });
};
$("btn-refresh-strangers").onclick = () => {
  const t = $("btn-refresh-strangers");
  BtnState.load(t, "");
  const e = Req.create("extract");
  Req.set("extract", { btn: t }), post("EXTRACT_STRANGERS", { requestId: e });
}, $("world-gen-ok").onclick = () => {
  const t = $("world-gen-ok"), e = $("world-gen-status");
  BtnState.load(t, "生成中"), e.style.display = "block", e.textContent = "正在生成世界数据，请稍候...", post("GENERATE_WORLD", { requestId: Req.create("wgen"), playerRequests: $("world-gen-req").value.trim() });
}, $("world-sim-ok").onclick = () => {
  const t = $("world-sim-ok"), e = $("world-sim-status");
  BtnState.load(t, "推演中"), e.style.display = "block", e.style.color = "var(--ok)", e.textContent = "正在分析玩家行为并推演世界变化...", post("SIMULATE_WORLD", { requestId: Req.create("wsim") });
}, $("btn-deduce").onclick = () => openM("m-world-gen"), $("btn-simulate").onclick = () => openM("m-world-sim"), $("btn-side-menu-toggle").onclick = () => {
  const t = $("side-menu-panel"), e = $("btn-side-menu-toggle");
  t.classList.toggle("show"), e.classList.toggle("act", t.classList.contains("show"));
}, document.addEventListener("click", ((t) => {
  t.target.closest(".side-menu") || ($("side-menu-panel")?.classList.remove("show"), $("btn-side-menu-toggle")?.classList.remove("act"));
}));
$('goto-ok').onclick = () => {
  if (!curNode) return;
  BtnState.load($('goto-ok'), '前往中');
  post('SCENE_SWITCH', { requestId: Req.create('scene'), targetLocationName: curNode.name, playerAction: $('goto-task').value });
}, $("btn-gen-local-map").onclick = () => {
  const t = $("btn-gen-local-map");
  BtnState.load(t, "生成中");
  const e = Req.create("localmap");
  Req.set("localmap", { btn: t }), post("GENERATE_LOCAL_MAP", { requestId: e });
}, $("btn-refresh-local-map").onclick = () => {
  if (!playerLocation) return void showResultModal("提示", "请先生成世界数据", true);
  const t = $("btn-refresh-local-map"), e = D.maps?.indoor?.[playerLocation], s = e;
  if (!s) return void showResultModal("提示", "当前区域没有局部地图，请先生成", true);
  BtnState.load(t, "刷新中");
  const o = Req.create("localmaprf");
  Req.set("localmaprf", { btn: t, loc: playerLocation }), post("REFRESH_LOCAL_MAP", { requestId: o });
}, $("btn-gen-local-scene").onclick = () => {
  if (!playerLocation || "未知" === playerLocation) return void showResultModal("提示", "请先生成世界数据", true);
  const t = $("btn-gen-local-scene");
  BtnState.load(t, "生成中");
  const a = Req.create("localscene");
  Req.set("localscene", { btn: t, loc: playerLocation }), post("GENERATE_LOCAL_SCENE", { requestId: a });
}, $("btn-refresh-world-news").onclick = () => {
  const t = $("btn-refresh-world-news");
  if (!t) return;
  t.disabled = true, t._o = t._o ?? t.innerHTML, t.innerHTML = '<i class="fa-solid fa-rotate fa-spin"></i>';
  const e = Req.create("newsrf");
  Req.set("newsrf", { btn: t }), post("REFRESH_WORLD_NEWS", { requestId: e });
};
const dataKeys = [
    ['meta', '大纲', '世界真相、剧情层次和行动指南', () => D.meta],
    ['world', '世界资讯', '世界新闻等信息', () => D.world],
    ['outdoor', '大地图', '室外区域的地点和路线', () => D.maps.outdoor],
    ['indoor', '局部地图', '室内和局部场景', () => D.maps.indoor],
    ['sceneSetup', '区域剧情', '当前区域的剧情', () => D.sceneSetup],
    ['characterContactSms', '角色卡短信', '当前聊天的角色短信', () => charSmsHistory],
    ['strangers', '陌路人', '已遇见但未建立联系的角色', () => D.contacts.strangers],
    ['contacts', '联络人', '已添加的联系人', contactsForSave],
];
let gSet = { mode: "assist" }, dataCk = {}, editCtx = null, commSet = { historyCount: 50, npcPosition: 0, npcOrder: 100 }, promptDefaults = { jsonTemplates: {}, promptSources: {} }, promptStores = { global: { jsonTemplates: {}, promptSources: {} }, character: { jsonTemplates: {}, promptSources: {} } };
let savedChecks = {};
const renderDataList = () => {
  $("data-list").innerHTML = DOMPurify.sanitize(dataKeys.map((([t, e, s]) => `<div class="data-item ${dataCk[t] ? "sel" : ""}" data-k="${t}"><div class="data-ck"><i class="fa-solid fa-check"></i></div><div class="data-info"><div class="data-nm">${e}</div><div class="data-desc">${s}</div></div><button class="data-edit" data-k="${t}" title="编辑"><i class="fa-solid fa-pen"></i></button></div>`)).join("")), $$("#data-list .data-item").forEach(((t) => t.onclick = (e) => {
    if (e.target.closest(".data-edit")) return;
    const s = t.dataset.k;
    dataCk[s] = !dataCk[s], t.classList.toggle("sel", dataCk[s]);
  })), $$("#data-list .data-edit").forEach(((t) => t.onclick = (e) => {
    e.stopPropagation(), openDataEdit(t.dataset.k);
  }));
}, ADV_PROMPT_ITEMS = [["sms", "短信回复"], ["invite", "邀请回复"], ["npc", "NPC 生成"], ["importantNpc", "重要NPC生成"], ["stranger", "提取陌路人"], ["worldGenStep1", "大纲生成"], ["worldGenStep2", "世界生成"], ["worldSim", "世界推演（故事模式）"], ["worldSimAssist", "世界推演（辅助模式）"], ["worldNewsRefresh", "世界新闻刷新"], ["sceneSwitch", "场景切换"], ["localMapGen", "局部地图生成"], ["localMapRefresh", "局部地图刷新"], ["localSceneGen", "局部剧情生成"], ["summary", "总结压缩"]], advHasJsonTemplate = (t) => {
  const e = promptDefaults?.jsonTemplates || {};
  return Object.prototype.hasOwnProperty.call(e, t);
}, advGetScope = () => "global" === $("adv-scope")?.value ? "global" : "character", advStoreHasKey = (t, e) => {
  const s = ("global" === t ? promptStores.global : promptStores.character) || {};
  return !(!Object.prototype.hasOwnProperty.call(s?.promptSources || {}, e) && !Object.prototype.hasOwnProperty.call(s?.jsonTemplates || {}, e));
}, advGetPromptObj = (t, e = "character") => {
  const s = promptDefaults?.promptSources || {}, o = promptStores?.global?.promptSources || {}, a = promptStores?.character?.promptSources || {}, n = { ...s[t], ...o[t], ...(e === 'character' ? a[t] : {}) };
  return { u1: "string" == typeof n.u1 ? n.u1 : "", a1: "string" == typeof n.a1 ? n.a1 : "", u2: "string" == typeof n.u2 ? n.u2 : "", a2: "string" == typeof n.a2 ? n.a2 : "" };
}, advNormalizeSaveText = (t) => String(t ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n"), advGetJsonTemplate = (t, e = "character") => {
  const s = promptDefaults?.jsonTemplates || {}, o = promptStores?.global?.jsonTemplates || {}, a = promptStores?.character?.jsonTemplates || {};
  if (!(advHasJsonTemplate(t) || Object.prototype.hasOwnProperty.call(o, t) || Object.prototype.hasOwnProperty.call(a, t))) return "";
  const n = "global" === e ? Object.prototype.hasOwnProperty.call(o, t) ? o[t] : s[t] : Object.prototype.hasOwnProperty.call(a, t) ? a[t] : Object.prototype.hasOwnProperty.call(o, t) ? o[t] : s[t];
  return "string" == typeof n ? n : "";
}, advApplyToUI = (t, e = "character") => {
  const s = advGetPromptObj(t, e), o = (t2, e2) => {
    const s2 = $(t2);
    s2 && (s2.value = e2);
  };
  o("adv-u1", s.u1), o("adv-a1", s.a1), o("adv-u2", s.u2), o("adv-a2", s.a2), $("adv-json-wrap").style.display = "";
  const a = advGetJsonTemplate(t, e), n = $("adv-json");
  n && (n.value = String(a ?? "")), advUpdateVarHelp(t);
  const _n = $("adv-attr-notice");
  _n && (_n.style.display = t === "importantNpc" ? "" : "none");
}, advUpdateVarHelp = (t) => {
  $$(".adv-vars-group").forEach(((e) => {
    const s = String(e.dataset.advFor || "").split(",").map(((t2) => t2.trim())).filter(Boolean);
    e.style.display = !s.length || s.includes(t) ? "" : "none";
  }));
}, advBuildEdits = () => {
  const t = (t2) => advNormalizeSaveText($(t2)?.value ?? "");
  return { prompt: { u1: t("adv-u1"), a1: t("adv-a1"), u2: t("adv-u2"), a2: t("adv-a2") }, jsonTemplate: advNormalizeSaveText($("adv-json")?.value ?? "") };
}, advInit = () => {
  const t = $("adv-key");
  if (!t || t._inited) return;
  t._inited = true, t.innerHTML = DOMPurify.sanitize(ADV_PROMPT_ITEMS.map((([t2, e2]) => `<option value="${t2}">${e2} (${t2})</option>`)).join("")), t.onchange = () => advApplyToUI(t.value, advGetScope());
  const e = $("adv-scope");
  e && !e._inited && (e._inited = true, e.onchange = () => {
    const t2 = $("adv-key")?.value;
    t2 && advApplyToUI(t2, advGetScope());
  });
}, advOpen = () => {
  advInit();
  const t = $("adv-key"), e = t?.value || ADV_PROMPT_ITEMS[0]?.[0];
  if (e) {
    const t2 = $("adv-scope");
    t2 && (t2.value = advStoreHasKey("character", e) ? "character" : "global"), advApplyToUI(e, advGetScope());
  }
  openM("m-adv-prompts");
}, advSaveTo = (t) => {
  advInit();
  const e = $("adv-key")?.value;
  if (!e) return;
  const { prompt: s, jsonTemplate: o } = advBuildEdits();
  post("SAVE_PROMPTS", { scope: t, key: e, prompt: s, jsonTemplate: o });
}, advReset = () => {
  advInit();
  const t = $("adv-key")?.value;
  t && (post("SAVE_PROMPTS", { scope: advGetScope(), key: t, reset: true }));
}, parseJsonLoose = (t) => {
  const e = String(t ?? "").trim();
  if (!e) throw new Error("空内容");
  const candidate = tryParseJson(e);
  if (candidate.ok) return candidate.value;
  const s = e.match(/```[^\n]*\n([\s\S]*?)\n```/);
  if (s?.[1]) {
    const t2 = s[1].trim();
    const candidate = tryParseJson(t2);
    if (candidate.ok) return candidate.value;
  }
  const o = (t2, s2) => {
    const o2 = e.indexOf(t2), a2 = e.lastIndexOf(s2);
    return -1 === o2 || -1 === a2 || a2 <= o2 ? null : e.slice(o2, a2 + 1);
  }, a = o("{", "}") ?? o("[", "]");
  return a ? JSON.parse(a) : JSON.parse(e);
}, updateEditPreview = () => {
  const t = $("data-edit-preview");
  t && (t.style.display = "none", t.textContent = "");
}, setEditContent = (t, e) => {
  $("data-edit-title").textContent = t, $("data-edit-ta").value = e, $("data-edit-err").classList.remove("vis"), updateEditPreview(), openM("m-data-edit");
}, openDataEdit = (t) => {
  const e = dataKeys.find((([e2]) => e2 === t));
  e && (editCtx = { type: "characterContactSms" === t ? "charSms" : "data", key: t }, setEditContent(`编辑 - ${e[1]}`, JSON.stringify(e[3](), null, 2)));
};
$("data-edit-save").onclick = () => {
  if (editCtx) try {
    const t = parseJsonLoose($("data-edit-ta").value);
    post('EDIT_DATA', { key: editCtx.key, value: t });
  } catch (t) {
    $("data-edit-err").textContent = `JSON错误: ${t.message}`, $("data-edit-err").classList.add("vis");
  }
}, $("data-edit-ta").addEventListener("input", updateEditPreview);
const showResultModal = (t, e, s = false, o = null) => {
  $("res-title").textContent = t, $("res-title").style.color = s ? "var(--err)" : "", $("res-msg").textContent = e;
  const a = $("res-record-box"), n = $("res-record");
  o ? (a.style.display = "block", n.textContent = "object" == typeof o ? JSON.stringify(o, null, 2) : String(o)) : (a.style.display = "none", n.textContent = "");
  const r = $("res-action");
  r.style.display = "none", r.textContent = "", r.onclick = null, openM("m-result");
};
const emptyGuideState = $('ug-state').textContent;
const emptyGuideAction = $('ug-actions').textContent.trim();
function render() {
  const t = D.world?.news || [];
  $("news-list").innerHTML = DOMPurify.sanitize(t.length ? t.map(((t2) => `<div class="fold"><div class="fold-h"><div><div class="news-t">${h(t2.title)}</div><div class="news-time">${h(t2.time || "")}</div></div><i class="fa-solid fa-chevron-down fold-a"></i></div><div class="fold-b news-b"><p>${h(t2.content)}</p></div></div>`)).join("") : '<div class="empty">暂无新闻</div>'), $$("#news-list .fold").forEach(bindFold);
  const guide = D.meta?.user_guide;
  const actions = Array.isArray(guide?.guides) ? guide.guides : [];
  $('ug-state').textContent = guide?.current_state || (guide ? '未知状态' : emptyGuideState);
  $('ug-actions').innerHTML = DOMPurify.sanitize(actions.map((action, index) =>
    `<div class="user-guide-action" data-idx="${index}">${index + 1}. ${h(action)}</div>`).join('') ||
    `<div class="user-guide-action">${guide ? '暂无行动指南' : h(emptyGuideAction)}</div>`);
  const s = (t2, e2) => (t2 || []).length ? t2.map(((t3) => `<div class="fold" data-name="${h(t3.name || "")}" data-info="${h(t3.info || "")}" data-uid="${h(t3.worldbookUid || "")}" data-book="${h(t3.worldbook || "")}"><div class="fold-h ct-hd fc"><div class="ct-av" style="background:${h(t3.color || "")}">${h(t3.avatar || "")}</div><div class="ct-info"><div class="ct-name">${h(t3.name || "")}</div><div class="ct-st">${t3.online ? "● 在线" : h(t3.location)}</div></div><i class="fa-solid fa-chevron-down fold-a"></i></div><div class="fold-b"><div class="ct-det">${t3.info ? `<div class="ct-info-text">${h(t3.info)}</div>` : ""}<div class="ct-acts">${e2 ? `<button class="btn btn-s btn-p fc add-btn" data-name="${h(t3.name || "")}" data-info="${h(t3.info || "")}" data-npctype="importantNpc"><i class="fa-solid fa-star"></i> 重要</button><button class="btn btn-s fc add-btn" data-name="${h(t3.name || "")}" data-info="${h(t3.info || "")}" data-npctype="npc"><i class="fa-solid fa-user-plus"></i> 背景板</button><button class="btn btn-s fc ignore-btn" data-name="${h(t3.name || "")}"><i class="fa-solid fa-eye-slash"></i> 忽略</button>` : `<button class="btn btn-s fc msg-btn" data-uid="${h(t3.worldbookUid || "")}" data-book="${h(t3.worldbook || "")}"><i class="fa-solid fa-message"></i> 短信</button><button class="btn btn-s btn-p fc inv-btn" data-uid="${h(t3.worldbookUid || "")}" data-book="${h(t3.worldbook || "")}"><i class="fa-solid fa-paper-plane"></i> 邀请</button>`}</div></div></div></div>`)).join("") : '<div class="empty">暂无</div>';
  if ($("sec-stranger").innerHTML = DOMPurify.sanitize(s(D.contacts.strangers, true)), $("sec-contact").innerHTML = DOMPurify.sanitize(s(D.contacts.contacts, false)), $$(".comm-sec .fold").forEach(bindFold), $$(".add-btn").forEach(((t2) => t2.onclick = (e2) => {
    e2.stopPropagation(), genAddCt(t2.dataset.name, t2.dataset.info || "", t2, t2.dataset.npctype || "npc");
  })), $$(".ignore-btn").forEach(((t2) => t2.onclick = (e2) => {
    e2.stopPropagation();
    post('IGNORE_STRANGER', { name: t2.dataset.name });
  })), $$(".msg-btn").forEach(((t2) => t2.onclick = (e2) => {
    e2.stopPropagation();
    const s2 = D.contacts.contacts.find(((e3) => e3.worldbookUid === t2.dataset.uid && (e3.worldbook || "") === t2.dataset.book));
    s2 && openChat(s2);
  })), $$(".inv-btn").forEach(((t2) => t2.onclick = (e2) => {
    e2.stopPropagation();
    const s2 = D.contacts.contacts.find(((e3) => e3.worldbookUid === t2.dataset.uid && (e3.worldbook || "") === t2.dataset.book));
    s2 && openInv(s2);
  })), "current" === selectedMapValue) {
    const t2 = getCurInside();
    $("side-desc").innerHTML = DOMPurify.sanitize(t2?.description ? `<div class="local-map-title">📍 ${h(playerLocation)}</div>` + parseLinks(t2.description) : parseLinks(D.maps?.outdoor?.description || ""));
  } else $("side-desc").innerHTML = DOMPurify.sanitize(parseLinks(D.maps?.outdoor?.description || ""));
  bindLinks($("side-desc")), $("mob-desc").innerHTML = "", renderMapSelector(), renderMap();
}
function renderMap() {
  const t = D.maps?.outdoor;
  if (seed = 123456789, inner.querySelectorAll(".item").forEach(((t2) => t2.remove())), svg.innerHTML = "", nodes = [], lines = [], !t?.nodes?.length) return;
  t.nodes.forEach(((t2, e2) => {
    const s2 = dirMap[t2.position] || [0, 0], o2 = Math.hypot(s2[0], s2[1]) || 1, a = 120 * (t2.distant || 1);
    nodes.push({ id: "n" + e2, name: t2.name, type: t2.type || "sub", pos: t2.position, distant: t2.distant || 1, x: s2[0] / o2 * a, y: s2[1] / o2 * a, data: t2 });
  }));
  const e = {};
  nodes.forEach(((t2) => (e[t2.pos] = e[t2.pos] || []).push(t2)));
  for (let t2 in e) {
    const s2 = e[t2];
    if (s2.length <= 1) continue;
    const o2 = dirMap[t2] || [0, 0], a = Math.hypot(o2[0], o2[1]) || 1, n = -o2[1] / a, r = o2[0] / a, i = (s2.length - 1) / 2;
    s2.sort(((t3, e2) => t3.distant - e2.distant)).forEach(((t3, e2) => {
      t3.x += n * (e2 - i) * 50, t3.y += r * (e2 - i) * 50;
    }));
  }
  for (let t2 = 0; t2 < 15; t2++) for (let t3 = 0; t3 < nodes.length; t3++) for (let e2 = t3 + 1; e2 < nodes.length; e2++) {
    const s2 = nodes[t3], o2 = nodes[e2], a = s2.x - o2.x, n = s2.y - o2.y, r = Math.hypot(a, n);
    if (r < 80 && r > 0) {
      const t4 = (80 - r) / r * 0.5;
      s2.x += a * t4, s2.y += n * t4, o2.x -= a * t4, o2.y -= n * t4;
    }
  }
  nodes.forEach(((t2) => {
    const e2 = document.createElement("div");
    e2.className = `item node-${t2.type}`, e2.id = t2.id, e2.textContent = "home" === t2.type ? "🏠 " + t2.name : t2.name, e2.style.cssText = `left:${t2.x + 2e3}px;top:${t2.y + 2e3}px`, e2.onclick = (e3) => {
      e3.stopPropagation(), curNode?.id === t2.id ? hideInfo() : showInfo(t2);
    }, inner.appendChild(e2);
  }));
  for (let t2 in e) {
    const s2 = e[t2].sort(((t3, e2) => t3.distant - e2.distant));
    for (let t3 = 0; t3 < s2.length - 1; t3++) lines.push([s2[t3], s2[t3 + 1]]);
  }
  const s = Object.values(e).map(((t2) => t2.sort(((t3, e2) => t3.distant - e2.distant))[0])).sort(((t2, e2) => Math.atan2(t2.y, t2.x) - Math.atan2(e2.y, e2.x)));
  s.forEach(((t2, e2) => lines.push([t2, s[(e2 + 1) % s.length]])));
  const o = (t2, e2) => lines.some((([s2, o2]) => s2 === t2 && o2 === e2 || s2 === e2 && o2 === t2));
  for (let t2 = 0, e2 = 0; e2 < Math.floor(nodes.length / 5) && t2 < 200; t2++) {
    const t3 = nodes[Math.floor(rand() * nodes.length)], s2 = nodes[Math.floor(rand() * nodes.length)];
    t3 === s2 || o(t3, s2) || (lines.push([t3, s2]), e2++);
  }
  drawLines();
}
function drawLines() {
  svg.innerHTML = "";
  const t = mapWrap.getBoundingClientRect();
  lines.forEach((([e, s]) => {
    const o = $(e.id), a = $(s.id);
    if (!o || !a) return;
    const n = o.getBoundingClientRect(), r = a.getBoundingClientRect(), i = document.createElementNS("http://www.w3.org/2000/svg", "line");
    i.setAttribute("x1", (n.left + n.width / 2 - t.left) / scale - offX / scale), i.setAttribute("y1", (n.top + n.height / 2 - t.top) / scale - offY / scale), i.setAttribute("x2", (r.left + r.width / 2 - t.left) / scale - offX / scale), i.setAttribute("y2", (r.top + r.height / 2 - t.top) / scale - offY / scale);
    const c = "main" === e.type && "main" === s.type || "home" === e.type || "home" === s.type;
    i.setAttribute("stroke", c ? "var(--c)" : "var(--c4)"), i.setAttribute("stroke-width", c ? "2" : "1"), c || i.setAttribute("stroke-dasharray", "4 3"), svg.appendChild(i);
  }));
}
const textApiEditor = mountTextApiSettings(document.getElementById('outline-text-api'), { feature: 'outline', namespace: 'LittleWhiteBox-OutlineFrame' });
$("btn-settings").onclick = () => {
  void textApiEditor.refresh();
  dataCk = { ...savedChecks };
  $("set-stage").value = D.stage || 0, $("set-deviation").value = D.deviationScore || 0, $("set-sim-target").value = D.simulationTarget ?? 5, $("set-mode").value = gSet.mode || "story", $("set-history-count").value = commSet.historyCount ?? 50, $("set-npc-position").value = commSet.npcPosition || 0, $("set-npc-order").value = commSet.npcOrder ?? 100, renderDataList(), syncSimDueUI(), openM("m-settings");
  for (const id of ['set-stage', 'set-deviation', 'set-sim-target']) $(id).defaultValue = $(id).value;
}, $("btn-adv-prompts").onclick = () => advOpen(), $("adv-save-global").onclick = () => advSaveTo("global"), $("adv-save-char").onclick = () => advSaveTo("character"), $("adv-reset").onclick = () => advReset(), $("set-save").onclick = () => {
  const number = (id, fallback, min, max) => {
    const value = parseInt($(id).value, 10);
    return Number.isNaN(value) ? fallback : Math.max(min, Math.min(value, max));
  };
  const changes = {};
  for (const [key, id, min, max] of [['stage', 'set-stage', 0, 10], ['deviationScore', 'set-deviation', 0, 100],
    ['simulationTarget', 'set-sim-target', -Infinity, Infinity]]) {
    if ($(id).value !== $(id).defaultValue) changes[key] = number(id, D[key], min, max);
  }
  post('SAVE_SETTINGS', { globalSettings: { mode: $('set-mode').value }, dataChecked: dataCk, changes,
    commSettings: { historyCount: number('set-history-count', 50, 0, 200),
      npcPosition: Number($('set-npc-position').value), npcOrder: number('set-npc-order', 100, 0, 1000) } });
}, $("btn-close").onclick = () => post("CLOSE_PANEL");
function resolveSave(type) {
  $('save-retry').disabled = $('save-discard').disabled = true;
  post(type);
}
$('save-retry').onclick = () => resolveSave('RETRY_SAVE');
$('save-discard').onclick = () => {
  if (confirm('停止重试？未保存的结果可能丢失，已写入的内容会保留。')) resolveSave('DISCARD_SAVE');
};
// eslint-disable-next-line no-restricted-syntax -- Rejects both foreign origins and windows before reading data.
window.addEventListener("message", ((t) => {
  if (t.origin !== PARENT_ORIGIN || t.source !== parent) return;
  if ("LittleWhiteBox" !== t.data?.source) return;
  const e = t.data, s = e.type;
  if (s === 'SAVE_PENDING') {
    $('save-reason').textContent = e.error;
    $('book-saved').hidden = !e.bookSaved;
    $('save-retry').disabled = $('save-discard').disabled = false;
    openM('m-save');
    return;
  }
  if (e.saveResolved || e.discarded) closeM('m-save');
  if ("LOAD_SETTINGS" === s) {
    const d = e.outlineData;
    gSet = e.globalSettings;
    commSet = e.commSettings;
    savedChecks = e.dataChecked;
    promptDefaults = e.promptConfig.defaults;
    promptStores = e.promptConfig.stores;
    $('adv-save-char').disabled = !e.canSaveCharacter;
    const books = $('add-book'), selected = books.value;
    books.replaceChildren();
    for (const name of e.books) {
      const option = document.createElement('option');
      option.value = option.textContent = name;
      books.appendChild(option);
    }
    if (e.books.includes(selected)) books.value = selected;
    charSmsHistory = e.characterContactSmsHistory;
    playerLocation = e.playerLocation;
    const name = e.characterCardName;
    const card = { name, avatar: name[0], color: '#555', location: d.cardWaitingAt || '在线', online: !d.cardWaitingAt, info: '角色卡联络人', worldbookUid: cardId };
    Object.assign(D, { stage: e.stage, deviationScore: e.deviationScore, simulationTarget: e.simulationTarget,
      meta: d.meta, world: d.world, maps: { outdoor: d.outdoor ?? { nodes: [] }, indoor: d.indoor },
      sceneSetup: d.sceneSetup, contacts: { contacts: [card, ...(d.contacts || [])], strangers: d.strangers || [] } });
    render();
    syncSimDueUI();
  } else if (s === 'BOARD_ERROR') {
    showResultModal('操作失败', e.error, true);
  } else if (s === 'EDIT_DATA_RESULT') {
    closeM('m-data-edit');
    editCtx = null;
  } else if (s === 'SAVE_SETTINGS_RESULT') {
    closeM('m-settings');
  } else if (s === 'ADD_CONTACT_RESULT') {
    closeM('m-add-ct');
  } else if (s === 'PROMPT_CONFIG_UPDATED') {
    promptStores = e.promptConfig.stores;
    closeM('m-adv-prompts');
  } else if ("CHECK_WORLDBOOK_UID_RESULT" === s) {
    if (BtnState.reset($("btn-check-uid"), '<i class="fa-solid fa-search"></i> 检查'), !Req.match(e.requestId)) return;
    if (e.error) return void showUidErr(e.error);
    if (!e.primaryKeys?.length) return void showUidErr("该条目没有主要关键字");
    addCtState.keys = e.primaryKeys;
    const t2 = $("add-name");
    addCtState.worldbook = e.worldbook;
    t2.innerHTML = DOMPurify.sanitize('<option value="">-- 请选择 --</option>' + e.primaryKeys.map(((t3) => `<option value="${h(t3)}">${h(t3)}</option>`)).join("")), t2.onchange = () => {
      addCtState.name = t2.value, $("add-ct-ok").disabled = !t2.value;
    }, $("name-select-group").style.display = "block", 1 === e.primaryKeys.length && (addCtState.name = e.primaryKeys[0], t2.value = addCtState.name, $("add-ct-ok").disabled = false);
  } else if (['LOAD_SMS_HISTORY_RESULT', 'SEND_SMS_RESULT', 'COMPRESS_SMS_RESULT', 'EDIT_SMS_RESULT'].includes(s)) {
    const pending = Req.match(e.requestId);
    if (!pending) return;
    const load = s === 'LOAD_SMS_HISTORY_RESULT';
    Req.clear(load ? 'loadsms' : 'sms');
    if (e.error) {
      if (!e.discarded && pending.tgt === chatTgt && pending.text) $('chat-in').value = pending.text;
      showResultModal('短信操作失败', e.error, true);
    } else if (pending.tgt === chatTgt) {
      const { messages, summarizedCount, summaries } = e.history ?? e;
      Object.assign(chatTgt, { messages, summarizedCount, summaries, worldbook: e.worldbook });
    }
    renderMsgs();
    if (chatTgt && !busySms()) $('chat-in').focus();
  } else if (s === 'GENERATE_NPC_RESULT' || s === 'EXTRACT_STRANGERS_RESULT') {
    const pending = Req.match(e.requestId);
    if (!pending) return;
    Req.clear(s === 'GENERATE_NPC_RESULT' ? 'npcgen' : 'extract');
    BtnState.reset(pending.btn);
    if (e.error) return showResultModal('操作失败', e.error, true);
    if (e.strangers) showResultModal('提取结果', e.strangers.length ? '已添加新的陌路人。' : '没有发现新的陌路人。', false, e.strangers);
    else showResultModal('添加成功', e.name + ' 已添加到联络人。', false, e.npcData);
  } else if ("GENERATE_WORLD_STATUS" === s) {
    if (!Req.match(e.requestId)) return;
    const t2 = $("world-gen-status");
    t2.style.display = "block", t2.style.color = "var(--ok)", t2.textContent = e.message;
  } else if ("GENERATE_WORLD_RESULT" === s) {
    if (!Req.match(e.requestId)) return;
    Req.clear("wgen");
    const t2 = $("world-gen-ok"), s2 = $("world-gen-status");
    if (BtnState.reset(t2, '<i class="fa-solid fa-wand-magic-sparkles"></i> 开始生成'), e.error) {
      s2.style.display = "none";
      showResultModal("世界生成失败", e.error, true);
      if (e.retryStep2) {
        const e2 = $("res-action");
        e2.style.display = "inline-block", e2.textContent = "仅重试第二步", e2.onclick = () => {
          closeM("m-result");
          const e3 = Req.create("wgen");
          BtnState.load(t2, "重试中"), s2.style.display = "block", s2.style.color = "var(--ok)", s2.textContent = "准备重试 Step 2/2...", post("RETRY_WORLD_GEN_STEP2", { requestId: e3 });
        };
      }
      return;
    }
    closeM('m-world-gen');
    s2.style.display = 'none';
    $('world-gen-req').value = '';
    selectedMapValue = 'current';
    hideInfo();
    render();
    showResultModal('生成成功', '新的世界和地图已保存。', false, e.worldData);
  } else if (s?.endsWith('_RESULT') && e.requestId) {
    const pending = Req.match(e.requestId);
    if (!pending) return;
    const key = e.requestId.split('_')[0];
    Req.clear(key);
    const btn = pending.btn ?? $({ invite: 'inv-ok', scene: 'goto-ok', wsim: 'world-sim-ok' }[key]);
    if (btn) BtnState.reset(btn);
    if (key === 'wsim') $('world-sim-status').style.display = 'none';
    if (e.error) return showResultModal('操作失败', e.error, true);
    if (key === 'invite') {
      closeM('m-invite');
      showResultModal(e.inviteData.accepted ? '邀请成功' : '邀请被拒', e.inviteData.reply);
      const contact = D.contacts.contacts.find(c => matches(c, e));
      if (contact) openChat(contact);
    } else if (key === 'scene') {
      closeM('m-goto');
      hideInfo();
      switchMapView('current');
      if (e.sceneData.scoreDelta) showResultModal('切换成功', '当前偏离分数：' + D.deviationScore, false, e.sceneData);
    } else if (key === 'wsim') {
      closeM('m-world-sim');
      showResultModal('推演成功', '世界已更新，当前阶段：' + D.stage, false, e.simData);
    } else if (key === 'newsrf') showResultModal('刷新成功', '世界新闻已更新。', false, e.news);
    else if (e.sceneSetup) showResultModal('生成成功', '局部剧情已生成。', false, e.sceneSetup);
    else if (e.localMapData) {
      switchMapView('current');
      showResultModal('地图已更新', playerLocation, false, e.localMapData);
    }
  }
}));
const updateTf = () => {
  inner.style.transform = `translate(${offX}px,${offY}px) scale(${scale})`, $("zoom-ind").textContent = Math.round(100 * scale) + "%", requestAnimationFrame(drawLines);
}, initPos = () => {
  offX = mapWrap.clientWidth / 2 - 2e3, offY = mapWrap.clientHeight / 2 - 2e3, scale = 1, updateTf();
};
function panTo(t, e = 350) {
  if (!t || anim) return;
  if (!$(t.id)) return;
  const s = -(t.x + 2e3) * scale + mapWrap.clientWidth / 2, o = -(t.y + 2e3) * scale + 0.25 * mapWrap.clientHeight, a = offX, n = offY, r = performance.now();
  anim = true, (function t2(i) {
    const c = Math.min((i - r) / e, 1), l = 1 - Math.pow(1 - c, 3);
    offX = a + (s - a) * l, offY = n + (o - n) * l, updateTf(), c < 1 ? requestAnimationFrame(t2) : anim = false;
  })(r);
}
function showInfo(t) {
  if (!t?.data) return;
  curNode = t, inner.querySelectorAll(".item").forEach(((t2) => t2.classList.remove("hl"))), $(t.id)?.classList.add("hl");
  const e = t.name === playerLocation;
  $("btn-goto").classList.toggle("show", !e), e || ($("goto-t").textContent = `前往 ${t.name}`);
  const s = D.maps?.indoor?.[t.name];
  e && s?.description ? ($("side-desc").innerHTML = DOMPurify.sanitize(`<div class="local-map-title">📍 ${h(t.name)}</div>` + parseLinks(s.description)), bindLinks($("side-desc"))) : ($("side-desc").innerHTML = DOMPurify.sanitize(parseLinks(D.maps?.outdoor?.description || "")), bindLinks($("side-desc"))), isMob() ? ($("mob-info-t").textContent = t.name, $("mob-info-c").textContent = e ? s?.description || t.data.info || "暂无信息..." : t.data.info || "暂无信息...", popup.classList.contains("act") || openPop(1)) : ($("info-t").textContent = t.name, $("info-c").textContent = t.data.info || "暂无信息...", $("tip").classList.add("show"));
}
const hideInfo = () => {
  curNode = null, inner.querySelectorAll(".item").forEach(((t) => t.classList.remove("hl"))), $("btn-goto").classList.remove("show"), $("tip").classList.remove("show");
};
function renderMapSelector() {
  const t = $("map-lbl-select");
  t.innerHTML = '<option value="overview">🗺️ 大地图</option>';
  const e = D.maps?.outdoor?.nodes?.findIndex(((t2) => t2.name === playerLocation)), s = D.maps?.indoor && D.maps.indoor[playerLocation];
  if ((e >= 0 || s) && (t.innerHTML += DOMPurify.sanitize(`<option value="current">📍 ${h(playerLocation)}（你）</option>`)), t.innerHTML += "<option disabled>──────────</option>", D.maps?.outdoor?.nodes?.length && D.maps.outdoor.nodes.forEach(((e2, s2) => {
    e2.name !== playerLocation && (t.innerHTML += DOMPurify.sanitize(`<option value="node:${s2}">${h(e2.name)}</option>`));
  })), D.maps?.indoor) {
    const e2 = Object.keys(D.maps.indoor).filter(((t2) => t2 !== playerLocation && !D.maps?.outdoor?.nodes?.some(((e3) => e3.name === t2))));
    e2.length && (t.innerHTML += "<option disabled>── 隐藏地图 ──</option>", e2.forEach(((e3) => t.innerHTML += DOMPurify.sanitize(`<option value="indoor:${h(e3)}">🏠 ${h(e3)}</option>`))));
  }
  t.value = selectedMapValue, updateMapLabel();
}
function updateMapLabel() {
  const t = $("map-lbl-select").value;
  if ("overview" === t) $("map-lbl-t").textContent = "大地图";
  else if ("current" === t) $("map-lbl-t").textContent = playerLocation + "（你）";
  else if (t.startsWith("node:")) {
    const e = parseInt(t.split(":")[1]);
    $("map-lbl-t").textContent = D.maps?.outdoor?.nodes?.[e]?.name || "未知";
  } else t.startsWith("indoor:") && ($("map-lbl-t").textContent = t.replace("indoor:", ""));
}
function switchMapView(t) {
  if (selectedMapValue = t, hideInfo(), "overview" === t) $("btn-goto").classList.remove("show"), $("side-desc").innerHTML = DOMPurify.sanitize(parseLinks(D.maps?.outdoor?.description || "")), bindLinks($("side-desc")), initPos();
  else if ("current" === t) {
    $("btn-goto").classList.remove("show");
    const t2 = getCurInside();
    t2?.description ? ($("side-desc").innerHTML = DOMPurify.sanitize(`<div class="local-map-title">📍 ${h(playerLocation)}</div>` + parseLinks(t2.description)), bindLinks($("side-desc"))) : ($("side-desc").innerHTML = DOMPurify.sanitize(parseLinks(D.maps?.outdoor?.description || "")), bindLinks($("side-desc")));
    const e = nodes.find(((t3) => t3.name === playerLocation));
    e && (panTo(e), showInfo(e));
  } else if (t.startsWith("node:")) {
    const e = parseInt(t.split(":")[1]), s = D.maps?.outdoor?.nodes?.[e];
    $("side-desc").innerHTML = DOMPurify.sanitize(parseLinks(D.maps?.outdoor?.description || "")), bindLinks($("side-desc"));
    const o = nodes.find(((t2) => t2.name === s?.name));
    o && (panTo(o), showInfo(o));
  } else if (t.startsWith("indoor:")) {
    const e = t.replace("indoor:", ""), s = D.maps?.indoor?.[e];
    e !== playerLocation ? ($("side-desc").innerHTML = DOMPurify.sanitize(parseLinks(D.maps?.outdoor?.description || "")), bindLinks($("side-desc")), curNode = { name: e, type: "sub", data: { info: stripXml(s?.description || "") }, isIndoor: true }, $("btn-goto").classList.add("show"), $("goto-t").textContent = `前往 ${e}`) : ($("btn-goto").classList.remove("show"), s?.description && ($("side-desc").innerHTML = DOMPurify.sanitize(`<div class="local-map-title">🏠 ${h(e)}</div>` + parseLinks(s.description)), bindLinks($("side-desc"))));
  }
  updateMapLabel();
}
$("info-bk").onclick = hideInfo, $("mob-info-bk").onclick = () => popup.classList.remove("act"), $("map-lbl-select").onchange = (t) => switchMapView(t.target.value);
let sx, sy, lastDist = 0, lastCX = 0, lastCY = 0;
mapWrap.onmousedown = (t) => {
  anim || t.target.closest(".map-act,.map-lbl") || (t.target.classList.contains("item") || hideInfo(), drag = true, sx = t.clientX, sy = t.clientY, mapWrap.style.cursor = "grabbing");
}, mapWrap.onmousemove = (t) => {
  drag && (offX += t.clientX - sx, offY += t.clientY - sy, sx = t.clientX, sy = t.clientY, updateTf());
}, mapWrap.onmouseup = mapWrap.onmouseleave = () => {
  drag = false, mapWrap.style.cursor = "grab";
}, mapWrap.onwheel = (t) => {
  if (anim) return;
  t.preventDefault();
  const e = Math.max(0.3, Math.min(3, scale + (t.deltaY > 0 ? -0.1 : 0.1))), s = mapWrap.getBoundingClientRect(), o = t.clientX - s.left, a = t.clientY - s.top, n = e / scale;
  offX = o - (o - offX) * n, offY = a - (a - offY) * n, scale = e, updateTf();
}, mapWrap.ontouchstart = (t) => {
  if (anim || t.target.closest(".map-act,.map-lbl")) return;
  const e = t.target.closest(".item");
  e ? e._ts = { x: t.touches[0].clientX, y: t.touches[0].clientY, t: Date.now() } : (hideInfo(), 1 === t.touches.length ? (drag = true, sx = t.touches[0].clientX, sy = t.touches[0].clientY) : 2 === t.touches.length && (drag = false, lastDist = Math.hypot(t.touches[0].clientX - t.touches[1].clientX, t.touches[0].clientY - t.touches[1].clientY), lastCX = (t.touches[0].clientX + t.touches[1].clientX) / 2, lastCY = (t.touches[0].clientY + t.touches[1].clientY) / 2));
}, mapWrap.ontouchmove = (t) => {
  const e = t.target.closest(".item");
  if (e && e._ts) Math.hypot(t.touches[0].clientX - e._ts.x, t.touches[0].clientY - e._ts.y) > 10 && (delete e._ts, drag = true, sx = t.touches[0].clientX, sy = t.touches[0].clientY);
  else if (1 === t.touches.length && drag) t.preventDefault(), offX += t.touches[0].clientX - sx, offY += t.touches[0].clientY - sy, sx = t.touches[0].clientX, sy = t.touches[0].clientY, updateTf();
  else if (2 === t.touches.length) {
    t.preventDefault();
    const e2 = Math.hypot(t.touches[0].clientX - t.touches[1].clientX, t.touches[0].clientY - t.touches[1].clientY), s = (t.touches[0].clientX + t.touches[1].clientX) / 2, o = (t.touches[0].clientY + t.touches[1].clientY) / 2, a = Math.max(0.3, Math.min(3, scale * (e2 / lastDist))), n = mapWrap.getBoundingClientRect(), r = s - n.left, i = o - n.top, c = a / scale;
    offX = r - (r - offX) * c, offY = i - (i - offY) * c, offX += s - lastCX, offY += o - lastCY, scale = a, lastDist = e2, lastCX = s, lastCY = o, updateTf();
  }
}, mapWrap.ontouchend = (t) => {
  const e = t.target.closest(".item");
  if (e && e._ts) {
    const s = Date.now() - e._ts.t;
    if (delete e._ts, s < 300) {
      const s2 = nodes.find(((t2) => t2.id === e.id));
      s2 && (t.preventDefault(), curNode?.id === s2.id ? hideInfo() : showInfo(s2));
    }
  }
  drag = false;
}, $$(".nav-i").forEach(((t) => t.onclick = () => {
  $$(".nav-i").forEach(((t2) => t2.classList.remove("act"))), $$(".page").forEach(((t2) => t2.classList.remove("act"))), t.classList.add("act"), $(`page-${t.dataset.p}`).classList.add("act");
  const e = "map" === t.dataset.p;
  sidePop.classList.toggle("show", e), isMob() && (e ? openPop(1) : popup.classList.remove("act")), e && setTimeout((() => {
    initPos(), drawLines();
  }), 50);
})), $$(".comm-tab").forEach(((t) => t.onclick = () => {
  $$(".comm-tab").forEach(((t2) => t2.classList.remove("act"))), $$(".comm-sec").forEach(((t2) => t2.classList.remove("act"))), t.classList.add("act"), $(`sec-${t.dataset.t}`).classList.add("act");
})), $("btn-goto").onclick = (t) => {
  t.stopPropagation(), curNode && ($("goto-d").textContent = `目的地：${curNode.name}`, $("goto-task").value = "", openM("m-goto"));
}, addEventListener("resize", (() => requestAnimationFrame(drawLines))), window.clickTab = (t, e) => {
  const s = t.closest(".settings-modal");
  if (!s) return;
  s.querySelectorAll(".set-nav-item").forEach(((t2) => t2.classList.remove("act"))), t.classList.add("act"), s.querySelectorAll(".set-tab-page").forEach(((t2) => t2.classList.remove("act")));
  const o = document.getElementById(e);
  o && (o.classList.add("act"), o.style.animation = "none", o.offsetHeight, o.style.animation = null);
};
function initializePage() {
  render(), initPos(), sidePop.classList.add("show"), sidePop.classList.add("act"), isMob() && openPop(1), post("FRAME_READY"), setTimeout((() => {
    "current" === selectedMapValue && switchMapView("current");
  }), 100);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializePage, { once: true });
else initializePage();
