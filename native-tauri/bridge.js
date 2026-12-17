(() => {
  const invoke = window.__TAURI__.core.invoke;
  const encodeChunk = (bytes) => {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 32768) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 32768)));
    }
    return btoa(binary);
  };
  let closing = false;
  let openCallback = null;
  let processing = false;
  let retryOpenQueue = false;
  let startupPending = true;
  const translate = (text, values = {}) => window.markdownVisionReader?.interfaceText?.(text, values)
    ?? text.replace(/\{(\w+)\}/g, (placeholder, key) => values[key] ?? placeholder);
  const discardLabels = (action) => {
    const messages = {
      open: 'Discard your unsaved changes and open another document?',
      close: 'Discard your unsaved changes and close Markdown Vision?',
      quit: 'Discard your unsaved changes and quit Markdown Vision?',
    };
    return {
      title: translate('Unsaved changes'),
      message: translate(messages[action]),
      keep: translate('Keep editing'),
      cancel: translate('Cancel'),
      discard: translate('Discard'),
    };
  };
  const confirmDiscard = (action) => invoke('confirm_discard', { action, labels: discardLabels(action) });
  const reportOpenError = (error) => {
    const message = window.markdownVisionReader?.localizedNativeError?.(error) ?? String(error);
    return invoke('show_open_error', {
      title: translate('Could not open document'),
      description: translate('The document could not be opened. Your current changes are still available. {message}', { message }),
      close: translate('Close'),
    });
  };
  const fileDialogLabels = () => ({
    markdown: translate('Markdown files'),
    open: translate('Open Markdown file'),
    save: translate('Save Markdown file'),
    untitled: translate('Untitled.md'),
  });
  window.__markdownVisionProcessOpenQueue = async () => {
    if (!openCallback || startupPending) return;
    if (processing) {
      retryOpenQueue = true;
      return;
    }
    if (window.markdownVisionReader?.isSaving?.()) {
      setTimeout(window.__markdownVisionProcessOpenQueue, 250);
      return;
    }
    processing = true;
    try {
      while (await invoke('has_pending_document')) {
        const dirty = window.markdownVisionReader?.hasUnsavedChanges?.();
        const accept = !dirty || await confirmDiscard('open');
        const document = await invoke('pending_document', { accept });
        if (!document) break;
        if (document.discarded) continue;
        if (document.error) {
          await reportOpenError(document.error);
          continue;
        }
        try {
          await openCallback(document);
        } catch (error) {
          const sessionId = document.fileSession?.id;
          if (sessionId) {
            try { await invoke('close_document_read_session', { id: sessionId }); } catch {}
          }
          await reportOpenError(error);
        }
      }
    } catch (error) {
      console.error('Unable to open the requested document:', error);
    } finally {
      processing = false;
      if (retryOpenQueue) {
        retryOpenQueue = false;
        setTimeout(window.__markdownVisionProcessOpenQueue, 0);
      }
    }
  };
  window.__markdownVisionRequestClose = async (quit = false) => {
    if (closing || window.markdownVisionReader?.isSaving?.()) return;
    closing = true;
    try {
      const action = quit ? 'quit' : 'close';
      const requestClose = window.markdownVisionReader?.requestCloseConfirmation;
      const dirty = window.markdownVisionReader?.hasUnsavedChanges?.();
      const accepted = typeof requestClose === 'function'
        ? await requestClose()
        : !dirty || await confirmDiscard(action);
      if (!accepted) {
        closing = false;
        return;
      }
      await invoke(quit ? 'quit_application' : 'close_window');
    } catch {
      closing = false;
    }
  };
  const usesNativeMenu = window.__markdownVisionUsesNativeMenu !== false;
  if (!usesNativeMenu) {
    document.addEventListener('keydown', (event) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (key !== 'w' && key !== 'q') return;
      event.preventDefault();
      if (!event.repeat) void window.__markdownVisionRequestClose(key === 'q');
    });
  }
  window.desktop = {
    ...(usesNativeMenu ? { setNativeMenuLabels: (labels) => invoke('update_menu_labels', { labels }) } : {}),
    getPreferences: () => invoke('get_preferences'),
    getPlatformInfo: () => invoke('platform_info'),
    listSystemFonts: () => invoke('list_system_fonts'),
    installLinuxUpdate: (version, digest) => invoke('install_linux_update', { version, digest }),
    restartAfterUpdate: (documentId) => invoke('restart_after_update', { documentId }),
    savePreferences: (preferences) => invoke('save_preferences', { preferences }),
    printMarkdown: () => invoke('print_document'),
    confirmDiscard,
    reportOpenError,
    getInitialDocument: async () => {
      try {
        return await invoke('initial_document');
      } finally {
        startupPending = false;
      }
    },
    acknowledgeRendererRecovery: () => invoke('acknowledge_renderer_recovery'),
    deferOpenStatus: true,
    openMarkdownFile: async (_labels, onSelected) => {
      window.__markdownVisionDocumentSelected = onSelected;
      try { return await invoke('open_document', { labels: fileDialogLabels() }); }
      finally { delete window.__markdownVisionDocumentSelected; }
    },
    readDocumentRange: async (id, offset) => {
      const binary = atob(await invoke('read_document_range', { id, offset }));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return bytes;
    },
    closeDocumentReadSession: (id) => invoke('close_document_read_session', { id }),
    beginSave: ({ documentId, bom, lineEnding }) => invoke('begin_document_save', {
      documentId, bom, lineEnding,
    }),
    beginSaveAs: ({ documentId, bom, lineEnding, labels }) => invoke('begin_document_save_as', {
      documentId, bom, lineEnding, labels,
    }),
    writeSaveChunk: (saveId, sequence, bytes) => invoke('write_document_save_chunk', {
      saveId, sequence, bytesBase64: encodeChunk(bytes),
    }),
    commitSave: (saveId, { chunkCount, writtenBytes, imageReferences, requiredImageReferences }) =>
      invoke('commit_document_save', { saveId, chunkCount, writtenBytes, imageReferences, requiredImageReferences }),
    cancelSave: (saveId) => invoke('cancel_document_save', { saveId }),
    setDocumentEncoding: (documentId, encoding) => {
      return invoke('set_document_encoding', {
        documentId,
        bom: encoding.bom,
        lineEnding: encoding.lineEnding,
        validUtf8: encoding.validUtf8,
        mixedLineEndings: encoding.mixedLineEndings,
      });
    },
    stageImage: (name, bytes) => invoke('stage_image', { name, bytes: Array.from(bytes) }),
    clearStagedImages: () => invoke('clear_staged_images'),
    discardStagedImage: (name) => invoke('discard_staged_image', { name }),
    saveMarkdownFile: (documentId, content, saveAs, imageReferences = []) =>
      invoke('save_document', { documentId, content, saveAs, imageReferences, labels: fileDialogLabels() }),
    onOpenDocument: (callback) => {
      openCallback = callback;
    },
  };
})();
