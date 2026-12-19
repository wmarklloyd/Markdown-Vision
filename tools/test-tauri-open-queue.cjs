const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function main() {
  const appSource = fs.readFileSync('src/web/app.js', 'utf8');
  assert.match(appSource, /onFirstBatch\?\.\(\);/, 'the renderer releases a large open at its first batch');
  assert.match(appSource, /onFirstBatch:\s*\(\)\s*=>\s*operation\?\.releaseForBackground\(\)/,
    'an open without a text preview hands its queue slot to the first rendered batch');
  const pending = [];
  const opened = [];
  let saving = false;
  let dirty = false;
  let accept = false;
  const errors = [];
  const confirmActions = [];
  const confirmLabels = [];
  const errorDialogs = [];
  const closeCommands = [];
  const closedSessions = [];
  const fileDialogs = [];
  const saveChunks = [];
  const reads = [];
  const SLICE = 256 * 1024;
  const file = Uint8Array.from({ length: SLICE * 40 + 7 }, (_, index) => (index * 31 + (index >> 8)) & 255);
  let releaseFirstLargeOpen;
  let releaseWhitespaceLargeOnFirstBatch;
  let load;
  const window = {
    __TAURI__: { core: { invoke: async (command, args, options) => {
      if (command === 'initial_document') return null;
      if (command === 'has_pending_document') return pending.length > 0;
      if (command === 'confirm_discard') { confirmActions.push(args.action); confirmLabels.push(args.labels); return accept; }
      if (command === 'pending_document') {
        const document = pending.shift();
        if (document.error) return document;
        return args.accept ? document : { discarded: true };
      }
      if (command === 'close_document_read_session') { closedSessions.push(args.id); return; }
      if (command === 'show_open_error') { errors.push(args.description); errorDialogs.push(args); return; }
      if (command === 'open_document') { fileDialogs.push([command, args]); return null; }
      if (command === 'begin_document_save_as') { fileDialogs.push([command, args]); return { status: 'ready', saveId: 'save-2' }; }
      if (command === 'read_document_range') {
        reads.push([args.offset, args.length]);
        if (args.id !== 'file') throw new Error('Markdown Vision could not read this file.');
        return file.slice(args.offset, args.offset + args.length).buffer;
      }
      if (command === 'begin_document_save') return { status: 'ready', saveId: 'save-1' };
      if (command === 'write_document_save_chunk') { saveChunks.push([args, options]); return; }
      if (command === 'commit_document_save') return { status: 'saved' };
      if (command === 'cancel_document_save') return;
      if (command === 'close_window' || command === 'quit_application') { closeCommands.push(command); return; }
      throw new Error(`Unexpected command: ${command}`);
    } } },
    markdownVisionReader: {
      isSaving: () => saving,
      hasUnsavedChanges: () => dirty,
      interfaceText: (text, values) => 'translated:' + text.replace('{message}', values?.message ?? '{message}'),
      localizedNativeError: (error) => 'native:' + error,
    },
    addEventListener: (name, callback) => { if (name === 'load') load = callback; },
  };
  vm.runInNewContext(fs.readFileSync('native-tauri/bridge.js', 'utf8'), { window, setTimeout, console, Uint8Array });
  window.desktop.onOpenDocument(document => {
    opened.push(document.name);
    if (document.name === 'large-first.md') {
      return new Promise(resolve => { releaseFirstLargeOpen = resolve; });
    }
    if (document.name === 'whitespace-first-page.md') {
      return new Promise(resolve => { releaseWhitespaceLargeOnFirstBatch = resolve; });
    }
    if (document.name === 'broken-large.md') return Promise.reject(new Error('preview failed'));
  });
  await window.desktop.openMarkdownFile();
  await window.desktop.beginSaveAs({ documentId: null, bom: false, lineEnding: '\n', labels: { save: 'ignored' } });
  const save = await window.desktop.beginSave({ documentId: 'document-id', bom: false, lineEnding: '\n' });
  assert.deepEqual(save, { status: 'ready', saveId: 'save-1' });
  await window.desktop.writeSaveChunk(save.saveId, 0, new Uint8Array([0, 1, 127, 128, 255]));
  assert.deepEqual([...saveChunks[0][0]], [0, 1, 127, 128, 255], 'chunks go to the host as raw bytes');
  assert.deepEqual({ ...saveChunks[0][1].headers }, { 'mv-save-id': 'save-1', 'mv-sequence': '0' });
  for (let offset = 0; offset < file.length; offset += SLICE) {
    const bytes = await window.desktop.readDocumentRange('file', offset);
    assert.deepEqual(Buffer.from(bytes), Buffer.from(file.subarray(offset, offset + SLICE)), `range at ${offset}`);
  }
  assert.deepEqual(reads.map(([, length]) => length / SLICE), [1, 2, 4, 8, 16, 16], 'sequential reads are fetched ahead, up to 4 MiB');
  reads.length = 0;
  await window.desktop.readDocumentRange('file', SLICE * 3);
  await window.desktop.readDocumentRange('file', SLICE * 9);
  assert.deepEqual(reads, [[SLICE * 3, SLICE], [SLICE * 9, SLICE]], 'a jump fetches one range');
  await assert.rejects(window.desktop.readDocumentRange('closed', 0));
  await window.desktop.commitSave(save.saveId, { chunkCount: 1, writtenBytes: 5 });
  assert.equal(fileDialogs[0][1].labels.open, 'translated:Open Markdown file');
  assert.equal(fileDialogs[0][1].labels.markdown, 'translated:Markdown files');
  assert.equal(fileDialogs[1][1].labels.save, 'translated:Save Markdown file');
  assert.equal(fileDialogs[1][1].labels.untitled, 'translated:Untitled.md');
  assert.equal(fileDialogs[1][1].documentId, null, 'a new document is saved without an identifier');
  pending.push({ name: 'startup.md' });
  await window.__markdownVisionProcessOpenQueue();
  assert.deepEqual(opened, []);
  await window.desktop.getInitialDocument();
  await window.__markdownVisionProcessOpenQueue();
  assert.deepEqual(opened, ['startup.md']);
  opened.length = 0;
  saving = true;
  pending.push({ name: 'deferred.md' });
  await window.__markdownVisionProcessOpenQueue();
  assert.deepEqual(opened, []);
  saving = false;
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.deepEqual(opened, ['deferred.md']);
  dirty = true;
  pending.push({ name: 'canceled.md' });
  await window.__markdownVisionProcessOpenQueue();
  assert.deepEqual(opened, ['deferred.md']);
  accept = true;
  pending.push({ name: 'accepted.md' });
  await window.__markdownVisionProcessOpenQueue();
  assert.deepEqual(opened, ['deferred.md', 'accepted.md']);
  dirty = false;
  pending.push({ error: 'Permission denied' }, { name: 'after-error.md' });
  await window.__markdownVisionProcessOpenQueue();
  assert.match(errors[0], /native:Permission denied/);
  assert.match(errorDialogs[0].description, /native:Permission denied/);
  assert.equal(errorDialogs[0].message, undefined, 'native dialog receives only the localized error description');
  assert.equal(errorDialogs[0].title, 'translated:Could not open document');
  assert.equal(errorDialogs[0].close, 'translated:Close');
  assert.deepEqual(opened, ['deferred.md', 'accepted.md', 'after-error.md']);
  pending.push(
    { name: 'large-first.md', fileSession: { id: 'session-first' } },
    { name: 'large-second.md', fileSession: { id: 'session-second' } },
  );
  const largeQueue = window.__markdownVisionProcessOpenQueue();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(opened.slice(-1), ['large-first.md']);
  assert.equal(pending.length, 1, 'next session remains queued until the first preview is ready');
  releaseFirstLargeOpen();
  await largeQueue;
  assert.deepEqual(opened.slice(-2), ['large-first.md', 'large-second.md']);
  pending.push(
    { name: 'whitespace-first-page.md', fileSession: { id: 'session-whitespace' } },
    { name: 'after-whitespace.md', fileSession: { id: 'session-after-whitespace' } },
  );
  const whitespaceQueue = window.__markdownVisionProcessOpenQueue();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(opened.slice(-1), ['whitespace-first-page.md']);
  assert.equal(pending.length, 1, 'empty/whitespace first pages keep later sessions queued until a rendered batch');
  // The app resolves the open callback from renderLargeMarkdown's first-batch handoff.
  releaseWhitespaceLargeOnFirstBatch();
  await whitespaceQueue;
  assert.deepEqual(opened.slice(-2), ['whitespace-first-page.md', 'after-whitespace.md']);
  pending.push(
    { name: 'broken-large.md', fileSession: { id: 'session-broken' } },
    { name: 'after-broken.md', fileSession: { id: 'session-after-broken' } },
  );
  await window.__markdownVisionProcessOpenQueue();
  assert.deepEqual(closedSessions, ['session-broken'], 'a rejected callback closes its unaccepted read session');
  assert.deepEqual(opened.slice(-2), ['broken-large.md', 'after-broken.md']);
  assert.ok(errors.some(error => /preview failed/.test(error)), 'a pre-preview callback failure is reported');
  dirty = true;
  accept = false;
  await window.__markdownVisionRequestClose(false);
  assert.equal(confirmActions.at(-1), 'close');
  assert.equal(confirmLabels.at(-1).message, 'translated:Discard your unsaved changes and close Markdown Vision?');
  assert.equal(confirmLabels.at(-1).discard, 'translated:Discard');
  assert.deepEqual(closeCommands, []);
  await window.__markdownVisionRequestClose(true);
  assert.equal(confirmActions.at(-1), 'quit');
  assert.deepEqual(closeCommands, [], 'canceling the Quit prompt keeps the app running');
  accept = true;
  await window.__markdownVisionRequestClose(true);
  assert.equal(confirmActions.at(-1), 'quit');
  assert.deepEqual(closeCommands, ['quit_application']);
  console.log('Open queue awaits preview handoff, closes rejected sessions, defers while saving, and routes Quit through app exit.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
