/* Deterministic window.desktop fixture for exercising renderer host paths. */
function createDesktopBridgeFixture(scenario = 'default') {
  let activeScenario = scenario;
  const document = {
    content: '# Fixture document\n',
    name: 'fixture.md',
    documentId: 'fixture-1',
    imageBase: 'mvimage://localhost/fixture-1/',
  };
  const calls = [];
  let resolvePendingPreferences;
  let pendingSave = null;
  let saveCount = 0;
  const beginSave = (documentId, saveAs) => {
    calls.push(['beginSave', documentId ?? null, saveAs]);
    if (activeScenario === 'save-cancel') return { status: 'canceled' };
    pendingSave = { id: `fixture-save-${saveCount += 1}`, documentId: documentId ?? null, saveAs, chunks: [] };
    return { status: 'ready', saveId: pendingSave.id };
  };
  const fixture = {
    calls,
    async getInitialDocument() {
      calls.push(['getInitialDocument']);
      return activeScenario === 'initial-open' ? { ...document } : null;
    },
    async openMarkdownFile() {
      calls.push(['openMarkdownFile']);
      if (activeScenario === 'open-error') throw new Error('Fixture open failure');
      return activeScenario === 'open-cancel' ? null : { ...document, name: 'opened.md' };
    },
    // Saves stream the document's bytes; a new document gets its id from
    // the commit. The finished text is recorded as one 'save' call.
    async beginSave({ documentId }) { return beginSave(documentId, false); },
    async beginSaveAs({ documentId }) { return beginSave(documentId, true); },
    async writeSaveChunk(saveId, sequence, bytes) {
      if (pendingSave?.id !== saveId || sequence !== pendingSave.chunks.length) return false;
      pendingSave.chunks.push(bytes.slice());
      return true;
    },
    async commitSave(saveId, { imageReferences = [] } = {}) {
      if (pendingSave?.id !== saveId) throw new Error('Unknown fixture save');
      const save = pendingSave;
      pendingSave = null;
      const bytes = new Uint8Array(save.chunks.reduce((total, chunk) => total + chunk.length, 0));
      let at = 0;
      for (const chunk of save.chunks) { bytes.set(chunk, at); at += chunk.length; }
      calls.push(['save', save.documentId, new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), save.saveAs, imageReferences]);
      if (activeScenario === 'save-error') throw new Error('Fixture save failure');
      if (activeScenario === 'save-error-result') return { status: 'error', message: 'Fixture save failure' };
      return {
        status: 'saved',
        documentId: save.documentId || 'fixture-new',
        ...(save.saveAs ? { name: 'saved-as.md', imageBase: 'mvimage://localhost/fixture-save/' } : {}),
        fileSession: { id: `${saveId}-file`, byteLength: bytes.length, chunkBytes: 256 * 1024,
          async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); } },
      };
    },
    async cancelSave(saveId) {
      const canceled = pendingSave?.id === saveId;
      if (canceled) pendingSave = null;
      return canceled;
    },
    async stageImage(name, bytes) { calls.push(['stageImage', name, bytes.length]); return true; },
    async discardStagedImage(name) { calls.push(['discardStagedImage', name]); return true; },
    async clearStagedImages() { calls.push(['clearStagedImages']); return true; },
    async confirmDiscard(action) {
      calls.push(['confirmDiscard', action]);
      return activeScenario !== 'keep-editing';
    },
    async reportOpenError(error) { calls.push(['reportOpenError', String(error)]); },
    async printMarkdown() { calls.push(['printMarkdown']); return true; },
    async listSystemFonts() { calls.push(['listSystemFonts']); return ['Arial', 'Georgia']; },
    async getPreferences() {
      calls.push(['getPreferences']);
      if (activeScenario === 'preferences-pending') {
        return new Promise((resolve) => { resolvePendingPreferences = resolve; });
      }
      if (activeScenario === 'preferences-stored') {
        return { theme: 'dark', font: 'Georgia', monoFont: 'Consolas', size: '20', line: '1.8', width: '800' };
      }
      return null;
    },
    async savePreferences(preferences) { calls.push(['savePreferences', preferences]); },
    onOpenDocument(callback) { calls.push(['onOpenDocument']); fixture.openCallback = callback; },
  };
  if (activeScenario === 'optional-capabilities') {
    delete fixture.listSystemFonts;
    delete fixture.printMarkdown;
    delete fixture.savePreferences;
    delete fixture.installUpdate;
    delete fixture.updateArchitecture;
  }
  fixture.setScenario = (value) => { activeScenario = value; };
  fixture.resolvePreferences = (value) => {
    if (!resolvePendingPreferences) throw new Error('No pending preferences read');
    resolvePendingPreferences(value);
    resolvePendingPreferences = null;
  };
  fixture.emitOpen = (value = document) => fixture.openCallback?.({ ...value });
  return fixture;
}

if (typeof globalThis !== 'undefined') globalThis.createDesktopBridgeFixture = createDesktopBridgeFixture;
if (typeof module !== 'undefined') module.exports = { createDesktopBridgeFixture };
