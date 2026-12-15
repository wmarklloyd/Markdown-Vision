'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');

async function main() {
  const [fixturePath] = process.argv.slice(2);
  if (!fixturePath) {
    throw new Error('Usage: node --expose-gc tools/qa/benchmark-large-document-worker.cjs FIXTURE.md');
  }

  const root = path.resolve(__dirname, '../..');
  const source = fs.readFileSync(fixturePath, 'utf8');
  const worker = { messages: [], firstBatchMs: null, firstBatchProgress: null, htmlCharacters: 0, batchCount: 0 };
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint32Array,
    Int32Array,
    Blob: undefined,
  });
  context.self = context;
  context.globalThis = context;
  context.importScripts = (...scripts) => {
    for (const script of scripts) {
      const filename = path.join(root, 'src/web', script);
      vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    }
  };
  context.postMessage = (message) => {
    if (message.type === 'batch') {
      worker.batchCount += 1;
      if (worker.firstBatchMs === null) {
        worker.firstBatchMs = performance.now() - started;
        worker.firstBatchProgress = message.progress;
      }
      worker.htmlCharacters += (message.html?.length || 0) + (message.rows?.length || 0);
      worker.messages.push({ type: 'batch', done: message.done });
    } else {
      worker.messages.push(message);
    }
  };

  const workerPath = path.join(root, 'src/web/large-markdown-worker.js');
  vm.runInContext(fs.readFileSync(workerPath, 'utf8'), context, { filename: workerPath });
  const before = process.memoryUsage();
  const started = performance.now();
  await context.onmessage({ data: { type: 'start', source, options: { locale: 'en' } } });
  while (worker.messages.at(-1)?.done !== true && !worker.messages.some((message) => message.type === 'error')) {
    worker.messages.length = 0;
    await context.onmessage({ data: { type: 'next' } });
  }
  const totalMs = performance.now() - started;
  const beforeGc = process.memoryUsage();
  const maxRssKiB = process.resourceUsage().maxRSS;
  if (typeof global.gc === 'function') global.gc();
  const afterGc = process.memoryUsage();
  const error = worker.messages.find((message) => message.type === 'error');
  if (error) throw new Error(`Worker failed: ${error.message}`);

  console.log(JSON.stringify({
    fixture: path.resolve(fixturePath),
    sourceBytes: Buffer.byteLength(source),
    firstBatchMs: Math.round(worker.firstBatchMs * 10) / 10,
    firstBatchProgress: worker.firstBatchProgress,
    totalMs: Math.round(totalMs * 10) / 10,
    batches: worker.batchCount,
    htmlCharacters: worker.htmlCharacters,
    rssBeforeMiB: Math.round(before.rss / 1024 / 1024),
    rssAfterBatchesMiB: Math.round(beforeGc.rss / 1024 / 1024),
    rssHighWaterMiB: Math.round(maxRssKiB / 1024),
    heapBeforeMiB: Math.round(before.heapUsed / 1024 / 1024),
    heapBeforeGcMiB: Math.round(beforeGc.heapUsed / 1024 / 1024),
    heapAfterGcMiB: Math.round(afterGc.heapUsed / 1024 / 1024),
    gcExposed: typeof global.gc === 'function',
  }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
