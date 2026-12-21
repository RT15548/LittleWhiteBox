// Imported roles may carry a local thumbnail. No SVG, HTML, arbitrary remote
// URLs or object URLs survive persistence.
export function localAvatar(value) {
    if (typeof value !== 'string' || value.length > 65536 ||
        !/^data:image\/(?:webp|png|jpeg);base64,[a-z\d+/]+={0,2}$/i.test(value)) return '';
    try {
        const bytes = atob(value.split(',')[1]);
        if (bytes.length < 24) return '';
        if (value.startsWith('data:image/webp;') && bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP') return value;
        if (value.startsWith('data:image/png;') && bytes.startsWith('\x89PNG\r\n\x1a\n')) return value;
        if (value.startsWith('data:image/jpeg;') && bytes.startsWith('\xff\xd8\xff')) return value;
    } catch { return ''; }
    return '';
}

export async function thumbnail(document, file) {
    if (!file || !/^image\/(?:png|jpeg|webp)$/.test(file.type) || file.size > 8 * 1024 * 1024) {
        throw new Error('请使用不超过 8 MB 的 PNG、JPEG 或 WebP 图片。');
    }
    const image = document.createElement('img');
    const url = URL.createObjectURL(file);
    try {
        image.src = url;
        await image.decode();
        const size = Math.min(image.naturalWidth, image.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = Math.min(size, 160);
        canvas.getContext('2d').drawImage(image, (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2,
            size, size, 0, 0, canvas.width, canvas.height);
        const data = localAvatar(canvas.toDataURL('image/webp', 0.82)) || localAvatar(canvas.toDataURL('image/jpeg', 0.8));
        if (data) return data;
        throw new Error('无法生成头像缩略图。');
    } finally { URL.revokeObjectURL(url); }
}
