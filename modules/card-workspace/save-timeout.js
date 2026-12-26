// Leave a separate window for the initial read and for confirmation after a
// lost write response. Manual and assistant saves follow the same policy.
export const CARD_WRITE_TIMEOUT_MS = 180_000;
export const CARD_SAVE_TIMEOUT_MS = 3 * CARD_WRITE_TIMEOUT_MS;
