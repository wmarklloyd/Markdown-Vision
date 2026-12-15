'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { app, BrowserWindow, ipcMain } = require('electron');
const { createDocumentSessions } = require('../../src/electron/document-file.cjs');
const { installSafeConsole } = require('../safe-console.cjs');

const safeLog = installSafeConsole();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fixturePath = path.resolve(process.env.MV_NATIVE_DOC_FIXTURE || '');
const fixtureBytes = Number(process.env.MV_NATIVE_DOC_BYTES);
const fixtureKind = process.env.MV_NATIVE_DOC_KIND || 'prose';
const STORE_THRESHOLD_BYTES = 64 * 1024 * 1024;
const useDocumentStore = fixtureBytes >= STORE_THRESHOLD_BYTES;
const rendererWorkingSetCeilingMiB = Number(process.env.MV_NATIVE_DOC_MAX_RENDERER_WS_MIB ?? 8192);
const printTimeoutMs = Number(process.env.MV_NATIVE_DOC_PRINT_TIMEOUT_MS ?? 180_000);
const readerRestoreTimeoutMs = Number(process.env.MV_NATIVE_DOC_READER_RESTORE_TIMEOUT_MS ?? 180_000);
if (!Number.isFinite(rendererWorkingSetCeilingMiB) || rendererWorkingSetCeilingMiB < 0
    || !Number.isFinite(printTimeoutMs) || printTimeoutMs < 1
    || !Number.isFinite(readerRestoreTimeoutMs) || readerRestoreTimeoutMs < 1) {
  throw new RangeError('Native-check memory ceiling and phase deadlines must be valid (zero disables the memory ceiling).');
}
const sessions = createDocumentSessions();
let sessionOwner = null;
let activeFileSessionId = null;
let initialDocumentId = null;
let readCalls = 0;
let readBytes = 0;
let sessionCloseCalls = 0;
let window = null;
let memoryPhase = 'open/render';
let memorySampler = null;
const rendererMemoryPeaks = new Map();
const rendererErrors = [];
const rendererStateSnapshots = [];
let nextMemoryDiagnosticAt = 0;

function sampleRendererMemory() {
  const rendererPid = window?.webContents.getOSProcessId();
  if (!rendererPid) return;
  const memory = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
  if (!memory) return;
  const sample = {
    privateBytesMiB: memory.privateBytes ? Math.round(memory.privateBytes / 1024) : null,
    workingSetMiB: memory.workingSetSize ? Math.round(memory.workingSetSize / 1024) : null,
  };
  if (sample.privateBytesMiB === null && sample.workingSetMiB === null) return;
  const peak = rendererMemoryPeaks.get(memoryPhase) || { ...sample };
  if (sample.privateBytesMiB !== null) peak.privateBytesMiB = Math.max(peak.privateBytesMiB || 0, sample.privateBytesMiB);
  if (sample.workingSetMiB !== null) peak.workingSetMiB = Math.max(peak.workingSetMiB || 0, sample.workingSetMiB);
  rendererMemoryPeaks.set(memoryPhase, peak);
  const now = Date.now();
  if (now >= nextMemoryDiagnosticAt) {
    safeLog('log', 'Native-check memory phase: ' + JSON.stringify({ phase: memoryPhase, ...sample, peak }));
    nextMemoryDiagnosticAt = now + 5000;
  }
  if (rendererWorkingSetCeilingMiB > 0 && sample.workingSetMiB !== null
      && sample.workingSetMiB > rendererWorkingSetCeilingMiB) {
    safeLog('error', 'Native-check stopped at ' + sample.workingSetMiB
      + ' MiB renderer working set; ceiling is ' + rendererWorkingSetCeilingMiB + ' MiB during ' + memoryPhase + '.');
    app.exit(86);
  }
}

async function snapshotRendererState(phase) {
  if (!window || window.isDestroyed()) return;
  const snapshot = await window.webContents.executeJavaScript(`(() => {
    const documentState = window.markdownVisionReader?.getDocument?.();
    const store = documentState?.documentStore;
    const heap = performance.memory;
    return {
      jsHeapUsedMiB: heap?.usedJSHeapSize ? Math.round(heap.usedJSHeapSize / 1048576) : null,
      jsHeapTotalMiB: heap?.totalJSHeapSize ? Math.round(heap.totalJSHeapSize / 1048576) : null,
      readerSections: document.querySelector('#markdownOutput')?.childElementCount ?? 0,
      printSections: document.querySelector('#printDocument')?.childElementCount ?? 0,
      storePages: store?.pageCount ?? null,
      storeCacheMiB: store?.cachedPageBytes ? Math.round(store.cachedPageBytes / 1048576) : 0,
      retainedRevisions: store?.roots?.size ?? null,
      sourceWindowChars: document.querySelector('#markdownSource')?.value.length ?? 0,
      readerVirtualPages: window.MarkdownVisionReaderPageVirtualizer?.ReaderPageVirtualizer
        ? (typeof readerPageVirtualizer === 'undefined' ? null : readerPageVirtualizer?.getStats?.() ?? null) : null,
    };
  })()`);
  rendererStateSnapshots.push({ phase, ...snapshot });
}

if (!fixturePath || !Number.isSafeInteger(fixtureBytes) || fixtureBytes < 1) {
  throw new Error('Set MV_NATIVE_DOC_FIXTURE and MV_NATIVE_DOC_BYTES to a positive safe-integer file fixture.');
}

ipcMain.handle('document:initial', async (event) => {
  sessionOwner = event.sender.id;
  safeLog('log', 'Native-check renderer requested its initial document.');
  const fileSession = await sessions.open(sessionOwner, fixturePath);
  activeFileSessionId = fileSession.id;
  initialDocumentId = fileSession.id;
  return { name: path.basename(fixturePath), documentId: fileSession.id, fileSession };
});
ipcMain.handle('document:read-range', async (event, id, offset) => {
  const bytes = await sessions.read(event.sender.id, id, offset);
  readCalls += 1;
  readBytes += bytes.byteLength;
  if (readCalls === 1) safeLog('log', 'The first native file range reached the renderer.');
  return bytes;
});
ipcMain.handle('document:close-read-session', async (event, id) => {
  if (id === activeFileSessionId) {
    sessionCloseCalls += 1;
    activeFileSessionId = null;
  }
  return sessions.close(event.sender.id, id);
});
ipcMain.handle('document:begin-save', (event, options) => sessions.beginSave(
  event.sender.id, options?.documentId, options));
ipcMain.handle('document:write-save-chunk', (event, id, sequence, bytes) => sessions.writeSaveChunk(
  event.sender.id, id, sequence, bytes));
ipcMain.handle('document:commit-save', async (event, id, metadata) => {
  const result = await sessions.commitSave(event.sender.id, id, metadata);
  if (result.fileSession) activeFileSessionId = result.fileSession.id;
  return result;
});
ipcMain.handle('document:cancel-save', (event, id) => sessions.cancelSave(event.sender.id, id));
ipcMain.handle('preferences:get', () => null);
ipcMain.handle('preferences:set', () => null);
ipcMain.handle('fonts:list', () => []);

app.whenReady().then(async () => {
  const started = performance.now();
  window = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      backgroundThrottling: false,
      preload: path.resolve(__dirname, 'native-document-test-preload.cjs'),
      sandbox: false,
    },
  });
  memorySampler = setInterval(sampleRendererMemory, 500);
  sampleRendererMemory();
  window.webContents.on('console-message', (event) => {
    safeLog('log', event.message);
    if (/^Uncaught\b/.test(event.message)) rendererErrors.push(event.message);
  });
  window.webContents.on('render-process-gone', (_event, details) => safeLog('error', `Renderer exited: ${JSON.stringify(details)}`));
  try {
    await window.loadFile(path.resolve(__dirname, '../../src/web/index.html'));
    safeLog('log', 'Renderer document loaded. Waiting for the native file session.');
    const deadline = Date.now() + 600_000;
    let documentState = null;
    let nextStatusLog = Date.now() + 5_000;
    while (Date.now() < deadline) {
      documentState = await window.webContents.executeJavaScript(`(() => {
        const value = window.markdownVisionReader?.getDocument?.();
        return {
          apiAvailable: Boolean(window.desktop?.getInitialDocument && window.markdownVisionReader?.getDocument),
          hasDocument: Boolean(value),
          name: value?.name || '',
          documentId: value?.documentId || null,
          loading: value?.loading === true,
          contentLength: value?.content?.length || 0,
          sourceLength: value?.sourceLength || 0,
          storeBacked: Boolean(value?.documentStore),
          editorSourceLength: document.querySelector('#markdownSource')?.value.length || 0,
          editorDisabled: document.querySelector('#editorToggle')?.disabled === true,
        };
      })()`);
      if (documentState?.hasDocument && documentState.loading === false) break;
      if (Date.now() >= nextStatusLog) {
        safeLog('log', `Native-check wait status: ${JSON.stringify({ ...documentState, readCalls, readBytes })}`);
        nextStatusLog = Date.now() + 5_000;
      }
      await delay(25);
    }
    assert.ok(documentState?.loading === false, `native file did not finish loading and rendering: ${JSON.stringify({ ...documentState, readCalls, readBytes })}`);
    const loadAndRenderMs = Math.round(performance.now() - started);
    assert.equal(documentState.editorSourceLength, 0, 'reader mode should not retain a second full source copy in the textarea');
    assert.equal(documentState.storeBacked, useDocumentStore, 'the native file used the wrong size-specific loading route');
    if (useDocumentStore) {
      assert.equal(documentState.sourceLength, fixtureBytes, 'the store length differs from the native file size');
      assert.equal(documentState.contentLength, 0, 'store-backed reader unexpectedly materialized the full source string');
      assert.equal(documentState.documentId, initialDocumentId, 'the file session ID is the stable paged-save document ID');
      assert.equal(documentState.editorDisabled, false, 'the store-backed editor enables bounded Save on this host');
    } else {
      assert.ok(documentState.contentLength > fixtureBytes * 0.5, 'the loaded source string is unexpectedly short');
      assert.equal(documentState.editorDisabled, false, 'the ordinary native file remains editable');
    }
    const preloadMetrics = await window.webContents.executeJavaScript('window.markdownVisionNativeCheck.snapshot()');
    await snapshotRendererState('open/render complete');

    if (process.env.MV_NATIVE_DOC_FIND_ONLY === '1') {
      assert.equal(useDocumentStore, true, 'Find isolation requires the bounded document-store route');
      const allowScroll = process.env.MV_NATIVE_DOC_FIND_SCROLL !== '0';
      memoryPhase = allowScroll ? 'tail Find with scrolling' : 'tail Find without scrolling';
      await window.webContents.executeJavaScript('window.__nativeFindAllowScroll = ' + JSON.stringify(allowScroll));
      const searchStarted = performance.now();
      const search = await window.webContents.executeJavaScript(`(async () => {
        const prototype = Element.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(prototype, 'scrollIntoView');
        const original = prototype.scrollIntoView;
        window.__nativeFindScrollCalls = 0;
        Object.defineProperty(prototype, 'scrollIntoView', { configurable: true, writable: true,
          value: function(...args) {
            window.__nativeFindScrollCalls += 1;
            return window.__nativeFindAllowScroll ? original?.apply(this, args) : undefined;
          } });
        try {
          document.querySelector('#searchButton').click();
          const input = document.querySelector('#searchInput');
          input.value = 'MV-FIXTURE-LAST';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          const deadline = Date.now() + 120_000;
          while (Date.now() < deadline) {
            if (window.CSS?.highlights?.get('markdown-search-active')?.size) break;
            await new Promise(requestAnimationFrame);
          }
          const active = window.CSS?.highlights?.get('markdown-search-active');
          return { found: active?.size ? [...active][0].toString() : '',
            count: searchMatchCount, scrollCalls: window.__nativeFindScrollCalls };
        } finally {
          if (descriptor) Object.defineProperty(prototype, 'scrollIntoView', descriptor);
          else delete prototype.scrollIntoView;
        }
      })()`);
      const searchMs = Math.round(performance.now() - searchStarted);
      assert.equal(search.found, 'MV-FIXTURE-LAST', 'isolated tail Find did not reach the final marker');
      assert.equal(search.count, 1, 'isolated tail Find did not report an exact match count');
      await snapshotRendererState('Find diagnostic complete');
      const rendererPid = window.webContents.getOSProcessId();
      const rendererMemory = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
      safeLog('log', JSON.stringify({
        fixtureBytes, fixtureKind, findOnly: true, scrollAllowed: allowScroll, search, searchMs,
        nativeReadCalls: readCalls, nativeReadBytes: readBytes,
        privateBytesMiB: rendererMemory?.privateBytes ? Math.round(rendererMemory.privateBytes / 1024) : null,
        workingSetMiB: rendererMemory?.workingSetSize ? Math.round(rendererMemory.workingSetSize / 1024) : null,
        rendererMemoryPeaks: Object.fromEntries(rendererMemoryPeaks), rendererStateSnapshots,
      }, null, 2));
      assert.deepEqual(rendererErrors, [], 'isolated Find produced no uncaught renderer errors');
      await window.webContents.executeJavaScript('(async () => window.markdownVisionReader.getDocument().documentStore.dispose())()');
      assert.equal(sessionCloseCalls, 1, 'isolated Find did not close its native read session');
      safeLog('log', 'Native reader Find diagnostic passed.');
      return;
    }

    if (process.env.MV_NATIVE_DOC_PRINT_ONLY === '1') {
      assert.equal(useDocumentStore, true, 'reader print isolation requires the bounded document-store route');
      memoryPhase = 'reader print preparation';
      const printStarted = performance.now();
      await window.webContents.executeJavaScript(`(() => {
        window.__nativeReaderPrint = null;
        window.__nativeReaderPrintCalls = 0;
        window.__nativeReaderPrintWorkerStarts = 0;
        const NativeWorker = window.Worker;
        window.Worker = new Proxy(NativeWorker, { construct(target, args) {
          window.__nativeReaderPrintWorkerStarts += 1;
          return Reflect.construct(target, args);
        } });
        Object.defineProperty(window, 'print', { configurable: true, value: () => {
          window.__nativeReaderPrintCalls += 1;
          const target = document.querySelector('#printDocument');
          const code = target.querySelector('pre > code.large-code-streamed');
          window.__nativeReaderPrint = {
            printCalls: window.__nativeReaderPrintCalls,
            workerStarts: window.__nativeReaderPrintWorkerStarts,
            sectionCount: target.querySelectorAll('.large-markdown-section').length,
            codeSegmentCount: code?.childElementCount || 0,
            codeTail: code?.lastElementChild?.textContent.slice(-80) || '',
            codeTerminalNewline: code?.closest('pre')?.dataset.codeTerminalNewline === 'true',
            afterCodeHeading: [...target.querySelectorAll('h1')].at(-1)?.textContent || '',
            progress: document.querySelector('#printProgress')?.value ?? null,
            readerMode: !document.body.classList.contains('is-editing'),
          };
          window.Worker = NativeWorker;
          window.dispatchEvent(new Event('afterprint'));
        } });
        document.querySelector('#printButton').click();
      })()`);
      const printDeadline = Date.now() + printTimeoutMs;
      let printCheck = null;
      while (Date.now() < printDeadline) {
        printCheck = await window.webContents.executeJavaScript('window.__nativeReaderPrint');
        if (printCheck) break;
        sampleRendererMemory();
        await delay(25);
      }
      assert.ok(printCheck, 'reader print preparation did not reach the verified window.print stub');
      assert.equal(printCheck.readerMode, true, 'isolated print unexpectedly entered editor mode');
      assert.equal(printCheck.printCalls, 1, 'reader print invokes the verified window.print stub exactly once');
      assert.equal(printCheck.workerStarts, 1, 'reader print starts exactly one render worker');
      if (fixtureKind === 'fenced-code') {
        assert.ok(printCheck.sectionCount > 0, 'reader print did not produce the oversized code document');
        assert.ok(printCheck.codeSegmentCount > 100, 'reader print does not retain oversized code in bounded segments');
        assert.ok(printCheck.codeTail.endsWith('MV-FIXTURE-LAST\n'), 'reader print lost the oversized code tail marker');
        assert.equal(printCheck.codeTerminalNewline, true, 'reader print lost the oversized code terminal newline');
        assert.equal(printCheck.afterCodeHeading, 'After code', 'reader print lost Markdown after the oversized code fence');
      } else {
        assert.ok(printCheck.sectionCount > 100, 'reader print did not produce the large streamed document');
      }
      assert.equal(printCheck.progress, 1, 'reader print progress did not reach completion');
      assert.deepEqual(rendererErrors, [], 'reader print produced an uncaught renderer error');
      const printPreparationMs = Math.round(performance.now() - printStarted);
      await snapshotRendererState('reader print completed');
      const readerState = await window.webContents.executeJavaScript(`(() => {
        const documentState = window.markdownVisionReader.getDocument();
        return { loading: documentState?.loading === true,
          storePresent: Boolean(documentState?.documentStore),
          readerSections: document.querySelector('#markdownOutput')?.childElementCount ?? 0,
          printSections: document.querySelector('#printDocument')?.childElementCount ?? 0,
          printEnabled: !document.querySelector('#printButton')?.disabled,
          readerVirtualPages: typeof readerPageVirtualizer === 'undefined'
            ? null : readerPageVirtualizer?.getStats?.() ?? null };
      })()`);
      assert.equal(readerState.loading, false, 'reader state remains loaded after print preparation');
      assert.equal(readerState.storePresent, true, 'reader print preserves the open document store');
      assert.ok(readerState.readerSections > 0, 'reader print preserves the rendered reader tree');
      assert.equal(readerState.printSections, 0, 'reader-mode print output is cleared after the stub returns');
      assert.equal(readerState.printEnabled, true, 'printing restores the print command after completion');
      assert.ok(readBytes >= fixtureBytes, 'reader print run did not read the complete source file');
      const progressValues = preloadMetrics.progressValues.filter((value, index, values) => index === 0 || value !== values[index - 1]);
      assert.ok(preloadMetrics.firstContentMs !== null && preloadMetrics.complete,
        'reader print run did not complete progressive native loading');
      assert.ok(progressValues.every((value, index, values) => value >= 0 && value <= 1
        && (!index || value >= values[index - 1])), 'native open progress moved backwards before reader print');
      if (progressValues.length) assert.equal(progressValues.at(-1), 1, 'native open progress did not reach completion');
      const rendererPid = window.webContents.getOSProcessId();
      const rendererMemory = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
      safeLog('log', JSON.stringify({
        fixtureBytes, fixtureKind, printOnlyReaderMode: true, nativeReadCalls: readCalls, nativeReadBytes: readBytes,
        loadAndRenderMs, printPreparationMs, printCheck, readerState, rendererErrors,
        privateBytesMiB: rendererMemory?.privateBytes ? Math.round(rendererMemory.privateBytes / 1024) : null,
        workingSetMiB: rendererMemory?.workingSetSize ? Math.round(rendererMemory.workingSetSize / 1024) : null,
        rendererMemoryPeaks: Object.fromEntries(rendererMemoryPeaks), rendererStateSnapshots,
      }, null, 2));
      await window.webContents.executeJavaScript('(async () => window.markdownVisionReader.getDocument().documentStore.dispose())()');
      assert.equal(sessionCloseCalls, 1, 'reader print isolation did not close its native read session');
      safeLog('log', 'Native reader print preparation check passed; native pagination was stubbed.');
      return;
    }

    if (fixtureKind === 'mixed-gfm' || fixtureKind === 'dense-gfm') {
      const structure = await window.webContents.executeJavaScript(`(() => {
        const output = document.querySelector('#markdownOutput');
        return {
          table: Boolean(output.querySelector('table th')),
          task: Boolean(output.querySelector('input[type="checkbox"]')),
          nestedList: Boolean(output.querySelector('li li')),
          quote: Boolean(output.querySelector('blockquote:not(.markdown-alert)')),
          alert: Boolean(output.querySelector('blockquote.markdown-alert-tip')),
          code: output.querySelector('pre code')?.textContent.includes('const bounded = true;') || false,
        };
      })()`);
      assert.deepEqual(structure, { table: true, task: true, nestedList: true, quote: true, alert: true, code: true },
        `the real native mixed-GFM document lost a structure: ${JSON.stringify(structure)}`);
    }

    sampleRendererMemory();
    memoryPhase = 'Find';
    const search = await window.webContents.executeJavaScript(`(async () => {
      const started = Date.now();
      document.querySelector('#searchButton').click();
      const input = document.querySelector('#searchInput');
      input.value = 'MV-FIXTURE-LAST';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline) {
        const highlight = window.CSS?.highlights?.get('markdown-search-active');
        if (highlight?.size) break;
        await new Promise(requestAnimationFrame);
      }
      const active = window.CSS?.highlights?.get('markdown-search-active');
      return { found: active?.size ? [...active][0].toString() : '', count: searchMatchCount,
        elapsedMs: Date.now() - started };
    })()`);
    assert.equal(search.found, 'MV-FIXTURE-LAST', 'Find did not reach the final native-file marker');
    assert.equal(search.count, 1, 'Find did not report the exact final-marker count');
    await snapshotRendererState('reader Find complete');
    if (useDocumentStore) {
      await window.webContents.executeJavaScript(`new Promise((resolve) => {
        const reader = document.querySelector('#readerShell');
        reader.style.scrollBehavior = 'auto';
        const output = document.querySelector('#markdownOutput');
        const last = output?.lastElementChild;
        const walker = last && document.createTreeWalker(last, NodeFilter.SHOW_TEXT);
        let marker = null;
        while (walker?.nextNode()) if (walker.currentNode.data.includes('MV-FIXTURE-LAST')) marker = walker.currentNode;
        marker?.parentElement?.scrollIntoView({ block: 'center' });
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      })`);
    }
    let largeEditSave = null;
    let editHandoff = null;
    const formatTailMarker = fixtureKind !== 'fenced-code';
    if (useDocumentStore) {
      sampleRendererMemory();
      memoryPhase = 'editor hydration';
      editHandoff = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const output = document.querySelector('#markdownOutput');
        const reader = document.querySelector('#readerShell');
        const toggle = document.querySelector('#editorToggle');
        const lastSectionRect = output.lastElementChild?.getBoundingClientRect();
        const scrollPosition = { top: reader.scrollTop, height: reader.scrollHeight, clientHeight: reader.clientHeight,
          lastSectionTop: lastSectionRect?.top ?? null, lastSectionHeight: lastSectionRect?.height ?? null };
        const prototype = Element.prototype;
        const original = prototype.getBoundingClientRect;
        let sectionRectCalls = 0;
        const started = performance.now();
        const timeout = setTimeout(() => {
          prototype.getBoundingClientRect = original;
          reject(new Error('Timed out measuring paged editor entry geometry'));
        }, 60000);
        prototype.getBoundingClientRect = function(...args) {
          if (this.parentElement === output && this.classList?.contains('large-markdown-section')) sectionRectCalls++;
          return original.apply(this, args);
        };
        const synchronousStarted = performance.now();
        try { toggle.click(); }
        catch (error) {
          clearTimeout(timeout);
          prototype.getBoundingClientRect = original;
          reject(error);
          return;
        }
        const synchronousMs = performance.now() - synchronousStarted;
        const finish = () => {
          if (!document.body.classList.contains('is-editing')
              || !document.querySelector('#markdownSource')?.value.length || toggle.disabled) {
            requestAnimationFrame(finish);
            return;
          }
          clearTimeout(timeout);
          prototype.getBoundingClientRect = original;
          resolve({ synchronousMs, transitionMs: performance.now() - started, sectionRectCalls,
            renderedSections: output.childElementCount, scrollPosition });
        };
        requestAnimationFrame(finish);
      })`);
      const sectionGeometryLimit = Math.ceil(Math.log2(Math.max(1, editHandoff.renderedSections))) + 6;
      assert.ok(editHandoff.sectionRectCalls <= sectionGeometryLimit,
        `editor entry inspected ${editHandoff.sectionRectCalls} section rectangles for ${editHandoff.renderedSections} pages; expected at most ${sectionGeometryLimit}`);
      const editorReadyDeadline = Date.now() + 60_000;
      while (Date.now() < editorReadyDeadline) {
        const state = await window.webContents.executeJavaScript(`(() => ({ editing: document.body.classList.contains('is-editing'),
          sourceLength: document.querySelector('#markdownSource')?.value.length || 0,
          disabled: document.querySelector('#editorToggle')?.disabled === true }))()`);
        if (state.editing && state.sourceLength > 0 && !state.disabled) break;
        await delay(25);
      }
      await snapshotRendererState('editor hydrated');
      sampleRendererMemory();
      memoryPhase = 'cross-window selection/format';
      await window.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#searchInput');
        input.value = 'MV-FIXTURE-LAST';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      const matchDeadline = Date.now() + 60_000;
      let selectedMarker = '';
      while (Date.now() < matchDeadline) {
        selectedMarker = await window.webContents.executeJavaScript(`(() => {
          const source = document.querySelector('#markdownSource');
          return source.value.slice(source.selectionStart, source.selectionEnd);
        })()`);
        if (selectedMarker === 'MV-FIXTURE-LAST') break;
        await delay(25);
      }
      assert.equal(selectedMarker, 'MV-FIXTURE-LAST', 'Find did not select the final marker in the bounded editor');
      const markdownViewState = await window.webContents.executeJavaScript(`(() => {
        document.querySelector('.editor-views [data-view="source"]').click();
        return { view: document.querySelector('#editorPanes')?.dataset.view,
          activeElement: document.activeElement?.id || document.activeElement?.tagName || '' };
      })()`);
      assert.equal(markdownViewState.view, 'source', 'keyboard selection test activates the Markdown pane');
      assert.equal(markdownViewState.activeElement, 'markdownSource',
        'the Markdown pane receives focus before testing keyboard-driven window expansion');
      const keyboardSelectionStart = await window.webContents.executeJavaScript(`(() => {
        const source = document.querySelector('#markdownSource');
        const firstCharacter = source.value.slice(0, 1);
        window.__nativeKeyboardSelectionEvents = [];
        const remember = (type) => window.__nativeKeyboardSelectionEvents.push({ type,
          activeElement: document.activeElement?.id || document.activeElement?.tagName || '',
          start: source.selectionStart, end: source.selectionEnd, direction: source.selectionDirection,
          readOnly: source.readOnly, selected: source.value.slice(source.selectionStart, source.selectionEnd) });
        source.addEventListener('focus', () => remember('focus'), { once: true });
        source.addEventListener('select', () => remember('select'));
        source.addEventListener('keyup', () => remember('keyup'));
        document.addEventListener('selectionchange', () => remember('selectionchange'));
        source.focus();
        source.setSelectionRange(0, 1, 'backward');
        remember('setSelectionRange');
        source.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
        return { valueLength: source.value.length, firstCharacter,
          selectionStart: source.selectionStart, selectionEnd: source.selectionEnd,
          selectionDirection: source.selectionDirection,
          activeElement: document.activeElement?.id || document.activeElement?.tagName || '' };
      })()`);
      const keyboardSelectionDeadline = Date.now() + 30_000;
      let keyboardSelection = null;
      while (Date.now() < keyboardSelectionDeadline) {
        keyboardSelection = await window.webContents.executeJavaScript(`(() => {
          const source = document.querySelector('#markdownSource');
          return { valueLength: source.value.length, selected: source.value.slice(source.selectionStart, source.selectionEnd),
            selectionStart: source.selectionStart, selectionEnd: source.selectionEnd,
            direction: source.selectionDirection, readOnly: source.readOnly,
            activeElement: document.activeElement?.id || document.activeElement?.tagName || '',
            events: window.__nativeKeyboardSelectionEvents };
        })()`);
        if (keyboardSelection.selectionStart > 0 && !keyboardSelection.readOnly) break;
        await delay(25);
      }
      assert.ok(keyboardSelection.selectionStart > 0,
        `Shift+Left at a source-window edge did not re-center the bounded window: ${JSON.stringify(keyboardSelection)}`);
      assert.equal(keyboardSelection.valueLength, keyboardSelectionStart.valueLength,
        'a one-character range reuses the fixed-size editor window budget');
      assert.equal(keyboardSelection.selected, keyboardSelectionStart.firstCharacter,
        `keyboard-driven window expansion preserves the existing selection: ${JSON.stringify({
          initialFirstCharacter: keyboardSelectionStart.firstCharacter,
          initialValueLength: keyboardSelectionStart.valueLength,
          selected: keyboardSelection.selected,
          selectionStart: keyboardSelection.selectionStart,
          selectionEnd: keyboardSelection.selectionEnd,
          direction: keyboardSelection.direction,
          readOnly: keyboardSelection.readOnly,
          finalValueLength: keyboardSelection.valueLength,
          initialSelection: [keyboardSelectionStart.selectionStart, keyboardSelectionStart.selectionEnd,
            keyboardSelectionStart.selectionDirection],
          initialActiveElement: keyboardSelectionStart.activeElement,
          finalActiveElement: keyboardSelection.activeElement,
          events: keyboardSelection.events,
        })}`);
      assert.equal(keyboardSelection.direction, 'backward',
        'keyboard-driven window expansion preserves selection direction');
      const selectionStartLength = await window.webContents.executeJavaScript(`(() => {
        const source = document.querySelector('#markdownSource');
        const selected = source.value;
        let hash = 2166136261;
        for (let index = 0; index < selected.length; index += 1) {
          hash = Math.imul(hash ^ selected.charCodeAt(index), 16777619);
        }
        window.__nativePagedSelectionHash = hash >>> 0;
        source.setSelectionRange(0, selected.length, 'backward');
        source.dispatchEvent(new Event('select', { bubbles: true }));
        return selected.length;
      })()`);
      const selectionExpansionDeadline = Date.now() + 60_000;
      let expandedSelection = null;
      while (Date.now() < selectionExpansionDeadline) {
        expandedSelection = await window.webContents.executeJavaScript(`(() => {
          const source = document.querySelector('#markdownSource');
          const selected = source.value.slice(source.selectionStart, source.selectionEnd);
          let hash = 2166136261;
          for (let index = 0; index < selected.length; index += 1) {
            hash = Math.imul(hash ^ selected.charCodeAt(index), 16777619);
          }
          return { valueLength: source.value.length, selectedLength: selected.length,
            direction: source.selectionDirection, selectionMatches: (hash >>> 0) === window.__nativePagedSelectionHash };
        })()`);
        if (expandedSelection.valueLength > selectionStartLength) break;
        await delay(25);
      }
      assert.ok(expandedSelection.valueLength > selectionStartLength,
        `paged selection window did not expand: ${JSON.stringify(expandedSelection)}`);
      assert.equal(expandedSelection.selectedLength, selectionStartLength,
        'selection expansion preserves the full selected range length');
      assert.equal(expandedSelection.direction, 'backward', 'selection expansion preserves anchor/focus direction');
      assert.equal(expandedSelection.selectionMatches, true, 'selection expansion preserves exact selected source text');
      assert.ok(expandedSelection.valueLength <= 512 * 1024 + 2,
        'cross-window selection stays within the editor memory cap');
      const extendedSelection = await window.webContents.executeJavaScript(`(() => {
        const source = document.querySelector('#markdownSource');
        const start = source.selectionStart - 1;
        const end = source.selectionEnd;
        const selected = source.value.slice(start, end);
        let expectedHash = 2166136261;
        for (let index = 0; index < selected.length; index += 1) {
          expectedHash = Math.imul(expectedHash ^ selected.charCodeAt(index), 16777619);
        }
        source.setSelectionRange(start, end, 'backward');
        source.dispatchEvent(new Event('select', { bubbles: true }));
        const actual = source.value.slice(source.selectionStart, source.selectionEnd);
        let actualHash = 2166136261;
        for (let index = 0; index < actual.length; index += 1) {
          actualHash = Math.imul(actualHash ^ actual.charCodeAt(index), 16777619);
        }
        return { selectedLength: source.selectionEnd - source.selectionStart,
          selectionMatches: (actualHash >>> 0) === (expectedHash >>> 0) };
      })()`);
      assert.equal(extendedSelection.selectedLength, selectionStartLength + 1,
        'the selection can extend into source loaded from the adjacent window');
      assert.equal(extendedSelection.selectionMatches, true,
        'the extended selection includes exact source text across the original window boundary');
      if (fixtureKind === 'fenced-code') {
        const boundaryFormatGuard = await window.webContents.executeJavaScript(`(() => {
          const source = document.querySelector('#markdownSource');
          const boundary = source.selectionStart + 1;
          const start = boundary - 5;
          const end = boundary + 5;
          const selected = source.value.slice(start, end);
          const incompleteLeadingLine = source.value.lastIndexOf('\\n', Math.max(0, start - 1)) < 0;
          window.__nativeBoundaryFormatSource = source.value;
          source.setSelectionRange(start, end);
          document.querySelector('#editorTools [data-command="bold"]').click();
          return { selected, incompleteLeadingLine };
        })()`);
        assert.equal(boundaryFormatGuard.selected, 'xxxxxxxxxx',
          'the long-line boundary fixture selects code text at its paged window edge');
        assert.equal(boundaryFormatGuard.incompleteLeadingLine, true,
          'the boundary selection lacks its preceding source line');
        await delay(500);
        const boundaryFormatAfter = await window.webContents.executeJavaScript(`(() => ({
          unchanged: document.querySelector('#markdownSource')?.value === window.__nativeBoundaryFormatSource,
          dirty: window.markdownVisionReader.hasUnsavedChanges(),
          readOnly: document.querySelector('#markdownSource')?.readOnly,
        }))()`);
        assert.equal(boundaryFormatAfter.unchanged && !boundaryFormatAfter.dirty && !boundaryFormatAfter.readOnly, true,
          'inline formatting safely leaves a selection unchanged when its long source line crosses an unknown window edge');
      } else {
      const boundaryFormatting = await window.webContents.executeJavaScript(`(() => {
        const source = document.querySelector('#markdownSource');
        const boundary = source.selectionStart + 1;
        const start = boundary - 5;
        const end = boundary + 5;
        const selected = source.value.slice(start, end);
        source.setSelectionRange(start, end);
        document.querySelector('#editorTools [data-command="bold"]').click();
        return { selected, formattedText: selected.trim(), start, end };
      })()`);
      const boundaryEditableDeadline = Date.now() + 30_000;
      while (Date.now() < boundaryEditableDeadline) {
        const readOnly = await window.webContents.executeJavaScript('document.querySelector("#markdownSource").readOnly');
        if (!readOnly) break;
        await delay(25);
      }
      const boundaryFormatDeadline = Date.now() + 30_000;
      let boundaryFormatState = null;
      while (Date.now() < boundaryFormatDeadline) {
        boundaryFormatState = await window.webContents.executeJavaScript(`(() => ({
          formatted: document.querySelector('#markdownSource')?.value.includes(${JSON.stringify(`**${boundaryFormatting.formattedText}**`)}),
          saveDisabled: document.querySelector('#editorSave')?.disabled === true,
          readOnly: document.querySelector('#markdownSource')?.readOnly,
          selected: ${JSON.stringify(boundaryFormatting.selected)},
          error: document.querySelector('#editorSaveError')?.textContent || '',
        }))()`);
        if (boundaryFormatState.formatted && !boundaryFormatState.saveDisabled) break;
        await delay(25);
      }
      assert.equal(boundaryFormatState?.formatted && !boundaryFormatState.saveDisabled, true,
        `bold formatting did not commit for text crossing the original window boundary: ${JSON.stringify(boundaryFormatState)}`);
      await window.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"undo\\"]").click()');
      const boundaryUndoDeadline = Date.now() + 30_000;
      let boundaryUndoState = null;
      while (Date.now() < boundaryUndoDeadline) {
        boundaryUndoState = await window.webContents.executeJavaScript(`(() => ({
          plain: !document.querySelector('#markdownSource')?.value.includes(${JSON.stringify(`**${boundaryFormatting.formattedText}**`)}),
          dirty: window.markdownVisionReader.hasUnsavedChanges(),
        }))()`);
        if (boundaryUndoState.plain) break;
        await delay(25);
      }
      assert.equal(boundaryUndoState?.plain, true,
        'undo removes the boundary-spanning formatting without losing the surrounding source');
      await window.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"redo\\"]").click()');
      const boundaryRedoDeadline = Date.now() + 30_000;
      let boundaryRedoState = null;
      while (Date.now() < boundaryRedoDeadline) {
        boundaryRedoState = await window.webContents.executeJavaScript(`(() => ({
          formatted: document.querySelector('#markdownSource')?.value.includes(${JSON.stringify(`**${boundaryFormatting.formattedText}**`)}),
          saveDisabled: document.querySelector('#editorSave')?.disabled === true,
        }))()`);
        if (boundaryRedoState.formatted && !boundaryRedoState.saveDisabled) break;
        await delay(25);
      }
      assert.equal(boundaryRedoState?.formatted && !boundaryRedoState.saveDisabled, true,
        'redo restores the boundary-spanning format before Save');
      }
      await snapshotRendererState('cross-window selection and formatting');
      sampleRendererMemory();
      memoryPhase = 'tail Find/edit';
      await window.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#searchInput');
        input.value = 'MV-FIXTURE-LAST';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      const tailSearchDeadline = Date.now() + 60_000;
      let tailSelection = '';
      while (Date.now() < tailSearchDeadline) {
        tailSelection = await window.webContents.executeJavaScript(`(() => {
          const source = document.querySelector('#markdownSource');
          return source.value.slice(source.selectionStart, source.selectionEnd);
        })()`);
        if (tailSelection === 'MV-FIXTURE-LAST') break;
        await delay(25);
      }
      assert.equal(tailSelection, 'MV-FIXTURE-LAST',
        'Find returns to the document tail after boundary formatting and undo/redo');
      await window.webContents.executeJavaScript(`(() => {
        const source = document.querySelector('#markdownSource');
        const start = source.value.lastIndexOf('MV-FIXTURE-LAST');
        source.setSelectionRange(start, start + 'MV-FIXTURE-LAST'.length);
        source.dispatchEvent(new Event('select', { bubbles: true }));
      })()`);
      await window.webContents.executeJavaScript(`(() => {
        const source = document.querySelector('#markdownSource');
        source.setRangeText('MV-FIXTURE-EDITED', source.selectionStart, source.selectionEnd, 'end');
        source.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      const dirtyDeadline = Date.now() + 30_000;
      while (Date.now() < dirtyDeadline) {
        const state = await window.webContents.executeJavaScript(`(() => ({
          dirty: window.markdownVisionReader.hasUnsavedChanges(),
          saveDisabled: document.querySelector('#editorSave')?.disabled === true,
        }))()`);
        if (state.dirty && !state.saveDisabled) break;
        await delay(25);
      }
      const saveReady = await window.webContents.executeJavaScript(`(() => ({
        dirty: window.markdownVisionReader.hasUnsavedChanges(),
        saveDisabled: document.querySelector('#editorSave')?.disabled === true,
      }))()`);
      assert.equal(saveReady.dirty && !saveReady.saveDisabled, true,
        `the paged edit did not settle before Save: ${JSON.stringify(saveReady)}`);
      if (formatTailMarker) {
        await window.webContents.executeJavaScript(`(() => {
          const source = document.querySelector('#markdownSource');
          const text = 'MV-FIXTURE-EDITED';
          const start = source.value.lastIndexOf(text);
          source.setSelectionRange(start, start + text.length);
          document.querySelector('#editorTools [data-command="bold"]').click();
        })()`);
        const formatDeadline = Date.now() + 30_000;
        let formatState = null;
        while (Date.now() < formatDeadline) {
          formatState = await window.webContents.executeJavaScript(`(() => ({
            formatted: document.querySelector('#markdownSource')?.value.includes('**MV-FIXTURE-EDITED**') === true,
            saveDisabled: document.querySelector('#editorSave')?.disabled === true,
          }))()`);
          if (formatState.formatted && !formatState.saveDisabled) break;
          await delay(25);
        }
        assert.equal(formatState?.formatted && !formatState.saveDisabled, true,
          `large-document bold formatting did not commit to its source revision: ${JSON.stringify(formatState)}`);
      }
      await snapshotRendererState('tail edit ready to save');
      sampleRendererMemory();
      memoryPhase = 'streamed Save/rebind';
      await window.webContents.executeJavaScript('document.querySelector("#editorSave").click()');
      const saveDeadline = Date.now() + 180_000;
      let saveState = null;
      while (Date.now() < saveDeadline) {
        saveState = await window.webContents.executeJavaScript(`(() => {
          const documentState = window.markdownVisionReader.getDocument();
          return { dirty: window.markdownVisionReader.hasUnsavedChanges(),
            revision: documentState?.documentStore?.revision,
            length: documentState?.documentStore?.length,
            error: document.querySelector('#editorSaveError')?.textContent || '' };
        })()`);
        if (!saveState.dirty && saveState.revision === 0) break;
        if (saveState.error) break;
        await delay(25);
      }
      assert.equal(saveState?.dirty, false, `large-document Save did not finish: ${JSON.stringify(saveState)}`);
      assert.equal(saveState?.revision, 0, 'the reopened store is the new saved baseline');
      const boundaryFormatDelta = fixtureKind === 'fenced-code' ? 0 : 4;
      const tailFormatDelta = formatTailMarker ? 4 : 0;
      const replacementDelta = Buffer.byteLength('MV-FIXTURE-EDITED') - Buffer.byteLength('MV-FIXTURE-LAST');
      const expectedEditedLength = fixtureBytes + boundaryFormatDelta + tailFormatDelta + replacementDelta;
      assert.equal(saveState?.length, expectedEditedLength, 'the reopened document includes the longer edit');
      await snapshotRendererState('streamed Save and rebind complete');
      sampleRendererMemory();
      memoryPhase = 'post-Save undo/redo';
      await window.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"undo\\"]").click()');
      const savedUndoDeadline = Date.now() + 30_000;
      let savedUndoState = null;
      while (Date.now() < savedUndoDeadline) {
        savedUndoState = await window.webContents.executeJavaScript(`(() => ({
          plainEdited: document.querySelector('#markdownSource')?.value.includes('MV-FIXTURE-EDITED') === true
            && !document.querySelector('#markdownSource')?.value.includes('**MV-FIXTURE-EDITED**'),
          originalRestored: document.querySelector('#markdownSource')?.value.includes('MV-FIXTURE-LAST') === true
            && !document.querySelector('#markdownSource')?.value.includes('MV-FIXTURE-EDITED'),
          dirty: window.markdownVisionReader.hasUnsavedChanges(),
          readOnly: document.querySelector('#markdownSource')?.readOnly,
          error: document.querySelector('#editorSaveError')?.textContent || '',
        }))()`);
        if ((formatTailMarker ? savedUndoState.plainEdited : savedUndoState.originalRestored)
            && savedUndoState.dirty && !savedUndoState.readOnly) break;
        if (savedUndoState.error) break;
        await delay(25);
      }
      assert.equal(Boolean(savedUndoState && (formatTailMarker ? savedUndoState.plainEdited : savedUndoState.originalRestored)
        && savedUndoState.dirty && !savedUndoState.readOnly), true,
      `undo after physical Save/rebind did not restore the expected marker: ${JSON.stringify(savedUndoState)}`);
      await window.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"redo\\"]").click()');
      const savedRedoDeadline = Date.now() + 30_000;
      let savedRedoState = null;
      while (Date.now() < savedRedoDeadline) {
        savedRedoState = await window.webContents.executeJavaScript(`(() => ({
          formatted: document.querySelector('#markdownSource')?.value.includes('**MV-FIXTURE-EDITED**') === true,
          plainEdited: document.querySelector('#markdownSource')?.value.includes('MV-FIXTURE-EDITED') === true
            && !document.querySelector('#markdownSource')?.value.includes('**MV-FIXTURE-EDITED**'),
          dirty: window.markdownVisionReader.hasUnsavedChanges(),
          readOnly: document.querySelector('#markdownSource')?.readOnly,
          error: document.querySelector('#editorSaveError')?.textContent || '',
        }))()`);
        if ((formatTailMarker ? savedRedoState.formatted : savedRedoState.plainEdited)
            && savedRedoState.dirty && !savedRedoState.readOnly) break;
        if (savedRedoState.error) break;
        await delay(25);
      }
      assert.equal(Boolean(savedRedoState && (formatTailMarker ? savedRedoState.formatted : savedRedoState.plainEdited)
        && savedRedoState.dirty && !savedRedoState.readOnly), true,
        `redo after physical Save/rebind did not restore the expected marker: ${JSON.stringify(savedRedoState)}`);
      await snapshotRendererState('post-Save undo and redo');
      sampleRendererMemory();
      memoryPhase = 'post-Save uncached reads';
      largeEditSave = await window.webContents.executeJavaScript(`(async () => {
        const documentState = window.markdownVisionReader.getDocument();
        const tail = await documentState.documentStore.readTextRange(documentState.documentStore.length - 64,
          documentState.documentStore.length);
        const middleOffset = Math.floor(${fixtureBytes} / 2);
        const middle = await documentState.documentStore.readTextRange(Math.max(0, middleOffset - 64),
          middleOffset + 64);
        return { tail, middle, length: documentState.documentStore.length };
      })()`);
      largeEditSave.editHandoff = editHandoff;
      assert.equal(formatTailMarker
        ? largeEditSave.tail.includes('**MV-FIXTURE-EDITED**')
        : largeEditSave.tail.includes('MV-FIXTURE-EDITED') && !largeEditSave.tail.includes('**MV-FIXTURE-EDITED**'),
      true, 'the final source edit survived atomic Save and reopen');
      assert.ok(largeEditSave.middle.includes('MV-FIXTURE-MIDDLE'),
        `an uncached range still reads after the old store is disposed: ${JSON.stringify(largeEditSave.middle)}`);
      assert.equal(largeEditSave.length, expectedEditedLength);
    }
    let fencedCodeState = null;
    if (fixtureKind === 'fenced-code') {
      fencedCodeState = await window.webContents.executeJavaScript(`(() => {
        const pre = document.querySelector('#markdownOutput pre');
        const code = pre?.querySelector(':scope > code');
        let copyCloneCalls = 0;
        if (pre) pre.cloneNode = () => { copyCloneCalls += 1; throw new Error('oversized code was cloned'); };
        pre?.querySelector('.code-copy-button')?.click();
        return {
          info: pre?.dataset.codeInfo,
          terminalNewline: pre?.dataset.codeTerminalNewline === 'true',
          codeChunkCount: code?.childNodes.length || 0,
          lastChunkEndsWithMarker: code?.lastChild?.textContent?.endsWith('MV-FIXTURE-LAST\\n') || false,
          afterHeading: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent || '',
          copyStatus: document.getElementById('codeCopyStatus')?.textContent || '',
          copyCloneCalls,
        };
      })()`);
      assert.equal(fencedCodeState.info, 'text', 'native oversized fence lost its code-language info');
      assert.equal(fencedCodeState.terminalNewline, true, 'native oversized fence lost its final code newline');
      assert.ok(fencedCodeState.codeChunkCount > 100, 'native oversized fence was not retained as bounded text chunks');
      assert.equal(fencedCodeState.lastChunkEndsWithMarker, true, 'the final code chunk lost the searchable marker');
      assert.equal(fencedCodeState.afterHeading, 'After code', 'Markdown after the native oversized fence did not render');
      assert.equal(fencedCodeState.copyStatus, 'Could not copy code', 'oversized code copy should fail without attempting to materialize the whole block');
      assert.equal(fencedCodeState.copyCloneCalls, 0, 'copying a gigabyte code block must not clone its DOM');
    }
    let printCheck = null;
    let readerTailAfterPrint = null;
    if (useDocumentStore && process.env.MV_NATIVE_DOC_PRINT === '1') {
      sampleRendererMemory();
      memoryPhase = 'print preparation';
      await window.webContents.executeJavaScript(`(() => {
        window.__nativeCheckPrint = null;
        window.__nativeCheckPrintCalls = 0;
        window.__nativePrintWorkerStarts = 0;
        const NativeWorker = window.Worker;
        window.Worker = new Proxy(NativeWorker, { construct(target, args) {
          window.__nativePrintWorkerStarts += 1;
          return Reflect.construct(target, args);
        } });
        Object.defineProperty(window, 'print', { configurable: true, value: () => {
          window.__nativeCheckPrintCalls += 1;
          const target = document.querySelector('#printDocument');
          const code = target.querySelector('pre > code.large-code-streamed');
          window.__nativeCheckPrint = {
            sectionCount: target.querySelectorAll('.large-markdown-section').length,
            tail: target.lastElementChild?.textContent.slice(-80) || '',
            printCalls: window.__nativeCheckPrintCalls,
            workerStarts: window.__nativePrintWorkerStarts,
            codeSegmentCount: code?.childElementCount || 0,
            codeTail: code?.lastElementChild?.textContent.slice(-80) || '',
            codeTerminalNewline: code?.closest('pre')?.dataset.codeTerminalNewline === 'true',
            afterCodeHeading: [...target.querySelectorAll('h1')].at(-1)?.textContent || '',
            disclosureOpen: target.querySelector('details')?.open ?? null,
            progress: document.querySelector('#printProgress')?.value ?? null,
          };
          window.Worker = NativeWorker;
          window.dispatchEvent(new Event('afterprint'));
        } });
        document.querySelector('#printButton').click();
      })()`);
      const printDeadline = Date.now() + printTimeoutMs;
      while (Date.now() < printDeadline) {
        printCheck = await window.webContents.executeJavaScript('window.__nativeCheckPrint');
        if (printCheck) break;
        await delay(25);
      }
      assert.ok(printCheck, 'large-document print preparation did not reach the print surface');
      assert.ok(printCheck.sectionCount > (fixtureKind === 'fenced-code' ? 0 : 100),
        'large-document print did not retain the expected streamed output sections');
      assert.equal(printCheck.printCalls, 1, 'the native print bridge is invoked exactly once');
      assert.equal(printCheck.workerStarts, 1, 'one store-backed print request starts exactly one renderer worker');
      if (fixtureKind === 'fenced-code') {
        assert.ok(printCheck.codeSegmentCount > 100, 'store print did not retain oversized code in bounded segments');
        assert.ok(printCheck.codeTail.endsWith(formatTailMarker ? '**MV-FIXTURE-EDITED**\n' : 'MV-FIXTURE-EDITED\n'),
          'store print lost the edited tail inside the oversized code fence');
        assert.equal(printCheck.codeTerminalNewline, true, 'store print lost the oversized code final newline');
        assert.equal(printCheck.afterCodeHeading, 'After code', 'store print lost Markdown following the oversized code fence');
      } else {
        assert.ok(printCheck.tail.includes('MV-FIXTURE-EDITED'), 'printed output lost the post-save final marker');
      }
      assert.equal(printCheck.disclosureOpen, fixtureKind === 'fenced-code' ? null : true,
        'print preparation preserves or expands disclosure content for printing');
      assert.equal(printCheck.progress, 1, 'large-document print progress reaches completion');
      await snapshotRendererState('print preparation complete');
      const cleanupDeadline = Date.now() + 10_000;
      const printSourceCodeUnits = await window.webContents.executeJavaScript(
        'window.markdownVisionReader.getDocument()?.documentStore?.length ?? 0');
      const shouldReusePrintTree = printSourceCodeUnits <= 32 * 1024 * 1024;
      let printRetained = false;
      let printCleanup = null;
      while (Date.now() < cleanupDeadline) {
        printCleanup = await window.webContents.executeJavaScript(`(() => ({
          printEnabled: !document.querySelector('#printButton')?.disabled,
          childCount: document.querySelector('#printDocument')?.childElementCount ?? -1,
        }))()`);
        if (printCleanup.printEnabled && (shouldReusePrintTree
            ? printCleanup.childCount > (fixtureKind === 'fenced-code' ? 0 : 100)
            : printCleanup.childCount === 0)) break;
        await delay(25);
      }
      printRetained = Boolean(printCleanup?.printEnabled && printCleanup.childCount > 0);
      assert.equal(printRetained, shouldReusePrintTree,
        'large print DOM is discarded and small print DOM alone is eligible for Reader reuse');

      await window.webContents.executeJavaScript(`(() => {
        window.__nativeReaderRestore = null;
        document.addEventListener('markdownvision:largedocumentrendered', (event) => {
          window.__nativeReaderRestore = event.detail || {};
        }, { once: true });
      })()`);
      memoryPhase = 'reader restoration';
      await window.webContents.executeJavaScript('document.querySelector("#editorToggle").click()');
      const readerDeadline = Date.now() + readerRestoreTimeoutMs;
      let readerRestored = false;
      let readerRestoreState = null;
      while (Date.now() < readerDeadline) {
        readerRestoreState = await window.webContents.executeJavaScript(`(async () => {
          const documentState = window.markdownVisionReader.getDocument();
          const store = documentState?.documentStore;
          const ready = !document.body.classList.contains('is-editing') && documentState?.loading !== true;
          const tailSource = ready && store?.length
            ? await store.readTextRange(Math.max(0, store.length - 256), store.length) : '';
          return { editing: document.body.classList.contains('is-editing'), loading: documentState?.loading === true,
            partial: documentState?.partial === true, sourceLength: documentState?.sourceLength ?? null,
            readerSections: document.querySelector('#markdownOutput')?.childElementCount ?? 0,
            printSections: document.querySelector('#printDocument')?.childElementCount ?? 0,
            tailSource,
            openStatusHidden: document.querySelector('#documentOpenStatus')?.hidden ?? null,
            openStatus: document.querySelector('#documentOpenLabel')?.textContent || '',
            toggleDisabled: document.querySelector('#editorToggle')?.disabled === true,
            readerVirtualPages: typeof readerPageVirtualizer === 'undefined'
              ? null : readerPageVirtualizer?.getStats?.() ?? null,
            restoreEvent: window.__nativeReaderRestore };
        })()`);
        readerRestored = !readerRestoreState.editing && !readerRestoreState.loading
          && readerRestoreState.tailSource.includes('MV-FIXTURE-EDITED');
        if (readerRestored) break;
        await delay(25);
      }
      assert.equal(readerRestored, true,
        `returning to the reader restores the saved source after print: ${JSON.stringify(readerRestoreState)}`);
      const restoredTailPage = await window.webContents.executeJavaScript(`(async () => {
        const virtualizer = typeof readerPageVirtualizer === 'undefined' ? null : readerPageVirtualizer;
        const record = virtualizer?.records?.at(-1) || null;
        const pin = record ? virtualizer.pinPageIndex(record.pageIndex) : null;
        try {
          const section = record
            ? await virtualizer.restorePageIndex(record.pageIndex)
            : document.querySelector('#markdownOutput')?.lastElementChild;
          return { pageIndex: record?.pageIndex ?? null,
            renderedTail: section?.textContent?.slice(-256) || '',
            virtualized: record?.virtual === true };
        } finally {
          if (pin) virtualizer.releasePagePin(pin);
        }
      })()`);
      assert.ok(restoredTailPage.renderedTail.includes('MV-FIXTURE-EDITED'),
        `the Reader can restore and display its saved tail after print: ${JSON.stringify(restoredTailPage)}`);
      readerTailAfterPrint = true;
      const readerRestore = await window.webContents.executeJavaScript('window.__nativeReaderRestore');
      assert.equal(Boolean(readerRestore?.reusedPreparedPrintDocument), shouldReusePrintTree,
        'Reader restoration reuses the cached tree only for small print sources');
      sampleRendererMemory();
      const readerDisclosureOpen = await window.webContents.executeJavaScript(
        'document.querySelector("#markdownOutput details")?.open ?? null');
      assert.equal(readerDisclosureOpen, fixtureKind === 'fenced-code' ? null : false,
        'reader restoration preserves the authored disclosure state');
      const readerTransfer = await window.webContents.executeJavaScript(`(() => ({
        printChildCount: document.querySelector('#printDocument')?.childElementCount ?? -1,
        readerChildCount: document.querySelector('#markdownOutput')?.childElementCount ?? 0,
      }))()`);
      assert.equal(readerTransfer.printChildCount, 0, 'reader restoration moves the prepared print nodes instead of copying them');
      assert.ok(readerTransfer.readerChildCount > (fixtureKind === 'fenced-code' ? 0 : 100),
        'the prepared document tree is restored to the reader');
      if (fixtureKind !== 'fenced-code') {
        const virtualizerDeadline = Date.now() + 90_000;
        let virtualPages = null;
        while (Date.now() < virtualizerDeadline) {
          virtualPages = await window.webContents.executeJavaScript(`(() => {
            return typeof readerPageVirtualizer === 'undefined' ? null : readerPageVirtualizer?.getStats?.() ?? null;
          })()`);
          if (virtualPages?.pages > 24 && virtualPages.residentPages <= 40) break;
          await delay(100);
        }
        assert.ok(virtualPages?.pages > 24, 'restored print output is registered with the Reader page virtualizer');
        assert.ok(virtualPages.residentPages <= 40,
          'Reader eviction restores the bounded resident-page window after adopting print output');
      }
      await snapshotRendererState('reader restoration complete');
    }
    documentState.readerHasLastMarker = readerTailAfterPrint ?? await window.webContents.executeJavaScript(
      '(() => { const output = document.querySelector("#markdownOutput"); const code = output?.querySelector("pre > code.large-code-streamed"); const tail = code?.lastElementChild?.textContent || output?.lastElementChild?.textContent || ""; return tail.slice(-128).includes("MV-FIXTURE-EDITED") || tail.slice(-128).includes("MV-FIXTURE-LAST"); })()');
    assert.ok(readBytes >= fixtureBytes, 'native reads did not cover the complete file');
    if (!useDocumentStore) assert.equal(readBytes, fixtureBytes, 'the full-source route should read the file once');
    assert.deepEqual(rendererErrors, [], 'large-file editing and formatting produce no uncaught renderer errors');
    sampleRendererMemory();
    if (useDocumentStore) {
      await window.webContents.executeJavaScript('(async () => window.markdownVisionReader.getDocument().documentStore.dispose())()');
    }
    assert.equal(sessionCloseCalls, 1, 'the native file session was not closed after the document operation');

    const progressValues = preloadMetrics.progressValues.filter((value, index, values) => index === 0 || value !== values[index - 1]);
    assert.ok(preloadMetrics.firstContentMs !== null, 'the native path did not show content before finishing the load');
    assert.equal(preloadMetrics.complete, true, 'the preload did not observe successful document completion');
    assert.ok(progressValues.every((value, index, values) => value >= 0 && value <= 1
      && (!index || value >= values[index - 1])), 'native load and render progress moved backwards');
    if (progressValues.length) assert.equal(progressValues.at(-1), 1, 'native load and render progress did not reach 100%');
    const readProgress = preloadMetrics.phaseProgress.reading;
    assert.ok(readProgress && readProgress.lastValue >= 0.099 && readProgress.lastValue <= 0.101,
      `the size-aware reading phase should end at 10%, got ${readProgress?.lastValue}`);
    assert.ok(preloadMetrics.phaseProgress.rendering?.firstValue >= readProgress.lastValue,
      'render progress started below the completed reading phase');
    const progressUpdateBudget = Math.ceil(preloadMetrics.loadFinishedMs / 25) + 20;
    assert.ok(progressValues.length <= progressUpdateBudget, 'native progress updates exceeded the responsiveness budget');
    const rendererPid = window.webContents.getOSProcessId();
    const rendererMemory = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
    safeLog('log', JSON.stringify({
      fixtureBytes,
      fixtureKind,
      nativeReadCalls: readCalls,
      nativeReadBytes: readBytes,
      nativeSessionCloseCalls: sessionCloseCalls,
      rendererErrors,
      loadAndRenderMs,
      searchMs: search.elapsedMs,
      searchFound: search.found,
      searchCount: search.count,
      largeEditSave,
      printCheck,
      fencedCodeState,
      documentState,
      preloadMetrics: {
        firstContentMs: preloadMetrics.firstContentMs,
        loadFinishedMs: preloadMetrics.loadFinishedMs,
        complete: preloadMetrics.complete,
        progressUpdateCount: progressValues.length,
        progressUpdateBudget,
        progressFirstValue: progressValues.at(0) ?? null,
        progressFinalValue: progressValues.at(-1) ?? null,
        progressMonotonic: true,
        progressTimeline: preloadMetrics.progressTimeline,
        phaseProgress: preloadMetrics.phaseProgress,
        phaseTransitions: preloadMetrics.phaseTransitions,
        maxEventLoopDelayMs: preloadMetrics.maxEventLoopDelayMs,
      },
      privateBytesMiB: rendererMemory?.privateBytes ? Math.round(rendererMemory.privateBytes / 1024) : null,
      workingSetMiB: rendererMemory?.workingSetSize ? Math.round(rendererMemory.workingSetSize / 1024) : null,
      rendererMemoryPeaks: Object.fromEntries(rendererMemoryPeaks),
      rendererStateSnapshots,
    }, null, 2));
    safeLog('log', `${fixtureBytes.toLocaleString()}-byte native Electron open, render, progress, and Find check passed.`);
  } finally {
    if (memorySampler) clearInterval(memorySampler);
    if (sessionOwner !== null) await sessions.close(sessionOwner).catch(() => {});
    window.destroy();
    app.quit();
  }
}).catch((error) => {
  safeLog('error', error.stack || String(error));
  process.exitCode = 1;
  app.quit();
});
