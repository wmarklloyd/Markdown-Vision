'use strict';

// Real-file session benchmark. This does not exercise the app UI or Markdown
// parser. It creates disposable files in the OS temp directory, so the peak
// disk requirement is about three times the fixture size.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { openSession } = require('./experimental-durable-session.cjs');

async function writeFixture(filename, size) {
  const file = await fs.open(filename, 'wx');
  const pattern = Buffer.from('A realistic paragraph with words and punctuation for indexing.\n\n'.repeat(16384));
  try {
    for (let offset = 0; offset < size;) {
      const count = Math.min(pattern.length, size - offset);
      let written = 0;
      while (written < count) {
        const part = await file.write(pattern, written, count - written, offset + written);
        if (!part.bytesWritten) throw new Error('Fixture write made no progress');
        written += part.bytesWritten;
      }
      offset += count;
    }
  } finally { await file.close(); }
}

async function run() {
  const mib = Number(process.argv[2] || 100);
  if (!Number.isSafeInteger(mib) || mib < 1 || mib > 2048) throw new RangeError('Specify a fixture size in MiB (1–2048)');
  const size = mib * 1024 * 1024;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-session-benchmark-'));
  const original = path.join(dir, 'input.md');
  const journal = path.join(dir, 'journal');
  const output = path.join(dir, 'recovered.md');
  const result = { fixtureBytes: size, peakRssBytes: 0 };
  const observe = () => { result.peakRssBytes = Math.max(result.peakRssBytes, process.memoryUsage().rss); };
  const sampler = setInterval(observe, 50);
  let session;
  try {
    await writeFixture(original, size);
    let started = performance.now();
    let firstContentAt = null;
    session = await openSession(original, journal, { create: true,
      onPage() { if (firstContentAt === null) firstContentAt = performance.now(); } });
    result.firstContentMs = Math.round(firstContentAt - started);
    result.openMs = Math.round(performance.now() - started);
    assert.equal(session.store.length, size);
    const position = size - 100;
    started = performance.now();
    await session.edit(position, position + 5, 'EDITED', 0);
    result.editMs = Math.round(performance.now() - started);
    assert.equal(await session.store.readTextRange(position, position + 6), 'EDITED');
    started = performance.now();
    const saved = await session.saveRecoveryCopy(output);
    result.saveMs = Math.round(performance.now() - started);
    assert.equal(saved.writtenBytes, size + 1);
    await session.close();
    session = null;
    started = performance.now();
    session = await openSession(original, journal);
    result.reopenMs = Math.round(performance.now() - started);
    assert.equal(session.store.revision, 1);
    assert.equal(await session.store.readTextRange(position, position + 6), 'EDITED');
    const savedFile = await fs.open(output, 'r');
    try {
      const sample = Buffer.alloc(6);
      assert.equal((await savedFile.read(sample, 0, sample.length, position)).bytesRead, sample.length);
      assert.equal(sample.toString(), 'EDITED');
    } finally { await savedFile.close(); }
    observe();
    result.maxRssFromResourceUsage = process.resourceUsage().maxRSS * 1024;
    console.log(JSON.stringify(result));
  } finally {
    clearInterval(sampler);
    await session?.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
