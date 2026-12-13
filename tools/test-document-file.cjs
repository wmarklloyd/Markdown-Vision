const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DOCUMENT_READ_BYTES, openDocumentFile, readDocumentText } = require('../src/electron/document-file.cjs');

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-document-file-'));
  const unicodePath = path.join(dir, 'unicode.md');
  const largePath = path.join(dir, 'large.md');
  try {
    const unicode = '\ufeff' + 'a'.repeat(DOCUMENT_READ_BYTES - 4) + '😀\r\nfinal';
    await fs.writeFile(unicodePath, unicode);
    const progress = [];
    assert.equal(await readDocumentText(unicodePath, undefined, (loaded, total) => progress.push({ loaded, total })),
      unicode, 'UTF-8 split across two reads, BOM, and CRLF survive');
    const total = Buffer.byteLength(unicode);
    assert.deepEqual(progress[0], { loaded: 0, total });
    assert.deepEqual(progress.at(-1), { loaded: total, total });
    assert.ok(progress.every((entry, index) => entry.total === total && entry.loaded <= total
      && (!index || entry.loaded >= progress[index - 1].loaded)));

    const position = 1024 ** 3;
    const writer = await fs.open(largePath, 'w');
    try {
      await writer.write(Buffer.from('first'), 0, 5, 0);
      await writer.write(Buffer.from('after 1 GiB'), 0, 11, position);
    } finally {
      await writer.close();
    }
    const document = await openDocumentFile(largePath);
    try {
      assert.equal(document.byteLength, position + 11);
      assert.equal((await document.read(0, 5)).toString(), 'first');
      assert.equal((await document.read(position)).toString(), 'after 1 GiB');
      assert.equal((await document.read(document.byteLength)).length, 0);
      await assert.rejects(document.read(0, DOCUMENT_READ_BYTES + 1), RangeError);
      const controller = new AbortController();
      controller.abort();
      await assert.rejects(document.read(0, 5, controller.signal), { name: 'AbortError' });
    } finally {
      await document.close();
    }
    const changed = await openDocumentFile(unicodePath);
    try {
      await fs.appendFile(unicodePath, 'changed');
      await assert.rejects(changed.verifyUnchanged(), /changed while/);
    } finally {
      await changed.close();
    }
  } finally {
    await fs.rm(unicodePath, { force: true });
    await fs.rm(largePath, { force: true });
    await fs.rmdir(dir);
  }
  console.log('Document file checks passed.');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
