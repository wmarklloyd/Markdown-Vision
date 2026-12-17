'use strict';

// Real Electron renderer crash against the experimental main-process session.
// This does not load the production application UI or exercise its IPC.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const { app, BrowserWindow, ipcMain } = require('electron');
const { openSession } = require('./experimental-durable-session.cjs');
const { createOwnedSourceEditor } = require('./experimental-owned-source-editor.cjs');
const { attachRendererFailureHandling } = require('../../src/electron/renderer-failure.cjs');

app.disableHardwareAcceleration();
const exhaustHeap = process.env.MV_OWNER_HEAP_EXHAUSTION === '1';
if (exhaustHeap) app.commandLine.appendSwitch('js-flags', '--max-old-space-size=64');

async function run() {
  const dir = process.env.MV_OWNER_ELECTRON_DIR;
  const trace = stage => require('node:fs').appendFileSync(path.join(dir, 'proof-trace.txt'), `${stage}\n`);
  trace('started');
  const source = path.join(dir, 'source.md');
  const journal = path.join(dir, 'journal');
  const output = path.join(dir, 'recovered.md');
  await fs.writeFile(source, 'original\n');
  const session = await openSession(source, journal, { create: true });
  const editor = createOwnedSourceEditor(session, { windowChars: 1024 });
  await editor.open(0);
  trace('session-opened');
  let first;
  let second;
  let peakReportedHeap = 0;
  let resolveRecoveryPrompt;
  let recoveryPromptCount = 0;
  let viewCleanupCount = 0;
  try {
    ipcMain.on('proof-heap-progress', (event, used) => {
      if (event.sender === first?.webContents && Number.isSafeInteger(used)) peakReportedHeap = Math.max(peakReportedHeap, used);
    });
    ipcMain.handle('proof-editor-state', () => editor.state());
    ipcMain.handle('proof-editor-input', (_event, text) => editor.applyInput(text));
    ipcMain.handle('proof-editor-undo', () => editor.undo());
    ipcMain.handle('proof-editor-redo', () => editor.redo());
    const makeWindow = () => new BrowserWindow({ show: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
    first = makeWindow();
    attachRendererFailureHandling({ webContents: first.webContents, window: first,
      closeSession: () => { viewCleanupCount++; }, reopenWindow: () => {},
      dialog: { showMessageBox(_window, options) {
        recoveryPromptCount++;
        if (!options.message.includes('unexpectedly') && !options.message.includes('out of memory')) {
          throw new Error('Missing recovery explanation');
        }
        return new Promise(resolve => { resolveRecoveryPrompt = resolve; });
      } },
    });
    await first.loadURL('data:text/html,<html><body>Document client</body></html>');
    trace('renderer-ready');
    const request = (window, channel, ...args) => window.webContents.executeJavaScript(
      `require('electron').ipcRenderer.invoke(${JSON.stringify(channel)}, ...${JSON.stringify(args)})`);
    const initial = await request(first, 'proof-editor-state');
    assert.equal(initial.text, 'original\n');
    assert.equal(initial.revision, 0);
    const edit = await request(first, 'proof-editor-input', 'unsaved ' + initial.text);
    assert.equal(edit.revision, 1);
    const priorCrashEdit = await request(first, 'proof-editor-input', 'temporary unsaved original\n');
    assert.equal(priorCrashEdit.revision, 2);
    const undone = await request(first, 'proof-editor-undo');
    assert.equal(undone.revision, 1);
    trace('edit-acknowledged');
    const gone = once(first.webContents, 'render-process-gone');
    let heapLimit = null;
    if (exhaustHeap) {
      heapLimit = await first.webContents.executeJavaScript(`require('v8').getHeapStatistics().heap_size_limit`);
      trace(`heap-limit:${heapLimit}`);
      assert.ok(heapLimit <= 192 * 1024 * 1024, `Renderer heap limit was not applied: ${heapLimit}`);
      await first.webContents.executeJavaScript(`globalThis.proofAllocations = [];
        setInterval(() => {
          for (let i = 0; i < 8; i++) globalThis.proofAllocations.push(new Array(32768).fill(42));
          require('electron').ipcRenderer.send('proof-heap-progress', process.memoryUsage().heapUsed);
        }, 1); true;`);
      trace('allocation-started');
    } else first.webContents.forcefullyCrashRenderer();
    const [, details] = await gone;
    trace(`renderer-gone:${details.reason}`);
    assert.equal(recoveryPromptCount, 1, 'The production handler offers recovery for the actual renderer exit');
    assert.ok(['crashed', 'killed', 'oom'].includes(details.reason), `Unexpected renderer exit: ${details.reason}`);
    if (exhaustHeap) assert.ok(peakReportedHeap >= 32 * 1024 * 1024, `Insufficient heap growth observed: ${peakReportedHeap}`);
    second = makeWindow();
    await second.loadURL('data:text/html,<html><body>Replacement client</body></html>');
    trace('replacement-ready');
    resolveRecoveryPrompt({ response: 1 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(first.isDestroyed(), true);
    assert.equal(viewCleanupCount, 1);
    first = null;
    const recovered = await request(second, 'proof-editor-state');
    assert.equal(recovered.revision, 1);
    assert.equal(recovered.text, 'unsaved original\n');
    assert.equal(recovered.canUndo, true);
    assert.equal(recovered.canRedo, true);
    assert.equal((await request(second, 'proof-editor-redo')).revision, 2);
    assert.equal((await request(second, 'proof-editor-undo')).revision, 1);
    const continued = await request(second, 'proof-editor-input', 'continued ' + recovered.text);
    assert.equal(continued.revision, 3);
    await session.saveRecoveryCopy(output);
    assert.equal(await fs.readFile(output, 'utf8'), 'continued ' + recovered.text);
    await fs.writeFile(path.join(dir, 'proof-result.json'), JSON.stringify({ result: 'passed',
      rendererExit: details.reason, heapLimit, peakReportedHeap, exhaustedHeap: exhaustHeap,
      recoveryPromptCount,
      recoveredRevision: recovered.revision, continuedRevision: continued.revision }));
  } finally {
    if (first && !first.isDestroyed()) first.destroy();
    if (second && !second.isDestroyed()) second.destroy();
    ipcMain.removeHandler('proof-editor-state');
    ipcMain.removeHandler('proof-editor-input');
    ipcMain.removeHandler('proof-editor-undo');
    ipcMain.removeHandler('proof-editor-redo');
    ipcMain.removeAllListeners('proof-heap-progress');
    await session.close();
  }
}

app.whenReady().then(run).then(() => app.exit(0)).catch(error => {
  console.error(error.stack || error);
  try { require('node:fs').writeFileSync(path.join(process.env.MV_OWNER_ELECTRON_DIR, 'proof-error.txt'), String(error.stack || error)); } catch {}
  app.exit(1);
});
