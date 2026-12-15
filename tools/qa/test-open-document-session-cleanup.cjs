'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function main() {
  const app = fs.readFileSync(path.resolve(__dirname, '../../src/web/app.js'), 'utf8');
  const start = app.indexOf('async function closeDocumentReadSessionOnce');
  const end = app.indexOf('\nasync function openPicker(', start);
  assert(start >= 0 && end > start, 'open-session functions are present in the app');
  const closed = [];
  const context = vm.createContext({
    window: { desktop: { closeDocumentReadSession: async id => { closed.push(id); } } },
    closedDocumentReadSessions: new WeakSet(),
    interfaceText: text => text,
    cancelOlderDocumentOpens() {},
    TextDecoder,
    Uint8Array,
    performance,
    setTimeout,
    clearTimeout,
    console,
  });
  vm.runInContext(`${app.slice(start, end)}\n;globalThis.invokeOpen = openDocumentEntry;`, context);

  const badMetadataSession = {
    name: 'bad-metadata.md',
    fileSession: { id: 'bad-metadata-session', byteLength: -1, chunkBytes: 256 * 1024 },
  };
  await assert.rejects(context.invokeOpen(badMetadataSession, () => {}, { isCurrent: () => true }),
    /could not read this file/i);
  assert.deepEqual(closed, ['bad-metadata-session'], 'bad metadata closes the session exactly once');
  console.log('Open document cleanup closes a bad-metadata byte session exactly once.');
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
