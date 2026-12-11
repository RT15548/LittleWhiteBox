// A covering IndexedDB key: browsing/counting never deserializes image payloads.
// Derived on every write, removed with the image; not a second source of truth.
import { hasPreviewImage } from './image-record.js';

export const GALLERY_METADATA_INDEX = 'galleryMetadata';
export const BONUS_HISTORY_INDEX = 'bonusHistoryKey';

export function bonusHistoryKey(record) {
    const title = record.easterEgg === true && record.status === 'success' && String(record.title || '').trim();
    return title && record.chatId ? [String(record.chatId), Number(record.timestamp) || 0, String(record.messageId ?? ''), title] : null;
}

export function withGalleryMetadata(record) {
    const indexed = { ...record, galleryMetadata: [
        Number(record.timestamp) || 0,
        String(record.slotId || record.imgId),
        String(record.characterName || 'Unknown'),
        hasPreviewImage(record) ? 1 : 0,
        (record.base64?.length || 0) * 0.75,
        String(record.savedUrl || ''),
        String(record.presetId || ''),
        String(record.vibeNames || ''),
    ] };
    const key = bonusHistoryKey(record);
    if (key) indexed[BONUS_HISTORY_INDEX] = key;
    else delete indexed[BONUS_HISTORY_INDEX];
    return indexed;
}

export function galleryMetadataFromKey(key, imgId) {
    const [timestamp, slotId, characterName, displayable, sizeBytes, savedUrl, presetId = '', vibeNames = ''] = key;
    return { imgId, timestamp, slotId, characterName, displayable: !!displayable, sizeBytes, savedUrl: savedUrl || null, presetId, vibeNames };
}
