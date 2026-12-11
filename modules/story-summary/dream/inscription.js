const banal = /^(?:好的?|好吧|好啊|嗯+|哦+|是的?|知道了|没事|没有|谢谢|我知道了)$/u;

function meaningful(text) {
    const units = text.replace(/[\p{P}\p{Z}\s]/gu, '');
    return units.length >= 3 && !banal.test(units);
}

export function chooseDreamInscription({ lines = [], title = '' }, fits) {
    for (const text of lines) if (fits(text)) return text;
    return title && fits(title) ? title : '';
}

const sentenceKey = value => value.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '');

// Discover candidates as their memories come within reading distance. Both
// owners relinquish a shared sentence, including the one encountered first.
export function createDreamLettering(fits) {
    const owners = new Map();
    let cache = new WeakMap();
    return {
        reset() { owners.clear(); cache = new WeakMap(); },
        remember(id, caption) {
            for (const text of caption?.lines ?? []) {
                const key = sentenceKey(text);
                if (!owners.has(key)) owners.set(key, id);
                else if (owners.get(key) !== null && owners.get(key) !== id) {
                    owners.set(key, null);
                    cache = new WeakMap();
                }
            }
        },
        choose(caption) {
            if (!caption) return '';
            if (!cache.has(caption)) {
                cache.set(caption, chooseDreamInscription(caption, text => owners.get(sentenceKey(text)) !== null && fits(text)));
            }
            return cache.get(caption);
        },
    };
}

// Whole literal sentences only. Quoted clauses keep their enclosing prose,
// so imagined speech, negation and an attribution cannot be cut away.
export function dreamSentenceCandidates(text) {
    const result = [];
    for (const line of text.split(/\r?\n/u)) {
        let start = 0;
        let quotes = 0;
        for (let i = 0; i < line.length; i++) {
            if (/[“「『]/u.test(line[i])) quotes++;
            if (/[”」』]/u.test(line[i])) quotes = Math.max(0, quotes - 1);
            if (quotes || !/[。！？!?]/u.test(line[i])) continue;
            while (i + 1 < line.length && /[。！？!?]/u.test(line[i + 1])) i++;
            const sentence = line.slice(start, i + 1).trim();
            start = i + 1;
            if (sentence.length <= 72 && meaningful(sentence)) result.push(sentence);
        }
        // At line end a closing quote can itself finish the sentence. Keep the
        // entire attribution (including qualifications like “本想说”), verbatim.
        const tail = line.slice(start).trim();
        if (!quotes && /[。！？!?][”」』]$/u.test(tail)
            && tail.length <= 72 && meaningful(tail)) result.push(tail);
    }
    return result;
}
