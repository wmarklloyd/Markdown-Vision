'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sourceLength = Number(process.argv[2] || 1_000_000_000);
if (!Number.isSafeInteger(sourceLength) || sourceLength < 1) {
  throw new RangeError('Source size must be a positive safe integer');
}

async function main() {
  const root = path.resolve(__dirname, '../..');
  const context = vm.createContext({ Blob, TextEncoder, TextDecoder, Uint8Array, Uint32Array, Int32Array });
  context.self = context;
  context.globalThis = context;
  context.importScripts = (...scripts) => {
    for (const script of scripts) {
      const filename = path.join(root, 'src/web', script);
      vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    }
  };

  const prefix = '```text\n';
  const suffix = '\n```\n\n# After\n';
  if (sourceLength <= prefix.length + suffix.length) {
    throw new RangeError(`Source size must exceed ${prefix.length + suffix.length} characters`);
  }
  const codeLength = sourceLength - prefix.length - suffix.length;
  const chunkChars = 64 * 1024;
  const stats = {
    codeChars: 0, codeChunks: 0, renderedRanges: 0, coveredThrough: 0,
    first: false, done: false, terminalNewline: false, afterHeading: false,
  };
  let failure = null;
  context.postMessage = (message) => {
    if (message.type === 'error') {
      failure = message.message;
      return;
    }
    if (message.type === 'stream-code') {
      if (message.sourceStart !== stats.coveredThrough || message.sourceEnd < message.sourceStart) {
        failure = 'Fenced code source ranges are not contiguous';
        return;
      }
      stats.coveredThrough = message.sourceEnd;
      stats.codeChunks += 1;
      stats.codeChars += message.code.text.length;
      stats.first ||= message.code.first;
      if (message.code.done) {
        stats.done = true;
        stats.terminalNewline = message.code.terminalNewline;
      }
      const body = message.code.text.endsWith('\n') ? message.code.text.slice(0, -1) : message.code.text;
      if (!/^x*$/.test(body) || body.includes('\n')) {
        failure = 'The worker changed fenced source text';
      }
      return;
    }
    if (message.type === 'stream-page') {
      if (message.sourceStart !== stats.coveredThrough || message.sourceEnd < message.sourceStart) {
        failure = 'Markdown source ranges are not contiguous after the fence';
        return;
      }
      stats.coveredThrough = message.sourceEnd;
      stats.renderedRanges += 1;
      stats.afterHeading ||= message.html.includes('id="after"');
    }
  };
  vm.runInContext(fs.readFileSync(path.join(root, 'src/web/large-markdown-worker.js'), 'utf8'), context,
    { filename: path.join(root, 'src/web/large-markdown-worker.js') });

  const started = performance.now();
  await context.onmessage({ data: {
    type: 'stream-start', mode: 'render', sourceLength,
    pageChars: 128 * 1024, maxCarryChars: 1024 * 1024,
    options: { locale: 'en', taskLabel: 'Task', alertLabels: {}, returnContext: false },
  } });

  for (let offset = 0; offset < sourceLength;) {
    const end = Math.min(sourceLength, offset + chunkChars);
    const pieces = [];
    let cursor = offset;
    if (cursor < prefix.length) {
      const count = Math.min(end, prefix.length) - cursor;
      pieces.push(prefix.slice(cursor, cursor + count));
      cursor += count;
    }
    const codeEnd = prefix.length + codeLength;
    if (cursor < codeEnd && end > cursor) {
      const count = Math.min(end, codeEnd) - cursor;
      pieces.push('x'.repeat(count));
      cursor += count;
    }
    if (cursor < end) pieces.push(suffix.slice(cursor - codeEnd, end - codeEnd));
    const source = pieces.join('');
    await context.onmessage({ data: {
      type: 'stream-chunk', id: offset, sourceStart: offset, source,
    } });
    if (failure) throw new Error(failure);
    offset = end;
  }
  await context.onmessage({ data: { type: 'stream-finish' } });
  if (failure) throw new Error(failure);

  const expectedCodeChars = codeLength + 1;
  if (!stats.first || !stats.done || !stats.terminalNewline || !stats.afterHeading
      || stats.codeChars !== expectedCodeChars || stats.coveredThrough !== sourceLength) {
    throw new Error(`Incomplete fenced render: ${JSON.stringify({ ...stats, expectedCodeChars, sourceLength })}`);
  }
  if (global.gc) global.gc();
  console.log(JSON.stringify({ sourceLength, codeChars: stats.codeChars, codeChunks: stats.codeChunks,
    followingMarkdownPages: stats.renderedRanges, elapsedMs: Math.round(performance.now() - started),
    heapUsedMiB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    rssMiB: Math.round(process.memoryUsage().rss / 1024 / 1024),
    firstChunk: stats.first, terminalNewline: stats.terminalNewline,
    followingHeading: stats.afterHeading, contiguousSourceCoverage: stats.coveredThrough === sourceLength,
  }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
