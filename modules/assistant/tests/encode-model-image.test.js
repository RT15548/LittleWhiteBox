import test from 'node:test';
import { runInChromium } from './helpers/chromium.js';

async function checkInBrowser() {
    const { encodeModelImage } = await import('../app-src/runtime/request-images.js');
    const cap = 3.5 * 1024 * 1024;
    const expect = (condition, description) => { if (!condition) throw new Error(description); };
    const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
    const fromUrl = async url => (await fetch(url)).blob();
    const sameBlob = async (actual, expected) => {
        const left = await bytes(actual);
        const right = await bytes(expected);
        expect(actual.type === expected.type && left.length === right.length && left.every((byte, index) => byte === right[index]),
            `${expected.type}: image bytes or MIME type changed`);
    };
    const makeImage = async (width, height, type) => {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ed391c';
        ctx.fillRect(0, 0, width, height);
        const blob = await canvas.convertToBlob({ type });
        expect(blob.type === type, `Browser could not create ${type} fixture`);
        return blob;
    };
    const inspect = async (source, result, type, width, height, pixelTest) => {
        expect(result.url?.startsWith(`data:${type};base64,`), `${source}: unexpected output MIME type`);
        const output = await fromUrl(result.url);
        expect(output.size > 0 && output.size <= cap, `${source}: encoded blob exceeds the byte cap`);
        const header = await bytes(output.slice(0, 4));
        expect(type === 'image/png' ? header.join() === '137,80,78,71' : header.slice(0, 3).join() === '255,216,255',
            `${source}: output bytes do not match ${type}`);
        const bitmap = await createImageBitmap(output);
        try {
            expect(bitmap.width === width && bitmap.height === height,
                `${source}: expected ${width}×${height}, got ${bitmap.width}×${bitmap.height}`);
            if (pixelTest) {
                const ctx = new OffscreenCanvas(1, 1).getContext('2d');
                ctx.drawImage(bitmap, 0, 0, 1, 1, 0, 0, 1, 1);
                expect(pixelTest(ctx.getImageData(0, 0, 1, 1).data), `${source}: unexpected top-left pixel`);
            }
        } finally {
            bitmap.close();
        }
    };

    for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
        const small = await makeImage(12, 8, type);
        if (type === 'image/jpeg') await sameBlob(await fromUrl((await encodeModelImage(small)).url), small);
        else await inspect(`small ${type}`, await encodeModelImage(small), 'image/jpeg', 12, 8);
        const portrait = type === 'image/webp';
        const source = await makeImage(portrait ? 1000 : 2000, portrait ? 2000 : 1000, type);
        const original = new Blob([await source.arrayBuffer()], { type });
        await inspect(type, await encodeModelImage(source), 'image/jpeg',
            portrait ? 784 : 1568, portrait ? 1568 : 784, ([r, g, b, a]) => r > 220 && g < 75 && b < 50 && a === 255);
        await sameBlob(source, original);
        const bitmap = await createImageBitmap(source);
        expect(bitmap.width === (portrait ? 1000 : 2000) && bitmap.height === (portrait ? 2000 : 1000), `${type}: original dimensions changed`);
        bitmap.close();
    }

    // A 2×1 GIF with a red first frame and a blue second frame.
    const gif = await fromUrl('data:image/gif;base64,R0lGODlhAgABAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgABAAAIBQABAAgIACH5BAEKAAEALAAAAAACAAEAgQAA/wAAAAAAAAAAAAgFAAEACAgAOw==');
    const gifBefore = new Blob([await gif.arrayBuffer()], { type: gif.type });
    await inspect('GIF first frame', await encodeModelImage(gif), 'image/jpeg', 2, 1,
        ([r, g, b, a]) => r > 220 && g < 60 && b < 60 && a === 255);
    await sameBlob(gif, gifBefore);

    // Deterministic RGB noise makes PNG larger than the cap without exceeding the dimension limit.
    // Leave the first rows transparent to check the JPEG copy's white background.
    const canvas = new OffscreenCanvas(1200, 1200);
    const ctx = canvas.getContext('2d');
    const noisy = ctx.createImageData(canvas.width, canvas.height);
    let seed = 0x9e3779b9;
    for (let index = 64 * canvas.width * 4; index < noisy.data.length; index += 4) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        noisy.data[index] = seed & 255;
        noisy.data[index + 1] = (seed >>> 8) & 255;
        noisy.data[index + 2] = (seed >>> 16) & 255;
        noisy.data[index + 3] = 255;
    }
    ctx.putImageData(noisy, 0, 0);
    const overCap = await canvas.convertToBlob({ type: 'image/png' });
    expect(overCap.size > cap, 'PNG fixture must exceed the byte cap');
    // Embedded art has different requirements from a model preview. Losing
    // transparency or animation would permanently damage an exported card.
    const { prepareCardImage } = await import('../../card-workspace/asset-image.js');
    const embedded = await prepareCardImage(overCap);
    expect(embedded.converted && embedded.blob.type === 'image/webp' && embedded.blob.size < overCap.size,
        'Card image was not reduced to a smaller WebP');
    const art = await createImageBitmap(embedded.blob);
    try {
        expect(art.width === canvas.width && art.height === canvas.height, 'Automatic conversion changed the dimensions');
        const preview = new OffscreenCanvas(1, 1).getContext('2d');
        preview.drawImage(art, 0, 0);
        expect(preview.getImageData(0, 0, 1, 1).data[3] === 0, 'Card transparency was flattened');
    } finally { art.close(); }
    await sameBlob((await prepareCardImage(overCap, { mode: 'original' })).blob, overCap);
    await sameBlob((await prepareCardImage(gif, { mode: 'webp' })).blob, gifBefore);
    await sameBlob((await prepareCardImage(embedded.blob)).blob, embedded.blob);
    // An explicit setting must take effect even for an existing WebP or when
    // resizing makes a larger file (wrong artwork / repeated tool calls).
    const requantized = await prepareCardImage(embedded.blob, { quality: 0.2 });
    expect(requantized.converted && requantized.blob.size < embedded.blob.size, 'Explicit WebP quality ignored');
    const scaled = await prepareCardImage(overCap, { maxEdge: 512 });
    const small = await createImageBitmap(scaled.blob);
    try { expect(small.width === 512 && small.height === 512, 'The requested card image size was not applied'); }
    finally { small.close(); }
    const encode = HTMLCanvasElement.prototype.toBlob;
    try {
        HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
            encode.call(this, blob => callback(new Blob([blob, new Uint8Array(1024)], { type: blob.type })), ...args);
        };
        const resized = await prepareCardImage(await makeImage(12, 8, 'image/png'), { maxEdge: 6 });
        const icon = await createImageBitmap(resized.blob);
        try { expect(icon.width === 6 && icon.height === 4, 'Larger encoded copy lost the requested size'); }
        finally { icon.close(); }
    } finally { HTMLCanvasElement.prototype.toBlob = encode; }
    await inspect('over-budget PNG', await encodeModelImage(overCap), 'image/jpeg', 1200, 1200,
        ([r, g, b, a]) => r >= 250 && g >= 250 && b >= 250 && a === 255);

    // Pad real canvas output to one byte above the cap to exercise final overflow.
    const convert = OffscreenCanvas.prototype.convertToBlob;
    try {
        OffscreenCanvas.prototype.convertToBlob = async function (options) {
            const blob = await convert.call(this, options);
            return new Blob([blob, new Uint8Array(cap + 1 - blob.size)], { type: blob.type });
        };
        const result = await encodeModelImage(gif);
        expect(result.tooLarge === true && !result.url, 'An over-budget final encoding must not produce an image URL');
    } finally {
        OffscreenCanvas.prototype.convertToBlob = convert;
    }

    await encodeModelImage(new Blob(['invalid PNG'], { type: 'image/png' })).then(
        () => { throw new Error('Corrupt image unexpectedly accepted'); },
        error => expect(error instanceof DOMException, 'Corrupt input should propagate the browser decode failure'),
    );
}

test('model image normalization uses the browser codecs and request-copy limits', { timeout: 30_000 }, t =>
    runInChromium(t, checkInBrowser));
