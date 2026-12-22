'use strict';

// Functions the harness's page scripts use, installed in each page before a
// script runs. The document engine stores edits and renders pages
// asynchronously, so a script waits after each user action before it reads
// the result:
//   await __act(button.click())           the action, then the settled app
//   await __actEach('map', list, async (item) => ...)   one item at a time
//   __searchMarks('all' | 'active')       the Reader's highlighted matches
module.exports = `(() => { if (window.__act) return;
  const tick = () => new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(0);
  });
  const busy = () => {
    const reader = window.markdownVisionReader;
    if (!reader) return false;
    if (document.querySelector('#searchCount')?.getAttribute('aria-busy') === 'true') return true;
    return Boolean(reader.isEditingDocumentBusy?.() && !reader.isSaving?.())
      || (!document.body.classList.contains('is-editing') && reader.isLargeDocumentRendering?.())
      || (document.querySelector('#editorToggle')?.disabled && !reader.isOpeningDocument?.()
        && !reader.isPrintBusy?.() && reader.getDocument?.()?.loading !== true);
  };
  // Settled: nothing pending for three turns. An app kept busy by the test
  // itself (a stopped load, say) is read as it is after 2.5 seconds.
  window.__act = async (value) => {
    const deadline = performance.now() + 2500;
    for (let calm = 0; calm < 3 && performance.now() < deadline;) { await tick(); calm = busy() ? 0 : calm + 1; }
    return typeof value?.then === 'function' ? undefined : value;
  };
  window.__actEach = async (method, list, callback) => {
    const items = [...list];
    const results = [];
    for (let index = 0; index < items.length; index += 1) results.push(await callback(items[index], index, items));
    if (method === 'map') return results;
    if (method === 'flatMap') return results.flat();
    if (method === 'every') return results.every(Boolean);
    if (method === 'some') return results.some(Boolean);
    if (method === 'find') return items.find((_, index) => results[index]);
    if (method === 'filter') return items.filter((_, index) => results[index]);
  };
  // The Reader highlights matches as CSS highlight ranges. Each text node of
  // a match is returned as { text, match, active, node, start }.
  window.__searchMarks = (which = 'all') => {
    const active = [...(CSS.highlights.get('markdown-search-active') || [])][0];
    const all = [...(CSS.highlights.get('markdown-search') || [])];
    const parts = (all.length ? all : active ? [active] : []).flatMap((range, match) => {
      const root = range.commonAncestorContainer;
      const walker = document.createTreeWalker(root.nodeType === Node.TEXT_NODE ? root.parentNode : root, NodeFilter.SHOW_TEXT);
      const isActive = Boolean(active) && active.compareBoundaryPoints(Range.START_TO_START, range) === 0;
      const found = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node)) continue;
        const start = node === range.startContainer ? range.startOffset : 0;
        const end = node === range.endContainer ? range.endOffset : node.length;
        if (start < end) found.push({ text: node.data.slice(start, end), match: String(match), active: isActive, node, start });
      }
      return found;
    });
    return which === 'active' ? parts.filter((part) => part.active) : parts;
  };
})()`;
