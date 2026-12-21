'use strict';

const { Worker } = require('node:worker_threads');
const entry = require('./v5-reference-entry.cjs');
const { referenceConversionError } = require('../../../providers/novelai/character-reference-contract.cjs');

async function prepareV5Reference(base64, signal) {
    signal?.throwIfAborted();
    let worker;
    let abort;
    try {
        worker = new Worker(entry.source, { eval: entry.eval, workerData: base64, execArgv: [] });
        return await new Promise((resolve, reject) => {
            abort = () => reject(signal.reason);
            signal?.addEventListener('abort', abort, { once: true });
            worker.once('message', result => result.error ? reject(result.error) : resolve(result));
            worker.once('error', reject);
            worker.once('exit', code => reject(new Error(`Reference worker exited without an image (${code})`)));
        });
    } catch (cause) {
        signal?.throwIfAborted();
        throw referenceConversionError(cause);
    } finally {
        if (abort) signal?.removeEventListener('abort', abort);
        await worker?.terminate();
    }
}

module.exports = { prepareV5Reference };
