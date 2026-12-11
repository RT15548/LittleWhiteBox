'use strict';

function getRetryDelay(status, attempt, busyDelayMs) {
    if (status === 429) return attempt < 2 && busyDelayMs > 0 ? Math.min(busyDelayMs * (attempt + 1), 0x7fffffff) : null;
    return attempt === 0 && (status === 410 || (status >= 500 && status < 600)) ? 0 : null;
}

module.exports = { getRetryDelay };
