export function redactProviderText(text, secrets) {
    let result = text;
    const values = [...secrets].flatMap(secret => [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)]);
    for (const secret of [...new Set(values)].sort((left, right) => right.length - left.length)) {
        result = result.split(secret).join('[redacted]');
    }
    return result;
}

// Some relays return a provider error inside a successful HTTP response.
// Direct adapter consumers also record diagnostics, so never copy the whole body.
export function inBandProviderError(source, apiKey) {
    const clean = value => typeof value === 'string' && apiKey ? redactProviderText(value, [apiKey]) : value;
    const message = typeof source === 'string' ? source : source.message;
    const type = typeof source.type === 'string' ? clean(source.type) : undefined;
    const code = typeof source.code === 'number' || typeof source.code === 'string' && source.code
        ? clean(source.code) : type || 'AGENT_PROVIDER_ERROR';
    const error = new Error(typeof message === 'string' && message ? clean(message) : String(code));
    error.code = code;
    if (type) error.type = type;
    return error;
}
