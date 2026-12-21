import { browserHostChatCompletionsClient } from '../../shared/host-llm/chat-completions/client.js';
import { readResponseCompletion } from '../agent-core/runtime/response-completion.js';

// The host's text-only helper strips HTTP status and the terminal SSE event.
// Keep its request format and delta decoder, but read the original receipt.
export async function requestPreparedText(payload, { signal, onDelta, getStreamingReply }, client = browserHostChatCompletionsClient) {
    const source = payload.chat_completion_source;
    let text = '', reason, protocol = 'openai';
    function receipt(data) {
        const google = data.candidates?.[0]?.finishReason;
        const claude = data.delta?.stop_reason ?? data.stop_reason;
        const end = google ?? claude ?? data.choices?.[0]?.finish_reason ?? data.delta?.finish_reason;
        if (end == null) return;
        reason = end;
        protocol = google != null ? 'google' : claude != null ? 'anthropic' : 'openai';
    }
    if (payload.stream) {
        const state = { reasoning: '', images: [], signature: '', toolSignatures: {} };
        await client.streamHostChatCompletion(payload, data => {
            if (data.choices?.[0]?.index > 0) return;
            receipt(data);
            const delta = getStreamingReply(data, state, { chatCompletionSource: source, overrideShowThoughts: false });
            if (!delta) return;
            text += delta;
            onDelta?.(delta, text);
        }, { signal });
    } else {
        const data = await client.createHostChatCompletion(payload, { signal });
        receipt(data);
        const choice = data.choices?.[0];
        text = choice?.message?.content ?? choice?.text ?? data.message?.content?.[0]?.text ?? data.content ?? '';
        onDelta?.(text, text);
    }
    return { text, ...readResponseCompletion(protocol, reason) };
}
