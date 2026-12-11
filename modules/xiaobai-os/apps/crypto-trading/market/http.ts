export async function publicJson(base: string, endpoint: string, params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
    const response = await fetch(`${base}/${endpoint}?${new URLSearchParams(params)}`, { credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000) });
    if (!response.ok) { throw new Error('trade_network'); }
    return response.json();
}
