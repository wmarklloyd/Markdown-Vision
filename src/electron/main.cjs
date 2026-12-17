const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { createDocumentSessions } = require('./document-file.cjs');
const { attachRendererFailureHandling } = require('./renderer-failure.cjs');
const { attachIsolatedPrintHandlers } = require('./isolated-print.cjs');
const execFileAsync = promisify(execFile);

const appTitle = 'Markdown Vision';
const detachedLaunchFlag = '--markdown-vision-detached';
const initialDocuments = new Map();
const pendingRecoveredDocuments = new Map();
const pendingDocumentSwitches = new Set();
const documentSessions = createDocumentSessions();
const durableSessions = process.env.MARKDOWN_VISION_DURABLE_SESSION !== '0'
  ? require('./durable-session-registry.cjs').createDurableSessionRegistry({
    directory: path.join(app.getPath('appData'), 'Markdown Vision', 'Recovery'),
    getDocumentPath: (owner, documentId) => documentSessions.getPath(owner, documentId),
    onOwnerFailure: (owner, id) => { void handleDocumentOwnerFailure(owner, id); },
  }) : null;
const startupDocumentPath = getDocumentPath();
const preferencesPath = path.join(app.getPath('appData'), 'Markdown Vision', 'preferences.json');
const defaultPreferences = { theme: 'dark', font: 'Arboryx', monoFont: 'Arboryx Mono', size: 'auto', line: '1.75', width: 'auto', language: 'system' };
const ownerRecoveryPrompts = new Set();
let checkedRetainedDrafts = false;

async function recoverRetainedDraftOnStartup(sender) {
  if (!durableSessions || checkedRetainedDrafts) return null;
  const window = BrowserWindow.fromWebContents(sender);
  if (!window || sender.isDestroyed()) return null;
  checkedRetainedDrafts = true;
  const cancellation = new AbortController();
  const cancel = () => cancellation.abort();
  window.once('closed', cancel);
  try {
    const draft = await durableSessions.newestRetainedDraft();
    if (!draft || window.isDestroyed()) return null;
    const filename = path.basename(draft.source);
    const { response } = await dialog.showMessageBox(window, {
      type: 'question', title: appTitle,
      message: `A recovery draft is available for ${filename}.`,
      detail: 'You can save the recovered draft as a separate file and open that copy.',
      buttons: ['Recover a copy', 'Later'], defaultId: 0, cancelId: 1, noLink: true,
    });
    if (response !== 0 || window.isDestroyed()) return null;
    const extension = path.extname(filename);
    const defaultPath = path.join(app.getPath('documents'),
      `${path.basename(filename, extension)}-recovered${extension || '.md'}`);
    const result = await dialog.showSaveDialog(window, { title: 'Save recovered copy', defaultPath });
    if (result.canceled || !result.filePath || window.isDestroyed()) return null;
    window.setProgressBar(2);
    return await durableSessions.exportRetainedDraft(draft, result.filePath, progress => {
      if (window.isDestroyed()) return;
      const fraction = progress.phase === 'verify-index'
        ? 0.5 * progress.loadedBytes / Math.max(1, progress.totalBytes)
        : 0.5 + 0.5 * progress.writtenChars / Math.max(1, progress.totalChars);
      if (Number.isFinite(fraction)) window.setProgressBar(Math.min(1, fraction));
    }, cancellation.signal);
  } catch (error) {
    if (!window.isDestroyed()) await dialog.showMessageBox(window, {
      type: 'error', title: appTitle, message: 'Could not recover the draft.',
      detail: String(error?.message || error), buttons: ['Close'],
    }).catch(() => {});
    return null;
  } finally {
    window.removeListener('closed', cancel);
    if (!window.isDestroyed()) window.setProgressBar(-1);
  }
}

async function handleDocumentOwnerFailure(owner, id) {
  if (ownerRecoveryPrompts.has(owner)) return;
  const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.id === owner);
  if (!window || window.isDestroyed() || window.webContents.isCrashed()) return;
  ownerRecoveryPrompts.add(owner);
  try {
    const result = await dialog.showMessageBox(window, {
      type: 'error', title: appTitle,
      message: 'The document engine stopped unexpectedly.',
      detail: 'Your acknowledged edits are in the recovery journal. Reopen the draft to continue; an edit that was still being applied may be missing or may already be present.',
      buttons: ['Recover draft', 'Keep window open'], defaultId: 0, cancelId: 1, noLink: true,
    });
    const recovery = durableSessions?.recovery(owner);
    if (result.response !== 0 || window.isDestroyed() || window.webContents.isCrashed()
        || recovery?.id !== id || !recovery.ownerFailed) return;
    pendingRecoveredDocuments.set(owner, recovery);
    window.webContents.reload();
  } catch { /* The recovery journal remains available if the window closes. */ }
  finally { ownerRecoveryPrompts.delete(owner); }
}

function getDocumentPath(argv = process.argv) {
  return argv
    .slice(1)
    .map((argument) => argument.replace(/^"|"$/g, ''))
    .find((argument) => !argument.startsWith('-') && /\.(md|markdown|mdown|mkd|txt|json)$/i.test(argument));
}

function detachFileLaunch() {
  if (!startupDocumentPath || process.argv.includes(detachedLaunchFlag)) return;
  const resolvedDocumentPath = path.resolve(startupDocumentPath);
  const childArgs = process.defaultApp
    ? [path.resolve(__dirname, '../..'), detachedLaunchFlag, resolvedDocumentPath]
    : [detachedLaunchFlag, resolvedDocumentPath];
  const child = spawn(process.execPath, childArgs, {
    cwd: process.cwd(),
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  child.unref();
  process.exit(0);
}

function configureUserData() {
  if (!startupDocumentPath) return;
  const instanceUserData = path.join(app.getPath('temp'), 'Markdown Vision', `instance-${process.pid}`);
  fs.mkdirSync(instanceUserData, { recursive: true });
  app.setPath('userData', instanceUserData);
}

function configureChromiumCache() {
  const cacheRoot = path.join(app.getPath('userData'), 'ChromiumCache');
  try {
    fs.mkdirSync(cacheRoot, { recursive: true });
    app.commandLine.appendSwitch('disk-cache-dir', cacheRoot);
    app.commandLine.appendSwitch('media-cache-dir', path.join(cacheRoot, 'Media'));
  } catch {
    app.commandLine.appendSwitch('disable-http-cache');
  }
}

detachFileLaunch();
configureUserData();
configureChromiumCache();

function readPreferences() {
  try {
    return { ...defaultPreferences, ...JSON.parse(fs.readFileSync(preferencesPath, 'utf8')) };
  } catch {
    return null;
  }
}

function writePreferences(preferences) {
  const nextPreferences = {
    theme: preferences?.theme || defaultPreferences.theme,
    font: preferences?.font || defaultPreferences.font,
    monoFont: preferences?.monoFont || defaultPreferences.monoFont,
    size: String(preferences?.size || defaultPreferences.size),
    line: String(preferences?.line || defaultPreferences.line),
    width: String(preferences?.width || defaultPreferences.width),
    language: typeof preferences?.language === 'string' ? preferences.language : defaultPreferences.language
  };
  fs.mkdirSync(path.dirname(preferencesPath), { recursive: true });
  fs.writeFileSync(preferencesPath, JSON.stringify(nextPreferences, null, 2));
  return nextPreferences;
}

function getDocumentTitle(documentName) {
  return documentName || appTitle;
}

function createWindow(filePath = null) {
  const targetWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 680,
    minHeight: 520,
    backgroundColor: '#202124',
    title: getDocumentTitle(filePath && path.basename(filePath)),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  let closeApproved = false;
  let closePending = false;
  targetWindow.on('close', (event) => {
    if (closeApproved) return;
    event.preventDefault();
    if (closePending) return;
    if (targetWindow.webContents.isLoading()) {
      closeApproved = true;
      targetWindow.close();
      return;
    }
    closePending = true;
    targetWindow.webContents.executeJavaScript(`(() => {
      const confirmClose = window.markdownVisionReader?.requestCloseConfirmation;
      return typeof confirmClose === 'function' ? confirmClose() : true;
    })()`).then((allowClose) => {
      closePending = false;
      if (allowClose) {
        closeApproved = true;
        targetWindow.close();
      }
    }).catch(() => { closePending = false; });
  });

  targetWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(?:https?:\/\/|ftp:\/\/|mailto:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  targetWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== targetWindow.webContents.getURL()) event.preventDefault();
  });
  if (filePath) {
    const webContentsId = targetWindow.webContents.id;
    initialDocuments.set(webContentsId, filePath);
    targetWindow.on('closed', () => initialDocuments.delete(webContentsId));
  }
  const owner = targetWindow.webContents.id;
  const closeDocumentSession = () => {
    isolatedPrintSessions.cancelOwner(owner);
    void durableSessions?.cancelOpen(owner).catch(() => {});
    const recovery = durableSessions?.recovery(owner);
    if (recovery) void durableSessions.close(owner, recovery.id).catch(() => {});
    void documentSessions.close(owner).catch(() => {});
  };
  attachRendererFailureHandling({
    webContents: targetWindow.webContents,
    window: targetWindow,
    dialog,
    closeSession: closeDocumentSession,
    hasRecoverableSession: () => Boolean(durableSessions?.recovery(owner)),
    reopenWindow: recoverable => {
      if (recoverable) {
        isolatedPrintSessions.cancelOwner(owner);
        void (async () => {
          let recovery = durableSessions.recovery(owner);
          if (!recovery) throw new Error('The document recovery session is unavailable');
          try {
            if (!recovery.ownerFailed) await durableSessions.detach(owner, recovery.id);
          } catch (error) {
            recovery = durableSessions.recovery(owner);
            if (!recovery?.ownerFailed) throw error;
          }
          if (targetWindow.isDestroyed()) return;
          recovery = durableSessions.recovery(owner);
          if (!recovery) throw new Error('The document recovery session is unavailable');
          pendingRecoveredDocuments.set(owner, recovery);
          targetWindow.webContents.reload();
        })().catch((error) => {
          console.error('Could not reopen the document recovery session:', error);
          if (!targetWindow.isDestroyed()) targetWindow.destroy();
        });
        return true;
      }
      createWindow();
      return false;
    },
    appTitle,
  });
  targetWindow.loadFile(path.join(__dirname, '..', 'web', 'index.html'));

  return targetWindow;
}

const isolatedPrintSessions = attachIsolatedPrintHandlers({
  ipcMain,
  BrowserWindow,
  preloadPath: path.join(__dirname, 'preload.cjs'),
  appHtml: path.join(__dirname, '..', 'web', 'index.html'),
  canStart: (ownerId) => !pendingDocumentSwitches.has(ownerId),
  ...(durableSessions ? { pinPrintSource: (...args) => durableSessions.pinPrintSource(...args) } : {}),
});

ipcMain.handle('document:initial', async (event) => {
  if (isolatedPrintSessions.isChild(event.sender.id)) return null;
  const recovery = pendingRecoveredDocuments.get(event.sender.id);
  if (recovery) {
    pendingRecoveredDocuments.delete(event.sender.id);
    const fileSession = documentSessions.describe(event.sender.id, recovery.documentId);
    return { name: path.basename(recovery.source), documentId: recovery.documentId, fileSession,
      recoveredSessionId: recovery.id, recoveredOwnerFailed: recovery.ownerFailed === true,
      savedRevision: recovery.savedRevision };
  }
  const filePath = initialDocuments.get(event.sender.id);
  initialDocuments.delete(event.sender.id);
  const openPath = filePath || await recoverRetainedDraftOnStartup(event.sender);
  return openPath ? openDocumentForWindow(openPath, event.sender) : null;
});

async function openDocumentForWindow(filePath, sender, { reservationAlreadyHeld = false } = {}) {
  if (sender.isDestroyed() || isolatedPrintSessions.isOwnerBusy(sender.id)
      || (pendingDocumentSwitches.has(sender.id) && !reservationAlreadyHeld)) return null;
  const ownsReservation = !reservationAlreadyHeld;
  if (ownsReservation) pendingDocumentSwitches.add(sender.id);
  try {
    const resolvedPath = path.resolve(filePath);
    const fileSession = await documentSessions.open(sender.id, resolvedPath);
    // Keep one stable document identity across the atomic replacement that
    // refreshes this file session, so the paged editor can save and rebind.
    return { name: path.basename(resolvedPath), documentId: fileSession.documentId || fileSession.id, fileSession };
  } finally {
    if (ownsReservation) pendingDocumentSwitches.delete(sender.id);
  }
}

ipcMain.handle('document:read-range', (event, id, offset) => documentSessions.read(event.sender.id, id, offset));
if (durableSessions) {
  ipcMain.handle('durable-document:open', (event, documentId, options) => durableSessions.open(event.sender.id, documentId,
    progress => { if (!event.sender.isDestroyed()) event.sender.send('durable-document:progress', progress); },
    page => { if (!event.sender.isDestroyed()) event.sender.send('durable-document:page', page); },
    { streamPages: options?.streamPages === true, openToken: options?.openToken ?? null }));
  ipcMain.handle('durable-document:ack-open-page', (event, pageId, openToken) =>
    durableSessions.acknowledgeOpenPage(event.sender.id, pageId, openToken));
  ipcMain.handle('durable-document:recover', async (event, id, openToken) => {
    while (true) {
      try {
        return await durableSessions.recover(event.sender.id, id, progress => {
          if (!event.sender.isDestroyed()) event.sender.send('durable-document:progress', { ...progress, openToken });
        });
      } catch (error) {
        if (error?.code === 'RECOVERY_CANCELLED' || event.sender.isDestroyed()) throw error;
        const recovery = durableSessions.recovery(event.sender.id);
        const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents === event.sender);
        if (!window || recovery?.id !== id) throw error;
        const result = await dialog.showMessageBox(window, {
          type: 'error', title: appTitle, message: 'The draft could not be recovered yet.',
          detail: `Your recovery files remain at ${recovery.journalPath}. You can try again or keep the files for later.`,
          buttons: ['Try again', 'Keep recovery files'], defaultId: 0, cancelId: 1, noLink: true,
        });
        if (durableSessions.recoveryCancelled(event.sender.id, id)) {
          const cancelled = new Error('Document recovery was cancelled');
          cancelled.code = 'RECOVERY_CANCELLED';
          throw cancelled;
        }
        if (result.response !== 0 || event.sender.isDestroyed()) {
          throw new Error(`The recovery files remain at ${recovery.journalPath}.`);
        }
      }
    }
  });
  ipcMain.handle('durable-document:request', (event, id, type, values) =>
    durableSessions.request(event.sender.id, id, type, values));
  ipcMain.handle('durable-document:close', (event, id) => durableSessions.close(event.sender.id, id));
  ipcMain.handle('durable-document:cancel-open', event => durableSessions.cancelOpen(event.sender.id));
}
ipcMain.handle('document:close-read-session', (event, id) => documentSessions.close(event.sender.id, id));
ipcMain.handle('document:begin-save', (event, options) => documentSessions.beginSave(
  event.sender.id, options?.documentId, options));
ipcMain.handle('document:begin-save-as', async (event, options) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender);
  const label = (key, fallback) => {
    const text = options?.labels?.[key];
    return typeof text === 'string' && text.trim() && !/[\u0000-\u001f\u007f]/.test(text) ? text : fallback;
  };
  const sourcePath = documentSessions.getPath(event.sender.id, options?.documentId);
  const locationPath = path.join(app.getPath('appData'), 'Markdown Vision', 'last-open-directory');
  let defaultPath = sourcePath;
  if (!defaultPath) {
    try {
      const directory = fs.readFileSync(locationPath, 'utf8');
      if (fs.statSync(directory).isDirectory()) defaultPath = directory;
    } catch { /* Fall back to the platform's default folder. */ }
  }
  const result = await dialog.showSaveDialog(targetWindow, {
    title: label('save', 'Save Markdown file'),
    defaultPath,
    filters: [
      { name: label('markdown', 'Markdown files'), extensions: ['md', 'markdown', 'mdown', 'mkd'] },
      { name: 'JSON', extensions: ['json'] },
      { name: label('text', 'Text files'), extensions: ['txt'] },
    ],
  });
  if (result.canceled || !result.filePath) return { status: 'canceled' };
  return documentSessions.beginSaveAs(event.sender.id, options?.documentId, {
    ...options, destinationPath: result.filePath,
  });
});
ipcMain.handle('document:write-save-chunk', (event, id, sequence, bytes) => documentSessions.writeSaveChunk(
  event.sender.id, id, sequence, bytes));
ipcMain.handle('document:commit-save', async (event, id, metadata) => {
  const result = await documentSessions.commitSave(event.sender.id, id, metadata);
  if (result?.status === 'saved') {
    try {
      durableSessions?.recordCommittedSave(event.sender.id, result.documentId, metadata?.revision,
        documentSessions.committedSaveIdentity(event.sender.id, result.fileSession?.id));
      const filePath = documentSessions.getPath(event.sender.id, result.documentId);
      const locationPath = path.join(app.getPath('appData'), 'Markdown Vision', 'last-open-directory');
      fs.mkdirSync(path.dirname(locationPath), { recursive: true });
      fs.writeFileSync(locationPath, path.dirname(filePath), 'utf8');
    } catch { /* Folder history/rebind must not turn a committed save into an IPC error. */ }
  }
  return result;
});
ipcMain.handle('document:cancel-save', (event, id) => documentSessions.cancelSave(event.sender.id, id));

ipcMain.handle('document:open', async (event, labels) => {
  const ownerId = event.sender.id;
  if (isolatedPrintSessions.isOwnerBusy(ownerId) || pendingDocumentSwitches.has(ownerId)) return null;
  pendingDocumentSwitches.add(ownerId);
  try {
    const targetWindow = BrowserWindow.fromWebContents(event.sender);
    const label = (key, fallback) => {
      const text = labels?.[key];
      return typeof text === 'string' && text.trim() && !/[\u0000-\u001f\u007f]/.test(text) ? text : fallback;
    };
    const locationPath = path.join(app.getPath('appData'), 'Markdown Vision', 'last-open-directory');
    let defaultPath;
    try {
      const directory = fs.readFileSync(locationPath, 'utf8');
      if (fs.statSync(directory).isDirectory()) defaultPath = directory;
    } catch { /* Use the platform default when no saved folder is available. */ }
    const result = await dialog.showOpenDialog(targetWindow, {
      title: label('open', 'Open Markdown file'),
      defaultPath,
      properties: ['openFile'],
      filters: [
        { name: label('markdown', 'Markdown files'), extensions: ['md', 'markdown', 'mdown', 'mkd'] },
        { name: 'JSON', extensions: ['json'] },
        { name: label('text', 'Text files'), extensions: ['txt'] }
      ]
    });
    if (result.canceled) return null;
    try {
      fs.mkdirSync(path.dirname(locationPath), { recursive: true });
      fs.writeFileSync(locationPath, path.dirname(result.filePaths[0]), 'utf8');
    } catch { /* A folder preference should not prevent opening a document. */ }
    return await openDocumentForWindow(result.filePaths[0], event.sender, { reservationAlreadyHeld: true });
  } finally {
    pendingDocumentSwitches.delete(ownerId);
  }
});

ipcMain.handle('preferences:get', () => readPreferences());
ipcMain.handle('preferences:set', (_event, preferences) => writePreferences(preferences));

ipcMain.handle('fonts:list', async () => {
  if (process.platform !== 'win32') return ['Arial', 'Georgia', 'Times New Roman'];
  const command = "Add-Type -AssemblyName System.Drawing; $fonts = New-Object System.Drawing.Text.InstalledFontCollection; $fonts.Families | ForEach-Object { $_.Name }";
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024
    });
    return [...new Set(stdout.split(/\r?\n/).map((font) => font.trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  } catch {
    return ['Arial', 'Calibri', 'Consolas', 'Georgia', 'Segoe UI', 'Times New Roman'];
  }
});

app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['https://www.youtube-nocookie.com/embed/*'] },
    (details, callback) => {
      const { requestHeaders } = details;
      if (details.resourceType === 'subFrame' && /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}(?:\?start=\d+)?$/.test(details.url)) {
        requestHeaders.Referer = 'https://com.markdownvision.desktop/';
      }
      callback({ requestHeaders });
    });
  createWindow(startupDocumentPath);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (app.isReady()) createWindow(filePath);
  else app.whenReady().then(() => createWindow(filePath));
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
