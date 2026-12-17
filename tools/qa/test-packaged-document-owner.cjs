'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const archive = path.join(path.dirname(process.execPath), 'resources', 'app.asar');
  const { startDocumentOwner } = require(path.join(archive, 'src/electron/document-owner-client.cjs'));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-packaged-owner-'));
  const source = path.join(directory, 'document.md');
  const journal = path.join(directory, 'document.journal');
  let owner;
  try {
    await fs.writeFile(source, 'original\n');
    owner = startDocumentOwner();
    const opened = await owner.request('open', { source, journal, create: true });
    assert.equal(opened.length, 9);
    assert.equal(await owner.request('read', { start: 0, end: 9, revision: 0 }), 'original\n');
    const edited = await owner.request('edit', { start: 0, end: 8, text: 'changed', revision: 0 });
    assert.equal(edited.revision, 1);
    assert.equal(await owner.request('read', { start: 0, end: 8, revision: 1 }), 'changed\n');
    await owner.close({ reclaimUnused: true });
    owner = null;
    if (!process.argv[2]) throw new Error('A result path is required');
    await fs.writeFile(process.argv[2], 'passed');
    console.log('Packaged document owner opened, edited and read its revision.');
  } finally {
    await owner?.close().catch(() => {});
    await fs.rm(directory, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
