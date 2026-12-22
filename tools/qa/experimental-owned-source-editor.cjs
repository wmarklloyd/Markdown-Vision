'use strict';

// Experimental ownership adapter: the existing editor model, its bounded
// window and undo stacks live alongside the durable document session.
// Editor history is not yet journaled across an owner-process restart.
const { PagedSourceEditor } = require('../../src/web/paged-source-editor.js');

function createOwnedSourceEditor(session, options = {}) {
  const source = session.store;
  const adapter = {
    get revision() { return source.revision; },
    get length() { return source.length; },
    get needsDocumentContext() { return source.needsDocumentContext; },
    get maxRetainedRevisions() { return source.maxRetainedRevisions; },
    ready: source.ready,
    retainRevision: revision => source.retainRevision(revision),
    readTextRange: (start, end, readOptions) => source.readTextRange(start, end, readOptions),
    replaceRange: (start, end, text, editOptions) => session.edit(start, end, text, editOptions?.baseRevision),
    checkoutRevision: revision => session.checkoutRevision(revision, source.revision),
    // The source tree's bounded revision retention supplies the editor's
    // history here. Persistent editor leases and grouped-history recovery
    // need a protocol of their own before this is integrated into the app.
    releaseRevision() {},
  };
  const editor = new PagedSourceEditor(adapter, options);
  return {
    open: offset => editor.open(offset),
    applyInput: (text, inputOptions) => editor.applyInput(text, inputOptions),
    undo: offset => editor.undo(offset),
    redo: offset => editor.redo(offset),
    drain: () => editor.drain(),
    state: () => ({ revision: editor.revision, text: editor.text, start: editor.start, end: editor.end,
      length: editor.length, canUndo: editor.canUndo, canRedo: editor.canRedo,
      selectionAnchor: editor.selectionAnchor, selectionFocus: editor.selectionFocus,
      selectionDirection: editor.selectionDirection }),
  };
}

module.exports = { createOwnedSourceEditor };
