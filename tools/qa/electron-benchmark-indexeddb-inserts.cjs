'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
app.disableHardwareAcceleration();
app.setPath('userData', path.join(process.env.MV_IDB_PROOF_DIR, 'profile'));

async function run() {
  const dir = process.env.MV_IDB_PROOF_DIR;
  const mib = Number(process.env.MV_IDB_BENCHMARK_MIB);
  if (!Number.isSafeInteger(mib) || mib < 1 || mib > 1024) throw new RangeError('Invalid insertion benchmark size');
  const page = path.join(dir, 'index.html');
  await fs.writeFile(page, '<!doctype html><title>Insertion benchmark</title>');
  const win = new BrowserWindow({ show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  let peakPrivateKiB = 0;
  let peakWorkingSetKiB = 0;
  const sample = async () => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
    try {
      const pid = win.webContents.getOSProcessId();
      const memory = app.getAppMetrics().find(metric => metric.pid === pid)?.memory;
      if (!memory) return;
      peakPrivateKiB = Math.max(peakPrivateKiB, memory.privateBytes || 0);
      peakWorkingSetKiB = Math.max(peakWorkingSetKiB, memory.workingSetSize || 0);
    } catch {}
  };
  const timer = setInterval(() => { void sample(); }, 100);
  try {
    await win.loadFile(page);
    const insertPath = JSON.stringify(path.resolve(__dirname, '../../src/web/indexeddb-insert-buffer.js'));
    const storePath = JSON.stringify(path.resolve(__dirname, '../../src/web/open-document-store.js'));
    const result = await win.webContents.executeJavaScript(`(async () => {
      const { IndexedDbInsertBuffer, SLAB_CHARS } = require(${insertPath});
      const { OpenDocumentStore } = require(${storePath});
      const { createHash } = require('node:crypto');
      const total = ${mib} * 1024 * 1024;
      const inserts = await IndexedDbInsertBuffer.create();
      const bytes = new TextEncoder().encode('original\\n');
      const store = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 16,
        async readRange(offset) { return bytes.slice(offset, offset + 16); }
      }, { insertTextBuffer: inserts });
      await store.ready;
      let longestDelay = 0;
      let heartbeat = performance.now();
      const timer = setInterval(() => { const now = performance.now(); longestDelay = Math.max(longestDelay, now - heartbeat); heartbeat = now; }, 10);
      try {
        let seed = 0x12345678;
        const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        let text = '';
        for (let i = 0; i < SLAB_CHARS; i++) {
          seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
          text += alphabet[(seed >>> 0) % alphabet.length];
        }
        const expectedHash = createHash('sha256');
        async function* chunks() {
          for (let offset = 0; offset < total; offset += text.length) {
            const chunk = text.slice(0, Math.min(text.length, total - offset));
            expectedHash.update(chunk, 'utf8');
            yield chunk;
          }
        }
        const start = performance.now();
        await store.replaceRangeFromChunks(0, 0, chunks(), total, { baseRevision: 0 });
        const insertMs = Math.round(performance.now() - start);
        if (store.length !== total + bytes.length) throw Error('Incorrect document length');
        if (await store.readTextRange(total - 8, total + 9) !== text.slice(-8) + 'original\\n') throw Error('Incorrect insertion boundary');
        let writtenChars = 0;
        const actualHash = createHash('sha256');
        expectedHash.update('original\\n', 'utf8');
        const saveStart = performance.now();
        await store.writeRevision(async part => { writtenChars += part.length; actualHash.update(part, 'utf8'); }, { chunkChars: 65536 });
        const readMs = Math.round(performance.now() - saveStart);
        if (writtenChars !== store.length) throw Error('Streamed read was incomplete');
        if (actualHash.digest('hex') !== expectedHash.digest('hex')) throw Error('Streamed content hash mismatch');
        return { insertedChars: total, insertMs, readMs, slabCount: inserts.nextId, longestHeartbeatMs: Math.round(longestDelay) };
      } finally { clearInterval(timer); await store.dispose(); }
    })()`);
    await sample();
    await fs.writeFile(path.join(dir, 'proof-result.json'), JSON.stringify({ ...result, peakPrivateKiB, peakWorkingSetKiB }));
  } finally { clearInterval(timer); if (!win.isDestroyed()) win.destroy(); }
}

app.whenReady().then(run).then(() => app.exit(0)).catch(error => {
  try { require('node:fs').writeFileSync(path.join(process.env.MV_IDB_PROOF_DIR, 'proof-error.txt'), String(error.stack || error)); } catch {}
  app.exit(1);
});
