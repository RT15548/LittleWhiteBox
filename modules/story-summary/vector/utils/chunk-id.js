export const makeChunkId = (floor, index) => `c-${floor}-${index}`;
export const chunkIdFloor = id => Number(/^c-(\d+)-\d+$/.exec(id)?.[1]);
