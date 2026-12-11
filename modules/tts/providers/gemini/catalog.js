import { VOICE_GENDERS } from './protocol.js';

const GENDER_NAMES = { female: '女声', male: '男声', neutral: '中性声' };
export const GENDERS = Object.freeze(Object.fromEntries(VOICE_GENDERS.map(gender => [gender, GENDER_NAMES[gender]])));

// Voices: https://ai.google.dev/gemini-api/docs/speech-generation#prebuilt-voices
// Gender: Google's Chirp 3 HD table for the same 30 voices, https://docs.cloud.google.com/text-to-speech/docs/chirp3-hd
const featured = [
    ['Zephyr', '明亮', 'female'], ['Puck', '欢快', 'male'], ['Charon', '知性', 'male'],
    ['Kore', '坚定', 'female'], ['Fenrir', '激昂', 'male'], ['Leda', '年轻', 'female'],
    ['Orus', '坚定', 'male'], ['Aoede', '轻快', 'female'], ['Callirrhoe', '随和', 'female'],
    ['Autonoe', '明亮', 'female'], ['Enceladus', '气声', 'male'], ['Iapetus', '清晰', 'male'],
    ['Umbriel', '随和', 'male'], ['Algieba', '顺滑', 'male'], ['Despina', '顺滑', 'female'],
    ['Erinome', '清晰', 'female'], ['Algenib', '沙哑', 'male'], ['Rasalgethi', '知性', 'male'],
    ['Laomedeia', '欢快', 'female'], ['Achernar', '柔和', 'female'], ['Alnilam', '坚定', 'male'],
    ['Schedar', '平稳', 'male'], ['Gacrux', '成熟', 'female'], ['Pulcherrima', '直率', 'female'],
    ['Achird', '亲切', 'male'], ['Zubenelgenubi', '随性', 'male'], ['Vindemiatrix', '温柔', 'female'],
    ['Sadachbia', '活泼', 'male'], ['Sadaltager', '博学', 'male'], ['Sulafat', '温暖', 'female'],
].map(([value, tag, gender]) => ({ value, name: value, gender, tags: [tag] }));

export function recommendedVoices(query, gender = '') {
    const keyword = query.trim().toLowerCase();
    return featured.filter(voice => (!gender || voice.gender === gender) &&
        `${voice.name.toLowerCase()} ${voice.tags[0]}`.includes(keyword));
}
