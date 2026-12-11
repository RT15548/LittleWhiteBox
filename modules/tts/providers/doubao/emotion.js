// ============ 情绪处理 ============

const TTS_EMOTIONS = new Set([
    'happy', 'sad', 'angry', 'surprised', 'fear', 'hate', 'excited', 'coldness', 'neutral',
    'depressed', 'lovey-dovey', 'shy', 'comfort', 'tension', 'tender', 'storytelling', 'radio',
    'magnetic', 'advertising', 'vocal-fry', 'asmr', 'news', 'entertainment', 'dialect',
    'chat', 'warm', 'affectionate', 'authoritative',
]);

const EMOTION_CN_MAP = {
    '开心': 'happy', '高兴': 'happy', '愉悦': 'happy',
    '悲伤': 'sad', '难过': 'sad',
    '生气': 'angry', '愤怒': 'angry',
    '惊讶': 'surprised',
    '恐惧': 'fear', '害怕': 'fear',
    '厌恶': 'hate',
    '激动': 'excited', '兴奋': 'excited',
    '冷漠': 'coldness', '中性': 'neutral', '沮丧': 'depressed',
    '撒娇': 'lovey-dovey', '害羞': 'shy',
    '安慰': 'comfort', '鼓励': 'comfort',
    '咆哮': 'tension', '焦急': 'tension',
    '温柔': 'tender',
    '讲故事': 'storytelling', '自然讲述': 'storytelling',
    '情感电台': 'radio', '磁性': 'magnetic',
    '广告营销': 'advertising', '气泡音': 'vocal-fry',
    '低语': 'asmr', '新闻播报': 'news',
    '娱乐八卦': 'entertainment', '方言': 'dialect',
    '对话': 'chat', '闲聊': 'chat',
    '温暖': 'warm', '深情': 'affectionate', '权威': 'authoritative',
};

export function normalizeEmotion(raw) {
    if (!raw) return '';
    let val = String(raw).trim();
    if (!val) return '';
    val = EMOTION_CN_MAP[val] || EMOTION_CN_MAP[val.toLowerCase()] || val.toLowerCase();
    if (val === 'vocal - fry' || val === 'vocal_fry') val = 'vocal-fry';
    if (val === 'surprise') val = 'surprised';
    if (val === 'scare') val = 'fear';
    return TTS_EMOTIONS.has(val) ? val : '';
}
