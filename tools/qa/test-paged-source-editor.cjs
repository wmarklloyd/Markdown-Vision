'use strict';

const assert = require('node:assert/strict');
const { OpenDocumentStore } = require('../../src/web/open-document-store.js');
const { PagedSourceEditor, MAX_WINDOW_CHARS } = require('../../src/web/paged-source-editor.js');

function sourceSession(text, chunkBytes = 4096) {
  const bytes = new TextEncoder().encode(text);
  return {
    byteLength: bytes.length,
    chunkBytes,
    async readRange(offset) { return bytes.slice(offset, offset + chunkBytes); },
  };
}

async function wholeText(store) {
  const parts = [];
  for await (const part of store.iterateTextRanges({ chunkChars: 4096 })) parts.push(part);
  return parts.join('');
}

async function main() {
  const prefix = 'a'.repeat(511);
  const middle = 'b'.repeat(1022);
  const source = `${prefix}\u{1F600}${middle}\u{1F642}${'z'.repeat(20_000)}`;
  const store = OpenDocumentStore.open(sourceSession(source), { pageBytes: 4096, cacheBytes: 32 * 1024 });
  await store.ready;
  const editor = new PagedSourceEditor(store, { windowChars: 1024 });
  const window = await editor.open(1024);
  assert.equal(window.start, 511, 'window start backs up when it would split a surrogate pair');
  assert.equal(window.text.slice(0, 2), '\u{1F600}');
  assert.equal(window.text.slice(-2), '\u{1F642}', 'window end widens to keep a final surrogate pair intact');
  assert.ok(window.text.length <= 1026, 'the source editor materializes only its bounded window');
  assert.equal(editor.toDocumentOffset(10), window.start + 10, 'selection positions map to document-wide UTF-16 offsets');

  const selectionSource = `${'s'.repeat(700_000)}\u{1F9ED}${'t'.repeat(700_000)}`;
  const selectionStore = OpenDocumentStore.open(sourceSession(selectionSource), { pageBytes: 4096, cacheBytes: 32 * 1024 });
  await selectionStore.ready;
  const selectionEditor = new PagedSourceEditor(selectionStore);
  const selectionAnchor = 500_000;
  const selectionFocus = 180_000;
  const selectionWindow = await selectionEditor.openSelection(selectionAnchor, selectionFocus, 'backward');
  assert.ok(selectionWindow.text.length > selectionEditor.windowChars,
    'a cross-window selection grows the source window with bounded surrounding context');
  assert.ok(selectionWindow.text.length <= MAX_WINDOW_CHARS + 2,
    'selection expansion remains within the maximum editor window');
  assert.equal(selectionWindow.selectionDirection, 'backward');
  assert.equal(selectionWindow.selectionAnchor, selectionAnchor - selectionWindow.start,
    'the selection anchor remains a document-wide offset across repaging');
  assert.equal(selectionWindow.selectionFocus, selectionFocus - selectionWindow.start,
    'the selection focus remains a document-wide offset across repaging');
  assert.equal(selectionWindow.text.slice(selectionWindow.selectionStart, selectionWindow.selectionEnd),
    selectionSource.slice(selectionFocus, selectionAnchor), 'the expanded window contains the exact selected source');
  let forwardWindow = await selectionEditor.openSelection(600_000, 850_000, 'forward');
  assert.equal(forwardWindow.text.slice(forwardWindow.selectionStart, forwardWindow.selectionEnd),
    selectionSource.slice(600_000, 850_000), 'forward selection retains the exact source across a surrogate pair');
  assert.ok(forwardWindow.text.includes('\u{1F9ED}'), 'the selected context retains a supplementary character intact');
  for (let expansion = 0; expansion < 4; expansion += 1) {
    const focus = forwardWindow.end;
    forwardWindow = await selectionEditor.openSelection(600_000, focus, 'forward');
    assert.equal(forwardWindow.selectionDirection, 'forward', 'multi-window expansion preserves forward direction');
    assert.equal(forwardWindow.text.slice(forwardWindow.selectionStart, forwardWindow.selectionEnd),
      selectionSource.slice(600_000, focus), 'multi-window expansion preserves the exact selected source');
    assert.ok(forwardWindow.text.length <= MAX_WINDOW_CHARS + 2,
      'forward multi-window selection remains within the declared editor cap');
  }
  assert.ok(forwardWindow.text.length > selectionEditor.windowChars * 1.8,
    'forward selection can accumulate context across successive source windows');
  await selectionEditor.openSelection(selectionAnchor, selectionFocus, 'backward');
  selectionEditor.setSelection(selectionAnchor, selectionFocus, 'backward');
  assert.deepEqual([selectionEditor.selectionAnchor, selectionEditor.selectionFocus, selectionEditor.selectionDirection],
    [selectionAnchor, selectionFocus, 'backward'], 'the editor retains document-wide anchor, focus, and direction');
  const oldSelectionWindow = selectionEditor.text;
  await assert.rejects(selectionEditor.openSelection(0, MAX_WINDOW_CHARS + 1),
    /cannot exceed/, 'the editor rejects a selection larger than its explicit memory cap');
  assert.equal(selectionEditor.text, oldSelectionWindow,
    'a rejected oversized selection leaves the current editing window intact');
  await selectionStore.dispose();

  const once = `${window.text.slice(0, 7)}new\u{1F680}${window.text.slice(7)}`;
  const twice = `${once.slice(0, 12)}?${once.slice(12)}`;
  const firstInput = editor.applyInput(once);
  const secondInput = editor.applyInput(twice);
  await Promise.all([firstInput, secondInput]);
  assert.equal(editor.text, twice, 'rapid input snapshots serialize against the latest store revision');
  assert.equal(await store.readTextRange(window.start, window.start + twice.length), twice,
    'window edits patch only their document range and preserve Unicode');
  assert.equal(store.length, source.length + (twice.length - window.text.length));
  assert.equal(editor.canUndo, true);
  const expectedOnce = source.slice(0, window.start) + once + source.slice(window.end);
  await editor.undo(window.start + 12);
  assert.equal(await wholeText(store), expectedOnce, 'undo restores the previous source revision');
  await editor.undo(window.start + 12);
  assert.equal(await wholeText(store), source, 'undo can traverse rapid edits');
  await editor.redo(window.start + 12);
  assert.equal(await wholeText(store), expectedOnce, 'redo restores an undone revision');
  await editor.redo(window.start + 12);
  assert.equal(await wholeText(store), source.slice(0, window.start) + twice + source.slice(window.end));
  assert.equal(editor.canRedo, false);

  const laterWindow = await editor.open(12_000);
  assert.equal(laterWindow.start, 11_488, 'the editor can repage around a document-wide caret');
  assert.equal(laterWindow.text, await store.readTextRange(laterWindow.start, laterWindow.end),
    'reopening a source window reads the latest edited revision');
  const laterText = `${laterWindow.text.slice(0, 3)}!${laterWindow.text.slice(3)}`;
  await editor.applyInput(laterText, { historyGroup: 'typing', historyStart: laterWindow.start + 3,
    historyCaret: laterWindow.start + 4 });
  const laterTextTwice = `${laterText.slice(0, 4)}?${laterText.slice(4)}`;
  await editor.applyInput(laterTextTwice, { historyGroup: 'typing', historyStart: laterWindow.start + 4,
    historyCaret: laterWindow.start + 5 });

  const savedBytes = [];
  const host = {
    async beginSave() { return { status: 'ready', saveId: 'paged-test' }; },
    async writeSaveChunk(saveId, sequence, bytes) {
      assert.equal(saveId, 'paged-test');
      assert.equal(sequence, savedBytes.length);
      savedBytes.push(bytes.slice());
      return true;
    },
    async commitSave(saveId) { return { status: 'saved', saveId }; },
    async cancelSave() { throw new Error('unexpected cancellation'); },
  };
  const saved = await editor.store.saveRevision(host, { documentId: 'paged-document', chunkChars: 2048 });
  assert.equal(saved.result.status, 'saved');
  const byteLength = savedBytes.reduce((total, chunk) => total + chunk.length, 0);
  const output = new Uint8Array(byteLength);
  let outputOffset = 0;
  for (const chunk of savedBytes) { output.set(chunk, outputOffset); outputOffset += chunk.length; }
  const savedText = new TextDecoder().decode(output);
  assert.equal(savedText, await wholeText(editor.store), 'streamed Save serializes the entire edited revision');
  let savedStore = OpenDocumentStore.open(sourceSession(savedText), { pageBytes: 4096, cacheBytes: 32 * 1024 });
  await savedStore.ready;
  await editor.rebind(savedStore);
  assert.equal(editor.text, await savedStore.readTextRange(editor.start, editor.end),
    'Save rebinding verifies the active window against the reopened file');
  assert.equal(editor.canUndo, true, 'Save rebinding preserves bounded reversible edit history');
  const replaceSavedRange = savedStore.replaceRange.bind(savedStore);
  let portableUndoCalls = 0;
  savedStore.replaceRange = (...args) => {
    portableUndoCalls += 1;
    if (portableUndoCalls === 2) return Promise.reject(new Error('injected portable undo failure'));
    return replaceSavedRange(...args);
  };
  await assert.rejects(editor.undo(laterWindow.start + 3), /injected portable undo failure/,
    'a failed multi-patch undo reports the store failure');
  assert.equal(await wholeText(savedStore), savedText,
    'a failed multi-patch undo rolls back any earlier patch and leaves the saved text intact');
  assert.equal(editor.canUndo, true, 'a failed portable undo retains its history entry for retry');
  savedStore.replaceRange = replaceSavedRange;
  const afterSavedUndo = savedText.slice(0, laterWindow.start + 3) + savedText.slice(laterWindow.start + 5);
  await editor.undo(laterWindow.start + 3);
  assert.equal(await wholeText(savedStore), afterSavedUndo,
    'undo after Save reverses the latest edit against the fresh backing store');
  assert.equal(editor.canRedo, true, 'undo after Save retains a redo operation');
  savedBytes.length = 0;
  const saveWhileUndone = await editor.store.saveRevision(host, { documentId: 'paged-document', chunkChars: 2048 });
  assert.equal(saveWhileUndone.result.status, 'saved', 'a document can be saved while its undo is active');
  const undoneByteLength = savedBytes.reduce((total, chunk) => total + chunk.length, 0);
  const undoneBytes = new Uint8Array(undoneByteLength);
  outputOffset = 0;
  for (const chunk of savedBytes) { undoneBytes.set(chunk, outputOffset); outputOffset += chunk.length; }
  const savedAfterUndoText = new TextDecoder().decode(undoneBytes);
  assert.equal(savedAfterUndoText, afterSavedUndo, 'Save records the currently undone text as its new baseline');
  const savedAfterUndoStore = OpenDocumentStore.open(sourceSession(savedAfterUndoText), {
    pageBytes: 4096, cacheBytes: 32 * 1024,
  });
  await savedAfterUndoStore.ready;
  await editor.rebind(savedAfterUndoStore);
  await savedStore.dispose();
  savedStore = savedAfterUndoStore;
  assert.equal(editor.canRedo, true, 'Save/rebind while undone preserves the redo branch');
  await editor.redo(laterWindow.start + 3);
  assert.equal(await wholeText(savedStore), savedText,
    'redo after a Save made while undone restores the edit on the newest backing session');
  await editor.applyInput(`${editor.text.slice(0, 2)}?${editor.text.slice(2)}`);
  assert.equal(await savedStore.readTextRange(editor.start, editor.end), editor.text,
    'editing continues against the fresh backing session after Save');

  await savedStore.replaceRange(0, 0, 'external');
  await assert.rejects(editor.applyInput(`${editor.text}!`), /changed outside this editing window/,
    'an independently changed revision fails closed instead of applying stale offsets');
  await savedStore.dispose();
  await store.dispose();

  const typingStore = OpenDocumentStore.open(sourceSession('text'), { pageBytes: 4096, cacheBytes: 8192 });
  await typingStore.ready;
  const typingEditor = new PagedSourceEditor(typingStore, { windowChars: 1024 });
  await typingEditor.open(4);
  await typingEditor.applyInput('text1', { historyGroup: 'typing', historyStart: 4, historyCaret: 5 });
  await typingEditor.applyInput('text12', { historyGroup: 'typing', historyStart: 5, historyCaret: 6 });
  assert.equal(typingEditor.undoStack.length, 1, 'adjacent typing coalesces into one bounded undo step');
  await typingEditor.undo(6);
  assert.equal(await wholeText(typingStore), 'text');
  await typingEditor.redo(4);
  assert.equal(await wholeText(typingStore), 'text12');
  await typingStore.dispose();

  const budgetStore = OpenDocumentStore.open(sourceSession('a'), {
    pageBytes: 4096, cacheBytes: 8192, maxRetainedRevisions: 3,
  });
  await budgetStore.ready;
  const budgetEditor = new PagedSourceEditor(budgetStore, { windowChars: 1024, historyBytes: 2 });
  await budgetEditor.open(1);
  await budgetEditor.applyInput('a1');
  await budgetEditor.applyInput('a12');
  assert.equal(budgetStore.roots.has(0), false, 'history byte eviction releases the oldest revision root');
  await budgetEditor.undo(3);
  assert.equal(await wholeText(budgetStore), 'a1');
  assert.equal(budgetEditor.canUndo, false, 'undo stops at the retained history budget');
  await budgetStore.dispose();

  const repageSource = `${'p'.repeat(20_000)}TARGET${'q'.repeat(20_000)}`;
  const repageStore = OpenDocumentStore.open(sourceSession(repageSource), {
    pageBytes: 4096, cacheBytes: 16 * 1024, maxRetainedRevisions: 8,
  });
  await repageStore.ready;
  const repageEditor = new PagedSourceEditor(repageStore, { windowChars: 1024 });
  const editWindow = await repageEditor.open(20_003);
  const insertedAt = editWindow.start + 3;
  const edited = `${editWindow.text.slice(0, 3)}!${editWindow.text.slice(3)}`;
  await repageEditor.applyInput(edited);
  await repageEditor.open(39_000);
  assert.equal(repageEditor.canUndo, true, 'repage preserves the available document history');
  await repageEditor.undo(39_000);
  assert.equal(await wholeText(repageStore), repageSource,
    'undo after repaging restores the exact prior whole-document revision');
  assert.ok(repageEditor.start <= 39_000 && repageEditor.end >= 39_000,
    'undo reopens a bounded editing window around the requested global caret');
  await repageEditor.redo(insertedAt);
  assert.equal(await wholeText(repageStore), repageSource.slice(0, insertedAt) + '!'
    + repageSource.slice(insertedAt), 'redo after repaging restores the edit');

  await repageEditor.undo(insertedAt);
  const freshWindow = await repageEditor.open(20_000);
  const freshInsertedAt = freshWindow.start + 1;
  await repageEditor.applyInput(`${freshWindow.text.slice(0, 1)}x${freshWindow.text.slice(1)}`);
  assert.equal(repageEditor.canRedo, false, 'a new edit after undo invalidates the old redo branch');
  assert.equal(await wholeText(repageStore), repageSource.slice(0, freshInsertedAt) + 'x'
    + repageSource.slice(freshInsertedAt), 'the new edit is based on the undone document revision');
  await repageStore.dispose();

  const raceSource = 'r'.repeat(30_000);
  const raceStore = OpenDocumentStore.open(sourceSession(raceSource), { pageBytes: 4096, cacheBytes: 16 * 1024 });
  await raceStore.ready;
  const readTextRange = raceStore.readTextRange.bind(raceStore);
  let releaseOldRead;
  let markOldReadStarted;
  const oldReadStarted = new Promise((resolve) => { markOldReadStarted = resolve; });
  const oldReadGate = new Promise((resolve) => { releaseOldRead = resolve; });
  raceStore.readTextRange = async (start, end, options) => {
    if (start === 487) {
      markOldReadStarted();
      await oldReadGate;
    }
    return readTextRange(start, end, options);
  };
  const raceEditor = new PagedSourceEditor(raceStore, { windowChars: 1024 });
  const supersededOpen = raceEditor.open(1000);
  await oldReadStarted;
  const newestWindow = await raceEditor.open(20_000);
  assert.equal(newestWindow.start, 19_488, 'the newer range request opens its requested window');
  releaseOldRead();
  await assert.rejects(supersededOpen, /superseded/,
    'a late range reply from an older request is discarded');
  assert.equal(raceEditor.start, newestWindow.start,
    'a late older request cannot replace the editor model after a newer window loads');
  assert.equal(raceEditor.text, newestWindow.text);
  let releaseChangedRead;
  let markChangedReadStarted;
  const changedReadStarted = new Promise((resolve) => { markChangedReadStarted = resolve; });
  const changedReadGate = new Promise((resolve) => { releaseChangedRead = resolve; });
  raceStore.readTextRange = async (start, end, options) => {
    if (start === 487) {
      markChangedReadStarted();
      await changedReadGate;
    }
    return readTextRange(start, end, options);
  };
  const changedDuringOpen = raceEditor.open(1000);
  await changedReadStarted;
  await raceStore.replaceRange(100, 101, 's', { baseRevision: raceStore.revision });
  releaseChangedRead();
  await assert.rejects(changedDuringOpen, /changed while loading/,
    'a range reply from an older document revision is discarded');
  assert.equal(raceEditor.start, newestWindow.start,
    'a document revision change during range loading leaves the prior editor window intact');
  const reboundText = raceSource.slice(0, 100) + 's' + raceSource.slice(101);
  const reboundStore = OpenDocumentStore.open(sourceSession(reboundText), { pageBytes: 4096, cacheBytes: 16 * 1024 });
  await reboundStore.ready;
  let releaseRebindRead;
  let markRebindReadStarted;
  const rebindReadStarted = new Promise((resolve) => { markRebindReadStarted = resolve; });
  const rebindReadGate = new Promise((resolve) => { releaseRebindRead = resolve; });
  raceStore.readTextRange = async (start, end, options) => {
    if (start === 487) {
      markRebindReadStarted();
      await rebindReadGate;
    }
    return readTextRange(start, end, options);
  };
  const beforeRebind = raceEditor.open(1000);
  await rebindReadStarted;
  await raceEditor.rebind(reboundStore);
  releaseRebindRead();
  await assert.rejects(beforeRebind, /superseded/,
    'rebinding invalidates an outstanding range request against the old read session');
  assert.equal(raceEditor.store, reboundStore, 'the fresh store remains active after an old read resolves late');
  assert.equal(raceEditor.start, newestWindow.start, 'the old read cannot replace the rebound editor window');
  await raceStore.dispose();
  await reboundStore.dispose();

  process.stdout.write('Paged source editor checks passed.\n');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
