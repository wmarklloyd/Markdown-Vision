const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  languageOverride: process.env.MARKDOWN_VISION_LANGUAGE,
  getInitialDocument: () => ipcRenderer.invoke('document:initial'),
  getPreferences: () => ipcRenderer.invoke('preferences:get'),
  savePreferences: (preferences) => ipcRenderer.invoke('preferences:set', preferences),
  openMarkdownFile: (labels) => ipcRenderer.invoke('document:open', labels),
  ...(process.env.MARKDOWN_VISION_DURABLE_SESSION !== '0' ? { durableDocument: {
    open: (documentId, options) => ipcRenderer.invoke('durable-document:open', documentId, options),
    acknowledgeOpenPage: (pageId, openToken) => ipcRenderer.invoke('durable-document:ack-open-page', pageId, openToken),
    recover: (id, openToken) => ipcRenderer.invoke('durable-document:recover', id, openToken),
    request: (id, type, values) => ipcRenderer.invoke('durable-document:request', id, type, values),
    close: id => ipcRenderer.invoke('durable-document:close', id),
    cancelOpen: () => ipcRenderer.invoke('durable-document:cancel-open'),
    onProgress: callback => {
      const listener = (_event, progress) => callback(progress);
      ipcRenderer.on('durable-document:progress', listener);
      return () => ipcRenderer.removeListener('durable-document:progress', listener);
    },
    onPage: callback => {
      const listener = (_event, page) => callback(page);
      ipcRenderer.on('durable-document:page', listener);
      return () => ipcRenderer.removeListener('durable-document:page', listener);
    },
  } } : {}),
  readDocumentRange: (id, offset) => ipcRenderer.invoke('document:read-range', id, offset),
  closeDocumentReadSession: (id) => ipcRenderer.invoke('document:close-read-session', id),
  supportsSavedIndex: true,
  beginSave: (options) => ipcRenderer.invoke('document:begin-save', options),
  beginSaveAs: ({ documentId, bom, lineEnding, labels }) => ipcRenderer.invoke('document:begin-save-as', {
    documentId, bom, lineEnding, labels,
  }),
  writeSaveChunk: (id, sequence, bytes) => ipcRenderer.invoke('document:write-save-chunk', id, sequence, bytes),
  commitSave: (id, metadata) => ipcRenderer.invoke('document:commit-save', id, metadata),
  cancelSave: (id) => ipcRenderer.invoke('document:cancel-save', id),
  listSystemFonts: () => ipcRenderer.invoke('fonts:list'),
  onOpenDocument: (callback) => ipcRenderer.on('document:opened', (_event, document) => callback(document)),
  onFullscreenChange: (callback) => ipcRenderer.on('window:fullscreen-changed', (_event, isFullscreen) => callback(isFullscreen))
});
