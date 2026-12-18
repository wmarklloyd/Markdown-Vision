'use strict';

// Real IndexedDB in Electron: random edits and Undo moves journaled by a
// store, a session that ends without disposing its storage (a crash), then
// recovery onto a freshly opened copy of the file. The recovered document
// must read as the crashed one, keep journaling, and recover again.
const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
app.disableHardwareAcceleration();
app.setPath('userData', path.join(process.env.MV_IDB_PROOF_DIR, 'profile'));

async function run() {
  const dir = process.env.MV_IDB_PROOF_DIR;
  const page = path.join(dir, 'index.html');
  await fs.writeFile(page, '<!doctype html><title>Edit journal proof</title>');
  const win = new BrowserWindow({ show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  try {
    await win.loadFile(page);
    const insertPath = JSON.stringify(path.resolve(__dirname, '../../src/web/indexeddb-insert-buffer.js'));
    const storePath = JSON.stringify(path.resolve(__dirname, '../../src/web/open-document-store.js'));
    const result = await win.webContents.executeJavaScript(`(async () => {
      const { IndexedDbInsertBuffer } = require(${insertPath});
      const { OpenDocumentStore } = require(${storePath});
      let seed = 20261218;
      const next = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
      const original = Array.from({ length: 4000 }, (_, i) => 'line ' + i + ' café 😀').join('\\n') + '\\n';
      const bytes = new TextEncoder().encode(original);
      const open = (insertTextBuffer) => OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 16384,
        async readRange(offset) { return bytes.slice(offset, offset + 16384); } }, { insertTextBuffer });
      // The lock manager releases a lock after its callback's promise settles.
      const crash = async (buffer) => {
        buffer.disposed = true; buffer.database.close(); buffer.unlock?.();
        for (let tries = 0; tries < 100; tries += 1) {
          const held = (await navigator.locks.query()).held.some((lock) => lock.name === buffer.name);
          if (!held) return;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw Error('the crashed session kept its lock');
      };
      const read = (store) => store.readTextRange(0, store.length, { maxChars: 1 << 24 });
      const outcomes = { rounds: 0, edits: 0, checkouts: 0, multi: 0, recovered: 0 };
      for (let round = 0; round < 12; round += 1) {
        const buffer = await IndexedDbInsertBuffer.create();
        let store = open(buffer);
        await store.ready;
        await buffer.writeMeta({ name: 'round-' + round, byteLength: bytes.length });
        const history = [0];
        let mirror = original;
        const texts = new Map([[0, original]]);
        const run = async (store, steps) => {
          for (let step = 0; step < steps; step += 1) {
            if (store.length !== mirror.length) throw Error('round ' + round + ' step ' + step + ': length ' + store.length + ' vs ' + mirror.length + ' at revision ' + store.revision);
            const choice = next();
            if (choice < 0.15 && history.length > 1) {
              const target = history[Math.floor(next() * history.length)];
              if (target === store.revision || !store.roots.has(target)) continue;
              await store.checkoutRevision(target);
              mirror = texts.get(target);
              outcomes.checkouts += 1;
            } else if (choice < 0.3) {
              const a = Math.floor(next() * mirror.length);
              const b = Math.min(mirror.length, a + Math.floor(next() * 40));
              const c = Math.min(mirror.length, b + 1 + Math.floor(next() * 300));
              const d = Math.min(mirror.length, c + Math.floor(next() * 20));
              if (c >= mirror.length) continue;
              const edits = [{ start: a, end: b, text: 'M' + step }, { start: c, end: d, text: next() < 0.5 ? '' : 'Ω\\n' }];
              await store.applyEdits(edits);
              mirror = mirror.slice(0, a) + edits[0].text + mirror.slice(b, c) + edits[1].text + mirror.slice(d);
              outcomes.multi += 1;
            } else {
              const start = Math.floor(next() * (mirror.length + 1));
              const end = Math.min(mirror.length, start + (next() < 0.5 ? 0 : Math.floor(next() * 60)));
              const text = next() < 0.2 ? '' : next() < 0.05 ? 'x'.repeat(40000) : 'é\\n'.repeat(1 + Math.floor(next() * 3));
              if (start === end && !text) continue;
              try { await store.replaceRange(start, end, text); }
              catch (error) { throw Error('replace ' + start + '-' + end + ' len ' + store.length + '/' + mirror.length + ' rev ' + store.revision + ': ' + error.message); }
              mirror = mirror.slice(0, start) + text + mirror.slice(end);
              outcomes.edits += 1;
            }
            texts.set(store.revision, mirror);
            if (!history.includes(store.revision)) history.push(store.revision);
          }
        };
        await run(store, 20 + Math.floor(next() * 40));
        if (await read(store) !== mirror) throw Error('round ' + round + ': the store does not match its edits');
        const crashedRevision = store.revision;
        await crash(buffer);
        // Recover, keep editing, crash again, recover again.
        for (let generation = 0; generation < 2; generation += 1) {
          const found = (await IndexedDbInsertBuffer.findRecoverable()).filter((entry) => entry.name === buffer.name);
          if (found.length !== 1 || found[0].meta.name !== 'round-' + round) throw Error('round ' + round + ': the journal is not listed');
          const adopted = await IndexedDbInsertBuffer.adopt(buffer.name);
          store = open(adopted.buffer);
          await store.ready;
          const replayed = await store.replayJournal(adopted.records);
          if (generation === 0 && replayed.revision !== crashedRevision) throw Error('round ' + round + ': wrong recovered revision');
          if (await read(store) !== mirror) throw Error('round ' + round + ' generation ' + generation + ': recovered text differs');
          outcomes.recovered += 1;
          history.length = 0;
          history.push(store.revision);
          texts.clear();
          texts.set(store.revision, mirror);
          await run(store, 10);
          if (await read(store) !== mirror) throw Error('round ' + round + ': edits after recovery differ');
          if (generation === 0) await crash(adopted.buffer);
          else {
            await store.dispose();
            const names = (await indexedDB.databases()).map((item) => item.name);
            if (names.includes(buffer.name)) throw Error('round ' + round + ': dispose left the journal');
          }
        }
        outcomes.rounds += 1;
      }
      // A journal for a different file fails to replay and changes nothing.
      const buffer = await IndexedDbInsertBuffer.create();
      const store = open(buffer);
      await store.ready;
      await buffer.writeMeta({ name: 'mismatch' });
      await store.replaceRange(0, 0, 'abc');
      await store.replaceRange(50000, 50000, 'z'.repeat(10));
      await crash(buffer);
      const shortBytes = new TextEncoder().encode('short\\n');
      const adopted = await IndexedDbInsertBuffer.adopt(buffer.name);
      const other = OpenDocumentStore.open({ byteLength: shortBytes.length, chunkBytes: 16384,
        async readRange(offset) { return shortBytes.slice(offset); } }, { insertTextBuffer: adopted.buffer });
      await other.ready;
      let refused = false;
      try { await other.replayJournal(adopted.records); } catch { refused = true; }
      if (!refused || other.revision !== 0 || await read(other) !== 'short\\n') throw Error('a mismatched journal was applied');
      await other.dispose();
      // Abandoned storage without a journal is removed; a live session is kept.
      const empty = await IndexedDbInsertBuffer.create();
      await crash(empty);
      const live = await IndexedDbInsertBuffer.create();
      await live.writeMeta({ name: 'live' });
      await live.appendJournal({ r: 1, c: 1 });
      const listed = await IndexedDbInsertBuffer.findRecoverable({ removeOthers: true });
      const names = (await indexedDB.databases()).map((item) => item.name);
      if (names.includes(empty.name) || !names.includes(live.name) || listed.some((entry) => entry.name === live.name)) {
        throw Error('recovery listing removed or offered the wrong storage');
      }
      await live.dispose();
      return outcomes;
    })()`);
    await fs.writeFile(path.join(dir, 'proof-result.json'), JSON.stringify(result));
  } catch (error) {
    await fs.writeFile(path.join(dir, 'proof-error.txt'), String(error?.stack || error));
  } finally {
    win.destroy();
    app.quit();
  }
}

app.whenReady().then(run);
