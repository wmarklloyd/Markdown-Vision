'use strict';

const assert = require('node:assert/strict');
const { OpenDocumentStore, DocumentContextProbe } = require('../../src/web/open-document-store.js');
const { PagedSourceEditor, MAX_WINDOW_CHARS } = require('../../src/web/paged-source-editor.js');
const { MarkdownContextIndex } = require('../../src/web/markdown-context-index.js');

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

// An edit is stored in the window it was made in, or not at all. The text of
// two windows can be the same, so that is not what tells them apart.
async function checkEditsKeepTheirWindow() {
  const text = 'same words here\n'.repeat(1024);
  const open = async () => {
    const store = OpenDocumentStore.open(sourceSession(text));
    await store.ready;
    return { store, editor: new PagedSourceEditor(store, { windowChars: 1024 }) };
  };
  const stale = (start, end, inserted) => (error) => {
    assert.equal(error.name, 'StaleEditError');
    assert.deepEqual([error.edit.start, error.edit.end, error.edit.text], [start, end, inserted]);
    return true;
  };
  {
    const { store, editor } = await open();
    const first = await editor.open(0);
    const second = await editor.open(8192);
    assert.equal(first.text, second.text);
    assert.notEqual(first.start, second.start);
    assert.notEqual(first.loaded, second.loaded);
    await assert.rejects(editor.applyInput('X' + first.text, { loaded: first.loaded }), stale(0, 0, 'X'));
    assert.equal(await wholeText(store), text, 'a stale edit changes nothing');
    assert.equal(editor.canUndo, false);
    await editor.applyInput('X' + second.text, { loaded: second.loaded });
    await editor.applyInput('XY' + second.text, { loaded: second.loaded });
    assert.equal(await wholeText(store), text.slice(0, second.start) + 'XY' + text.slice(second.start));
    await editor.dispose();
  }
  {
    // Undo goes to another part; what was typed before that was shown was
    // typed in this one. It may come with the window it was typed in or not.
    for (const named of [true, false]) {
      const { store, editor } = await open();
      const first = await editor.open(0);
      await editor.applyInput('J' + first.text, { loaded: first.loaded });
      const last = await editor.open(store.length);
      const undone = editor.undo(store.length);
      const typed = editor.applyInput(last.text + 'x', named ? { loaded: last.loaded } : {});
      const [state] = await Promise.all([undone, assert.rejects(typed, stale(text.length + 1, text.length + 1, 'x'))]);
      assert.equal(state.start, 0);
      assert.equal(await wholeText(store), text, 'typing right after Undo overwrites nothing');
      await editor.dispose();
    }
  }
  {
    const { store, editor } = await open();
    const { revision, loaded, text: shown } = await editor.open(0);
    await editor.applyInput('J' + shown, { loaded });
    await assert.rejects(editor.replaceSourceRange(0, 4, 'Z', { baseRevision: revision }), { name: 'StaleEditError' });
    assert.equal(await wholeText(store), 'J' + text, 'a range of an earlier document changes nothing');
    await editor.replaceSourceRange(0, 5, 'Z', { baseRevision: editor.revision });
    assert.equal(await wholeText(store), 'Z' + text.slice(4));
    await editor.dispose();
  }
}

async function main() {
  await checkEditsKeepTheirWindow();
  {
    const store = OpenDocumentStore.open(sourceSession('alpha'));
    await store.ready;
    const retain = store.retainRevision.bind(store);
    let rejectLease = false;
    let rejectCheckout = false;
    const retainRemotely = async revision => {
      await Promise.resolve();
      if (rejectLease) throw new Error('owner unavailable');
      return retain(revision);
    };
    const remoteStore = new Proxy(store, {
      get(target, property) {
        if (property === 'retainRevision') return retainRemotely;
        if (property === 'checkoutRevision') return async revision => {
          if (rejectCheckout) throw new Error('owner disconnected');
          return target.checkoutRevision(revision);
        };
        const value = target[property];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const editor = new PagedSourceEditor(remoteStore);
    await editor.open(0);
    await editor.applyInput('alpha beta');
    rejectLease = true;
    await assert.rejects(editor.undo(0), /owner unavailable/);
    assert.equal(editor.canUndo, true, 'a failed remote lease must leave undo available');
    assert.equal(await wholeText(store), 'alpha beta');
    rejectLease = false;
    rejectCheckout = true;
    await assert.rejects(editor.undo(0), /owner disconnected/);
    assert.equal(editor.canUndo, true, 'a failed remote checkout must leave undo available');
    rejectCheckout = false;
    await editor.undo(0);
    assert.equal(await wholeText(store), 'alpha');
    await editor.redo(0);
    assert.equal(await wholeText(store), 'alpha beta');
    await editor.dispose();
    await store.dispose();
  }
  {
    const text = 'First plain paragraph\nwith ordinary words\n\nLater prose';
    const store = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await store.ready;
    const context = new MarkdownContextIndex(store, store.revision);
    context.addPage(0, text.length);
    context.markComplete();
    let recorded;
    const editor = new PagedSourceEditor(store, {
      getFormattingContext: (start, end, revision) => context.query(start, end, revision),
      getEditContext: (start, end, revision) => context.query(start, end, revision, { dependenciesOnly: true }),
      onEdit: (edit) => { recorded = edit; context.recordEdit(edit); },
    });
    await editor.open(0);
    const at = text.indexOf('ordinary');
    await editor.applyInput(text.slice(0, at) + '\n' + text.slice(at));
    assert.equal(recorded.structural, false, 'a verified isolated plain paragraph can add a line without a global rebuild');
    assert.equal(context.query(store.length - 5, store.length).safe, true,
      'the later context remains available after a proven plain-paragraph edit');
    await store.dispose();
  }
  {
    const text = 'Καλημέρα κόσμε\n日本語の文章です\n\nLater prose';
    const store = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await store.ready;
    const context = new MarkdownContextIndex(store, store.revision);
    context.addPage(0, text.length);
    context.markComplete();
    let recorded;
    const editor = new PagedSourceEditor(store, {
      getFormattingContext: (start, end, revision) => context.query(start, end, revision),
      onEdit: (edit) => { recorded = edit; context.recordEdit(edit); },
    });
    await editor.open(0);
    const at = text.indexOf('κόσμε');
    await editor.applyInput(text.slice(0, at) + '\n' + text.slice(at));
    assert.equal(recorded.structural, false, 'verified plain prose in multiple scripts can use the same proof');
    await store.dispose();
  }
  {
    const text = 'Visit example\ncom for details\n\nLater prose';
    const store = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await store.ready;
    const context = new MarkdownContextIndex(store, store.revision);
    context.addPage(0, text.length);
    context.markComplete();
    let recorded;
    const editor = new PagedSourceEditor(store, {
      getFormattingContext: (start, end, revision) => context.query(start, end, revision),
      onEdit: (edit) => { recorded = edit; context.recordEdit(edit); },
    });
    await editor.open(0);
    const at = text.indexOf('\n');
    await editor.applyInput(text.slice(0, at) + '.' + text.slice(at + 1));
    assert.equal(recorded.global, true, 'a join that can create an automatic link is not treated as plain prose');
    await store.dispose();
  }
  {
    const text = '```\nplain code line\n\nmore code\n```\n';
    const store = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await store.ready;
    const context = new MarkdownContextIndex(store, store.revision);
    context.addPage(0, text.length, [{ start: 0, end: text.length, kind: 'code' }]);
    context.markComplete();
    let recorded;
    const editor = new PagedSourceEditor(store, {
      getFormattingContext: (start, end, revision) => context.query(start, end, revision),
      onEdit: (edit) => { recorded = edit; context.recordEdit(edit); },
    });
    await editor.open(0);
    const at = text.indexOf('code line');
    await editor.applyInput(text.slice(0, at) + '\n' + text.slice(at));
    assert.equal(recorded.global, true, 'plain-looking text inside a code block does not use the prose proof');
    await store.dispose();
  }
  {
    const text = '[existing]: /existing\n\n[Before][long label]\n\nlong\nlabel]: /created\n';
    const store = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await store.ready;
    const context = new MarkdownContextIndex(store, store.revision);
    context.addPage(0, text.length);
    context.markComplete();
    const editor = new PagedSourceEditor(store, {
      getEditContext: (start, end, revision) => context.query(start, end, revision, { dependenciesOnly: true }),
      probeDocumentContext: (value) => new DocumentContextProbe().append(value),
      onEdit: (edit) => context.recordEdit(edit),
    });
    await editor.open(0);
    const position = text.indexOf('long\nlabel]');
    await editor.applyInput(text.slice(0, position) + '[' + text.slice(position));
    assert.equal(context.query(25, 30).reason, 'global-syntax-edit',
      'inserting the first opening bracket of a multiline definition invalidates earlier references');
    await store.dispose();
  }
  {
    const text = '[Earlier][target]\n\n<script>\nbody\n</script>\n\n[target]: /destination\n';
    const store = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await store.ready;
    const htmlStart = text.indexOf('<script>');
    const htmlEnd = text.indexOf('</script>') + '</script>'.length;
    const context = new MarkdownContextIndex(store, store.revision);
    context.addPage(0, text.length, [{ start: htmlStart, end: htmlEnd, kind: 'html-block-dependency' }]);
    context.markComplete();
    const editor = new PagedSourceEditor(store, {
      getEditContext: (start, end, revision) => context.query(start, end, revision, { dependenciesOnly: true }),
      onEdit: (edit) => context.recordEdit(edit),
    });
    await editor.open(0);
    const changed = text.indexOf('</script>') + 5;
    await editor.applyInput(text.slice(0, changed) + 'x' + text.slice(changed + 1));
    assert.equal(context.query(1, 5).reason, 'global-syntax-edit',
      'changing an HTML block terminator invalidates definitions that may now be swallowed');
    await store.dispose();
  }
  {
    const text = '[existing]: /existing\n\n[Before][long label]\n\nx[long\nlabel]: /created\n';
    const store = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await store.ready;
    assert.equal(store.needsDocumentContext, true);
    const candidateStart = text.indexOf('x[long');
    const context = new MarkdownContextIndex(store, store.revision);
    context.addPage(0, text.length, [{ start: candidateStart, end: text.length, kind: 'potential-reference-definition' }]);
    context.markComplete();
    const editor = new PagedSourceEditor(store, {
      getEditContext: (start, end, revision) => context.query(start, end, revision, { dependenciesOnly: true }),
      probeDocumentContext: (value) => new DocumentContextProbe().append(value),
      onEdit: (edit) => context.recordEdit(edit),
    });
    await editor.open(0);
    await editor.applyInput(text.slice(0, candidateStart) + text.slice(candidateStart + 1));
    assert.equal(context.query(25, 30).reason, 'global-syntax-edit',
      'creating another multiline definition invalidates earlier references even when context was already enabled');
    await store.dispose();
  }
  {
    const text = 'Ordinary prose with [an inline link](https://example.test) stays editable.\n';
    const store = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await store.ready;
    const context = new MarkdownContextIndex(store, store.revision);
    context.addPage(0, text.length, [{ start: 0, end: text.length, kind: 'potential-reference-definition' }]);
    context.markComplete();
    const editor = new PagedSourceEditor(store, {
      getEditContext: (start, end, revision) => context.query(start, end, revision, { dependenciesOnly: true }),
      probeDocumentContext: (value) => new DocumentContextProbe().append(value),
      onEdit: (edit) => context.recordEdit(edit),
    });
    await editor.open(0);
    await editor.applyInput(text.replace('Ordinary', 'Ordinaryx'));
    assert.equal(context.query(1, 5).safe, true,
      'ordinary typing near an inline link does not force a document-wide rebuild');
    await store.dispose();
  }
  {
    const text = '[early][multi line label]\n\n[multi\nline\nlabel]: /target\n';
    const definitionStore = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await definitionStore.ready;
    const definitionStart = text.indexOf('[multi\nline');
    const definitionEnd = text.length;
    const context = new MarkdownContextIndex(definitionStore, definitionStore.revision);
    context.addPage(0, text.length, [{ start: definitionStart, end: definitionEnd, kind: 'reference-definition' }]);
    context.markComplete();
    const definitionEditor = new PagedSourceEditor(definitionStore, {
      getEditContext: (start, end, revision) => context.query(start, end, revision),
      onEdit: (edit) => context.recordEdit(edit),
    });
    await definitionEditor.open(0);
    const position = text.indexOf('label]:');
    await definitionEditor.applyInput(text.slice(0, position) + 'L' + text.slice(position + 1));
    assert.equal(context.query(0, 5).reason, 'global-syntax-edit',
      'editing a parser-identified multiline definition invalidates earlier references');
    await definitionStore.dispose();
  }
  {
    const text = 'Earlier prose.\n\n[^note]: body\n    first line\n    second line\n    continuation text\n';
    const definitionStore = OpenDocumentStore.open(sourceSession(text), { pageBytes: 4096, cacheBytes: 32768 });
    await definitionStore.ready;
    const context = new MarkdownContextIndex(definitionStore, definitionStore.revision);
    context.addPage(0, text.length, [{ start: text.indexOf('[^note]:'), end: text.length, kind: 'footnote-definition' }]);
    context.markComplete();
    const definitionEditor = new PagedSourceEditor(definitionStore, {
      getEditContext: (start, end, revision) => context.query(start, end, revision, { dependenciesOnly: true }),
      onEdit: (edit) => context.recordEdit(edit),
    });
    await definitionEditor.open(0);
    const position = text.indexOf('continuation') + 5;
    await definitionEditor.applyInput(text.slice(0, position) + 'x' + text.slice(position));
    assert.equal(context.query(0, 5).safe, true,
      'ordinary continuation text does not invalidate unrelated document context');
    await definitionStore.dispose();
  }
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
  selectionEditor.setSelection(0, selectionEditor.length, 'forward');
  assert.equal(selectionEditor.selectionAnchor, 0);
  assert.equal(selectionEditor.selectionFocus, selectionEditor.length);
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

  const groupedStore = OpenDocumentStore.open(sourceSession('text'), {
    pageBytes: 4096, cacheBytes: 8192, maxRetainedRevisions: 4,
  });
  await groupedStore.ready;
  const groupedEditor = new PagedSourceEditor(groupedStore, { windowChars: 1024 });
  await groupedEditor.open(4);
  for (let index = 0; index < 20; index++) {
    const start = groupedEditor.text.length;
    await groupedEditor.applyInput(groupedEditor.text + 'x', {
      historyGroup: 'typing', historyStart: start, historyCaret: start + 1,
    });
  }
  assert.equal(groupedEditor.undoStack.length, 1);
  assert.equal(groupedStore.roots.has(0), true, 'a coalesced history entry pins its starting revision');
  await groupedEditor.undo();
  assert.equal(await wholeText(groupedStore), 'text', 'undo survives more edits than the store revision budget');
  await groupedEditor.redo();
  assert.equal(await wholeText(groupedStore), 'text' + 'x'.repeat(20));
  await groupedEditor.dispose();
  assert.equal(groupedStore.pinnedRevisions.size, 0, 'disposing the editor releases history leases');
  await groupedStore.dispose();

  const branchingStore = OpenDocumentStore.open(sourceSession('a'), {
    pageBytes: 4096, cacheBytes: 8192, maxRetainedRevisions: 2,
  });
  await branchingStore.ready;
  const branchingEditor = new PagedSourceEditor(branchingStore, { windowChars: 1024 });
  await branchingEditor.open(0);
  await branchingEditor.applyInput('ab');
  await branchingEditor.undo();
  await branchingEditor.applyInput('ac');
  await branchingEditor.undo();
  assert.equal(await wholeText(branchingStore), 'a',
    'branching after undo retains the previous revision while clearing redo history');
  const pinsBeforeFailure = [...branchingStore.pinnedRevisions];
  const normalReplace = branchingStore.replaceRange.bind(branchingStore);
  branchingStore.replaceRange = async () => { throw new Error('injected edit failure'); };
  await assert.rejects(branchingEditor.applyInput('failed'), /injected edit failure/);
  assert.deepEqual([...branchingStore.pinnedRevisions], pinsBeforeFailure,
    'a failed edit releases its temporary revision lease');
  branchingStore.replaceRange = normalReplace;
  await branchingEditor.dispose();
  await branchingStore.dispose();

  {
  const longSelection = 'start\n' + 'x'.repeat(1024 * 1024) + '\nend';
  const replaceStore = OpenDocumentStore.open(sourceSession(longSelection));
  await replaceStore.ready;
  const replaceEditor = new PagedSourceEditor(replaceStore, { windowChars: 1024 });
  await replaceEditor.open(0);
  await replaceEditor.replaceSourceRange(6, longSelection.length - 4, 'replacement');
  assert.equal(await wholeText(replaceStore), 'start\nreplacement\nend');
  await replaceEditor.undo();
  assert.equal(await wholeText(replaceStore), longSelection);
  const retainedRange = replaceEditor.redoStack.at(-1).replacedRange;
  assert.equal(retainedRange.start, 6);
  assert.equal(retainedRange.end, longSelection.length - 4);
  assert.equal(retainedRange.insertedText, 'replacement');
  assert.equal(retainedRange.revision, 0);
  assert.equal(typeof retainedRange.release, 'function');
  await replaceEditor.redo();
  assert.equal(await wholeText(replaceStore), 'start\nreplacement\nend');
  const replacementRevision = replaceStore.revision;
  const replaceOriginal = replaceStore.replaceRange.bind(replaceStore);
  replaceStore.replaceRange = async () => { throw new Error('replacement failed'); };
  await assert.rejects(replaceEditor.replaceSourceRange(0, 5, 'broken'), /replacement failed/);
  assert.equal(replaceStore.revision, replacementRevision);
  assert.equal(await wholeText(replaceStore), 'start\nreplacement\nend');
  replaceStore.replaceRange = replaceOriginal;
  const retainHistory = replaceEditor._retainHistoryRevision.bind(replaceEditor);
  let retainCalls = 0;
  replaceEditor._retainHistoryRevision = async revision => {
    if (++retainCalls === 2) throw new Error('retention failed');
    return retainHistory(revision);
  };
  await assert.rejects(replaceEditor.replaceSourceRange(0, 5, 'x'.repeat(70000)), /retention failed/);
  assert.equal(replaceStore.revision, replacementRevision);
  assert.equal(await wholeText(replaceStore), 'start\nreplacement\nend');
  replaceEditor._retainHistoryRevision = retainHistory;
  const anotherStore = OpenDocumentStore.open(sourceSession('start\nreplacement\nend'));
  await anotherStore.ready;
  await assert.rejects(replaceEditor.rebind(anotherStore), /revision-based selection history/);
  await anotherStore.dispose();
  await replaceEditor.dispose();
  await replaceStore.dispose();
  const selectionStore = OpenDocumentStore.open(sourceSession(longSelection), { pageBytes: 4096, cacheBytes: 8192 });
  await selectionStore.ready;
  let selectionEdit;
  const selectionEditor = new PagedSourceEditor(selectionStore, { windowChars: 1024, onEdit: edit => { selectionEdit = edit; } });
  await selectionEditor.open(0);
  const selectionEnd = longSelection.length - 4;
  const wrapped = await selectionEditor.wrapSourceRange(6, selectionEnd, '**', '**', { direction: 'backward' });
  assert.equal(wrapped.selectionStart, 8);
  assert.equal(wrapped.selectionEnd, selectionEnd + 2);
  assert.equal(wrapped.direction, 'backward');
  assert.equal(selectionEdit.global, true, 'both changed boundaries invalidate document-wide context conservatively');
  assert.equal(await selectionStore.readTextRange(6, 10), '**xx');
  await selectionEditor.undo();
  assert.equal(await selectionStore.readTextRange(6, 10), 'xxxx');
  await selectionEditor.redo();
  const wrappedText = longSelection.slice(0, 6) + '**' + longSelection.slice(6, selectionEnd) + '**' + longSelection.slice(selectionEnd);
  assert.equal(await wholeText(selectionStore), wrappedText);
  const reboundSelectionStore = OpenDocumentStore.open(sourceSession(wrappedText), { pageBytes: 4096, cacheBytes: 8192 });
  await reboundSelectionStore.ready;
  await selectionEditor.rebind(reboundSelectionStore);
  await selectionEditor.undo();
  assert.equal(await wholeText(reboundSelectionStore), longSelection, 'large selection undo survives save/rebind');
  await selectionEditor.redo();
  assert.equal(await wholeText(reboundSelectionStore), wrappedText, 'large selection redo survives save/rebind');
  await selectionEditor.dispose();
  await selectionStore.dispose();
  await reboundSelectionStore.dispose();
  }

  {
  const unicodeStore = OpenDocumentStore.open(sourceSession('a😀b'));
  await unicodeStore.ready;
  const unicodeEditor = new PagedSourceEditor(unicodeStore, { windowChars: 1024 });
  await unicodeEditor.open(0);
  await assert.rejects(unicodeEditor.wrapSourceRange(2, 3, '**', '**'), /splits a Unicode character/);
  assert.equal(unicodeStore.revision, 0);
  const openWindow = unicodeEditor._open.bind(unicodeEditor);
  unicodeEditor._open = async () => { throw new Error('injected window read failure'); };
  await assert.rejects(unicodeEditor.wrapSourceRange(1, 3, '**', '**'), /injected window read failure/);
  assert.equal(await wholeText(unicodeStore), 'a**😀**b', 'the committed document remains intact after a window failure');
  await assert.rejects(unicodeEditor.applyInput('stale text'), /must be reloaded/);
  unicodeEditor._open = openWindow;
  await unicodeEditor.open(0);
  await unicodeEditor.undo();
  assert.equal(await wholeText(unicodeStore), 'a😀b');
  await unicodeEditor.dispose();
  await unicodeStore.dispose();
  }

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
  assert.ok(repageEditor.start <= insertedAt && repageEditor.end >= insertedAt,
    'undo goes to the text it changed, wherever the caret was');
  await repageEditor.redo(insertedAt);
  assert.equal(await wholeText(repageStore), repageSource.slice(0, insertedAt) + '!'
    + repageSource.slice(insertedAt), 'redo after repaging restores the edit');

  const caretAfter = async (step) => {
    const state = await repageEditor[step](39_000);
    return state.start + state.selectionStart;
  };
  assert.equal(await caretAfter('undo'), insertedAt, 'undo of typing puts the caret where the text was typed');
  assert.equal(await caretAfter('redo'), insertedAt + 1, 'redo puts it after the text that came back');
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

  const formattedSource = 'plain text';
  const formattedStore = OpenDocumentStore.open(sourceSession(formattedSource), { pageBytes: 4096, cacheBytes: 16 * 1024 });
  await formattedStore.ready;
  const contextIndex = new MarkdownContextIndex(formattedStore, formattedStore.revision);
  contextIndex.addPage(0, formattedSource.length);
  contextIndex.markComplete();
  const formattedEditor = new PagedSourceEditor(formattedStore, {
    onEdit: (edit) => contextIndex.recordEdit(edit),
    onCheckout: (revision) => contextIndex.checkout(revision),
  });
  await formattedEditor.open(0);
  await formattedEditor.applyInput('**plain text**', { contextEditOverride: 'safe-inline' });
  assert.equal(contextIndex.query(2, 7, formattedStore.revision).safe, true,
    'a validated formatter-generated strong mark remains known after the edit');
  formattedEditor.undoStack.at(-1).portable = true;
  await formattedEditor.undo(2);
  assert.equal(contextIndex.query(0, 5, formattedStore.revision).safe, true,
    'portable formatter undo restores known prose context');
  await formattedEditor.redo(2);
  assert.equal(contextIndex.query(2, 7, formattedStore.revision).safe, true,
    'portable formatter redo retains the validated safe-inline classification');
  await formattedStore.dispose();

  const headingSource = '# Heading\n\nTail prose remains available for formatting.';
  const headingStore = OpenDocumentStore.open(sourceSession(headingSource),
    { pageBytes: 4096, cacheBytes: 16 * 1024 });
  await headingStore.ready;
  const headingContext = new MarkdownContextIndex(headingStore, headingStore.revision);
  headingContext.addPage(0, headingSource.length);
  headingContext.markComplete();
  const headingEditor = new PagedSourceEditor(headingStore, {
    onEdit: (edit) => headingContext.recordEdit(edit),
    onCheckout: (revision) => headingContext.checkout(revision),
  });
  await headingEditor.open(0);
  const revisedHeadingSource = '## Heading\n\nTail prose remains available for formatting.';
  await headingEditor.applyInput(revisedHeadingSource);
  const tailStart = revisedHeadingSource.indexOf('Tail');
  assert.equal(headingContext.query(2, 5, headingStore.revision).safe, false,
    'the edited heading stays protected from inline formatting');
  assert.equal(headingContext.query(tailStart, tailStart + 4, headingStore.revision).safe, true,
    'formatting in a distant block remains available after the heading edit');
  await headingEditor.undo(0);
  assert.equal(headingContext.query(headingSource.indexOf('Tail'), headingSource.indexOf('Tail') + 4,
    headingStore.revision).safe, true, 'undo restores the original document context');
  await headingEditor.redo(0);
  assert.equal(headingContext.query(tailStart, tailStart + 4, headingStore.revision).safe, true,
    'redo keeps distant formatting available in the same session');
  await headingStore.dispose();

  const escapedLinkSource = '| A | B |\n| --- | --- |\n| target | cell |';
  const escapedLinkStore = OpenDocumentStore.open(sourceSession(escapedLinkSource),
    { pageBytes: 4096, cacheBytes: 16 * 1024 });
  await escapedLinkStore.ready;
  const escapedLinkIndex = new MarkdownContextIndex(escapedLinkStore, escapedLinkStore.revision);
  escapedLinkIndex.addPage(0, escapedLinkSource.length, [
    { start: 0, end: escapedLinkSource.length, kind: 'table' },
  ]);
  escapedLinkIndex.markComplete();
  const escapedLinkEditor = new PagedSourceEditor(escapedLinkStore, {
    onEdit: (edit) => escapedLinkIndex.recordEdit(edit),
    onCheckout: (revision) => escapedLinkIndex.checkout(revision),
  });
  await escapedLinkEditor.open(0);
  const escapedLinkText = escapedLinkSource.replace('target', '[la\\|bel](https://example.test/a%7Cb)');
  await escapedLinkEditor.applyInput(escapedLinkText);
  const escapedLabelStart = escapedLinkText.indexOf('la\\|bel');
  assert.deepEqual(escapedLinkIndex.query(escapedLabelStart, escapedLabelStart + 7, escapedLinkStore.revision),
    { safe: false, kind: 'unknown', reason: 'local-syntax-edit' },
    'escaped table-link delimiters preserve table structure while marking the post-edit link range uncertain');
  await escapedLinkStore.dispose();

  // Text typed while another window loads stays in the window it was typed in.
  const typedSource = Array.from({ length: 3000 }, (_, index) => `line ${index}\n`).join('');
  const typedStore = OpenDocumentStore.open(sourceSession(typedSource), { pageBytes: 4096, cacheBytes: 16 * 1024 });
  await typedStore.ready;
  const typedEditor = new PagedSourceEditor(typedStore, { windowChars: 4096 });
  const typedWindow = await typedEditor.open(12_000);
  const readTyped = typedStore.readTextRange;
  let readStarted;
  let finishRead;
  const readBegan = new Promise((resolve) => { readStarted = resolve; });
  const held = new Promise((resolve) => { finishRead = resolve; });
  typedStore.readTextRange = async function (...args) {
    const text = await readTyped.apply(this, args);
    readStarted();
    await held;
    return text;
  };
  const loading = assert.rejects(typedEditor.open(typedWindow.start), /superseded/);
  await readBegan;
  typedStore.readTextRange = readTyped;
  const applied = typedEditor.applyInput(`typed${typedWindow.text}`);
  finishRead();
  await Promise.all([loading, applied]);
  assert.equal(typedEditor.start, typedWindow.start);
  assert.equal(await typedStore.readTextRange(0, typedStore.length, { maxChars: typedStore.length }),
    `${typedSource.slice(0, typedWindow.start)}typed${typedSource.slice(typedWindow.start)}`);

  // A window its caller no longer wants when it has loaded is not taken:
  // the text box still shows the last one, and input is compared with it.
  const beforeDropped = await typedStore.readTextRange(0, typedStore.length, { maxChars: typedStore.length });
  const shown = await typedEditor.open(0);
  await assert.rejects(typedEditor.open(typedStore.length, { isCurrent: () => false }), /superseded/);
  await assert.rejects(typedEditor.openSelection(typedStore.length - 5, typedStore.length, 'forward', { isCurrent: () => false }), /superseded/);
  assert.deepEqual([typedEditor.start, typedEditor.text === shown.text], [shown.start, true], 'the window stays');
  await typedEditor.applyInput(`kept${shown.text}`);
  assert.equal(await typedStore.readTextRange(0, typedStore.length, { maxChars: typedStore.length }), `kept${beforeDropped}`,
    'input after a dropped window changes only what was typed');
  assert.ok((await typedEditor.open(typedStore.length, { isCurrent: () => true })).start > 0, 'a wanted window is taken');
  // Pasted line endings become the document's, or saving would double them.
  const pasted = await typedEditor.replaceSourceRange(0, typedStore.length, 'one\r\ntwo\rthree');
  assert.equal(pasted.window.text, 'one\ntwo\nthree');
  assert.equal(pasted.window.selectionEnd, pasted.window.text.length, 'the caret is after the pasted text');
  assert.equal(await typedStore.readTextRange(0, typedStore.length, { maxChars: 100 }), 'one\ntwo\nthree');
  await typedStore.dispose();

  process.stdout.write('Paged source editor checks passed.\n');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
