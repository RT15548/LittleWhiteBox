// The wire representation shared by Read, verified patch quotes and repair excerpts.
export function numberedLine(number, text, total) {
    return `${String(number).padStart(String(total).length, ' ')}\t${text}`;
}

export function parseNumberedQuote(text) {
    const rows = text.split('\n');
    let first;
    const content = [];
    for (const row of rows) {
        const match = /^ *(\d+)\t(.*)$/s.exec(row);
        if (!match) return null;
        const number = Number(match[1]);
        first ??= number;
        if (!Number.isSafeInteger(number) || number < 1 || number !== first + content.length) return null;
        content.push(match[2]);
    }
    return { first, content };
}
