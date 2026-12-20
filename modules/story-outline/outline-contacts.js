import { loadWorldInfo, world_names, world_info, worldInfoCache, createWorldInfoEntry,
    newWorldInfoEntryTemplate, world_info_position, setWIOriginalDataValue } from '../../../../../world-info.js';
import { getRequestHeaders, eventSource, event_types } from '../../../../../../script.js';
import { CARD } from './outline-world.js';
import { buildExistingSummaryContent, buildSmsHistoryContent, formatNpcToWorldbookContent } from './story-outline-prompt.js';

const START = '[SMS_HISTORY_START]', END = '[SMS_HISTORY_END]', SUMMARY = 'SMS_summary:';
const BAD_HISTORY = '短信记录格式无法识别，已保留原记录，请检查对应世界书。';
const MISSING = '未找到对应的世界书条目，请检查角色卡绑定和联系人。';
const AMBIGUOUS = '多个世界书使用相同 UID，请在添加联络人中重新选择世界书。';
const matchesName = (entry, name) => entry.key?.some(key => key.trim().toLowerCase() === name.trim().toLowerCase());

export function booksFor(ctx) {
    const char = ctx.characters?.[ctx.characterId];
    if (!char) return [];
    const key = char.avatar?.replace(/\.[^/.]+$/, '');
    const extra = world_info.charLore?.find(item => item.name === key)?.extraBooks ?? [];
    return [...new Set([char.data?.extensions?.world, ...extra].filter(name => name && world_names.includes(name)))];
}

async function book(job, name) {
    job.check();
    if (!booksFor(job.ctx).includes(name)) throw new Error(MISSING);
    const data = await loadWorldInfo(name);
    job.check();
    if (!data?.entries) throw new Error('无法读取世界书：' + name);
    return data;
}

export async function lookup(job, { worldbook, worldbookUid }, name) {
    const found = [];
    for (const file of worldbook ? [worldbook] : booksFor(job.ctx)) {
        const data = await book(job, file);
        for (const [uid, entry] of Object.entries(data.entries)) {
            if (name ? matchesName(entry, name) : uid === String(worldbookUid)) {
                found.push({ worldbook: file, worldbookUid: uid, entry });
            }
        }
    }
    if (found.length > 1) throw new Error(AMBIGUOUS);
    if (!found.length && !name) throw new Error(MISSING);
    return found[0];
}

function readBlock(content) {
    const start = content.indexOf(START), end = content.indexOf(END);
    const history = { messages: [], summaries: {}, summarizedCount: 0 };
    if (start < 0 && end < 0) return { history, bio: content, block: '' };
    if (start < 0 || end < start || content.indexOf(START, start + START.length) >= 0) throw new Error(BAD_HISTORY);
    const block = content.slice(start, end + END.length);
    try {
        const lines = JSON.parse(content.slice(start + START.length, end));
        if (!Array.isArray(lines)) throw new Error(BAD_HISTORY);
        for (const line of lines) {
            if (line.startsWith(SUMMARY)) {
                history.summaries = JSON.parse(line.slice(SUMMARY.length));
                if (!history.summaries || typeof history.summaries !== 'object' || Array.isArray(history.summaries)) throw new Error(BAD_HISTORY);
            } else {
                const colon = line.indexOf(':');
                if (colon < 0) throw new Error(BAD_HISTORY);
                history.messages.push({ type: line.startsWith('{{user}}:') ? 'sent' : 'received', text: line.slice(colon + 1) });
            }
        }
    } catch (cause) { throw new Error(BAD_HISTORY, { cause }); }
    return { history, bio: content.replace(block, ''), block };
}

function serialize(history, name) {
    const lines = history.messages.slice(history.summarizedCount).map(m => (m.type === 'sent' ? '{{user}}' : name) + ':' + m.text);
    if (Object.keys(history.summaries).length) lines.unshift(SUMMARY + JSON.stringify(history.summaries));
    return lines.length ? [START, JSON.stringify(lines), END].join('\n') : '';
}

// The host's immediate saver cancels a single shared debounce timer, even
// when the queued edit belongs to a different book. Write this book only.
async function requestBook(job, file, data) {
    job.check();
    const response = await fetch(data ? '/api/worldinfo/edit' : '/api/worldinfo/get', {
        method: 'POST', headers: getRequestHeaders(), body: JSON.stringify({ name: file, data }),
        cache: 'no-store', signal: job.signal,
    });
    if (!response.ok) throw new Error('世界书读写失败：HTTP ' + response.status);
    const result = await response.json();
    job.check();
    return result;
}

// Opening the host editor fills defaults in its cached copy without saving.
// Compare the same view on both sides; write only the actual SMS content.
function editorView(entry) {
    if (!entry) return entry;
    const view = { ...newWorldInfoEntryTemplate, ...entry };
    view.displayIndex ??= view.uid;
    view.characterFilter ??= { isExclude: false, names: [], tags: [] };
    if (view.position !== world_info_position.atDepth) view.role = null;
    return view;
}

const sameEntry = (a, b) => JSON.stringify(editorView(a)) === JSON.stringify(editorView(b));
function sameBook(a, b) {
    const entries = Object.entries(a.entries);
    return entries.length === Object.keys(b.entries).length && entries.every(([uid, entry]) => sameEntry(entry, b.entries[uid]));
}
const CONFLICT = '世界书正在编辑或已变化，请等编辑保存后重试。';

// Keep only the intended entry, never a whole stale book across a model call.
// On uncertain delivery, verify first: a retry must not append the SMS twice.
function stageEntry(job, file, uid, previous, next) {
    let sent = false;
    job.saveBook = async discard => {
        if (discard && !sent) return false;
        let saved = await requestBook(job, file);
        if (!saved?.entries) throw new Error(MISSING);
        const current = saved.entries[uid];
        if (!sameEntry(current, next)) {
            if (discard) return false;
            if (!sameEntry(current, previous)) throw new Error(CONFLICT);
            const cached = worldInfoCache.get(file);
            if (cached && !sameBook(cached, saved)) throw new Error(CONFLICT);
            if (previous) {
                current.content = next.content;
                setWIOriginalDataValue(saved, current.uid, 'content', current.content);
            } else saved.entries[uid] = next;
            sent = true;
            await requestBook(job, file, saved);
            saved = await requestBook(job, file);
            if (!sameEntry(saved?.entries?.[uid], next)) throw new Error('世界书保存未确认，请重试保存。');
        }
        const cached = worldInfoCache.get(file);
        if (cached && !sameBook(cached, saved)) {
            const before = { entries: { ...saved.entries } };
            if (previous === undefined) delete before.entries[uid];
            else before.entries[uid] = previous;
            if (!sameBook(cached, before)) {
                if (discard) return false;
                throw new Error(CONFLICT);
            }
        }
        worldInfoCache.set(file, saved);
        // The editor retains its own copy and saves the whole book on the next edit.
        job.ctx.reloadWorldInfoEditor(file);
        await eventSource.emit(event_types.WORLDINFO_UPDATED, file, saved);
        return true;
    };
}

export async function addNpc(job, d, npc, comm) {
    const file = job.ctx.characters?.[job.ctx.characterId]?.data?.extensions?.world;
    const data = await book(job, file);
    const entry = createWorldInfoEntry(file, data);
    if (!entry) throw new Error('创建世界书条目失败。');
    Object.assign(entry, { key: [...new Set([npc.name, ...npc.aliases])], comment: npc.name,
        content: formatNpcToWorldbookContent(npc), constant: false, selective: true, disable: false,
        position: comm.npcPosition, order: comm.npcOrder });
    stageEntry(job, file, entry.uid, undefined, entry);
    return { name: npc.name, info: npc.intro || d.strangerInfo, worldbook: file, worldbookUid: String(entry.uid) };
}

export function attachContact(store, contact, strangerName) {
    const d = store.outlineData;
    const contacts = d.contacts ||= [];
    const same = contacts.find(c => c.worldbookUid === contact.worldbookUid &&
        (c.worldbook ? c.worldbook === contact.worldbook : c.name === contact.name));
    if (same) {
        if (same.worldbook) throw new Error('该联络人已存在。');
        same.worldbook = contact.worldbook;
    } else {
        const stranger = d.strangers?.find(c => c.name === strangerName);
        contacts.push({ avatar: contact.name[0], color: '#555', location: '未知', ...stranger, ...contact });
    }
    if (strangerName) d.strangers = d.strangers?.filter(c => c.name !== strangerName) || [];
}

const linesOf = (messages, name, player) => messages.map(m => (m.type === 'sent' ? player : name) + '：' + m.text).join('\n');
export async function conversation(job, target) {
    const card = target.worldbookUid === CARD;
    const contact = card ? { name: job.ctx.name2, worldbookUid: CARD }
        : job.store.outlineData.contacts?.find(p => p.worldbookUid === target.worldbookUid && p.worldbook === target.worldbook);
    if (!contact) throw new Error(MISSING);
    const source = card ? null : await lookup(job, contact);
    if (source && !matchesName(source.entry, contact.name) && (contact.worldbook || source.entry.comment !== contact.name)) {
        throw new Error('世界书条目已换人或改名，请在设置 → 数据里修正联络人后再试。');
    }
    const prior = source && readBlock(source.entry.content ?? '');
    const history = structuredClone(card ? job.cardSms : prior.history);
    // Some older chats alone held the messages before their first book write.
    if (!card && !prior.block) {
        const legacy = contact.smsHistory ?? contact;
        if (legacy.messages?.length) {
            history.messages = legacy.messages.filter(m => !m.typing);
            history.summarizedCount = legacy.summarizedCount || 0;
            history.summaries = legacy.summaries ?? {};
        }
    }
    const player = job.ctx.name1;
    const { name } = contact;
    const summaries = Object.entries(history.summaries).filter(([key]) => key !== '_count').map(([, value]) => value).join('；');
    const recent = history.messages.slice(history.summarizedCount);
    const context = buildSmsHistoryContent([summaries, linesOf(recent.slice(-20), name, player)].filter(Boolean).join('\n'));
    return {
        history, contact,
        vars: { contactName: name, userName: player, smsHistoryContent: context,
            characterContent: card ? job.ctx.getCharacterCardFields().description : prior.bio },
        append(text, reply) {
            history.messages.push({ type: 'sent', text }, { type: 'received', text: reply });
        },
        async compress() {
            if (recent.length < 2) throw new Error('至少需要两条未总结的短信。');
            const batch = recent.length > 5 ? recent.slice(0, -4) : recent;
            const result = await job.ask('summary', { existingSummaryContent: buildExistingSummaryContent(summaries),
                conversationText: linesOf(batch, name, player) });
            if (!result.summary?.trim()) throw new Error('没有收到有效的短信摘要。');
            const next = Math.max(0, ...Object.keys(history.summaries).map(Number).filter(Number.isFinite)) + 1;
            history.summaries[next] = result.summary;
            history.summarizedCount += batch.length;
        },
        stage() {
            job.check();
            if (card) {
                Object.assign(job.cardSms, history);
                return;
            }
            const file = source.worldbook;
            const entry = { ...source.entry };
            const block = serialize(history, name);
            entry.content = prior.block ? entry.content.replace(prior.block, () => block) : prior.bio + (block ? '\n\n' + block : '');
            stageEntry(job, file, source.worldbookUid, source.entry, entry);
            contact.worldbook = file;
            delete contact.messages;
            delete contact.summarizedCount;
            delete contact.smsHistory;
        },
    };
}
