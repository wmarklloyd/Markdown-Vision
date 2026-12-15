'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { app, BrowserWindow } = require('electron');
const { installSafeConsole } = require('../safe-console.cjs');

const safeLog = installSafeConsole();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const byteLength = Number(process.env.MV_LARGE_DOCUMENT_TEST_BYTES || 100_000_000);
if (!Number.isSafeInteger(byteLength) || byteLength < 4096) {
  throw new RangeError('MV_LARGE_DOCUMENT_TEST_BYTES must be a safe integer of at least 4096 bytes');
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, backgroundThrottling: false },
  });
  window.webContents.on('console-message', (event) => safeLog('log', event.message));
  window.webContents.on('render-process-gone', (_event, details) => safeLog('error', `Renderer exited: ${JSON.stringify(details)}`));
  try {
    await window.loadFile(require('node:path').resolve(__dirname, '../../src/web/index.html'));
    const result = await window.webContents.executeJavaScript(`(async () => {
      const assert = (condition, message) => { if (!condition) throw new Error(message); };
      const started = performance.now();
      const byteLength = ${byteLength};
      const chunkBytes = 256 * 1024;
      const pattern = new TextEncoder().encode(('Markdown Vision keeps this paragraph readable and searchable. ').repeat(128) + '\\n\\n');
      const markers = [
        { text: 'MV-FIXTURE-FIRST', offset: 128 },
        { text: 'MV-FIXTURE-MIDDLE', offset: Math.floor(byteLength / 2) + 128 },
        { text: 'MV-FIXTURE-LAST', offset: byteLength - 2048 },
      ].map((marker) => ({ ...marker, bytes: new TextEncoder().encode(marker.text) }));
      let rangeReads = 0;
      let indexProgressEvents = 0;
      let firstPageMs = null;
      let previewMs = null;
      let renderedBatchBytes = 0;
      let lastRenderMilestone = 0;
      document.addEventListener('markdownvision:largedocumentbatch', (event) => {
        renderedBatchBytes = event.detail.sourceEnd;
        if (renderedBatchBytes - lastRenderMilestone >= 10_000_000) {
          lastRenderMilestone = renderedBatchBytes;
          console.log('[large document UI] rendered', renderedBatchBytes, 'of', byteLength, 'chars');
        }
      });
      let store;
      const progress = document.querySelector('#documentOpenProgress');
      const nativeProgressValue = Object.getOwnPropertyDescriptor(HTMLProgressElement.prototype, 'value');
      const renderProgress = [];
      Object.defineProperty(progress, 'value', {
        configurable: true,
        get() { return nativeProgressValue.get.call(this); },
        set(value) { nativeProgressValue.set.call(this, value); renderProgress.push(value); },
      });
      const renderStarted = () => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Large-document UI render timed out')), 600_000);
        document.addEventListener('markdownvision:largedocumentrendered', () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timer);
          reject(new Error('Large-document UI render failed: ' + (event.detail?.message || 'unknown error')));
        }, { once: true });
      });
      const renderDone = renderStarted();
      store = window.MarkdownVisionOpenDocumentStore.OpenDocumentStore.open({
        byteLength,
        chunkBytes,
        async readRange(offset) {
          rangeReads += 1;
          const length = Math.min(chunkBytes, byteLength - offset);
          const bytes = new Uint8Array(length);
          let copied = 0;
          let patternOffset = offset % pattern.length;
          while (copied < length) {
            const count = Math.min(length - copied, pattern.length - patternOffset);
            bytes.set(pattern.subarray(patternOffset, patternOffset + count), copied);
            copied += count;
            patternOffset = 0;
          }
          const end = offset + length;
          for (const marker of markers) {
            const overlapStart = Math.max(offset, marker.offset);
            const overlapEnd = Math.min(end, marker.offset + marker.bytes.length);
            if (overlapStart < overlapEnd) {
              bytes.set(marker.bytes.subarray(overlapStart - marker.offset, overlapEnd - marker.offset), overlapStart - offset);
            }
          }
          return bytes;
        },
      }, {
        cacheBytes: 8 * 1024 * 1024,
        onProgress() { indexProgressEvents += 1; },
        onPage({ text }) {
          if (firstPageMs === null) firstPageMs = performance.now() - started;
          if (previewMs !== null || text.length < 8 * 1024) return;
          let end = Math.min(text.length, 64 * 1024);
          const line = text.lastIndexOf('\\n', end);
          if (line > 0) end = line + 1;
          const preview = text.slice(0, end);
          window.markdownVisionReader.showDocument(preview, '100mb-ui-check.md', '100mb-ui-check', '', false, {
            loading: true, partial: true, preview: true, partialContent: preview,
          });
          previewMs = performance.now() - started;
          console.log('[large document UI] first preview shown at', Math.round(previewMs), 'ms');
        },
      });
      await store.ready;
      console.log('[large document UI] index ready after', Math.round(performance.now() - started), 'ms');
      assert(store.length === byteLength, '100 MB source index length is incorrect');
      const renderStart = performance.now();
      window.markdownVisionReader.showDocument('', '100mb-ui-check.md', '100mb-ui-check', '', false, {
        loading: true,
        partial: true,
        preview: false,
        documentStore: store,
        sourceReadComplete: true,
        documentNeedsContext: store.needsDocumentContext,
      });
      console.log('[large document UI] render started');
      await renderDone;
      const renderMs = performance.now() - renderStart;
      console.log('[large document UI] render completed in', Math.round(renderMs), 'ms');
      const rendered = document.querySelector('#markdownOutput');
      for (const marker of markers) {
        const section = [...rendered.querySelectorAll(':scope > .large-markdown-section')]
          .find((node) => Number(node.dataset.sourceStart) <= marker.offset && Number(node.dataset.sourceEnd) >= marker.offset);
        assert(section?.textContent.includes(marker.text), 'rendered marker is missing: ' + marker.text);
      }
      console.log('[large document UI] landmarks verified');
      assert(document.querySelector('#documentOpenStatus').hidden, 'load status did not clear after rendering');

      const searchStarted = performance.now();
      console.log('[large document UI] searching for final marker');
      const heartbeat = setInterval(() => console.log('[large document UI] Find active; count label:',
        document.querySelector('#searchCount').textContent), 5_000);
      document.querySelector('#searchButton').click();
      const search = document.querySelector('#searchInput');
      search.value = 'MV-FIXTURE-LAST';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      const searchDeadline = Date.now() + 120_000;
      while (Date.now() < searchDeadline) {
        const highlight = window.CSS?.highlights?.get('markdown-search-active');
        if (highlight?.size) break;
        if (!document.querySelector('#nextSearchMatch').disabled
            && document.querySelector('#searchCount').textContent.trim()) break;
        await new Promise(requestAnimationFrame);
      }
      const activeHighlights = window.CSS?.highlights?.get('markdown-search-active');
      const matchText = activeHighlights?.size ? [...activeHighlights][0].toString() : '';
      clearInterval(heartbeat);
      assert(matchText === 'MV-FIXTURE-LAST', 'Find did not reach the last fixture marker');
      console.log('[large document UI] final marker found in', Math.round(performance.now() - searchStarted), 'ms');
      const searchMs = performance.now() - searchStarted;
      const progressValues = renderProgress.filter((value, index, values) => index === 0 || value !== values[index - 1]);
      assert(progressValues.some((value) => value > 0 && value < 1), 'render progress never showed an in-progress value');
      assert(progressValues.every((value, index, values) => value >= 0 && value <= 1
        && (!index || value >= values[index - 1])),
        'render progress must remain monotonic and within its bounds');
      assert(progressValues.at(-1) === 1, 'render progress did not finish at 100%');
      const progressUpdateBudget = Math.ceil(renderMs / 25) + 12;
      assert(progressValues.length <= progressUpdateBudget,
        'render progress updates should be coalesced instead of competing with input');
      return {
        byteLength,
        previewMs: Math.round(previewMs),
        firstIndexPageMs: Math.round(firstPageMs),
        indexProgressEvents,
        indexMs: Math.round(renderStart - started),
        renderMs: Math.round(renderMs),
        searchMs: Math.round(searchMs),
        rangeReads,
        renderedSections: rendered.querySelectorAll(':scope > .large-markdown-section').length,
        renderedTextChars: renderedBatchBytes,
        editorAvailable: !document.querySelector('#editorToggle').disabled,
        progressEvents: progressValues.length,
        progressUpdateBudget,
        progressMonotonic: true,
        progressFinal: progressValues.at(-1),
      };
    })()`);
    const rendererPid = window.webContents.getOSProcessId();
    const rendererMetrics = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
    result.privateBytesMiB = rendererMetrics?.privateBytes ? Math.round(rendererMetrics.privateBytes / 1024) : null;
    result.workingSetMiB = rendererMetrics?.workingSetSize ? Math.round(rendererMetrics.workingSetSize / 1024) : null;
    safeLog('log', JSON.stringify(result, null, 2));
    safeLog('log', 'Electron reader render, progress, and last-result Find check passed.');
  } finally {
    window.destroy();
    app.quit();
  }
}).catch((error) => {
  safeLog('error', error.stack || String(error));
  process.exitCode = 1;
  app.quit();
});
