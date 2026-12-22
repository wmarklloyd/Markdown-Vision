'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { app, BrowserWindow } = require('electron');
const { installSafeConsole } = require('../safe-console.cjs');

const safeLog = installSafeConsole();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const byteLength = Number(process.env.MV_LARGE_DOCUMENT_TEST_BYTES || 100_000_000);
const singleLineMode = process.env.MV_LARGE_DOCUMENT_SINGLE_LINE === '1';
const codeFenceMode = process.env.MV_LARGE_DOCUMENT_CODE_FENCE === '1';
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
      const singleLineMode = ${singleLineMode};
      const codeFenceMode = ${codeFenceMode};
      const chunkBytes = 256 * 1024;
      const codePageChars = 128 * 1024;
      const codeFencePrefixChars = 4;
      const patternText = codeFenceMode ? 'x\\n'.repeat(64 * 1024)
        : singleLineMode ? 'x'.repeat(128 * 1024)
        : ('Markdown Vision keeps this paragraph readable and searchable. ').repeat(128) + '\\n\\n';
      const pattern = new TextEncoder().encode(patternText);
      const finalMarkerOffset = codeFenceMode
        ? codeFencePrefixChars + Math.floor((byteLength - codeFencePrefixChars - 1) / codePageChars)
          * codePageChars - 8
        : byteLength - 2048;
      const markers = [
        { text: 'MV-FIXTURE-FIRST', offset: 128 },
        { text: 'MV-FIXTURE-MIDDLE', offset: Math.floor(byteLength / 2) + 128 },
        { text: 'MV-FIXTURE-LAST', offset: finalMarkerOffset },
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
          const applyPatch = (patchOffset, patchBytes) => {
            const overlapStart = Math.max(offset, patchOffset);
            const overlapEnd = Math.min(end, patchOffset + patchBytes.length);
            if (overlapStart < overlapEnd) {
              bytes.set(patchBytes.subarray(overlapStart - patchOffset, overlapEnd - patchOffset), overlapStart - offset);
            }
          };
          if (codeFenceMode) {
            const fence = String.fromCharCode(96).repeat(3) + '\\n';
            applyPatch(0, new TextEncoder().encode(fence));
            applyPatch(byteLength - 4, new TextEncoder().encode(fence));
          }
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
      const renderHeapMiB = performance.memory?.usedJSHeapSize
        ? Math.round(performance.memory.usedJSHeapSize / 1024 / 1024) : null;
      console.log('[large document UI] render completed in', Math.round(renderMs), 'ms');
      const rendered = document.querySelector('#markdownOutput');
      const openingReaderShell = document.querySelector('#readerShell');
      const firstSection = [...rendered.querySelectorAll(':scope > .large-markdown-section')]
        .find((node) => Number(node.dataset.sourceStart) <= markers[0].offset
          && Number(node.dataset.sourceEnd) >= markers[0].offset);
      const findTextNode = (root, text) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const start = node.data.indexOf(text);
          if (start >= 0) return { node, start };
        }
        return null;
      };
      const openingTextRoot = codeFenceMode
        ? firstSection?.querySelector('pre.large-code-fragment') : firstSection;
      const openingText = codeFenceMode ? 'x' : markers[0].text;
      const firstMatch = openingTextRoot && findTextNode(openingTextRoot, openingText);
      const firstRange = firstMatch && document.createRange();
      if (firstRange) {
        firstRange.setStart(firstMatch.node, firstMatch.start);
        firstRange.setEnd(firstMatch.node, firstMatch.start + openingText.length);
      }
      const firstRect = firstRange?.getBoundingClientRect();
      const openingShellRect = openingReaderShell.getBoundingClientRect();
      const openingVisible = Boolean(firstRect && firstRect.bottom > openingShellRect.top + 1
        && firstRect.top < openingShellRect.bottom - 1 && firstRect.right > openingShellRect.left + 1
        && firstRect.left < openingShellRect.right - 1);
      assert(openingVisible, 'opening text is not visible in the Reader viewport: ' + JSON.stringify({
        windowed: readerPageVirtualizer?.windowed,
        firstSection: firstSection && { start: firstSection.dataset.sourceStart, end: firstSection.dataset.sourceEnd,
          outside: firstSection.dataset.readerOutsideWindow, text: firstSection.textContent.slice(0, 100) },
        firstRect: firstRect && { top: firstRect.top, bottom: firstRect.bottom, left: firstRect.left, right: firstRect.right },
        shellRect: { top: openingShellRect.top, bottom: openingShellRect.bottom,
          left: openingShellRect.left, right: openingShellRect.right },
        codeRect: firstSection?.querySelector('pre.large-code-fragment')?.getBoundingClientRect().toJSON?.(),
      }));
      for (const marker of markers) {
        const section = [...rendered.querySelectorAll(':scope > .large-markdown-section')]
          .find((node) => Number(node.dataset.sourceStart) <= marker.offset && Number(node.dataset.sourceEnd) >= marker.offset);
        const pageIndex = section ? Array.prototype.indexOf.call(rendered.childNodes, section) : -1;
        if (pageIndex >= 0) {
          const pagesToRestore = codeFenceMode && marker.text === 'MV-FIXTURE-LAST' ? 2 : 1;
          for (let pageOffset = 0; pageOffset < pagesToRestore; pageOffset += 1) {
            const record = readerPageVirtualizer?.byPageIndex.get(pageIndex + pageOffset);
            if (record?.virtual) await readerPageVirtualizer._restore(record);
          }
        }
        const renderedMarkerText = codeFenceMode && marker.text === 'MV-FIXTURE-LAST' && pageIndex >= 0
          ? (rendered.childNodes[pageIndex]?.textContent || '')
            + (rendered.childNodes[pageIndex + 1]?.textContent || '')
          : section?.textContent || '';
        assert(renderedMarkerText.includes(marker.text), 'rendered marker is missing: ' + marker.text);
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
        await new Promise(requestAnimationFrame);
      }
      const activeHighlights = window.CSS?.highlights?.get('markdown-search-active');
      const matchText = activeHighlights?.size ? [...activeHighlights][0].toString() : '';
      clearInterval(heartbeat);
      assert(matchText === 'MV-FIXTURE-LAST', 'Find did not reach the last fixture marker: ' + JSON.stringify({
        matchText, count: document.querySelector('#searchCount').textContent,
        windowed: readerPageVirtualizer?.windowed, windowStart: readerPageVirtualizer?.windowStart,
        windowEnd: readerPageVirtualizer?.windowEnd,
      }));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const activeRange = activeHighlights?.size ? [...activeHighlights][0] : null;
      const tailSection = activeRange?.startContainer.parentElement?.closest('.large-markdown-section');
      const startCodeScroller = activeRange?.startContainer.parentElement?.closest('pre.large-code-fragment');
      const endCodeScroller = activeRange?.endContainer.parentElement?.closest('pre.large-code-fragment');
      const readerShell = document.querySelector('#readerShell');
      let tailRect = tailSection?.getBoundingClientRect();
      const readerRect = readerShell.getBoundingClientRect();
      const endpointRange = (node, offset, isEnd) => {
        if (!node || node.nodeType !== Node.TEXT_NODE || !node.length) return null;
        const start = isEnd ? Math.max(0, Math.min(node.length - 1, offset - 1))
          : Math.max(0, Math.min(node.length - 1, offset));
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, Math.min(node.length, start + 1));
        return range;
      };
      const startPoint = activeRange && endpointRange(activeRange.startContainer, activeRange.startOffset, false);
      const endPoint = activeRange && endpointRange(activeRange.endContainer, activeRange.endOffset, true);
      const intersects = (rect, box) => Boolean(rect && box && rect.bottom > box.top + 1
        && rect.top < box.bottom - 1 && rect.right > box.left + 1 && rect.left < box.right - 1);
      const pointVisible = (point, box) => point && intersects(point.getBoundingClientRect(), box);
      const tailVisibleAfterFind = pointVisible(startPoint, readerRect);
      const matchInsideCodeViewportAfterFind = (!startCodeScroller
        || pointVisible(startPoint, startCodeScroller.getBoundingClientRect()))
        && (!endCodeScroller || pointVisible(endPoint, endCodeScroller.getBoundingClientRect()));
      let matchRect = startPoint?.getBoundingClientRect();
      for (const [point, codeScroller] of [[startPoint, startCodeScroller], [endPoint, endCodeScroller]]) {
        if (!point || !codeScroller) continue;
        const pointRect = point.getBoundingClientRect();
        const codeRect = codeScroller.getBoundingClientRect();
        codeScroller.scrollTop = Math.max(0, codeScroller.scrollTop
          + pointRect.top - codeRect.top - codeScroller.clientHeight / 2);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (matchRect && readerRect.height > 0) {
        readerShell.scrollTop = Math.max(0, readerShell.scrollTop
          + matchRect.top - readerRect.top - readerShell.clientHeight / 2);
        await new Promise((resolve) => setTimeout(resolve, 100));
        tailRect = tailSection.getBoundingClientRect();
        matchRect = startPoint.getBoundingClientRect();
      }
      const tailReachable = Boolean(matchRect && readerRect.height > 0
        && matchRect.bottom > readerRect.top + 1 && matchRect.top < readerRect.bottom - 1);
      const matchInsideCodeViewport = (!startCodeScroller
        || pointVisible(startPoint, startCodeScroller.getBoundingClientRect()))
        && (!endCodeScroller || pointVisible(endPoint, endCodeScroller.getBoundingClientRect()));
      console.log('[large document UI] final marker found in', Math.round(performance.now() - searchStarted), 'ms');
      const searchMs = performance.now() - searchStarted;
      const searchHeapMiB = performance.memory?.usedJSHeapSize
        ? Math.round(performance.memory.usedJSHeapSize / 1024 / 1024) : null;
      const progressValues = renderProgress.filter((value, index, values) => index === 0 || value !== values[index - 1]);
      assert(progressValues.some((value) => value > 0 && value < 1), 'render progress never showed an in-progress value');
      assert(progressValues.every((value, index, values) => value >= 0 && value <= 1
        && (!index || value >= values[index - 1])),
        'render progress must remain monotonic and within its bounds');
      assert(progressValues.at(-1) === 1, 'render progress did not finish at 100%');
      const progressUpdateBudget = Math.ceil(renderMs / 25) + 12;
      assert(progressValues.length <= progressUpdateBudget,
        'render progress updates should be coalesced instead of competing with input');
      const readerStats = readerPageVirtualizer?.getStats() || {};
      return {
        byteLength,
        singleLineMode,
        codeFenceMode,
        previewMs: Math.round(previewMs),
        firstIndexPageMs: Math.round(firstPageMs),
        indexProgressEvents,
        indexMs: Math.round(renderStart - started),
        renderMs: Math.round(renderMs),
        renderHeapMiB,
        searchMs: Math.round(searchMs),
        searchHeapMiB,
        rangeReads,
        renderedSections: rendered.querySelectorAll(':scope > .large-markdown-section').length,
        renderedTextChars: renderedBatchBytes,
        virtualPages: readerStats.virtualPages || 0,
        sourceBackedVirtualPages: readerStats.sourceBackedVirtualPages || 0,
        residentPages: readerStats.residentPages || 0,
        residentEstimatedBytes: readerStats.residentEstimatedBytes || 0,
        compressedBytes: readerStats.compressedBytes || 0,
        readerScrollHeight: readerShell.scrollHeight,
        readerScrollTop: Math.round(readerShell.scrollTop),
        readerScrollMax: Math.round(readerShell.scrollHeight - readerShell.clientHeight),
        tailVisibleAfterFind,
        matchInsideCodeViewportAfterFind,
        tailReachable,
        matchInsideCodeViewport,
        readerViewportHeight: Math.round(readerShell.clientHeight),
        tailSectionTop: tailRect ? Math.round(tailRect.top - readerRect.top) : null,
        finalMatchTop: matchRect ? Math.round(matchRect.top - readerRect.top) : null,
        finalMatchBottom: matchRect ? Math.round(matchRect.bottom - readerRect.top) : null,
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
    if (!result.tailVisibleAfterFind || !result.matchInsideCodeViewportAfterFind) {
      throw new Error('Find did not reveal the final match inside the reader and both code-page viewports');
    }
    if (!result.tailReachable || !result.matchInsideCodeViewport) {
      throw new Error('Manual scrolling could not reach the final Find match in the reader and code-page viewports');
    }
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
