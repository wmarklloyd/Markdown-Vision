'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { openSession } = require('./experimental-durable-session.cjs');
const { buildReferenceIndex } = require('./experimental-reference-index.cjs');
const { createWorker, currentRender } = require('./test-markdown-page-worker.cjs');

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-reference-proof-'));
  const sourcePath = path.join(dir, 'source.md');
  const journalPath = path.join(dir, 'journal');
  const source = '# Jump\n\n# Future\n\n' + 'padding\n\n'.repeat(30)
    + '[Jump][destination] and [Future][unset]\n\n' + 'more\n\n'.repeat(30)
    + '[destination]: #custom\n\n[destination]: #ignored\n';
  try {
    await fs.writeFile(sourcePath, source);
    const session = await openSession(sourcePath, journalPath, { create: true });
    const worker = await createWorker();
    const expected = /<h1\b[^>]*\bid="([^"]+)"/.exec(currentRender(worker, source, {}))[1];
    assert.equal(expected, 'custom');
    for (const pageChars of [64, 128, 512]) {
      const index = await buildReferenceIndex(session.store, { pageChars, inputChunkChars: 17 });
      assert.equal(index.aliases.jump, expected, 'a forward reference resolves independently of page size');
      assert.ok(index.candidatePages > 0);
      await index.close();
    }
    const old = await buildReferenceIndex(session.store, { pageChars: 64, inputChunkChars: 17 });
    const start = source.indexOf('#custom');
    await session.edit(start, start + '#custom'.length, '#changed', 0);
    const updated = await buildReferenceIndex(session.store, { pageChars: 64, inputChunkChars: 17 });
    assert.equal(updated.aliases.jump, 'changed', 'a changed forward definition updates its earlier consumer');
    assert.equal(old.aliases.jump, 'custom', 'an index remains attached to its pinned source revision');
    assert.equal(updated.aliases.future, undefined, 'an unresolved consumer remains inactive');
    const suffix = '\n[unset]: #future-target\n';
    await session.edit(session.store.length, session.store.length, suffix, 1);
    const resolved = await buildReferenceIndex(session.store, { pageChars: 64, inputChunkChars: 17 });
    assert.equal(resolved.aliases.future, 'future-target', 'adding a definition resolves an earlier unresolved consumer');
    await old.close();
    await updated.close();
    await resolved.close();
    await session.edit(session.store.length, session.store.length, '\n' + 'long '.repeat(100), 2);
    await assert.rejects(buildReferenceIndex(session.store, { pageChars: 64, inputChunkChars: 17 }),
      /proven boundary/, 'unproven oversized blocks cannot silently produce a partial index');
    assert.equal(session.store.pinnedRevisions.size, 0, 'failed indexing releases its source revision');
    await session.close();
    console.log('Deferred reference index resolved forward aliases across page sizes and source revisions.');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

run().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
