'use strict';
// The last part of the 'features' step: every toolbar command, and Visual
// view's list, table and code edits, at the size being driven. The results
// are those of 2.8.16, and of 2.8.81 for the video command, which came later;
// the UI suite checks more cases on small documents.

const LINE = 'alpha word omega';
const inline = (text) => `alpha ${text} omega\n\nsecond line\n\n`;
const block = (text) => `${text}\n\nsecond line\n\n`;
const COMMANDS = [
  ['bold', inline('**word**')], ['italic', inline('*word*')], ['underline', inline('<ins>word</ins>')],
  ['strike', inline('~~word~~')], ['subscript', inline('<sub>word</sub>')], ['superscript', inline('<sup>word</sup>')],
  ['highlight', inline('<mark>word</mark>')], ['spoiler', inline('<span class="markdown-spoiler">word</span>')],
  ['code', inline('`word`')], ['heading', block(`# ${LINE}`)], ['list', block(`- ${LINE}`)], ['ordered', block(`1. ${LINE}`)],
  ['task', block(`- [ ] ${LINE}`)], ['quote', block(`> ${LINE}`)], ['codeblock', block('```\n' + LINE + '\n```')],
  ['divider', block(`${LINE}\n\n---\n\n`)], ['link', inline('[word](https://example.invalid/new)'), { url: 'https://example.invalid/new' }],
  ['table', block(`${LINE}\n\n| Header 1 | Header 2 |\n| --- | --- |\n| Cell | Cell |\n`), null, '2'],
  ['alert', block(`> [!NOTE]\n> ${LINE}`), {}],
  ['video', block(`${LINE.slice(0, 6)}\n\n<video controls src="https://example.invalid/a.mp4"></video>\n\n${LINE.slice(10)}`), null, 'https://example.invalid/a.mp4'],
];

// Runs in the page.
async function runInPage(commands, line) {
  const $ = (selector) => document.querySelector(selector);
  const source = $('#markdownSource');
  const { documentStore: store } = window.markdownVisionReader.getDocument();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (ready, ms = 8000) => {
    for (const end = performance.now() + ms; performance.now() < end; await wait(15)) if (await ready()) return true;
    return false;
  };
  const head = () => store.readTextRange(0, Math.min(store.length, 6000));
  const undoTo = async (length, text) => {
    for (let tries = 0; tries < 12; tries += 1) {
      if (store.length === length && await head() === text) return true;
      const button = $('[data-command="undo"]');
      if (!button.disabled) button.click();
      await until(async () => store.length === length && await head() === text, 400);
    }
    return false;
  };
  const submit = async (fields = {}) => {
    const dialog = $('#visualEditDialog');
    if (!await until(() => dialog.open, 2000)) return false;
    for (const [name, value] of Object.entries(fields)) {
      const field = dialog.querySelector(`[name="${name}"]`);
      field.value = value;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    dialog.querySelector('form').requestSubmit();
    return true;
  };
  const wrong = [];
  const original = { length: store.length, text: await head() };
  source.focus();
  source.setSelectionRange(0, 0);
  const scratch = `${line}\n\nsecond line\n\n`;
  source.setRangeText(scratch, 0, 0, 'end');
  source.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: scratch }));
  if (!await until(() => store.length === original.length + scratch.length)) return { wrong: ['the test text was not stored'] };
  const base = { length: store.length, text: await head() };
  const { prompt } = window;
  for (const [command, expected, dialog, answer] of commands) {
    const button = $(`[data-command="${command}"]`);
    source.focus();
    source.setSelectionRange(6, 10);
    document.dispatchEvent(new Event('selectionchange'));
    await wait(0);
    if (button.disabled) { wrong.push(`${command} is unavailable`); continue; }
    window.prompt = () => answer;
    try { button.click(); } finally { window.prompt = prompt; }
    if (dialog && !await submit(dialog)) wrong.push(`${command} opened no dialog`);
    const matches = async () => (await head()).startsWith(expected + original.text.slice(0, 200));
    if (!await until(matches, 3000)) wrong.push(`${command} gave ${JSON.stringify((await head()).slice(0, 160))}`);
    if (!await undoTo(base.length, base.text)) { wrong.push(`Undo after ${command} left ${JSON.stringify((await head()).slice(0, 160))}`); break; }
  }
  if (!await undoTo(original.length, original.text)) wrong.push('Undo did not restore the document');

  // Visual view.
  $('.editor-views [data-view="visual"]').click();
  const preview = $('#editorPreview');
  if (!await until(() => preview.offsetParent && preview.querySelector('[data-visual-edit="table-options"]'))) {
    const state = { view: $('#editorPanes')?.dataset.view ?? document.querySelector('[data-view][aria-pressed="true"]')?.dataset.view,
      shown: Boolean(preview.offsetParent), text: preview.textContent.slice(0, 200), children: preview.childElementCount,
      tables: preview.querySelectorAll('table').length, offset: window.markdownVisionReader.getEditingCaretOffset(),
      selection: [source.selectionStart, source.selectionEnd], window: source.value.length, disabled: $('.editor-views [data-view="visual"]').disabled,
      busy: window.markdownVisionReader.isEditingDocumentBusy() };
    return { wrong: [...wrong, `Visual view did not open at a table: ${JSON.stringify(state)}`] };
  }
  const typeAtEnd = (node, text) => {
    (node.closest('[contenteditable="true"]') || node).focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.execCommand('insertText', false, text);
  };
  const visual = [
    ['list text', 'Nested taskEDIT\n', () => {
      // The first one: only the document's start is read back.
      const field = [...preview.querySelectorAll('[data-editable-list-link], li')].find((item) => item.textContent.trim() === 'Nested task');
      if (field) typeAtEnd(field, 'EDIT');
      return Boolean(field);
    }],
    ['a table cell', '| Wrapped textEDIT |', () => {
      const cell = [...preview.querySelectorAll('td')].find((item) => item.textContent.trim() === 'Wrapped text');
      if (cell) typeAtEnd(cell, 'EDIT');
      return Boolean(cell);
    }],
    // Below the selected cell's row; with none selected, below the header.
    ['a new table row', null, async () => {
      // A cell is selected as it gets the focus, which it may have already. A
      // window in the background sends no focus events.
      document.activeElement?.blur();
      const cell = [...preview.querySelectorAll('[data-direct-table-cell]')].find((item) => item.textContent.trim() === 'Wrapped text');
      cell?.focus();
      if (!document.hasFocus()) cell?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      if (preview.querySelector('[data-table-selected="true"]')?.textContent.trim() !== 'Wrapped text') return false;
      preview.querySelector('[data-visual-edit="table-options"]').click();
      return submit({ operation: 'add-row' });
    }, (text) => /\| Wrapped text[^\n]*\n\|[^\n]*\|\n/.test(text)],
    ['code', 'const example = "text";EDIT\n', () => {
      const field = preview.querySelector('.visual-code-editor');
      if (!field) return false;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
      document.execCommand('insertText', false, 'EDIT');
      return true;
    }],
  ];
  for (const [name, expected, act, check = (text) => text.includes(expected)] of visual) {
    if (!await until(act, 3000)) { wrong.push(`Visual view shows no ${name}`); continue; }
    if (!await until(async () => check(await head()), 5000)) {
      const text = await head();
      const at = Math.max(0, text.indexOf('- [ ] Parent'));
      const dialog = $('#visualEditDialog');
      const state = { dialog: dialog.open && dialog.textContent.replace(/\s+/g, ' ').trim().slice(0, 300),
        operation: dialog.querySelector('[name="operation"]')?.value, busy: window.markdownVisionReader.isEditingDocumentBusy(),
        rows: [...preview.querySelectorAll('table')].slice(0, 1).map((table) => table.rows.length),
        source: source.value.slice(at, at + 160) };
      wrong.push(`Visual view: ${name} gave ${JSON.stringify(text.slice(at, at + 260))} ${JSON.stringify(state)}`);
    }
    if (!await undoTo(original.length, original.text)) { wrong.push(`Undo after ${name} in Visual view did not restore the document`); break; }
  }
  return { wrong, commands: commands.length, visual: visual.length };
}

module.exports = async function runCommandsStep({ evaluate, result, log }) {
  const started = Date.now();
  const outcome = await evaluate(`(${runInPage})(${JSON.stringify(COMMANDS)}, ${JSON.stringify(LINE)})`, 300000);
  for (const message of outcome?.wrong || [`no answer: ${JSON.stringify(outcome)}`]) result.failures.push(`commands: ${message}`);
  result.checks.commands = { ...outcome, ms: Date.now() - started };
  log('commands complete', JSON.stringify(result.checks.commands));
};
