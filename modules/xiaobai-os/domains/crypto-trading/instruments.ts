import type { Symbol } from './types.js';
export const SYMBOLS: readonly Symbol[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'LTCUSDT'];
export const INSTRUMENTS = Object.freeze({
    BTCUSDT: { base: 'BTC', name: 'Bitcoin', glyph: '₿', color: '#ee9e27' },
    ETHUSDT: { base: 'ETH', name: 'Ethereum', glyph: 'Ξ', color: '#677cba' },
    SOLUSDT: { base: 'SOL', name: 'Solana', glyph: '◎', color: '#7270cb' },
    LTCUSDT: { base: 'LTC', name: 'Litecoin', glyph: 'Ł', color: '#3879c4' },
});
export const isSymbol = (value: unknown): value is Symbol => SYMBOLS.includes(value as Symbol);
export const symbolMap = <T>(create: (symbol: Symbol) => T): Record<Symbol, T> =>
    Object.fromEntries(SYMBOLS.map(symbol => [symbol, create(symbol)])) as Record<Symbol, T>;
