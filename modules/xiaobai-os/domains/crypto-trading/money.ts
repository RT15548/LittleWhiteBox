/** All persisted amounts are integer 10^-8 units. Floating point is presentation only. */
export const UNIT = 100_000_000n;
export function units(value: string): bigint {
    if (!/^-?\d+(?:\.\d{1,8})?$/.test(value)) { throw new Error('trade_amount'); }
    const negative = value.startsWith('-');
    const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
    const result = BigInt(whole) * UNIT + BigInt(fraction.padEnd(8, '0'));
    return negative ? -result : result;
}
export function decimal(value: bigint): string {
    const sign = value < 0n ? '-' : '';
    const magnitude = value < 0n ? -value : value;
    const tail = (magnitude % UNIT).toString().padStart(8, '0').replace(/0+$/, '');
    return `${sign}${magnitude / UNIT}${tail ? `.${tail}` : ''}`;
}
export const mul = (a: bigint, b: bigint) => a * b / UNIT;
export const min = (a: bigint, b: bigint) => a < b ? a : b;
export const max = (a: bigint, b: bigint) => a > b ? a : b;
export const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
export const amount = (value: string) => BigInt(value);
export const display = (value: string | bigint, digits = 2) => Number(decimal(BigInt(value))).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
