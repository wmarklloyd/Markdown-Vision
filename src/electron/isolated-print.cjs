'use strict';

const { randomUUID } = require('node:crypto');
const { validReferenceLookupKeys, validReferenceLookupResult } = require('../web/markdown-page-stream.js');

function attachIsolatedPrintHandlers({ ipcMain, BrowserWindow, preloadPath, appHtml, canStart = () => true,
  startupTimeoutMs = 60_000, inactivityTimeoutMs = 5 * 60_000, snapshotReleaseTimeoutMs = 5_000,
  beforeStartChild = null, pinPrintSource = null,
  appHtmlOptions = {} }) {
  const byOwner = new Map();
  const byChild = new Map();

  function armInactivityTimeout(session) {
    if (!session || session.finished || session.waitingForDialog) return;
    clearTimeout(session.activityTimer);
    session.activityTimer = setTimeout(() => finish(session, {
      status: 'failed', errorCode: 'print_inactive'
    }), inactivityTimeoutMs);
  }

  function finish(session, result) {
    if (!session || session.finished || session.finishing) return;
    session.finishing = true;
    session.finished = true;
    clearTimeout(session.activityTimer);
    byChild.delete(session.childId);
    session.owner.removeListener('destroyed', session.ownerDestroyed);
    const releaseSnapshot = Promise.resolve(session.snapshotAcquisition).catch(() => {}).then(() => Promise.allSettled([
      session.printSource?.release(),
      releaseRendererSnapshot(),
    ]));
    async function releaseRendererSnapshot() {
      if (!session.snapshotToken || session.owner.isDestroyed()) return;
      try {
        const token = JSON.stringify(session.snapshotToken);
        await session.owner.executeJavaScript(
          `window.markdownVisionReader?.releaseIsolatedPrintSnapshot?.(${token})`);
      } catch {
        // Renderer teardown can throw before executeJavaScript returns its promise.
      }
    }
    // Let the finish IPC response reach the child before destroying its
    // renderer. The child awaits this reply as its completion handshake.
    setTimeout(() => {
      if (!session.child.isDestroyed()) session.child.destroy();
    }, 0);
    let releaseWaitTimer = null;
    const releaseWait = new Promise((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        if (releaseWaitTimer !== null) clearTimeout(releaseWaitTimer);
        releaseWaitTimer = null;
        resolve();
      };
      releaseWaitTimer = setTimeout(settle, Math.max(0, snapshotReleaseTimeoutMs));
      Promise.resolve(releaseSnapshot).then(settle, settle);
    });
    void releaseWait.then(() => {
      if (byOwner.get(session.owner.id) === session) byOwner.delete(session.owner.id);
      session.resolve(result);
    });
  }

  function childSession(event) {
    const session = byChild.get(event.sender.id);
    if (!session || session.finished || session.child.webContents !== event.sender) {
      throw new Error('The isolated Print session is no longer available.');
    }
    return session;
  }

  ipcMain.handle('print:isolated:start', (event) => {
    const owner = event.sender;
    if (!canStart(owner.id)) return Promise.resolve({ status: 'busy' });
    if (byOwner.has(owner.id)) return Promise.resolve({ status: 'busy' });
    return new Promise((resolve) => {
      const partition = `markdown-vision-print-${randomUUID()}`;
      const child = new BrowserWindow({
        width: 1024,
        height: 768,
        show: false,
        backgroundColor: '#ffffff',
        title: 'Print document',
        autoHideMenuBar: true,
        webPreferences: {
          preload: preloadPath,
          partition,
          additionalArguments: ['--markdown-vision-isolated-print'],
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
      });
      const session = {
        owner, child, childId: child.webContents.id, resolve, finished: false, snapshotToken: null,
        snapshotLength: 0, snapshotRevision: null, lastProgress: 0, waitingForDialog: false,
      };
      session.ownerDestroyed = () => finish(session, { status: 'cancelled' });
      byOwner.set(owner.id, session);
      byChild.set(session.childId, session);
      owner.once('destroyed', session.ownerDestroyed);
      session.activityTimer = setTimeout(() => finish(session, {
        status: 'failed', errorCode: 'print_start_timeout',
      }), startupTimeoutMs);
      child.once('closed', () => finish(session, { status: 'failed', errorCode: 'print_child_closed' }));
      child.webContents.once('render-process-gone', (_event, details = {}) => finish(session, {
        status: 'failed', errorCode: details.reason === 'oom'
          ? 'print_renderer_oom' : 'print_renderer_stopped',
      }));
      child.webContents.once('did-fail-load', (_event, errorCode, errorDescription) => finish(session, {
        status: 'failed', errorCode: 'print_load_failed',
      }));
      child.webContents.once('did-finish-load', () => {
        if (session.finished) return;
        armInactivityTimeout(session);
        const ownerPid = owner.getOSProcessId();
        const childPid = child.webContents.getOSProcessId();
        if (!Number.isInteger(ownerPid) || !Number.isInteger(childPid) || ownerPid === childPid) {
          finish(session, { status: 'failed', errorCode: 'print_process_isolation_failed' });
          return;
        }
        void (async () => {
          await beforeStartChild?.({ owner, child });
          if (session.finished) return;
          await child.webContents.executeJavaScript(
            'window.markdownVisionReader?.startIsolatedPrint?.()');
        })().catch(() => finish(session, { status: 'failed', errorCode: 'print_child_start_failed' }));
      });
      void child.loadFile(appHtml, appHtmlOptions).catch((error) => finish(session, {
        status: 'failed', errorCode: 'print_load_failed',
      }));
    });
  });

  ipcMain.handle('print:isolated:snapshot', async (event) => {
    const session = childSession(event);
    if (session.snapshotRequested) throw new Error('The Print snapshot was already requested.');
    session.snapshotRequested = true;
    if (session.owner.isDestroyed()) throw new Error('The source document window has closed.');
    const acquisition = (async () => {
      const metadata = await session.owner.executeJavaScript(
        'window.markdownVisionReader?.createIsolatedPrintSnapshot?.()');
      if (!metadata || typeof metadata !== 'object') {
        throw new Error('The source document could not be pinned for Print.');
      }
      const { ownerSessionId, ...snapshot } = metadata;
      // Adopt the lease before validating other fields so finish() can release
      // even a malformed snapshot. If finish already ran, release this late
      // token here before allowing the acquisition barrier to settle.
      if (typeof snapshot.token === 'string' && snapshot.token) {
        if (session.finished) {
          await session.owner.executeJavaScript(
            `window.markdownVisionReader?.releaseIsolatedPrintSnapshot?.(${JSON.stringify(snapshot.token)})`)
            .catch(() => {});
        } else session.snapshotToken = snapshot.token;
      }
      if (snapshot.kind === 'store') {
        if (typeof snapshot.token !== 'string' || !snapshot.token
            || !Number.isSafeInteger(snapshot.length) || snapshot.length < 0
            || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0
            || (snapshot.semanticContextJson !== undefined && (typeof snapshot.semanticContextJson !== 'string'
              || snapshot.semanticContextJson.length > 128 * 1024))) {
          throw new Error('The source document returned an invalid Print snapshot.');
        }
        session.snapshotLength = snapshot.length;
        session.snapshotRevision = snapshot.revision;
        session.hasReferenceIndex = snapshot.hasReferenceIndex === true;
        if (!Array.isArray(snapshot.stagedImages) || snapshot.stagedImages.some((image) =>
          !image || typeof image.path !== 'string' || !/^assets\/mv-[\w-]+\.[a-z0-9]{2,5}$/i.test(image.path)
          || !Number.isSafeInteger(image.size) || image.size < 1 || image.size > 25 * 1024 * 1024
          || typeof image.type !== 'string')) {
          throw new Error('The source document returned invalid staged Print images.');
        }
        session.stagedImages = new Map(snapshot.stagedImages.map((image) => [image.path, image]));
        if (ownerSessionId !== undefined && !session.finished) {
          if (typeof ownerSessionId !== 'string' || !pinPrintSource) {
            throw new Error('The Print source session is unavailable.');
          }
          session.printSource = await pinPrintSource(session.owner.id, ownerSessionId, snapshot.documentId,
            snapshot.revision, snapshot.length);
        }
      } else if (snapshot.kind === 'content') {
        if (typeof snapshot.content !== 'string' || snapshot.content.length > 16 * 1024 * 1024) {
          throw new Error('This source is too large for the bounded Print snapshot path.');
        }
      } else throw new Error('The source document returned an unsupported Print snapshot.');
      armInactivityTimeout(session);
      return snapshot;
    })();
    session.snapshotAcquisition = acquisition;
    return acquisition;
  });

  ipcMain.handle('print:isolated:read-range', async (event, token, start, end, revision) => {
    const session = childSession(event);
    if (!session.snapshotToken || token !== session.snapshotToken
        || revision !== session.snapshotRevision
        || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
        || start < 0 || end < start || end > session.snapshotLength
        || end - start > 256 * 1024) {
      throw new RangeError('The isolated Print range request is invalid.');
    }
    armInactivityTimeout(session);
    const text = session.printSource
      ? await session.printSource.read(start, end)
      : await session.owner.executeJavaScript(
        `window.markdownVisionReader?.readIsolatedPrintRange?.(${JSON.stringify(token)},${start},${end},${revision})`);
    if (typeof text !== 'string' || text.length !== end - start) {
      throw new Error('The source document returned an invalid Print range.');
    }
    armInactivityTimeout(session);
    return text;
  });

  ipcMain.handle('print:isolated:read-image-range', async (event, token, imagePath, start, end) => {
    const session = childSession(event);
    const image = session.snapshotToken === token ? session.stagedImages?.get(imagePath) : null;
    if (!image || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
        || start < 0 || end <= start || end > image.size || end - start > 256 * 1024) {
      throw new RangeError('The isolated Print image range request is invalid.');
    }
    armInactivityTimeout(session);
    const encodedToken = JSON.stringify(token);
    const encodedPath = JSON.stringify(imagePath);
    const base64 = await session.owner.executeJavaScript(
      `window.markdownVisionReader?.readIsolatedPrintImageRange?.(${encodedToken},${encodedPath},${start},${end})`);
    if (typeof base64 !== 'string' || base64.length > Math.ceil((end - start) / 3) * 4 + 4) {
      throw new Error('The source document returned an invalid Print image range.');
    }
    armInactivityTimeout(session);
    return base64;
  });

  ipcMain.handle('print:isolated:read-references', async (event, token, revision, keys) => {
    const session = childSession(event);
    if (!session.hasReferenceIndex || token !== session.snapshotToken || revision !== session.snapshotRevision
        || !validReferenceLookupKeys(keys)) throw new RangeError('The isolated Print reference lookup is invalid.');
    armInactivityTimeout(session);
    const result = await session.owner.executeJavaScript(
      `window.markdownVisionReader?.readIsolatedPrintReferences?.(${JSON.stringify(token)},${revision},${JSON.stringify(keys)})`);
    if (!validReferenceLookupResult(keys, result)) throw new Error('The isolated Print reference response is invalid.');
    armInactivityTimeout(session);
    return { consumed: result.consumed, entries: result.entries };
  });

  ipcMain.handle('print:isolated:show', (event) => {
    const session = childSession(event);
    session.waitingForDialog = true;
    clearTimeout(session.activityTimer);
    if (!session.child.isVisible()) session.child.show();
    session.child.focus();
    return true;
  });

  ipcMain.on('print:isolated:progress', (event, progress) => {
    const session = byChild.get(event.sender.id);
    if (!session || session.finished || session.child.webContents !== event.sender
        || typeof progress !== 'number' || !Number.isFinite(progress)) return;
    const value = Math.min(1, Math.max(session.lastProgress, progress));
    session.lastProgress = value;
    armInactivityTimeout(session);
    if (!session.owner.isDestroyed()) session.owner.send('print:isolated:progress', value);
  });

  ipcMain.handle('print:isolated:finish', (event, status, message = '') => {
    const session = childSession(event);
    const normalizedStatus = ['printed', 'cancelled', 'failed'].includes(status) ? status : 'failed';
    finish(session, { status: normalizedStatus,
      ...(normalizedStatus === 'failed' ? { errorCode: 'print_failed' } : {}) });
    return true;
  });

  ipcMain.handle('print:isolated:cancel', (event) => {
    const session = byOwner.get(event.sender.id);
    if (!session || session.finished || session.owner !== event.sender) return false;
    finish(session, { status: 'cancelled' });
    return true;
  });

  return {
    isChild(webContentsId) {
      return byChild.has(webContentsId);
    },
    isOwnerBusy(ownerId) {
      return byOwner.has(ownerId);
    },
    cancelOwner(ownerId) {
      const session = byOwner.get(ownerId);
      if (session) finish(session, { status: 'cancelled' });
    },
  };
}

module.exports = { attachIsolatedPrintHandlers };
