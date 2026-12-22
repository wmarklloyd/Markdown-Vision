'use strict';

require('../../src/electron/preload.cjs');
const { contextBridge, webFrame } = require('electron');

const startedAt = Date.now();
const metrics = {
  firstContentMs: null,
  loadFinishedMs: null,
  complete: null,
  progressValues: [],
  progressTimeline: [],
  phaseProgress: {},
  phaseTransitions: [],
  maxEventLoopDelayMs: 0,
};

contextBridge.exposeInMainWorld('markdownVisionNativeCheck', {
  largeDocumentQaHarness: true,
  recordProgress: (value, phase) => {
    metrics.progressValues.push(value);
    const elapsedMs = Date.now() - startedAt;
    if (phase) {
      const record = metrics.phaseProgress[phase] ||= {
        firstValue: value, firstElapsedMs: elapsedMs, lastValue: value, lastElapsedMs: elapsedMs,
      };
      record.lastValue = value;
      record.lastElapsedMs = elapsedMs;
    }
    const previous = metrics.progressTimeline.at(-1);
    if (!previous || previous.phase !== phase || elapsedMs - previous.elapsedMs >= 1_000 || value === 1) {
      metrics.progressTimeline.push({ value, phase, elapsedMs });
    }
  },
  snapshot: () => ({
    ...metrics,
    progressValues: [...metrics.progressValues],
  }),
});

window.addEventListener('DOMContentLoaded', () => {
  const status = document.querySelector('#documentOpenStatus');
  const recordPhase = () => {
    const phase = status?.dataset.phase || '';
    if (phase && metrics.phaseTransitions.at(-1)?.phase !== phase) {
      metrics.phaseTransitions.push({ phase, elapsedMs: Date.now() - startedAt });
    }
  };
  if (status) {
    new MutationObserver(recordPhase).observe(status, { attributes: true, attributeFilter: ['data-phase'] });
    recordPhase();
  }
  const output = document.querySelector('#markdownOutput');
  const recordContent = () => {
    if (metrics.firstContentMs === null && output?.textContent.trim()) {
      metrics.firstContentMs = Date.now() - startedAt;
    }
  };
  if (output) {
    new MutationObserver(recordContent).observe(output, { childList: true, subtree: true, characterData: true });
    recordContent();
  }
  document.addEventListener('markdownvision:documentloadfinished', (event) => {
    metrics.loadFinishedMs = Date.now() - startedAt;
    metrics.complete = event.detail?.complete === true;
  });
  const progress = document.querySelector('#documentOpenProgress');
  if (progress) void webFrame.executeJavaScript(`(() => {
    const element = document.querySelector('#documentOpenProgress');
    const native = Object.getOwnPropertyDescriptor(HTMLProgressElement.prototype, 'value');
    if (!element || !native?.set) return;
    Object.defineProperty(element, 'value', {
      configurable: true,
      get() { return native.get.call(this); },
      set(value) {
        native.set.call(this, value);
      window.markdownVisionNativeCheck.recordProgress(value,
        document.querySelector('#documentOpenStatus')?.dataset.phase || '');
      },
    });
  })()`);
  let expectedTick = performance.now() + 50;
  setInterval(() => {
    const now = performance.now();
    metrics.maxEventLoopDelayMs = Math.max(metrics.maxEventLoopDelayMs, now - expectedTick);
    expectedTick = now + 50;
  }, 50);
});
