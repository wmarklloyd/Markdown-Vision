'use strict';
// Table columns share the width as the window changes: in one long table, in
// the pieces of a longer one, in Visual view, and quickly with many tables.
const assert = require('node:assert/strict');

module.exports = async function checkTableColumns(evaluate, log) {
  const result = await evaluate(`(async () => {
    const reader = window.markdownVisionReader, shell = document.querySelector('#readerShell');
    const output = document.querySelector('#markdownOutput'), preview = document.querySelector('#editorPreview');
    const toggle = document.querySelector('#editorToggle');
    const wait = async (label, check, ms = 30000) => {
      const started = performance.now();
      for (;;) {
        const value = await check();
        if (value) return value;
        if (performance.now() - started > ms) throw new Error('Timed out: ' + label);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    const open = async (id, text) => {
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      const bytes = new TextEncoder().encode(text);
      await window.__desktopFixture.emitOpen({ name: id + '.md', documentId: id, fileSession: { id, byteLength: bytes.length,
        chunkBytes: 256 * 1024, async closeSession() {}, async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); } } });
      await wait(id, () => reader.getDocument()?.documentId === id && !reader.isOpeningDocument()
        && !reader.isLargeDocumentRendering() && output.querySelector('table'));
    };
    const head = '| Key | English | Location | Context |\\n| --- | --- | --- | --- |\\n';
    const row = (index) => '| \\x60key_' + 'part_'.repeat(index % 5) + index + '\\x60 | ' + (index === 9 ? 'One long entry '.repeat(12) : 'Undo ' + index)
      + ' | \\x60src/web/index.html:' + index + '\\x60 | ' + 'Says what the command does. '.repeat(1 + index % 4) + '|\\n';
    const rows = (count) => Array.from({ length: count }, (_, index) => row(index)).join('');
    const columns = (table) => [...table.rows[0].cells].map((cell) => Math.round(cell.getBoundingClientRect().width));
    const resized = async (element, width) => {
      element.style.width = width + 'px';
      const started = performance.now();
      element.getBoundingClientRect();
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      return performance.now() - started;
    };
    const widths = {};
    await open('columns-one', '# One\\n\\n' + head + rows(120));
    for (const width of [700, 1000, 1400, 1900]) {
      await resized(shell, width);
      const table = output.querySelector('table');
      widths[width] = { columns: columns(table), table: Math.round(table.getBoundingClientRect().width), room: table.parentElement.clientWidth };
    }
    shell.style.width = '';
    await __act(toggle.click());
    await wait('the editor', () => document.body.classList.contains('is-editing') && !toggle.disabled);
    await __act(document.querySelector('.editor-views [data-view="visual"]').click());
    const shown = await wait('the table in Visual view', () => preview.querySelector('table'));
    const visual = { columns: columns(shown), table: Math.round(shown.getBoundingClientRect().width), room: shown.parentElement.clientWidth };

    await open('columns-pieces', '# Pieces\\n\\n' + head + rows(9000));
    // From the last piece back, so that a middle one is fitted first.
    const pieces = {};
    const sections = [...output.querySelectorAll('.reader-part')];
    for (const section of sections.reverse()) {
      section.scrollIntoView();
      const table = await wait('a piece of the long table', () => section.querySelector('table'));
      pieces[columns(table).join()] = (pieces[columns(table).join()] || 0) + 1;
    }

    await open('columns-many', Array.from({ length: 600 }, (_, index) => '## Table ' + index + '\\n\\n' + head + rows(4)).join('\\n'));
    // WebKit styles the whole page again when text is measured after a change
    // to its rules, which once took 13 seconds in a small document.
    const text = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font');
    const { insertRule } = CSSStyleSheet.prototype;
    const styling = { rules: 0, measuredAfter: 0 };
    let changed = false;
    CSSStyleSheet.prototype.insertRule = function (...values) {
      styling.rules += 1;
      changed = true;
      setTimeout(() => { changed = false; }, 0);
      return insertRule.apply(this, values);
    };
    Object.defineProperty(CanvasRenderingContext2D.prototype, 'font', { ...text,
      set(value) { if (changed) styling.measuredAfter += 1; text.set.call(this, value); } });
    await open('columns-styling', Array.from({ length: 12 }, (_, index) => '## Table ' + index + '\\n\\n' + head + rows(4)).join('\\n'));
    styling.reader = styling.rules;
    await __act(toggle.click());
    await wait('the editor', () => document.body.classList.contains('is-editing') && !toggle.disabled);
    await __act(document.querySelector('.editor-views [data-view="visual"]').click());
    await wait('the tables in Visual view', () => preview.querySelectorAll('table').length === 12);
    Object.defineProperty(CanvasRenderingContext2D.prototype, 'font', text);
    CSSStyleSheet.prototype.insertRule = insertRule;
    await open('columns-many-again', Array.from({ length: 600 }, (_, index) => '## Table ' + index + '\\n\\n' + head + rows(4)).join('\\n'));
    const times = [];
    for (const width of [900, 1000, 1100]) times.push(Math.round(await resized(shell, width)));
    shell.style.width = '';
    return { widths, visual, pieces, many: { tables: output.querySelectorAll('table').length, times }, styling };
  })()`);
  log(`Table columns: ${JSON.stringify(result)}`);
  let previous = null;
  for (const { columns, table, room } of Object.values(result.widths)) {
    assert.ok(table <= room && table > room - 4, `the table fills the room: ${table} of ${room}`);
    assert.ok(columns[3] > columns[1], `sentences get more than short text with one long entry: ${columns}`);
    if (previous) columns.forEach((width, index) => assert.ok(width >= previous[index], `column ${index} grows: ${previous} to ${columns}`));
    previous = columns;
  }
  assert.ok(result.visual.table <= result.visual.room && result.visual.columns[3] > result.visual.columns[1], JSON.stringify(result.visual));
  assert.ok(Object.keys(result.pieces).length === 1 && Object.values(result.pieces)[0] > 1,
    `the pieces of a long table keep the same columns: ${JSON.stringify(result.pieces)}`);
  const unequal = Object.keys(result.pieces)[0].split(',').map(Number);
  assert.ok(Math.max(...unequal) > Math.min(...unequal) * 1.2, `a long table's columns follow its text: ${unequal}`);
  assert.equal(result.styling.reader, 0, 'the Reader changes no rules for its tables');
  assert.equal(result.styling.measuredAfter, 0, `all text is measured before rules change: ${JSON.stringify(result.styling)}`);
  assert.ok(result.styling.rules >= 12, JSON.stringify(result.styling));
  // Most of this is the hidden window's wait for a frame. Fitting once froze
  // a page of 190 tables for over a minute.
  assert.ok(Math.max(...result.many.times) < 4000, `many tables follow the window: ${JSON.stringify(result.many)}`);
};
