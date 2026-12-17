'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { app, BrowserWindow, ipcMain } = require('electron');
const { DOCUMENT_READ_BYTES, createDocumentSessions } = require('../../src/electron/document-file.cjs');
const { attachIsolatedPrintHandlers } = require('../../src/electron/isolated-print.cjs');
const { installSafeConsole } = require('../safe-console.cjs');

const safeLog = installSafeConsole();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fixturePath = path.resolve(process.env.MV_NATIVE_DOC_FIXTURE || '');
const fixtureBytes = Number(process.env.MV_NATIVE_DOC_BYTES);
const fixtureKind = process.env.MV_NATIVE_DOC_KIND || 'prose';
const useDocumentStore = true;
const printFidelityMode = process.env.MV_NATIVE_DOC_PRINT_FIDELITY === '1';
const printFidelityPreferences = { theme: 'light', font: 'Arboryx', monoFont: 'Arboryx Mono',
  size: 'auto', line: '1.75', width: 'auto' };

function assertPrintFidelity(printCheck, owner) {
  assert.equal(owner.theme, 'light', 'the owner fidelity fixture starts in its non-default light theme');
  assert.equal(owner.locale, 'fr', 'the owner fidelity fixture uses French');
  assert.equal(printCheck.theme, owner.theme, 'isolated Print uses the owner theme');
  assert.equal(printCheck.locale, owner.locale, 'isolated Print uses the owner interface locale');
  assert.equal(printCheck.direction, owner.direction, 'isolated Print keeps the owner text direction');
  assert.equal(printCheck.pageBackground, owner.pageBackground,
    'isolated Print applies the same theme CSS variables as the owner');
  assert.notEqual(printCheck.localizedPrintLabel, 'Print document', 'the child Print label is translated');
  assert.ok(printCheck.printStatusText.startsWith(printCheck.localizedPrintLabel),
    `the prepared child uses its localized Print label: ${JSON.stringify(printCheck)}`);
  assert.notEqual(printCheck.localizedAlertLabel, 'Tip', 'the child alert label is translated');
  assert.ok(printCheck.renderedAlertText.includes(printCheck.localizedAlertLabel),
    `the streamed Print document contains the French alert label: ${JSON.stringify(printCheck)}`);
}

function assertStoreBackedPrintFootnote(printCheck, fixtureKind) {
  if (fixtureKind !== 'mixed-gfm' && fixtureKind !== 'dense-gfm') return;
  assert.ok(printCheck.footnoteText.includes('Isolated Print source-backed note'),
    'isolated Print renders the block footnote body from the owner store');
  const requests = printCheck.footnoteSourceRequests || [];
  assert.equal(requests.length, 1, 'the single block footnote uses one exact-range source request');
  const [request] = requests;
  assert.equal(request.ranges.length, 1, 'the footnote request contains its exact source range');
  const exactChars = request.ranges.reduce((sum, range) => sum + range.sourceEnd - range.sourceStart, 0);
  assert.ok(exactChars > 0 && exactChars < 1024,
    `the source-backed footnote range is bounded to its definition: ${exactChars}`);
  assert.equal(request.totalChars, exactChars, 'the child request total matches its exact range');
  assert.ok(request.ranges.length <= 16 && request.totalChars <= 256 * 1024,
    'isolated Print respects the bounded footnote source batch');
}
const rendererWorkingSetCeilingMiB = Number(process.env.MV_NATIVE_DOC_MAX_RENDERER_WS_MIB ?? 8192);
const rendererPrivateBytesCeilingMiB = Number(process.env.MV_NATIVE_DOC_MAX_RENDERER_PRIVATE_MIB ?? 8192);
const nativeReadChunkBytes = Number(process.env.MV_NATIVE_DOC_READ_CHUNK_BYTES ?? DOCUMENT_READ_BYTES);
const rendererChunkChars = Number(process.env.MV_NATIVE_DOC_RENDER_CHUNK_CHARS ?? 256 * 1024);
const printTimeoutMs = Number(process.env.MV_NATIVE_DOC_PRINT_TIMEOUT_MS ?? 180_000);
const readerRestoreTimeoutMs = Number(process.env.MV_NATIVE_DOC_READER_RESTORE_TIMEOUT_MS ?? 180_000);
if (!Number.isFinite(rendererWorkingSetCeilingMiB) || rendererWorkingSetCeilingMiB < 0
    || !Number.isFinite(rendererPrivateBytesCeilingMiB) || rendererPrivateBytesCeilingMiB < 0
    || !Number.isSafeInteger(nativeReadChunkBytes) || nativeReadChunkBytes < 1 || nativeReadChunkBytes > 1024 * 1024
    || ![128 * 1024, 256 * 1024].includes(rendererChunkChars)
    || !Number.isFinite(printTimeoutMs) || printTimeoutMs < 1
    || !Number.isFinite(readerRestoreTimeoutMs) || readerRestoreTimeoutMs < 1) {
  throw new RangeError('Native-check memory ceilings and phase deadlines must be valid (zero disables a memory ceiling).');
}
const sessions = createDocumentSessions({ readBytes: nativeReadChunkBytes });
let sessionOwner = null;
let activeFileSessionId = null;
let initialDocumentId = null;
let readCalls = 0;
let readBytes = 0;
const nativeReadsByPhase = new Map();
const nativeReadLifecycleErrors = [];
let sessionCloseCalls = 0;
let window = null;
let memoryPhase = 'open/render';
let isolatedPrintMemoryPhase = 'isolated Print startup';
let memorySampler = null;
let memoryLimitStopStarted = false;
const rendererMemoryPeaks = new Map();
const isolatedPrintMemoryPeaks = new Map();
const isolatedPrintPhaseMetrics = [];
const rendererErrors = [];
const rendererStateSnapshots = [];
let nextMemoryDiagnosticAt = 0;
let isolatedPrintRendererPid = null;
let isolatedPrintChildWindow = null;
let isolatedPrintMemoryLimitMessage = '';
let isolatedPrintSummary = null;
let isolatedPrintPdfResult = null;
let isolatedPrintPdfCancellation = null;
const isolatedPrintRendererErrors = [];
let isolatedPrintCancelTriggered = false;
let isolatedPrintCancelProgress = null;
let isolatedPrintCancelResult = null;

function sampleIsolatedPrintMemory(phase = isolatedPrintMemoryPhase) {
  if (!isolatedPrintRendererPid) return null;
  const memory = app.getAppMetrics().find((metric) => metric.pid === isolatedPrintRendererPid)?.memory;
  if (!memory) return null;
  const sample = {
    privateBytesMiB: memory.privateBytes ? Math.round(memory.privateBytes / 1024) : null,
    workingSetMiB: memory.workingSetSize ? Math.round(memory.workingSetSize / 1024) : null,
  };
  if (sample.privateBytesMiB === null && sample.workingSetMiB === null) return null;
  const peak = isolatedPrintMemoryPeaks.get(phase) || { ...sample };
  if (sample.privateBytesMiB !== null) peak.privateBytesMiB = Math.max(peak.privateBytesMiB || 0, sample.privateBytesMiB);
  if (sample.workingSetMiB !== null) peak.workingSetMiB = Math.max(peak.workingSetMiB || 0, sample.workingSetMiB);
  isolatedPrintMemoryPeaks.set(phase, peak);
  return sample;
}

function recordIsolatedPrintPhase(state) {
  if (!state || typeof state.phase !== 'string') return;
  isolatedPrintMemoryPhase = state.phase;
  const sample = sampleIsolatedPrintMemory(state.phase);
  const record = { ...state, childPid: isolatedPrintRendererPid, childMemory: sample };
  isolatedPrintPhaseMetrics.push(record);
  safeLog('log', 'Isolated Print phase: ' + JSON.stringify(record));
}

function stopAtMemoryLimit(message, isolatedPrintChild = false) {
  if (memoryLimitStopStarted) return;
  memoryLimitStopStarted = true;
  if (memorySampler) clearInterval(memorySampler);
  safeLog('error', message);
  if (isolatedPrintChild && process.env.MV_NATIVE_DOC_ABORT_PRINT_CHILD_ON_LIMIT === '1'
      && isolatedPrintChildWindow && !isolatedPrintChildWindow.isDestroyed()) {
    isolatedPrintMemoryLimitMessage = message;
    try {
      isolatedPrintChildWindow.webContents.forcefullyCrashRenderer();
      return;
    } catch (error) {
      safeLog('error', 'Could not stop the isolated Print renderer at its memory limit: ' + error.message);
    }
  }
  const markerPath = process.env.MV_NATIVE_DOC_MEMORY_LIMIT_FILE;
  if (markerPath) {
    try { fs.writeFileSync(markerPath, message, 'utf8'); }
    catch (error) { safeLog('error', 'Could not write the native-check memory-limit marker: ' + error.message); }
  }
  app.quit();
}

function sampleRendererMemory() {
  if (memoryLimitStopStarted || !window || window.isDestroyed()) return;
  let rendererPid = null;
  try { rendererPid = window.webContents.getOSProcessId(); }
  catch { return; }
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
    stopAtMemoryLimit('Native-check stopped at ' + sample.workingSetMiB
      + ' MiB renderer working set; ceiling is ' + rendererWorkingSetCeilingMiB + ' MiB during ' + memoryPhase + '.');
    return;
  }
  if (rendererPrivateBytesCeilingMiB > 0 && sample.privateBytesMiB !== null
      && sample.privateBytesMiB > rendererPrivateBytesCeilingMiB) {
    stopAtMemoryLimit('Native-check stopped at ' + sample.privateBytesMiB
      + ' MiB renderer private bytes; ceiling is ' + rendererPrivateBytesCeilingMiB + ' MiB during ' + memoryPhase + '.');
    return;
  }
  const printMemory = isolatedPrintRendererPid
    ? app.getAppMetrics().find((metric) => metric.pid === isolatedPrintRendererPid)?.memory : null;
  if (!printMemory) return;
  const printSample = {
    privateBytesMiB: printMemory.privateBytes ? Math.round(printMemory.privateBytes / 1024) : null,
    workingSetMiB: printMemory.workingSetSize ? Math.round(printMemory.workingSetSize / 1024) : null,
  };
  if (printSample.privateBytesMiB === null && printSample.workingSetMiB === null) return;
  const printPeak = isolatedPrintMemoryPeaks.get(isolatedPrintMemoryPhase) || { ...printSample };
  if (printSample.privateBytesMiB !== null) {
    printPeak.privateBytesMiB = Math.max(printPeak.privateBytesMiB || 0, printSample.privateBytesMiB);
  }
  if (printSample.workingSetMiB !== null) {
    printPeak.workingSetMiB = Math.max(printPeak.workingSetMiB || 0, printSample.workingSetMiB);
  }
  isolatedPrintMemoryPeaks.set(isolatedPrintMemoryPhase, printPeak);
  if (rendererWorkingSetCeilingMiB > 0 && printSample.workingSetMiB !== null
      && printSample.workingSetMiB > rendererWorkingSetCeilingMiB) {
    stopAtMemoryLimit('Isolated Print renderer stopped at ' + printSample.workingSetMiB
      + ' MiB working set; ceiling is ' + rendererWorkingSetCeilingMiB + ' MiB during ' + isolatedPrintMemoryPhase + '.', true);
    return;
  }
  if (rendererPrivateBytesCeilingMiB > 0 && printSample.privateBytesMiB !== null
      && printSample.privateBytesMiB > rendererPrivateBytesCeilingMiB) {
    stopAtMemoryLimit('Isolated Print renderer stopped at ' + printSample.privateBytesMiB
      + ' MiB private bytes; ceiling is ' + rendererPrivateBytesCeilingMiB + ' MiB during ' + isolatedPrintMemoryPhase + '.', true);
  }
}

async function snapshotRendererState(phase) {
  if (!window || window.isDestroyed()) return;
  const snapshot = await window.webContents.executeJavaScript(`(() => {
    const documentState = window.markdownVisionReader?.getDocument?.();
    const store = documentState?.documentStore;
    const heap = performance.memory;
    const readerSections = document.querySelector('#markdownOutput')?.childElementCount ?? 0;
    const virtualizer = typeof readerPageVirtualizer === 'undefined' ? null : readerPageVirtualizer;
    const readerVirtualPages = virtualizer?.getStats?.() ?? null;
    const unregisteredSections = virtualizer?.windowSections?.filter((entry) =>
      entry.section?.dataset.readerVirtualizerRegistered !== 'true') ?? [];
    const unregisteredDomWeightBytes = unregisteredSections.reduce((total, entry) =>
      total + (Number.isFinite(entry.estimatedResidentBytes) ? entry.estimatedResidentBytes : 0), 0);
    const unregisteredByReason = {};
    const unregisteredFeaturePresence = {};
    const addUnregisteredReason = (reason, entry) => {
      const bucket = unregisteredByReason[reason] || (unregisteredByReason[reason] = { count: 0, estimatedBytes: 0 });
      bucket.count += 1;
      bucket.estimatedBytes += Number.isFinite(entry.estimatedResidentBytes) ? entry.estimatedResidentBytes : 0;
    };
    const addUnregisteredFeature = (feature, entry) => {
      const bucket = unregisteredFeaturePresence[feature]
        || (unregisteredFeaturePresence[feature] = { sections: 0, estimatedBytes: 0 });
      bucket.sections += 1;
      bucket.estimatedBytes += Number.isFinite(entry.estimatedResidentBytes) ? entry.estimatedResidentBytes : 0;
    };
    for (const entry of unregisteredSections) {
      const section = entry.section;
      const sourceLength = Number(section?.dataset.sourceLength);
      const features = {
        taskCheckbox: Boolean(section?.querySelector('input[type="checkbox"]')),
        details: Boolean(section?.querySelector('details,summary')),
        button: Boolean(section?.querySelector('button')),
        select: Boolean(section?.querySelector('select')),
        media: Boolean(section?.querySelector('video,audio,iframe,object,embed')),
        ordinaryDirectPre: Boolean(section?.querySelector(
          ':scope > pre:not(.large-code-fragment, .large-source-block-fragment)')),
        anyPre: Boolean(section?.querySelector('pre')),
        codeBlockControls: Boolean(section?.querySelector('.code-block-controls')),
        tableScroller: Boolean(section?.querySelector(':scope > .markdown-table-scroll')),
        spoiler: Boolean(section?.querySelector('.markdown-spoiler')),
      };
      for (const [feature, present] of Object.entries(features)) {
        if (present) addUnregisteredFeature(feature, entry);
      }
      if (!Number.isSafeInteger(sourceLength) || sourceLength <= 0) {
        addUnregisteredReason('invalidSourceLength', entry);
      } else if (sourceLength > (virtualizer?.maxPageChars || 512 * 1024)) {
        addUnregisteredReason('sourceOverMaxPageChars', entry);
      } else {
        const details = section.querySelectorAll('details,summary');
        const controls = section.querySelectorAll('input,textarea,select,button');
        const media = section.querySelectorAll('video,audio,iframe,object,embed');
        if (details.length || controls.length || media.length) {
          const allTaskCheckboxes = controls.length > 0 && [...controls].every((node) =>
            node.matches('input[type="checkbox"]') && node.disabled);
          const reason = details.length ? 'interactiveDetails'
            : (controls.length && !allTaskCheckboxes) ? 'interactiveControls'
              : allTaskCheckboxes && !media.length ? 'disabledTaskCheckboxes'
                : media.length ? 'interactiveMedia' : 'interactiveOther';
          addUnregisteredReason(reason, entry);
        } else if (section.querySelector(':scope > pre:not(.large-code-fragment, .large-source-block-fragment)')) {
          addUnregisteredReason('ordinaryPre', entry);
        } else if (section.querySelector(':scope > .markdown-table-scroll')) {
          addUnregisteredReason('tableScroller', entry);
        } else {
          addUnregisteredReason('other', entry);
        }
      }
    }
    return {
      jsHeapUsedMiB: heap?.usedJSHeapSize ? Math.round(heap.usedJSHeapSize / 1048576) : null,
      jsHeapTotalMiB: heap?.totalJSHeapSize ? Math.round(heap.totalJSHeapSize / 1048576) : null,
      readerSections,
      printSections: document.querySelector('#printDocument')?.childElementCount ?? 0,
      storePages: store?.pageCount ?? null,
      storeCacheMiB: store?.cachedPageBytes ? Math.round(store.cachedPageBytes / 1048576) : 0,
      retainedRevisions: store?.roots?.size ?? null,
      markdownContextIndex: typeof readerMarkdownContextIndex === 'undefined' || !readerMarkdownContextIndex ? null : {
        ranges: readerMarkdownContextIndex.ranges.length,
        rangeBytes: readerMarkdownContextIndex.ranges.byteLength,
        uncertainRegions: readerMarkdownContextIndex.uncertainRegions.length,
        overflowFrom: readerMarkdownContextIndex.overflowFrom,
        coveredThrough: readerMarkdownContextIndex.coveredThrough,
        complete: readerMarkdownContextIndex.complete,
      },
      sourceWindowChars: document.querySelector('#markdownSource')?.value.length ?? 0,
      readerVirtualPages,
      unregisteredOrIneligibleSectionCount: virtualizer ? unregisteredSections.length : null,
      unregisteredOrIneligibleDomWeightBytes: virtualizer ? unregisteredDomWeightBytes : null,
      unregisteredOrIneligibleByReason: virtualizer ? unregisteredByReason : null,
      unregisteredOrIneligibleFeaturePresence: virtualizer ? unregisteredFeaturePresence : null,
      unregisteredDomWeightEstimateMethod: virtualizer
        ? 'sum of ReaderPageVirtualizer.windowSections estimatedResidentBytes for sections absent from registered-page records'
        : null,
      sectionMetricProfile: window.__nativeSectionMetricProfile
        ? { ...window.__nativeSectionMetricProfile } : null,
    };
  })()`);
  if (process.env.MV_NATIVE_DOC_PROFILE_MEMORY === '1'
      && ['open/render complete', 'editor hydrated'].includes(phase)) {
    const debuggerSession = window.webContents.debugger;
    debuggerSession.attach('1.3');
    try {
      const processMemory = () => {
        const metrics = app.getAppMetrics().find((entry) => entry.pid === window.webContents.getOSProcessId())?.memory;
        return { privateMiB: metrics?.privateBytes ? Math.round(metrics.privateBytes / 1024) : null,
          workingSetMiB: metrics?.workingSetSize ? Math.round(metrics.workingSetSize / 1024) : null };
      };
      const before = { process: processMemory(), dom: await debuggerSession.sendCommand('Memory.getDOMCounters'),
        heap: await debuggerSession.sendCommand('Runtime.getHeapUsage') };
      await debuggerSession.sendCommand('HeapProfiler.collectGarbage');
      await delay(100);
      const after = { process: processMemory(), dom: await debuggerSession.sendCommand('Memory.getDOMCounters'),
        heap: await debuggerSession.sendCommand('Runtime.getHeapUsage') };
      snapshot.cdpMemory = { before, after };
    } finally {
      debuggerSession.detach();
    }
  }
  rendererStateSnapshots.push({ phase, ...snapshot });
}

if (!fixturePath || !Number.isSafeInteger(fixtureBytes) || fixtureBytes < 1) {
  throw new Error('Set MV_NATIVE_DOC_FIXTURE and MV_NATIVE_DOC_BYTES to a positive safe-integer file fixture.');
}

if (process.env.MV_NATIVE_DOC_PRINT_TO_PDF === '1') {
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel !== 'print:isolated:finish') return handle(channel, listener);
    return handle(channel, async (event, status, message) => {
      if (status === 'printed') {
        if (!isolatedPrintSessions.isChild(event.sender.id)) throw new Error('Only the isolated renderer may produce the PDF fixture.');
        const beforePrintState = await event.sender.executeJavaScript(`(() => {
          const target = document.querySelector('#printDocument');
          const style = target ? getComputedStyle(target) : null;
          return { sections: target?.childElementCount ?? 0, textLength: target?.textContent.length ?? 0,
            firstText: target?.textContent.slice(0, 120) || '', lastText: target?.textContent.slice(-120) || '',
            display: style?.display ?? null, visibility: style?.visibility ?? null,
            bodyClass: document.body.className, pageMedia: matchMedia('print').matches };
        })()`);
        safeLog('log', 'Isolated child DOM before Chromium PDF capture: ' + JSON.stringify(beforePrintState));
        const pdfCaptureStartPhase = await event.sender.executeJavaScript(
          "window.__markdownVisionNativePrintPhase?.('pdf-capture-start', true) ?? null");
        if (pdfCaptureStartPhase) {
          recordIsolatedPrintPhase({ ...pdfCaptureStartPhase, pdfStatus: 'started' });
        }
        const pdfStartedAt = Date.now();
        const pdfPromise = event.sender.printToPDF({ printBackground: true, pageSize: 'A4' });
        let pdfSettled = false;
        const pdfOutcomePromise = pdfPromise.then((bytes) => {
          pdfSettled = true;
          return { status: 'resolved', bytes: bytes.byteLength };
        }, (error) => {
          pdfSettled = true;
          return { status: 'rejected', message: error?.message || String(error) };
        });
        if (process.env.MV_NATIVE_DOC_CANCEL_DURING_PDF === '1') {
          // The compositor promise is pending before we query/click the real
          // owner control. This checks cancellation at 100%, after the child
          // has finished DOM preparation and entered Chromium pagination.
          await delay(25);
          const ownerState = await window.webContents.executeJavaScript(`(() => {
            const button = document.querySelector('#cancelPrint');
            const progress = document.querySelector('#printProgress');
            return { visible: Boolean(button && !button.hidden), disabled: button?.disabled ?? true,
              progressVisible: Boolean(progress && !progress.hidden), progress: progress?.value ?? null,
              statusVisible: document.querySelector('#printStatus')?.hidden === false };
          })()`);
          isolatedPrintCancelProgress = ownerState.progress;
          isolatedPrintCancelTriggered = true;
          const clickResult = await window.webContents.executeJavaScript(`(() => {
            const button = document.querySelector('#cancelPrint');
            const result = { visible: Boolean(button && !button.hidden), disabled: button?.disabled ?? true,
              progress: document.querySelector('#printProgress')?.value ?? null };
            if (button && !button.hidden && !button.disabled) {
              button.click(); result.clicked = true;
            } else result.clicked = false;
            return result;
          })()`);
          const pdfInFlightAtClick = !pdfSettled;
          isolatedPrintCancelResult = { ...clickResult, pdfInFlight: pdfInFlightAtClick };
          safeLog('log', 'Owner Cancel during Chromium compositor: ' + JSON.stringify({ ownerState, clickResult }));
          if (!clickResult.clicked) isolatedPrintSessions.cancelOwner(sessionOwner);
          const releaseDeadline = Date.now() + 10_000;
          while (Date.now() < releaseDeadline && isolatedPrintSessions.isOwnerBusy(sessionOwner)) await delay(20);
          const pdfOutcome = await Promise.race([pdfOutcomePromise,
            delay(10_000).then(() => ({ status: 'timeout' }))]);
          isolatedPrintPdfCancellation = { ownerState, clickResult,
            reservationReleased: !isolatedPrintSessions.isOwnerBusy(sessionOwner),
            childDestroyed: Boolean(isolatedPrintChildWindow?.isDestroyed()), pdfInFlightAtClick,
            pdfOutcome, elapsedMs: Date.now() - pdfStartedAt };
          safeLog('log', 'Chromium compositor cancellation result: ' + JSON.stringify(isolatedPrintPdfCancellation));
          return false;
        }
        let bytes;
        try {
          bytes = await pdfPromise;
        } catch (error) {
          try {
            const failedPdfPhase = await event.sender.executeJavaScript(
              "window.__markdownVisionNativePrintPhase?.('pdf-resolution', true) ?? null");
            if (failedPdfPhase) recordIsolatedPrintPhase({ ...failedPdfPhase, pdfStatus: 'rejected' });
          } catch { /* The child can already be gone after a failed compositor request. */ }
          throw error;
        }
        const pdfElapsedMs = Date.now() - pdfStartedAt;
        try {
          const pdfPhase = await event.sender.executeJavaScript(
            "window.__markdownVisionNativePrintPhase?.('pdf-resolution', true) ?? null");
          if (pdfPhase) recordIsolatedPrintPhase({ ...pdfPhase, pdfStatus: 'resolved', pdfElapsedMs });
        } catch (error) {
          safeLog('warn', 'Could not sample isolated Print DOM after PDF resolution: ' + error.message);
        }
        const beforePrintEvents = await event.sender.executeJavaScript(
          'window.__nativePrintBeforePrintStates || []');
        const pdfPath = path.join(path.dirname(fixturePath), 'isolated-print-renderer-check.pdf');
        fs.writeFileSync(pdfPath, bytes);
        const pdfText = Buffer.from(bytes).toString('latin1');
        const pageCount = (pdfText.match(/\/Type\s*\/Page\b/g) || []).length;
        isolatedPrintPdfResult = { path: pdfPath, bytes: bytes.byteLength, pageCount,
          header: Buffer.from(bytes).subarray(0, 5).toString('ascii'),
          hasPageTree: /\/Type\s*\/Pages\b/.test(pdfText),
          containsImage: /\/Subtype\s*\/Image\b/.test(pdfText), pdfElapsedMs, beforePrintState,
          beforePrintEvents };
        safeLog('log', 'Isolated Chromium Print compositor produced PDF: ' + JSON.stringify(isolatedPrintPdfResult));
      }
      return listener(event, status, message);
    });
  };
}

const isolatedPrintSessions = attachIsolatedPrintHandlers({
  ipcMain,
  BrowserWindow,
  preloadPath: path.resolve(__dirname, '../../src/electron/preload.cjs'),
  appHtml: path.resolve(__dirname, '../../src/web/index.html'),
  appHtmlOptions: printFidelityMode ? { query: { previewLocale: 'fr' } } : {},
  beforeStartChild: async ({ child }) => {
    isolatedPrintChildWindow = child;
    isolatedPrintRendererPid = child.webContents.getOSProcessId();
    child.webContents.on('console-message', (event) => {
      if (event.message.startsWith('MV_NATIVE_ISOLATED_PRINT:')) {
        isolatedPrintSummary = JSON.parse(event.message.slice('MV_NATIVE_ISOLATED_PRINT:'.length));
      } else if (event.message.startsWith('MV_NATIVE_PRINT_PHASE:')) {
        try { recordIsolatedPrintPhase(JSON.parse(event.message.slice('MV_NATIVE_PRINT_PHASE:'.length))); }
        catch (error) { safeLog('warn', 'Could not decode isolated Print phase sample: ' + error.message); }
      } else if (event.message.startsWith('MV_NATIVE_PRINT_BEFOREPRINT:')) {
        safeLog('log', event.message);
      } else if (event.level >= 3 || /^Uncaught\b/.test(event.message)) {
        isolatedPrintRendererErrors.push(event.message);
      }
    });
    child.webContents.on('render-process-gone', (_event, details = {}) => {
      const expectedCancelExit = (process.env.MV_NATIVE_DOC_CANCEL_PRINT === '1'
          || process.env.MV_NATIVE_DOC_CANCEL_DURING_PDF === '1') && isolatedPrintCancelTriggered;
      if (!expectedCancelExit) {
        isolatedPrintRendererErrors.push(`renderer exited: ${details.reason || 'unknown'}`);
      }
    });
    child.webContents.on('did-fail-load', (_event, code, description) => {
      isolatedPrintRendererErrors.push(`load failed (${code}): ${description}`);
    });
    const initialPrintPhase = await child.webContents.executeJavaScript(`(() => {
      const nativePrintPhaseMetricsEnabled = ${process.env.MV_NATIVE_DOC_PRINT_PHASE_METRICS === '1'};
      if (nativePrintPhaseMetricsEnabled) {
        let cachedPrintChildCount = -1;
        let cachedPrintDomCounts = null;
        window.__markdownVisionNativePrintPhase = (phase, quiet = false) => {
          const target = document.querySelector('#printDocument');
          const printChildren = target?.childElementCount ?? 0;
          if (!cachedPrintDomCounts || phase === 'stream-done' || printChildren !== cachedPrintChildCount) {
            let textNodeCount = 0;
            let textCharacterCount = 0;
            if (target) {
              const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
              while (walker.nextNode()) {
                textNodeCount += 1;
                textCharacterCount += walker.currentNode.nodeValue?.length ?? 0;
              }
            }
            cachedPrintChildCount = printChildren;
            cachedPrintDomCounts = {
              printChildren,
              printSections: target?.querySelectorAll('.large-markdown-section').length ?? 0,
              elementCount: target?.getElementsByTagName('*').length ?? 0,
              textNodeCount,
              textCharacterCount,
              tableCount: target?.querySelectorAll('table').length ?? 0,
              codeBlockCount: target?.querySelectorAll('pre').length ?? 0,
              imageCount: target?.querySelectorAll('img').length ?? 0,
              footnoteItems: target?.querySelectorAll('.footnotes li').length ?? 0,
              lastChildTextLength: target?.lastElementChild?.textContent?.length ?? 0,
            };
          }
          const state = {
            phase,
            elapsedMs: Math.round(performance.now()),
            documentReadyState: document.readyState,
            bodyClass: document.body.className,
            ...cachedPrintDomCounts,
          };
          if (!quiet) console.log('MV_NATIVE_PRINT_PHASE:' + JSON.stringify(state));
          return state;
        };
      }
      window.__nativePrintToPdfMode = ${process.env.MV_NATIVE_DOC_PRINT_TO_PDF === '1'};
      window.__nativePrintBeforePrintStates = [];
      if (window.__nativePrintToPdfMode) window.addEventListener('beforeprint', () => {
        const target = document.querySelector('#printDocument');
        const state = { source: window.__nativeManualBeforePrint ? 'harness' : 'browser',
          sections: target?.childElementCount ?? 0, textLength: target?.textContent.length ?? 0,
          media: matchMedia('print').matches, lastText: target?.textContent.slice(-80) || '' };
        window.__nativePrintBeforePrintStates.push(state);
        console.log('MV_NATIVE_PRINT_BEFOREPRINT:' + JSON.stringify(state));
      });
      const NativeWorker = window.Worker;
      window.__nativeIsolatedPrintWorkerStarts = 0;
      window.__nativePrintFootnoteSourceRequests = [];
      window.Worker = new Proxy(NativeWorker, { construct(target, args) {
        window.__nativeIsolatedPrintWorkerStarts += 1;
        const worker = Reflect.construct(target, args);
        worker.addEventListener('message', ({ data }) => {
          if (data.type === 'stream-footnote-source-request') {
            window.__nativePrintFootnoteSourceRequests.push({ ranges: data.ranges || [], totalChars: data.totalChars });
          }
        });
        return worker;
      } });
      if (window.__nativePrintToPdfMode) {
        const printTarget = document.querySelector('#printDocument');
        const nativeReplaceChildren = printTarget.replaceChildren.bind(printTarget);
        let retainedTerminalClear = false;
        printTarget.replaceChildren = function(...nodes) {
          if (window.__nativePrintCallObserved && !retainedTerminalClear
              && nodes.length === 0 && this.childElementCount > 0) {
            retainedTerminalClear = true;
            console.log('MV_NATIVE_PRINT_PDF_RETAINED: terminal test cleanup suppressed');
            return;
          }
          return nativeReplaceChildren(...nodes);
        };
      }
      Object.defineProperty(window, 'print', { configurable: true, value: () => {
        window.__nativePrintCallObserved = true;
        if (window.__nativePrintToPdfMode) {
          window.__nativeManualBeforePrint = true;
          window.dispatchEvent(new Event('beforeprint'));
          window.__nativeManualBeforePrint = false;
        }
        const target = document.querySelector('#printDocument');
        const documentState = window.markdownVisionReader?.getDocument?.();
        const store = documentState?.documentStore;
        const codePages = [...target.querySelectorAll('pre.large-code-fragment > code.large-code-streamed')];
        const lastCodePage = codePages.at(-1);
        const summary = {
          readerMode: !document.body.classList.contains('is-editing'),
          theme: document.documentElement.dataset.theme || '',
          locale: document.documentElement.lang || '',
          direction: document.documentElement.dir || '',
          pageBackground: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
          localizedPrintLabel: window.markdownVisionReader?.interfaceText?.('Print document') || '',
          localizedAlertLabel: window.markdownVisionReader?.interfaceText?.('Tip') || '',
          renderedAlertText: target.querySelector('blockquote.markdown-alert-tip')?.textContent || '',
          renderedAlertTitleLanguage: target.querySelector('.markdown-alert-title')?.getAttribute('lang') || '',
          printStatusText: document.querySelector('#printStatusLabel')?.textContent || '',
          documentId: documentState?.documentId ?? null,
          sourceLength: store?.length ?? documentState?.sourceLength ?? null,
          sourceRevision: store?.revision ?? null,
          sectionCount: target.querySelectorAll('.large-markdown-section').length,
          images: [...target.querySelectorAll('img')].map((image) => ({
            alt: image.alt, complete: image.complete, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
          })),
          tail: target.lastElementChild?.textContent.slice(-80) || '',
          hasFixtureTailMarker: target.textContent.includes('MV-FIXTURE-LAST'),
          printCalls: 1,
          workerStarts: window.__nativeIsolatedPrintWorkerStarts,
          footnoteSourceRequests: window.__nativePrintFootnoteSourceRequests,
          footnoteText: target.querySelector('.footnotes')?.textContent || '',
          plainCodeFenceCount: target.querySelectorAll('pre[data-code-info] > code:not(.syntax-code)').length,
          highlightedCodeFenceCount: target.querySelectorAll('pre[data-code-info] > code.syntax-code').length,
          codeSegmentCount: codePages.length,
          codeTail: lastCodePage?.lastElementChild?.textContent.slice(-80) || '',
          codeTerminalNewline: lastCodePage?.dataset.codeTerminalNewline === 'true',
          afterCodeHeading: [...target.querySelectorAll('h1')].at(-1)?.textContent || '',
          disclosureOpen: target.querySelector('details')?.open ?? null,
          gfmStructure: {
            table: Boolean(target.querySelector('table th')),
            task: Boolean(target.querySelector('input[type="checkbox"]')),
            nestedList: Boolean(target.querySelector('li li')),
            quote: Boolean(target.querySelector('blockquote:not(.markdown-alert)')),
            alert: Boolean(target.querySelector('blockquote.markdown-alert-tip')),
            code: target.querySelector('pre code')?.textContent.includes('const bounded = true;') || false,
          },
          progress: document.querySelector('#printProgress')?.value ?? null,
        };
        console.log('MV_NATIVE_ISOLATED_PRINT:' + JSON.stringify(summary));
        window.Worker = NativeWorker;
        if (!window.__nativePrintToPdfMode) window.dispatchEvent(new Event('afterprint'));
      } });
      if (nativePrintPhaseMetricsEnabled) return window.__markdownVisionNativePrintPhase('print-render', true);
      return null;
    })()`);
    if (initialPrintPhase) recordIsolatedPrintPhase(initialPrintPhase);
  },
});

ipcMain.on('print:isolated:progress', (event, progress) => {
  if (process.env.MV_NATIVE_DOC_CANCEL_PRINT !== '1' || process.env.MV_NATIVE_DOC_CANCEL_DURING_PDF === '1'
      || isolatedPrintCancelTriggered
      || !isolatedPrintSessions.isChild(event.sender.id) || typeof progress !== 'number' || progress < 0.1) return;
  isolatedPrintCancelTriggered = true;
  isolatedPrintCancelProgress = progress;
  safeLog('log', `Cancelling isolated Print from the owner at progress ${progress}.`);
  setTimeout(() => {
    if (!window || window.isDestroyed()) {
      isolatedPrintCancelResult = { error: 'owner window is unavailable' };
      return;
    }
    void window.webContents.executeJavaScript(`(() => {
      const button = document.querySelector('#cancelPrint');
      const result = { visible: Boolean(button && !button.hidden), disabled: button?.disabled ?? true };
      if (button && !button.hidden && !button.disabled) {
        button.click();
        result.clicked = true;
      } else result.clicked = false;
      return result;
    })()`).then((result) => {
      isolatedPrintCancelResult = result;
      safeLog('log', 'Owner Print cancel click result: ' + JSON.stringify(result));
    }, (error) => {
      isolatedPrintCancelResult = { error: error?.message || String(error) };
      safeLog('error', 'Owner Print cancel click failed: ' + JSON.stringify(isolatedPrintCancelResult));
    });
  }, 0);
});

ipcMain.handle('document:initial', async (event) => {
  if (isolatedPrintSessions.isChild(event.sender.id)) return null;
  sessionOwner = event.sender.id;
  safeLog('log', 'Native-check renderer requested its initial document.');
  const fileSession = await sessions.open(sessionOwner, fixturePath);
  activeFileSessionId = fileSession.id;
  initialDocumentId = fileSession.id;
  return { name: path.basename(fixturePath), documentId: fileSession.id, fileSession };
});
ipcMain.handle('document:read-range', async (event, id, offset) => {
  const phase = memoryPhase;
  let bytes;
  try { bytes = await sessions.read(event.sender.id, id, offset); }
  catch (error) {
    if (/read session is closed|read is already in progress/i.test(String(error?.message || error))) {
      nativeReadLifecycleErrors.push(String(error?.message || error));
    }
    throw error;
  }
  readCalls += 1;
  readBytes += bytes.byteLength;
  const totals = nativeReadsByPhase.get(phase) || { calls: 0, bytes: 0 };
  totals.calls += 1;
  totals.bytes += bytes.byteLength;
  nativeReadsByPhase.set(phase, totals);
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
ipcMain.handle('preferences:get', async (event) => {
  if (!printFidelityMode) return null;
  if (isolatedPrintSessions.isChild(event.sender.id)) await delay(250);
  return { ...printFidelityPreferences };
});
ipcMain.handle('preferences:set', (_event, value) => {
  if (!printFidelityMode || !value || typeof value !== 'object') return null;
  Object.assign(printFidelityPreferences, value);
  return { ...printFidelityPreferences };
});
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
  memorySampler = setInterval(sampleRendererMemory, 100);
  sampleRendererMemory();
  window.webContents.on('console-message', (event) => {
    safeLog('log', event.message);
    if (/^Uncaught\b/.test(event.message)) rendererErrors.push(event.message);
  });
  window.webContents.on('render-process-gone', (_event, details) => safeLog('error', `Renderer exited: ${JSON.stringify(details)}`));
  try {
    const rendererQuery = { mvQaRendererChunkChars: String(rendererChunkChars) };
    if (printFidelityMode) rendererQuery.previewLocale = 'fr';
    await window.loadFile(path.resolve(__dirname, '../../src/web/index.html'), { query: rendererQuery });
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
    assert.equal(documentState.storeBacked, true, 'every native file uses the shared bounded document-store route');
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
      const ownerPid = window.webContents.getOSProcessId();
      const ownerBeforePrint = await window.webContents.executeJavaScript(`(() => {
        const documentState = window.markdownVisionReader.getDocument();
        return { documentId: documentState?.documentId ?? null,
          length: documentState?.documentStore?.length ?? null,
          revision: documentState?.documentStore?.revision ?? null,
          theme: document.documentElement.dataset.theme || '',
          locale: document.documentElement.lang || '',
          direction: document.documentElement.dir || '',
          pageBackground: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
          editing: document.body.classList.contains('is-editing') };
      })()`);
      isolatedPrintSummary = null;
      isolatedPrintPdfResult = null;
      isolatedPrintRendererErrors.length = 0;
      if (fixtureKind === 'staged-image') {
        await window.webContents.executeJavaScript(`(() => {
          const binary = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPc8AAAAASUVORK5CYII=');
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
          window.markdownVisionReader.stageImagePreview('assets/mv-qa-image.png', new Blob([bytes], { type: 'image/png' }));
        })()`);
      }
      await window.webContents.executeJavaScript('document.querySelector("#printButton").click()');
      const printDeadline = Date.now() + printTimeoutMs;
      while (Date.now() < printDeadline && !isolatedPrintSummary && !isolatedPrintMemoryLimitMessage
          && isolatedPrintRendererErrors.length === 0 && !isolatedPrintChildWindow?.isDestroyed()) {
        sampleRendererMemory();
        await delay(25);
      }
      if (process.env.MV_NATIVE_DOC_PRINT_TO_PDF === '1') {
        while (Date.now() < printDeadline && !isolatedPrintPdfResult
            && isolatedPrintRendererErrors.length === 0 && !isolatedPrintChildWindow?.isDestroyed()) {
          sampleRendererMemory();
          await delay(25);
        }
      }
      if (!isolatedPrintSummary && (isolatedPrintMemoryLimitMessage || isolatedPrintRendererErrors.length > 0
          || isolatedPrintChildWindow?.isDestroyed())) {
        const printReleaseDeadline = Date.now() + 15_000;
        while (Date.now() < printReleaseDeadline && isolatedPrintSessions.isOwnerBusy(sessionOwner)) await delay(25);
        assert.equal(isolatedPrintSessions.isOwnerBusy(sessionOwner), false,
          'the isolated Print session remains reserved after its renderer hits the memory ceiling');
        let ownerRecovery = null;
        const ownerRecoveryDeadline = Date.now() + 15_000;
        while (Date.now() < ownerRecoveryDeadline) {
          assert.equal(window.isDestroyed(), false, 'the memory-limited Print child closed the owner window');
          ownerRecovery = await window.webContents.executeJavaScript(`(async () => {
            const state = window.markdownVisionReader.getDocument();
            const store = state?.documentStore;
            const length = store?.length ?? 0;
            return { loading: state?.loading === true, documentId: state?.documentId ?? null,
              sourceLength: length, sourceRevision: store?.revision ?? null, storePresent: Boolean(store),
              tail: store ? await store.readTextRange(Math.max(0, length - 128), length) : '',
              readerSections: document.querySelector('#markdownOutput')?.childElementCount ?? 0,
              printSections: document.querySelector('#printDocument')?.childElementCount ?? 0,
              printEnabled: !document.querySelector('#printButton')?.disabled,
              printStatusHidden: document.querySelector('#printStatus')?.hidden !== false,
              printStatus: document.querySelector('#printStatusLabel')?.textContent || '',
              outOfMemoryStatus: window.markdownVisionReader.interfaceText('The isolated Print renderer ran out of memory.'),
              rendererStoppedStatus: window.markdownVisionReader.interfaceText('The isolated Print renderer stopped unexpectedly. Your document remains open.'),
              printProgressHidden: document.querySelector('#printProgress')?.hidden === true,
              cancelPrintHidden: document.querySelector('#cancelPrint')?.hidden === true };
          })()`);
          if (ownerRecovery.printEnabled && !ownerRecovery.printStatusHidden
              && ownerRecovery.printProgressHidden && ownerRecovery.cancelPrintHidden) break;
          await delay(25);
        }
        assert.ok(ownerRecovery, 'the owner renderer did not respond after the Print child exceeded its memory ceiling');
        assert.equal(ownerRecovery.loading, false, 'the owner document reverted to a loading state after Print failure');
        assert.equal(ownerRecovery.documentId, ownerBeforePrint.documentId, 'Print failure changed the selected owner document');
        assert.equal(ownerRecovery.sourceLength, ownerBeforePrint.length, 'Print failure changed the owner source length');
        assert.equal(ownerRecovery.sourceRevision, ownerBeforePrint.revision, 'Print failure changed the owner revision');
        assert.equal(ownerRecovery.storePresent, true, 'Print failure discarded the owner document store');
        assert.ok(ownerRecovery.tail.includes('MV-FIXTURE-LAST'), 'Print failure made the source tail unavailable');
        assert.ok(ownerRecovery.readerSections > 0, 'Print failure cleared the owner Reader view');
        assert.equal(ownerRecovery.printSections, 0, 'the owner retained a partial Print DOM after child failure');
        assert.equal(ownerRecovery.printEnabled, true, 'Print was not re-enabled after child memory failure');
        assert.equal(ownerRecovery.printStatusHidden, false, 'the owner did not show a Print failure message');
        const childReportedOom = isolatedPrintRendererErrors.some((message) => /renderer exited: oom/i.test(message));
        const childReportedCrash = isolatedPrintRendererErrors.some((message) => /renderer exited: crashed/i.test(message));
        assert.equal(ownerRecovery.printStatus, childReportedOom
          ? ownerRecovery.outOfMemoryStatus : childReportedCrash
            ? ownerRecovery.rendererStoppedStatus : 'Could not open the print dialog.',
        'the owner did not show the correct Print failure text');
        assert.equal(ownerRecovery.printProgressHidden, true, 'the owner left stale Print progress visible');
        assert.equal(ownerRecovery.cancelPrintHidden, true, 'the owner left a stale Print cancel control visible');
        assert.ok(isolatedPrintRendererErrors.some((message) => message.includes('renderer exited:')),
          'the isolated child crash was not observed by the Print harness');
        assert.deepEqual(rendererErrors, [], 'the owner renderer failed while recovering from Print memory pressure');
        assert.ok(readBytes >= fixtureBytes, 'the owner did not finish opening the physical source before Print');
        assert.ok(preloadMetrics.firstContentMs !== null && preloadMetrics.complete,
          'the owner did not complete progressive loading before Print memory failure');
        await window.webContents.executeJavaScript('(async () => window.markdownVisionReader.getDocument().documentStore.dispose())()');
        assert.equal(sessionCloseCalls, 1, 'the owner did not close its native read session after Print failure');
        safeLog('log', 'MV_NATIVE_DOC_PRINT_MEMORY_ABORT:' + JSON.stringify({
          fixtureBytes, memoryLimit: isolatedPrintMemoryLimitMessage, ownerRecovered: true,
          ownerRecovery, isolatedPrintRendererErrors, isolatedPrintRendererMemoryPeaks: Object.fromEntries(isolatedPrintMemoryPeaks),
          isolatedPrintPhaseMetrics,
        }));
        safeLog('log', 'Native reader Print memory-limit recovery check passed; PDF pagination was not started.');
        return;
      }
      const printCheck = isolatedPrintSummary;
      assert.ok(printCheck, 'reader print preparation did not reach the verified window.print stub');
      assert.equal(printCheck.readerMode, true, 'isolated print unexpectedly entered editor mode');
      assert.equal(printCheck.printCalls, 1, 'the isolated Print renderer reaches the pagination stub exactly once');
      assert.equal(printCheck.workerStarts, 1, 'reader print starts exactly one render worker');
      assert.notEqual(isolatedPrintRendererPid, ownerPid, 'the physical Print renderer uses a separate process');
      assert.equal(printCheck.documentId, ownerBeforePrint.documentId, 'isolated Print uses the selected owner document');
      assert.equal(printCheck.sourceLength, ownerBeforePrint.length, 'isolated Print uses the complete owner source');
      assert.equal(printCheck.sourceRevision, ownerBeforePrint.revision, 'isolated Print pins the owner revision');
      if (printFidelityMode) assertPrintFidelity(printCheck, ownerBeforePrint);
      assertStoreBackedPrintFootnote(printCheck, fixtureKind);
      if (fixtureKind === 'fenced-code') {
        assert.ok(printCheck.sectionCount > 0, 'reader print did not produce the oversized code document');
        assert.ok(printCheck.codeSegmentCount > 100, 'reader print does not retain oversized code in bounded segments');
        assert.ok(printCheck.codeTail.endsWith('MV-FIXTURE-LAST\n'), 'reader print lost the oversized code tail marker');
        assert.equal(printCheck.codeTerminalNewline, true, 'reader print lost the oversized code terminal newline');
        assert.equal(printCheck.afterCodeHeading, 'After code', 'reader print lost Markdown after the oversized code fence');
      } else {
        assert.ok(printCheck.sectionCount > 0, 'reader print did not produce any streamed sections');
        assert.equal(printCheck.hasFixtureTailMarker, true, 'reader print lost the physical fixture tail marker');
      }
      assert.equal(printCheck.progress, 1, 'reader print progress did not reach completion');
      if (fixtureKind === 'staged-image') {
        assert.deepEqual(printCheck.images, [{ alt: 'Unsaved staged image', complete: true, naturalWidth: 1, naturalHeight: 1 }],
          `isolated Print did not decode the unsaved staged image: ${JSON.stringify(printCheck.images)}`);
        assert.equal(isolatedPrintPdfResult?.containsImage, true,
          'the produced PDF did not include the unsaved staged image');
      }
      if ((fixtureKind === 'mixed-gfm' || fixtureKind === 'dense-gfm')
          && printCheck.sourceLength >= 4 * 1024 * 1024) {
        assert.deepEqual(printCheck.gfmStructure,
          { table: true, task: true, nestedList: true, quote: true, alert: true, code: true },
          `the isolated Print child lost a GFM structure: ${JSON.stringify(printCheck.gfmStructure)}`);
        assert.ok(printCheck.plainCodeFenceCount > 0,
          'the Print preparation retains fenced code as plain text');
        assert.equal(printCheck.highlightedCodeFenceCount, 0,
          'Print preparation skips invisible syntax-highlight spans');
      }
      const printPreparationMs = Math.round(performance.now() - printStarted);
      const printReleaseDeadline = Date.now() + 15_000;
      while (Date.now() < printReleaseDeadline && isolatedPrintSessions.isOwnerBusy(sessionOwner)) {
        sampleRendererMemory();
        await delay(25);
      }
      assert.equal(isolatedPrintSessions.isOwnerBusy(sessionOwner), false,
        'the isolated Print session is released before owner-state assertions');
      if (process.env.MV_NATIVE_DOC_PRINT_PHASE_METRICS === '1') {
        const requiredPhases = ['print-render', 'stream-done', 'resource-wait-complete', 'print-entry'];
        if (process.env.MV_NATIVE_DOC_PRINT_TO_PDF === '1') {
          requiredPhases.push('pdf-capture-start', 'pdf-resolution');
        }
        const observedPhases = isolatedPrintPhaseMetrics.map((entry) => entry.phase);
        let lastIndex = -1;
        for (const phase of requiredPhases) {
          const phaseIndex = observedPhases.indexOf(phase);
          assert.ok(phaseIndex > lastIndex,
            `isolated Print phase ${phase} was missing or out of order: ${JSON.stringify(observedPhases)}`);
          lastIndex = phaseIndex;
        }
        assert.ok(isolatedPrintPhaseMetrics.every((entry) => Number.isSafeInteger(entry.printChildren)
          && Number.isSafeInteger(entry.elementCount) && Number.isSafeInteger(entry.textNodeCount)
          && Number.isSafeInteger(entry.textCharacterCount)),
        'isolated Print phase samples must include DOM counts without joining the full text');
      }
      if (process.env.MV_NATIVE_DOC_PRINT_TO_PDF === '1') {
        assert.ok(isolatedPrintPdfResult, 'isolated Print did not produce a PDF through Chromium');
        assert.equal(isolatedPrintPdfResult.header, '%PDF-', 'Chromium output is not a PDF');
        assert.ok(isolatedPrintPdfResult.bytes > 1000, 'Chromium produced an unexpectedly small PDF');
        assert.ok(isolatedPrintPdfResult.hasPageTree && isolatedPrintPdfResult.pageCount > 1,
          `Chromium pagination did not produce multiple PDF pages: ${JSON.stringify(isolatedPrintPdfResult)}`);
        assert.ok(isolatedPrintPdfResult.beforePrintEvents.some((state) => state.source === 'browser'),
          `Chromium did not fire beforeprint during PDF capture: ${JSON.stringify(isolatedPrintPdfResult.beforePrintEvents)}`);
        assert.ok(isolatedPrintPdfResult.beforePrintEvents.every((state) => state.sections > 0 && state.textLength > 0),
          `a beforeprint handler cleared the prepared store DOM: ${JSON.stringify(isolatedPrintPdfResult.beforePrintEvents)}`);
      }
      await snapshotRendererState('reader print completed');
      const readerState = await window.webContents.executeJavaScript(`(() => {
        const documentState = window.markdownVisionReader.getDocument();
        return { loading: documentState?.loading === true,
          documentId: documentState?.documentId ?? null,
          storePresent: Boolean(documentState?.documentStore),
          sourceLength: documentState?.documentStore?.length ?? null,
          sourceRevision: documentState?.documentStore?.revision ?? null,
          editing: document.body.classList.contains('is-editing'),
          readerSections: document.querySelector('#markdownOutput')?.childElementCount ?? 0,
          printSections: document.querySelector('#printDocument')?.childElementCount ?? 0,
          printEnabled: !document.querySelector('#printButton')?.disabled,
          readerVirtualPages: typeof readerPageVirtualizer === 'undefined'
            ? null : readerPageVirtualizer?.getStats?.() ?? null };
      })()`);
      assert.equal(readerState.loading, false, 'reader state remains loaded after print preparation');
      assert.equal(readerState.documentId, ownerBeforePrint.documentId, 'isolated Print keeps the owner document selected');
      assert.equal(readerState.storePresent, true, 'reader print preserves the open document store');
      assert.equal(readerState.sourceLength, ownerBeforePrint.length, 'isolated Print preserves the owner source length');
      assert.equal(readerState.sourceRevision, ownerBeforePrint.revision, 'isolated Print preserves the owner revision');
      assert.equal(readerState.editing, false, 'reader-only Print leaves the owner in Reader mode');
      assert.ok(readerState.readerSections > 0, 'reader print preserves the rendered reader tree');
      assert.equal(readerState.printSections, 0, 'reader-mode print output is cleared after the stub returns');
      assert.equal(readerState.printEnabled, true, 'printing restores the print command after completion');
      assert.equal(isolatedPrintSessions.isOwnerBusy(sessionOwner), false, 'the isolated Print session is released');
      assert.deepEqual(isolatedPrintRendererErrors, [], 'the isolated Print renderer produced no uncaught errors');
      assert.deepEqual(rendererErrors, [], 'reader print produced no uncaught owner-renderer error');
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
        loadAndRenderMs, printPreparationMs, printCheck, isolatedPrintPdfResult, readerState, rendererErrors,
        isolatedPrintRendererPid, isolatedPrintRendererMemoryPeaks: Object.fromEntries(isolatedPrintMemoryPeaks),
        isolatedPrintPhaseMetrics,
        isolatedPrintMemoryCeilingsMiB: { privateBytes: rendererPrivateBytesCeilingMiB,
          workingSet: rendererWorkingSetCeilingMiB },
        isolatedPrintMemoryLimitMessage,
        privateBytesMiB: rendererMemory?.privateBytes ? Math.round(rendererMemory.privateBytes / 1024) : null,
        workingSetMiB: rendererMemory?.workingSetSize ? Math.round(rendererMemory.workingSetSize / 1024) : null,
        rendererMemoryPeaks: Object.fromEntries(rendererMemoryPeaks), rendererStateSnapshots,
      }, null, 2));
      await window.webContents.executeJavaScript('(async () => window.markdownVisionReader.getDocument().documentStore.dispose())()');
      assert.equal(sessionCloseCalls, 1, 'reader print isolation did not close its native read session');
      safeLog('log', process.env.MV_NATIVE_DOC_PRINT_TO_PDF === '1'
        ? 'Native reader Print and Chromium PDF pagination check passed.'
        : 'Native reader print preparation check passed; native pagination was stubbed.');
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
    if (process.env.MV_NATIVE_DOC_PROGRESSIVE_FIND === '1') {
      const earlySearch = await window.webContents.executeJavaScript(`(async () => {
        document.querySelector('#searchButton').click();
        const input = document.querySelector('#searchInput');
        input.value = 'MV-FIXTURE-FIRST';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
          const active = window.CSS?.highlights?.get('markdown-search-active');
          if (active?.size) return { found: [...active][0].toString(),
            busy: document.querySelector('#searchCount').getAttribute('aria-busy'),
            progress: document.querySelector('#searchCount').textContent };
          await new Promise(requestAnimationFrame);
        }
        return { found: '', busy: document.querySelector('#searchCount').getAttribute('aria-busy') };
      })()`);
      assert.equal(earlySearch.found, 'MV-FIXTURE-FIRST', 'Reader Find exposes the first physical-file match');
      assert.equal(earlySearch.busy, 'true', 'the first Reader match is usable before the physical-file scan finishes');
      assert.ok(earlySearch.progress.includes('%'), 'Reader Find displays size-aware progress during the scan');
      safeLog('log', `Progressive Reader Find: ${JSON.stringify(earlySearch)}`);
      await window.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#searchInput');
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#searchButton').click();
      })()`);
    }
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
    let tailEditAndFormatMs = null;
    let streamedSaveMs = null;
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
      if (process.env.MV_NATIVE_DOC_PLAIN_EDIT_PROOF === '1') {
        const plainEdit = await window.webContents.executeJavaScript(`(async () => {
          const reader = window.markdownVisionReader;
          const store = reader.getDocument().documentStore;
          document.querySelector('.editor-views [data-view="source"]').click();
          const field = document.querySelector('#markdownSource');
          const originalRevision = store.revision;
          const at = field.value.indexOf('Plain paragraph for a verified line break');
          if (at < 0) throw new Error('The plain proof fixture was not in the editing window');
          field.focus();
          field.setRangeText('\\n', at + 'Plain paragraph '.length, at + 'Plain paragraph '.length, 'end');
          field.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', bubbles: true }));
          const deadline = Date.now() + 10000;
          while (store.revision === originalRevision && Date.now() < deadline) await new Promise(r => setTimeout(r, 20));
          if (store.revision === originalRevision) throw new Error('The plain paragraph edit did not commit');
          const revision = store.revision;
          await new Promise(r => setTimeout(r, 1000));
          const logicalRevision = readerMarkdownContextIndex?.logicalRevisionByExternal.get(revision);
          const record = readerMarkdownContextIndex?.editsByRevision.get(logicalRevision);
          const result = { structural: record?.structural, global: record?.global,
            rebuilding: Boolean(markdownContextRebuild || markdownContextRebuildTimer),
            beginning: reader.getMarkdownSourceContext(0, 5, store, revision) };
          document.querySelector('#editorTools [data-command="undo"]').click();
          const undoDeadline = Date.now() + 10000;
          while (store.revision !== originalRevision && Date.now() < undoDeadline) await new Promise(r => setTimeout(r, 20));
          if (store.revision !== originalRevision) throw new Error('The plain paragraph edit did not undo');
          return result;
        })()`);
        assert.equal(plainEdit.structural, false, 'a verified plain line break preserves indexed block context');
        assert.equal(plainEdit.global, false, 'a verified plain line break preserves global dependencies');
        assert.equal(plainEdit.rebuilding, false, 'a verified plain line break does not rescan the document');
        assert.equal(plainEdit.beginning.safe, true, 'earlier formatting context stays available after the edit');
        safeLog('log', 'Native plain paragraph proof: ' + JSON.stringify(plainEdit));
      }
      if (process.env.MV_NATIVE_DOC_CONTEXT_REBUILD === '1') {
        const rebuild = await window.webContents.executeJavaScript(`(async () => {
          const reader = window.markdownVisionReader;
          const store = reader.getDocument().documentStore;
          document.querySelector('.editor-views [data-view="source"]').click();
          const field = document.querySelector('#markdownSource');
          const previousRevision = store.revision;
          const originalLength = store.length;
          const position = Math.min(20, field.value.length);
          field.focus();
          field.setRangeText('\\n', position, position, 'end');
          field.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', data: null, bubbles: true }));
          const editDeadline = Date.now() + 10000;
          while (store.revision === previousRevision && Date.now() < editDeadline) await new Promise(r => setTimeout(r, 20));
          if (store.revision === previousRevision) throw new Error('The structural edit did not commit');
          const revision = store.revision;
          const tail = await store.readTextRange(Math.max(0, store.length - 512), store.length);
          const found = tail.lastIndexOf('MV-FIXTURE-LAST');
          if (found < 0) throw new Error('The tail marker was not found after the structural edit');
          const marker = store.length - tail.length + found;
          const head = await store.readTextRange(0, Math.min(512, store.length));
          const headMarker = head.indexOf('MV-FIXTURE-FIRST');
          if (headMarker < 0) throw new Error('The first marker was not found after the structural edit');
          const initial = reader.getMarkdownSourceContext(marker, marker + 5, store, revision);
          const start = performance.now();
          const deadline = Date.now() + 180000;
          let context;
          let earlyReadyMs = null;
          let earlyReadyBeforeTail = false;
          while (Date.now() < deadline) {
            context = reader.getMarkdownSourceContext(marker, marker + 5, store, revision);
            if (earlyReadyMs === null && reader.getMarkdownSourceContext(headMarker, headMarker + 5, store, revision).safe) {
              earlyReadyMs = performance.now() - start;
              earlyReadyBeforeTail = !context.safe;
            }
            if (context.safe) break;
            await new Promise(r => setTimeout(r, 50));
          }
          if (!context?.safe) throw new Error('Context did not recover after the structural edit: ' + JSON.stringify(context));
          const elapsedMs = performance.now() - start;
          document.querySelector('#editorTools [data-command="undo"]').click();
          const undoDeadline = Date.now() + 10000;
          while ((store.length !== originalLength || store.revision === revision) && Date.now() < undoDeadline) {
            await new Promise(r => setTimeout(r, 20));
          }
          if (store.length !== originalLength || store.revision === revision) throw new Error('The structural edit did not undo');
          const undoContextDeadline = Date.now() + 180000;
          while ((readerMarkdownContextIndex?.store !== store || readerMarkdownContextIndex?.baseRevision !== store.revision
              || !readerMarkdownContextIndex?.complete) && Date.now() < undoContextDeadline) {
            await new Promise(r => setTimeout(r, 50));
          }
          if (readerMarkdownContextIndex?.store !== store || readerMarkdownContextIndex?.baseRevision !== store.revision
              || !readerMarkdownContextIndex?.complete) throw new Error('Context did not recover after undo');
          return { initial, final: context, elapsedMs, revision, undone: true, earlyReadyMs, earlyReadyBeforeTail };
        })()`);
        assert.equal(rebuild.initial.safe, false, 'the changed suffix stays uncertain until reindexed');
        assert.equal(rebuild.final.safe, true, 'the tail context recovers after reindexing');
        if (fixtureKind === 'mixed-gfm' || fixtureKind === 'dense-gfm') {
          assert.equal(rebuild.earlyReadyBeforeTail, true,
            'the verified document prefix becomes editable before the tail finishes reindexing');
        }
        safeLog('log', 'Native context rebuild: ' + JSON.stringify(rebuild));
      }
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
        source.dispatchEvent(new Event('select', { bubbles: true }));
        return { selected, formattedText: selected.trim(), start, end };
      })()`);
      const boundaryToolbarDeadline = Date.now() + 5000;
      let boundaryToolbarReady = false;
      while (Date.now() < boundaryToolbarDeadline) {
        boundaryToolbarReady = await window.webContents.executeJavaScript(
          `!document.querySelector('#editorTools [data-command="bold"]').disabled`);
        if (boundaryToolbarReady) break;
        await delay(20);
      }
      if (!boundaryToolbarReady) {
        const diagnostic = await window.webContents.executeJavaScript(`(() => ({
          selection: document.querySelector('#markdownSource').value.slice(
            document.querySelector('#markdownSource').selectionStart, document.querySelector('#markdownSource').selectionEnd),
          buttonTitle: document.querySelector('#editorTools [data-command="bold"]').title,
          index: readerMarkdownContextIndex ? { ranges: readerMarkdownContextIndex.ranges.length,
            uncertainRegions: readerMarkdownContextIndex.uncertainRegions.length,
            lastUncertain: readerMarkdownContextIndex.uncertainRegions.at(-1),
            overflowFrom: readerMarkdownContextIndex.overflowFrom,
            coveredThrough: readerMarkdownContextIndex.coveredThrough, complete: readerMarkdownContextIndex.complete,
            invalid: readerMarkdownContextIndex.invalid } : null,
        }))()`);
        throw new Error('The toolbar did not recognize the selected boundary prose: ' + JSON.stringify(diagnostic));
      }
      await window.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"bold\\"]").click()');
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
      const tailEditStarted = performance.now();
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
      tailEditAndFormatMs = Math.round(performance.now() - tailEditStarted);
      await snapshotRendererState('tail edit ready to save');
      sampleRendererMemory();
      memoryPhase = 'streamed Save/rebind';
      const streamedSaveStarted = performance.now();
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
      streamedSaveMs = Math.round(performance.now() - streamedSaveStarted);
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
      memoryPhase = 'isolated print preparation';
      const ownerBeforePrint = await window.webContents.executeJavaScript(`(async () => {
        const documentState = window.markdownVisionReader.getDocument();
        const store = documentState.documentStore;
        const length = store.length;
        return { editing: document.body.classList.contains('is-editing'),
          dirty: window.markdownVisionReader.hasUnsavedChanges(),
          documentId: documentState.documentId, length, revision: store.revision,
          theme: document.documentElement.dataset.theme || '',
          locale: document.documentElement.lang || '',
          direction: document.documentElement.dir || '',
          pageBackground: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
          sourceTail: await store.readTextRange(Math.max(0, length - 256), length),
          printSections: document.querySelector('#printDocument')?.childElementCount ?? 0 };
      })()`);
      assert.equal(ownerBeforePrint.editing, true, 'the full workflow prints from the active editor');
      assert.equal(ownerBeforePrint.dirty, true, 'the redone tail edit is unsaved before isolated Print');
      if (printFidelityMode) {
        assert.equal(ownerBeforePrint.theme, 'light', 'the owner fidelity fixture starts in its non-default light theme');
        assert.equal(ownerBeforePrint.locale, 'fr', 'the owner fidelity fixture uses French');
      }
      assert.ok(ownerBeforePrint.sourceTail.includes('MV-FIXTURE-EDITED'),
        'the owner store contains the unsaved edited tail before isolated Print');
      isolatedPrintSummary = null;
      isolatedPrintPdfResult = null;
      isolatedPrintRendererErrors.length = 0;
      isolatedPrintCancelTriggered = false;
      isolatedPrintCancelProgress = null;
      isolatedPrintCancelResult = null;
      isolatedPrintPdfCancellation = null;
      const printStarted = performance.now();
      await window.webContents.executeJavaScript('document.querySelector("#printButton").click()');
      const printDeadline = Date.now() + printTimeoutMs;
      const cancelDuringPdfMode = process.env.MV_NATIVE_DOC_CANCEL_DURING_PDF === '1';
      const cancelPrintMode = process.env.MV_NATIVE_DOC_CANCEL_PRINT === '1' || cancelDuringPdfMode;
      if (cancelPrintMode) {
        while (Date.now() < printDeadline
            && (isolatedPrintCancelResult === null || (cancelDuringPdfMode && isolatedPrintPdfCancellation === null))) {
          sampleRendererMemory();
          await delay(25);
        }
        assert.equal(isolatedPrintCancelTriggered, true,
          'the isolated Print child did not report progress at which the owner can cancel');
        assert.ok(isolatedPrintCancelProgress >= 0.1,
          `Print cancellation was triggered before 10% progress: ${isolatedPrintCancelProgress}`);
        if (cancelDuringPdfMode) {
          assert.equal(isolatedPrintCancelProgress, 1,
            `pagination cancellation must start after progress reaches 100%, got ${isolatedPrintCancelProgress}`);
          assert.deepEqual(isolatedPrintPdfCancellation?.ownerState, {
            visible: true, disabled: false, progressVisible: true, progress: 1, statusVisible: true,
          }, `the owner Cancel control was not available during pagination: ${JSON.stringify(isolatedPrintPdfCancellation)}`);
          assert.deepEqual(isolatedPrintPdfCancellation?.clickResult,
            { visible: true, disabled: false, progress: 1, clicked: true },
            `the real owner Cancel button did not receive the click during pagination: ${JSON.stringify(isolatedPrintPdfCancellation)}`);
          assert.equal(isolatedPrintPdfCancellation?.pdfInFlightAtClick, true,
            'the owner button was clicked after the compositor had already settled');
          assert.equal(isolatedPrintPdfCancellation?.reservationReleased, true,
            'the print reservation remains held after pagination cancellation');
          assert.equal(isolatedPrintPdfCancellation?.childDestroyed, true,
            'the isolated compositor child was not destroyed after owner cancellation');
          assert.equal(isolatedPrintPdfCancellation?.pdfOutcome.status, 'rejected',
            `Chromium pagination did not stop when its child was destroyed: ${JSON.stringify(isolatedPrintPdfCancellation?.pdfOutcome)}`);
          assert.equal(isolatedPrintPdfResult, null, 'a canceled compositor must not leave a completed PDF result');
          isolatedPrintCancelResult = { ...isolatedPrintPdfCancellation.clickResult, pdfInFlight: true };
        } else {
          assert.deepEqual(isolatedPrintCancelResult, { visible: true, disabled: false, clicked: true },
            `the owner Cancel button was not available at the progress checkpoint: ${JSON.stringify(isolatedPrintCancelResult)}`);
        }
      } else {
        while (Date.now() < printDeadline && !isolatedPrintSummary) {
          sampleRendererMemory();
          await delay(25);
        }
      }
      printCheck = cancelPrintMode ? null : isolatedPrintSummary;
      if (!cancelPrintMode) assert.ok(printCheck, 'isolated Print did not reach its pagination stub');
      const releaseDeadline = Date.now() + (process.env.MV_NATIVE_DOC_PRINT_TO_PDF === '1' ? 60_000 : 15_000);
      let nextReleaseLog = Date.now() + 1_000;
      while (Date.now() < releaseDeadline && isolatedPrintSessions.isOwnerBusy(sessionOwner)) {
        sampleRendererMemory();
        if (Date.now() >= nextReleaseLog) {
          safeLog('log', 'Waiting for isolated Print reservation release: ' + JSON.stringify({
            busy: isolatedPrintSessions.isOwnerBusy(sessionOwner),
          }));
          nextReleaseLog = Date.now() + 1_000;
        }
        await delay(25);
      }
      assert.equal(isolatedPrintSessions.isOwnerBusy(sessionOwner), false,
        'the isolated Print session is released before owner-state assertions');
      if (process.env.MV_NATIVE_DOC_PRINT_TO_PDF === '1' && !cancelPrintMode) {
        assert.ok(isolatedPrintPdfResult, 'isolated Print did not produce a PDF through Chromium');
        assert.equal(isolatedPrintPdfResult.header, '%PDF-', 'Chromium output is not a PDF');
        assert.ok(isolatedPrintPdfResult.bytes > 1000, 'Chromium produced an unexpectedly small PDF');
        assert.ok(isolatedPrintPdfResult.hasPageTree && isolatedPrintPdfResult.pageCount > 1,
          `Chromium pagination did not produce multiple PDF pages: ${JSON.stringify(isolatedPrintPdfResult)}`);
        assert.ok(isolatedPrintPdfResult.beforePrintEvents.some((state) => state.source === 'browser'),
          `Chromium did not fire beforeprint during PDF capture: ${JSON.stringify(isolatedPrintPdfResult.beforePrintEvents)}`);
        assert.ok(isolatedPrintPdfResult.beforePrintEvents.every((state) => state.sections > 0 && state.textLength > 0),
          `a beforeprint handler cleared the prepared store DOM: ${JSON.stringify(isolatedPrintPdfResult.beforePrintEvents)}`);
      }
      const printPreparationMs = Math.round(performance.now() - printStarted);
      assert.notEqual(isolatedPrintRendererPid, window.webContents.getOSProcessId(),
        'the physical Print renderer uses a separate process');
      if (cancelPrintMode) {
        assert.equal(printCheck, null, 'canceled isolated Print must not report a completed pagination pass');
      } else {
        assert.equal(printCheck.readerMode, true, 'the isolated renderer enters Reader mode for printing');
        assert.equal(printCheck.printCalls, 1, 'the isolated pagination stub is invoked exactly once');
        assert.equal(printCheck.workerStarts, 1, 'one isolated store-backed print starts exactly one worker');
        assert.equal(printCheck.documentId, ownerBeforePrint.documentId, 'Print uses the selected owner document');
        assert.equal(printCheck.sourceLength, ownerBeforePrint.length, 'Print pins the complete owner source');
        assert.equal(printCheck.sourceRevision, ownerBeforePrint.revision, 'Print pins the unsaved owner revision');
        if (printFidelityMode) assertPrintFidelity(printCheck, ownerBeforePrint);
        assertStoreBackedPrintFootnote(printCheck, fixtureKind);
        assert.ok(printCheck.sectionCount > 0,
          'isolated Print did not produce any output sections');
        if ((fixtureKind === 'mixed-gfm' || fixtureKind === 'dense-gfm')
            && printCheck.sourceLength >= 4 * 1024 * 1024) {
          assert.deepEqual(printCheck.gfmStructure,
            { table: true, task: true, nestedList: true, quote: true, alert: true, code: true },
            `the isolated Print child lost a GFM structure: ${JSON.stringify(printCheck.gfmStructure)}`);
        }
        if (fixtureKind === 'fenced-code') {
          assert.ok(printCheck.codeSegmentCount > 100, 'isolated Print did not retain oversized code in bounded segments');
          assert.ok(printCheck.codeTail.endsWith(formatTailMarker ? '**MV-FIXTURE-EDITED**\n' : 'MV-FIXTURE-EDITED\n'),
            'isolated Print lost the unsaved tail inside the oversized code fence');
          assert.equal(printCheck.codeTerminalNewline, true, 'isolated Print lost the oversized code final newline');
          assert.equal(printCheck.afterCodeHeading, 'After code', 'isolated Print lost Markdown after the oversized code fence');
        }
        assert.equal(printCheck.disclosureOpen, fixtureKind === 'fenced-code' ? null : true,
          'isolated Print preserves or expands disclosure content for printing');
        assert.equal(printCheck.progress, 1, 'isolated Print progress reaches completion');
      }
      assert.deepEqual(isolatedPrintRendererErrors, [], 'the isolated Print renderer produced no uncaught errors');
      await snapshotRendererState('isolated print complete');
      memoryPhase = 'isolated print owner verification';
      let ownerAfterPrint = null;
      const ownerReadyDeadline = Date.now() + 15_000;
      while (Date.now() < ownerReadyDeadline) {
        ownerAfterPrint = await window.webContents.executeJavaScript(`(async () => {
        const documentState = window.markdownVisionReader.getDocument();
        const store = documentState.documentStore;
        const length = store.length;
        return { editing: document.body.classList.contains('is-editing'),
          dirty: window.markdownVisionReader.hasUnsavedChanges(),
          documentId: documentState.documentId, length, revision: store.revision,
          sourceTail: await store.readTextRange(Math.max(0, length - 256), length),
          printSections: document.querySelector('#printDocument')?.childElementCount ?? 0,
          printEnabled: !document.querySelector('#printButton')?.disabled,
          printStatusHidden: document.querySelector('#printStatus')?.hidden === true,
          printStatus: document.querySelector('#printStatusLabel')?.textContent || '',
          printProgressHidden: document.querySelector('#printProgress')?.hidden === true,
          cancelPrintHidden: document.querySelector('#cancelPrint')?.hidden === true };
        })()`);
        if (ownerAfterPrint.printEnabled) break;
        await delay(25);
      }
      assert.equal(ownerAfterPrint.editing, ownerBeforePrint.editing, 'isolated Print leaves the owner in Edit');
      assert.equal(ownerAfterPrint.dirty, ownerBeforePrint.dirty, 'isolated Print preserves the unsaved dirty state');
      assert.equal(ownerAfterPrint.documentId, ownerBeforePrint.documentId, 'isolated Print keeps the owner document selected');
      assert.equal(ownerAfterPrint.length, ownerBeforePrint.length, 'isolated Print preserves document length');
      assert.equal(ownerAfterPrint.revision, ownerBeforePrint.revision, 'isolated Print preserves the owner revision');
      assert.equal(ownerAfterPrint.sourceTail, ownerBeforePrint.sourceTail, 'isolated Print leaves owner source unchanged');
      assert.equal(ownerAfterPrint.printSections, 0, 'the owner renderer does not retain the child print DOM');
      assert.equal(ownerAfterPrint.printEnabled, true, 'Print is re-enabled after the child closes');
      if (cancelPrintMode) {
        assert.equal(ownerAfterPrint.printStatusHidden, true, 'canceled Print clears the owner status');
        assert.equal(ownerAfterPrint.printStatus, '', 'canceled Print clears the owner status text');
        assert.equal(ownerAfterPrint.printProgressHidden, true, 'canceled Print hides the progress bar');
        assert.equal(ownerAfterPrint.cancelPrintHidden, true, 'canceled Print hides the Cancel control');
      }
      assert.deepEqual(rendererErrors, [], 'isolated Print produced no uncaught owner-renderer errors');
      readerTailAfterPrint = ownerAfterPrint.sourceTail.includes('MV-FIXTURE-EDITED');
      assert.equal(readerTailAfterPrint, true, 'the owner keeps its unsaved edited tail after isolated Print');
      const historyDeadline = Date.now() + 30_000;
      await window.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"undo\\"]").click()');
      let postPrintUndo = null;
      while (Date.now() < historyDeadline) {
        postPrintUndo = await window.webContents.executeJavaScript(`(async () => {
          const documentState = window.markdownVisionReader.getDocument();
          const store = documentState.documentStore;
          const tail = await store.readTextRange(Math.max(0, store.length - 256), store.length);
          return { tail, dirty: window.markdownVisionReader.hasUnsavedChanges() };
        })()`);
        const expectedUndo = formatTailMarker
          ? postPrintUndo.tail.includes('MV-FIXTURE-EDITED') && !postPrintUndo.tail.includes('**MV-FIXTURE-EDITED**')
          : postPrintUndo.tail.includes('MV-FIXTURE-LAST') && !postPrintUndo.tail.includes('MV-FIXTURE-EDITED');
        if (expectedUndo && postPrintUndo.dirty) break;
        await delay(25);
      }
      assert.ok(postPrintUndo?.dirty, 'Undo remains available after isolated Print');
      assert.ok(formatTailMarker
        ? postPrintUndo.tail.includes('MV-FIXTURE-EDITED') && !postPrintUndo.tail.includes('**MV-FIXTURE-EDITED**')
        : postPrintUndo.tail.includes('MV-FIXTURE-LAST') && !postPrintUndo.tail.includes('MV-FIXTURE-EDITED'),
      `post-Print Undo did not restore the prior edit state: ${JSON.stringify(postPrintUndo)}`);
      await window.webContents.executeJavaScript('document.querySelector("#editorTools [data-command=\\"redo\\"]").click()');
      let postPrintRedo = null;
      while (Date.now() < historyDeadline) {
        postPrintRedo = await window.webContents.executeJavaScript(`(async () => {
          const documentState = window.markdownVisionReader.getDocument();
          const store = documentState.documentStore;
          return { tail: await store.readTextRange(Math.max(0, store.length - 256), store.length),
            dirty: window.markdownVisionReader.hasUnsavedChanges(), revision: store.revision };
        })()`);
        if (postPrintRedo.tail === ownerBeforePrint.sourceTail && postPrintRedo.dirty) break;
        await delay(25);
      }
      assert.equal(postPrintRedo.tail, ownerBeforePrint.sourceTail,
        'Redo restores the exact unsaved edit after isolated Print');
      assert.equal(postPrintRedo.dirty, true, 'Redo leaves the restored owner edit dirty');
      memoryPhase = 'Reader restore from source store';
      await window.webContents.executeJavaScript(`(() => {
        window.__nativeReaderRestore = null;
        document.addEventListener('markdownvision:largedocumentrendered', (event) => {
          window.__nativeReaderRestore = event.detail || {};
        }, { once: true });
        document.querySelector('#editorToggle').click();
      })()`);
      const readerRestoreDeadline = Date.now() + readerRestoreTimeoutMs;
      let readerRestoreState = null;
      while (Date.now() < readerRestoreDeadline) {
        readerRestoreState = await window.webContents.executeJavaScript(`(async () => {
          const documentState = window.markdownVisionReader.getDocument();
          const store = documentState.documentStore;
          const length = store.length;
          const stats = typeof readerPageVirtualizer === 'undefined'
            ? null : readerPageVirtualizer?.getStats?.() ?? null;
          const ready = !document.body.classList.contains('is-editing')
            && documentState.loading !== true && stats?.pages > 0;
          return { editing: document.body.classList.contains('is-editing'),
            loading: documentState.loading === true, dirty: window.markdownVisionReader.hasUnsavedChanges(),
            documentId: documentState.documentId, length, revision: store.revision,
            tailSource: await store.readTextRange(Math.max(0, length - 256), length),
            readerSections: document.querySelector('#markdownOutput')?.childElementCount ?? 0,
            printSections: document.querySelector('#printDocument')?.childElementCount ?? 0,
            stats, ready, restoreEvent: window.__nativeReaderRestore };
        })()`);
        if (readerRestoreState.ready && readerRestoreState.tailSource.includes('MV-FIXTURE-EDITED')) break;
        await delay(25);
      }
      assert.equal(readerRestoreState?.ready, true,
        `Reader restoration did not render from the source store: ${JSON.stringify(readerRestoreState)}`);
      assert.equal(readerRestoreState.dirty, true, 'Reader restoration preserves the unsaved edit');
      assert.equal(readerRestoreState.documentId, ownerBeforePrint.documentId, 'Reader restoration keeps the document selected');
      assert.equal(readerRestoreState.revision, postPrintRedo.revision, 'Reader restoration keeps the post-Redo revision');
      assert.equal(readerRestoreState.printSections, 0, 'Reader restoration does not adopt the child Print DOM');
      assert.equal(Boolean(readerRestoreState.restoreEvent?.reusedPreparedPrintDocument), false,
        'Reader restoration renders from source instead of reusing Print output');
      assert.ok(readerRestoreState.stats.pages > 24 && readerRestoreState.stats.residentPages <= 40,
        'Reader restoration returns to a bounded virtual page window');
      const restoredTailPage = await window.webContents.executeJavaScript(`(async () => {
        const virtualizer = readerPageVirtualizer;
        const record = virtualizer?.records?.at(-1) || null;
        const pin = record ? virtualizer.pinPageIndex(record.pageIndex) : null;
        try {
          const section = record ? await virtualizer.restorePageIndex(record.pageIndex)
            : document.querySelector('#markdownOutput')?.lastElementChild;
          return { renderedTail: section?.textContent?.slice(-256) || '', virtualized: record?.virtual === true };
        } finally { if (pin) virtualizer.releasePagePin(pin); }
      })()`);
      assert.ok(restoredTailPage.renderedTail.includes('MV-FIXTURE-EDITED'),
        `the source-backed Reader lost its saved tail after isolated Print: ${JSON.stringify(restoredTailPage)}`);
      readerTailAfterPrint = restoredTailPage.renderedTail.includes('MV-FIXTURE-EDITED');
      sampleRendererMemory();
      await snapshotRendererState('Reader restored from source after isolated Print');
      safeLog('log', JSON.stringify({ printPreparationMs, printCheck, isolatedPrintPdfResult,
        printCancellation: cancelPrintMode ? { progress: isolatedPrintCancelProgress,
          click: isolatedPrintCancelResult, triggered: isolatedPrintCancelTriggered,
          pdf: isolatedPrintPdfCancellation } : null, ownerBeforePrint,
        ownerAfterPrint, postPrintUndo, postPrintRedo, readerRestoreState, restoredTailPage, isolatedPrintRendererErrors,
        isolatedPrintRendererPid, isolatedPrintRendererMemoryPeaks: Object.fromEntries(isolatedPrintMemoryPeaks),
        isolatedPrintPhaseMetrics,
        rendererMemoryPeaks, rendererStateSnapshots }, null, 2));
    }
    // Historical parent-renderer comparison only; isolated Print acceptance above is authoritative.
    if (useDocumentStore && process.env.MV_NATIVE_DOC_PRINT_LEGACY === '1') {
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
          const codePages = [...target.querySelectorAll('pre.large-code-fragment > code.large-code-streamed')];
          const lastCodePage = codePages.at(-1);
          window.__nativeCheckPrint = {
            sectionCount: target.querySelectorAll('.large-markdown-section').length,
            tail: target.lastElementChild?.textContent.slice(-80) || '',
            printCalls: window.__nativeCheckPrintCalls,
            workerStarts: window.__nativePrintWorkerStarts,
            codeSegmentCount: codePages.length,
            codeTail: lastCodePage?.lastElementChild?.textContent.slice(-80) || '',
            codeTerminalNewline: lastCodePage?.dataset.codeTerminalNewline === 'true',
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
      '(() => { const output = document.querySelector("#markdownOutput"); const code = [...(output?.querySelectorAll(".large-code-page .large-code-segment") || [])].at(-1); const tail = code?.textContent || output?.lastElementChild?.textContent || ""; return tail.slice(-128).includes("MV-FIXTURE-EDITED") || tail.slice(-128).includes("MV-FIXTURE-LAST"); })()');
    assert.ok(readBytes >= fixtureBytes, 'native reads did not cover the complete file');
    if (!useDocumentStore) assert.equal(readBytes, fixtureBytes, 'the full-source route should read the file once');
    assert.deepEqual(rendererErrors, [], 'large-file editing and formatting produce no uncaught renderer errors');
    if (process.env.MV_NATIVE_DOC_CONTEXT_REBUILD === '1') {
      assert.deepEqual(nativeReadLifecycleErrors, [], 'context rebuild must not issue reads against a closed or busy session');
    }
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
    if (readProgress) {
      assert.ok(readProgress.lastValue >= 0.099 && readProgress.lastValue <= 0.101,
        `the size-aware reading phase should end at 10%, got ${readProgress.lastValue}`);
    }
    // The progress bar intentionally waits 180 ms before becoming visible.
    // A small file that indexes before that delay can go straight to rendering
    // without a visible 10% reading update.
    const completedReadProgress = readProgress?.lastValue ?? 0.1;
    assert.ok(preloadMetrics.phaseProgress.rendering?.firstValue >= completedReadProgress,
      'render progress started below the completed reading phase');
    const progressUpdateBudget = Math.ceil(preloadMetrics.loadFinishedMs / 25) + 20;
    assert.ok(progressValues.length <= progressUpdateBudget, 'native progress updates exceeded the responsiveness budget');
    const rendererPid = window.webContents.getOSProcessId();
    const rendererMemory = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
    if (process.env.MV_NATIVE_DOC_SUMMARY_ONLY !== '1') safeLog('log', JSON.stringify({
      fixtureBytes,
      fixtureKind,
      nativeReadChunkBytes,
      rendererChunkChars,
      nativeReadCalls: readCalls,
      nativeReadBytes: readBytes,
      nativeSessionCloseCalls: sessionCloseCalls,
      rendererErrors,
      loadAndRenderMs,
      searchMs: search.elapsedMs,
      tailEditAndFormatMs,
      streamedSaveMs,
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
    const runSummary = {
      fixtureBytes, fixtureKind, nativeReadChunkBytes, rendererChunkChars,
      firstContentMs: preloadMetrics.firstContentMs, loadAndRenderMs,
      searchMs: search.elapsedMs, tailEditAndFormatMs, streamedSaveMs,
      maxSampledEventLoopDelayMs: preloadMetrics.maxEventLoopDelayMs,
      nativeReadCalls: readCalls, nativeReadBytes: readBytes,
      nativeReadsByPhase: Object.fromEntries(nativeReadsByPhase),
      readerPageStats: rendererStateSnapshots[0]?.readerVirtualPages,
      markdownContextIndex: rendererStateSnapshots[0]?.markdownContextIndex,
      rendererHeapSnapshots: rendererStateSnapshots.map(({ phase, jsHeapUsedMiB, jsHeapTotalMiB, readerSections,
        storeCacheMiB, sourceWindowChars, cdpMemory }) => ({ phase, jsHeapUsedMiB, jsHeapTotalMiB, readerSections,
        storeCacheMiB, sourceWindowChars, ...(cdpMemory ? { cdpMemory } : {}) })),
      unregisteredOrIneligibleSectionCount: rendererStateSnapshots[0]?.unregisteredOrIneligibleSectionCount,
      unregisteredOrIneligibleDomWeightBytes: rendererStateSnapshots[0]?.unregisteredOrIneligibleDomWeightBytes,
      unregisteredDomWeightEstimateMethod: rendererStateSnapshots[0]?.unregisteredDomWeightEstimateMethod,
      rendererMemoryPeaks: Object.fromEntries(rendererMemoryPeaks),
      sectionMetrics: rendererStateSnapshots[0]?.sectionMetricProfile,
      rendererErrors,
    };
    safeLog('log', 'MV_NATIVE_DOC_A_B_SUMMARY:' + JSON.stringify(runSummary));
    if (process.env.MV_NATIVE_DOC_SUMMARY_FILE) {
      fs.appendFileSync(process.env.MV_NATIVE_DOC_SUMMARY_FILE, JSON.stringify(runSummary) + '\n', 'utf8');
    }
    safeLog('log', `${fixtureBytes.toLocaleString()}-byte native Electron open, render, progress, and Find check passed.`);
  } finally {
    if (memorySampler) clearInterval(memorySampler);
    if (sessionOwner !== null) await sessions.close(sessionOwner).catch(() => {});
    window.destroy();
  }
}).then(() => app.quit()).catch((error) => {
  safeLog('error', error.stack || String(error));
  app.exit(1);
});
