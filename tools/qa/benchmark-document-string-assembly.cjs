'use strict';

const { performance } = require('node:perf_hooks');

const requestedChars = Number(process.argv[2] || 100_000_000);
const method = process.argv[3] || 'join';
const readChunkChars = 256 * 1024;
const sampleChars = 64 * 1024;
const pattern = 'x'.repeat(1022) + '\n\n';
const chunkChars = readChunkChars - readChunkChars % pattern.length;
const sourceLength = Math.floor(requestedChars / pattern.length) * pattern.length;
if (!Number.isSafeInteger(requestedChars) || requestedChars < 1) throw new RangeError('Pass a positive safe integer');
if (!['join', 'concat'].includes(method)) throw new TypeError('Method must be join or concat');

const input = pattern.repeat(chunkChars / pattern.length);
const inputBytes = Buffer.from(input);
const started = performance.now();
let source = '';
let chunks = method === 'join' ? [] : null;
let chunkIndex = 0;
for (let offset = 0; offset < sourceLength; offset += chunkChars) {
  const length = Math.min(chunkChars, sourceLength - offset);
  const bytes = Buffer.from(inputBytes.subarray(0, length));
  // Give every simulated decoder result its own backing string, as native
  // range reads do, while keeping the expected fixture text deterministic.
  bytes[0] = 65 + (chunkIndex++ % 26);
  const decodedChunk = bytes.toString('utf8');
  if (method === 'join') chunks.push(decodedChunk);
  else source += decodedChunk;
}
if (method === 'join') {
  source = chunks.join('');
  chunks = null;
}
const builtAt = performance.now();

let sampledChars = 0;
let checksum = 0;
for (let offset = 0; offset < source.length; offset += sampleChars) {
  const sample = source.slice(offset, Math.min(source.length, offset + sampleChars));
  sampledChars += sample.length;
  checksum += sample.charCodeAt(sample.length - 1) || 0;
}
const hasDocumentContext = /\]:|\]\(\s*<?#/.test(source);
const accessedAt = performance.now();
if (typeof global.gc === 'function') global.gc();
const memory = process.memoryUsage();

process.stdout.write(JSON.stringify({
  method,
  requestedChars,
  sourceChars: source.length,
  sourceBytes: source.length,
  readChunkChars: chunkChars,
  sampledChars,
  checksum,
  hasDocumentContext,
  buildMs: Math.round(builtAt - started),
  sourceAccessMs: Math.round(accessedAt - builtAt),
  totalMs: Math.round(accessedAt - started),
  heapUsedMiB: Math.round(memory.heapUsed / 1024 / 1024),
  rssMiB: Math.round(memory.rss / 1024 / 1024),
  rssHighWaterMiB: Math.round(process.resourceUsage().maxRSS / 1024),
}, null, 2) + '\n');
