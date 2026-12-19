(() => {
  const invoke = window.__TAURI__.core.invoke;
  // The store reads 256 KiB ranges (its hash unit). While reads are
  // sequential the bridge fetches up to 16 of them at once and serves the
  // rest from memory; a jump fetches one.
  const READ_SLICE = 256 * 1024;
  const READ_BATCH_SLICES = 16;
  const readAhead = new Map();
  const readDocumentRange = async (id, offset) => {
    let state = readAhead.get(id);
    if (!state) {
      state = { start: 0, bytes: null, atEnd: false, next: -1, slices: 1 };
      readAhead.set(id, state);
    }
    if (state.bytes && offset >= state.start) {
      const end = state.start + state.bytes.length;
      if (offset < end && (offset + READ_SLICE <= end || state.atEnd)) {
        state.next = Math.min(end, offset + READ_SLICE);
        const slice = state.bytes.slice(offset - state.start, state.next - state.start);
        if (state.next === end) state.bytes = null;
        return slice;
      }
    }
    state.slices = offset === state.next ? Math.min(READ_BATCH_SLICES, state.slices * 2) : 1;
    const length = state.slices * READ_SLICE;
    const bytes = new Uint8Array(await invoke('read_document_range', { id, offset, length }));
    if (bytes.length <= READ_SLICE) {
      state.bytes = null;
      state.next = offset + bytes.length;
      return bytes;
    }
    Object.assign(state, { start: offset, bytes, atEnd: bytes.length < length, next: offset + READ_SLICE });
    return bytes.slice(0, READ_SLICE);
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
    // Save as PDF: the page renders each batch, then the host prints it.
    savePdfBegin: (name) => invoke('pdf_begin', { name, title: translate('Save as PDF') }),
    // macOS writes links without the names of their targets: a list of them
    // at the end of each batch tells where they go. (WebKitGTK writes none.)
    listsPdfLinks: /Mac/.test(globalThis.navigator?.platform),
    savePdfBatch: (placeholders = [], listed = []) => invoke('pdf_batch', { placeholders, listed }),
    savePdfFinish: (title, partPattern = '') => invoke('pdf_finish', { title, partPattern }),
    savePdfCancel: () => invoke('pdf_cancel'),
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
    // Reopens a file from its recovery ticket (fileSession.recoveryTicket).
    openRecoveryDocument: (ticket) => invoke('open_recovery_document', { ticket }),
    readDocumentRange,
    closeDocumentReadSession: (id) => {
      readAhead.delete(id);
      return invoke('close_document_read_session', { id });
    },
    beginSave: ({ documentId, bom, lineEnding }) => invoke('begin_document_save', {
      documentId, bom, lineEnding,
    }),
    // A new document has no documentId: its first save returns one.
    beginSaveAs: ({ documentId, bom, lineEnding }) => invoke('begin_document_save_as', {
      documentId: documentId ?? null, bom, lineEnding, labels: fileDialogLabels(),
    }),
    saveChunkBytes: 4 * 1024 * 1024,
    supportsSavedIndex: true,
    writeSaveChunk: (saveId, sequence, bytes) => invoke('write_document_save_chunk', bytes, {
      headers: { 'mv-save-id': saveId, 'mv-sequence': String(sequence) },
    }),
    // Copies a range of the open file into the save (pages the document
    // holds unchanged), numbered with the written chunks.
    copySaveRange: (saveId, sequence, sessionId, start, length) =>
      invoke('copy_document_save_range', { saveId, sequence, sessionId, start, length }),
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
    stageImage: (name, bytes) => invoke('stage_image', bytes, { headers: { 'mv-image-name': name } }),
    clearStagedImages: () => invoke('clear_staged_images'),
    discardStagedImage: (name) => invoke('discard_staged_image', { name }),
    onOpenDocument: (callback) => {
      openCallback = callback;
    },
  };
})();
