'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { createDocumentSessions } = require('../../src/electron/document-file.cjs');
const { attachIsolatedPrintHandlers } = require('../../src/electron/isolated-print.cjs');

app.disableHardwareAcceleration();
const fixturePath = path.resolve(process.env.MV_APP_PRINT_CRASH_FIXTURE || '');
const crashAt = Number(process.env.MV_APP_PRINT_CRASH_AT || 0.1);
const crashReason = process.env.MV_APP_PRINT_CRASH_REASON || 'crashed';
const previewLocale = process.env.MV_APP_PRINT_PREVIEW_LOCALE || 'en';
if (!fixturePath || !(crashAt > 0 && crashAt < 1) || !['crashed', 'oom'].includes(crashReason)) {
  throw new Error('Set a fixture, a crash threshold in (0, 1), and reason crashed or oom.');
}
app.setPath('userData', path.join(path.dirname(fixturePath), `profile-${previewLocale}-${crashReason}-${crashAt}`));

const sessions = createDocumentSessions();
let owner;
let child;
let sessionOwner = null;
let fileSessionId = null;
let crashTriggered = false;
let crashProgress = null;
let crashEvent = null;
let childErrors = [];
let ownerErrors = [];
let heartbeat = 0;
const startTime = Date.now();
const log = (stage, details = {}) => process.stdout.write(`${JSON.stringify({
  elapsedMs: Date.now() - startTime, stage, ...details,
})}\n`);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ownerState() {
  return owner.webContents.executeJavaScript(`(async () => {
    const documentState = window.markdownVisionReader?.getDocument?.();
    const store = documentState?.documentStore;
    const length = store?.length ?? 0;
    return {
      destroyed: false,
      editing: document.body.classList.contains('is-editing'),
      loading: documentState?.loading === true,
      dirty: window.markdownVisionReader?.hasUnsavedChanges?.() === true,
      documentId: documentState?.documentId ?? null,
      revision: store?.revision ?? null,
      length,
      tail: store ? await store.readTextRange(Math.max(0, length - 128), length) : '',
      printBusy: document.querySelector('#printButton')?.disabled ?? true,
      printStatusHidden: document.querySelector('#printStatus')?.hidden ?? true,
      printStatus: document.querySelector('#printStatusLabel')?.textContent || '',
      outOfMemoryStatus: window.markdownVisionReader?.interfaceText?.('The isolated Print renderer ran out of memory.') || '',
      rendererStoppedStatus: window.markdownVisionReader?.interfaceText?.('The isolated Print renderer stopped unexpectedly. Your document remains open.') || '',
      progressHidden: document.querySelector('#printProgress')?.hidden ?? true,
      cancelHidden: document.querySelector('#cancelPrint')?.hidden ?? true,
      readerPages: typeof readerPageVirtualizer === 'undefined'
        ? null : readerPageVirtualizer?.getStats?.() ?? null,
    };
  })()`);
}

async function waitForOwner(predicate, label, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let state = null;
  while (Date.now() < deadline) {
    if (owner.isDestroyed() || owner.webContents.isDestroyed()) {
      throw new Error(`Owner window died while waiting for ${label}.`);
    }
    state = await ownerState();
    if (predicate(state)) return state;
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(state)}`);
}

const printSessions = attachIsolatedPrintHandlers({
  ipcMain,
  BrowserWindow,
  preloadPath: path.resolve(__dirname, '../../src/electron/preload.cjs'),
  appHtml: path.resolve(__dirname, '../../src/web/index.html'),
  appHtmlOptions: { query: { previewLocale } },
  beforeStartChild: async ({ child: printChild }) => {
    child = printChild;
    child.webContents.on('render-process-gone', (_event, details) => {
      crashEvent = details;
      log('child-render-process-gone', { reason: details.reason, exitCode: details.exitCode });
    });
    child.webContents.on('console-message', (event) => {
      if (event.level >= 3 || /^Uncaught\b/.test(event.message)) childErrors.push(event.message);
    });
  },
});

ipcMain.handle('document:initial', async (event) => {
  if (printSessions.isChild(event.sender.id)) return null;
  sessionOwner = event.sender.id;
  const fileSession = await sessions.open(sessionOwner, fixturePath);
  fileSessionId = fileSession.id;
  log('initial-file-session-opened', { bytes: fileSession.byteLength, id: fileSession.id });
  return { name: path.basename(fixturePath), documentId: fileSession.id, fileSession };
});
ipcMain.handle('document:read-range', async (event, id, offset) => sessions.read(event.sender.id, id, offset));
ipcMain.handle('document:close-read-session', (event, id) => sessions.close(event.sender.id, id));
ipcMain.handle('preferences:get', () => null);
ipcMain.handle('preferences:set', () => null);
ipcMain.handle('fonts:list', () => []);

ipcMain.on('print:isolated:progress', (event, progress) => {
  if (crashTriggered || !printSessions.isChild(event.sender.id) || progress < crashAt) return;
  crashTriggered = true;
  crashProgress = progress;
  log('renderer-exit-threshold-reached', { reason: crashReason, threshold: crashAt, progress });
  setImmediate(() => {
    if (!child || child.isDestroyed() || child.webContents.isDestroyed()) {
      log('crash-injection-skipped', { childMissing: true });
      return;
    }
    try {
      if (crashReason === 'oom') {
        child.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: -1 });
        log('simulated-oom-event-emitted', { actualMemoryPressure: false });
      } else {
        child.webContents.forcefullyCrashRenderer();
        log('forcefullyCrashRenderer-returned');
      }
    } catch (error) {
      log('forcefullyCrashRenderer-threw', { error: error?.stack || String(error) });
    }
  });
});

async function run() {
  owner = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      preload: path.resolve(__dirname, '../../src/electron/preload.cjs'),
    },
  });
  owner.webContents.on('console-message', (event) => {
    if (/^Uncaught\b/.test(event.message)) ownerErrors.push(event.message);
  });
  owner.webContents.on('render-process-gone', (_event, details) => {
    ownerErrors.push(`owner renderer exited: ${details.reason || 'unknown'}`);
  });
  owner.once('closed', () => printSessions.cancelOwner(sessionOwner));
  const heartbeatTimer = setInterval(() => {
    heartbeat += 1;
    log('main-heartbeat', { heartbeat, reservationBusy: sessionOwner === null
      ? null : printSessions.isOwnerBusy(sessionOwner) });
  }, 1_000);
  try {
    await owner.loadFile(path.resolve(__dirname, '../../src/web/index.html'), { query: { previewLocale } });
    log('owner-app-loaded');
    const opened = await waitForOwner((state) => !state.loading && state.documentId, 'initial document render', 120_000);
    log('owner-document-ready', { documentId: opened.documentId, length: opened.length,
      readerPages: opened.readerPages?.pages ?? null });
    assert.equal(opened.length, 10_000_000, 'the physical crash fixture has the expected length');

    await owner.webContents.executeJavaScript(`(() => {
      document.querySelector('#searchButton').click();
      const input = document.querySelector('#searchInput');
      input.value = 'MV-CRASH-ORIGINAL';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const foundMarker = await owner.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 30000;
      const check = () => {
        const active = window.CSS?.highlights?.get('markdown-search-active');
        if (active?.size) { resolve([...active][0].toString()); return; }
        if (Date.now() >= deadline) { reject(new Error('Tail marker Find did not complete.')); return; }
        requestAnimationFrame(check);
      };
      check();
    })`);
    assert.equal(foundMarker, 'MV-CRASH-ORIGINAL', 'Reader Find did not select the crash fixture tail');
    await owner.webContents.executeJavaScript('document.querySelector("#editorToggle").click()');
    const editorReady = await waitForOwner((state) => state.editing && state.tail.includes('MV-CRASH-ORIGINAL'),
      'editor activation at the tail');
    assert.ok(editorReady.editing);
    await owner.webContents.executeJavaScript(`(() => {
      const source = document.querySelector('#markdownSource');
      const marker = 'MV-CRASH-ORIGINAL';
      const start = source.value.lastIndexOf(marker);
      if (start < 0) throw new Error('The source window does not contain the tail marker.');
      source.setSelectionRange(start, start + marker.length);
      source.setRangeText('MV-CRASH-DIRTY', start, start + marker.length, 'end');
      source.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const dirty = await waitForOwner((state) => state.dirty && state.tail.includes('MV-CRASH-DIRTY'), 'dirty tail edit');
    assert.ok(dirty.editing);
    log('owner-dirty-before-print', { documentId: dirty.documentId, revision: dirty.revision,
      tail: dirty.tail.slice(-64) });

    await owner.webContents.executeJavaScript('document.querySelector("#printButton").click()');
    log('owner-started-isolated-print');
    const expectedStatus = crashReason === 'oom'
      ? (previewLocale === 'fr' ? 'Le processus de rendu d’impression isolé a manqué de mémoire.'
        : 'The isolated Print renderer ran out of memory.')
      : (previewLocale === 'fr'
        ? 'Le moteur de rendu d’impression isolé s’est arrêté de façon inattendue. Votre document reste ouvert.'
        : 'The isolated Print renderer stopped unexpectedly. Your document remains open.');
    const terminal = await waitForOwner((state) => !state.printBusy && !state.loading
      && !state.printStatusHidden && state.printStatus === expectedStatus,
    `localized Print failure status after ${crashReason}`, 60_000);
    log('owner-print-failure-visible', { status: terminal.printStatus, dirty: terminal.dirty,
      revision: terminal.revision, reservationBusy: printSessions.isOwnerBusy(sessionOwner) });
    assert.equal(crashTriggered, true, 'the child never reached the requested crash progress');
    assert.ok(crashEvent, 'Electron did not report that the child renderer crashed');
    assert.equal(crashEvent.reason, crashReason);
    assert.equal(printSessions.isOwnerBusy(sessionOwner), false, `${crashReason} releases the owner reservation`);
    assert.equal(owner.isDestroyed(), false, `the owner BrowserWindow remains alive after ${crashReason}`);
    assert.equal(terminal.documentId, dirty.documentId);
    assert.equal(terminal.revision, dirty.revision);
    assert.equal(terminal.length, dirty.length);
    assert.equal(terminal.tail, dirty.tail, `the exact dirty tail survives ${crashReason}`);
    assert.equal(terminal.printStatus, crashReason === 'oom'
      ? terminal.outOfMemoryStatus : terminal.rendererStoppedStatus,
    'the failure status matches the result code and locale');
    assert.equal(terminal.dirty, true, `the owner stays dirty after ${crashReason}`);
    assert.equal(terminal.editing, true, `the owner remains in Edit after ${crashReason}`);
    assert.equal(terminal.progressHidden, true);
    assert.equal(terminal.cancelHidden, true);
    assert.deepEqual(ownerErrors, []);
    assert.deepEqual(childErrors, []);

    log('owner-undo-start');
    await owner.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"undo\\"]").click()');
    const undone = await waitForOwner((state) => !state.dirty && state.tail.includes('MV-CRASH-ORIGINAL')
      && !state.tail.includes('MV-CRASH-DIRTY'), 'Undo after child crash');
    log('owner-undo-complete', { revision: undone.revision, dirty: undone.dirty });
    log('owner-redo-start');
    await owner.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"redo\\"]").click()');
    const redone = await waitForOwner((state) => state.dirty && state.tail.includes('MV-CRASH-DIRTY'), 'Redo after child crash');
    assert.equal(undone.documentId, dirty.documentId);
    assert.equal(redone.tail, dirty.tail, 'Redo restores the exact dirty source state');
    log('owner-undo-redo-passed', { undoTail: undone.tail.slice(-48), redoTail: redone.tail.slice(-48) });

    await owner.webContents.executeJavaScript('document.querySelector("#editorToggle").click()');
    const reader = await waitForOwner((state) => !state.editing && !state.loading
      && state.readerPages?.pages > 0, 'Reader restoration after child crash', 60_000);
    assert.equal(reader.dirty, true);
    assert.equal(reader.documentId, dirty.documentId);
    assert.equal(reader.length, dirty.length);
    assert.equal(reader.revision, redone.revision);
    assert.equal(reader.tail, dirty.tail);
    log('reader-restoration-passed', { pages: reader.readerPages.pages,
      residentPages: reader.readerPages.residentPages, dirty: reader.dirty });

    const statusCleared = await waitForOwner((state) => state.printStatusHidden && !state.printStatus,
      'Print failure status cleanup', 10_000);
    assert.equal(statusCleared.printBusy, false);
    assert.equal(statusCleared.documentId, dirty.documentId);
    log('renderer-exit-recovery-acceptance-passed', { reason: crashReason,
      simulated: true, actualMemoryPressure: false, previewLocale,
      threshold: crashAt, crashProgress,
      childExit: crashEvent, ownerHeartbeats: heartbeat, documentId: dirty.documentId,
      revision: redone.revision, readerPages: reader.readerPages.pages });
  } finally {
    clearInterval(heartbeatTimer);
    if (sessionOwner !== null && fileSessionId) await sessions.close(sessionOwner, fileSessionId).catch(() => {});
    if (owner && !owner.isDestroyed()) owner.destroy();
    app.quit();
  }
}

app.whenReady().then(run).catch((error) => {
  log('crash-recovery-test-failed', { error: error?.stack || String(error) });
  process.exitCode = 1;
  app.quit();
});
