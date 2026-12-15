const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  languageOverride: process.env.MARKDOWN_VISION_LANGUAGE,
  getInitialDocument: () => ipcRenderer.invoke('document:initial'),
  getPreferences: () => ipcRenderer.invoke('preferences:get'),
  savePreferences: (preferences) => ipcRenderer.invoke('preferences:set', preferences),
  openMarkdownFile: (labels) => ipcRenderer.invoke('document:open', labels),
  readDocumentRange: (id, offset) => ipcRenderer.invoke('document:read-range', id, offset),
  closeDocumentReadSession: (id) => ipcRenderer.invoke('document:close-read-session', id),
  beginSave: (options) => ipcRenderer.invoke('document:begin-save', options),
  writeSaveChunk: (id, sequence, bytes) => ipcRenderer.invoke('document:write-save-chunk', id, sequence, bytes),
  commitSave: (id, metadata) => ipcRenderer.invoke('document:commit-save', id, metadata),
  cancelSave: (id) => ipcRenderer.invoke('document:cancel-save', id),
  listSystemFonts: () => ipcRenderer.invoke('fonts:list'),
  onOpenDocument: (callback) => ipcRenderer.on('document:opened', (_event, document) => callback(document)),
  onFullscreenChange: (callback) => ipcRenderer.on('window:fullscreen-changed', (_event, isFullscreen) => callback(isFullscreen))
});
