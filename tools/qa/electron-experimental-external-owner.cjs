'use strict';

// Electron renderer -> Electron main -> separate owner-process proof. This is
// test IPC, not the app's production document bridge.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { app, BrowserWindow, ipcMain } = require('electron');
const { connectOwner } = require('./experimental-owner-client.cjs');

app.disableHardwareAcceleration();

async function run() {
  const dir = process.env.MV_OWNER_ELECTRON_DIR;
  const trace = stage => require('node:fs').appendFileSync(path.join(dir, 'proof-trace.txt'), `${stage}\n`);
  const source = path.join(dir, 'source.md');
  const journal = path.join(dir, 'journal');
  const destination = path.join(dir, 'recovered.md');
  const name = `mv-electron-owner-${randomUUID()}`;
  const endpoint = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(dir, 'owner.sock');
  const secret = randomUUID();
  let owner;
  let client;
  let first;
  let second;
  try {
    await fs.writeFile(source, 'original\n');
    owner = fork(path.join(__dirname, 'experimental-session-owner.cjs'), [], {
      execPath: process.execPath,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MV_OWNER_PROOF: JSON.stringify({ endpoint, secret, source, journal }) },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true,
    });
    const ownerExit = once(owner, 'exit');
    const [ready] = await once(owner, 'message');
    assert.equal(ready.state, 'ready');
    client = await connectOwner(endpoint, secret);
    await client.request('editor-open', { offset: 0 });
    for (const type of ['editor-state', 'editor-input', 'editor-undo', 'editor-redo']) {
      ipcMain.handle(`proof-${type}`, (_event, values) => client.request(type, values || {}));
    }
    const window = () => new BrowserWindow({ show: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
    const call = (target, type, values = {}) => target.webContents.executeJavaScript(
      `require('electron').ipcRenderer.invoke(${JSON.stringify(`proof-${type}`)}, ${JSON.stringify(values)})`);
    first = window();
    await first.loadURL('data:text/html,<html><body>Document client</body></html>');
    assert.equal((await call(first, 'editor-input', { text: 'unsaved original\n' })).revision, 1);
    assert.equal((await call(first, 'editor-input', { text: 'temporary unsaved original\n' })).revision, 2);
    assert.equal((await call(first, 'editor-undo')).revision, 1);
    const gone = once(first.webContents, 'render-process-gone');
    first.webContents.forcefullyCrashRenderer();
    const [, details] = await gone;
    assert.ok(['crashed', 'killed'].includes(details.reason));
    second = window();
    await second.loadURL('data:text/html,<html><body>Replacement client</body></html>');
    first.destroy();
    first = null;
    const state = await call(second, 'editor-state');
    assert.equal(state.revision, 1);
    assert.equal(state.text, 'unsaved original\n');
    assert.equal(state.canUndo, true);
    assert.equal(state.canRedo, true);
    assert.equal((await call(second, 'editor-redo')).revision, 2);
    assert.equal((await call(second, 'editor-undo')).revision, 1);
    assert.equal((await call(second, 'editor-input', { text: 'continued unsaved original\n' })).revision, 3);
    await client.request('save-recovery-copy', { destination });
    assert.equal(await fs.readFile(destination, 'utf8'), 'continued unsaved original\n');
    await client.request('stop');
    await ownerExit;
    owner = null;
    await fs.writeFile(path.join(dir, 'proof-result.json'), JSON.stringify({ result: 'passed',
      rendererExit: details.reason, exhaustedHeap: false, recoveredRevision: 1, continuedRevision: 3,
      owner: 'separate-process' }));
  } catch (error) {
    trace(`error:${error.stack || error}`);
    throw error;
  } finally {
    if (first && !first.isDestroyed()) first.destroy();
    if (second && !second.isDestroyed()) second.destroy();
    for (const type of ['editor-state', 'editor-input', 'editor-undo', 'editor-redo']) ipcMain.removeHandler(`proof-${type}`);
    client?.close();
    owner?.kill();
  }
}

app.whenReady().then(run).then(() => app.exit(0)).catch(error => {
  try { require('node:fs').writeFileSync(path.join(process.env.MV_OWNER_ELECTRON_DIR, 'proof-error.txt'), String(error.stack || error)); } catch {}
  app.exit(1);
});
