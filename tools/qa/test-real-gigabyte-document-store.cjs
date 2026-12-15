'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { createDocumentSessions } = require('../../src/electron/document-file.cjs');
const { OpenDocumentStore } = require('../../src/web/open-document-store.js');
const { PagedSourceEditor } = require('../../src/web/paged-source-editor.js');

async function main() {
  const byteLength = 1_000_000_001;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-real-gigabyte-'));
  const filePath = path.join(directory, 'sparse-large.md');
  let handle;
  const sessions = createDocumentSessions();
  const owner = 29;
  let store;
  let editor;
  try {
    handle = await fs.open(filePath, 'wx+');
    await handle.truncate(byteLength);
    const markers = [
      [0, Buffer.from('# Start\n')],
      [500_000_000, Buffer.from('MIDDLE-MARKER\n')],
      [byteLength - 32, Buffer.from('TAIL-MARKER-1GB')],
    ];
    for (const [offset, bytes] of markers) await handle.write(bytes, 0, bytes.length, offset);
    await handle.close();
    handle = null;

    const fileSession = await sessions.open(owner, filePath);
    assert.equal(fileSession.byteLength, byteLength);
    const started = performance.now();
    const progress = { calls: 0, loadedBytes: 0, totalBytes: byteLength, samples: [] };
    store = OpenDocumentStore.open({
      byteLength: fileSession.byteLength,
      chunkBytes: fileSession.chunkBytes,
      async readRange(offset) { return sessions.read(owner, fileSession.id, offset); },
    }, {
      cacheBytes: 8 * 1024 * 1024,
      maxMaterializedChars: 4 * 1024 * 1024,
      onProgress(value) {
        progress.calls += 1;
        progress.loadedBytes = value.loadedBytes;
        progress.samples.push(value.loadedBytes);
      },
    });
    await store.ready;
    const elapsedMs = performance.now() - started;
    assert.equal(store.length, byteLength, 'the full sparse file is indexed without one full source string');
    assert.equal(await store.readTextRange(0, 8), '# Start\n');
    assert.equal(await store.readTextRange(500_000_000, 500_000_014), 'MIDDLE-MARKER\n');
    assert.equal(await store.readTextRange(byteLength - 32, byteLength - 17), 'TAIL-MARKER-1GB');
    assert.equal(progress.loadedBytes, byteLength, 'byte progress reaches the exact document size');
    assert.ok(progress.calls > 0);
    assert.ok(progress.samples.every((value, index) => index === 0 || value >= progress.samples[index - 1]),
      'byte progress is monotonic throughout indexing');

    editor = new PagedSourceEditor(store, { windowChars: 256 * 1024 });
    const edits = [
      { offset: 0, from: '#', to: '>' },
      { offset: 500_000_000, from: 'M', to: 'm' },
      { offset: byteLength - 32, from: 'T', to: 't' },
    ];
    for (const edit of edits) {
      const window = await editor.open(edit.offset);
      const localOffset = edit.offset - window.start;
      assert.equal(window.text[localOffset], edit.from, 'the edit target is present in its bounded source window');
      await editor.applyInput(window.text.slice(0, localOffset) + edit.to + window.text.slice(localOffset + 1));
      assert.equal(await store.readTextRange(edit.offset, edit.offset + 1), edit.to,
        'a range edit is visible through the revisioned document store');
    }
    assert.equal(editor.length, byteLength, 'same-length edits preserve the 1 GB document offset space');
    assert.equal(editor.text.length, 256 * 1024, 'the editor retains one bounded source window');
    for (let index = edits.length - 1; index >= 0; index -= 1) {
      await editor.undo(edits[index].offset);
      assert.equal(await store.readTextRange(edits[index].offset, edits[index].offset + 1), edits[index].from,
        'undo across repaged windows restores the exact prior byte range');
    }
    assert.equal(await store.readTextRange(0, 8), '# Start\n', 'undo restores the first marker');
    assert.equal(await store.readTextRange(500_000_000, 500_000_014), 'MIDDLE-MARKER\n',
      'undo restores the middle marker');
    assert.equal(await store.readTextRange(byteLength - 32, byteLength - 17), 'TAIL-MARKER-1GB',
      'undo restores the final marker');
    for (const edit of edits) await editor.redo(edit.offset);
    for (const edit of edits) assert.equal(await store.readTextRange(edit.offset, edit.offset + 1), edit.to,
      'redo reapplies the edit at its document-wide offset');

    const saveProgress = { calls: 0, writtenBytes: 0, totalBytes: byteLength, samples: [] };
    const saveStarted = performance.now();
    const saved = await store.saveRevision({
      async beginSave({ documentId, bom, lineEnding }) {
        return sessions.beginSave(owner, documentId, { bom, lineEnding });
      },
      async writeSaveChunk(saveId, sequence, bytes) {
        return sessions.writeSaveChunk(owner, saveId, sequence, bytes);
      },
      async commitSave(saveId, { chunkCount, writtenBytes }) {
        return sessions.commitSave(owner, saveId, { chunkCount, writtenBytes });
      },
      async cancelSave(saveId) { return sessions.cancelSave(owner, saveId); },
    }, {
      documentId: 'real-gigabyte-test',
      chunkChars: 4 * 1024 * 1024,
      onProgress(value) {
        saveProgress.calls += 1;
        saveProgress.writtenBytes = value.writtenBytes;
        saveProgress.samples.push(value.writtenBytes);
      },
    });
    const saveElapsedMs = performance.now() - saveStarted;
    assert.equal(saved.result.status, 'saved', 'Electron streamed save atomically replaces the 1 GB file');
    assert.equal(saved.result.fileSession.byteLength, byteLength);
    assert.equal(saved.writtenBytes, byteLength, 'the save writes every encoded byte');
    assert.equal(saveProgress.writtenBytes, byteLength, 'save progress reaches the exact byte length');
    assert.ok(saveProgress.calls > 0);
    assert.ok(saveProgress.samples.every((value, index) => index === 0 || value >= saveProgress.samples[index - 1]),
      'save progress is monotonic');

    const reopenedStore = OpenDocumentStore.open({
      byteLength: saved.result.fileSession.byteLength,
      chunkBytes: saved.result.fileSession.chunkBytes,
      async readRange(offset) { return sessions.read(owner, saved.result.fileSession.id, offset); },
    }, { cacheBytes: 8 * 1024 * 1024, maxMaterializedChars: 4 * 1024 * 1024 });
    await reopenedStore.ready;
    assert.equal(reopenedStore.length, byteLength, 'the replaced physical file reopens at its exact 1 GB+ length');
    assert.equal(await reopenedStore.readTextRange(0, 8), '> Start\n', 'the saved first edit survives reopen');
    assert.equal(await reopenedStore.readTextRange(500_000_000, 500_000_014), 'mIDDLE-MARKER\n',
      'the saved middle edit survives reopen');
    assert.equal(await reopenedStore.readTextRange(byteLength - 32, byteLength - 17), 'tAIL-MARKER-1GB',
      'the saved final edit survives reopen');
    await editor.rebind(reopenedStore);
    await store.dispose();
    store = reopenedStore;
    const memory = process.memoryUsage();
    console.log(JSON.stringify({
      byteLength,
      indexedLength: store.length,
      indexElapsedMs: Math.round(elapsedMs),
      progressCallbacks: progress.calls,
      boundedEditWindowChars: editor.text.length,
      historySteps: edits.length,
      savedBytes: saved.writtenBytes,
      saveElapsedMs: Math.round(saveElapsedMs),
      saveChunks: saved.chunkCount,
      saveProgressCallbacks: saveProgress.calls,
      heapUsedMiB: Math.round(memory.heapUsed / 1024 / 1024),
      rssMiB: Math.round(memory.rss / 1024 / 1024),
    }));
  } finally {
    editor = null;
    if (store) await store.dispose();
    if (handle) await handle.close();
    await sessions.close(owner);
    await fs.rm(directory, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
