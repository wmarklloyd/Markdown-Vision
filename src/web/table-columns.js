(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionTableColumns = api;
})(typeof self !== 'undefined' ? self : globalThis, () => {
  'use strict';

  // How wide the columns of a table are. Left to itself, the browser shares
  // the width by each column's longest cell, so one long cell among hundreds
  // takes room that the other rows leave empty while the columns beside it
  // wrap. Here every row counts: the widths are those that make the rows
  // together the shortest, a column stops once its text fits, and all of them
  // change smoothly with the window.
  const MAX_ROWS = 600;
  const ROUNDS = 60;
  // How closely a row's height follows its tallest cell: the sixth power of
  // its lines, as solve() works it out.
  const POWER = 6;
  // In em: a change too small to see.
  const SETTLED = 0.002;
  const STEP = 1.3 / (POWER + 1);

  const sum = (values) => values.reduce((total, value) => total + value, 0);

  // Widths in proportion to wanted, each between its floor and its cap, that
  // add up to available.
  function share(wanted, floors, caps, available) {
    const count = wanted.length;
    const width = (index, scale) => Math.min(caps[index], Math.max(floors[index], wanted[index] * scale));
    const fills = (scale) => {
      let total = 0;
      for (let index = 0; index < count; index += 1) total += width(index, scale);
      return total >= available;
    };
    let low = 0;
    let high = 1;
    while (!fills(high) && high < 1e9) high *= 2;
    while (high - low > high * 1e-7) {
      const middle = (low + high) / 2;
      if (fills(middle)) high = middle;
      else low = middle;
    }
    return wanted.map((_, index) => width(index, high));
  }

  // rows: for each row, the width each cell's text takes on one line. The
  // widths of the columns, or null where not even the floors fit.
  function solve(rows, floors, caps, available) {
    caps = caps.map((cap, index) => Math.max(cap, floors[index]));
    if (sum(caps) <= available) return caps;
    if (sum(floors) >= available) return null;
    let widths = share(caps.map(Math.sqrt), floors, caps, available);
    const count = caps.length;
    const powers = new Float64Array(count);
    const height = new Float64Array(count);
    for (let round = 0; round < ROUNDS; round += 1) {
      // Each column's part in the rows' heights. A row is one line high or, in
      // effect, as high as its tallest cell, with no step between the two. It
      // counts in proportion, so that a few very tall rows do not decide.
      height.fill(1e-9);
      for (const row of rows) {
        let total = 1;
        for (let index = 0; index < count; index += 1) {
          const square = (row[index] / widths[index]) ** 2;
          total += powers[index] = square * square * square;
        }
        for (let index = 0; index < count; index += 1) height[index] += powers[index] / total;
      }
      // The rows are shortest where height / width is the same for all
      // columns. There is one such place; small steps lead to it.
      const next = share(widths.map((width, index) => width * (height[index] / width) ** STEP), floors, caps, available);
      const settled = next.every((width, index) => Math.abs(width - widths[index]) < SETTLED);
      widths = next;
      if (settled) break;
    }
    return share(widths, floors, caps, available);
  }

  const percentile = (values, part) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((left, right) => left - right);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];
  };

  // From what was measured (in any one unit) to column widths. rem: the width
  // a column of code may always have.
  function columnWidths({ rows, words, codeWords, code }, available, rem) {
    const columns = code.length;
    const caps = code.map((isCode, column) => {
      const widest = rows.reduce((most, row) => Math.max(most, row[column]), 0);
      // Long unbroken identifiers do not take the table over.
      return isCode ? Math.min(widest, Math.max(rem, available / 4)) : widest;
    });
    const floors = code.map((isCode, column) => Math.min(caps[column], Math.max(words[column],
      // Code can break anywhere, but is hard to read in shreds.
      isCode ? Math.min(percentile(codeWords[column], 0.75), available / columns * 0.8) : 0)));
    return solve(rows, floors, caps, available);
  }

  // ---- In the page ----

  const CODE_SIZE = 0.82;
  const CODE_PADDING = 0.7 * CODE_SIZE;
  const CELL_PADDING = 1.2;
  const TABLE_SIZE = 0.9;
  const MEASURED_AT = 100;
  const WIDE_SCRIPT = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

  let context = null;
  let sheet = null;
  let nextId = 1;
  const fitted = new Map();
  // Read again when the settings change: each reading styles the page.
  const surfaceFonts = new Map();
  const measured = new WeakMap();
  const groups = new WeakMap();
  let readerWidth = 0;

  const surfaceOf = (id) => document.getElementById(id);
  const supported = () => {
    if (sheet) return true;
    if (typeof document === 'undefined' || !('adoptedStyleSheets' in document) || typeof WeakRef !== 'function') return false;
    try {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      context = document.createElement('canvas').getContext('2d');
    } catch { sheet = null; }
    return Boolean(sheet && context);
  };

  // Text only. Pictures, spanning cells and the like are left to the browser.
  function suits(table) {
    const columns = table.rows[0]?.cells.length || 0;
    return columns > 1 && columns <= 40
      && !table.querySelector('img, video, iframe, pre, table, svg, textarea, [colspan], [rowspan], [width], [style*="width"]')
      && [...table.rows].every((row) => row.cells.length === columns);
  }

  // Widths in em of the table's text.
  function measure(table, fonts) {
    const widthOf = (text, bold, code) => {
      const font = `${bold ? 700 : fonts.weight} ${MEASURED_AT}px ${code ? fonts.mono : fonts.text}`;
      if (context.font !== font) context.font = font;
      return context.measureText(text).width / MEASURED_AT * (code ? CODE_SIZE : 1);
    };
    const all = [...table.rows];
    const step = Math.max(1, all.length / MAX_ROWS);
    const picked = [];
    for (let at = 0; at < all.length; at += step) picked.push(all[Math.floor(at)]);
    const columns = all[0].cells.length;
    const result = { rows: [], words: Array(columns).fill(0), code: Array(columns).fill(false),
      codeWords: Array.from({ length: columns }, () => []) };
    // A column is code when most of its text is, not for a word of it here
    // and there. The heading does not count.
    const codeBalance = Array(columns).fill(0);
    for (const row of picked) {
      result.rows.push([...row.cells].map((cell, column) => {
        let widest = 0;
        let line = 0;
        const visit = (node, bold, code) => {
          for (const child of node.childNodes) {
            if (child.nodeType === 3) {
              const text = child.data.replace(/\s+/g, ' ');
              if (!text.trim()) { if (line && text) line += 0.25; continue; }
              const width = widthOf(text, bold, code);
              line += width;
              if (cell.tagName !== 'TH') codeBalance[column] += code ? width : -width;
              if (code) {
                for (const word of text.split(' ')) result.codeWords[column].push(widthOf(word, bold, true) + CODE_PADDING);
              } else if (!WIDE_SCRIPT.test(text)) {
                // Measuring every word is not needed: the longest decide.
                const longest = text.split(/[\s\u2010-\u2014/-]+/).reduce((a, b) => (b.length > a.length ? b : a), '');
                result.words[column] = Math.max(result.words[column], widthOf(longest, bold, false));
              }
            } else if (child.nodeType === 1) {
              if (child.tagName === 'BR') { widest = Math.max(widest, line); line = 0; continue; }
              const isCode = child.tagName === 'CODE';
              if (isCode) line += CODE_PADDING;
              visit(child, bold || /^(STRONG|B)$/.test(child.tagName), code || isCode);
            }
          }
        };
        visit(cell, cell.tagName === 'TH', false);
        // A little over, as the page rounds and shapes the text in pieces.
        return Math.max(widest, line) * 1.01 + 0.1;
      }));
    }
    result.code = codeBalance.map((balance) => balance > 0);
    return result;
  }

  function fontsOf(surface) {
    const style = getComputedStyle(surface);
    return { text: style.fontFamily, weight: style.fontWeight, size: Number.parseFloat(style.fontSize) || 18,
      mono: style.getPropertyValue('--reader-mono-font').trim() || 'ui-monospace, SFMono-Regular, Consolas, monospace',
      readingWidth: Number.parseFloat(style.maxWidth) || Infinity,
      rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 };
  }

  // The Reader's tables carry their widths themselves. In Visual view, whose
  // HTML is compared and stored, they are rules, found by class, so that each
  // costs the same however many tables the page holds.
  function setWidths(entry, id, table, pixels, fixed) {
    if (entry.surface === 'markdownOutput') {
      table.style.width = pixels ? `${(sum(pixels) + 1).toFixed(1)}px` : '';
      table.style.tableLayout = pixels && fixed ? 'fixed' : '';
      [...table.rows[0].cells].forEach((cell, index) => { cell.style.width = pixels ? `${pixels[index]}px` : ''; });
      return;
    }
    if (!entry.rules) {
      if (!pixels) return;
      const at = `#editorPreview .table-fit-${id}`;
      const css = `@media screen { ${at} { ${fixed ? 'table-layout: fixed;' : ''} }`
        + pixels.map((_, index) => `${at}-${index} {}`).join('') + '}';
      entry.media = sheet.cssRules[sheet.insertRule(css, sheet.cssRules.length)];
      entry.rules = [...entry.media.cssRules];
    }
    entry.rules[0].style.width = pixels ? `${(sum(pixels) + 1).toFixed(1)}px` : '';
    entry.rules.slice(1).forEach((rule, index) => { rule.style.width = pixels ? `${pixels[index]}px` : ''; });
  }

  // The widths a table should have, if they have changed. Nothing is changed
  // here: WebKit styles the whole page again when text is measured after a
  // change to its rules.
  function plan(entry, table, available, fonts) {
    if (!(available > 0)) return null;
    const size = fonts.size * TABLE_SIZE;
    const group = entry.group;
    let sizes = group ? group.sizes : measured.get(table);
    const key = fonts.text + '|' + fonts.weight + '|' + fonts.mono;
    if (sizes?.key !== key) {
      sizes = { ...measure(table, fonts), key };
      if (group) group.sizes = sizes;
      else measured.set(table, sizes);
    }
    const signature = `${Math.round(available)}|${size}|${key}`;
    if (entry.signature === signature) return null;
    entry.signature = signature;
    const columns = sizes.code.length;
    if (table.rows[0]?.cells.length !== columns) return null;
    const frame = CELL_PADDING * size + 1;
    const widths = columnWidths(sizes, (available - 2 - columns * frame) / size, 20 * fonts.rem / size);
    return { widths: widths && widths.map((width) => Math.floor((width * size + frame) * 10) / 10), fixed: Boolean(group) };
  }

  const READER_INDENT = 40;
  // Without a layout: pages are fitted before they are shown.
  function readerAvailable(table, fonts) {
    const scroll = table.parentElement;
    const parent = scroll?.parentElement;
    if (!parent || parent.id === 'markdownOutput' || parent.classList.contains('large-markdown-section')
        || (!parent.parentElement && parent.tagName === 'DIV')) return readerWidth;
    let indent = 0;
    for (let node = parent; node && node.id !== 'markdownOutput'; node = node.parentElement) {
      if (/^(LI|BLOCKQUOTE|DD)$/.test(node.tagName)) indent += READER_INDENT;
    }
    return Math.max(120, Math.min(readerWidth, fonts.readingWidth) - indent);
  }

  // Tables that have gone, looked for each time the number has doubled.
  let pruneAt = 2000;
  function prune() {
    if (fitted.size < pruneAt) return;
    const gone = new Set();
    for (const [id, entry] of fitted) {
      // A page is fitted just before it is put in the document.
      if (entry.table.deref()?.isConnected || Number(id) > nextId - 1000) continue;
      if (entry.media) gone.add(entry.media);
      fitted.delete(id);
    }
    for (let index = sheet.cssRules.length - 1; index >= 0; index -= 1) {
      if (gone.has(sheet.cssRules[index])) sheet.deleteRule(index);
    }
    pruneAt = Math.max(2000, fitted.size * 2);
  }

  // group: an object shared by the pieces of one long table, which keep the
  // same columns.
  function fit(container, { surface = 'markdownOutput', group = null } = {}) {
    if (!supported()) return;
    const found = [...container.querySelectorAll('.markdown-table-scroll > table')];
    // A page put back from its HTML has the widths it had then.
    for (const table of found) {
      if (!table.dataset.tableFit) continue;
      setWidths({ surface: 'markdownOutput' }, '', table, null, false);
      for (const node of [table, ...table.rows[0].cells]) {
        node.classList.remove(...[...node.classList].filter((name) => name.startsWith('table-fit-')));
        if (!node.getAttribute('style')) node.removeAttribute('style');
      }
      delete table.dataset.tableFit;
    }
    const tables = found.filter(suits);
    if (!tables.length) return;
    prune();
    for (const table of tables) {
      const id = String(nextId++);
      table.dataset.tableFit = id;
      table.classList.add(`table-fit-${id}`);
      [...table.rows[0].cells].forEach((cell, index) => cell.classList.add(`table-fit-${id}-${index}`));
      fitted.set(id, { table: new WeakRef(table), group, surface, media: null, rules: null, signature: '' });
      if (group) groups.set(table, group);
    }
    if (surface === 'markdownOutput') refit(surface, tables);
  }

  // Fits a surface's tables to its present width and fonts.
  function refit(surface, tables = null) {
    const element = sheet && surfaceOf(surface);
    if (!element) return;
    const fonts = surfaceFonts.get(surface) || fontsOf(element);
    surfaceFonts.set(surface, fonts);
    if (surface === 'markdownOutput' && !readerWidth) {
      const shell = element.closest('.reader-shell');
      const style = shell && getComputedStyle(shell);
      readerWidth = shell ? shell.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight) : 0;
    }
    // All widths are read before anything is changed.
    const plans = [...(tables || element.querySelectorAll('[data-table-fit]'))].map((table) => ({ table,
      available: surface === 'markdownOutput' ? readerAvailable(table, fonts) : table.parentElement.clientWidth }));
    const changes = [];
    for (const { table, available } of plans) {
      const id = table.dataset.tableFit;
      let entry = fitted.get(id);
      // A page put back from its HTML has new elements.
      if (!entry || entry.table.deref() !== table) {
        entry = { table: new WeakRef(table), group: groups.get(table) || null, surface,
          media: entry?.media || null, rules: entry?.rules || null, signature: '' };
        fitted.set(id, entry);
      }
      const change = plan(entry, table, available, fonts);
      if (change) changes.push([entry, id, table, change.widths, change.fixed]);
    }
    for (const change of changes) setWidths(...change);
  }

  function refresh() {
    surfaceFonts.clear();
    refit('markdownOutput');
    refit('editorPreview');
  }

  function watch() {
    if (typeof ResizeObserver !== 'function' || !supported()) return;
    const shell = surfaceOf('markdownOutput')?.closest('.reader-shell');
    const preview = surfaceOf('editorPreview');
    if (shell) {
      new ResizeObserver(([entry]) => {
        const { width } = entry.contentRect;
        if (!(width > 0) || width === readerWidth) return;
        readerWidth = width;
        refit('markdownOutput');
      }).observe(shell);
    }
    let previewWidth = 0;
    if (preview) {
      new ResizeObserver(([entry]) => {
        const { width } = entry.contentRect;
        if (!(width > 0) || width === previewWidth) return;
        previewWidth = width;
        refit('editorPreview');
      }).observe(preview);
    }
    document.fonts?.addEventListener?.('loadingdone', () => {
      for (const entry of fitted.values()) {
        const table = entry.table.deref();
        if (table) measured.delete(table);
        if (entry.group) entry.group.sizes = null;
        entry.signature = '';
      }
      refresh();
    });
  }

  return { solve, columnWidths, fit, refit, refresh, watch };
});
