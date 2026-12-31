import { createImageResultGallery } from './image-results.js';
import { deliveredText, deliveryPreludeLengthAt } from '../../plugins/delivery/history.js';
import { isDeliveryTool } from '../../plugins/delivery/protocol.js';
import { DELIVERY_COPY } from '../../plugins/delivery/copy.js';
import { isTimelineCompaction } from '../state/compaction-history.js';
import { compactionRow } from './compaction-row.js';
import { buildMarkdownFragment } from '../../../agent-core/ui/message-markdown.js';
import { hasVisibleText } from '../../../agent-core/runtime/protocol.js';
import { createToolActivityProjection, isToolProcessStep, toolReceipt } from './tool-activity.js';
import { createToolProcess } from './tool-process.js';
import { createMessageActions, MESSAGE_ACTION_COPY } from './message-actions.js';
import { getMessageActions } from '../state/message-actions.js';
import { isAssistantWithoutReply } from '../state/message-history.js';
import { ACTIVITY_COPY } from './activity-copy.js';
import { expandMessageWindow, getMessageWindow } from '../../../agent-core/ui/message-windowing.js';

export function collectAssistantMessageWindowUnits(messages = []) {
    const source = Array.isArray(messages) ? messages : [];
    const units = [];
    for (let index = 0; index < source.length;) {
        const message = source[index];
        const startIndex = index;
        let nextIndex = index + 1;
        while (nextIndex < source.length && source[nextIndex]?.role !== 'user') {
            nextIndex += 1;
        }
        units.push({
            type: message?.role === 'user' ? 'turn' : 'orphan',
            startIndex,
            endIndex: nextIndex,
            hiddenCount: nextIndex - startIndex,
        });
        index = nextIndex;
    }
    return units;
}

export function getAssistantMessageWindow(state = {}) {
    const units = collectAssistantMessageWindowUnits(state.messages || []);
    const window = getMessageWindow(state, units.length);
    return {
        ...window,
        units,
        visibleUnits: units.slice(window.startIndex),
    };
}

export function getAssistantVisibleMessageRange(state = {}) {
    const messageWindow = getAssistantMessageWindow(state);
    return {
        ...messageWindow,
        visibleStartIndex: messageWindow.visibleUnits[0]?.startIndex ?? 0,
        visibleEndIndex: messageWindow.visibleUnits.at(-1)?.endIndex ?? (state.messages || []).length,
    };
}

export function createChatUi(deps) {
    const {
        state,
        getToolActivity,
        getToolActions,
        normalizeAttachments,
        renderAttachmentGallery,
        isImageInputEnabled = () => true,
        onLocalPathClick,
        addToGallery,
    } = deps;

    let chatScrollTicking = false;
    let bottomFollowPending = false;
    let userScrollDirection = 0;
    let lastChatScrollTop = 0;
    let chatScrollHideTimer = null;
    let renderCache = {
        kind: '',
        units: [],
    };
    const projectTools = createToolActivityProjection(getToolActivity, getToolActions);
    const processViews = new WeakMap();
    let shownApproval;
    const thoughtViews = new WeakMap();
    const appendMessageActions = createMessageActions();

    function buildTextSignature(text) {
        const value = String(text || '');
        let hash = 2166136261;
        for (let index = 0; index < value.length; index += 1) {
            hash ^= value.charCodeAt(index);
            hash = Math.imul(hash, 16777619);
        }
        return `${value.length}:${(hash >>> 0).toString(36)}`;
    }

    function getRenderableMessageSignature(message, messageIndex = -1) {
        return JSON.stringify({
            role: message.role,
            content: buildTextSignature(message.content),
            attachments: normalizeAttachments(message.attachments).map((attachment) => ({
                kind: attachment.kind,
                name: attachment.name,
                type: attachment.type,
                size: attachment.size,
            })),
            imageInput: message.attachments?.length ? isImageInputEnabled() : undefined,
            streaming: Boolean(message.streaming),
            ui: Number.isInteger(messageIndex) && messageIndex >= 0
                ? {
                    editing: state.editingMessageIndex === messageIndex,
                    actions: getMessageActions(state.messages, messageIndex),
                }
                : undefined,
        });
    }

    function renderThoughtDetails(message) {
        if (message.role !== 'assistant' || !Array.isArray(message.thoughts) || !message.thoughts.length) {
            return null;
        }

        // The native disclosure owns its open state, even if this message moves into a tool group.
        let view = thoughtViews.get(message);
        if (!view) {
            const details = document.createElement('details');
            details.className = 'xb-assistant-thought-details';
            const summary = document.createElement('summary');
            const body = document.createElement('div');
            details.append(summary, body);
            view = { details, summary, body };
            thoughtViews.set(message, view);
        }
        const title = message.thoughts.length > 1
            ? `${message.streaming ? '正在思考' : '展开思考块'}（${message.thoughts.length} 段）`
            : (message.streaming ? '正在思考' : '展开思考块');
        if (view.summary.textContent !== title) view.summary.textContent = title;
        if (view.thoughts === message.thoughts) return view.details;

        message.thoughts.forEach((item, index) => {
            let block = view.body.children[index];
            if (!block) {
                block = document.createElement('div');
                block.className = 'xb-assistant-thought-block';
                const label = document.createElement('div');
                label.className = 'xb-assistant-thought-label';
                const pre = document.createElement('pre');
                pre.className = 'xb-assistant-content xb-assistant-thought-content';
                block.append(label, pre);
                view.body.append(block);
            }
            if (block.firstElementChild.textContent !== item.label) block.firstElementChild.textContent = item.label;
            const pre = block.lastElementChild;
            const previous = view.thoughts?.[index]?.text;
            if (previous === item.text) return;
            if (previous && item.text.startsWith(previous)) pre.firstChild.appendData(item.text.slice(previous.length));
            else pre.textContent = item.text;
        });
        while (view.body.children.length > message.thoughts.length) view.body.lastElementChild.remove();
        view.thoughts = message.thoughts;
        return view.details;
    }

    function buildApprovalPanel(approvalRequest) {
        if (!approvalRequest || !approvalRequest.kind) {
            return null;
        }

        const formatJsApiRequestKind = (value) => {
            if (value === 'inspect') return '探索只读';
            if (value === 'read') return '精确只读';
            if (value === 'effect') return '执行操作';
            return '未知';
        };

        const panel = document.createElement('div');
        panel.className = 'xb-assistant-approval';
        panel.setAttribute('role', 'alertdialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-labelledby', 'xb-assistant-approval-title');

        const title = document.createElement('div');
        title.id = 'xb-assistant-approval-title';
        title.className = 'xb-assistant-approval-title';
        title.textContent = approvalRequest.kind === 'generate-skill'
            ? '待确认的技能沉淀'
            : approvalRequest.kind === 'jsapi-run'
                ? '待确认的 JS API 执行'
                : '待确认的斜杠命令';

        const command = document.createElement('pre');
        command.className = 'xb-assistant-content xb-assistant-approval-command';
        if (approvalRequest.kind === 'generate-skill') {
            command.textContent = [
                approvalRequest.title ? `标题：${approvalRequest.title}` : '',
                approvalRequest.reason ? `原因：${approvalRequest.reason}` : '',
                approvalRequest.sourceSummary ? `过程摘要：${approvalRequest.sourceSummary}` : '',
            ].filter(Boolean).join('\n\n');
        } else if (approvalRequest.kind === 'jsapi-run') {
            const semanticEntries = approvalRequest.calledApiSemantics && typeof approvalRequest.calledApiSemantics === 'object'
                ? Object.entries(approvalRequest.calledApiSemantics)
                    .map(([apiPath, semantic]) => `${apiPath}(${semantic})`)
                    .filter(Boolean)
                : [];
            command.textContent = [
                `请求性质：${formatJsApiRequestKind(approvalRequest.requestKind)}`,
                approvalRequest.purpose ? `目的：${approvalRequest.purpose}` : '',
                Array.isArray(approvalRequest.calledApis) && approvalRequest.calledApis.length ? ACTIVITY_COPY.callsInCode(approvalRequest.calledApis) : '',
                semanticEntries.length ? `判定依据：${semanticEntries.join(', ')}` : '',
                approvalRequest.code ? `代码：\n${approvalRequest.code}` : '',
            ].filter(Boolean).join('\n\n');
        } else {
            command.textContent = approvalRequest.command || '';
        }

        const note = document.createElement('div');
        note.className = 'xb-assistant-approval-note';
        note.textContent = approvalRequest.kind === 'generate-skill'
            ? (approvalRequest.status === 'approved'
                ? '已同意，接下来会生成 skill 草稿并继续保存流程。'
                : approvalRequest.status === 'declined'
                    ? '已拒绝，本次不会生成 skill。'
                    : approvalRequest.status === 'cancelled'
                        ? '本轮请求已终止，这次 skill 沉淀未继续。'
                        : '这会把刚完成的过程沉淀成可复用 skill；点“是”后才会进入生成。')
            : approvalRequest.kind === 'jsapi-run'
                ? (approvalRequest.status === 'approved'
                    ? '已同意，JS API 请求已进入执行流程。'
                    : approvalRequest.status === 'declined'
                        ? '已拒绝，本次不会执行这段 JS API 代码。'
                        : approvalRequest.status === 'cancelled'
                            ? '本轮请求已终止，这段 JS API 代码未执行。'
                            : approvalRequest.requestKind === 'unknown'
                                ? '这次请求的性质未能明确判断，按执行操作请求处理；点“是”后才会执行。'
                                : '这是执行操作 JS API 请求；点“是”后才会真正执行。')
                : (approvalRequest.status === 'approved'
                    ? '已同意，命令已进入执行流程。'
                    : approvalRequest.status === 'declined'
                        ? '已拒绝，本次不会执行这条命令。'
                        : approvalRequest.status === 'cancelled'
                            ? '本轮请求已终止，这条命令未执行。'
                            : '当前权限模式要求先确认；点“是”后才会真正执行这条斜杠命令。');

        panel.append(title, command, note);

        if (approvalRequest.status === 'pending') {
            const actions = document.createElement('div');
            actions.className = 'xb-assistant-approval-actions';

            const approveButton = document.createElement('button');
            approveButton.type = 'button';
            approveButton.className = 'xb-assistant-approval-button';
            approveButton.dataset.approvalId = approvalRequest.id;
            approveButton.dataset.approvalDecision = 'approve';
            approveButton.textContent = approvalRequest.kind === 'generate-skill'
                ? '是，生成'
                : '是，执行';

            const declineButton = document.createElement('button');
            declineButton.type = 'button';
            declineButton.className = 'xb-assistant-approval-button secondary';
            declineButton.dataset.approvalId = approvalRequest.id;
            declineButton.dataset.approvalDecision = 'decline';
            declineButton.textContent = '否，跳过';

            actions.append(approveButton, declineButton);
            panel.appendChild(actions);
        }

        return panel;
    }

    function buildMessageBubble(message, messageIndex, thoughtDetails) {
        const bubble = document.createElement('div');
        bubble.className = `xb-assistant-bubble role-${message.role}`;
        bubble.setAttribute('role', 'group');
        bubble.setAttribute('aria-label', ACTIVITY_COPY.author[message.role]);
        if (Number.isInteger(messageIndex) && messageIndex >= 0) {
            bubble.dataset.messageIndex = String(messageIndex);
        }
        const assistantContentText = String(message.content || '').trim();
        const actions = getMessageActions(state.messages, messageIndex);
        const isEditing = state.editingMessageIndex === messageIndex && actions.includes('edit');
        bubble.classList.toggle('is-editing', isEditing);

        const content = document.createElement('div');
        content.className = 'xb-assistant-content xb-assistant-markdown';

        if (isEditing) {
            const editorWrap = document.createElement('div');
            editorWrap.className = 'xb-assistant-message-editor-wrap';
            const textarea = document.createElement('textarea');
            textarea.className = 'xb-assistant-message-editor';
            textarea.value = assistantContentText;
            textarea.setAttribute('aria-label', MESSAGE_ACTION_COPY.editor);
            editorWrap.appendChild(textarea);
            bubble.appendChild(editorWrap);
        } else if (assistantContentText) {
            if (thoughtDetails) {
                bubble.appendChild(thoughtDetails);
            }
            content.appendChild(buildMarkdownFragment(assistantContentText, {
                onPathClick: onLocalPathClick,
                codeBlockClassName: 'xb-assistant-codeblock',
                codeCopyClassName: 'xb-assistant-code-copy',
                linkClassName: 'xb-assistant-local-path-link',
            }));
            bubble.appendChild(content);
        } else if (thoughtDetails) {
            bubble.appendChild(thoughtDetails);
        }

        if (Array.isArray(message.attachments) && message.attachments.length) {
            const gallery = document.createElement('div');
            gallery.className = 'xb-assistant-attachment-gallery';
            renderAttachmentGallery(gallery, message.attachments);
            bubble.appendChild(gallery);
        }

        if (actions.length) {
            appendMessageActions(bubble, message, messageIndex, actions, isEditing);
        }

        return bubble;
    }

    function createMessageRenderUnit(message, messageIndex, { deliveryBody, groupedThoughts = false } = {}) {
        const display = deliveryBody === undefined ? message : { ...message, role: 'assistant', content: deliveryBody };
        const thoughtDetails = groupedThoughts ? null : renderThoughtDetails(message);
        const signature = JSON.stringify({
            type: 'message',
            messageIndex,
            hasThoughts: Boolean(thoughtDetails),
            message: getRenderableMessageSignature(display, messageIndex),
        });
        return {
            key: message,
            signature,
            build: () => {
                const node = buildMessageBubble(display, messageIndex, thoughtDetails);
                node.dataset.renderSignature = signature;
                return node;
            },
        };
    }

    function createNoticeUnit(message) {
        const disabled = Boolean(state.isBusy || state.isPreparingRun || state.isClearingConversation || state.isClosingAssistant);
        const reconnect = state.reconnect?.notice === message;
        return { key: message, signature: `${reconnect}:${disabled}`, build() {
            const row = document.createElement('div');
            row.className = 'xb-assistant-run-notice';
            const reason = document.createElement('span');
            reason.textContent = message.content;
            if (message.content.length > 100 || message.content.includes('\n')) {
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                summary.textContent = ACTIVITY_COPY.runInterrupted;
                details.append(summary, reason);
                row.append(details);
            } else {
                reason.setAttribute('role', 'status');
                row.append(reason);
            }
            if (!reconnect) return row;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'xb-assistant-continue';
            button.textContent = ACTIVITY_COPY.reconnect;
            button.disabled = disabled;
            row.append(button);
            return row;
        } };
    }

    function createProcessUnit(group, merged) {
        const key = group.messages[0];
        let view = processViews.get(key);
        // An open segment is not a request to expand the entire finished turn.
        if (!view || view.merged !== merged) {
            view = createToolProcess({
                project: (source, expanded) => projectTools(source.messages, expanded, source),
                renderThoughts: renderThoughtDetails,
                renderText: text => buildMarkdownFragment(text, {
                    onPathClick: onLocalPathClick,
                    codeBlockClassName: 'xb-assistant-codeblock',
                    codeCopyClassName: 'xb-assistant-code-copy',
                    linkClassName: 'xb-assistant-local-path-link',
                }),
            });
            view.merged = merged;
            processViews.set(key, view);
        }
        return {
            key: view,
            build: () => view.node,
            update: () => view.update(group),
            dispose() {
                // A merged view may already own the first message of this segment.
                if (processViews.get(key) === view) processViews.delete(key);
                view.dispose();
            },
        };
    }

    function createImageResultUnit(message, images) {
        const current = new Map((state.localSources || []).flatMap(source => source.files || []).filter(file => file.kind === 'image').map(file => [file.blobId, file]));
        images = images.map(file => current.has(file.blobId) ? { ...file, ...current.get(file.blobId) } : { ...file, unavailable: true });
        const unit = { key: message, signature: JSON.stringify(images), build: () => {
            const view = createImageResultGallery(images, { open: onLocalPathClick, addToGallery });
            unit.dispose = view.dispose;
            return view.node;
        } };
        return unit;
    }

    function collectMessageUnits(startIndex, endIndex, liveStart) {
        const units = [];
        for (let start = startIndex; start < endIndex;) {
            const preludeLength = deliveryPreludeLengthAt(state.messages, start, endIndex);
            if (preludeLength) {
                units.push({ key: state.messages[start], signature: 'delivery-prelude', build() {
                    const row = document.createElement('div');
                    row.className = 'xb-assistant-delivery-prelude';
                    row.textContent = DELIVERY_COPY.title;
                    return row;
                } });
                start += preludeLength;
                continue;
            }
            const live = start >= liveStart;
            let end = start, lastTool = -1, firstSpeech = endIndex;
            do {
                const step = state.messages[end];
                if (!live && isToolProcessStep(step)) {
                    if (step.toolCalls?.length) lastTool = end;
                    if (firstSpeech === endIndex && hasVisibleText(step.content)) firstSpeech = end;
                }
                end++;
            } while (end < endIndex && state.messages[end].role !== 'user'
                && !deliveryPreludeLengthAt(state.messages, end, endIndex));
            let group = null;
            for (let index = start; index < end; index++) {
                const message = state.messages[index];
                if (message.role === 'notice') {
                    if (index === state.messages.length - 1) units.push(createNoticeUnit(message));
                    continue;
                }
                const noReply = isAssistantWithoutReply(message);
                if (noReply && !message.thoughts?.length && !message.attachments?.length) continue;
                if (message.role === 'tool') {
                    group?.messages.push(message);
                    if (isDeliveryTool(message.toolName)) {
                        const deliveryBody = deliveredText(state.messages, index);
                        if (deliveryBody !== undefined) units.push(createMessageRenderUnit(message, index, { deliveryBody }));
                    } else {
                        const { images } = toolReceipt(message);
                        if (images.length) units.push(createImageResultUnit(message, images));
                    }
                    continue;
                }
                if (message.approvalRequest) continue;
                if ((live || index <= lastTool) && isToolProcessStep(message)) {
                    // Speech ends the preceding group. Calls in that same message start the next one.
                    const speech = live && hasVisibleText(message.content);
                    if (speech) {
                        if (group && message.thoughts?.length) group.nextThought = message;
                        units.push(createMessageRenderUnit(message, index, { groupedThoughts: !!group }));
                        group = null;
                    }
                    if (group) group.messages.push(message);
                    else if (message.toolCalls?.length || index === firstSpeech) {
                        group = { messages: [message], afterSpeech: speech };
                        units.push(createProcessUnit(group, firstSpeech <= lastTool));
                    }
                    if (group || speech) continue;
                }
                units.push(createMessageRenderUnit(message, index));
            }
            start = end;
        }
        return units;
    }

    function collectRenderUnits(start, end, liveStart) {
        const records = state.compactions || [];
        if (!records.length && !state.compactionPending) return collectMessageUnits(start, end, liveStart);
        const units = [];
        // Checkpoints before the first visible message have no position in this slice.
        let epoch = start < end ? (state.messages[start].compactionEpoch || 0) : records.length;
        const emitUntil = limit => {
            while (epoch < limit) {
                const record = records[epoch];
                // Imported old summaries have no recorded event to display.
                if (isTimelineCompaction(record)) units.push(compactionRow(epoch, record));
                epoch++;
            }
        };
        for (let i = start; i < end;) {
            const position = state.messages[i].compactionEpoch || 0;
            emitUntil(position);
            let next = i + 1;
            while (next < end && (state.messages[next].compactionEpoch || 0) === position) next++;
            units.push(...collectMessageUnits(i, next, liveStart));
            i = next;
        }
        emitUntil(records.length);
        if (state.compactionPending) units.push(compactionRow(records.length, null));
        return units;
    }

    function createHistoryGateRenderUnit(container, hiddenBefore) {
        const signature = `history-gate:${hiddenBefore}`;
        return {
            key: 'history-gate',
            signature,
            build: () => {
                const gate = document.createElement('button');
                gate.type = 'button';
                gate.className = 'xb-assistant-history-gate';
                gate.dataset.renderSignature = signature;
                gate.textContent = `较早记录 ${hiddenBefore} 轮`;
                gate.addEventListener('click', () => {
                    state.autoScroll = false;
                    userScrollDirection = 0;
                    revealOlderMessages(container);
                });
                return gate;
            },
        };
    }

    function applyRenderUnits(container, previousUnits, unitSpecs) {
        const doc = container.ownerDocument;
        const focused = doc.activeElement;
        const focusedThought = focused?.matches('.xb-assistant-thought-details > summary') && container.contains(focused) ? focused : null;
        const previous = new Map(previousUnits.map(unit => [unit.key, unit]));
        const nextUnits = unitSpecs.map((unit, index) => {
            const retained = previous.get(unit.key);
            const reuse = retained?.node.parentNode === container
                && (unit.update || retained.signature === unit.signature);
            const node = reuse ? retained.node : unit.build();
            unit.update?.();
            if (container.children[index] !== node) container.insertBefore(node, container.children[index] || null);
            return { key: unit.key, signature: unit.signature, node, dispose: reuse ? retained.dispose : unit.dispose };
        });
        const nodes = new Set(nextUnits.map(unit => unit.node));
        for (const old of previousUnits) if (!nodes.has(old.node)) old.dispose?.();
        for (const child of Array.from(container.children)) if (!nodes.has(child)) child.remove();
        // Reparenting a disclosure can blur its summary even though the same node survives.
        if (focusedThought && doc.activeElement === doc.body && container.contains(focusedThought)) {
            focusedThought.focus({ preventScroll: true });
        }
        return nextUnits;
    }

    function renderMessages(container) {
        if (!container) return;
        const content = container.firstElementChild;
        container.classList.toggle('is-busy', !!state.isBusy);
        if (!state.messages.length && !state.compactionPending) {
            if (renderCache.kind === 'empty') return;
            for (const unit of renderCache.units || []) unit.dispose?.();
            content.replaceChildren();
            const empty = document.createElement('div');
            empty.className = 'xb-assistant-empty';
            empty.innerHTML = '<h2>你好！我是小白助手</h2><p>我是 SillyTavern 中 LittleWhiteBox（小白X）插件的内置技术支持助手。</p><p>我可以帮你做很多事情，比如：</p><ul><li><strong>解答问题与排查报错</strong>：解答关于 SillyTavern 或小白X插件的代码、设置、模块行为等问题，帮你排查报错。</li><li><strong>编写与创作辅助</strong>：辅助你写角色卡、写插件、写 STscript 脚本、整理设定或构思剧情。</li><li><strong>查询实例状态</strong>：我可以执行斜杠命令，帮你查询当前酒馆的 API、模型、角色状态等实时信息。</li><li><strong>查阅文档与源码</strong>：我可以读取酒馆和插件的前端源码及参考文档，为你提供准确的技术支持。</li></ul><p>另外，如果你希望我以特定的性格、语气和你交流，或者有特定的工作习惯要求，你可以随时告诉我，我可以将这些设定保存到我的专属身份设定文件中跨会话记住。</p><p>今天有什么我可以帮你的吗？</p>';
            content.appendChild(empty);
            renderCache = {
                kind: 'empty',
                units: [],
            };
            return;
        }

        const messageWindow = getAssistantVisibleMessageRange(state);
        const turnStart = messageWindow.units.at(-1)?.startIndex;
        const turn = state.messages[turnStart];
        const tail = state.messages.at(-1);
        // Manual composer operations also set isBusy, but do not start a model round.
        const generating = state.isBusy && state.currentRound !== 0;
        // Stop renders before the run is released. A tool receipt can still arrive afterwards.
        const stopped = generating ? state.activeRun?.controller.signal.aborted
            : renderCache.liveTurn === turn && renderCache.stopped;
        const running = generating || stopped || tail?.role === 'notice' || tail?.error;
        // Keep the same timeline while the reader is above the bottom or copying from it.
        const defer = !running && turn && renderCache.liveTurn === turn
            && (state.autoScroll === false || hasChatSelection(container));
        const liveTurn = running || defer ? turn : null;
        const visibleUnitSpecs = collectRenderUnits(messageWindow.visibleStartIndex, messageWindow.visibleEndIndex,
            liveTurn ? turnStart : messageWindow.visibleEndIndex);
        const unitSpecs = messageWindow.hiddenBefore
            ? [
                createHistoryGateRenderUnit(container, messageWindow.hiddenBefore),
                ...visibleUnitSpecs,
            ]
            : visibleUnitSpecs;
        const previousUnits = renderCache.kind === 'messages' ? renderCache.units : [];
        const canReuseAll = previousUnits.length === unitSpecs.length
            && unitSpecs.every((unit, index) => !unit.update && previousUnits[index]?.key === unit.key
                && previousUnits[index]?.signature === unit.signature);
        const previousScrollTop = container.scrollTop;
        renderCache = {
            kind: 'messages',
            units: canReuseAll ? previousUnits : applyRenderUnits(content, previousUnits, unitSpecs),
            liveTurn,
            stopped,
            pendingCollapse: defer ? container : null,
        };

        if (!state.autoScroll && container.scrollTop !== previousScrollTop) container.scrollTop = previousScrollTop;
    }

    function revealOlderMessages(container) {
        if (!container) return false;
        if (container.scrollTop > 64) return false;
        const messageWindow = getAssistantMessageWindow(state);
        if (!expandMessageWindow(state, messageWindow.total)) return false;

        const previousScrollHeight = container.scrollHeight;
        const previousScrollTop = container.scrollTop;
        renderMessages(container);
        container.scrollTop = Math.max(0, container.scrollHeight - previousScrollHeight + previousScrollTop);
        return true;
    }

    function renderApprovalPanel(container) {
        if (!container) return;
        if (shownApproval === state.pendingApproval && (!shownApproval || container.firstElementChild)) return;
        shownApproval = state.pendingApproval;
        container.innerHTML = '';
        const nextApproval = buildApprovalPanel(state.pendingApproval);
        if (nextApproval) {
            container.appendChild(nextApproval);
        }
    }

    function atChatBottom(container) {
        return container.scrollHeight - container.clientHeight - container.scrollTop <= 1;
    }

    function hasChatSelection(container) {
        const selection = container.ownerDocument.getSelection?.();
        return selection?.isCollapsed === false && container.contains(selection.anchorNode);
    }

    function finishPendingCollapse() {
        const container = renderCache.pendingCollapse;
        if (!container || !state.autoScroll || hasChatSelection(container)) return;
        renderMessages(container);
        followChatToBottom(container);
    }

    function resumeChatFollowing() {
        userScrollDirection = 0;
        state.autoScroll = true;
        finishPendingCollapse();
    }

    function noteChatScrollInput(container, direction) {
        userScrollDirection = direction;
        // The compositor may already have moved the chat before the passive input event.
        pauseIfChatMovedUp(container);
        lastChatScrollTop = container.scrollTop;
    }

    function pauseIfChatMovedUp(container) {
        if (userScrollDirection < 0 && container.scrollTop < lastChatScrollTop) state.autoScroll = false;
    }

    function bindChatScrollInput(container) {
        let touch = null;
        let scrollbarTop = null;
        lastChatScrollTop = container.scrollTop;
        container.ownerDocument.addEventListener('selectionchange', finishPendingCollapse);
        container.addEventListener('wheel', event => {
            if (!event.defaultPrevented && !event.ctrlKey && !event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
                noteChatScrollInput(container, Math.sign(event.deltaY));
            }
        }, { passive: true });
        container.addEventListener('keydown', event => {
            if (event.defaultPrevented || event.altKey || event.metaKey
                || (event.ctrlKey && event.key !== 'Home' && event.key !== 'End')
                || event.target.closest('input, textarea, select, [contenteditable]')
                || (event.key === ' ' && event.target.closest('button, summary'))) return;
            const direction = event.key === ' ' ? (event.shiftKey ? -1 : 1)
                : ['ArrowUp', 'PageUp', 'Home'].includes(event.key) ? -1
                    : ['ArrowDown', 'PageDown', 'End'].includes(event.key) ? 1 : 0;
            if (direction) noteChatScrollInput(container, direction);
        });
        container.addEventListener('touchstart', event => {
            touch = event.touches.length === 1 ? event.touches[0] : null;
        }, { passive: true });
        container.addEventListener('touchmove', event => {
            const point = event.touches.length === 1 ? event.touches[0] : null;
            if (!event.defaultPrevented && point && touch) {
                const dy = touch.clientY - point.clientY;
                if (Math.abs(dy) > Math.abs(touch.clientX - point.clientX)) noteChatScrollInput(container, Math.sign(dy));
            }
            touch = point;
        }, { passive: true });
        container.addEventListener('pointerdown', event => {
            scrollbarTop = null;
            if (event.button !== 0 || event.target !== container || container.offsetWidth <= container.clientWidth) return;
            const gutter = container.getBoundingClientRect().left + container.clientLeft + container.clientWidth;
            if (event.clientX >= gutter) scrollbarTop = container.scrollTop;
        });
        const trackScroll = () => {
            if (scrollbarTop !== null && scrollbarTop !== container.scrollTop) {
                userScrollDirection = Math.sign(container.scrollTop - scrollbarTop);
                lastChatScrollTop = scrollbarTop;
                scrollbarTop = container.scrollTop;
            }
            pauseIfChatMovedUp(container);
            if (userScrollDirection > 0 && atChatBottom(container)) resumeChatFollowing();
            else if (!state.autoScroll && userScrollDirection < 0 && revealOlderMessages(container)) {
                userScrollDirection = 0;
                if (scrollbarTop !== null) scrollbarTop = container.scrollTop;
            }
            lastChatScrollTop = container.scrollTop;
        };
        container.addEventListener('scroll', event => {
            if (event.target === container) trackScroll();
            // A nested code pane consumed the input; later chat layout changes are unrelated.
            else if (container.scrollTop === lastChatScrollTop) userScrollDirection = 0;
        }, true);
        container.addEventListener('pointerup', () => {
            if (scrollbarTop !== null) trackScroll();
            scrollbarTop = null;
        });
        container.addEventListener('pointercancel', () => { scrollbarTop = null; });
        container.addEventListener('scrollend', () => {
            userScrollDirection = 0;
            scrollbarTop = null;
        });
    }

    function followChatToBottom(container) {
        if (!container || !state.autoScroll || bottomFollowPending) return;
        bottomFollowPending = true;
        // Finish the synchronous render (including the composer) before browser scroll events.
        queueMicrotask(() => {
            bottomFollowPending = false;
            // A render can run after the browser moved the chat but before its scroll event.
            pauseIfChatMovedUp(container);
            if (state.autoScroll && container.isConnected) {
                const bottom = Math.max(0, container.scrollHeight - container.clientHeight);
                if (container.scrollTop !== bottom) container.scrollTop = bottom;
                lastChatScrollTop = container.scrollTop;
            }
        });
    }

    function scrollChatToTop(container) {
        state.autoScroll = false;
        userScrollDirection = -1;
        if (revealOlderMessages(container)) userScrollDirection = 0;
        container.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function updateChatScrollButtonsVisibility(root) {
        const chat = root.querySelector('#xb-assistant-chat');
        const topButton = root.querySelector('#xb-assistant-scroll-top');
        const bottomButton = root.querySelector('#xb-assistant-scroll-bottom');
        if (!chat || !topButton || !bottomButton) return;

        const scrollTop = chat.scrollTop;
        const scrollHeight = chat.scrollHeight;
        const clientHeight = chat.clientHeight;
        const threshold = 80;

        topButton.classList.toggle('visible', scrollTop > threshold);
        bottomButton.classList.toggle('visible', scrollHeight - scrollTop - clientHeight > threshold);
    }

    function showChatScrollHelpers(root) {
        root.querySelector('#xb-assistant-scroll-helpers')?.classList.add('active');
    }

    function hideChatScrollHelpers(root) {
        root.querySelector('#xb-assistant-scroll-helpers')?.classList.remove('active');
    }

    function scheduleHideChatScrollHelpers(root) {
        if (chatScrollHideTimer) {
            clearTimeout(chatScrollHideTimer);
        }
        chatScrollHideTimer = setTimeout(() => {
            hideChatScrollHelpers(root);
            chatScrollHideTimer = null;
        }, 1500);
    }

    function handleAssistantChatScroll(root) {
        if (chatScrollTicking) return;
        chatScrollTicking = true;
        requestAnimationFrame(() => {
            updateChatScrollButtonsVisibility(root);
            showChatScrollHelpers(root);
            scheduleHideChatScrollHelpers(root);
            chatScrollTicking = false;
        });
    }

    return {
        renderMessages,
        renderApprovalPanel,
        followChatToBottom,
        bindChatScrollInput,
        resumeChatFollowing,
        scrollChatToTop,
        updateChatScrollButtonsVisibility,
        handleAssistantChatScroll,
    };
}
