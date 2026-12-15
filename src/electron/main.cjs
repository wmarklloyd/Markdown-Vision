const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { createDocumentSessions } = require('./document-file.cjs');
const { attachRendererFailureHandling } = require('./renderer-failure.cjs');
const execFileAsync = promisify(execFile);

const appTitle = 'Markdown Vision';
const detachedLaunchFlag = '--markdown-vision-detached';
const initialDocuments = new Map();
const documentSessions = createDocumentSessions();
const startupDocumentPath = getDocumentPath();
const preferencesPath = path.join(app.getPath('appData'), 'Markdown Vision', 'preferences.json');
const defaultPreferences = { theme: 'dark', font: 'Arboryx', monoFont: 'Arboryx Mono', size: 'auto', line: '1.75', width: 'auto', language: 'system' };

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
    void documentSessions.close(owner).catch(() => {});
  };
  attachRendererFailureHandling({
    webContents: targetWindow.webContents,
    window: targetWindow,
    dialog,
    closeSession: closeDocumentSession,
    reopenWindow: () => createWindow(),
    appTitle,
  });
  targetWindow.loadFile(path.join(__dirname, '..', 'web', 'index.html'));

  return targetWindow;
}

ipcMain.handle('document:initial', async (event) => {
  const filePath = initialDocuments.get(event.sender.id);
  initialDocuments.delete(event.sender.id);
  return filePath ? openDocumentForWindow(filePath, event.sender) : null;
});

async function openDocumentForWindow(filePath, sender) {
  if (sender.isDestroyed()) return null;
  const resolvedPath = path.resolve(filePath);
  const fileSession = await documentSessions.open(sender.id, resolvedPath);
  // Keep one stable document identity across the atomic replacement that
  // refreshes this file session, so the paged editor can save and rebind.
  return { name: path.basename(resolvedPath), documentId: fileSession.id, fileSession };
}

ipcMain.handle('document:read-range', (event, id, offset) => documentSessions.read(event.sender.id, id, offset));
ipcMain.handle('document:close-read-session', (event, id) => documentSessions.close(event.sender.id, id));
ipcMain.handle('document:begin-save', (event, options) => documentSessions.beginSave(
  event.sender.id, options?.documentId, options));
ipcMain.handle('document:write-save-chunk', (event, id, sequence, bytes) => documentSessions.writeSaveChunk(
  event.sender.id, id, sequence, bytes));
ipcMain.handle('document:commit-save', (event, id, metadata) => documentSessions.commitSave(
  event.sender.id, id, metadata));
ipcMain.handle('document:cancel-save', (event, id) => documentSessions.cancelSave(event.sender.id, id));

ipcMain.handle('document:open', async (event, labels) => {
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
  return openDocumentForWindow(result.filePaths[0], event.sender);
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
