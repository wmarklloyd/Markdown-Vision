'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { app, dialog } = require('electron');
dialog.showMessageBox = async () => ({ response: 0 });
const directory = process.env.MV_DURABLE_TEST_DIRECTORY || fs.mkdtempSync(path.join(os.tmpdir(), 'mv-app-owner-'));
const source = path.join(directory, 'fixture.md');
const shiftedFixture = process.env.MV_DURABLE_SEMANTIC_BOUNDARY === 'shift';
const boundaryFixture = process.env.MV_DURABLE_SEMANTIC_BOUNDARY === '1' || shiftedFixture;
const longInlineFixture = process.env.MV_DURABLE_LONG_INLINE === '1';
const longItemFixture = process.env.MV_DURABLE_LONG_ITEM === '1';
const containerFixture = process.env.MV_DURABLE_CONTAINERS === '1';
const streamedEditFixture = process.env.MV_DURABLE_STREAMED_EDIT === '1';
const admissionFixture = process.env.MV_DURABLE_ADMISSION === '1';
const largeSelectionFixture = process.env.MV_DURABLE_LARGE_SELECTION === '1';
const backwardSelectionFixture = process.env.MV_DURABLE_LARGE_SELECTION === 'backward';
const formatSelectionFixture = process.env.MV_DURABLE_FORMAT_SELECTION === '1';
const localSelectionFixture = process.env.MV_DURABLE_LOCAL_SELECTION === '1'
  || process.env.MV_DURABLE_LOCAL_SELECTION === 'large-insert'
  || process.env.MV_DURABLE_LOCAL_SELECTION === 'paste'
  || process.env.MV_DURABLE_LOCAL_SELECTION === 'large-paste'
  || process.env.MV_DURABLE_LOCAL_SELECTION === 'select-all'
  || process.env.MV_DURABLE_LOCAL_SELECTION === 'cancel-save'
  || process.env.MV_DURABLE_LOCAL_SELECTION === 'save-as'
  || process.env.MV_DURABLE_LOCAL_SELECTION === 'format';
const largeInsertFixture = process.env.MV_DURABLE_LOCAL_SELECTION === 'large-insert';
const selectionPasteFixture = process.env.MV_DURABLE_LOCAL_SELECTION === 'paste';
const selectionAllFixture = process.env.MV_DURABLE_LOCAL_SELECTION === 'select-all';
const selectionCancelSaveFixture = process.env.MV_DURABLE_LOCAL_SELECTION === 'cancel-save';
const largePasteFixture = process.env.MV_DURABLE_LOCAL_SELECTION === 'large-paste';
const localSelectionSaveAsFixture = process.env.MV_DURABLE_LOCAL_SELECTION === 'save-as';
const spilledReferenceFixture = process.env.MV_DURABLE_SPILLED_REFERENCES === '1';
const headingIndexFixture = process.env.MV_DURABLE_HEADING_INDEX === '1';
const footnoteIndexFixture = process.env.MV_DURABLE_FOOTNOTE_INDEX === '1';
const readOnlyFixture = process.env.MV_DURABLE_READ_ONLY === '1';
const savedCloseFixture = process.env.MV_DURABLE_SAVED_CLOSE;
const startupRecoveryFixture = process.env.MV_DURABLE_STARTUP_RECOVERY === '1';
const startupRecoveryPath = path.join(directory, 'recovered.md');
const ownerFailureFixture = process.env.MV_DURABLE_OWNER_FAILURE === '1';
const bothFailureFixture = ownerFailureFixture && process.env.MV_DURABLE_BOTH_FAILURES === '1';
const retryRecoveryFixture = ownerFailureFixture && process.env.MV_DURABLE_RECOVERY_RETRY === '1';
const directPrintFixture = process.env.MV_DURABLE_DIRECT_PRINT === '1';
let printedDocument;
let currentOwner;
let ownerStarts = 0;
if (ownerFailureFixture) {
  const client = require('../../src/electron/document-owner-client.cjs');
  const start = client.startDocumentOwner;
  client.startDocumentOwner = options => {
    ownerStarts += 1;
    if (retryRecoveryFixture && ownerStarts === 2) {
      return { request: async () => { throw new Error('Injected recovery resource failure'); }, close: async () => {} };
    }
    currentOwner = start(options);
    return currentOwner;
  };
}
const largeBytes = Number(process.env.MV_DURABLE_LARGE_BYTES || 0);
const largeWorkflow = largeBytes > 0 && process.env.MV_DURABLE_LARGE_WORKFLOW === '1';
if (!Number.isSafeInteger(largeBytes) || largeBytes < 0) throw new RangeError('Invalid large fixture size');
const original = boundaryFixture
  ? '# Jump\n\n' + 'ordinary paragraph\n\n'.repeat(15000)
    + '[Jump][target]\n\n' + (shiftedFixture ? '[target]: #custom\n\n' : '')
    + 'more text\n\n'.repeat(64000) + (shiftedFixture ? 'Shifted marker.\n' : '[target]: #custom\n')
  : '# Owner fixture\n\nOriginal text.\n\n[link][target]\n\n[target]: https://first.example/\n'
    + (directPrintFixture ? '\nWith a note[^print-note].\n\n[^print-note]: Footer from the pinned revision.\n' : '');
if (readOnlyFixture) {
  fs.writeFileSync(source, '# Readable\r\n\r\nMixed endings.\n');
} else if (largeSelectionFixture || backwardSelectionFixture || localSelectionFixture || formatSelectionFixture) {
  fs.writeFileSync(source, 'a'.repeat(600000) + '\n');
} else if (containerFixture) {
  const body = 'word '.repeat(220);
  const series = line => Array.from({ length: 1024 }, (_, i) => line(i)).join('');
  fs.writeFileSync(source, series(i => (i ? '1.' : '7.') + ' **Item ' + i + '** ' + body + '\n   - nested\n')
    + '\n| [Column][dest] | Number |\n| :--- | ---: |\n' + series(i => '| ' + body + ' | ' + i + ' |\n')
    + '\n' + series(i => '> *Quote ' + i + '* ' + body + '\n>\n') + '\n# Tail\n\n[dest]: /target\n');
} else if (longItemFixture) {
  fs.writeFileSync(source, '7. **start** ' + 'a'.repeat(1100000) + ' **end**\n');
} else if (longInlineFixture) {
  // The unmatched four-tick opener precedes a real two-tick code span.
  // Its body contains more distinct run widths than the worker caches.
  const codeRuns = Array.from({ length: 1025 }, (_, i) => '`'.repeat(i + 5)).join(' ');
  fs.writeFileSync(source, 'Plain ```` then ``a`b```c\n' + 'x'.repeat(1_080_000) + codeRuns + ' tail`` end\n\n'
    + 'Plain **' + 'strong words\n'.repeat(84_000) + 'strong** end\n\n# Following heading\n');
} else if (footnoteIndexFixture) {
  const notes = Array.from({ length: 250_001 }, (_, index) => `[^n${String(index).padStart(6, '0')}]: Body ${index}.\n\n`).join('');
  const inlineNotes = Array.from({ length: 17_000 }, (_, index) => `Inline occurrence number ${index}^[Inline body ${index}.].\n\n`).join('');
  fs.writeFileSync(source, 'Forward[^n250000], earlier definition[^n000000] and long note[^long].\n\n'
    + inlineNotes + notes + '[^n250000]: Last definition wins.\n\n[^long]: ' + 'z'.repeat(300_000)
    + '\n\nRepeat[^n250000]. ' + '[^n250000] '.repeat(4000) + '\n\nInline note^[Final inline body.].\n');
} else if (headingIndexFixture) {
  const definitions = Array.from({ length: 20_000 }, (_, index) => `[ref-${index}]: /destination\n`).join('');
  const aliases = Array.from({ length: 17_000 }, (_, index) => `[Alias ${index}](#alias-${index})\n\n`).join('');
  fs.writeFileSync(source, '# Shared Alias\n\n[Shared Alias](#early-alias)\n\n'
    + '# Repeat\n\n# Repeat-1\n\n# Repeat\n\n# 7. Plan\n\n# Section-7\n\n'
    + '# Repeat\n\n'.repeat(10_000) + 'ordinary prose '.repeat(12_000) + '\n\n'
    + '# Repeat\n\n'.repeat(10_000) + '# Repeat-20003\n\n# Repeat\n\n' + definitions
    + '\n' + aliases + '[Shared Alias][shared-anchor]\n\n[shared-anchor]: #latest-alias\n');
} else if (spilledReferenceFixture) {
  const firstDefinitions = Array.from({ length: 250_000 }, (_, index) => `[r${String(index + 1).padStart(6, '0')}]: /x\n`).join('');
  fs.writeFileSync(source, '## Heading\n\n[First][r000000] and [Forward][destination]. [Heading][anchor]. Note[^note].\n\n'
    + '[^note]: Footnote [destination link][destination].\n\n'
    + '[r000000]: https://first.example/\n' + firstDefinitions
    + '[r000000]: https://duplicate.example/\n[destination]: https://target.example/\n[anchor]: #custom-heading\n');
} else if (largeBytes) {
  const file = fs.openSync(source, 'w');
  const paragraph = Buffer.from(`${'Readable document text for a large shared session. '.repeat(140)}\n\n`);
  try {
    for (let written = 0; written < largeBytes;) {
      const count = Math.min(paragraph.length, largeBytes - written);
      written += fs.writeSync(file, paragraph, 0, count);
    }
  } finally { fs.closeSync(file); }
} else fs.writeFileSync(source, original);
app.setPath('appData', directory);
if (startupRecoveryFixture || spilledReferenceFixture || headingIndexFixture || footnoteIndexFixture) {
  const data = path.join(directory, 'profile');
  fs.mkdirSync(data);
  app.setPath('userData', data);
}
if (startupRecoveryFixture) {
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: startupRecoveryPath });
}
if (localSelectionSaveAsFixture) {
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(directory, 'selection-save-as.md') });
}
function pass() {
  fs.writeFileSync(path.join(directory, 'workflow-passed'), 'ok');
  app.exit(0);
}
if (localSelectionFixture) process.env.MARKDOWN_VISION_DURABLE_SESSION = '0';
else delete process.env.MARKDOWN_VISION_DURABLE_SESSION;
if (!startupRecoveryFixture) process.argv.push('--markdown-vision-detached', source);

app.on('browser-window-created', (_event, window) => {
  if (footnoteIndexFixture) {
    window.webContents.on('console-message', event => {
      if (event.message.startsWith('MV_TEST_FOOTER:')) console.log(event.message.slice('MV_TEST_FOOTER:'.length));
      else if (event.level === 'error') console.error(event.message);
    });
  }
  if (directPrintFixture || spilledReferenceFixture || containerFixture) {
    window.webContents.on('console-message', event => {
      if (!event.message.startsWith('MV_TEST_PRINT:')) return;
      printedDocument = JSON.parse(event.message.slice('MV_TEST_PRINT:'.length));
    });
  }
  if (bothFailureFixture) {
    window.on('closed', () => console.log('Simultaneous failure check: window closed'));
    window.webContents.on('render-process-gone', (_event, details) => console.log('Simultaneous failure check:', details.reason));
  }
  window.webContents.once('did-finish-load', async () => {
    try {
      if ((directPrintFixture || spilledReferenceFixture || containerFixture) && await window.webContents.executeJavaScript(`(() => {
        if (!window.desktop?.isIsolatedPrintWindow) return false;
        window.print = () => {
          if (${containerFixture}) {
            const root = document.querySelector('#printDocument');
            console.log('MV_TEST_PRINT:' + JSON.stringify({ items: root.querySelectorAll('ol > li').length,
              rows: root.querySelectorAll('tbody tr').length, quotes: root.querySelectorAll('blockquote em').length,
              headers: root.querySelectorAll('thead').length, tail: root.querySelector('h1')?.textContent }));
            return;
          }
          console.log('MV_TEST_PRINT:' + JSON.stringify({
            text: document.querySelector('#printDocument')?.textContent,
            href: document.querySelector('#printDocument a')?.getAttribute('href'),
            heading: document.querySelector('#printDocument h2')?.id,
            links: [...document.querySelectorAll('#printDocument a')].map(node =>
              [node.textContent, node.getAttribute('href')]),
          }));
        };
        return true;
      })()`)) return;
      const result = await window.webContents.executeJavaScript(`(async () => {
        let renderFailure;
        document.addEventListener('markdownvision:largedocumentrenderfailed', event => {
          renderFailure = event.detail.message;
        }, { once: true });
        const wait = async (predicate, label = 'the app workflow') => {
          const deadline = Date.now() + ${largeBytes ? 600000 : footnoteIndexFixture ? 90000 : 30000};
          while (Date.now() < deadline) {
            const result = await predicate();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          throw new Error('Timed out waiting for ' + label);
        };
        let sawPreview = false;
        let sawProgress = false;
        let firstPreviewMs = null;
        const started = performance.now();
        const store = await wait(() => {
          const documentState = window.markdownVisionReader?.getDocument();
          if (documentState?.preview && document.querySelector('#markdownOutput')?.textContent.trim()) {
            sawPreview = true;
            firstPreviewMs ??= Math.round(performance.now() - started);
          }
          const progress = document.querySelector('#documentOpenProgress');
          if (progress?.hasAttribute('value') && progress.value > 0 && progress.value < progress.max) sawProgress = true;
          return documentState?.documentStore;
        });
        if (!${localSelectionFixture} && !(store instanceof window.MarkdownVisionRemoteDocumentStore.RemoteDocumentStore)) {
          throw new Error('The window did not open the remote store');
        }
        if (${readOnlyFixture}) {
          await wait(() => !window.markdownVisionReader.getDocument().loading);
          if (store.canEdit || !document.querySelector('#editorToggle').disabled
              || document.querySelector('#markdownOutput h1')?.textContent !== 'Readable') {
            throw new Error('The owner did not expose the mixed-ending file as readable and read-only');
          }
          await store.dispose();
          return 'read-only-ok';
        }
        await wait(() => !document.querySelector('#editorToggle').disabled);
        if (${admissionFixture}) {
          await wait(() => !window.markdownVisionReader.getDocument().loading);
          const revision = store.revision;
          const first = await store.readTextRange(0, 1, { revision });
          const originalRead = store.bridge.read;
          let release;
          let active = 0, peak = 0;
          const gate = new Promise(resolve => { release = resolve; });
          store.bridge.read = async (...args) => {
            active++;
            peak = Math.max(peak, active);
            try { await gate; return await originalRead(...args); }
            finally { active--; }
          };
          try {
            const reads = Array.from({ length: 40 }, () => store.readTextRange(0, 1, { revision }));
            await wait(() => active === 8, 'background reads to reach their shared budget');
            await store.replaceRange(0, 1, 'Z');
            if (store.revision !== revision + 1) throw new Error('The edit did not complete while reads waited');
            release();
            const values = await Promise.all(reads);
            if (peak > 8 || values.some(value => value !== first)) throw new Error('A waiting read lost its pinned revision');
          } finally {
            release();
            store.bridge.read = originalRead;
          }
          return 'admission-ok';
        }
        if (${largePasteFixture}) {
          await wait(() => !window.markdownVisionReader.getDocument().loading);
          document.querySelector('#editorToggle').click();
          await wait(() => document.body.classList.contains('is-editing'));
          document.querySelector('.editor-views [data-view="source"]').click();
          const field = document.querySelector('#markdownSource');
          field.focus();
          field.setSelectionRange(0, 0);
          const inserted = 'p'.repeat(5 * 1024 * 1024);
          const transfer = new DataTransfer();
          transfer.setData('text/plain', inserted);
          field.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste',
            dataTransfer: transfer, bubbles: true, cancelable: true }));
          await wait(() => store.revision === 1, 'large paste');
          if (store.length !== 600001 + inserted.length || await store.readTextRange(0, 16) !== 'p'.repeat(16)) {
            throw new Error('Large paste did not insert the entire value');
          }
          await wait(() => !field.readOnly);
          document.querySelector('#editorSave').click();
          await wait(() => document.querySelector('#editorSave').disabled && !field.readOnly, 'large paste save');
          const savedStore = window.markdownVisionReader.getDocument().documentStore;
          document.querySelector('[data-command="undo"]').click();
          await wait(() => savedStore.length === 600001, 'large paste undo');
          document.querySelector('[data-command="redo"]').click();
          await wait(() => savedStore.length === 600001 + inserted.length, 'large paste redo');
          if (await savedStore.readTextRange(0, 16) !== 'p'.repeat(16)) throw new Error('Large paste redo failed');
          return 'large-paste-ok';
        }
        if (${largeSelectionFixture || backwardSelectionFixture || localSelectionFixture || formatSelectionFixture}) {
          await wait(() => !window.markdownVisionReader.getDocument().loading);
          const root = document.querySelector('#markdownOutput');
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const nodes = [];
          while (walker.nextNode()) if (walker.currentNode.data.includes('aaaa')) nodes.push(walker.currentNode);
          if (nodes.length < 2) throw new Error('Large selection fixture did not render as pages');
          const selection = window.getSelection();
          if (${backwardSelectionFixture}) selection.setBaseAndExtent(nodes.at(-1), nodes.at(-1).length, nodes[0], 0);
          else if (!${selectionAllFixture}) selection.setBaseAndExtent(nodes[0], 0, nodes.at(-1), nodes.at(-1).length);
          document.querySelector('#editorToggle').click();
          await wait(() => document.body.classList.contains('is-editing'));
          document.querySelector('.editor-views [data-view="source"]').click();
          const field = document.querySelector('#markdownSource');
          if (${selectionAllFixture}) {
            field.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
          }
          if (${formatSelectionFixture || process.env.MV_DURABLE_LOCAL_SELECTION === 'format'}) {
            document.querySelector('#editorToggle').click();
            await wait(() => !document.body.classList.contains('is-editing'), 'return to Reader');
            await wait(() => {
              const restored = window.getSelection();
              if (!restored.rangeCount || restored.isCollapsed) return false;
              const range = restored.getRangeAt(0);
              const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              let first, last;
              while (texts.nextNode()) if (texts.currentNode.data.includes('aaaa')) {
                first ||= texts.currentNode;
                last = texts.currentNode;
              }
              return first && range.comparePoint(first, 0) === 0 && range.comparePoint(last, last.length) === 0
                && root.contains(restored.anchorNode) && root.contains(restored.focusNode);
            }, 'restore full Reader selection endpoints').catch(error => {
              const sel = window.getSelection();
              throw new Error(error.message + ' ' + JSON.stringify({
                anchor: sel.anchorNode?.parentElement?.outerHTML.slice(0,180), anchorOffset: sel.anchorOffset,
                focus: sel.focusNode?.parentElement?.outerHTML.slice(0,180), focusOffset: sel.focusOffset,
                selectedLength: sel.toString().length, blocks: root.children.length
              }));
            });
            if (${backwardSelectionFixture} && window.getSelection().anchorNode === window.getSelection().getRangeAt(0).startContainer) {
              throw new Error('Backward Reader selection direction was lost');
            }
            document.querySelector('#editorToggle').click();
            await wait(() => document.body.classList.contains('is-editing'), 'reopen selection in editor');
            document.querySelector('.editor-views [data-view="source"]').click();
            const button = document.querySelector('[data-command="bold"]');
            await wait(() => !button.disabled, 'large selection formatting context');
            const originalIterate = store.iterateTextRanges;
            let releaseFormat, enteredFormat = false;
            const formatGate = new Promise(resolve => { releaseFormat = resolve; });
            store.iterateTextRanges = async function* (...args) {
              enteredFormat = true;
              await formatGate;
              yield* originalIterate.apply(this, args);
            };
            try {
              button.click();
              await wait(() => enteredFormat && !document.querySelector('#editorCancelSave').hidden, 'format staging');
              if (!document.querySelector('[data-command="undo"]').disabled) throw new Error('History remained enabled while formatting');
              if (!document.querySelector('#editorSave').disabled || !document.querySelector('#editorSaveAs').disabled) throw new Error('Save remained enabled while formatting');
              document.querySelector('#editorCancelSave').click();
              releaseFormat();
              await wait(() => !field.readOnly && !window.markdownVisionReader.isEditingDocumentBusy(), 'cancelled formatting');
              if (store.revision !== 0) throw new Error('Cancelling formatting changed the document');
            } finally { releaseFormat(); store.iterateTextRanges = originalIterate; }
            button.click();
            await wait(() => store.revision === 1 && !field.readOnly, 'large selection formatting');
            const expected = '**' + 'a'.repeat(600000) + '**\\n';
            if (await store.readTextRange(0, store.length) !== expected) throw new Error('Formatting changed the wrong range');
            document.querySelector('#editorSave').click();
            await wait(() => document.querySelector('#editorSave').disabled && !field.readOnly, 'format save');
            const savedStore = window.markdownVisionReader.getDocument().documentStore;
            document.querySelector('[data-command="undo"]').click();
            await wait(() => savedStore.length === 600001, 'format undo');
            document.querySelector('[data-command="redo"]').click();
            await wait(() => savedStore.length === expected.length, 'format redo');
            if (await savedStore.readTextRange(0, savedStore.length) !== expected) throw new Error('Format redo failed');
            return 'large-selection-ok';
          }
          for (const type of ['copy', 'cut']) {
            const clipboardEvent = new Event(type, { bubbles: true, cancelable: true });
            field.dispatchEvent(clipboardEvent);
            if (!clipboardEvent.defaultPrevented) throw new Error(type + ' would copy only the visible source window');
          }
          const cut = new InputEvent('beforeinput', { inputType: 'deleteByCut', bubbles: true, cancelable: true });
          field.dispatchEvent(cut);
          if (!cut.defaultPrevented || store.revision !== 0) throw new Error('Cut changed a selection that was not copied completely');
          const visible = field.value;
          field.value = 'unexpected browser mutation';
          field.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText',
            data: 'unexpected browser mutation', bubbles: true }));
          if (field.value !== visible || store.revision !== 0) throw new Error('An unsupported input changed only part of the selection');
          const inserted = ${largeInsertFixture} ? 'y'.repeat(100000) : 'replacement';
          const transfer = new DataTransfer();
          transfer.setData('text/plain', inserted);
          field.dispatchEvent(new InputEvent('beforeinput', { inputType: ${JSON.stringify(selectionPasteFixture ? 'insertFromPaste' : 'insertText')},
            data: ${selectionPasteFixture} ? null : inserted, dataTransfer: transfer, bubbles: true, cancelable: true }));
          await wait(() => store.revision === 1, 'large selection replacement');
          const expected = inserted + (${selectionAllFixture} ? '' : '\\n');
          if (await store.readTextRange(0, store.length) !== expected) throw new Error('Large selection replacement changed the wrong range');
          await wait(() => !field.readOnly);
          if (${selectionCancelSaveFixture}) {
            const prototype = window.MarkdownVisionMarkdownPageStream.MarkdownReferenceStorage.prototype;
            const originalWrite = prototype.writeReaderFooterPage;
            let release;
            let entered = false;
            const gate = new Promise(resolve => { release = resolve; });
            prototype.writeReaderFooterPage = async function (...args) {
              entered = true;
              await gate;
              return originalWrite.apply(this, args);
            };
            try {
              document.querySelector('#editorSave').click();
              await wait(() => entered && !document.querySelector('#editorCancelSave').hidden, 'history staging');
              document.querySelector('#editorCancelSave').click();
              release();
              await wait(() => !field.readOnly && !window.markdownVisionReader.isEditingDocumentBusy(), 'cancelled save');
              if (!window.markdownVisionReader.hasUnsavedChanges() || store.revision !== 1) {
                throw new Error('Cancelling Save lost the dirty replacement');
              }
            } finally { release(); prototype.writeReaderFooterPage = originalWrite; }
          }
          document.querySelector(${JSON.stringify(localSelectionSaveAsFixture ? '#editorSaveAs' : '#editorSave')}).click();
          await wait(() => document.querySelector('#editorSave').disabled && !field.readOnly, 'large selection save');
          const savedStore = window.markdownVisionReader.getDocument().documentStore;
          document.querySelector('[data-command="undo"]').click();
          await wait(() => savedStore.length === 600001, 'large selection undo');
          document.querySelector('[data-command="redo"]').click();
          await wait(() => savedStore.length === expected.length, 'large selection redo');
          if (await savedStore.readTextRange(0, savedStore.length) !== expected) throw new Error('Redo did not restore the replacement');
          return 'large-selection-ok';
        }
        if (${streamedEditFixture}) {
          await wait(() => !window.markdownVisionReader.getDocument().loading);
          const original = await store.readTextRange(0, store.length);
          const release = await store.retainHistoryRevision(store.revision);
          const replacement = 'x'.repeat(150000) + 'end';
          async function* input() {
            yield replacement.slice(0, 80000);
            yield replacement.slice(80000);
          }
          await store.replaceRangeFromChunks(0, store.length, input(), replacement.length);
          if (await store.readTextRange(0, replacement.length) !== replacement) throw new Error('Streamed edit changed content');
          async function* incomplete() { yield 'incomplete'; }
          let rejected = false;
          try { await store.replaceRangeFromChunks(0, replacement.length, incomplete(), 100); }
          catch { rejected = true; }
          if (!rejected || store.revision !== 1 || await store.readTextRange(0, replacement.length) !== replacement) {
            throw new Error('A failed streamed edit changed the acknowledged revision');
          }
          await store.checkoutRevision(0);
          if (await store.readTextRange(0, store.length) !== original) throw new Error('Streamed edit undo changed content');
          await store.checkoutRevision(1);
          if (await store.readTextRange(0, replacement.length) !== replacement) throw new Error('Streamed edit redo changed content');
          release();
          const editor = new window.MarkdownVisionPagedSourceEditor.PagedSourceEditor(store, { windowChars: 1024 });
          await editor.open(0);
          await editor.replaceSourceRange(0, replacement.length, 'changed');
          await editor.undo();
          if (await store.readTextRange(0, replacement.length) !== replacement) throw new Error('Large selection undo failed');
          await editor.redo();
          if (await store.readTextRange(0, store.length) !== 'changed') throw new Error('Large selection redo failed');
          const baseRevision = store.revision;
          async function* transformed() {
            for await (const text of store.iterateTextRanges({ start: 0, end: 7, revision: baseRevision })) {
              yield text.toUpperCase();
            }
          }
          await editor.replaceSourceRangeFromChunks(0, 7, transformed(), 7);
          if (await store.readTextRange(0, store.length) !== 'CHANGED') throw new Error('Streamed editor transform failed');
          await editor.undo();
          if (await store.readTextRange(0, store.length) !== 'changed') throw new Error('Streamed editor transform undo failed');
          await editor.redo();
          if (await store.readTextRange(0, store.length) !== 'CHANGED') throw new Error('Streamed editor transform redo failed');
          await editor.dispose();
          return 'streamed-edit-ok';
        }
        if (${startupRecoveryFixture}) return await store.readTextRange(0, store.length);
        if (${footnoteIndexFixture}) {
          console.log('MV_TEST_FOOTER:Document source ready');
          await wait(() => !window.markdownVisionReader.getDocument().loading, 'the footnote index to finish');
          const view = readerPageVirtualizer;
          const footerPages = view.records.filter(record => record.footerPage !== null);
          if (footerPages.length < 200) throw new Error('The Reader kept the entire footnote footer in one section');
          console.log('MV_TEST_FOOTER:Footer rendered with ' + footerPages.length + ' disk-backed pages');
          const evicted = await wait(() => footerPages.find(record => record.virtual && record.sourceBacked
            && !record.payload && view.footnoteAnchorPages.some(range =>
              range.windowSection.pageIndex === record.pageIndex && range.first > 4 && range.last < 17003)),
          'a stored footnote page to leave the DOM');
          const range = view.footnoteAnchorPages.find(candidate => candidate.windowSection.pageIndex === evicted.pageIndex);
          const searchText = 'Inline body ' + (range.first - 4) + '.';
          const storedNote = (await view.readSourceBackedPage(evicted)).querySelector('#fn' + range.first);
          if (!storedNote?.textContent.includes(searchText)) {
            throw new Error('The stored footnote differs from the source at ordinal ' + range.first + ': ' + storedNote?.textContent);
          }
          console.log('MV_TEST_FOOTER:Searching an evicted footnote at ordinal ' + range.first);
          document.querySelector('#searchButton').click();
          const search = document.querySelector('#searchInput');
          search.value = searchText;
          search.dispatchEvent(new Event('input', { bubbles: true }));
          await wait(() => !readerSearchPending, 'Find to finish scanning the Reader');
          if (searchMatchCount !== 1 || activeSearchMatchIndex !== 0) {
            throw new Error('Find reported ' + searchMatchCount + ' matches with active result '
              + activeSearchMatchIndex + ' and status ' + document.querySelector('#searchCount')?.textContent);
          }
          const highlightedText = () => [...CSS.highlights.get('markdown-search-active') || []][0]?.toString();
          await wait(() => highlightedText() === searchText
            || document.querySelector('#searchCount')?.textContent.includes('could not be completed'),
          'Find to restore the matching footnote page');
          if (highlightedText() !== searchText
              || !document.getElementById('fn' + range.first)?.textContent.includes(searchText)) {
            throw new Error('Find could not open its footnote result');
          }
          console.log('MV_TEST_FOOTER:Find restored the evicted footnote');
          const linkedOrdinal = view.footnoteAnchorPages.find(candidate =>
            candidate.first > 1000 && view.byPageIndex.get(candidate.windowSection.pageIndex)?.virtual)?.first;
          const linkedId = 'fn' + linkedOrdinal;
          const reference = await view.revealAnchor('fnref' + linkedOrdinal);
          if (reference?.getAttribute('href') !== '#' + linkedId || document.getElementById(linkedId)) {
            throw new Error('The footnote link could not be exercised from its evicted state');
          }
          reference.click();
          await wait(() => document.getElementById(linkedId), 'the footnote link to open its page');
          const tail = await view.revealAnchor('fn17004');
          const beforeTail = await view.revealAnchor('fn17003');
          const note = await view.revealAnchor('fn1');
          const earlier = await view.revealAnchor('fn2');
          const long = (await view.revealAnchor('fn3'))?.querySelector('p');
          const inline = await view.revealAnchor('fn4');
          const tailList = tail?.closest('ol');
          const tailOrdinal = tailList ? tailList.start + [...tailList.children].indexOf(tail) : 0;
          const links = [...note?.querySelectorAll('.footnote-backref') || []].map(link => link.getAttribute('href'));
          let lastBacklink = false;
          for (const record of footerPages.slice(0, 8)) {
            const page = await view.readSourceBackedPage(record);
            lastBacklink ||= Boolean(page.querySelector('.reader-footnote-continuation a[href="#fnref1:4001"]'));
          }
          if (!note?.textContent.includes('Last definition wins.') || !earlier?.textContent.includes('Body 0.')
              || !long?.textContent.startsWith('z'.repeat(300_000)) || !inline?.textContent.includes('Inline body 0.')
              || !beforeTail?.textContent.includes('Inline body 16999.') || !tail?.textContent.includes('Final inline body.')
              || links[0] !== '#fnref1' || links[1] !== '#fnref1:1' || !lastBacklink
              || tailOrdinal !== 17004) {
            throw new Error('Virtualized footnotes lost their bodies, list numbering, or backlinks');
          }
          window.markdownVisionReader.showDocument('');
          console.log('MV_TEST_FOOTER:Anchor, numbering and backlinks verified. Checking storage release');
          await wait(async () => !(await indexedDB.databases()).some(database =>
            database.name?.startsWith('markdown-vision-references-')), 'the released footer pages to be removed');
          return 'footnote-index-ok';
        }
        if (${headingIndexFixture}) {
          const reader = window.markdownVisionReader;
          await wait(() => !reader.getDocument().loading, 'the heading index to finish');
          const view = readerPageVirtualizer;
          for (const [id, text] of [['latest-alias', 'Shared Alias'], ['repeat', 'Repeat'], ['repeat-1', 'Repeat-1'], ['repeat-2', 'Repeat'],
            ['section-7', '7. Plan'], ['section-7-1', 'Section-7'], ['repeat-20003', 'Repeat-20003'],
            ['repeat-20004', 'Repeat']]) {
            const element = await view.revealAnchor(id);
            if (element?.tagName !== 'H1' || element.textContent !== text) {
              throw new Error('Incorrect heading assignment at ' + id + ': ' + element?.textContent);
            }
          }
          const generation = reader.referenceGenerationFor(store);
          const storage = await window.MarkdownVisionMarkdownPageStream.MarkdownReferenceStorage
            .openExisting(indexedDB, generation.storageName, navigator.locks);
          try {
            const read = key => new Promise((resolve, reject) => {
              const request = storage.database.transaction('heading-ids').objectStore('heading-ids').get(key);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            if (await read(['id', 'repeat-1']) !== true || await read(['suffix', 'repeat']) !== 20005) {
              throw new Error('The disk index did not retain the early and late heading state');
            }
            if ((await storage.readHeadingAliases('resolve', ['shared alias'])).get('shared alias') !== 'latest-alias') {
              throw new Error('The disk index did not retain the final alias');
            }
          } finally { storage.close(); }
          return 'heading-index-ok';
        }
        if (${directPrintFixture} && !${spilledReferenceFixture}) {
          const reader = window.markdownVisionReader;
          await wait(() => !reader.getDocument().loading, 'the initial reference index to publish');
          const initialPrint = await reader.createIsolatedPrintSnapshot();
          try {
            const context = JSON.parse(initialPrint.semanticContextJson);
            if (context.references?.TARGET?.href !== 'https://first.example/'
                || !Object.hasOwn(context.footnotes.refs, ':print-note')) {
              throw new Error('Print did not reuse the original Reader context');
            }
          } finally { reader.releaseIsolatedPrintSnapshot(initialPrint.token); }
        }
        if (${spilledReferenceFixture}) {
          const reader = window.markdownVisionReader;
          await wait(() => !reader.getDocument().loading);
          const verifyLinks = (target, expected) => {
            const links = [...target.querySelectorAll('a')].map(node => [node.textContent, node.getAttribute('href')]);
            for (const [label, href] of [['First', 'https://first.example/'], ['Forward', expected],
              ['Heading', '#custom-heading'], ['destination link', expected]]) {
              if (!links.some(([text, destination]) => text === label && destination === href)) {
                throw new Error('Persistent references did not resolve ' + label + ': ' + JSON.stringify(links));
              }
            }
          };
          const output = document.querySelector('#markdownOutput');
          const verifyReaderRestoration = async expected => {
            const view = readerPageVirtualizer;
            const page = view.records.find(record => [...record.section.querySelectorAll('a')].some(link =>
              link.textContent === 'Forward'));
            if (!page || !await view.prepareSourceBackedPage(page)) {
              throw new Error('Reader could not verify reconstruction from the persistent reference index');
            }
            const restored = await view.readSourceBackedPage(page);
            if (![...restored.querySelectorAll('a')].some(link =>
              link.textContent === 'Forward' && link.getAttribute('href') === expected)) {
              throw new Error('An evicted Reader page would lose its reference on restoration');
            }
          };
          verifyLinks(output, 'https://target.example/');
          await verifyReaderRestoration('https://target.example/');
          if (!output.querySelector('#custom-heading')) throw new Error('The late anchor alias did not update the heading');
          const generation = reader.referenceGenerationFor(store);
          if (generation?.revision !== store.revision) throw new Error('Reader did not publish its reference generation');
          const verifyVisual = async expected => {
            document.querySelector('#editorToggle').click();
            await wait(() => document.body.classList.contains('is-editing'), 'the editor to open');
            document.querySelector('.editor-views [data-view="visual"]').click();
            const preview = document.querySelector('#editorPreview');
            await wait(() => preview.isContentEditable && [...preview.querySelectorAll('a')].some(link =>
              link.textContent === 'Forward' && link.getAttribute('href') === expected),
            'Visual editing to render the pinned forward reference');
            document.querySelector('#editorToggle').click();
            await wait(() => !document.body.classList.contains('is-editing'), 'the editor to close');
          };
          await verifyVisual('https://target.example/');
          const pinnedPrint = await reader.createIsolatedPrintSnapshot();
          if (!pinnedPrint.hasReferenceIndex || !pinnedPrint.semanticContextJson) {
            throw new Error('Print did not pin the published reference index and context');
          }
          const tailStart = store.length - 120;
          const tail = await store.readTextRange(tailStart, store.length);
          const previous = 'https://target.example/';
          const start = tailStart + tail.indexOf(previous);
          await store.replaceRange(start, start + previous.length, 'https://changed.example/');
          try {
            await generation.query('[Forward][destination]');
            throw new Error('The obsolete generation accepted a query for a changed document');
          } catch (error) {
            if (error.name !== 'AbortError') throw error;
          }
          if (!await reader.refreshCurrentDocumentStore(reader.getDocument().documentId)) {
            throw new Error('Reader did not refresh the updated revision');
          }
          await wait(() => !reader.getDocument().loading);
          verifyLinks(output, 'https://changed.example/');
          try {
            const old = await reader.readIsolatedPrintReferences(pinnedPrint.token, pinnedPrint.revision, ['DESTINATION']);
            if (old.entries[0]?.[1]?.href !== 'https://target.example/') {
              throw new Error('The earlier Print snapshot lost its original link after the Reader revision changed');
            }
          } finally { reader.releaseIsolatedPrintSnapshot(pinnedPrint.token); }
          await verifyReaderRestoration('https://changed.example/');
          await verifyVisual('https://changed.example/');
          const readPrintReferences = reader.readIsolatedPrintReferences;
          let printLookups = 0;
          reader.readIsolatedPrintReferences = (...args) => {
            printLookups += 1;
            return readPrintReferences(...args);
          };
          await reader.printDocument();
          if (!document.querySelector('#printStatus').hidden) throw new Error('The persistent references Print job failed');
          if (!printLookups) throw new Error('Isolated Print rebuilt the reference index instead of using its snapshot');
          reader.referenceGenerationFor(store).semanticContextJson = null;
          const previousLookups = printLookups;
          await reader.printDocument();
          if (!document.querySelector('#printStatus').hidden || printLookups === previousLookups) {
            throw new Error('Print could not reuse references when it had to collect footnote and heading context');
          }
          reader.showDocument('');
          await wait(async () => !(await indexedDB.databases()).some(database =>
            database.name?.startsWith('markdown-vision-references-')), 'the released reference indexes to be removed');
          const referenceStorage = window.MarkdownVisionMarkdownPageStream.MarkdownReferenceStorage;
          const orphanName = 'markdown-vision-references-locked-' + crypto.randomUUID();
          const activeName = 'markdown-vision-references-locked-' + crypto.randomUUID();
          const orphan = await referenceStorage.create(indexedDB, orphanName);
          orphan.database.close();
          const pinned = await referenceStorage.create(indexedDB, activeName, navigator.locks);
          try {
            const value = { href: '/' + 'path'.repeat(50000), title: '' };
            await pinned.addFirst([['A', value], ['B', value]]);
            const batch = await pinned.readTransfer(['MISSING', 'A', 'B']);
            if (batch.consumed !== 2 || batch.entries[0]?.[0] !== 'A' || batch.entries.length !== 1) {
              throw new Error('The transport did not split long destinations or advance past missing labels');
            }
            await referenceStorage.removeAbandoned(indexedDB, navigator.locks);
            const names = (await indexedDB.databases()).map(database => database.name);
            if (names.includes(orphanName) || !names.includes(activeName)) {
              throw new Error('Temporary reference storage did not distinguish abandoned and active generations');
            }
          } finally { await pinned.dispose(); }
          return 'persistent-reference-ok';
        }
        if (${containerFixture}) {
          const reader = window.markdownVisionReader;
          await wait(() => !reader.getDocument().loading);
          if (renderFailure || reader.getDocument().partial) throw new Error(renderFailure || 'Partial Reader output');
          const root = document.querySelector('#markdownOutput');
          let ordinal = 7;
          for (const list of root.querySelectorAll('ol')) {
            if (list.start !== ordinal) throw new Error('Wrong list start ' + list.start + ', expected ' + ordinal);
            ordinal += list.children.length;
          }
          const rows = [...root.querySelectorAll('tbody tr')];
          if (ordinal !== 1031 || rows.length !== 1024 || rows.some((row, i) => row.lastElementChild.textContent !== String(i))
              || root.querySelectorAll('thead a').length !== 1 || root.querySelectorAll('blockquote em').length !== 1024
              || root.querySelector('h1')?.textContent !== 'Tail' || root.querySelector('.large-source-block-fragment')) {
            throw new Error('Incomplete Reader containers at ordinal ' + ordinal + ', rows ' + rows.length);
          }
          const view = readerPageVirtualizer;
          const record = view.records.find(page => page.section.querySelector('tbody') && !page.inRange);
          if (!record) throw new Error('Missing offscreen table page');
          const before = record.section.innerHTML;
          if (!await view._virtualize(record) || !record.payload?.stored || !view.getStats().storedCompressedBytes) {
            throw new Error('Table page was not persisted before eviction');
          }
          const detached = await view.getSearchPageContent(record.pageIndex);
          if (detached.innerHTML !== before) throw new Error('Search lost the stored table markup');
          await view._restore(record);
          if (record.section.innerHTML !== before || record.payload) throw new Error('Reader failed to restore stored markup');
          await reader.printDocument();
          return 'containers-ok';
        }
        if (${longItemFixture}) {
          const output = document.querySelector('#markdownOutput');
          const items = [];
          for (const page of readerPageVirtualizer.records) {
            const content = await readerPageVirtualizer.getSearchPageContent(page.pageIndex);
            items.push(...content.querySelectorAll('ol > li'));
          }
          if (!items.length || items[0].parentElement.start !== 7
              || items.map(item => item.textContent).join('') !== 'start ' + 'a'.repeat(1100000) + ' end'
              || [...output.querySelectorAll('li strong')].map(node => node.textContent).join('|') !== 'start|end'
              || output.querySelector('.large-source-block-fragment')) throw new Error('Oversized ordered item: ' + JSON.stringify({
                items: items.length, ordinal: items[0]?.parentElement.start, chars: items.reduce((n, item) => n + item.textContent.length, 0),
                strong: [...output.querySelectorAll('li strong')].map(node => node.textContent), tail: output.textContent.slice(-40),
                fallback: !!output.querySelector('.large-source-block-fragment')
              }));
          return 'long-item-ok';
        }
        if (${longInlineFixture}) {
          const output = document.querySelector('#markdownOutput');
          const code = [...output.querySelectorAll('.large-paragraph-fragment code')].map(node => node.textContent).join('');
          const strong = [...output.querySelectorAll('.large-paragraph-fragment strong')].map(node => node.textContent).join('');
          const tick = String.fromCharCode(96);
          if (!output.textContent.includes('Plain ' + tick.repeat(4) + ' then')
              || !code.startsWith('a' + tick + 'b' + tick.repeat(3) + 'c x')
              || !strong.includes('strong words' + String.fromCharCode(10))
              || !output.querySelector('h1') || output.querySelector('.large-source-block-fragment')) {
            throw new Error('The long inline spans did not render as formatted fragments');
          }
          for (const run of output.querySelectorAll('.large-paragraph-fragment code, .large-paragraph-fragment strong')) {
            const start = Number(run.dataset.mdLiteralStart), end = Number(run.dataset.mdEnd);
            const raw = await store.readTextRange(start, end, { revision: store.revision });
            const visible = run.tagName === 'CODE' ? raw.split(String.fromCharCode(10)).join(' ') : raw;
            if (visible !== run.textContent) throw new Error('Inline source mapping differs from the pinned revision');
          }
          return 'long-inline-ok';
        }
        if (${largeBytes}) {
          if (store.length !== ${largeBytes}) throw new Error('The large owner-backed source length changed');
          const sample = await store.readTextRange(store.length - 64, store.length);
          if (sample.length !== 64) throw new Error('The end of the large source is unavailable');
          if (${largeBytes >= 50_000_000} && (!sawPreview || !sawProgress)) throw new Error('The large source did not show early content and loading progress');
          return { sawPreview, sawProgress, firstPreviewMs, readyMs: Math.round(performance.now() - started), tail: sample };
        }
        if (${JSON.stringify(boundaryFixture)}) {
          const heading = document.querySelector('#markdownOutput h1');
          const link = document.querySelector('#markdownOutput a[href="#custom"]');
          if (!heading || heading.id !== 'custom' || !link) {
            throw new Error('A forward reference across source pages did not produce its heading alias');
          }
          const pageService = new window.MarkdownVisionPageReconstruction.MarkdownPageReconstruction({
            store, documentId: window.markdownVisionReader.getDocument().documentId,
            revision: store.revision, references: {}, worker: new Worker('large-markdown-worker.js'),
          });
          try {
            const html = await pageService.reconstruct({ start: 8, end: 28 });
            if (!html.includes('ordinary paragraph')) throw new Error('Owner-backed page reconstruction returned incorrect content');
          } finally { pageService.dispose(); }
          document.querySelector('#editorToggle').click();
          const field = await wait(() => document.querySelector('#markdownSource')?.value && document.querySelector('#markdownSource'));
          document.querySelector('.editor-views [data-view="source"]').click();
          const search = document.querySelector('#searchInput');
          search.value = '#custom';
          search.dispatchEvent(new Event('input', { bubbles: true }));
          await wait(() => field.value.slice(field.selectionStart, field.selectionEnd) === '#custom');
          let collectedLength = null;
          let rebuiltFormattingMap = false;
          let reusedPages = 0;
          let shiftedPages = 0;
          const send = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function (message, ...args) {
            if (message.type === 'stream-start' && message.mode === 'collect') {
              collectedLength = message.resolutionRanges?.reduce((sum, [start, end]) => sum + end - start, 0)
                ?? message.sourceLength;
            }
            if (message.type === 'stream-start' && message.mode === 'render' && message.options?.contextOnly) {
              rebuiltFormattingMap = true;
            }
            if (message.type === 'stream-reuse-page') {
              reusedPages += 1;
              if (message.sourceStart > ${original.indexOf('#custom')}) shiftedPages += 1;
            }
            return send.call(this, message, ...args);
          };
          field.setRangeText('#changed', field.selectionStart, field.selectionEnd, 'end');
          field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: '#changed', bubbles: true }));
          await wait(() => store.revision === 1);
          if (!await store.sameSourceRange(0, 0, 1, 0, 64)) {
            throw new Error('The document owner could not prove the earlier source stayed unchanged');
          }
          await wait(() => Object.values(window.markdownVisionReader.documentReferencesFor(field.value) || {})
            .some(reference => reference?.href === '#changed'));
          if (collectedLength === null || collectedLength >= store.length) {
            throw new Error('The definition edit did not skip unrelated pages during reference collection');
          }
          if (rebuiltFormattingMap) throw new Error('The destination edit rebuilt the whole formatting map');
          const definitionOffset = ${original.indexOf('#custom')} + 2;
          const definition = window.markdownVisionReader.getMarkdownSourceDependency(definitionOffset, definitionOffset + 1,
            store, store.revision);
          if (definition.kind !== 'reference-definition') throw new Error('The translated definition range lost its edit protection');
          const print = await window.markdownVisionReader.createIsolatedPrintSnapshot();
          try {
            const context = JSON.parse(print.semanticContextJson);
            if (print.revision !== store.revision || !Object.values(context.references).some(ref => ref.href === '#changed')) {
              throw new Error('The print snapshot did not receive the updated reference context');
            }
          } finally { window.markdownVisionReader.releaseIsolatedPrintSnapshot(print.token); }
          document.querySelector('#editorToggle').click();
          await wait(() => document.querySelector('#markdownOutput a[href="#changed"]'));
          const changedHeading = document.querySelector('#markdownOutput h1');
          const changedLink = document.querySelector('#markdownOutput a[href="#changed"]');
          if (!changedHeading || changedHeading.id !== 'changed' || !changedLink) {
            throw new Error('Changing a later definition did not update the earlier heading and link');
          }
          await wait(() => !window.markdownVisionReader.getDocument().loading, 'the updated Reader to finish');
          Worker.prototype.postMessage = send;
          if (reusedPages === 0) throw new Error('Reader read every page after the definition edit');
          if (${shiftedFixture}) {
            const marker = [...document.querySelectorAll('#markdownOutput p')].find(p => p.textContent === 'Shifted marker.');
            if (!shiftedPages || Number(marker?.dataset.mdStart) !== ${original.indexOf('Shifted marker.') + 1}) {
              throw new Error('Reused Reader pages did not shift their source coordinates');
            }
          }
          const at = store.length;
          await store.replaceRange(at, at, 'z');
          await store.replaceRange(at, at + 1, '');
          if (!await store.sameSourceRange(1, 0, 3, 0, at)) {
            throw new Error('The test did not restore the original source spans');
          }
          let reused = false;
          document.addEventListener('markdownvision:largedocumentrendered', event => {
            reused ||= event.detail?.reusedIdenticalSource === true;
          });
          const reader = window.markdownVisionReader;
          if (!await reader.refreshCurrentDocumentStore(reader.getDocument().documentId) || !reused) {
            throw new Error('Reader reread and rendered a revision with identical source');
          }
          if (document.querySelector('#markdownOutput h1') !== changedHeading) {
            throw new Error('The identical revision did not retain the existing Reader page');
          }
          return 'boundary-ok';
        }
        document.querySelector('#editorToggle').click();
        const field = await wait(() => document.querySelector('#markdownSource')?.value && document.querySelector('#markdownSource'));
        document.querySelector('.editor-views [data-view="source"]').click();
        field.focus();
        field.setRangeText('Updated ', 0, 0, 'end');
        field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'Updated ', bubbles: true }));
        await wait(() => store.revision === 1);
        const edited = await store.readTextRange(0, store.length);
        document.querySelector('#editorSave').click();
        await wait(() => document.querySelector('#editorSave').disabled && !field.readOnly);
        if (window.markdownVisionReader.getDocument()?.documentStore !== store) throw new Error('Save replaced the owner store');
        const printSnapshot = await window.markdownVisionReader.createIsolatedPrintSnapshot();
        try {
          if (printSnapshot.kind !== 'store' || printSnapshot.revision !== store.revision) throw new Error('Print did not pin the owner revision');
          const printPrefix = await window.markdownVisionReader.readIsolatedPrintRange(
            printSnapshot.token, 0, 8, printSnapshot.revision);
          if (printPrefix !== 'Updated ') throw new Error('Print did not read the saved owner revision');
        } finally { window.markdownVisionReader.releaseIsolatedPrintSnapshot(printSnapshot.token); }
        if (${directPrintFixture}) {
          const reader = window.markdownVisionReader;
          reader.readIsolatedPrintRange = () => { throw new Error('Print relayed source through the editor renderer'); };
          await reader.printDocument();
          if (!document.querySelector('#printStatus').hidden) throw new Error('Owner-backed print preparation failed');
        }
        document.querySelector('#editorTools [data-command="undo"]').click();
        await wait(() => store.revision === 0);
        if (await store.readTextRange(0, store.length) !== ${JSON.stringify(original)}) {
          throw new Error('Undo after Save did not restore the original revision');
        }
        document.querySelector('#editorTools [data-command="redo"]').click();
        await wait(() => store.revision === 1);
        return edited;
      })()`);
      if (footnoteIndexFixture) {
        assert.equal(result, 'footnote-index-ok');
        console.log('The Windows Reader evicted dense footnote pages and restored their text, anchors, and backlinks.');
        pass();
        return;
      }
      if (headingIndexFixture) {
        assert.equal(result, 'heading-index-ok');
        console.log('The Windows Reader preserved exact aliases, anchors, and duplicate numbering across the disk spill.');
        pass();
        return;
      }
      if (spilledReferenceFixture) {
        assert.equal(result, 'persistent-reference-ok');
        assert.ok(printedDocument?.links?.some(([label, href]) => label === 'Forward' && href === 'https://changed.example/'));
        assert.ok(printedDocument?.links?.some(([label, href]) => label === 'destination link' && href === 'https://changed.example/'));
        assert.equal(printedDocument?.heading, 'custom-heading');
        console.log('Reader, Visual editing, and isolated Print resolved dense references across a revision change.');
        pass();
        return;
      }
      if (directPrintFixture) {
        assert.ok(printedDocument?.text?.includes('Updated # Owner fixture'));
        assert.ok(printedDocument?.text?.includes('Footer from the pinned revision.'));
        assert.equal(printedDocument?.href, 'https://first.example/');
        console.log('The isolated Print renderer prepared the saved revision directly from the document owner.');
      }
      if (readOnlyFixture) {
        assert.equal(result, 'read-only-ok');
        const recovery = path.join(directory, 'Markdown Vision', 'Recovery');
        assert.deepEqual(fs.readdirSync(recovery), [], 'closing the unused read-only session removed its snapshot');
        console.log('Real application opened and closed a read-only owner-backed document.');
        pass();
        return;
      }
      if (startupRecoveryFixture) {
        assert.equal(result, 'Recovered on startup.\n' + original);
        assert.equal(fs.readFileSync(startupRecoveryPath, 'utf8'), result);
        assert.equal(fs.readFileSync(source, 'utf8'), original);
        const files = fs.readdirSync(path.join(directory, 'Markdown Vision', 'Recovery'));
        assert.ok(files.includes('8fe3dfe0-810b-4bc7-87e5-46fc72edaebf.journal.exported'));
        assert.ok(files.includes('8fe3dfe0-810b-4bc7-87e5-46fc72edaebf.journal'));
        console.log('Real application discovered, exported, and opened a retained draft after owner exit.');
        pass();
        return;
      }
      if (admissionFixture) {
        assert.equal(result, 'admission-ok');
        console.log('Real application admitted an edit while forty revision-pinned reads waited.');
        pass();
        return;
      }
      if (largePasteFixture) {
        assert.equal(result, 'large-paste-ok');
        console.log('Real application large paste, Save, Undo and Redo passed.');
        pass();
        return;
      }
      if (largeSelectionFixture || backwardSelectionFixture || localSelectionFixture || formatSelectionFixture) {
        assert.equal(result, 'large-selection-ok');
        if (localSelectionSaveAsFixture) {
          assert.equal(fs.readFileSync(path.join(directory, 'selection-save-as.md'), 'utf8'), 'replacement\n');
          assert.equal(fs.statSync(source).size, 600001);
        }
        console.log('Real application large Reader selection replacement and history passed.');
        pass();
        return;
      }
      if (streamedEditFixture) {
        assert.equal(result, 'streamed-edit-ok');
        console.log('Real application streamed edit, undo and redo passed.');
        pass();
        return;
      }
      if (containerFixture) {
        assert.equal(result, 'containers-ok');
        assert.deepEqual(printedDocument, { items: 1024, rows: 1024, quotes: 1024, headers: 1, tail: 'Tail' });
        console.log('Reader and isolated Print preserved oversized containers and the following heading.');
        pass();
        return;
      }
      if (longItemFixture) {
        assert.equal(result, 'long-item-ok');
        console.log('Real Reader preserved the oversized ordered item and both strong spans.');
        pass();
        return;
      }
      if (longInlineFixture) {
        assert.equal(result, 'long-inline-ok');
        console.log('Real application long inline code and emphasis check passed.');
        pass();
        return;
      }
      if (largeBytes) {
        if (largeBytes >= 50_000_000) {
          assert.equal(result.sawPreview, true);
          assert.equal(result.sawProgress, true);
        }
        if (largeWorkflow) {
          await window.webContents.executeJavaScript(`(async () => {
            const wait = async predicate => {
              const deadline = Date.now() + 300000;
              while (Date.now() < deadline) {
                const value = await predicate();
                if (value) return value;
                await new Promise(resolve => setTimeout(resolve, 50));
              }
              throw new Error('Timed out in the large-document edit and Save workflow');
            };
            const store = window.markdownVisionReader.getDocument().documentStore;
            document.querySelector('#editorToggle').click();
            const field = await wait(() => document.body.classList.contains('is-editing')
              && document.querySelector('#markdownSource')?.value && document.querySelector('#markdownSource'));
            document.querySelector('.editor-views [data-view="source"]').click();
            field.focus();
            field.setRangeText('MV-LARGE-EDIT ', 0, 0, 'end');
            field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'MV-LARGE-EDIT ', bubbles: true }));
            await wait(() => store.revision === 1);
            if (!field.value.includes('MV-LARGE-EDIT ')) throw new Error('The edit was not retained in the source window: ' + JSON.stringify({ start: field.value.slice(0, 64), length: field.value.length, selection: field.selectionStart }));
            document.querySelector('#editorSave').click();
            await wait(() => document.querySelector('#editorSave').disabled && !field.readOnly);
            if (window.markdownVisionReader.hasUnsavedChanges()) throw new Error('The large document remained dirty after Save');
          })()`);
          const saved = fs.openSync(source, 'r');
          try {
            assert.equal(fs.fstatSync(saved).size, largeBytes + 14, 'Save preserves the complete file length');
            const tail = Buffer.alloc(64);
            fs.readSync(saved, tail, 0, tail.length, largeBytes + 14 - tail.length);
            assert.equal(tail.toString(), result.tail, 'Save preserves the end of the file');
            const buffer = Buffer.alloc(256 * 1024);
            let previous = '';
            let found = false;
            for (let offset = 0; offset < largeBytes + 14;) {
              const count = fs.readSync(saved, buffer, 0, buffer.length, offset);
              if (!count) break;
              const text = previous + buffer.toString('utf8', 0, count);
              if (text.includes('MV-LARGE-EDIT ')) { found = true; break; }
              previous = text.slice(-13);
              offset += count;
            }
            assert.equal(found, true, 'the saved file contains the committed edit');
          } finally { fs.closeSync(saved); }
          if (ownerFailureFixture) {
            await window.webContents.executeJavaScript(`(async () => {
              const store = window.markdownVisionReader.getDocument().documentStore;
              const field = document.querySelector('#markdownSource');
              field.setRangeText('MV-LARGE-RECOVER ', 0, 0, 'end');
              field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'MV-LARGE-RECOVER ', bubbles: true }));
              const deadline = Date.now() + 30000;
              while (store.revision !== 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
              if (store.revision !== 2) throw new Error('The recovery edit was not acknowledged');
            })()`);
            const recoveryReload = once(window.webContents, 'did-finish-load');
            if (!currentOwner?.terminate()) throw new Error('Could not stop the large-document owner');
            await recoveryReload;
            await window.webContents.executeJavaScript(`(async () => {
              const deadline = Date.now() + 600000;
              let store;
              while (Date.now() < deadline) {
                store = window.markdownVisionReader?.getDocument()?.documentStore;
                if (store && !document.querySelector('#editorToggle').disabled) break;
                await new Promise(resolve => setTimeout(resolve, 50));
              }
              if (!store || store.revision !== 2 || !window.markdownVisionReader.hasUnsavedChanges()) {
                throw new Error('The large acknowledged draft was not recovered');
              }
              let carry = '';
              let found = false;
              for await (const text of store.iterateTextRanges()) {
                const part = carry + text;
                if (part.includes('MV-LARGE-RECOVER ')) { found = true; break; }
                carry = part.slice(-16);
              }
              if (!found) throw new Error('The large recovered revision is missing the acknowledged edit');
            })()`);
          }
        }
        await window.webContents.executeJavaScript('window.markdownVisionReader.getDocument().documentStore.dispose()');
        const { tail: _tail, ...timings } = result;
        console.log(`Real application opened and rendered ${largeBytes} owner-backed bytes${largeWorkflow ? ', edited and saved' : ''}${ownerFailureFixture && largeWorkflow ? ', recovered after owner failure' : ''}: ${JSON.stringify(timings)}`);
        pass();
        return;
      }
      if (boundaryFixture) {
        assert.equal(result, 'boundary-ok');
        console.log('Real application forward-reference boundary check passed.');
        pass();
        return;
      }
      assert.equal(result, `Updated ${original}`);
      assert.equal(fs.readFileSync(source, 'utf8'), result);
      if (savedCloseFixture) {
        const recovery = path.join(directory, 'Markdown Vision', 'Recovery');
        if (savedCloseFixture === 'external') fs.appendFileSync(source, '\nExternal change.\n');
        await window.webContents.executeJavaScript('window.markdownVisionReader.getDocument().documentStore.dispose()');
        const remaining = fs.readdirSync(recovery);
        assert.equal(remaining.length, savedCloseFixture === 'external' ? 2 : 0);
        console.log('Real application kept recovery files only when the saved destination changed.');
        pass();
        return;
      }
      await window.webContents.executeJavaScript(`(async () => {
        const field = document.querySelector('#markdownSource');
        const store = window.markdownVisionReader.getDocument().documentStore;
        field.setRangeText('Recovered ', 0, 0, 'end');
        field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'Recovered ', bubbles: true }));
        const deadline = Date.now() + 10000;
        while (store.revision !== 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
        if (store.revision !== 2) throw new Error('The recovery edit was not acknowledged');
        await store.bridge.beginEdit(0, 0, 100000, store.revision);
        await store.bridge.editChunk('unfinished');
      })()`);
      const reload = once(window.webContents, 'did-finish-load');
      if (ownerFailureFixture) {
        if (bothFailureFixture) window.webContents.forcefullyCrashRenderer();
        if (!currentOwner?.terminate()) throw new Error('Could not stop the test document owner');
      } else window.webContents.forcefullyCrashRenderer();
      await reload;
      const recovered = await window.webContents.executeJavaScript(`(async () => {
        const wait = async predicate => {
          const deadline = Date.now() + 30000;
          while (Date.now() < deadline) {
            const result = await predicate();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          throw new Error('Timed out waiting for recovered document');
        };
        const store = await wait(() => window.markdownVisionReader?.getDocument()?.documentStore);
        await wait(() => !document.querySelector('#editorToggle').disabled);
        document.querySelector('#editorToggle').click();
        const field = await wait(() => document.querySelector('#markdownSource')?.value && document.querySelector('#markdownSource'));
        if (!window.markdownVisionReader.hasUnsavedChanges()) throw new Error('The recovered draft was marked saved');
        const text = await store.readTextRange(0, store.length);
        field.setRangeText('Continued ', 0, 0, 'end');
        field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'Continued ', bubbles: true }));
        await wait(() => store.revision === 3);
        document.querySelector('#editorSave').click();
        await wait(() => document.querySelector('#editorSave').disabled && !field.readOnly);
        return text;
      })()`);
      assert.equal(recovered, `Recovered ${result}`);
      if (retryRecoveryFixture) assert.ok(ownerStarts >= 3, 'recovery must retry after the injected failure');
      assert.equal(fs.readFileSync(source, 'utf8'), `Continued ${recovered}`);
      if (ownerFailureFixture) {
        const secondReload = once(window.webContents, 'did-finish-load');
        if (!currentOwner?.terminate()) throw new Error('Could not stop the replacement document owner');
        await secondReload;
        await window.webContents.executeJavaScript(`(async () => {
          const deadline = Date.now() + 30000;
          let store;
          while (Date.now() < deadline) {
            store = window.markdownVisionReader?.getDocument()?.documentStore;
            if (store && !document.querySelector('#editorToggle').disabled) break;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          if (!store || store.revision !== 3 || window.markdownVisionReader.hasUnsavedChanges()) {
            throw new Error('A second owner recovery did not restore the saved revision');
          }
          document.querySelector('#editorToggle').click();
          while (!document.body.classList.contains('is-editing') && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          if (!document.body.classList.contains('is-editing')) throw new Error('The recovered editor did not reopen');
          document.querySelector('.editor-views [data-view="source"]').click();
        })()`);
      }
      await window.webContents.executeJavaScript(`(async () => {
        const store = window.markdownVisionReader.getDocument().documentStore;
        const field = document.querySelector('#markdownSource');
        const at = field.value.indexOf('first.example');
        if (at < 0) throw new Error('Reference definition is missing from the editor');
        field.setRangeText('second.example', at, at + 'first.example'.length, 'end');
        field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'second.example', bubbles: true }));
        const deadline = Date.now() + 30000;
        while (store.revision !== 4 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
        if (store.revision !== 4) throw new Error('The definition edit was not committed');
        let updatedReferences = false;
        while (Date.now() < deadline) {
          const references = window.markdownVisionReader.documentReferencesFor(field.value);
          if (references && Object.values(references).some(value => value?.href === 'https://second.example/')) {
            updatedReferences = true;
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        if (!updatedReferences) throw new Error('The current semantic revision did not publish the updated reference to the editor');
        const passes = [];
        const post = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (message, ...args) {
          if (message.type === 'stream-start') passes.push(message.mode);
          return post.call(this, message, ...args);
        };
        try {
          document.querySelector('#editorToggle').click();
          while (Date.now() < deadline) {
            if (document.querySelector('#markdownOutput a[href="https://second.example/"]')) {
              if (passes.join(',') !== 'render') throw new Error('Reader repeated semantic collection: ' + passes.join(','));
              return;
            }
            await new Promise(resolve => setTimeout(resolve, 25));
          }
        } finally {
          Worker.prototype.postMessage = post;
        }
        throw new Error('The earlier reference was not updated after its definition changed');
      })()`);
      console.log(`Real application durable editing, ${ownerFailureFixture ? 'owner' : 'renderer'} recovery, Save and reference update passed.`);
      pass();
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});

if (startupRecoveryFixture) {
  void (async () => {
    const recovery = path.join(directory, 'Markdown Vision', 'Recovery');
    fs.mkdirSync(recovery, { recursive: true });
    const journal = path.join(recovery, '8fe3dfe0-810b-4bc7-87e5-46fc72edaebf.journal');
    const owner = require('../../src/electron/document-owner-client.cjs').startDocumentOwner();
    try {
      await owner.request('open', { source, journal, create: true });
      await owner.request('edit', { start: 0, end: 0, revision: 0, text: 'Recovered on startup.\n' });
    } finally { await owner.close(); }
    require('../../src/electron/main.cjs');
  })().catch(error => { console.error(error); app.exit(1); });
} else require('../../src/electron/main.cjs');
