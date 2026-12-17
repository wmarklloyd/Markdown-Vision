'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
app.disableHardwareAcceleration();
app.setPath('userData', path.join(process.env.MV_IDB_PROOF_DIR, 'profile'));

async function run() {
  const dir = process.env.MV_IDB_PROOF_DIR;
  const page = path.join(dir, 'index.html');
  await fs.writeFile(page, '<!doctype html><title>Insertion storage proof</title>');
  const win = new BrowserWindow({ show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  try {
    await win.loadFile(page);
    const insertPath = JSON.stringify(path.resolve(__dirname, '../../src/web/indexeddb-insert-buffer.js'));
    const storePath = JSON.stringify(path.resolve(__dirname, '../../src/web/open-document-store.js'));
    const pagePath = JSON.stringify(path.resolve(__dirname, '../../src/web/markdown-page-stream.js'));
    const editorPath = JSON.stringify(path.resolve(__dirname, '../../src/web/paged-source-editor.js'));
    const historyBytes = Number(process.env.MV_IDB_HISTORY_BYTES || 0);
    const historyTransform = process.env.MV_IDB_HISTORY_TRANSFORM === '1';
    const result = await win.webContents.executeJavaScript(`(async () => {
      const { IndexedDbInsertBuffer } = require(${insertPath});
      const { OpenDocumentStore } = require(${storePath});
      if (navigator.locks && indexedDB.databases) {
        const orphan = 'markdown-vision-inserts-locked-' + crypto.randomUUID();
        await new Promise((resolve, reject) => {
          const request = indexedDB.open(orphan, 1);
          request.onupgradeneeded = () => request.result.createObjectStore('slabs');
          request.onsuccess = () => { request.result.close(); resolve(); };
          request.onerror = () => reject(request.error);
        });
        const active = await IndexedDbInsertBuffer.create();
        await IndexedDbInsertBuffer.removeAbandoned();
        const names = (await indexedDB.databases()).map(item => item.name);
        if (names.includes(orphan) || !names.includes(active.name)) throw Error('Insertion storage cleanup removed an active database or retained an orphan');
        await active.dispose();
      }
      globalThis.MarkdownVisionMarkdownPageStream = require(${pagePath});
      const { PagedSourceEditor } = require(${editorPath});
      if (${historyBytes}) {
        const length = ${historyBytes};
        const source = OpenDocumentStore.open({ byteLength: length, chunkBytes: 1048576,
          async readRange(offset) { return new Uint8Array(Math.min(1048576, length - offset)).fill(120); }
        }, ${historyTransform} ? { insertTextBuffer: await IndexedDbInsertBuffer.create() } : {});
        await source.ready;
        const editor = new PagedSourceEditor(source, { windowChars: 1024 });
        await editor.open(0);
        if (${historyTransform}) {
          async function* transformed() {
            for await (const text of source.iterateTextRanges({ revision: 0 })) yield text.toUpperCase();
          }
          await editor.replaceSourceRangeFromChunks(0, length, transformed(), length);
        } else await editor.replaceSourceRange(0, length, 'z');
        await editor.prepareForSave();
        const bytes = new TextEncoder().encode('z');
        const saved = OpenDocumentStore.open({ byteLength: ${historyTransform} ? length : 1, chunkBytes: 1048576,
          async readRange(offset) {
            return ${historyTransform} ? new Uint8Array(Math.min(1048576, length - offset)).fill(88)
              : bytes.slice(offset, offset + 1048576);
          }
        }, { insertTextBuffer: await IndexedDbInsertBuffer.create() });
        await saved.ready;
        await editor.rebind(saved);
        await source.dispose();
        await editor.undo();
        if (saved.length !== length || await saved.readTextRange(length - 16, length) !== 'x'.repeat(16)) {
          throw Error('Large portable undo lost the document');
        }
        await editor.redo();
        if (saved.length !== (${historyTransform} ? length : 1)
            || await saved.readTextRange(0, 1) !== (${historyTransform} ? 'X' : 'z')) throw Error('Large portable redo failed');
        await editor.dispose();
        await saved.dispose();
        return { insertedChars: length, lineOffset: 0, revision: 2, collectedSlabs: 0 };
      }
      const original = 'start\\n' + 'x'.repeat(600000) + '\\nend';
      const originalBytes = new TextEncoder().encode(original);
      const oldStore = OpenDocumentStore.open({ byteLength: originalBytes.length, chunkBytes: 65536,
        async readRange(offset) { return originalBytes.slice(offset, offset + 65536); } });
      await oldStore.ready;
      const editor = new PagedSourceEditor(oldStore, { windowChars: 1024 });
      await editor.open(0);
      await editor.replaceSourceRange(6, 600006, 'replacement');
      await editor.open(0);
      await editor.applyInput(editor.text.replace('start', 'BEGIN'));
      const cancelledSave = new AbortController();
      cancelledSave.abort();
      let wasCancelled = false;
      try { await editor.prepareForSave({ signal: cancelledSave.signal }); }
      catch (error) { wasCancelled = error.name === 'AbortError'; }
      if (!wasCancelled || oldStore.length !== 21) throw Error('Cancelled history preparation changed the document');
      const midwayAbort = new AbortController();
      const historyStorage = await editor.historyStorage;
      const writePage = historyStorage.writeReaderFooterPage.bind(historyStorage);
      historyStorage.writeReaderFooterPage = async (...args) => {
        await writePage(...args);
        midwayAbort.abort();
      };
      wasCancelled = false;
      try { await editor.prepareForSave({ signal: midwayAbort.signal }); }
      catch (error) { wasCancelled = error.name === 'AbortError'; }
      historyStorage.writeReaderFooterPage = writePage;
      const remaining = await new Promise((resolve, reject) => {
        const request = historyStorage.database.transaction('reader-footer-pages').objectStore('reader-footer-pages').count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!wasCancelled || remaining) throw Error('Cancelled history preparation left staged pages');
      const historyProgress = [];
      await editor.prepareForSave({ onProgress: progress => historyProgress.push(progress) });
      if (!historyProgress.length || historyProgress.at(-1).completed !== 600000
          || historyProgress.at(-1).total !== 600000) throw Error('Selection history progress did not complete');
      const savedBytes = new TextEncoder().encode('BEGIN\\nreplacement\\nend');
      const replacementInserts = await IndexedDbInsertBuffer.create();
      const newStore = OpenDocumentStore.open({ byteLength: savedBytes.length, chunkBytes: 65536,
        async readRange(offset) { return savedBytes.slice(offset, offset + 65536); }
      }, { insertTextBuffer: replacementInserts });
      await newStore.ready;
      await editor.rebind(newStore);
      await oldStore.dispose();
      await editor.undo();
      if (await newStore.readTextRange(0, newStore.length) !== 'start\\nreplacement\\nend') throw Error('Portable ordinary edit undo failed');
      await editor.undo();
      if (await newStore.readTextRange(0, newStore.length) !== original) throw Error('Portable history lost the removed range');
      await editor.redo();
      if (await newStore.readTextRange(0, newStore.length) !== 'start\\nreplacement\\nend') throw Error('Portable redo changed the replacement');
      await editor.redo();
      if (await newStore.readTextRange(0, newStore.length) !== 'BEGIN\\nreplacement\\nend') throw Error('Portable ordinary edit redo failed');
      await editor.dispose();
      await newStore.dispose();
      const undoStore = OpenDocumentStore.open({ byteLength: originalBytes.length, chunkBytes: 65536,
        async readRange(offset) { return originalBytes.slice(offset, offset + 65536); } });
      await undoStore.ready;
      const undoEditor = new PagedSourceEditor(undoStore, { windowChars: 1024 });
      await undoEditor.open(0);
      await undoEditor.replaceSourceRange(6, 600006, 'replacement');
      await undoEditor.undo();
      await undoEditor.prepareForSave();
      const savedOriginal = OpenDocumentStore.open({ byteLength: originalBytes.length, chunkBytes: 65536,
        async readRange(offset) { return originalBytes.slice(offset, offset + 65536); }
      }, { insertTextBuffer: await IndexedDbInsertBuffer.create() });
      await savedOriginal.ready;
      await undoEditor.rebind(savedOriginal);
      await undoStore.dispose();
      await undoEditor.redo();
      if (await savedOriginal.readTextRange(0, savedOriginal.length) !== 'start\\nreplacement\\nend') throw Error('Redo after saving an undone replacement failed');
      await undoEditor.undo();
      if (await savedOriginal.readTextRange(0, savedOriginal.length) !== original) throw Error('Undo after redo and Save failed');
      await undoEditor.dispose();
      await savedOriginal.dispose();
      const largeInsertStore = OpenDocumentStore.open({ byteLength: originalBytes.length, chunkBytes: 65536,
        async readRange(offset) { return originalBytes.slice(offset, offset + 65536); } });
      await largeInsertStore.ready;
      const largeInsertEditor = new PagedSourceEditor(largeInsertStore, { windowChars: 1024 });
      await largeInsertEditor.open(0);
      const largeReplacement = 'y'.repeat(100000);
      await largeInsertEditor.replaceSourceRange(6, 600006, largeReplacement);
      if (largeInsertEditor.undoStack.at(-1).replacedRange.insertedText !== null) throw Error('Large inserted text was retained in history');
      await largeInsertEditor.prepareForSave();
      const largeSavedBytes = new TextEncoder().encode('start\\n' + largeReplacement + '\\nend');
      const largeSaved = OpenDocumentStore.open({ byteLength: largeSavedBytes.length, chunkBytes: 65536,
        async readRange(offset) { return largeSavedBytes.slice(offset, offset + 65536); }
      }, { insertTextBuffer: await IndexedDbInsertBuffer.create() });
      await largeSaved.ready;
      await largeInsertEditor.rebind(largeSaved);
      await largeInsertStore.dispose();
      await largeInsertEditor.undo();
      if (await largeSaved.readTextRange(0, largeSaved.length) !== original) throw Error('Large replacement undo failed');
      await largeInsertEditor.redo();
      if (await largeSaved.readTextRange(6, 100006) !== largeReplacement) throw Error('Large replacement redo failed');
      await largeInsertEditor.dispose();
      await largeSaved.dispose();
      const transformStore = OpenDocumentStore.open({ byteLength: originalBytes.length, chunkBytes: 65536,
        async readRange(offset) { return originalBytes.slice(offset, offset + 65536); }
      }, { insertTextBuffer: await IndexedDbInsertBuffer.create() });
      await transformStore.ready;
      const transformEditor = new PagedSourceEditor(transformStore, { windowChars: 1024 });
      await transformEditor.open(0);
      async function* failingTransform() { yield 'abc'; throw Error('injected transform failure'); }
      let transformRejected = false;
      try { await transformEditor.replaceSourceRangeFromChunks(6, 600006, failingTransform(), 600000); }
      catch { transformRejected = true; }
      if (!transformRejected || transformStore.revision !== 0 || transformStore.pinnedRevisions.size) {
        throw Error('A failed streamed transform changed the revision or retained a lease');
      }
      async function* transform() {
        for await (const text of transformStore.iterateTextRanges({ start: 6, end: 600006, revision: 0 })) {
          yield text.toUpperCase();
        }
      }
      await transformEditor.replaceSourceRangeFromChunks(6, 600006, transform(), 600000);
      await transformEditor.prepareForSave();
      const transformedBytes = new TextEncoder().encode('start\\n' + 'X'.repeat(600000) + '\\nend');
      const transformedStore = OpenDocumentStore.open({ byteLength: transformedBytes.length, chunkBytes: 65536,
        async readRange(offset) { return transformedBytes.slice(offset, offset + 65536); }
      }, { insertTextBuffer: await IndexedDbInsertBuffer.create() });
      await transformedStore.ready;
      await transformEditor.rebind(transformedStore);
      await transformStore.dispose();
      await transformEditor.undo();
      if (await transformedStore.readTextRange(0, transformedStore.length) !== original) throw Error('Streamed transform undo failed after rebind');
      await transformEditor.redo();
      if (await transformedStore.readTextRange(6, 600006) !== 'X'.repeat(600000)) throw Error('Streamed transform redo failed after rebind');
      await transformEditor.dispose();
      await transformedStore.dispose();
      const inserts = await IndexedDbInsertBuffer.create();
      const name = inserts.name;
      const bytes = new TextEncoder().encode('original\\n');
      const store = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 16,
        async readRange(offset) { return bytes.slice(offset, offset + 16); }
      }, { insertTextBuffer: inserts });
      await store.ready;
      const chunk = 'abc😀\\n'.repeat(1024);
      async function* chunks() { for (let i = 0; i < 128; i++) yield chunk; }
      const inserted = await store.replaceRangeFromChunks(0, 0, chunks(), chunk.length * 128, { baseRevision: 0 });
      if (inserted.length !== bytes.length + chunk.length * 128) throw Error('Incorrect inserted length');
      if (await store.readTextRange(0, chunk.length) !== chunk) throw Error('Inserted content mismatch');
      const line = await store.lineToOffset(1000);
      if (line !== 1000 * 'abc😀\\n'.length) throw Error('Line index mismatch');
      const release = store.retainRevision(1);
      await store.replaceRange(2, 6, 'replacement\\n', { baseRevision: 1 });
      if (await store.readTextRange(0, chunk.length, { revision: 1 }) !== chunk) throw Error('Pinned revision changed');
      release();
      const originalPrepare = inserts.prepare.bind(inserts);
      const slabsBeforeFailure = await inserts._transaction('readonly', slabs => slabs.count());
      let count = 0;
      inserts.prepare = (...args) => { if (++count === 2) throw Error('injected insert failure'); return originalPrepare(...args); };
      try {
        await store.applyEdits([{ start: 0, end: 0, text: 'X' },
          { start: store.length, end: store.length, text: 'Y' }], { baseRevision: 2 });
        throw Error('Transaction unexpectedly succeeded');
      } catch (error) { if (!String(error.message).includes('injected insert failure')) throw error; }
      if (store.revision !== 2) throw Error('Failed transaction changed the revision');
      await inserts.cleanup;
      const slabsAfterFailure = await inserts._transaction('readonly', slabs => slabs.count());
      if (slabsAfterFailure !== slabsBeforeFailure) throw Error('Failed transaction leaked staged slabs');
      inserts.prepare = originalPrepare;
      const controller = new AbortController();
      async function* cancelledChunks() {
        yield 'x'.repeat(32768);
        controller.abort();
        yield 'y';
      }
      try {
        await store.replaceRangeFromChunks(0, 0, cancelledChunks(), 32769, { baseRevision: 2, signal: controller.signal });
        throw Error('Cancelled edit unexpectedly succeeded');
      } catch (error) { if (error.name !== 'AbortError') throw error; }
      if (await inserts._transaction('readonly', slabs => slabs.count()) !== slabsBeforeFailure) {
        throw Error('Cancelled insertion leaked staged slabs');
      }
      const textBeforeQuotaFailure = await store.readTextRange(0, 20);
      const transaction = inserts._transaction.bind(inserts);
      let quotaWrites = 0;
      inserts._transaction = (mode, action) => {
        if (mode === 'readwrite' && ++quotaWrites === 2) {
          return Promise.reject(new DOMException('Injected quota exhaustion', 'QuotaExceededError'));
        }
        return transaction(mode, action);
      };
      async function* quotaChunks() { yield 'q'.repeat(65536); }
      try {
        await store.replaceRangeFromChunks(0, 0, quotaChunks(), 65536, { baseRevision: 2 });
        throw Error('Quota failure unexpectedly succeeded');
      } catch (error) { if (error.name !== 'QuotaExceededError') throw error; }
      inserts._transaction = transaction;
      if (store.revision !== 2 || await store.readTextRange(0, 20) !== textBeforeQuotaFailure) {
        throw Error('A quota failure damaged the existing document');
      }
      if (await inserts._transaction('readonly', slabs => slabs.count()) !== slabsBeforeFailure) {
        throw Error('A quota failure leaked previously staged slabs');
      }
      await store.replaceRange(0, 0, 'ok', { baseRevision: 2 });
      await store.checkoutRevision(2);
      if (await store.readTextRange(0, 20) !== textBeforeQuotaFailure) throw Error('The document could not be used after quota failure');
      await store.dispose();
      if (indexedDB.databases && (await indexedDB.databases()).some(item => item.name === name)) throw Error('Database was not removed');
      const gcInserts = await IndexedDbInsertBuffer.create();
      const gcBytes = new TextEncoder().encode('base');
      const gcStore = OpenDocumentStore.open({ byteLength: gcBytes.length, chunkBytes: 16,
        async readRange(offset) { return gcBytes.slice(offset, offset + 16); }
      }, { insertTextBuffer: gcInserts });
      await gcStore.ready;
      await gcStore.replaceRange(0, 0, 'a'.repeat(65536));
      const releaseGcRevision = gcStore.retainRevision(1);
      await gcStore.replaceRange(0, 65536, '', { baseRevision: 1 });
      gcStore.releaseRevision(0);
      const whilePinned = await gcStore.collectUnusedInsertText();
      if (!whilePinned.complete || whilePinned.removed !== 0) throw Error('A pinned slab was collected');
      if (await gcStore.readTextRange(0, 3, { revision: 1 }) !== 'aaa') throw Error('Pinned text became unreadable');
      releaseGcRevision();
      gcStore.releaseRevision(1);
      const collected = await gcStore.collectUnusedInsertText();
      if (!collected.complete || collected.removed !== 2) throw Error('Unreachable slabs were not collected');
      await gcStore.replaceRange(0, 0, 'b'.repeat(32768), { baseRevision: 2 });
      const skipped = await gcStore.collectUnusedInsertText({ maxNodes: 1 });
      if (skipped.complete || skipped.removed !== 0) throw Error('A budgeted incomplete scan deleted data');
      await gcStore.replaceRange(0, 32768, '', { baseRevision: 3 });
      gcStore.releaseRevision(3);
      let started;
      let resume;
      const entered = new Promise(resolve => { started = resolve; });
      const gate = new Promise(resolve => { resume = resolve; });
      const realCollect = gcInserts.collectGarbage.bind(gcInserts);
      gcInserts.collectGarbage = async (...args) => { started(); await gate; return realCollect(...args); };
      const sweep = gcStore.collectUnusedInsertText();
      await entered;
      await gcStore.replaceRange(0, 0, 'new', { baseRevision: 4 });
      resume();
      await sweep;
      if (await gcStore.readTextRange(0, 7) !== 'newbase') throw Error('Collection removed a concurrent insertion');
      const gcAbort = new AbortController();
      gcAbort.abort();
      try {
        await gcStore.collectUnusedInsertText({ signal: gcAbort.signal });
        throw Error('Cancelled collection unexpectedly succeeded');
      } catch (error) { if (error.name !== 'AbortError') throw error; }
      if (await gcStore.readTextRange(0, 7) !== 'newbase') throw Error('Cancelled collection damaged live text');
      async function* bulkChunks() { for (let i = 0; i < 300; i++) yield 'c'.repeat(32768); }
      await gcStore.replaceRangeFromChunks(0, 0, bulkChunks(), 300 * 32768, { baseRevision: 5 });
      await gcStore.replaceRange(0, 300 * 32768, '', { baseRevision: 6 });
      gcStore.releaseRevision(6);
      const bulkCollection = await gcStore.collectUnusedInsertText();
      if (bulkCollection.removed !== 300) throw Error('Collection did not continue across bounded batches');
      if (await gcStore.readTextRange(0, 7) !== 'newbase') throw Error('Bulk collection damaged live text');
      await gcStore.replaceRange(0, 0, 'd'.repeat(65536), { baseRevision: 7 });
      let saveEntered;
      let continueSave;
      const saveStarted = new Promise(resolve => { saveEntered = resolve; });
      const saveGate = new Promise(resolve => { continueSave = resolve; });
      let output = '';
      const writing = gcStore.writeRevision(async part => {
        if (!output) { saveEntered(); await saveGate; }
        output += part;
      }, { revision: 8, chunkChars: 32768 });
      await saveStarted;
      await gcStore.replaceRange(0, 65536, '', { baseRevision: 8 });
      if (gcStore.releaseRevision(8) !== false) throw Error('An active save did not retain its source revision');
      const duringSave = await gcStore.collectUnusedInsertText();
      if (duringSave.removed !== 0) throw Error('Collection removed text needed by an active save');
      continueSave();
      await writing;
      if (output !== 'd'.repeat(65536) + 'newbase') throw Error('Save lost text during concurrent cleanup');
      gcStore.releaseRevision(8);
      const afterSave = await gcStore.collectUnusedInsertText();
      if (afterSave.removed !== 2) throw Error('Finished save retained unreachable insertion slabs');
      await gcStore.replaceRange(0, 0, 'read', { baseRevision: 9 });
      let readEntered;
      let continueRead;
      const readStarted = new Promise(resolve => { readEntered = resolve; });
      const readGate = new Promise(resolve => { continueRead = resolve; });
      const realRead = gcInserts.read.bind(gcInserts);
      let delayed = false;
      gcInserts.read = async (...args) => {
        if (!delayed) { delayed = true; readEntered(); await readGate; }
        return realRead(...args);
      };
      const reading = gcStore.readTextRange(0, 4, { revision: 10 });
      await readStarted;
      await gcStore.replaceRange(0, 4, '', { baseRevision: 10 });
      if (gcStore.releaseRevision(10) !== false) throw Error('An active range read did not retain its revision');
      await gcStore.collectUnusedInsertText();
      continueRead();
      if (await reading !== 'read') throw Error('Range read lost text during concurrent cleanup');
      gcInserts.read = realRead;
      gcStore.releaseRevision(10);
      if ((await gcStore.collectUnusedInsertText()).removed !== 1) throw Error('Finished range read retained its slab');
      await gcStore.dispose();
      return { insertedChars: chunk.length * 128, lineOffset: line, revision: 2, collectedSlabs: collected.removed };
    })()`);
    await fs.writeFile(path.join(dir, 'proof-result.json'), JSON.stringify(result));
  } finally { if (!win.isDestroyed()) win.destroy(); }
}

app.whenReady().then(run).then(() => app.exit(0)).catch(error => {
  try { require('node:fs').writeFileSync(path.join(process.env.MV_IDB_PROOF_DIR, 'proof-error.txt'), String(error.stack || error)); } catch {}
  app.exit(1);
});
