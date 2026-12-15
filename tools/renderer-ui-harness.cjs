const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { installSafeConsole } = require('./safe-console.cjs');
const safeLog = installSafeConsole();

const localeScreenshotDirectory = process.env.MARKDOWN_VISION_LOCALE_SCREENSHOTS;
if (localeScreenshotDirectory) fs.mkdirSync(localeScreenshotDirectory, { recursive: true });
function writeLocaleScreenshotGallery() {
  if (!localeScreenshotDirectory) return;
  const kinds = [
    ['Settings', 'settings'], ['Search', 'search'], ['Editor', 'editor'], ['About and updates', 'about'],
    ['Save before creating a file', 'new-file'], ['Visual link dialog', 'visual-edit-dialog'],
    ['Reader script sample', 'glyph-reader'], ['Editor script and code sample', 'glyph-editor'],
  ];
  const locales = fs.readdirSync(localeScreenshotDirectory)
    .filter(name => /^[a-z-]+-settings\.png$/.test(name))
    .map(name => name.replace(/-settings\.png$/, '')).sort();
  if (locales.length !== 21) throw new Error(`Expected 21 locale screenshot sets, found ${locales.length}`);
  for (const locale of locales) for (const [, suffix] of kinds) {
    if (!fs.existsSync(path.join(localeScreenshotDirectory, `${locale}-${suffix}.png`))) {
      throw new Error(`Missing locale screenshot: ${locale}-${suffix}.png`);
    }
  }
  const sections = locales.map(locale => `<section><h2>${locale}</h2><div class="screens">${kinds.map(([label, suffix]) =>
    `<figure><figcaption>${label}</figcaption><a href="${locale}-${suffix}.png"><img loading="lazy" src="${locale}-${suffix}.png" alt="${locale}: ${label}"></a></figure>`).join('')}</div></section>`);
  const html = [
    '<!doctype html>', '<html lang="en">', '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Markdown Vision locale review</title>',
    '<style>body{font:16px system-ui,sans-serif;margin:2rem;background:#202124;color:#eee}h1{margin-bottom:.4rem}p{max-width:70ch;color:#bbb}section{border-top:1px solid #555;padding:1rem 0}h2{font-size:1.2rem}.screens{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1rem}figure{margin:0;padding:.6rem;background:#303134;border-radius:.5rem}figcaption{margin:0 0 .5rem;color:#ddd}img{display:block;width:100%;height:auto}a:focus-visible{outline:3px solid #e78664}</style>',
    '<h1>Markdown Vision locale review</h1>',
    '<p>Rendered preview captures for draft locales. These images support review and do not replace native-language, accessibility, or packaged-platform checks.</p>',
    ...sections, '</html>',
  ].join('\n');
  fs.writeFileSync(path.join(localeScreenshotDirectory, 'index.html'), html, 'utf8');
}

const sourceRoot = path.resolve(__dirname, '..');
const sourceHtml = fs.readFileSync(path.join(sourceRoot, 'src/web/index.html'), 'utf8');
const installedVersion = /id="installedVersion" data-version="([^"]+)"/.exec(sourceHtml)?.[1];
assert.ok(installedVersion, 'Could not read the installed version from the shared app page.');
const newerVersion = installedVersion.replace(/(\d+)$/, (_, patch) => String(Number(patch) + 1));
const copyFiles = [
  'index.html', 'styles.css', 'app.js', 'editor-ui.js', 'code-highlighting.js', 'large-markdown-worker.js', 'markdown-page-stream.js',
  'open-document-store.js',
  'reader-page-virtualizer.js',
  'paged-source-editor.js',
  'markdown-rendering.js',
  'vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js', 'vendor/highlight-powershell.min.js',
  'fonts/arboryx/Arboryx-Bold.ttf',
  'fonts/arboryx/Arboryx-BoldItalic.ttf',
  'fonts/arboryx/Arboryx-Italic.ttf',
  'fonts/arboryx/Arboryx-Regular.ttf',
  'fonts/arboryx/ArboryxMono-Bold.ttf',
  'fonts/arboryx/ArboryxMono-BoldItalic.ttf',
  'fonts/arboryx/ArboryxMono-Italic.ttf',
  'fonts/arboryx/ArboryxMono-Regular.ttf',
  'fonts/arboryx/OFL.txt',
];
const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

async function evaluate(window, source) {
  try {
    return await window.webContents.executeJavaScript(source);
  } catch (error) {
    safeLog('error', `Renderer evaluation failed (${source.length} chars): ${source.slice(0, 260)}`);
    throw error;
  }
}

async function waitFor(window, expression, label, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(window, expression)) return;
    await wait(25);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function checkLargeMultilineTableCell(window) {
  const result = await evaluate(window, `(() => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    if (document.body.classList.contains('is-editing')) toggle.click();
    const cellLines = Array.from({ length: 5000 }, (_, index) =>
      'cell-' + String(index).padStart(5, '0') + '-wide');
    const markdown = '| Description | Other |\\n| --- | --- |\\n| ' + cellLines.join('<br>') + ' | keep |';
    reader.showDocument(markdown, 'large-multiline-cell.md'); toggle.click();
    const cell = document.querySelector('#editorPreview td[role=\"textbox\"]');
    if (!cell) throw new Error('The large multiline table cell was not editable');
    window.__originalCellStringSplit = String.prototype.split;
    window.__largeCellSplitCalls = 0;
    String.prototype.split = function(separator, ...args) {
      const value = String(this);
      if (separator === '\\n' && value.length > 65536 && value.startsWith('cell-00000')) {
        window.__largeCellSplitCalls += 1;
      }
      return window.__originalCellStringSplit.call(this, separator, ...args);
    };
    try {
      cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }));
      const dialog = document.querySelector('#visualEditDialog');
      const field = dialog.querySelector('textarea[name=\"cell\"]');
      const opened = dialog.open && field.value.startsWith('cell-00000-wide\\ncell-00001-wide')
        && field.value.endsWith('cell-04999-wide');
      field.value += '\\nlast-added';
      dialog.querySelector('form').requestSubmit();
      const source = document.querySelector('#markdownSource');
      return { opened, closed: !dialog.open,
        preservedBreaks: source.value.includes('cell-00000-wide<br>cell-00001-wide'),
        addedLine: source.value.includes('cell-04999-wide<br>last-added | keep |'),
        splitCalls: window.__largeCellSplitCalls };
    } finally {
      String.prototype.split = window.__originalCellStringSplit;
      delete window.__originalCellStringSplit;
    }
  })()`);
  assert.deepEqual(result, { opened: true, closed: true, preservedBreaks: true, addedLine: true, splitCalls: 0 },
    'editing a 95 KB multiline table cell preserves its line breaks without splitting the cell into arrays');
  return result;
}

async function checkSourceListIndentIsScoped(window) {
  const result = await evaluate(window, `(() => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const originalView = document.querySelector('.editor-views [aria-pressed="true"]')?.dataset.view || 'visual';
    if (document.body.classList.contains('is-editing')) toggle.click();
    reader.showDocument('start', 'large-list-indent.md'); toggle.click();
    document.querySelector('.editor-views [data-view="source"]').click();
    const source = document.querySelector('#markdownSource');
    const prefix = 'intro ' + 'x'.repeat(2 * 1024 * 1024) + '\\n\\n';
    const list = '- [ ] Parent\\n- [x] Child\\n  - [ ] Grandchild\\n- [ ] Last';
    source.value = prefix + list + '\\n\\nAfter';
    const originalRenderBlocks = reader.renderBlocks;
    const parsedLengths = [];
    reader.renderBlocks = (markdown, ...args) => {
      parsedLengths.push(markdown.length);
      return originalRenderBlocks.call(reader, markdown, ...args);
    };
    let handled = false;
    try {
      const caret = prefix.length + list.indexOf('Child') + 3;
      source.focus(); source.setSelectionRange(caret, caret);
      handled = !source.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    } finally {
      reader.renderBlocks = originalRenderBlocks;
    }
    const edited = source.value.slice(prefix.length, source.value.indexOf('\\n\\nAfter'));
    const maximumParsedLength = Math.max(0, ...parsedLengths);
    const fence = String.fromCharCode(96).repeat(3);
    reader.showDocument(fence + 'md\\n- first\\n- second\\n' + fence, 'fenced-list.md');
    document.querySelector('.editor-views [data-view="source"]').click();
    const fencedCaret = source.value.indexOf('- second');
    source.focus(); source.setSelectionRange(fencedCaret, fencedCaret);
    source.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const fencedCodeTab = source.value;
    reader.showDocument('restored', 'large-list-indent.md');
    document.querySelector('.editor-views [data-view="' + originalView + '"]')?.click();
    toggle.click();
    return { handled, edited, fencedCodeTab, restored: source.value, maximumParsedLength };
  })()`);
  assert.equal(result.handled, true, 'Tab is handled for the selected list item');
  assert.equal(result.edited, '- [ ] Parent\n  - [x] Child\n    - [ ] Grandchild\n- [ ] Last',
    'source-list indentation preserves the nested task subtree and checked state');
  assert.equal(result.fencedCodeTab, '```md\n- first\n  - second\n```',
    'Tab inside a fenced code block still inserts spaces instead of changing the list structure');
  assert.equal(result.restored, 'restored', 'the focused large-source check resets the document');
  assert.ok(result.maximumParsedLength < 1024, `list indentation parsed ${result.maximumParsedLength} characters outside the local list`);
  return result;
}

async function checkLocalizedInterface(window, indexFile) {
  await window.loadFile(indexFile, { query: { previewLocale: 'en' } });
  const tableFormats = await evaluate(window, `(async () => {
    let stage = 'start';
    try {
    const reader = window.markdownVisionReader;
    const toggle = document.querySelector('#editorToggle');
    const source = document.querySelector('#markdownSource');
    const first = () => document.querySelector('#editorPreview tbody td');
    const select = async (node, start, end) => {
      first().focus();
      window.getSelection().setBaseAndExtent(node, start, node, end);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    };
    const key = (key) => first().dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }));
    reader.showDocument('| A | B |\\n| :--- | ---: |\\n| text \\\\| here | untouched |', 'table-format.md');
    toggle.click();
    stage = 'first table selection';
    if (!first()) return { error: 'table was not rendered', stage, html: document.querySelector('#editorPreview').innerHTML };
    await select(first().firstChild, 0, 6);
    const selectionDebug = { text: window.getSelection().toString(), active: document.activeElement?.outerHTML?.slice(0, 160),
      boldDisabled: document.querySelector('[data-command="bold"]').disabled,
      italicDisabled: document.querySelector('[data-command="italic"]').disabled };
    key('b');
    selectionDebug.afterShortcut = { source: source.value, text: window.getSelection().toString() };
    document.querySelector('[data-command="italic"]').click();
    selectionDebug.afterItalic = { source: source.value, text: window.getSelection().toString() };
    const combined = source.value;
    const marked = first().querySelector('em strong,strong em')?.textContent;
    key('z');
    const undo = first().querySelector('strong')?.textContent;
    key('y');
    const redo = first().querySelector('em strong,strong em')?.textContent;
    toggle.click();
    reader.showDocument(combined, 'table-format.md');
    toggle.click();
    stage = 'reopen formatted table';
    const reopened = first().isContentEditable;
    const reopenedMark = first().querySelector('em strong,strong em');
    if (!reopenedMark) return { error: 'formatted inline runs were not rendered after reopening', stage, combined, selectionDebug, html: first().outerHTML };
    await select(reopenedMark.firstChild, 0, reopenedMark.textContent.length);
    key('b');
    const italic = first().querySelector('em')?.textContent;
    const removed = !first().querySelector('strong');
    const italicText = first().querySelector('em').firstChild;
    select(italicText, 2, 2);
    document.execCommand('insertText', false, '字');
    const edited = first().querySelector('em')?.textContent;
    const written = source.value;
    const second = first().nextElementSibling;
    window.getSelection().setBaseAndExtent(first().querySelector('em').firstChild, 0, second.firstChild, 2);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    key('b');
    const crossed = source.value;
    toggle.click();
    return { combined, marked, undo, redo, reopened, italic, removed, edited, written, crossed };
    } catch (error) { return { error: String(error), stage, stack: error.stack, html: document.querySelector('#editorPreview').innerHTML.slice(0, 500) }; }
  })()`);
  assert.equal(tableFormats.error, undefined, `table format setup: ${JSON.stringify(tableFormats)}`);
  assert.equal(tableFormats.marked, 'text |');
  assert.equal(tableFormats.undo, 'text |');
  assert.equal(tableFormats.redo, 'text |');
  assert.equal(tableFormats.reopened, true);
  assert.equal(tableFormats.italic, 'text |');
  assert.equal(tableFormats.removed, true);
  assert.equal(tableFormats.edited, 'te字xt |');
  assert.equal(tableFormats.crossed, tableFormats.written, 'a selection across cells must not change the table');
  assert.ok(tableFormats.combined.includes('\\|') && tableFormats.combined.endsWith(' here | untouched |'));
  const tableInlineStyles = await evaluate(window, `(async () => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    const results = [];
    for (const [command, selector] of [['strike','del,s'],['highlight','mark'],['underline','ins,u'],['subscript','sub'],['superscript','sup'],['code','code']]) {
      reader.showDocument('| A | B |\\n| --- | --- |\\n| a \\\\| b | untouched |', 'styles.md'); toggle.click();
      let cell = preview.querySelector('tbody td'); cell.focus(); let text = cell.firstChild;
      window.getSelection().setBaseAndExtent(text, 0, text, text.length);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const button = document.querySelector('[data-command="' + command + '"]'), disabled = button.disabled;
      button.click(); const markdown = source.value, applied = cell.querySelector(selector)?.textContent;
      toggle.click(); reader.showDocument(markdown, 'styles.md'); toggle.click();
      cell = preview.querySelector('tbody td'); const mark = cell.querySelector(selector);
      const reopened = cell.isContentEditable, retained = mark?.textContent;
      if (mark?.firstChild) {
        cell.focus(); text = mark.firstChild;
        window.getSelection().setBaseAndExtent(text, text.length, text, text.length);
        document.execCommand('insertText', false, '!');
      }
      const edited = source.value; toggle.click();
      results.push({command, disabled, markdown, applied, reopened, retained, edited});
    }
    return results;
  })()`);
  for (const style of tableInlineStyles) {
    assert.equal(style.disabled, false, `${style.command}: formatting is available in a selected cell`);
    assert.equal(style.applied, 'a | b', `${style.command}: formatting preserves cell text`);
    assert.equal(style.reopened, true, `${style.command}: formatted cell remains editable after reopening`);
    assert.equal(style.retained, 'a | b', `${style.command}: formatting survives reopening`);
    assert.match(style.markdown, /a \\\| b/);
    assert.match(style.edited, style.command === 'code' ? /a \\\| b!/ : /a \\\| b\\!/);
    assert.ok(style.edited.endsWith(' | untouched |'), `${style.command}: adjacent cells remain unchanged`);
  }
  const escapedTableCells = await evaluate(window, `(() => {
    const reader = window.markdownVisionReader;
    return [1, 2, 3, 4, 5].map(count => {
      const row = '| ' + String.fromCharCode(96) + 'a' + String.fromCharCode(92).repeat(count)
        + '|b' + String.fromCharCode(96) + ' | untouched |';
      return reader.tableCellRanges(row).length;
    });
  })()`);
  assert.deepEqual(escapedTableCells, [2, 2, 2, 2, 2], 'escaped pipes in code spans remain in the same table cell');
  const tableCodeRoundTrips = await evaluate(window, `(() => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    return [1, 2, 3, 4, 5].map(count => {
      const tick = String.fromCharCode(96), slash = String.fromCharCode(92);
      const row = '| ' + tick + 'a' + slash.repeat(count) + '|b' + tick + ' | untouched |';
      reader.showDocument('| A | B |\\n| --- | --- |\\n' + row, 'code.md'); toggle.click();
      let cell = preview.querySelector('tbody td'), code = cell.querySelector('code');
      const original = code?.textContent, editable = cell.isContentEditable;
      if (editable && code?.firstChild) {
        cell.focus(); const text = code.firstChild;
        window.getSelection().setBaseAndExtent(text, text.length, text, text.length);
        document.execCommand('insertText', false, '!');
      }
      const markdown = source.value; toggle.click(); reader.showDocument(markdown, 'code.md'); toggle.click();
      cell = preview.querySelector('tbody td'); code = cell.querySelector('code');
      const result = {original, editable, retained: code?.textContent, cells: cell.parentElement.children.length, markdown};
      toggle.click(); return result;
    });
  })()`);
  for (const result of tableCodeRoundTrips) {
    assert.equal(result.editable, true, 'a code span with an escaped pipe can be edited');
    assert.equal(result.retained, result.original + '!', 'code text survives editing and reopening');
    assert.equal(result.cells, 2, 'editing code preserves table cell boundaries');
    assert.ok(result.markdown.endsWith(' | untouched |'), 'editing code preserves adjacent cells');
  }
  const repairedLabels = {
    ar: ['عمود جديد', 'تحديث النص', 'إبقاء دون تغيير'],
    'zh-hans': ['新列', '更新文本', '保持不变'],
    ko: ['새 열', '텍스트 업데이트', '변경하지 않음'],
    ru: ['Новый столбец', 'Обновить текст', 'Оставить без изменений'],
  };
  await window.loadFile(indexFile, { query: { previewLocale: 'en' } });
  const englishCasing = await evaluate(window, `({
    dotted: window.markdownVisionReader.caseInsensitivePositions('I ı İ i', 'i'),
    dotless: window.markdownVisionReader.caseInsensitivePositions('I ı İ i', 'ı')
  })`);
  assert.deepEqual(englishCasing, {
    dotted: [{ start: 0, end: 1 }, { start: 4, end: 5 }, { start: 6, end: 7 }],
    dotless: [{ start: 2, end: 3 }],
  }, 'English search uses English casing for dotted and dotless I');
  const englishFontLabels = await evaluate(window, `['fontInput', 'monoFontInput'].map(id => {
    const input = document.getElementById(id);
    const label = document.querySelector('label[for="' + id + '"]');
    return { text: label?.textContent, accessible: input.getAttribute('aria-label'), associated: label?.control === input };
  })`);
  assert.deepEqual(englishFontLabels, [
    { text: 'Variable-width font', accessible: 'Variable-width font', associated: true },
    { text: 'Fixed-width font', accessible: 'Fixed-width font', associated: true },
  ], 'English font controls have visible, associated labels');
  await evaluate(window, "localStorage.setItem('markdown-vision-preferences', JSON.stringify({ language: 'en' }))");
  await window.loadFile(indexFile, { query: { testSystemLanguage: 'pl-PL' } });
  assert.equal(await evaluate(window, 'document.documentElement.lang'), 'pl');
  assert.equal(await evaluate(window, 'document.querySelector("#languageSelect")'), null);
  await window.loadFile(indexFile, { query: { testSystemLanguage: 'pl-PL', testLanguageOverride: 'fr-CA' } });
  assert.equal(await evaluate(window, 'document.documentElement.lang'), 'fr');
  await window.loadFile(indexFile, { query: { testSystemLanguage: 'pl-PL', testLanguageOverride: 'unsupported' } });
  assert.equal(await evaluate(window, 'document.documentElement.lang'), 'pl');
  await evaluate(window, "localStorage.removeItem('markdown-vision-preferences')");
  const resolved = await evaluate(window, `[
    resolveSystemLanguage(['zh-TW']), resolveSystemLanguage(['zh-CN']),
    resolveSystemLanguage(['pt-PT']), resolveSystemLanguage(['invalid_tag', 'pl-PL']),
    resolveSystemLanguage(['zz-ZZ']), resolveSystemLanguage(['zh_HK']),
    resolveSystemLanguage(['zh-Hans-TW']), resolveSystemLanguage(['zh-Hant-CN']),
    resolveSystemLanguage(['zh_TW.UTF-8@traditional']), resolveSystemLanguage(['fr_CA.ISO-8859-1']),
    resolveSystemLanguage(['invalid@modifier', 'de_DE.UTF-8'])
  ]`);
  assert.deepEqual(resolved, ['zh-hant', 'zh-hans', 'pt-br', 'pl', 'en', 'zh-hant', 'zh-hans', 'zh-hant',
    'zh-hant', 'fr', 'de']);
  await window.loadFile(indexFile, { query: { previewLocale: 'ar', testMacShortcuts: '1' } });
  const macRecovery = await evaluate(window, `(() => {
    const path = '/Users/example/ملفات/Alt+Enter {draft}.md';
    const prefix = 'Windows could not restore the original file during the save. The original is at ';
    return { path, message: window.markdownVisionReader.localizedNativeError(prefix + path) };
  })()`);
  assert.ok(macRecovery.message.includes(`\u2068${macRecovery.path}\u2069`),
    'Arabic recovery paths remain intact and isolated when macOS shortcut labels are active');
  await window.loadFile(indexFile);
  const withoutLocaleApi = await evaluate(window, `(() => {
    const original = Intl.Locale;
    try {
      Intl.Locale = undefined;
      return [resolveSystemLanguage(['zh_HK']), resolveSystemLanguage(['zh-Hans-TW']),
        resolveSystemLanguage(['pt-PT']), resolveSystemLanguage(['invalid_tag', 'pl-PL'])];
    } finally { Intl.Locale = original; }
  })()`);
  assert.deepEqual(withoutLocaleApi, ['zh-hant', 'zh-hans', 'pt-br', 'pl']);
  const regionalVariants = [
    ['ar-EG', 'ar'], ['zh-SG', 'zh-hans'], ['zh-MO', 'zh-hant'], ['cs-CZ', 'cs'],
    ['nl-BE', 'nl'], ['fr-CA', 'fr'], ['de-AT', 'de'], ['hi-IN', 'hi'],
    ['id-ID', 'id'], ['it-CH', 'it'], ['ja-JP', 'ja'], ['ko-KR', 'ko'],
    ['pl-PL', 'pl'], ['pt-PT', 'pt-br'], ['ru-RU', 'ru'], ['es-MX', 'es'],
    ['sv-FI', 'sv'], ['th-TH', 'th'], ['tr-TR', 'tr'], ['uk-UA', 'uk'], ['vi-VN', 'vi'],
    ['pl_PL.UTF-8', 'pl'], ['zh_TW.utf8', 'zh-hant'], ['pt_BR.UTF-8', 'pt-br'],
  ];
  const actualVariants = await evaluate(window, `(() => {
    const variants = ${JSON.stringify(regionalVariants)};
    const normal = variants.map(([tag]) => resolveSystemLanguage([tag]));
    const original = Intl.Locale;
    try { Intl.Locale = undefined; return { normal, fallback: variants.map(([tag]) => resolveSystemLanguage([tag])) }; }
    finally { Intl.Locale = original; }
  })()`);
  assert.deepEqual(actualVariants.normal, regionalVariants.map(([, expected]) => expected));
  assert.deepEqual(actualVariants.fallback, regionalVariants.map(([, expected]) => expected));
  const withoutMaximize = await evaluate(window, `(() => {
    const original = Intl.Locale;
    try { Intl.Locale = class { constructor() { this.language = 'zh'; } }; return resolveSystemLanguage(['zh-HK']); }
    finally { Intl.Locale = original; }
  })()`);
  assert.equal(withoutMaximize, 'zh-hant', 'Chinese fallback works without locale maximization');
  for (const [variant, expected] of [['fr-CA', 'fr'], ['zh-TW', 'zh-hant'], ['zh-CN', 'zh-hans'], ['pt-PT', 'pt-br']]) {
    await window.loadFile(indexFile, { query: { previewLocale: variant } });
    assert.equal(await evaluate(window, 'document.querySelector("#searchPanel").lang'), expected, variant);
  }
  await window.loadFile(indexFile, { query: { previewLocale: 'pl', testMacShortcuts: '1' } });
  const macMenu = await evaluate(window, `({ actual: window.__nativeMenuLabels,
    about: window.markdownVisionReader.interfaceText('About Markdown Vision…'),
    quit: window.markdownVisionReader.interfaceText('Quit Markdown Vision') })`);
  assert.equal(macMenu.actual['app-about'], macMenu.about, 'macOS About menu translation');
  assert.equal(macMenu.actual['app-quit'], macMenu.quit, 'macOS Quit menu translation');
  const macHint = await evaluate(window, `window.markdownVisionReader.interfaceText('Double-click or press Alt+Enter to edit this item')`);
  assert.match(macHint, /⌥\+Enter/, 'macOS editor instructions use the Option key');
  assert.doesNotMatch(macHint, /Alt\+Enter/, 'macOS editor instructions should not show the Alt key');
  const userValue = await evaluate(window, `window.markdownVisionReader.interfaceText('Update failed: {error}', { error: 'Alt+Enter is part of a file name' })`);
  assert.ok(userValue.includes('Alt+Enter is part of a file name'), 'shortcut formatting must not change inserted user data');
  const dynamicMacHints = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('- Item\\n\\n| Header |\\n| --- |\\n| Value |\\n', 'shortcuts.md');
    document.querySelector('#editorToggle').click();
    return { list: document.querySelector('#editorPreview li')?.title,
      cell: document.querySelector('#editorPreview td[role="textbox"]')?.title };
  })()`);
  assert.match(dynamicMacHints.list, /⌥\+Enter/, 'dynamic list hint uses Option');
  assert.match(dynamicMacHints.cell, /⌥\+Enter/, 'dynamic table hint uses Option');
  const optionAction = await evaluate(window, `(() => {
    const cell = document.querySelector('#editorPreview td[role="textbox"]');
    const event = new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true });
    cell.dispatchEvent(event);
    return { handled: event.defaultPrevented, dialog: document.querySelector('#visualEditDialog').open };
  })()`);
  assert.deepEqual(optionAction, { handled: true, dialog: true }, 'Option+Enter opens the advertised table action');
  const pluralExamples = {
    'pt-br': { 0: ['0 resultados da busca', '0 palavras'], 1: ['1 resultado da busca', '1 palavra'],
      2: ['2 resultados da busca', '2 palavras'] },
    cs: { 0: ['0 výsledků hledání', '0 slov'], 1: ['1 výsledek hledání', '1 slovo'],
      2: ['2 výsledky hledání', '2 slova'], 5: ['5 výsledků hledání', '5 slov'], 11: ['11 výsledků hledání', '11 slov'],
      12: ['12 výsledků hledání', '12 slov'], 21: ['21 výsledků hledání', '21 slov'], 22: ['22 výsledků hledání', '22 slov'], 100: ['100 výsledků hledání', '100 slov'] },
    pl: { 0: ['0 wyników wyszukiwania', '0 słów'], 1: ['1 wynik wyszukiwania', '1 słowo'],
      2: ['2 wyniki wyszukiwania', '2 słowa'], 5: ['5 wyników wyszukiwania', '5 słów'], 11: ['11 wyników wyszukiwania', '11 słów'],
      12: ['12 wyników wyszukiwania', '12 słów'], 21: ['21 wyników wyszukiwania', '21 słów'], 22: ['22 wyniki wyszukiwania', '22 słowa'], 100: ['100 wyników wyszukiwania', '100 słów'],
      101: ['101 wyników wyszukiwania', '101 słów'], 102: ['102 wyniki wyszukiwania', '102 słowa'],
      112: ['112 wyników wyszukiwania', '112 słów'], 122: ['122 wyniki wyszukiwania', '122 słowa'] },
    ru: { 0: ['0 результатов поиска', '0 слов'], 1: ['1 результат поиска', '1 слово'],
      2: ['2 результата поиска', '2 слова'], 5: ['5 результатов поиска', '5 слов'], 11: ['11 результатов поиска', '11 слов'],
      12: ['12 результатов поиска', '12 слов'], 21: ['21 результат поиска', '21 слово'], 22: ['22 результата поиска', '22 слова'], 100: ['100 результатов поиска', '100 слов'],
      101: ['101 результат поиска', '101 слово'], 102: ['102 результата поиска', '102 слова'],
      112: ['112 результатов поиска', '112 слов'], 122: ['122 результата поиска', '122 слова'] },
    uk: { 0: ['0 результатів пошуку', '0 слів'], 1: ['1 результат пошуку', '1 слово'],
      2: ['2 результати пошуку', '2 слова'], 5: ['5 результатів пошуку', '5 слів'], 11: ['11 результатів пошуку', '11 слів'],
      12: ['12 результатів пошуку', '12 слів'], 21: ['21 результат пошуку', '21 слово'], 22: ['22 результати пошуку', '22 слова'], 100: ['100 результатів пошуку', '100 слів'],
      101: ['101 результат пошуку', '101 слово'], 102: ['102 результати пошуку', '102 слова'],
      112: ['112 результатів пошуку', '112 слів'], 122: ['122 результати пошуку', '122 слова'] },
  };
  for (const [locale, examples] of Object.entries(pluralExamples)) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    for (const [count, expected] of Object.entries(examples)) {
      const actual = await evaluate(window, `[counterText('search', { count: ${Number(count)} }), counterText('words', { count: ${Number(count)} })]`);
      assert.deepEqual(actual, expected, `${locale}: count ${count}`);
    }
  }
  const localizedSearchLocales = await evaluate(window, `['en', ...Object.keys(previewMessages)]`);
  for (const locale of localizedSearchLocales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const recoveryNotice = await evaluate(window, `({ actual: window.markdownVisionReader.interfaceText(rendererRecoveryNoticeSource),
      expected: rendererRecoveryNotice[${JSON.stringify(locale)}] || rendererRecoveryNoticeSource })`);
    assert.equal(recoveryNotice.actual, recoveryNotice.expected,
      `${locale}: renderer recovery notice is localized`);
    assert.equal(await evaluate(window, 'document.documentElement.lang'), locale,
      `${locale}: document language metadata follows the selected interface locale`);
    assert.equal(await evaluate(window, 'document.documentElement.getAttribute("dir")'), null,
      `${locale}: interface localization does not impose direction on user documents`);
    assert.deepEqual(await evaluate(window, `({
      reader: document.querySelector('#markdownOutput').getAttribute('lang'),
      editor: document.querySelector('#editorPreview').getAttribute('lang'),
      source: document.querySelector('#markdownSource').getAttribute('lang'),
    })`), { reader: '', editor: '', source: '' },
    `${locale}: user-document surfaces do not inherit the interface language`);
    await waitFor(window, 'window.__nativeMenuLabels && Object.keys(window.__nativeMenuLabels).length >= 8',
      `${locale}: native menu labels become available`);
    const nativeMenu = await evaluate(window, `(() => {
      const mac = /Mac|iPhone|iPad/i.test(navigator.platform + ' ' + navigator.userAgent);
      const sources = {
        'file-menu': 'File', 'file-new': 'New', 'file-open': 'Open…',
        'file-save': 'Save', 'file-save-as': 'Save As…', 'file-print': 'Print…',
        'file-close': 'Close', 'help-menu': 'Help',
        'app-about': mac ? 'About Markdown Vision…' : 'About Markdown Vision',
        'app-quit': mac ? 'Quit Markdown Vision' : 'Quit',
      };
      return Object.fromEntries(Object.entries(sources)
        .map(([key, source]) => [key, [window.__nativeMenuLabels[key], interfaceText(source)]]));
    })()`);
    for (const [key, [actual, expected]] of Object.entries(nativeMenu)) {
      assert.equal(actual, expected, `${locale}: native menu item ${key}`);
    }
    const searchLabels = await evaluate(window, `(() => {
      const input = document.querySelector('#searchInput');
      const button = document.querySelector('#searchButton');
      const panel = document.querySelector('#searchPanel');
      const expected = counterLocale === 'en' ? {
        searchText: 'Search text', searchPanel: 'Text search',
        previousMatch: 'Previous match', nextMatch: 'Next match', closeSearch: 'Close search',
      } : counterMessages;
      return {
        locale: counterLocale,
        placeholder: input.placeholder,
        buttonTitle: button.title,
        buttonLabel: button.getAttribute('aria-label'),
        panelLabel: panel.getAttribute('aria-label'),
        previousLabel: document.querySelector('#previousSearchMatch').getAttribute('aria-label'),
        nextLabel: document.querySelector('#nextSearchMatch').getAttribute('aria-label'),
        closeLabel: document.querySelector('#closeSearch').getAttribute('aria-label'),
        zeroCount: document.querySelector('#searchCount').textContent,
        expected: {
          searchText: expected.searchText,
          searchPanel: expected.searchPanel,
          previousMatch: expected.previousMatch,
          nextMatch: expected.nextMatch,
          closeSearch: expected.closeSearch,
          zeroCount: counterText('search', { count: 0 }),
        },
      };
    })()`);
    assert.equal(searchLabels.locale, locale, `${locale}: active search locale`);
    assert.equal(searchLabels.placeholder, searchLabels.expected.searchText, `${locale}: search placeholder`);
    assert.equal(searchLabels.buttonTitle, searchLabels.expected.searchText, `${locale}: search button title`);
    assert.equal(searchLabels.buttonLabel, searchLabels.expected.searchText, `${locale}: search button accessible name`);
    assert.equal(searchLabels.panelLabel, searchLabels.expected.searchPanel, `${locale}: search panel accessible name`);
    assert.equal(searchLabels.previousLabel, searchLabels.expected.previousMatch, `${locale}: previous-match label`);
    assert.equal(searchLabels.nextLabel, searchLabels.expected.nextMatch, `${locale}: next-match label`);
    assert.equal(searchLabels.closeLabel, searchLabels.expected.closeSearch, `${locale}: close-search label`);
    assert.equal(searchLabels.zeroCount, searchLabels.expected.zeroCount, `${locale}: zero-result counter`);
    const pluralOutputs = await evaluate(window, `(() => {
      const rules = new Intl.PluralRules(counterLocale);
      const candidates = [0, 1, 2, 3, 4, 5, 11, 12, 14, 20, 21, 22, 25, 100, 101, 102, 111,
        1000, 1000000, 1000001, 0.5, 1.1, 1.2, 1.5, 2.5, 5.5];
      const representatives = new Map();
      for (const count of candidates) {
        const category = rules.select(count);
        if (!representatives.has(category)) representatives.set(category, count);
      }
      const format = (forms, count) => {
        const category = counterLocale === 'pt-br' && count === 0 ? 'other' : rules.select(count);
        const template = typeof forms === 'string' ? forms : (forms[category] ?? forms.other);
        const number = new Intl.NumberFormat(counterLocale).format(count);
        return template.replace('{count}', counterLocale === 'ar' ? '\\u2068' + number + '\\u2069' : number);
      };
      return [...representatives].map(([category, count]) => ({ category, count,
        search: counterText('search', { count }), searchExpected: format(counterMessages.search, count),
        words: counterText('words', { count }), wordsExpected: format(counterMessages.words, count) }));
    })()`);
    for (const output of pluralOutputs) {
      assert.equal(output.search, output.searchExpected, `${locale}: search plural category ${output.category}`);
      assert.equal(output.words, output.wordsExpected, `${locale}: word-count plural category ${output.category}`);
    }
    if (locale !== 'en') {
      for (const text of ['Search text', 'Text search', 'Previous match', 'Next match', 'Close search']) {
        assert.ok(!Object.values(searchLabels).includes(text), `${locale}: English search label leaked into the interface`);
      }
      const untranslatedStaticText = await evaluate(window, `(() => {
        const rendered = new Set();
        for (const element of document.querySelectorAll('body *')) {
          if (!element.children.length) {
            const text = element.textContent.trim().replace(/\\s+/g, ' ');
            if (text) rendered.add(text);
          }
          for (const attribute of ['title', 'aria-label', 'aria-description', 'aria-valuetext', 'placeholder']) {
            const value = element.getAttribute(attribute)?.trim();
            if (value) rendered.add(value);
          }
        }
        return Object.entries(counterMessages.ui)
          .filter(([source, translated]) => source !== translated && rendered.has(source))
          .map(([source]) => source);
      })()`);
      assert.deepEqual(untranslatedStaticText, [], `${locale}: English static interface text leaked through`);
      const untranslatedInteractiveText = await evaluate(window, `(() => {
        window.markdownVisionReader.showDocument('- Item\\n\\n| Header |\\n| --- |\\n| Value |\\n', 'locale-review.md');
        document.querySelector('#editorToggle').click();
        const cell = document.querySelector('#editorPreview td[role="textbox"]');
        if (!cell) return { leaked: ['Table editor preview did not render'], dialogOpen: false };
        cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true }));
        const rendered = new Set();
        for (const element of document.querySelectorAll('body *')) {
          const inEditorPreview = element.closest('#editorPreview');
          const inUserDocument = element.closest('#markdownOutput, #markdownSource') || inEditorPreview;
          if (!inUserDocument && !element.children.length) {
            const text = element.textContent.trim().replace(/\\s+/g, ' ');
            if (text) rendered.add(text);
          }
          if (!inUserDocument || element.matches('#editorPreview') || inEditorPreview) {
            for (const attribute of ['title', 'aria-label', 'aria-description', 'aria-valuetext', 'placeholder']) {
              const value = element.getAttribute(attribute)?.trim();
              if (value) rendered.add(value);
            }
          }
        }
        return {
          leaked: Object.entries(counterMessages.ui)
            .filter(([source, translated]) => source !== translated && rendered.has(source))
            .map(([source]) => source),
          dialogOpen: document.querySelector('#visualEditDialog')?.open,
        };
      })()`);
      assert.equal(untranslatedInteractiveText.dialogOpen, true, `${locale}: visual table editor opens`);
      assert.deepEqual(untranslatedInteractiveText.leaked, [],
        `${locale}: English text leaked into visual table editor controls`);
    }
  }
  await window.loadFile(indexFile, { query: { previewLocale: 'pt-br' } });
  const portugueseWordCounter = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('', 'empty.md');
    document.querySelector('#editorToggle').click();
    const source = document.querySelector('#markdownSource');
    return ['', 'palavra', 'duas palavras'].map(value => {
      source.value = value;
      source.dispatchEvent(new Event('input', { bubbles: true }));
      return document.querySelector('#editorStats').textContent;
    });
  })()`);
  assert.deepEqual(portugueseWordCounter, ['0 palavras', '1 palavra', '2 palavras'],
    'Portuguese editor word counter uses the correct zero, singular, and plural forms');
  await window.loadFile(indexFile, { query: { previewLocale: 'ar' } });
  const arabicCounts = await evaluate(window, `[0, 1, 2, 3, 11, 100].map(count => ({
    search: counterText('search', { count }), words: counterText('words', { count }),
    number: new Intl.NumberFormat('ar').format(count)
  }))`);
  for (const count of arabicCounts) {
    assert.equal(count.search, `عدد نتائج البحث: \u2068${count.number}\u2069`, 'Arabic search count');
    assert.equal(count.words, `عدد الكلمات: \u2068${count.number}\u2069`, 'Arabic word count');
  }
  const inputLabelLocales = await evaluate(window, `['en', ...Object.keys(previewMessages)]`);
  for (const locale of inputLabelLocales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    assert.equal(await evaluate(window, 'window.markdownVisionReader.interfaceDirection'),
      locale === 'ar' ? 'rtl' : 'ltr', `${locale}: native interface direction`);
    const inputLabels = await evaluate(window, `['#searchInput', '#fontInput', '#monoFontInput'].map(selector => {
      const field = document.querySelector(selector);
      const label = document.getElementById(field.getAttribute('aria-labelledby'));
      return { inputLanguage: field.getAttribute('lang'), labelLanguage: label?.lang,
        labelText: label?.textContent, accessibleName: field.getAttribute('aria-label') };
    })`);
    for (const label of inputLabels) {
      assert.equal(label.inputLanguage, '', `${locale}: input language is not forced to the interface language`);
      assert.equal(label.labelLanguage, locale, `${locale}: accessible label language`);
      assert.ok(label.labelText, `${locale}: accessible label is present`);
      assert.equal(label.labelText, label.accessibleName, `${locale}: accessible label text`);
    }
    const fieldDirections = await evaluate(window, `(() => {
      const fields = ['#searchInput', '#fontInput', '#monoFontInput'].map(selector => document.querySelector(selector));
      return fields.map(field => {
        field.value = 'مرحبا';
        const arabic = getComputedStyle(field).direction;
        field.value = 'Latin';
        return [field.dir, arabic, getComputedStyle(field).direction];
      });
    })()`);
    for (const directions of fieldDirections) {
      assert.deepEqual(directions, ['auto', 'rtl', 'ltr'], `${locale}: mixed-script input direction`);
    }
  }
  await window.loadFile(indexFile, { query: { previewLocale: 'en' } });
  const englishCopyLanguage = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('~~~\\ncode\\n~~~', 'code.md');
    const button = document.querySelector('#markdownOutput .code-copy-button');
    return { language: button.getAttribute('lang'), label: button.getAttribute('aria-label'),
      documentLanguage: document.querySelector('#markdownOutput').getAttribute('lang') };
  })()`);
  assert.deepEqual(englishCopyLanguage, { language: 'en', label: 'Copy code', documentLanguage: '' },
    'English interface controls inside user documents carry the interface language');
  const englishErrorLanguage = await evaluate(window, `(async () => {
    const previous = window.desktop.reportOpenError;
    try {
      delete window.desktop.reportOpenError;
      await reportDocumentOpenError('Markdown Vision could not read this file.');
      return document.querySelector('#openErrorMessage bdi')?.lang;
    } finally {
      document.querySelector('#openErrorDialog').close();
      window.desktop.reportOpenError = previous;
    }
  })()`);
  assert.equal(englishErrorLanguage, 'en', 'recognized English app errors retain the interface language');
  const canonicalFontSearch = await evaluate(window, `(() => {
    const original = installedFonts;
    try {
      installedFonts = ['Café Sans'];
      fontWidthKinds.set('Café Sans', 'Variable-width');
      return getFontSuggestions(fontPickers.find(picker => picker.key === 'system'), 'Cafe\\u0301');
    } finally { installedFonts = original; fontWidthKinds.delete('Café Sans'); }
  })()`);
  assert.deepEqual(canonicalFontSearch, ['Café Sans'], 'font search accepts canonically equivalent Unicode names');
  const unicodeSearch = await evaluate(window, `(() => {
    const text = 'İx target target';
    window.markdownVisionReader.showDocument(text, 'unicode.md');
    document.querySelector('#searchButton').click();
    const input = document.querySelector('#searchInput');
    input.value = 'target';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { text: document.querySelector('#markdownOutput').textContent,
      marks: [...document.querySelectorAll('#markdownOutput mark.search-highlight')].map(mark => mark.textContent) };
  })()`);
  assert.deepEqual(unicodeSearch, { text: 'İx target target', marks: ['target', 'target'] },
    'case folding before a search hit must not shift highlights or alter document text');
  const editorUnicodeSearch = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('İx target i', 'unicode.md');
    const input = document.querySelector('#searchInput');
    input.value = 'i';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const reader = [...document.querySelectorAll('#markdownOutput mark.search-highlight')].map(mark => mark.textContent);
    document.querySelector('#editorToggle').click();
    document.querySelector('.editor-views [data-view="source"]').click();
    const editor = window.markdownVisionEditorSearch.find('i', false);
    const source = document.querySelector('#markdownSource').value;
    document.querySelector('#editorToggle').click();
    return { reader, count: editor.count, source };
  })()`);
  assert.deepEqual(editorUnicodeSearch, { reader: ['İ', 'i'], count: 2, source: 'İx target i' },
    'reader and editor search agree on case-folding expansions');
  const canonicalSearch = await evaluate(window, `(() => {
    const text = 'Cafe\\u0301 café';
    window.markdownVisionReader.showDocument(text, 'accents.md');
    const input = document.querySelector('#searchInput');
    input.value = 'café';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const reader = [...document.querySelectorAll('#markdownOutput mark.search-highlight')].map(mark => mark.textContent);
    document.querySelector('#editorToggle').click();
    document.querySelector('.editor-views [data-view="source"]').click();
    const count = window.markdownVisionEditorSearch.find('café', false).count;
    const source = document.querySelector('#markdownSource').value;
    document.querySelector('#editorToggle').click();
    return { reader, count, source };
  })()`);
  assert.deepEqual(canonicalSearch, { reader: ['Cafe\u0301', 'café'], count: 2, source: 'Cafe\u0301 café' },
    'reader and editor find canonically equivalent accents without changing the document');
  const canonicalFallback = await evaluate(window, `(() => {
    const original = Intl.Segmenter;
    try {
      Intl.Segmenter = undefined;
      return window.markdownVisionReader.caseInsensitivePositions('Cafe\\u0301 café', 'café');
    } finally { Intl.Segmenter = original; }
  })()`);
  assert.deepEqual(canonicalFallback, [{ start: 0, end: 5 }, { start: 6, end: 10 }],
    'canonical search works without Intl.Segmenter');
  const sigmaSearch = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('Σ σ ς', 'greek.md');
    const input = document.querySelector('#searchInput');
    input.value = 'σ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const reader = [...document.querySelectorAll('#markdownOutput mark.search-highlight')].map(mark => mark.textContent);
    document.querySelector('#editorToggle').click();
    document.querySelector('.editor-views [data-view="source"]').click();
    const count = window.markdownVisionEditorSearch.find('σ', false).count;
    document.querySelector('#editorToggle').click();
    return { reader, count };
  })()`);
  assert.deepEqual(sigmaSearch, { reader: ['Σ', 'σ', 'ς'], count: 3 },
    'Greek sigma variants match consistently in reader and editor');
  const germanSearch = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('Straße STRASSE straẞe', 'german.md');
    const input = document.querySelector('#searchInput');
    input.value = 'strasse';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const reader = [...document.querySelectorAll('#markdownOutput mark.search-highlight')].map(mark => mark.textContent);
    document.querySelector('#editorToggle').click();
    document.querySelector('.editor-views [data-view="source"]').click();
    const count = window.markdownVisionEditorSearch.find('straße', false).count;
    document.querySelector('#editorToggle').click();
    return { reader, count };
  })()`);
  assert.deepEqual(germanSearch, { reader: ['Straße', 'STRASSE', 'straẞe'], count: 3 },
    'German sharp s and ss match in reader and editor without changing the displayed text');
  const germanFormattedSearch = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('Stra**ße** STRA**SSE**', 'german-formatting.md');
    const input = document.querySelector('#searchInput');
    input.value = 'strasse';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const marks = [...document.querySelectorAll('#markdownOutput mark.search-highlight')];
    const result = { count: searchMatchCount, marks: marks.map(mark => [mark.dataset.searchMatch, mark.textContent]),
      partial: window.markdownVisionReader.caseInsensitivePositions('ß', 's') };
    document.querySelector('#editorToggle').click();
    document.querySelector('.editor-views [data-view="split"]').click();
    result.editorCount = window.markdownVisionEditorSearch.find('straße', false).count;
    document.querySelector('#editorToggle').click();
    return result;
  })()`);
  assert.deepEqual(germanFormattedSearch, { count: 2, marks: [['0', 'Stra'], ['0', 'ße'], ['1', 'STRA'], ['1', 'SSE']],
    partial: [{ start: 0, end: 1 }], editorCount: 2 },
    'German search maps expanded characters across formatting and avoids overlapping highlights');
  const reorderedMarks = await evaluate(window, `(() => {
    const text = 'e\\u0301\\u0327';
    const query = 'e\\u0327\\u0301';
    const original = Intl.Segmenter;
    const normal = window.markdownVisionReader.caseInsensitivePositions(text, query);
    try {
      Intl.Segmenter = undefined;
      return { normal, fallback: window.markdownVisionReader.caseInsensitivePositions(text, query) };
    } finally { Intl.Segmenter = original; }
  })()`);
  assert.deepEqual(reorderedMarks, { normal: [{ start: 0, end: 3 }], fallback: [{ start: 0, end: 3 }] },
    'canonically reordered combining marks map to the whole original character');
  const formattedUnicodeSearch = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('İ**test**', 'unicode.md');
    document.querySelector('#editorToggle').click();
    document.querySelector('.editor-views [data-view="split"]').click();
    const found = window.markdownVisionEditorSearch.find('i\u0307t', false);
    const result = { count: found.count, scope: window.markdownVisionEditorSearch.scope(0),
      source: document.querySelector('#markdownSource').value };
    document.querySelector('#editorToggle').click();
    return result;
  })()`);
  assert.deepEqual(formattedUnicodeSearch, { count: 1, scope: '', source: 'İ**test**' },
    'formatted Unicode match maps to both source and visual panes');
  const formattedCanonicalSearch = await evaluate(window, `(() => {
    const source = 'Ca**fe\\u0301**';
    window.markdownVisionReader.showDocument(source, 'accents.md');
    document.querySelector('#editorToggle').click();
    document.querySelector('.editor-views [data-view="split"]').click();
    const found = window.markdownVisionEditorSearch.find('café', false);
    const result = { count: found.count, scope: window.markdownVisionEditorSearch.scope(0),
      source: document.querySelector('#markdownSource').value };
    document.querySelector('#editorToggle').click();
    return result;
  })()`);
  assert.deepEqual(formattedCanonicalSearch, { count: 1, scope: '', source: 'Ca**fe\u0301**' },
    'canonical search across formatting maps to both editor panes');
  const formattedSearchCases = await evaluate(window, `(() => {
    const search = (content, query) => {
      window.markdownVisionReader.showDocument(content, 'formatted.md');
      document.querySelector('#editorToggle').click();
      document.querySelector('.editor-views [data-view="split"]').click();
      const found = window.markdownVisionEditorSearch.find(query, false);
      const result = { count: found.count,
        scopes: Array.from({ length: found.count }, (_, index) => window.markdownVisionEditorSearch.scope(index)) };
      document.querySelector('#editorToggle').click();
      return result;
    };
    return [search('pre**fix** pre**fix**', 'prefix'), search('a\\\\*b ab', 'ab')];
  })()`);
  assert.deepEqual(formattedSearchCases, [{ count: 2, scopes: ['', ''] }, { count: 1, scopes: [''] }],
    'formatted search handles repeated matches and literal escaped punctuation');
  const readerFormattedSearch = await evaluate(window, `(() => {
    const markdown = 'Ca**fe\\u0301** and ca**fé**\\n\\nSeparate text';
    window.markdownVisionReader.showDocument(markdown, 'formatted.md');
    if (document.querySelector('#searchPanel').hidden) document.querySelector('#searchButton').click();
    const input = document.querySelector('#searchInput');
    input.value = 'café';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const marks = [...document.querySelectorAll('#markdownOutput mark.search-highlight')];
    const result = { groups: marks.map(mark => [mark.dataset.searchMatch, mark.textContent]),
      count: searchMatchCount, active: marks.filter(mark => mark.classList.contains('is-active')).map(mark => mark.dataset.searchMatch),
      text: document.querySelector('#markdownOutput').textContent };
    document.querySelector('#nextSearchMatch').click();
    result.nextActive = [...document.querySelectorAll('#markdownOutput mark.is-active')].map(mark => mark.dataset.searchMatch);
    document.querySelector('#closeSearch').click();
    result.restored = document.querySelector('#markdownOutput').textContent;
    return result;
  })()`);
  assert.deepEqual(readerFormattedSearch, { groups: [['0', 'Ca'], ['0', 'fe\u0301'], ['1', 'ca'], ['1', 'fé']],
    count: 2, active: ['0', '0'], nextActive: ['1', '1'], text: 'Cafe\u0301 and café\nSeparate text',
    restored: 'Cafe\u0301 and café\nSeparate text' }, 'reader search groups matches across formatting');
  const highlightedCaret = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('Ca**fe\\u0301**', 'caret.md');
    document.querySelector('#editorToggle').click();
    document.querySelector('.editor-views [data-view="source"]').click();
    document.querySelector('#editorToggle').click();
    document.querySelector('#searchButton').click();
    const input = document.querySelector('#searchInput');
    input.value = 'café';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const mark = document.querySelector('#markdownOutput strong mark');
    window.getSelection().collapse(mark.firstChild, 1);
    document.dispatchEvent(new Event('selectionchange'));
    document.querySelector('#editorToggle').click();
    const source = document.querySelector('#markdownSource');
    return { position: source.selectionStart, value: source.value };
  })()`);
  assert.deepEqual(highlightedCaret, { position: 'Ca**f'.length, value: 'Ca**fe\u0301**' },
    'reader caret inside a search highlight maps to the original Markdown');
  await evaluate(window, `document.querySelector('#editorToggle').click(); document.querySelector('#closeSearch').click();`);
  const readerBlockBoundary = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('alpha\\n\\nbeta', 'blocks.md');
    document.querySelector('#searchButton').click();
    const input = document.querySelector('#searchInput');
    input.value = 'alphabeta';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { count: searchMatchCount, marks: document.querySelectorAll('#markdownOutput mark.search-highlight').length };
  })()`);
  assert.deepEqual(readerBlockBoundary, { count: 0, marks: 0 }, 'reader search does not join separate paragraphs');
  const multilingualFormattedSearch = await evaluate(window, `(() => {
    const input = document.querySelector('#searchInput');
    return [
      ['\\u0645\\u0631**\\u062d\\u0628\\u0627** \\u0645\\u0631**\\u062d\\u0628\\u0627**', '\\u0645\\u0631\\u062d\\u0628\\u0627'],
      ['\\u65e5**\\u672c\\u8a9e** \\u65e5**\\u672c\\u8a9e**', '\\u65e5\\u672c\\u8a9e'],
      ['\\u041f\\u0440**\\u0438\\u0432\\u0435\\u0442** \\u043f\\u0440**\\u0438\\u0432\\u0435\\u0442**', '\\u043f\\u0440\\u0438\\u0432\\u0435\\u0442']
    ].map(([markdown, query]) => {
      window.markdownVisionReader.showDocument(markdown, 'multilingual.md');
      input.value = query;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const count = searchMatchCount;
      const first = [...document.querySelectorAll('#markdownOutput mark.is-active')].map(mark => mark.dataset.searchMatch);
      document.querySelector('#nextSearchMatch').click();
      const second = [...document.querySelectorAll('#markdownOutput mark.is-active')].map(mark => mark.dataset.searchMatch);
      return { count, first, second, label: document.querySelector('#searchCount').textContent,
        expectedLabel: counterText('position', { current: 2, total: 2 }) };
    });
  })()`);
  for (const result of multilingualFormattedSearch) {
    assert.deepEqual(result, { count: 2, first: ['0', '0'], second: ['1', '1'],
      label: result.expectedLabel, expectedLabel: result.expectedLabel },
    'multilingual formatted matches are counted and navigated as whole results');
  }
  const readerLinksAndCode = await evaluate(window, `(() => {
    const source = '[ca**fé**](https://example.invalid)\\n\\n~~~\\ncafé\\n~~~';
    window.markdownVisionReader.showDocument(source, 'links.md');
    const input = document.querySelector('#searchInput');
    input.value = 'café';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const link = document.querySelector('#markdownOutput a');
    const code = document.querySelector('#markdownOutput pre code');
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: async text => { copied = text; } } });
    code.parentElement.querySelector('.code-copy-button').click();
    const result = { count: searchMatchCount, href: link.getAttribute('href'),
      linkText: link.textContent, codeText: code.textContent, copied,
      copyButton: !!code.parentElement.querySelector('.code-copy-button') };
    if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    else delete navigator.clipboard;
    document.querySelector('#closeSearch').click();
    result.restoredLink = link.textContent;
    result.restoredCode = code.textContent;
    return result;
  })()`);
  assert.deepEqual(readerLinksAndCode, { count: 2, href: 'https://example.invalid', linkText: 'café',
    codeText: 'café\n', copied: 'café', copyButton: true, restoredLink: 'café', restoredCode: 'café\n' },
    'reader search preserves links and code blocks');
  await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('<details><summary>Section</summary>hidden target</details>', 'details.md');
    document.querySelector('#searchButton').click();
    const input = document.querySelector('#searchInput');
    input.value = 'target';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await evaluate(window, 'searchMatchCount'), 1, 'collapsed content is included in search');
  assert.equal(await evaluate(window, `document.querySelector('#markdownOutput details').open`), true,
    'navigating to a hidden match expands its section');
  await evaluate(window, `document.querySelector('#markdownOutput details').open = false;
    document.querySelector('#nextSearchMatch').click()`);
  assert.equal(await evaluate(window, `document.querySelector('#markdownOutput details').open`), true,
    'navigating back to a collapsed match reopens its section');
  const summarySearch = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('<details><summary>target</summary>hidden text</details>', 'summary.md');
    const input = document.querySelector('#searchInput');
    input.value = 'target';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { count: searchMatchCount, open: document.querySelector('#markdownOutput details').open };
  })()`);
  assert.deepEqual(summarySearch, { count: 1, open: false }, 'a visible summary match does not expand its section');
  const searchCases = await evaluate(window, `[
    ['İx target target', 'i'], ['😀 İ test 😀', 'test'],
    ['Σίσυφος ΣΊΣΥΦΟΣ', 'σίσυφος'], ['İ a.b a.b', 'a.b'], ['日本語 日本語', '日本語']
  ].map(([text, query]) => {
    window.markdownVisionReader.showDocument(text, 'unicode.md');
    const input = document.querySelector('#searchInput');
    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { text: document.querySelector('#markdownOutput').textContent,
      marks: [...document.querySelectorAll('#markdownOutput mark.search-highlight')].map(mark => mark.textContent) };
  })`);
  assert.deepEqual(searchCases, [
    { text: 'İx target target', marks: ['İ'] }, { text: '😀 İ test 😀', marks: ['test'] },
    { text: 'Σίσυφος ΣΊΣΥΦΟΣ', marks: ['Σίσυφος', 'ΣΊΣΥΦΟΣ'] },
    { text: 'İ a.b a.b', marks: ['a.b', 'a.b'] }, { text: '日本語 日本語', marks: ['日本語', '日本語'] },
  ], 'multilingual and literal search highlights must preserve the source text');
  const searchOffsets = await evaluate(window, `[
    ['İİ', 'i'], ['😀İxİ', 'i'], ['İİ', 'i\\u0307'], ['a.b a.b', '.'], ['日本語', '']
  ].map(([text, query]) => window.markdownVisionReader.caseInsensitivePositions(text, query))`);
  assert.deepEqual(searchOffsets, [
    [{ start: 0, end: 1 }, { start: 1, end: 2 }],
    [{ start: 2, end: 3 }, { start: 4, end: 5 }],
    [{ start: 0, end: 1 }, { start: 1, end: 2 }],
    [{ start: 1, end: 2 }, { start: 5, end: 6 }], [],
  ], 'case-folded search offsets must refer to original UTF-16 text');
  const clearedUnicodeSearch = await evaluate(window, `(() => {
    const original = 'İx target 😀 target';
    window.markdownVisionReader.showDocument(original, 'unicode.md');
    const input = document.querySelector('#searchInput');
    input.value = 'target';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.value = 'i';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const marks = [...document.querySelectorAll('#markdownOutput mark.search-highlight')].map(mark => mark.textContent);
    document.querySelector('#closeSearch').click();
    return { marks, text: document.querySelector('#markdownOutput').textContent,
      remaining: document.querySelectorAll('#markdownOutput mark.search-highlight').length };
  })()`);
  assert.deepEqual(clearedUnicodeSearch, { marks: ['İ'], text: 'İx target 😀 target', remaining: 0 },
    'changing and clearing a multilingual query preserves the document');
  await window.loadFile(indexFile, { query: { previewLocale: 'ar' } });
  const emptyTaskVariants = await evaluate(window, `['- [ ]', '- [x]', '- [ ] ', '- [x] '].map(line => {
    const item = window.markdownVisionReader.readListItem(line);
    return { task: item?.task, spacing: item?.taskSpacing, body: item?.body,
      bodyStart: item?.bodyStart, length: line.length };
  })`);
  assert.deepEqual(emptyTaskVariants, [
    { task: '[ ]', spacing: '', body: '', bodyStart: 5, length: 5 },
    { task: '[x]', spacing: '', body: '', bodyStart: 5, length: 5 },
    { task: '[ ]', spacing: ' ', body: '', bodyStart: 6, length: 6 },
    { task: '[x]', spacing: ' ', body: '', bodyStart: 6, length: 6 },
  ], 'empty checked and unchecked task markers remain distinct from item text');
  const fileNameLanguage = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('test', 'ملف.md');
    const name = document.querySelector('#fileName');
    return { text: name.textContent, language: name.getAttribute('lang'), direction: name.dir };
  })()`);
  assert.deepEqual(fileNameLanguage, { text: 'ملف.md', language: '', direction: 'auto' },
    'user-provided file names do not inherit the interface language');
  const editedEmptyTask = await evaluate(window, `(() => {
    const reader = window.markdownVisionReader;
    reader.showDocument('- [x]', 'empty-task.md');
    document.querySelector('#editorToggle').click();
    const checkbox = document.querySelector('#editorPreview input[type="checkbox"]');
    const accessible = document.getElementById(checkbox?.getAttribute('aria-labelledby'));
    const fallback = { label: checkbox?.getAttribute('aria-label'), language: accessible?.lang,
      text: accessible?.textContent, expected: reader.interfaceText('Task') };
    const control = document.querySelector('#editorPreview [data-visual-edit="list-item"]');
    if (!control) return { available: false };
    control.click();
    const dialog = document.querySelector('#visualEditDialog');
    dialog.querySelector('[name="text"]').value = 'Finished';
    dialog.querySelector('form').requestSubmit();
    const updated = document.querySelector('#editorPreview input[type="checkbox"]');
    return { available: true, value: document.querySelector('#markdownSource').value, fallback,
      updated: { label: updated?.getAttribute('aria-label'), language: updated?.getAttribute('lang'),
        reference: updated?.getAttribute('aria-labelledby') } };
  })()`);
  assert.deepEqual(editedEmptyTask, { available: true, value: '- [x] Finished',
    fallback: { label: 'المهمة', language: 'ar', text: 'المهمة', expected: 'المهمة' },
    updated: { label: 'Finished', language: '', reference: null } },
    'editing an empty checked task keeps the marker and inserts a separator');
  const addedEmptyTask = await evaluate(window, `(() => {
    const reader = window.markdownVisionReader;
    document.querySelector('#editorToggle').click();
    reader.showDocument('- [x]', 'empty-task.md');
    document.querySelector('#editorToggle').click();
    document.querySelector('#editorPreview [data-visual-edit="list-structure"]').click();
    const dialog = document.querySelector('#visualEditDialog');
    dialog.querySelector('select[name="operation"]').value = 'add';
    dialog.querySelector('form').requestSubmit();
    return { value: document.querySelector('#markdownSource').value, newItem: reader.interfaceText('New item') };
  })()`);
  assert.equal(addedEmptyTask.value, `- [x]\n- [ ] ${addedEmptyTask.newItem}`,
    'adding after an empty task separates the new checkbox from its localized text');
  const complexTaskLabel = await evaluate(window, `(() => {
    document.querySelector('#editorToggle').click();
    window.markdownVisionReader.showDocument('- [ ] English task label\\n- **bold**\\n', 'task.md');
    document.querySelector('#editorToggle').click();
    const checkbox = document.querySelector('#editorPreview input[type="checkbox"]');
    return { label: checkbox?.getAttribute('aria-label'), lang: checkbox?.getAttribute('lang'), disabled: checkbox?.disabled };
  })()`);
  assert.deepEqual(complexTaskLabel, { label: 'English task label', lang: '', disabled: false },
    'a document-provided task label does not inherit the interface language');
  const nestedTaskLabel = await evaluate(window, `(() => {
    document.querySelector('#editorToggle').click();
    window.markdownVisionReader.showDocument('- [ ] Parent task\\n  - Nested child', 'nested-task.md');
    document.querySelector('#editorToggle').click();
    const checkbox = document.querySelector('#editorPreview input[type="checkbox"]');
    return { label: checkbox?.getAttribute('aria-label'), language: checkbox?.getAttribute('lang'), disabled: checkbox?.disabled };
  })()`);
  assert.deepEqual(nestedTaskLabel, { label: 'Parent task', language: '', disabled: false },
    'a parent task label excludes nested items and translated editor controls');
  const emptyNestedTask = await evaluate(window, `(() => {
    document.querySelector('#editorToggle').click();
    const reader = window.markdownVisionReader;
    reader.showDocument('- [ ]\\n  - Nested child', 'empty-nested-task.md');
    document.querySelector('#editorToggle').click();
    const checkbox = document.querySelector('#editorPreview input[type="checkbox"]');
    const label = document.getElementById(checkbox?.getAttribute('aria-labelledby'));
    return { label: checkbox?.getAttribute('aria-label'), expected: reader.interfaceText('Task'), language: label?.lang };
  })()`);
  assert.deepEqual(emptyNestedTask, { label: 'المهمة', expected: 'المهمة', language: 'ar' },
    'an empty parent task uses the localized fallback instead of a child item');
  for (const [locale, text, expected] of [
    ['zh-hans', '你好世界', '2 个词'], ['ja', '日本語の文章', '3 語'],
    ['th', 'ภาษาไทย', '2 คำ'], ['zh-hant', '漢字 hello', '2 個詞'],
    ['en', '日本語の文章', '3 words'], ['en', 'ภาษาไทย', '2 words'],
    ['ja', 'English text', '2 語'],
  ]) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const label = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument(${JSON.stringify(text)}, 'words.md');
      document.querySelector('#editorToggle').click();
      return document.querySelector('#editorStats').textContent;
    })()`);
    assert.equal(label, expected, `${locale}: word segmentation`);
  }
  await window.loadFile(indexFile, { query: { previewLocale: 'zh-hans', testNoSegmenter: '1' } });
  const fallback = await evaluate(window, `(() => {
    window.markdownVisionReader.showDocument('你好世界 example', 'words.md');
    document.querySelector('#editorToggle').click();
    return document.querySelector('#editorStats').textContent;
  })()`);
  assert.equal(fallback, '估计词数：2', 'word count describes the fallback as approximate without Intl.Segmenter');
  const fallbackLatin = await evaluate(window, `(() => {
    const source = document.querySelector('#markdownSource');
    source.value = 'one two';
    source.dispatchEvent(new Event('input', { bubbles: true }));
    return document.querySelector('#editorStats').textContent;
  })()`);
  assert.equal(fallbackLatin, '2 个词', 'space-separated fallback is not marked approximate');
  const previousSize = window.getContentSize();
  window.setContentSize(320, 500);
  for (const locale of ['ar', 'zh-hans', 'zh-hant', 'cs', 'nl', 'fr', 'de', 'hi', 'id', 'it', 'ja',
    'ko', 'pl', 'pt-br', 'ru', 'es', 'sv', 'th', 'tr', 'uk', 'vi']) {
    await window.loadFile(indexFile, { query: { previewLocale: locale, testNoSegmenter: '1' } });
    const approximate = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('你好世界 example', 'words.md');
      document.querySelector('#editorToggle').click();
      const count = document.querySelector('#editorStats');
      const status = count.parentElement;
      return { text: count.textContent, expected: reader.interfaceText('Approximate word count: {count}', { count: 2 }),
        language: count.lang, direction: getComputedStyle(count).direction,
        content: status.scrollWidth, width: status.clientWidth };
    })()`);
    assert.equal(approximate.text, approximate.expected, `${locale}: approximate word count`);
    assert.equal(approximate.language, locale, `${locale}: approximate count language`);
    assert.equal(approximate.direction, locale === 'ar' ? 'rtl' : 'ltr', `${locale}: approximate count direction`);
    assert.ok(approximate.content <= approximate.width + 1, `${locale}: approximate count overflows`);
    assert.doesNotMatch(approximate.text, /Approximate word count/, `${locale}: approximate count is untranslated`);
  }
  window.setContentSize(...previousSize);
  for (const [locale, count] of [['ar', '٣'], ['hi', '३'], ['th', '๓'], ['ja', '３'], ['en', '3']]) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const table = await evaluate(window, `(() => {
      window.prompt = () => ${JSON.stringify(count)};
      window.markdownVisionReader.showDocument('', 'table.md');
      document.querySelector('#editorToggle').click();
      document.querySelector('.editor-views [data-view="source"]').click();
      document.querySelector('#editorTools [data-command="table"]').click();
      const source = document.querySelector('#markdownSource');
      return { value: source.value, selection: source.value.slice(source.selectionStart, source.selectionEnd),
        heading: window.markdownVisionReader.interfaceText('Header {number}', { number: 1 }, false),
        cell: window.markdownVisionReader.interfaceText('Cell') };
    })()`);
    const lines = table.value.split('\n');
    assert.equal(lines.length, 3, `${locale}: table should have three rows`);
    assert.equal(lines[0].split('|').length, 5, `${locale}: table should have three columns`);
    assert.equal(table.selection, table.heading, `${locale}: first header selection`);
    assert.ok(lines[2].includes(table.cell), `${locale}: localized table cells`);
  }
  for (const value of [null, '', '١', '९', '٣x', '-٣']) {
    await window.loadFile(indexFile, { query: { previewLocale: 'ar' } });
    const content = await evaluate(window, `(() => {
      window.prompt = () => ${JSON.stringify(value)};
      window.markdownVisionReader.showDocument('Existing text', 'table.md');
      document.querySelector('#editorToggle').click();
      document.querySelector('.editor-views [data-view="source"]').click();
      document.querySelector('#editorTools [data-command="table"]').click();
      return document.querySelector('#markdownSource').value;
    })()`);
    assert.equal(content, 'Existing text', `invalid column count ${String(value)} must not alter the document`);
  }
  for (const locale of ['ar', 'zh-hans', 'zh-hant', 'cs', 'nl', 'fr', 'de', 'hi', 'id', 'it', 'ja',
    'ko', 'pl', 'pt-br', 'ru', 'es', 'sv', 'th', 'tr', 'uk', 'vi']) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const task = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('- [ ] Example task\\n', 'task.md');
      const checkbox = document.querySelector('#markdownOutput input[type=checkbox]');
      return { label: checkbox.getAttribute('aria-label'), lang: checkbox.lang, expected: reader.interfaceText('Task') };
    })()`);
    assert.equal(task.lang, locale);
    assert.equal(task.label, task.expected);
    assert.notEqual(task.label, 'Task');
    const editorTasks = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('- [ ]\\n- [ ] Example task', 'task-labels.md');
      document.querySelector('#editorToggle').click();
      const [empty, written] = document.querySelectorAll('#editorPreview input[type=checkbox]');
      const label = document.getElementById(empty?.getAttribute('aria-labelledby'));
      const result = { emptyLabel: empty?.getAttribute('aria-label'), emptyLanguage: label?.lang,
        emptyLabelText: label?.textContent, expected: reader.interfaceText('Task'),
        writtenLabel: written?.getAttribute('aria-label'), writtenLanguage: written?.getAttribute('lang'),
        writtenReference: written?.getAttribute('aria-labelledby') };
      document.querySelector('#editorToggle').click();
      return result;
    })()`);
    assert.equal(editorTasks.emptyLabel, editorTasks.expected, `${locale}: empty task label`);
    assert.equal(editorTasks.emptyLabelText, editorTasks.expected, `${locale}: empty task accessible text`);
    assert.equal(editorTasks.emptyLanguage, locale, `${locale}: empty task accessible language`);
    assert.equal(editorTasks.writtenLabel, 'Example task', `${locale}: document task label`);
    assert.equal(editorTasks.writtenLanguage, '', `${locale}: document task language`);
    assert.equal(editorTasks.writtenReference, null, `${locale}: document task uses stale translated label`);
    const tablePrompt = await evaluate(window, `(() => {
      const previousPrompt = window.prompt;
      let promptText = '';
      try {
        window.prompt = text => { promptText = text; return null; };
        window.markdownVisionReader.showDocument('existing content', 'prompt.md');
        document.querySelector('#editorToggle').click();
        document.querySelector('.editor-views [data-view="source"]').click();
        document.querySelector('[data-command="table"]').click();
        const result = { promptText, expected: window.markdownVisionReader.interfaceText('Number of columns (2–8)'),
          content: document.querySelector('#markdownSource').value };
        document.querySelector('.editor-views [data-view="visual"]').click();
        document.querySelector('#editorToggle').click();
        return result;
      } finally { window.prompt = previousPrompt; }
    })()`);
    assert.equal(tablePrompt.promptText, tablePrompt.expected, `${locale}: table prompt language`);
    assert.notEqual(tablePrompt.promptText, 'Number of columns (2–8)', `${locale}: untranslated table prompt`);
    assert.equal(tablePrompt.content, 'existing content', `${locale}: canceled table prompt altered the document`);
    const tableCell = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('| Header |\\n| --- |\\n| User text |\\n', 'table.md');
      document.querySelector('#editorToggle').click();
      const cell = document.querySelector('#editorPreview td[role="textbox"]');
      const label = cell && document.getElementById(cell.getAttribute('aria-labelledby'));
      const description = cell && document.getElementById(cell.getAttribute('aria-describedby'));
      const result = { exists: !!cell, text: cell?.textContent, lang: cell?.lang,
        labelLanguage: label?.lang, label: label?.textContent,
        descriptionLanguage: description?.lang, description: description?.textContent,
        expectedDescription: window.markdownVisionReader.interfaceText('Type to edit this cell. Press Alt+Enter for table options.'),
        expected: window.markdownVisionReader.interfaceText('Edit table cell') };
      cell?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }));
      const dialog = document.querySelector('#visualEditDialog');
      const operation = dialog.querySelector('select[name="operation"]');
      if (operation?.querySelector('option[value="add-column"]')) {
        operation.value = 'add-column';
        dialog.querySelector('form').requestSubmit();
        result.markdown = document.querySelector('#markdownSource').value;
        result.newColumn = window.markdownVisionReader.interfaceText('New column');
      }
      document.querySelector('#editorToggle').click();
      result.renderedHeaders = [...document.querySelectorAll('#markdownOutput thead th')].map(cell => cell.textContent.trim());
      return result;
    })()`);
    assert.equal(tableCell.exists, true, `${locale}: editable table cell missing`);
    assert.equal(tableCell.text, 'User text');
    assert.ok(tableCell.newColumn && tableCell.newColumn !== 'New column', `${locale}: untranslated new column`);
    if (repairedLabels[locale]) assert.equal(tableCell.newColumn, repairedLabels[locale][0], `${locale}: corrupted column label`);
    assert.ok(tableCell.markdown?.includes('| ' + tableCell.newColumn + ' |'), `${locale}: new column header missing`);
    assert.deepEqual(tableCell.renderedHeaders, ['Header', tableCell.newColumn], `${locale}: localized table header did not render`);
    assert.equal(tableCell.lang, '', `${locale}: document cell inherited UI language`);
    assert.equal(tableCell.labelLanguage, locale, `${locale}: table label language missing`);
    assert.equal(tableCell.label, tableCell.expected);
    assert.equal(tableCell.descriptionLanguage, locale, `${locale}: table instructions language`);
    assert.equal(tableCell.description, tableCell.expectedDescription, `${locale}: table instructions`);
    const nestedTable = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('> | Header |\\n> | --- |\\n> | Text |\\n', 'nested-table.md');
      document.querySelector('#editorToggle').click();
      const cell = document.querySelector('#editorPreview [data-visual-edit="table-cell-nested"]');
      const description = cell && document.getElementById(cell.getAttribute('aria-describedby'));
      const result = { found: !!cell, language: description?.lang, text: description?.textContent,
        expected: reader.interfaceText('Select a cell to edit it or change the table. Press Alt+Enter while typing.') };
      document.querySelector('.editor-views [data-view="source"]').click();
      document.querySelector('.editor-views [data-view="visual"]').click();
      const refreshed = document.querySelector('#editorPreview [data-visual-edit="table-cell-nested"]');
      const refreshedDescription = refreshed && document.getElementById(refreshed.getAttribute('aria-describedby'));
      result.refreshedLanguage = refreshedDescription?.lang;
      result.refreshedText = refreshedDescription?.textContent;
      document.querySelector('#editorToggle').click();
      return result;
    })()`);
    assert.equal(nestedTable.found, true, `${locale}: nested table cell missing`);
    assert.equal(nestedTable.language, locale, `${locale}: nested table instructions language`);
    assert.equal(nestedTable.text, nestedTable.expected, `${locale}: nested table instructions`);
    assert.equal(nestedTable.refreshedLanguage, locale, `${locale}: refreshed nested table instructions language`);
    assert.equal(nestedTable.refreshedText, nestedTable.expected, `${locale}: refreshed nested table instructions`);
    const font = await evaluate(window, `(() => {
      const input = document.querySelector('#fontInput');
      const status = document.getElementById(input.getAttribute('aria-describedby'));
      const slider = document.querySelector('#fontSize');
      const line = document.querySelector('#lineHeight');
      return { statusRole: status?.getAttribute('role'), lang: status?.lang, direction: status?.dir,
        sizeText: slider.getAttribute('aria-valuetext'), sizeOutput: document.querySelector('#fontSizeOutput').value,
        lineText: line.getAttribute('aria-valuetext'), lineOutput: document.querySelector('#lineHeightOutput').value };
    })()`);
    assert.equal(font.statusRole, 'status');
    assert.equal(font.lang, locale);
    assert.equal(font.direction, locale === 'ar' ? 'rtl' : 'ltr', `${locale}: font status direction`);
    assert.equal(font.sizeText, font.sizeOutput);
    assert.equal(font.lineText, font.lineOutput);
    if (locale === 'pl') assert.match(font.lineOutput, /,/);
    const fontCountLabels = await evaluate(window, `(() => {
      const originalFonts = installedFonts;
      const originalKinds = new Map(fontWidthKinds);
      const originalValues = fontPickers.map(picker => picker.input.value);
      const originalStatus = fontPickers.map(picker => picker.status.textContent);
      try {
        installedFonts = ['Harness Fixed One', 'Harness Fixed Two', 'Harness Variable One', 'Harness Variable Two'];
        fontWidthKinds.clear();
        fontWidthKinds.set('Harness Fixed One', 'Fixed-width');
        fontWidthKinds.set('Harness Fixed Two', 'Fixed-width');
        fontWidthKinds.set('Harness Variable One', 'Variable-width');
        fontWidthKinds.set('Harness Variable Two', 'Variable-width');
        return fontPickers.map(picker => {
          picker.input.value = '';
          updateFontSuggestions(picker, '');
          const name = picker.key === 'mono' ? 'fixedFonts' : 'proportionalFonts';
          const count = getFontSuggestions(picker, '').length;
          return { locale: counterLocale, name, count, label: picker.status.textContent,
            expected: counterText(name, { count }), number: new Intl.NumberFormat(counterLocale).format(count) };
        });
      } finally {
        installedFonts = originalFonts;
        fontWidthKinds.clear();
        for (const [name, kind] of originalKinds) fontWidthKinds.set(name, kind);
        fontPickers.forEach((picker, index) => {
          picker.input.value = originalValues[index];
          picker.status.textContent = originalStatus[index];
        });
        closeFontSuggestions();
      }
    })()`);
    for (const result of fontCountLabels) {
      assert.equal(result.count, 4, `${locale}: deterministic ${result.name} font count`);
      assert.equal(result.label, result.expected, `${locale}: rendered ${result.name} count label`);
      assert.ok(result.label.includes(result.number), `${locale}: ${result.name} count is formatted locally`);
      assert.ok(!result.label.includes('{count}'), `${locale}: ${result.name} count placeholder is replaced`);
      if (locale === 'ar') {
        assert.ok(result.label.includes(`\u2068${result.number}\u2069`), 'Arabic font count is isolated in RTL text');
      }
    }
    await evaluate(window, `(async () => {
      document.querySelector('#settingsButton').click();
      const input = document.querySelector('#fontInput');
      await loadSystemFonts();
      input.focus();
      await Promise.resolve();
      input.value = 'Arboryx';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, '!document.querySelector("#fontSuggestions").hidden', `${locale} font suggestions`);
    if (locale === 'ar') {
      await waitFor(window, 'document.querySelector("#fontStatus").textContent.includes("Arboryx")', 'Arabic filtered font feedback');
      const status = await evaluate(window, 'document.querySelector("#fontStatus").textContent');
      assert.ok(status.includes('\u2068Arboryx\u2069'), 'Arabic font feedback isolates a Latin query');
      const localizedOne = await evaluate(window, "new Intl.NumberFormat('ar').format(1)");
      assert.ok(status.includes(`\u2068${localizedOne}\u2069`), 'Arabic font feedback isolates the localized count');
    }
    const selection = await evaluate(window, `(() => {
      const input = document.querySelector('#fontInput');
      const option = document.querySelector('#fontSuggestions [role=option]');
      const tabIndex = option.tabIndex;
      const fontNameDirection = option.querySelector('span').dir;
      const fontNameLanguage = option.querySelector('span').getAttribute('lang');
      const alignment = getComputedStyle(option).textAlign;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      const active = input.getAttribute('aria-activedescendant');
      const expected = document.getElementById(active)?.dataset.font;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      return { tabIndex, fontNameDirection, fontNameLanguage, alignment, active, expected, value: input.value, expanded: input.getAttribute('aria-expanded') };
    })()`);
    assert.equal(selection.tabIndex, -1);
    assert.equal(selection.fontNameDirection, 'auto');
    assert.equal(selection.fontNameLanguage, '', 'font names do not inherit the interface language');
    assert.equal(selection.alignment, 'start', 'font suggestions follow the interface direction');
    assert.ok(selection.active);
    assert.equal(selection.value, selection.expected);
    assert.equal(selection.expanded, 'false');
    const syntheticSelection = await evaluate(window, `(() => {
      const input = document.querySelector('#fontInput');
      input.value = 'Arboryx';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const option = document.querySelector('#fontSuggestions [role=option]');
      const expected = option.dataset.font;
      option.click();
      return { expected, actual: input.value };
    })()`);
    assert.equal(syntheticSelection.actual, syntheticSelection.expected, 'assistive technology click selects the font');
    await evaluate(window, "document.querySelector('#settingsButton').click()");
    const editorLabel = await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      const label = document.getElementById(source.getAttribute('aria-labelledby'));
      return { elementLanguage: source.lang, labelLanguage: label?.lang, label: label?.textContent,
        documentLanguages: ['#markdownSource', '#editorPreview', '#markdownOutput', '#printDocument']
          .map(selector => document.querySelector(selector).getAttribute('lang')),
        expected: window.markdownVisionReader.interfaceText('Markdown source') };
    })()`);
    assert.equal(editorLabel.elementLanguage, '', 'document text does not inherit the interface language');
    assert.deepEqual(editorLabel.documentLanguages, ['', '', '', ''], `${locale}: document language should be unspecified`);
    assert.equal(editorLabel.labelLanguage, locale);
    assert.equal(editorLabel.label, editorLabel.expected);
    const documentLanguage = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('<span lang="fr">Bonjour</span> <span lang="ar" dir="rtl">نص</span> <span dir="auto">Text</span> <span dir="invalid">Text</span> <bdi>نص</bdi> <bdo dir="rtl">text</bdo>', 'language.md');
      const spans = document.querySelectorAll('#markdownOutput span');
      return { language: spans[0]?.getAttribute('lang'), arabicLanguage: spans[1]?.getAttribute('lang'),
        arabicDirection: spans[1]?.getAttribute('dir'), automaticDirection: spans[2]?.getAttribute('dir'),
        invalidDirection: spans[3]?.getAttribute('dir'), isolated: document.querySelector('#markdownOutput bdi')?.textContent,
        override: document.querySelector('#markdownOutput bdo')?.getAttribute('dir') };
    })()`);
    assert.deepEqual(documentLanguage, { language: 'fr', arabicLanguage: 'ar', arabicDirection: 'rtl',
      automaticDirection: 'auto', invalidDirection: null, isolated: 'نص', override: 'rtl' }, `${locale}: document language or direction was not preserved`);
    const documentDirections = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('# عنوان عربي\\n\\nEnglish paragraph.\\n\\nفقرة عربية.\\n\\n<div dir="ltr"><p id="explicit-direction">نص عربي</p></div>\\n\\n<ul><li id="mixed-item">نص عربي<p id="nested-english">English text</p></li></ul>\\n\\n| English | عربي | صريح |\\n| --- | --- | ---: |\\n| Text | نص | مثال |\\n\\n\`\`\`\\nconst x = 1;\\n\`\`\`', 'direction.md');
      const root = document.querySelector('#markdownOutput');
      const paragraphs = root.querySelectorAll(':scope > p');
      return { heading: getComputedStyle(root.querySelector('h1')).direction,
        english: getComputedStyle(paragraphs[0]).direction, arabic: getComputedStyle(paragraphs[1]).direction,
        explicit: getComputedStyle(root.querySelector('#explicit-direction')).direction,
        item: getComputedStyle(root.querySelector('#mixed-item')).direction,
        nested: getComputedStyle(root.querySelector('#nested-english')).direction,
        cell: getComputedStyle(root.querySelector('tbody tr').cells[1]).direction,
        cellAlignment: getComputedStyle(root.querySelector('tbody tr').cells[1]).textAlign,
        explicitAlignment: getComputedStyle(root.querySelector('tbody tr').cells[2]).textAlign,
        code: root.querySelector('pre').getAttribute('dir') };
    })()`);
    assert.deepEqual(documentDirections, { heading: 'rtl', english: 'ltr', arabic: 'rtl', explicit: 'ltr', item: 'rtl', nested: 'ltr',
      cell: 'rtl', cellAlignment: 'start', explicitAlignment: 'right', code: null },
      `${locale}: document block direction`);
    const arabicEdit = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('فقرة عربية.', 'arabic.md');
      document.querySelector('#editorToggle').click();
      const paragraph = document.querySelector('#editorPreview p');
      const direction = getComputedStyle(paragraph).direction;
      paragraph.textContent = 'فقرة عربية معدلة.';
      paragraph.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      const source = document.querySelector('#markdownSource').value;
      document.querySelector('#editorToggle').click();
      return { direction, source };
    })()`);
    assert.deepEqual(arabicEdit, { direction: 'rtl', source: 'فقرة عربية معدلة.' }, `${locale}: Arabic visual edit`);
    const arabicTableEdit = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('| Heading | عنوان |\\n| :--- | ---: |\\n| Text | نص |', 'table.md');
      document.querySelector('#editorToggle').click();
      const cell = document.querySelector('#editorPreview tbody tr td:nth-child(2)');
      const direction = getComputedStyle(cell).direction;
      const alignment = getComputedStyle(cell).textAlign;
      cell.textContent = 'نص معدل';
      cell.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      const source = document.querySelector('#markdownSource').value;
      document.querySelector('#editorToggle').click();
      return { direction, alignment, source };
    })()`);
    assert.equal(arabicTableEdit.direction, 'rtl', `${locale}: Arabic table direction`);
    assert.equal(arabicTableEdit.alignment, 'right', `${locale}: explicit table alignment`);
    assert.equal(arabicTableEdit.source, '| Heading | عنوان |\n| :--- | ---: |\n| Text | نص معدل |',
      `${locale}: table edit changed Markdown alignment`);
    if (locale === 'ar') {
      const directions = await evaluate(window, `(() => {
        const input = document.querySelector('#searchInput');
        const previous = document.querySelector('#previousSearchMatch');
        document.querySelector('#searchButton').click();
        const name = document.querySelector('#fileName');
        name.textContent = 'report.md';
        const latinNameDirection = getComputedStyle(name).direction;
        name.textContent = '\\u0645\\u0644\\u0641.md';
        const arabicNameDirection = getComputedStyle(name).direction;
        const inputLeft = input.getBoundingClientRect().left;
        const previousLeft = previous.getBoundingClientRect().left;
        const openButtonLeft = document.querySelector('#openButton').getBoundingClientRect().left;
        const searchButtonLeft = document.querySelector('#searchButton').getBoundingClientRect().left;
        const searchPanelLeft = document.querySelector('#searchPanel').getBoundingClientRect().left;
        const editorWasHidden = document.querySelector('#editorWorkspace').hidden;
        if (editorWasHidden) document.querySelector('#editorToggle').click();
        const oldView = document.querySelector('#editorPanes').dataset.view;
        document.querySelector('.editor-views [data-view="split"]').click();
        const sourcePane = document.querySelector('#editorSourcePane').getBoundingClientRect();
        const visualPane = document.querySelector('.preview-pane').getBoundingClientRect();
        const sourcePaneLeft = sourcePane.left;
        const visualPaneLeft = visualPane.left;
        document.querySelector('.editor-views [data-view="' + oldView + '"]').click();
        const result = {
          panel: document.querySelector('#searchPanel').dir,
          settings: document.querySelector('#settingsPanel').dir,
          input: input.dir,
          placeholderAlignment: getComputedStyle(input).textAlign,
          inputLeft, previousLeft,
          openButtonLeft, searchButtonLeft, searchPanelLeft,
          documentDirection: getComputedStyle(document.querySelector('#markdownOutput')).direction,
          headerDirection: getComputedStyle(document.querySelector('.editor-header')).direction,
          statusDirection: getComputedStyle(document.querySelector('.editor-status')).direction,
          panesDirection: getComputedStyle(document.querySelector('#editorPanes')).direction,
          sourcePaneLeft, visualPaneLeft,
          headerWidth: document.querySelector('.editor-header').clientWidth,
          headerContentWidth: document.querySelector('.editor-header').scrollWidth,
          saveBounds: document.querySelector('#editorSaveActions').getBoundingClientRect().toJSON(),
          saveHidden: document.querySelector('#editorSaveActions').hidden,
          viewportWidth: innerWidth,
          sourceButtonLeft: document.querySelector('.editor-views [data-view="source"]').getBoundingClientRect().left,
          visualButtonLeft: document.querySelector('.editor-views [data-view="visual"]').getBoundingClientRect().left,
          fileNameDirection: document.querySelector('#fileName').dir,
          latinNameDirection, arabicNameDirection,
        };
        if (editorWasHidden) document.querySelector('#editorToggle').click();
        return result;
      })()`);
      assert.equal(directions.panel, 'rtl');
      assert.equal(directions.settings, 'rtl');
      assert.equal(directions.input, 'auto');
      assert.equal(directions.placeholderAlignment, 'right');
      assert.ok(directions.inputLeft > directions.previousLeft, 'Arabic search controls follow right-to-left order');
      assert.ok(directions.openButtonLeft > directions.searchButtonLeft, 'Arabic toolbar follows right-to-left order');
      assert.ok(directions.searchPanelLeft >= 0 && directions.searchPanelLeft < 2, 'Arabic search panel opens on the left');
      assert.equal(directions.documentDirection, 'ltr', 'Interface direction does not override document content');
      assert.equal(directions.headerDirection, 'rtl', 'Arabic editor controls use right-to-left order');
      assert.ok(directions.sourceButtonLeft > directions.visualButtonLeft, 'Arabic view buttons follow right-to-left order');
      assert.equal(directions.statusDirection, 'rtl', 'Arabic editor status uses right-to-left order');
      assert.equal(directions.panesDirection, 'ltr', 'Arabic controls do not change physical editor pane positions');
      assert.ok(directions.sourcePaneLeft < directions.visualPaneLeft, 'Arabic split view keeps Markdown left and visual right');
      assert.ok(directions.headerContentWidth <= directions.headerWidth + 1, 'Arabic editor header fits the compact window');
      assert.equal(directions.saveHidden, false, 'Arabic save controls are visible while editing');
      assert.ok(directions.saveBounds.left >= 0 && directions.saveBounds.right <= directions.viewportWidth,
        'Arabic save controls remain within the window');
      assert.equal(directions.fileNameDirection, 'auto', 'The document name determines its own direction');
      assert.equal(directions.latinNameDirection, 'ltr', 'Latin document names stay left to right in Arabic');
      assert.equal(directions.arabicNameDirection, 'rtl', 'Arabic document names use right-to-left direction');
      const newDialogDirection = await evaluate(window, `(() => {
        const dialog = document.querySelector('#newFileDialog');
        dialog.showModal();
        const actions = dialog.querySelector('.visual-edit-actions');
        const result = { language: dialog.lang, direction: getComputedStyle(dialog).direction,
          actionDirection: getComputedStyle(actions).direction,
          contentWidth: actions.scrollWidth, width: actions.clientWidth };
        dialog.close();
        return result;
      })()`);
      assert.deepEqual(newDialogDirection, { language: 'ar', direction: 'rtl', actionDirection: 'rtl',
        contentWidth: newDialogDirection.contentWidth, width: newDialogDirection.width },
      'Arabic new-document confirmation follows the interface language and direction');
      assert.ok(newDialogDirection.contentWidth <= newDialogDirection.width + 1,
        'Arabic new-document actions fit the compact dialog');
      await evaluate(window, `(() => {
        window.markdownVisionReader.showDocument('Original draft', 'draft.md');
        if (document.querySelector('#editorWorkspace').hidden) document.querySelector('#editorToggle').click();
        const source = document.querySelector('#markdownSource');
        source.value = 'Keep this draft';
        source.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#newFileButton').click();
      })()`);
      assert.equal(await evaluate(window, 'document.querySelector("#newFileDialog").open'), true,
        'Arabic new-document confirmation opens for unsaved edits');
      await evaluate(window, `document.querySelector('#newFileDialog button[value="cancel"]').click()`);
      await waitFor(window, `!document.querySelector('#newFileDialog').open`, 'closing Arabic new-document confirmation');
      assert.equal(await evaluate(window, `document.querySelector('#markdownSource').value`), 'Keep this draft');
      assert.equal(await evaluate(window, 'window.markdownVisionReader.hasUnsavedChanges()'), true);
      await evaluate(window, `document.querySelector('#editorToggle').click()`);
    }
    const version = JSON.stringify(installedVersion);
    const result = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('[Example](https://example.invalid)\\n', 'locale.md');
      document.querySelector('#editorToggle').click();
      document.querySelector('#editorPreview a').click();
      const dialog = document.querySelector('#visualEditDialog');
      const title = document.querySelector('#visualEditTitle').textContent;
      dialog.querySelector('[name=label]').value = '';
      dialog.querySelector('form').requestSubmit();
      return {
        open: dialog.open,
        lang: dialog.lang,
        dir: dialog.dir,
        title,
        expectedTitle: reader.interfaceText('Edit link'),
        error: document.querySelector('#visualEditError').textContent,
        expectedError: reader.interfaceText('Enter text without a closing bracket.'),
        userInputLanguage: dialog.querySelector('[name=label]').getAttribute('lang'),
        userInputDirection: dialog.querySelector('[name=label]').dir,
        version: document.querySelector('#installedVersion').textContent,
        expectedVersion: reader.interfaceText('Version {version}', { version: ${version} }),
        menu: window.__nativeMenuLabels,
        expectedMenu: reader.interfaceText('File'),
        expectedQuit: reader.interfaceText('Quit'),
      };
    })()`);
    assert.equal(result.open, true, locale);
    assert.equal(result.lang, locale);
    assert.equal(result.dir, locale === 'ar' ? 'rtl' : '');
    assert.equal(result.title, result.expectedTitle);
    assert.notEqual(result.title, 'Edit link');
    assert.equal(result.error, result.expectedError);
    assert.notEqual(result.error, 'Enter text without a closing bracket.');
    assert.equal(result.userInputLanguage, '', `${locale}: document text inherited the interface language`);
    assert.equal(result.userInputDirection, 'auto', `${locale}: document input direction is fixed`);
    assert.equal(result.version, result.expectedVersion);
    assert.equal(result.menu['file-menu'], result.expectedMenu);
    assert.equal(result.menu['app-quit'], result.expectedQuit);
    const nativeError = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      const path = 'C:\\\\Recovery folder\\\\draft {final}.md';
      return {
        localized: reader.localizedNativeError(new Error('The update process failed.')),
        expected: reader.interfaceText('The update process failed.'),
        unknown: reader.localizedNativeError('An unrecognized native error'),
        recovery: reader.localizedNativeError('Windows could not restore the original file during the save. The original is at ' + path),
        expectedRecovery: reader.interfaceText('Windows could not restore the original file during the save. The original is at {path}.', { path }),
        path,
      };
    })()`);
    assert.equal(nativeError.localized, nativeError.expected);
    assert.notEqual(nativeError.localized, 'The update process failed.');
    assert.equal(nativeError.unknown, 'An unrecognized native error');
    assert.equal(nativeError.recovery, nativeError.expectedRecovery);
    assert.ok(nativeError.recovery.includes(nativeError.path), 'recovery path is preserved exactly');
    const fallbackOpen = await evaluate(window, `(async () => {
      const previousReport = window.desktop.reportOpenError;
      const dialog = document.querySelector('#openErrorDialog');
      const readDialog = () => ({ open: dialog.open, lang: dialog.lang, dir: dialog.dir,
        focused: document.activeElement?.id,
        title: document.querySelector('#openErrorTitle').textContent,
        message: document.querySelector('#openErrorMessage').textContent,
        detailLanguage: document.querySelector('#openErrorMessage bdi')?.lang,
        close: document.querySelector('#openErrorClose').textContent });
      try {
        delete window.desktop.reportOpenError;
        await reportDocumentOpenError('Markdown Vision could not read this file.');
        const noReporter = readDialog();
        document.querySelector('#openErrorClose').click();
        const dismissed = !dialog.open;
        window.desktop.reportOpenError = async () => { throw new Error('Dialog unavailable'); };
        await reportDocumentOpenError('Markdown Vision could not read this file.');
        return { noReporter, dismissed, failedReporter: readDialog(), expected: {
          open: true, lang: counterLocale, dir: counterLocale === 'ar' ? 'rtl' : '',
          focused: 'openErrorClose',
          title: window.markdownVisionReader.interfaceText('Could not open document'),
          detailLanguage: counterLocale,
          close: window.markdownVisionReader.interfaceText('Close'),
          message: window.markdownVisionReader.interfaceText(
            'The document could not be opened. Your current changes are still available. {message}',
            { message: window.markdownVisionReader.interfaceText('Markdown Vision could not read this file.') }) } };
      } finally { window.desktop.reportOpenError = previousReport; if (dialog.open) dialog.close(); }
    })()`);
    assert.deepEqual(fallbackOpen.noReporter, fallbackOpen.expected, `${locale}: missing localized fallback open error`);
    assert.equal(fallbackOpen.dismissed, true, `${locale}: close button did not dismiss the error dialog`);
    assert.deepEqual(fallbackOpen.failedReporter, fallbackOpen.expected, `${locale}: failed native dialog did not fall back`);
    if (locale === 'ar') {
      const incompleteRecovery = await evaluate(window, `(async () => {
        const previous = window.desktop.reportOpenError;
        const dialog = document.querySelector('#openErrorDialog');
        try {
          delete window.desktop.reportOpenError;
          await reportDocumentOpenError('Windows could not restore the original file during the save. The original is at ');
          const detail = document.querySelector('#openErrorMessage bdi');
          return { text: detail.textContent, language: detail.getAttribute('lang') };
        } finally { window.desktop.reportOpenError = previous; if (dialog.open) dialog.close(); }
      })()`);
      assert.equal(incompleteRecovery.language, '', 'An incomplete untranslated system detail has no forced language');
      assert.ok(incompleteRecovery.text.startsWith('Windows could not restore'), 'The incomplete detail remains available');
    }
    await evaluate(window, 'document.querySelector("#visualEditDialog").close(); document.querySelector(".about-menu").open = true');
    await waitFor(window, '!document.querySelector("#retryUpdateCheck").hidden', `${locale} offline update status`);
    const updateError = await evaluate(window, 'document.querySelector("#latestVersion").textContent');
    assert.doesNotMatch(updateError, /Unable to check for updates/);
    const updateErrors = await evaluate(window, `(async () => {
      const previousFetch = window.fetch;
      const previousInstall = window.desktop.installUpdate;
      const previousPlatform = window.desktop.getPlatformInfo;
      const previousArchitecture = window.desktop.updateArchitecture;
      try {
        delete window.desktop.installUpdate;
        window.fetch = async () => ({ ok: true, json: async () => [] });
        window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'unknown' });
        await checkForUpdates();
        const results = [document.querySelector('#latestVersion').textContent];
        window.desktop.getPlatformInfo = async () => ({ platform: 'unknown' });
        await checkForUpdates();
        results.push(document.querySelector('#latestVersion').textContent);
        window.desktop.installUpdate = async () => {};
        window.desktop.updateArchitecture = async () => 'x64';
        window.fetch = async () => ({ ok: true, json: async () => ({ tag_name: 'v999.0.0', assets: [] }) });
        await checkForUpdates();
        results.push(document.querySelector('#latestVersion').textContent);
        return { actual: results, expected: ['Unsupported architecture', 'Unsupported platform',
          'Installer verification is unavailable'].map(text => window.markdownVisionReader.interfaceText(text)) };
      } finally {
        window.fetch = previousFetch;
        window.desktop.installUpdate = previousInstall;
        window.desktop.getPlatformInfo = previousPlatform;
        window.desktop.updateArchitecture = previousArchitecture;
      }
    })()`);
    assert.deepEqual(updateErrors.actual, updateErrors.expected, `${locale}: specific update errors`);
    assert.notEqual(updateErrors.actual[0], 'Unsupported architecture', `${locale}: untranslated architecture error`);
    assert.notEqual(updateErrors.actual[1], 'Unsupported platform', `${locale}: untranslated platform error`);
    assert.notEqual(updateErrors.actual[2], 'Installer verification is unavailable', `${locale}: untranslated verification error`);
  }
  window.setContentSize(320, 500);
  const locales = ['ar', 'zh-hans', 'zh-hant', 'cs', 'nl', 'fr', 'de', 'hi', 'id', 'it', 'ja',
    'ko', 'pl', 'pt-br', 'ru', 'es', 'sv', 'th', 'tr', 'uk', 'vi'];
  for (const locale of locales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    if (localeScreenshotDirectory) {
      window.setContentSize(480, 700);
      await waitFor(window, 'innerWidth === 480', `${locale}: screenshot viewport`);
      await evaluate(window, `document.querySelector('#settingsButton').click()`);
      await waitFor(window, '!document.querySelector("#settingsPanel").hidden', `${locale}: screenshot settings`);
      const screenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-settings.png`), screenshot.toPNG());
      await evaluate(window, `document.querySelector('#closeSettings').click()`);
      await waitFor(window, 'document.querySelector("#settingsPanel").hidden', `${locale}: close screenshot settings`);
      await evaluate(window, `(() => {
        window.markdownVisionReader.showDocument('# Search preview\\n\\nLocalized search controls.', 'search-preview.md');
        document.querySelector('#searchButton').click();
      })()`);
      await waitFor(window, `!document.querySelector('#searchPanel').hidden &&
        document.querySelector('#searchInput').value === ''`, `${locale}: screenshot search`);
      await wait(180);
      const searchScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-search.png`), searchScreenshot.toPNG());
      await evaluate(window, `document.querySelector('#closeSearch').click()`);
      window.setContentSize(1000, 750);
      await waitFor(window, 'innerWidth === 1000', `${locale}: editor screenshot viewport`);
      await evaluate(window, `document.querySelector('#editorToggle').click()`);
      await waitFor(window, '!document.querySelector("#editorWorkspace").hidden', `${locale}: screenshot editor`);
      await wait(180);
      const editorScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-editor.png`), editorScreenshot.toPNG());
      await evaluate(window, `document.querySelector('.about-menu').open = true`);
      await waitFor(window, 'document.querySelector(".about-menu").open', `${locale}: screenshot About`);
      await wait(180);
      const aboutScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-about.png`), aboutScreenshot.toPNG());
      await evaluate(window, `document.querySelector('.about-menu').open = false; document.querySelector('#newFileDialog').showModal()`);
      await waitFor(window, 'document.querySelector("#newFileDialog").open', `${locale}: screenshot new-file dialog`);
      await wait(120);
      const newFileScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-new-file.png`), newFileScreenshot.toPNG());
      await evaluate(window, `document.querySelector('#newFileDialog').close()`);
      await evaluate(window, `document.querySelector('#editorToggle').click()`);
      await waitFor(window, 'document.querySelector("#editorWorkspace").hidden', `${locale}: close screenshot editor`);
      await evaluate(window, `(() => {
        const locale = ${JSON.stringify(locale)};
        const language = new Intl.DisplayNames([locale], { type: "language" }).of(locale);
        const content = ['# ' + language, '', language + ' 0123456789', '', '~~~text', language, '~~~']
          .join(String.fromCharCode(10));
        window.markdownVisionReader.showDocument(content, locale + '-glyph-review.md');
      })()`);
      await waitFor(window, '!document.querySelector("#readerShell").hidden', `${locale}: glyph fallback reader`);
      await wait(180);
      const glyphReaderScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-glyph-reader.png`), glyphReaderScreenshot.toPNG());
      await evaluate(window, `document.querySelector('#editorToggle').click()`);
      await waitFor(window, '!document.querySelector("#editorWorkspace").hidden', `${locale}: glyph fallback editor`);
      await wait(180);
      const glyphEditorScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-glyph-editor.png`), glyphEditorScreenshot.toPNG());
      await evaluate(window, `document.querySelector('#editorToggle').click()`);
      await waitFor(window, 'document.querySelector("#editorWorkspace").hidden', `${locale}: close glyph editor`);
      await evaluate(window, `(() => {
        window.markdownVisionReader.showDocument('[Localized link](https://example.invalid)', 'dialog-preview.md');
        document.querySelector('#editorToggle').click();
      })()`);
      await waitFor(window, '!document.querySelector("#editorWorkspace").hidden', `${locale}: visual-dialog editor`);
      await evaluate(window, `document.querySelector('#editorPreview a').click()`);
      await waitFor(window, 'document.querySelector("#visualEditDialog").open', `${locale}: visual link dialog`);
      await wait(180);
      const visualDialogScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-visual-edit-dialog.png`), visualDialogScreenshot.toPNG());
      await evaluate(window, `document.querySelector('#visualEditDialog').close(); document.querySelector('#editorToggle').click()`);
      await waitFor(window, 'document.querySelector("#editorWorkspace").hidden', `${locale}: close visual-dialog editor`);
      window.setContentSize(320, 500);
      await waitFor(window, 'innerWidth === 320', `${locale}: restore narrow viewport`);
    }
    if (locale === 'tr') {
      const turkishSearch = await evaluate(window, `(() => {
        const reader = window.markdownVisionReader;
        const text = 'I ı İ i I\\u0307';
        reader.showDocument(text, 'turkish.md');
        document.querySelector('#searchButton').click();
        const input = document.querySelector('#searchInput');
        const find = query => {
          input.value = query;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return [...document.querySelectorAll('#markdownOutput mark.search-highlight')].map(mark => mark.textContent);
        };
        const dotted = find('i');
        const dotless = find('ı');
        document.querySelector('#closeSearch').click();
        document.querySelector('#editorToggle').click();
        document.querySelector('.editor-views [data-view="source"]').click();
        const editorDotted = window.markdownVisionEditorSearch.find('i', false).count;
        const editorDotless = window.markdownVisionEditorSearch.find('ı', false).count;
        document.querySelector('.editor-views [data-view="visual"]').click();
        document.querySelector('#editorToggle').click();
        return { dotted, dotless, editorDotted, editorDotless };
      })()`);
      assert.deepEqual(turkishSearch, { dotted: ['İ', 'i', 'I\u0307'], dotless: ['I', 'ı'], editorDotted: 3, editorDotless: 2 },
        'Turkish dotted and dotless I match according to the selected interface language');
    }
    const readError = await evaluate(window, `window.markdownVisionReader.localizedNativeError('Markdown Vision could not read this file.')`);
    assert.notEqual(readError, 'Markdown Vision could not read this file.', `${locale}: document read error was not translated`);
    const managedMethodError = await evaluate(window, `(() => {
      const error = 'Unknown native method: test.operation';
      return { known: isKnownNativeError(error),
        actual: localizedNativeError(error),
        expected: window.markdownVisionReader.interfaceText('Unknown native method: {method}', { method: 'test.operation' }) };
    })()`);
    assert.equal(managedMethodError.known, true, `${locale}: managed Windows bridge error is recognized`);
    assert.equal(managedMethodError.actual, managedMethodError.expected,
      `${locale}: managed Windows bridge error and method name are localized`);
    const errorLayout = await evaluate(window, `(async () => {
      const previousReport = window.desktop.reportOpenError;
      const dialog = document.querySelector('#openErrorDialog');
      try {
        delete window.desktop.reportOpenError;
        await reportDocumentOpenError('C:\\\\' + 'longfilename'.repeat(30) + '.md');
        const close = document.querySelector('#openErrorClose');
        close.focus();
        const box = dialog.getBoundingClientRect();
        const closeBox = close.getBoundingClientRect();
        return { left: box.left, right: box.right, width: innerWidth,
          scroll: dialog.scrollWidth, client: dialog.clientWidth,
          closeTop: closeBox.top, closeBottom: closeBox.bottom, viewportHeight: innerHeight,
          detailLanguage: document.querySelector('#openErrorMessage bdi')?.getAttribute('lang') };
      } finally { window.desktop.reportOpenError = previousReport; if (dialog.open) dialog.close(); }
    })()`);
    assert.ok(errorLayout.left >= 0 && errorLayout.right <= errorLayout.width, `${locale}: open error dialog exceeds viewport`);
    assert.ok(errorLayout.scroll <= errorLayout.client + 1, `${locale}: open error text overflows`);
    assert.ok(errorLayout.closeTop >= 0 && errorLayout.closeBottom <= errorLayout.viewportHeight,
      `${locale}: focused close button is outside the viewport`);
    assert.equal(errorLayout.detailLanguage, '', `${locale}: system open error inherited the interface language`);
    const displayedCounts = await evaluate(window, `[0, 1, 2, 5, 21].map(count => ({
      number: new Intl.NumberFormat(counterLocale).format(count),
      search: counterText('search', { count }), words: counterText('words', { count })
    }))`);
    for (const count of displayedCounts) {
      for (const text of [count.search, count.words]) {
        assert.ok(text.includes(count.number), `${locale}: count is not formatted for the locale`);
        assert.doesNotMatch(text, /\{count\}/, `${locale}: count placeholder was not replaced`);
      }
    }
    const footnote = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('Text[^1] and again[^1].\\n\\n[^1]: Note', 'footnote.md');
      const backs = [...document.querySelectorAll('#markdownOutput .footnote-backref')];
      return { links: backs.map(back => ({ label: back.getAttribute('aria-label'), lang: back.getAttribute('lang'),
        href: back.getAttribute('href'), target: !!document.getElementById(back.getAttribute('href').slice(1)) })),
        expected: window.markdownVisionReader.interfaceText('Back to footnote reference') };
    })()`);
    assert.equal(footnote.links.length, 2, `${locale}: footnote return links`);
    assert.equal(new Set(footnote.links.map(link => link.href)).size, 2, `${locale}: distinct footnote destinations`);
    for (const link of footnote.links) {
      assert.equal(link.label, footnote.expected, `${locale}: footnote return label`);
      assert.notEqual(link.label, 'Back to footnote reference', `${locale}: untranslated footnote return label`);
      assert.equal(link.lang, locale, `${locale}: footnote label language`);
      assert.match(link.href, /^#fnref/);
      assert.ok(link.target, `${locale}: footnote destination is missing`);
    }
    const footnoteEditor = await evaluate(window, `(() => {
      document.querySelector('#editorToggle').click();
      const button = document.querySelector('#editorPreview [data-visual-edit="footnote-text"]');
      const label = button?.textContent;
      button?.click();
      const dialog = document.querySelector('#visualEditDialog');
      const result = { label, expectedLabel: window.markdownVisionReader.interfaceText('Edit note'),
        open: dialog.open, title: document.querySelector('#visualEditTitle').textContent,
        expectedTitle: window.markdownVisionReader.interfaceText('Edit footnote'),
        field: dialog.querySelector('[name="text"]')?.parentElement.textContent,
        dialogLanguage: dialog.lang, dialogDirection: getComputedStyle(dialog).direction,
        inputLanguage: dialog.querySelector('[name="text"]')?.getAttribute('lang'),
        inputDirection: dialog.querySelector('[name="text"]')?.getAttribute('dir'),
        expectedField: window.markdownVisionReader.interfaceText('Note text') };
      if (dialog.open) {
        dialog.querySelector('[name="text"]').value = '';
        dialog.querySelector('form').requestSubmit();
        result.error = document.querySelector('#visualEditError').textContent;
        result.expectedError = window.markdownVisionReader.interfaceText('Enter the note text on one line.');
        result.dialogWidth = dialog.clientWidth;
        result.dialogContent = dialog.scrollWidth;
        dialog.querySelector('[name="text"]').value = 'Updated note';
        dialog.querySelector('form').requestSubmit();
        result.savedSource = document.querySelector('#markdownSource').value;
      }
      if (dialog.open) dialog.close();
      document.querySelector('#editorToggle').click();
      return result;
    })()`);
    assert.equal(footnoteEditor.open, true, `${locale}: footnote editor did not open`);
    assert.equal(footnoteEditor.label, footnoteEditor.expectedLabel, `${locale}: footnote edit control`);
    assert.equal(footnoteEditor.title, footnoteEditor.expectedTitle, `${locale}: footnote editor title`);
    assert.equal(footnoteEditor.field, footnoteEditor.expectedField, `${locale}: footnote editor field`);
    assert.equal(footnoteEditor.dialogLanguage, locale, `${locale}: footnote dialog language`);
    assert.equal(footnoteEditor.dialogDirection, locale === 'ar' ? 'rtl' : 'ltr', `${locale}: footnote dialog direction`);
    assert.equal(footnoteEditor.inputLanguage, '', `${locale}: document text inherited the interface language`);
    assert.equal(footnoteEditor.inputDirection, 'auto', `${locale}: document text direction is not automatic`);
    assert.equal(footnoteEditor.error, footnoteEditor.expectedError, `${locale}: footnote validation message`);
    assert.match(footnoteEditor.savedSource, /\[\^1\]: Updated note/,
      `${locale}: footnote edit locates and updates its unique definition`);
    assert.ok(footnoteEditor.dialogContent <= footnoteEditor.dialogWidth + 1,
      `${locale}: translated validation message overflows the dialog`);
    const editorOperations = await evaluate(window, `(() => { try {
      const reader = window.markdownVisionReader;
      const original = '- [ ] \\n- [ ] Second item\\n';
      reader.showDocument(original, 'operations.md');
      document.querySelector('#editorToggle').click();
      const listItem = document.querySelector('#editorPreview [data-visual-edit="list-item"]');
      const listOptions = document.querySelector('#editorPreview [data-visual-edit="list-structure"]');
      const actionLabels = [
        { actual: listItem.textContent, language: listItem.lang, expected: reader.interfaceText('Edit item') },
        { actual: listOptions.textContent, language: listOptions.lang, expected: reader.interfaceText('List options') },
      ];
      listItem.click();
      const dialog = document.querySelector('#visualEditDialog');
      const update = dialog.querySelector('select[name="operation"] option[value="save"]').textContent;
      const bounds = dialog.getBoundingClientRect();
      const updateSelect = dialog.querySelector('select[name="operation"]');
      const selectBounds = updateSelect.getBoundingClientRect();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      context.font = getComputedStyle(updateSelect).font;
      const layout = { left: bounds.left, right: bounds.right, width: innerWidth,
        scroll: dialog.scrollWidth, client: dialog.clientWidth,
        selectLeft: selectBounds.left, selectRight: selectBounds.right,
        textWidth: context.measureText(update).width, availableTextWidth: selectBounds.width - 35 };
      dialog.querySelector('[name="text"]').value = 'Updated task';
      dialog.querySelector('form').requestSubmit();
      const updated = document.querySelector('#markdownSource').value;
      document.querySelector('#editorPreview [data-visual-edit="list-structure"][data-index="1"]').click();
      const keep = dialog.querySelector('select[name="operation"] option[value="save"]').textContent;
      layout.keepTextWidth = context.measureText(keep).width;
      const structureSelect = dialog.querySelector('select[name="operation"]');
      const fullSelection = dialog.querySelector('.visual-edit-full-selection');
      layout.operationTextWidths = [...structureSelect.options].map(option => {
        structureSelect.value = option.value;
        structureSelect.dispatchEvent(new Event('change', { bubbles: true }));
        return { text: option.textContent, width: context.measureText(option.textContent).width,
          fullText: fullSelection.textContent, visible: !fullSelection.hidden,
          fullWidth: fullSelection.clientWidth, fullScrollWidth: fullSelection.scrollWidth,
          hiddenFromAccessibility: fullSelection.getAttribute('aria-hidden') };
      });
      structureSelect.value = 'save';
      structureSelect.dispatchEvent(new Event('change', { bubbles: true }));
      dialog.querySelector('form').requestSubmit();
      const unchanged = document.querySelector('#markdownSource').value;
      document.querySelector('#editorToggle').click();
      return { update, keep, updated, unchanged, original, layout, actionLabels,
        expectedUpdate: reader.interfaceText('Update text'), expectedKeep: reader.interfaceText('Keep unchanged') };
      } catch (error) { return { error: String(error.stack || error) }; }
    })()`);
    assert.ok(!editorOperations.error, `${locale}: ${editorOperations.error}`);
    for (const label of editorOperations.actionLabels) {
      assert.equal(label.actual, label.expected, `${locale}: list action label`);
      assert.equal(label.language, locale, `${locale}: list action language`);
    }
    assert.equal(editorOperations.update, editorOperations.expectedUpdate, `${locale}: update text operation`);
    assert.equal(editorOperations.keep, editorOperations.expectedKeep, `${locale}: keep unchanged operation`);
    if (repairedLabels[locale]) {
      assert.equal(editorOperations.update, repairedLabels[locale][1], `${locale}: corrupted update label`);
      assert.equal(editorOperations.keep, repairedLabels[locale][2], `${locale}: corrupted keep label`);
    }
    assert.equal(editorOperations.updated, editorOperations.original.replace('- [ ] ', '- [ ] Updated task'),
      `${locale}: update text did not apply the edit`);
    assert.equal(editorOperations.unchanged, editorOperations.updated, `${locale}: keep unchanged modified the document`);
    assert.ok(editorOperations.layout.left >= 0 && editorOperations.layout.right <= editorOperations.layout.width &&
      editorOperations.layout.scroll <= editorOperations.layout.client + 1 &&
      editorOperations.layout.selectLeft >= editorOperations.layout.left &&
      editorOperations.layout.selectRight <= editorOperations.layout.right, `${locale}: editor operation dialog overflows`);
    assert.ok(editorOperations.layout.textWidth <= editorOperations.layout.availableTextWidth,
      `${locale}: update operation text does not fit in the selector`);
    assert.ok(editorOperations.layout.keepTextWidth <= editorOperations.layout.availableTextWidth,
      `${locale}: keep operation text does not fit in the selector`);
    for (const option of editorOperations.layout.operationTextWidths) {
      if (option.width > editorOperations.layout.availableTextWidth) {
        assert.equal(option.visible, true, `${locale}: truncated list operation has no full label`);
        assert.equal(option.fullText, option.text, `${locale}: full list operation label differs`);
        assert.ok(option.fullScrollWidth <= option.fullWidth + 1, `${locale}: expanded list operation overflows`);
        assert.equal(option.hiddenFromAccessibility, 'true', `${locale}: duplicated list operation is announced twice`);
      }
    }
    if (locale === 'cs') {
      const resizeState = await evaluate(window, `(async () => {
        const reader = window.markdownVisionReader;
        reader.showDocument('- [ ] First\\n- [ ] Second\\n', 'resize.md');
        document.querySelector('#editorToggle').click();
        document.querySelector('#editorPreview [data-visual-edit="list-structure"][data-index="1"]').click();
        const dialog = document.querySelector('#visualEditDialog');
        const select = dialog.querySelector('select[name="operation"]');
        const full = dialog.querySelector('.visual-edit-full-selection');
        select.value = 'indent';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        select.style.width = '80px';
        await frame();
        const narrow = { visible: !full.hidden, text: full.textContent };
        select.style.width = '600px';
        await frame();
        const wide = { visible: !full.hidden };
        select.style.width = '80px';
        await frame();
        const narrowAgain = { visible: !full.hidden, text: full.textContent };
        dialog.close();
        document.querySelector('#editorToggle').click();
        return { narrow, wide, narrowAgain, expected: reader.interfaceText('Indent under previous item') };
      })()`);
      assert.deepEqual(resizeState.narrow, { visible: true, text: resizeState.expected }, 'long list action at narrow width');
      assert.equal(resizeState.wide.visible, false, 'full list action is hidden when the selector is wide enough');
      assert.deepEqual(resizeState.narrowAgain, { visible: true, text: resizeState.expected }, 'long list action after narrowing');
      const fallbackResize = await evaluate(window, `(() => {
        const original = window.ResizeObserver;
        window.ResizeObserver = undefined;
        try {
          window.markdownVisionReader.showDocument('- [ ] First\\n- [ ] Second\\n', 'fallback-resize.md');
          document.querySelector('#editorToggle').click();
          document.querySelector('#editorPreview [data-visual-edit="list-structure"][data-index="1"]').click();
          const dialog = document.querySelector('#visualEditDialog');
          const select = dialog.querySelector('select[name="operation"]');
          const full = dialog.querySelector('.visual-edit-full-selection');
          select.value = 'indent';
          select.style.width = '80px';
          window.dispatchEvent(new Event('resize'));
          const narrow = !full.hidden;
          select.style.width = '600px';
          window.dispatchEvent(new Event('resize'));
          const wide = !full.hidden;
          dialog.close();
          document.querySelector('#editorToggle').click();
          return { narrow, wide };
        } finally { window.ResizeObserver = original; }
      })()`);
      assert.deepEqual(fallbackResize, { narrow: true, wide: false }, 'list action resize fallback');
    }
    const tableActions = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('| Header |\\n| --- |\\n| Value |\\n', 'table.md');
      document.querySelector('#editorToggle').click();
      const button = document.querySelector('#editorPreview [data-visual-edit="table-options"]');
      const label = button.textContent;
      const language = button.lang;
      button.click();
      const dialog = document.querySelector('#visualEditDialog');
      const options = ['add-row', 'add-column'].map(value => dialog.querySelector('option[value="' + value + '"]').textContent);
      const select = dialog.querySelector('select[name="operation"]');
      const context = document.createElement('canvas').getContext('2d');
      context.font = getComputedStyle(select).font;
      const optionWidths = options.map(text => context.measureText(text).width);
      const availableWidth = select.getBoundingClientRect().width - 35;
      dialog.close();
      document.querySelector('#editorToggle').click();
      return { label, language, options, optionWidths, availableWidth, expectedLabel: reader.interfaceText('Table options'),
        expectedOptions: ['Add row below', 'Add column after'].map(text => reader.interfaceText(text)) };
    })()`);
    assert.equal(tableActions.label, tableActions.expectedLabel, `${locale}: table action label`);
    assert.equal(tableActions.language, locale, `${locale}: table action language`);
    assert.deepEqual(tableActions.options, tableActions.expectedOptions, `${locale}: table operation labels`);
    assert.ok(tableActions.optionWidths.every(width => width <= tableActions.availableWidth),
      `${locale}: a table operation label does not fit in the selector`);
    await evaluate(window, `(() => {
      window.__copyClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      window.__copyExecCommand = document.execCommand;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { window.__localizedCopied = value; } } });
      window.markdownVisionReader.showDocument('\`\`\`\\ncode\\n\`\`\`', 'copy.md');
      document.querySelector('#markdownOutput .code-copy-button').click();
    })()`);
    await waitFor(window, `document.querySelector('#codeCopyStatus')?.textContent === window.markdownVisionReader.interfaceText('Code copied')`,
      `${locale}: translated copy success`);
    const copyLabel = await evaluate(window, `({ label: document.querySelector('#markdownOutput .code-copy-button').getAttribute('aria-label'),
      expected: window.markdownVisionReader.interfaceText('Copy code'), copied: window.__localizedCopied,
      statusLanguage: document.querySelector('#codeCopyStatus').lang, statusDirection: document.querySelector('#codeCopyStatus').dir })`);
    assert.equal(copyLabel.label, copyLabel.expected, `${locale}: copy button label`);
    assert.equal(copyLabel.copied, 'code', `${locale}: copying changed code text`);
    assert.equal(copyLabel.statusLanguage, locale, `${locale}: copy feedback language`);
    assert.equal(copyLabel.statusDirection, locale === 'ar' ? 'rtl' : '', `${locale}: copy feedback direction`);
    await evaluate(window, `(() => {
      navigator.clipboard.writeText = async () => { throw new Error('fixture'); };
      document.execCommand = () => false;
      document.querySelector('#markdownOutput .code-copy-button').click();
    })()`);
    await waitFor(window, `document.querySelector('#codeCopyStatus')?.textContent === window.markdownVisionReader.interfaceText('Could not copy code')`,
      `${locale}: translated copy failure`);
    const copyStatusLayout = await evaluate(window, `(() => {
      const status = document.querySelector('#codeCopyStatus');
      const bounds = status.getBoundingClientRect();
      return { left: bounds.left, right: bounds.right, viewport: innerWidth,
        contentWidth: status.scrollWidth, width: status.clientWidth };
    })()`);
    assert.ok(copyStatusLayout.left >= 0 && copyStatusLayout.right <= copyStatusLayout.viewport &&
      copyStatusLayout.contentWidth <= copyStatusLayout.width, `${locale}: copy feedback overflows the window`);
    await evaluate(window, `(() => {
      if (window.__copyClipboardDescriptor) Object.defineProperty(navigator, 'clipboard', window.__copyClipboardDescriptor);
      else delete navigator.clipboard;
      document.execCommand = window.__copyExecCommand;
    })()`);
    const recoveryPaths = await evaluate(window, `(() => {
      const prefix = 'Windows could not restore the original file during the save. The original is at ';
      return ['C:\\\\Users\\\\Mark\\\\draft {version} Alt+Enter.md', 'C:\\\\ملفات\\\\draft ١.md', 'C:\\\\100%\\\\file.md']
        .map(path => ({ path, message: window.markdownVisionReader.localizedNativeError(prefix + path) }));
    })()`);
    for (const item of recoveryPaths) {
      assert.ok(item.message.includes(item.path), `${locale}: recovery path changed`);
      if (locale === 'ar') assert.ok(item.message.includes(`\u2068${item.path}\u2069`), 'Arabic recovery path is not isolated');
    }
    const menuLabels = await evaluate(window, `(() => {
      const sources = { 'file-menu': 'File', 'file-new': 'New', 'file-open': 'Open…',
        'file-save': 'Save', 'file-save-as': 'Save As…', 'file-print': 'Print…',
        'file-close': 'Close', 'app-menu': 'Markdown Vision', 'help-menu': 'Help',
        'app-about': 'About Markdown Vision', 'app-quit': 'Quit' };
      return { actual: window.__nativeMenuLabels,
        expected: Object.fromEntries(Object.entries(sources).map(([id, text]) => [id, window.markdownVisionReader.interfaceText(text)])) };
    })()`);
    assert.deepEqual(menuLabels.actual, menuLabels.expected, `${locale}: native menu labels`);
    const insertedLink = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('', 'link.md');
      document.querySelector('#editorToggle').click();
      document.querySelector('.editor-views [data-view="source"]').click();
      const source = document.querySelector('#markdownSource');
      source.focus();
      source.value = 'read the docs';
      source.setSelectionRange(0, source.value.length);
      document.querySelector('#editorTools [data-command="link"]').click();
      const dialog = document.querySelector('#visualEditDialog');
      const label = dialog.querySelector('input[name="label"]');
      const url = dialog.querySelector('input[name="url"]');
      const prefilled = label.value;
      url.value = 'https://example.invalid';
      dialog.querySelector('button[type="submit"]').click();
      return { value: source.value, selected: source.value.slice(source.selectionStart, source.selectionEnd), prefilled,
        title: dialog.querySelector('#visualEditTitle').textContent,
        expectedTitle: window.markdownVisionReader.interfaceText('Link'), expected: 'read the docs' };
    })()`);
    assert.equal(insertedLink.value, `[${insertedLink.expected}](https://example.invalid)`, `${locale}: inserted link`);
    assert.equal(insertedLink.selected, insertedLink.expected, `${locale}: inserted link text selection`);
    assert.equal(insertedLink.prefilled, insertedLink.expected, `${locale}: selected link text prefilled`);
    assert.equal(insertedLink.title, insertedLink.expectedTitle, `${locale}: link dialog title`);
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const localizedControls = await evaluate(window, `({
      search: document.querySelector('#searchInput').placeholder,
      searchLabel: document.querySelector('#searchInput').getAttribute('aria-label'),
      settings: document.querySelector('#settingsPanel .settings-heading strong').textContent,
      open: document.querySelector('#openButton').getAttribute('aria-label'),
      editorStatusLanguage: document.querySelector('.editor-status').lang,
      saveStatusLanguage: document.querySelector('#editorDirty').lang,
      documentLanguage: document.querySelector('#editorPreview').getAttribute('lang'),
      selectedLocale: counterLocale,
      expectedSearch: previewMessages[${JSON.stringify(locale)}].searchText,
      expectedZero: counterText('search', { count: 0 }),
    })`);
    assert.equal(localizedControls.selectedLocale, locale, `${locale}: selected interface language`);
    assert.equal(localizedControls.editorStatusLanguage, locale, `${locale}: editor status language`);
    assert.equal(localizedControls.saveStatusLanguage, locale, `${locale}: save status language`);
    assert.equal(localizedControls.documentLanguage, '', `${locale}: document language must not be forced`);
    assert.equal(localizedControls.search, localizedControls.expectedSearch, `${locale}: search placeholder language`);
    const documentNames = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('');
      const suggested = reader.getDocument().name;
      const title = document.title;
      document.querySelector('#editorToggle').click();
      document.querySelector('#newFileButton').click();
      const newFile = reader.getDocument().name;
      document.querySelector('#editorToggle').click();
      reader.showDocument('existing', 'Untitled.md', 'existing-document');
      return { suggested, title, newFile, existing: reader.getDocument().name, expected: reader.interfaceText('Untitled.md') };
    })()`);
    assert.equal(documentNames.suggested, documentNames.expected, `${locale}: new document name`);
    assert.equal(documentNames.title, documentNames.expected, `${locale}: new document window title`);
    assert.equal(documentNames.newFile, documentNames.expected, `${locale}: new file action name`);
    assert.equal(documentNames.existing, 'Untitled.md', `${locale}: existing document name changed`);
    assert.ok(documentNames.suggested.endsWith('.md'), `${locale}: suggested filename has no Markdown extension`);
    const untranslatedAttributes = await evaluate(window, `Array.from(document.querySelectorAll('[title], [aria-label], [aria-description], [placeholder]'))
      .flatMap(element => ['title', 'aria-label', 'aria-description', 'placeholder']
        .filter(attribute => element.hasAttribute(attribute) && element.getAttribute(attribute)
          && interfaceText(element.getAttribute(attribute)) !== element.getAttribute(attribute))
        .map(attribute => [element.id || element.tagName, attribute, element.getAttribute(attribute)]))`);
    assert.deepEqual(untranslatedAttributes, [], `${locale}: interface attributes contain known untranslated text`);
    const untranslatedText = await evaluate(window, `Array.from(document.querySelectorAll(
      '.topbar *, .editor-header *, #newFileDialog *, #visualEditDialog *'))
      .filter(element => !element.children.length && element.textContent.trim()
        && interfaceText(element.textContent.trim()) !== element.textContent.trim())
      .map(element => [element.id || element.tagName, element.textContent.trim()])`);
    assert.deepEqual(untranslatedText, [], `${locale}: interface contains known untranslated text`);
    assert.notEqual(localizedControls.search, 'Search text', `${locale}: search placeholder is English`);
    assert.equal(localizedControls.searchLabel, localizedControls.search, `${locale}: search accessible name differs`);
    assert.notEqual(localizedControls.settings, 'Settings', `${locale}: settings heading is English`);
    assert.notEqual(localizedControls.open, 'Open Markdown file', `${locale}: open accessible name is English`);
    const staticLabels = await evaluate(window, `(() => {
      const labels = {
        '#newFileButton': 'New Markdown file', '#openButton': 'Open Markdown file',
        '#printButton': 'Print document', '.about-menu summary': 'About Markdown Vision',
        '#editorWorkspace': 'Markdown editor', '.editor-views': 'Editor view',
        '#editorSourcePane': 'Markdown source', '#editorPreview': 'Visual editor',
        '#visualRestriction': 'Visual editing restriction'
      };
      return Object.entries(labels).map(([selector, source]) => ({ selector,
        actual: document.querySelector(selector).getAttribute('aria-label'),
        expected: window.markdownVisionReader.interfaceText(source) }));
    })()`);
    for (const label of staticLabels) {
      assert.equal(label.actual, label.expected, `${locale}: ${label.selector} accessible label`);
    }
    const dynamicLabels = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('test', 'labels.md');
      const editor = document.querySelector('#editorToggle');
      editor.click();
      const editing = editor.getAttribute('aria-label');
      const divider = document.querySelector('#editorDivider');
      document.querySelector('.editor-views [data-view="split"]').click();
      const horizontal = { label: divider.getAttribute('aria-label'), text: divider.getAttribute('aria-valuetext'),
        value: Number(divider.getAttribute('aria-valuenow')) };
      document.querySelector('.editor-views [data-view="split-vertical"]').click();
      const vertical = { label: divider.getAttribute('aria-label'), text: divider.getAttribute('aria-valuetext'),
        value: Number(divider.getAttribute('aria-valuenow')) };
      editor.click();
      const reading = editor.getAttribute('aria-label');
      const theme = document.querySelector('#themeButton');
      const originalTheme = document.documentElement.dataset.theme;
      theme.click();
      const changedTheme = document.documentElement.dataset.theme;
      const themeLabel = theme.getAttribute('aria-label');
      theme.click();
      return { editing, reading, themeLabel, originalTheme, changedTheme, horizontal, vertical,
        expectedEditing: reader.interfaceText('Return to reader'), expectedReading: reader.interfaceText('Edit Markdown'),
        expectedTheme: reader.interfaceText(changedTheme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'),
        expectedHorizontal: { label: reader.interfaceText('Markdown pane width'),
          text: reader.interfaceText('{percent}% Markdown', { percent: horizontal.value }) },
        expectedVertical: { label: reader.interfaceText('Visual pane height'),
          text: reader.interfaceText('{percent}% Visual', { percent: vertical.value }) } };
    })()`);
    assert.equal(dynamicLabels.editing, dynamicLabels.expectedEditing, `${locale}: editing mode label`);
    assert.equal(dynamicLabels.reading, dynamicLabels.expectedReading, `${locale}: reading mode label`);
    assert.notEqual(dynamicLabels.originalTheme, dynamicLabels.changedTheme, `${locale}: theme did not change`);
    assert.equal(dynamicLabels.themeLabel, dynamicLabels.expectedTheme, `${locale}: theme action label`);
    for (const [actual, expected] of [[dynamicLabels.horizontal, dynamicLabels.expectedHorizontal],
      [dynamicLabels.vertical, dynamicLabels.expectedVertical]]) {
      assert.equal(actual.label, expected.label, `${locale}: split pane accessible label`);
      assert.equal(actual.text, expected.text, `${locale}: split pane localized value`);
    }
    const navigationLabels = await evaluate(window, `['#previousSearchMatch', '#nextSearchMatch', '#closeSearch'].map(selector => {
      const button = document.querySelector(selector);
      return { label: button.getAttribute('aria-label'), title: button.getAttribute('title') };
    })`);
    const navigationExpected = await evaluate(window, `[counterMessages.previousMatch, counterMessages.nextMatch, counterMessages.closeSearch]`);
    navigationLabels.forEach((button, index) => {
      assert.equal(button.label, navigationExpected[index], `${locale}: search navigation accessible label`);
      if (button.title !== null) assert.equal(button.title, navigationExpected[index], `${locale}: search navigation tooltip`);
    });
    const inputLanguages = await evaluate(window, `['#searchInput', '#fontInput', '#monoFontInput'].map(selector => {
      const input = document.querySelector(selector);
      const label = document.getElementById(input.getAttribute('aria-labelledby'));
      return { input: input.getAttribute('lang'), label: label?.textContent, labelLanguage: label?.lang,
        accessibleName: input.getAttribute('aria-label') };
    })`);
    for (const input of inputLanguages) {
      assert.equal(input.input, '', `${locale}: user input inherited the interface language`);
      assert.equal(input.labelLanguage, locale, `${locale}: input label language`);
      assert.equal(input.label, input.accessibleName, `${locale}: input label text`);
    }
    const visibleFontLabels = await evaluate(window, `['fontInput', 'monoFontInput'].map(id => {
      const input = document.getElementById(id);
      const label = document.querySelector('label[for="' + id + '"]');
      return { text: label?.textContent, accessible: input.getAttribute('aria-label'),
        associated: label?.control === input, visible: !!label && getComputedStyle(label).display !== 'none' };
    })`);
    for (const label of visibleFontLabels) {
      assert.equal(label.text, label.accessible, `${locale}: visible font label differs from its accessible name`);
      assert.equal(label.associated, true, `${locale}: font label is associated with the wrong input`);
      assert.equal(label.visible, true, `${locale}: font label is not visible`);
    }
    const counts = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('unique-localization-token', 'locale.md');
      document.querySelector('#searchButton').click();
      const input = document.querySelector('#searchInput');
      input.value = 'not-present-localization-token';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const none = document.querySelector('#searchCount').textContent;
      const box = document.querySelector('.search-box');
      const noneWidth = { scroll: box.scrollWidth, client: box.clientWidth };
      input.value = 'unique-localization-token';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const one = document.querySelector('#searchCount').textContent;
      document.querySelector('#closeSearch').click();
      return { none, one, noneWidth };
    })()`);
    assert.notEqual(counts.none, counts.one, `${locale}: search result count did not update`);
    assert.equal(counts.none, localizedControls.expectedZero, `${locale}: zero-result language`);
    if (locale === 'pt-br') {
      assert.equal(counts.none, '0 resultados da busca', 'Portuguese search shows the plural for zero results');
    }
    if (locale === 'th') {
      assert.equal(counts.none, `ผลการค้นหา ${new Intl.NumberFormat('th').format(0)} รายการ`,
        'Thai search uses a natural result-count phrase');
    }
    assert.ok(counts.noneWidth.scroll <= counts.noneWidth.client + 1, `${locale}: search controls overflow at narrow width`);
    assert.doesNotMatch(counts.none, /\b(?:match|matches|search result|search results)\b/i, `${locale}: zero results are English`);
    assert.doesNotMatch(counts.one, /\b(?:match|matches|search result|search results)\b/i, `${locale}: one result is English`);
    if (['ar', 'ja', 'pl'].includes(locale)) {
      const manyResults = await evaluate(window, `(() => {
        window.markdownVisionReader.showDocument(Array(1001).fill('needle').join(' '), 'many-results.md');
        document.querySelector('#searchButton').click();
        const input = document.querySelector('#searchInput');
        input.value = 'needle';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const count = document.querySelector('#searchCount');
        const box = document.querySelector('.search-box');
        const result = { text: count.textContent, number: new Intl.NumberFormat(counterLocale).format(1001),
          countWidth: count.clientWidth, countScroll: count.scrollWidth,
          boxWidth: box.clientWidth, boxScroll: box.scrollWidth };
        document.querySelector('#closeSearch').click();
        return result;
      })()`);
      assert.ok(manyResults.text.includes(manyResults.number), `${locale}: large result total is not localized`);
      assert.ok(manyResults.countScroll <= manyResults.countWidth + 1 && manyResults.boxScroll <= manyResults.boxWidth + 1,
        `${locale}: large result count overflows the search panel`);
    }
    const expectedPositions = {
      pl: ['1 z 2', '2 z 2'], 'pt-br': ['1 de 2', '2 de 2'],
      ja: ['2 件中 1 件目', '2 件中 2 件目'],
      ar: null,
    };
    if (Object.hasOwn(expectedPositions, locale)) {
      const positions = await evaluate(window, `(() => {
        window.markdownVisionReader.showDocument('target target', 'positions.md');
        document.querySelector('#searchButton').click();
        const input = document.querySelector('#searchInput');
        input.value = 'target';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const first = document.querySelector('#searchCount').textContent;
        document.querySelector('#nextSearchMatch').click();
        const second = document.querySelector('#searchCount').textContent;
        document.querySelector('#closeSearch').click();
        return [first, second];
      })()`);
      if (locale === 'ar') {
        assert.match(positions[0], /^\u2068[1١]\u2069 من \u2068[2٢]\u2069$/, 'Arabic first result position');
        assert.match(positions[1], /^\u2068[2٢]\u2069 من \u2068[2٢]\u2069$/, 'Arabic second result position');
      } else {
        assert.deepEqual(positions, expectedPositions[locale], `${locale}: search position text`);
      }
    }
    const layout = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('[Example](https://example.invalid)\\n', 'locale.md');
      document.querySelector('#editorToggle').click();
      document.querySelector('#editorPreview a').click();
      const dialog = document.querySelector('#visualEditDialog');
      const actions = document.querySelector('#visualEditActions');
      const box = dialog.getBoundingClientRect();
      return {
        open: dialog.open,
        dialogLeft: box.left,
        dialogRight: box.right,
        viewport: innerWidth,
        actionWidth: actions.clientWidth,
        actionScrollWidth: actions.scrollWidth,
      };
    })()`);
    assert.equal(layout.open, true, locale);
    assert.ok(layout.dialogLeft >= 0 && layout.dialogRight <= layout.viewport, `${locale}: dialog exceeds viewport`);
    assert.ok(layout.actionScrollWidth <= layout.actionWidth + 1, `${locale}: dialog actions overflow`);
    const about = await evaluate(window, `(() => {
      document.querySelector('#visualEditDialog').close();
      document.querySelector('.about-menu').open = true;
      const panel = document.querySelector('.about-panel');
      const rect = panel.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: innerWidth, scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth };
    })()`);
    assert.ok(about.left >= 0 && about.right <= about.width, `${locale}: About panel exceeds viewport`);
    assert.ok(about.scrollWidth <= about.clientWidth + 1, `${locale}: About text overflows`);
    const settings = await evaluate(window, `(() => {
      document.querySelector('.about-menu').open = false;
      document.querySelector('#settingsButton').click();
      const panel = document.querySelector('#settingsPanel');
      const rect = panel.getBoundingClientRect();
      return { hidden: panel.hidden, left: rect.left, right: rect.right, width: innerWidth,
        scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth };
    })()`);
    assert.equal(settings.hidden, false, `${locale}: settings did not open`);
    assert.ok(settings.left >= 0 && settings.right <= settings.width, `${locale}: Settings panel exceeds viewport`);
    assert.ok(settings.scrollWidth <= settings.clientWidth + 1, `${locale}: Settings content overflows`);
    await evaluate(window, `(() => {
      window.__desktopFixture.setScenario('save-error-result');
      const source = document.querySelector('#markdownSource');
      source.value += '\\nUnsaved changes';
      source.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#editorSave').click();
    })()`);
    await waitFor(window, '!document.querySelector("#editorSaveError").hidden', `${locale}: save error`);
    const saveError = await evaluate(window, `({
      message: document.querySelector('#editorSaveError').textContent,
      explanation: window.markdownVisionReader.interfaceText('Could not save the draft. Your edits are still open.'),
      dirty: window.markdownVisionReader.hasUnsavedChanges(),
      detailLanguage: document.querySelector('#editorSaveError bdi')?.getAttribute('lang'),
    })`);
    assert.ok(saveError.message.startsWith(saveError.explanation), `${locale}: missing localized save explanation`);
    assert.ok(saveError.message.includes('Fixture save failure'), `${locale}: missing system error detail`);
    assert.equal(saveError.detailLanguage, '', `${locale}: system error detail inherited the interface language`);
    assert.equal(saveError.dirty, true, `${locale}: save failure lost dirty state`);
  }
  window.setContentSize(480, 700);
  for (const zoom of [1.5, 2]) {
  window.webContents.setZoomFactor(zoom);
  for (const locale of ['ar', 'zh-hans', 'zh-hant', 'cs', 'nl', 'fr', 'de', 'hi', 'id', 'it', 'ja',
    'ko', 'pl', 'pt-br', 'ru', 'es', 'sv', 'th', 'tr', 'uk', 'vi']) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    window.webContents.setZoomFactor(zoom);
    assert.ok(Math.abs(window.webContents.getZoomFactor() - zoom) < 0.01, `${locale}: requested zoom was not applied`);
    await waitFor(window, `Math.abs(innerWidth - ${480 / zoom}) < 3`, `${locale}: zoomed viewport`);
    const searchLayout = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('a short document', 'scale.md');
      document.querySelector('#searchButton').click();
      const panel = document.querySelector('#searchPanel');
      const box = panel.querySelector('.search-box');
      const rect = panel.getBoundingClientRect();
      return { visible: !panel.hidden, left: rect.left, right: rect.right, viewport: innerWidth,
        width: box.clientWidth, content: box.scrollWidth };
    })()`);
    assert.equal(searchLayout.visible, true, `${locale}: scaled search is hidden`);
    assert.ok(searchLayout.left >= 0 && searchLayout.right <= searchLayout.viewport + 1, `${locale}: scaled search exceeds viewport`);
    assert.ok(searchLayout.content <= searchLayout.width + 1, `${locale}: scaled search content overflows`);
    if (zoom === 2 && ['ar', 'ja', 'pl'].includes(locale)) {
      const scaledManyResults = await evaluate(window, `(() => {
        window.markdownVisionReader.showDocument(Array(1001).fill('needle').join(' '), 'scaled-results.md');
        const input = document.querySelector('#searchInput');
        input.value = 'needle';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const count = document.querySelector('#searchCount');
        const box = document.querySelector('.search-box');
        return { text: count.textContent, total: new Intl.NumberFormat(counterLocale).format(1001),
          width: count.clientWidth, content: count.scrollWidth, boxWidth: box.clientWidth, boxContent: box.scrollWidth };
      })()`);
      assert.ok(scaledManyResults.text.includes(scaledManyResults.total), `${locale}: scaled result total is not localized`);
      assert.ok(scaledManyResults.content <= scaledManyResults.width + 1 &&
        scaledManyResults.boxContent <= scaledManyResults.boxWidth + 1, `${locale}: scaled result total overflows`);
    }
    const settingsLayout = await evaluate(window, `(() => {
      document.querySelector('#closeSearch').click();
      document.querySelector('#settingsButton').click();
      const panel = document.querySelector('#settingsPanel');
      const rect = panel.getBoundingClientRect();
      return { visible: !panel.hidden, left: rect.left, right: rect.right, viewport: innerWidth,
        width: panel.clientWidth, content: panel.scrollWidth };
    })()`);
    assert.equal(settingsLayout.visible, true, `${locale}: scaled settings are hidden`);
    assert.ok(settingsLayout.left >= 0 && settingsLayout.right <= settingsLayout.viewport + 1, `${locale}: scaled settings exceed viewport`);
    assert.ok(settingsLayout.content <= settingsLayout.width + 1, `${locale}: scaled settings content overflows`);
    if (locale === 'ar') {
      const editorLayout = await evaluate(window, `(() => {
        document.querySelector('#closeSettings').click();
        document.querySelector('#editorToggle').click();
        const header = document.querySelector('.editor-header');
        const toolbar = document.querySelector('.toolbar');
        const actions = document.querySelector('#editorSaveActions');
        const rect = actions.getBoundingClientRect();
        return { width: header.clientWidth, content: header.scrollWidth, hidden: actions.hidden,
          toolbarWidth: toolbar.clientWidth, toolbarContent: toolbar.scrollWidth,
          left: rect.left, right: rect.right, viewport: innerWidth };
      })()`);
      assert.equal(editorLayout.hidden, false, `${locale}: scaled save controls are hidden`);
      assert.ok(editorLayout.content <= editorLayout.width + 1, `${locale}: scaled editor header overflows`);
      assert.ok(editorLayout.toolbarContent <= editorLayout.toolbarWidth + 1, `${locale}: scaled toolbar overflows`);
      assert.ok(editorLayout.left >= 0 && editorLayout.right <= editorLayout.viewport + 1,
        `${locale}: scaled save controls exceed the viewport`);
    }
    const updateLayouts = await evaluate(window, `(() => {
      const menu = document.querySelector('.about-menu');
      menu.open = true;
      const panel = menu.querySelector('.about-panel');
      const status = document.querySelector('#latestVersion');
      return ['Unsupported architecture', 'Unsupported platform', 'Installer verification is unavailable'].map(text => {
        status.textContent = window.markdownVisionReader.interfaceText(text);
        const bounds = panel.getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, viewport: innerWidth,
          width: panel.clientWidth, content: panel.scrollWidth };
      });
    })()`);
    for (const layout of updateLayouts) {
      assert.ok(layout.left >= 0 && layout.right <= layout.viewport + 1 && layout.content <= layout.width + 1,
        `${locale}: scaled update error overflows`);
    }
    const scaledActions = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      reader.showDocument('- [ ] First\\n- [ ] Second\\n', 'scaled-list.md');
      if (!document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click();
      const toolbar = document.querySelector('.toolbar');
      const toolbarControls = [...toolbar.querySelectorAll(':scope > button, :scope > .about-menu > summary')]
        .filter(control => control.getClientRects().length)
        .map(control => { const rect = control.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; });
      const views = document.querySelector('.editor-views').getBoundingClientRect();
      const topbar = document.querySelector('.topbar').getBoundingClientRect();
      const workspaceElement = document.querySelector('#editorWorkspace');
      const workspace = workspaceElement.getBoundingClientRect();
      document.querySelector('#editorPreview [data-visual-edit="list-structure"][data-index="1"]').click();
      const dialog = document.querySelector('#visualEditDialog');
      const select = dialog.querySelector('select[name="operation"]');
      const full = dialog.querySelector('.visual-edit-full-selection');
      const context = document.createElement('canvas').getContext('2d');
      context.font = getComputedStyle(select).font;
      const options = [...select.options].map(option => {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return { text: option.textContent, width: context.measureText(option.textContent).width,
          visible: !full.hidden, displayed: full.textContent, fullWidth: full.clientWidth, fullScroll: full.scrollWidth };
      });
      const rect = dialog.getBoundingClientRect();
      const result = { options, available: select.clientWidth - 35, left: rect.left, right: rect.right,
        viewport: innerWidth, content: dialog.scrollWidth, width: dialog.clientWidth,
        toolbarWidth: toolbar.clientWidth, toolbarContent: toolbar.scrollWidth, toolbarControls,
        viewsWidth: views.width, viewsLeft: views.left, viewsRight: views.right, viewsTop: views.top, viewsBottom: views.bottom,
        barTop: topbar.top, barBottom: topbar.bottom, workspaceTop: workspace.top };
      dialog.close();
      document.querySelector('#editorToggle').click();
      return result;
    })()`);
    assert.ok(scaledActions.left >= 0 && scaledActions.right <= scaledActions.viewport + 1 &&
      scaledActions.content <= scaledActions.width + 1, `${locale}: scaled list dialog overflows`);
    assert.ok(scaledActions.toolbarContent <= scaledActions.toolbarWidth + 1 && scaledActions.toolbarControls.length >= 7 &&
      scaledActions.toolbarControls.every(control => control.left >= -1 && control.right <= scaledActions.viewport + 1) &&
      scaledActions.viewsWidth >= 80 && scaledActions.viewsLeft >= -1 && scaledActions.viewsRight <= scaledActions.viewport + 1,
      `${locale}: scaled toolbar controls are clipped: ${JSON.stringify(scaledActions)}`);
    assert.ok(scaledActions.toolbarControls.every(control => control.top >= scaledActions.barTop - 1 && control.bottom <= scaledActions.barBottom + 1) &&
      scaledActions.viewsTop >= scaledActions.barTop - 1 && scaledActions.viewsBottom <= scaledActions.barBottom + 1 &&
      scaledActions.workspaceTop >= scaledActions.barBottom - 1, `${locale}: toolbar overlaps the editor: ${JSON.stringify(scaledActions)}`);
    for (const option of scaledActions.options) {
      if (option.width > scaledActions.available) {
        assert.equal(option.visible, true, `${locale}: scaled list operation is clipped`);
        assert.equal(option.displayed, option.text, `${locale}: scaled list operation text differs`);
        assert.ok(option.fullScroll <= option.fullWidth + 1, `${locale}: scaled full operation overflows`);
      }
    }
    if (zoom === 2) {
      await window.loadFile(indexFile, { query: { previewLocale: locale, testNoSegmenter: '1' } });
      window.webContents.setZoomFactor(zoom);
      assert.ok(Math.abs(window.webContents.getZoomFactor() - zoom) < 0.01, `${locale}: fallback zoom was not applied`);
      await waitFor(window, `Math.abs(innerWidth - ${480 / zoom}) < 3`, `${locale}: zoomed fallback viewport`);
      const scaledApproximate = await evaluate(window, `(() => {
        let stage = 'start';
        try {
        const reader = window.markdownVisionReader;
        reader.showDocument('你好世界 example', 'scaled-words.md');
        stage = 'show document';
        document.querySelector('#editorToggle').click();
        stage = 'enter edit mode';
        document.querySelector('.editor-views [data-view="source"]').click();
        stage = 'switch to Markdown view';
        const count = document.querySelector('#editorStats');
        const cursor = document.querySelector('#editorCursor');
        const status = count.parentElement;
        const a = count.getBoundingClientRect(), b = cursor.getBoundingClientRect(), box = status.getBoundingClientRect();
        return { text: count.textContent, expected: reader.interfaceText('Approximate word count: {count}', { count: 2 }),
          width: status.clientWidth, content: status.scrollWidth,
          countLeft: a.left, countRight: a.right, countTop: a.top, countBottom: a.bottom,
          cursorLeft: b.left, cursorRight: b.right, cursorTop: b.top, cursorBottom: b.bottom,
          boxLeft: box.left, boxRight: box.right };
        } catch (error) { return { error: String(error), stack: error.stack, stage }; }
      })()`);
      assert.equal(scaledApproximate.error, undefined, `${locale}: scaled word-count setup failed: ${JSON.stringify(scaledApproximate)}`);
      assert.equal(scaledApproximate.text, scaledApproximate.expected, `${locale}: scaled approximate count`);
      assert.ok(scaledApproximate.content <= scaledApproximate.width + 1 &&
        scaledApproximate.countLeft >= scaledApproximate.boxLeft - 1 && scaledApproximate.countRight <= scaledApproximate.boxRight + 1 &&
        scaledApproximate.cursorLeft >= scaledApproximate.boxLeft - 1 && scaledApproximate.cursorRight <= scaledApproximate.boxRight + 1,
        `${locale}: scaled approximate count overflows: ${JSON.stringify(scaledApproximate)}`);
      assert.ok(scaledApproximate.countRight <= scaledApproximate.cursorLeft || scaledApproximate.cursorRight <= scaledApproximate.countLeft ||
        scaledApproximate.countBottom <= scaledApproximate.cursorTop || scaledApproximate.cursorBottom <= scaledApproximate.countTop,
        `${locale}: scaled count overlaps the cursor position`);
    }
  }
  }
  window.setContentSize(320, 500);
  for (const locale of locales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    window.webContents.setZoomFactor(2);
    await waitFor(window, 'Math.abs(innerWidth - 160) < 3', `${locale}: very narrow zoomed viewport`);
    const narrowToolbar = await evaluate(window, `(async () => {
      window.markdownVisionReader.showDocument('test', 'narrow.md');
      const readBar = document.querySelector('.topbar').getBoundingClientRect();
      const readToolbar = document.querySelector('.toolbar');
      const readControls = [...readToolbar.querySelectorAll(':scope > button, :scope > .about-menu > summary')]
        .filter(control => control.getClientRects().length)
        .map(control => { const rect = control.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; });
      const reader = document.querySelector('#readerShell').getBoundingClientRect();
      const panelBounds = () => {
        document.querySelector('#searchButton').click();
        const search = document.querySelector('#searchPanel');
        const searchRect = search.getBoundingClientRect();
        const searchInput = search.querySelector('#searchInput').getBoundingClientRect();
        const searchResult = { kind: 'search', left: searchRect.left, right: searchRect.right, bottom: searchRect.bottom,
          width: search.clientWidth, content: search.scrollWidth, inputWidth: searchInput.width };
        document.querySelector('#closeSearch').click();
        document.querySelector('#settingsButton').click();
        const settings = document.querySelector('#settingsPanel');
        const settingsRect = settings.getBoundingClientRect();
        const settingsResult = { kind: 'settings', left: settingsRect.left, right: settingsRect.right, bottom: settingsRect.bottom,
          width: settings.clientWidth, content: settings.scrollWidth,
          headingHeight: settings.querySelector('.settings-heading strong').getBoundingClientRect().height,
          overflowing: [...settings.querySelectorAll('*')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.id || node.tagName) };
        document.querySelector('#closeSettings').click();
        const menu = document.querySelector('.about-menu');
        menu.open = true;
        const about = menu.querySelector('.about-panel');
        const aboutRect = about.getBoundingClientRect();
        const aboutResult = { kind: 'about', left: aboutRect.left, right: aboutRect.right, bottom: aboutRect.bottom,
          width: about.clientWidth, content: about.scrollWidth,
          overflowing: [...about.querySelectorAll('*')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.id || node.tagName) };
        menu.open = false;
        return [searchResult, settingsResult, aboutResult];
      };
      const readState = { controls: readControls, barTop: readBar.top, barBottom: readBar.bottom,
        readerTop: reader.top, width: readToolbar.clientWidth, content: readToolbar.scrollWidth, panels: panelBounds() };
      document.querySelector('#editorToggle').click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const bar = document.querySelector('.topbar').getBoundingClientRect();
      const workspaceElement = document.querySelector('#editorWorkspace');
      const workspace = workspaceElement.getBoundingClientRect();
      const initialPane = document.querySelector('.preview-pane').getBoundingClientRect();
      const initiallyVisiblePane = Math.max(0, Math.min(initialPane.bottom, workspace.bottom) - Math.max(initialPane.top, workspace.top));
      workspaceElement.scrollTop = 0;
      const toolbar = document.querySelector('.toolbar');
      const header = document.querySelector('.editor-header');
      const saveActions = document.querySelector('#editorSaveActions');
      const saveButtons = [...saveActions.querySelectorAll('button')].map(button => {
        const rect = button.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });
      const reachableSaveButtons = [...saveActions.querySelectorAll('button')].map(button => {
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const rect = button.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom };
      });
      const controls = [...toolbar.querySelectorAll(':scope > button, :scope > .about-menu > summary')]
        .filter(control => control.getClientRects().length)
        .map(control => { const rect = control.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; });
      const views = document.querySelector('.editor-views').getBoundingClientRect();
      const pane = document.querySelector('.preview-pane').getBoundingClientRect();
      workspaceElement.scrollTop = workspaceElement.scrollHeight;
      const scrolledPane = document.querySelector('.preview-pane').getBoundingClientRect();
      const visiblePaneHeight = Math.max(0, Math.min(scrolledPane.bottom, workspace.bottom) - Math.max(scrolledPane.top, workspace.top));
      document.querySelector('.editor-views [data-view="source"]').click();
      workspaceElement.scrollTop = workspaceElement.scrollHeight;
      const sourcePane = document.querySelector('#markdownSource').getBoundingClientRect();
      const visibleSourceHeight = Math.max(0, Math.min(sourcePane.bottom, workspace.bottom) - Math.max(sourcePane.top, workspace.top));
      return { controls, readState, barTop: bar.top, barBottom: bar.bottom, workspaceTop: workspace.top,
        viewport: innerWidth, viewportHeight: innerHeight, panels: panelBounds(), toolbarWidth: toolbar.clientWidth, toolbarContent: toolbar.scrollWidth,
        viewsWidth: views.width, viewsTop: views.top, viewsBottom: views.bottom, paneHeight: pane.height,
        initiallyVisiblePane, visiblePaneHeight, visibleSourceHeight, saveButtons, reachableSaveButtons, workspaceBottom: workspace.bottom,
        headerWidth: header.clientWidth, headerContent: header.scrollWidth,
        scrollable: workspaceElement.scrollHeight > workspaceElement.clientHeight };
    })()`);
    assert.ok(narrowToolbar.toolbarContent <= narrowToolbar.toolbarWidth + 1 && narrowToolbar.controls.length >= 7 &&
      narrowToolbar.controls.every(control => control.left >= -1 && control.right <= narrowToolbar.viewport + 1 &&
        control.top >= narrowToolbar.barTop - 1 && control.bottom <= narrowToolbar.barBottom + 1) &&
      narrowToolbar.viewsWidth >= 80 && narrowToolbar.viewsTop >= narrowToolbar.barTop - 1 &&
      narrowToolbar.viewsBottom <= narrowToolbar.barBottom + 1 && narrowToolbar.workspaceTop >= narrowToolbar.barBottom - 1,
      `${locale}: very narrow toolbar is clipped or overlaps the editor: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.readState.content <= narrowToolbar.readState.width + 1 && narrowToolbar.readState.controls.length >= 6 &&
      narrowToolbar.readState.controls.every(control => control.left >= -1 && control.right <= narrowToolbar.viewport + 1 &&
        control.top >= narrowToolbar.readState.barTop - 1 && control.bottom <= narrowToolbar.readState.barBottom + 1) &&
      narrowToolbar.readState.readerTop >= narrowToolbar.readState.barBottom - 1,
      `${locale}: very narrow reader toolbar is clipped or overlaps the document: ${JSON.stringify(narrowToolbar.readState)}`);
    assert.ok(narrowToolbar.paneHeight >= 30, `${locale}: editor has too little space for text: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.initiallyVisiblePane >= 30, `${locale}: editor text is not visible on entry: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.visiblePaneHeight >= 30, `${locale}: editor text is not reachable by scrolling: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.visibleSourceHeight >= 30, `${locale}: Markdown source is not reachable by scrolling: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.headerContent <= narrowToolbar.headerWidth + 1 &&
      narrowToolbar.saveButtons.every(button => button.left >= -1 && button.right <= narrowToolbar.viewport + 1),
      `${locale}: save controls overflow the narrow editor: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.reachableSaveButtons.every(button => button.top >= narrowToolbar.workspaceTop - 1 &&
      button.bottom <= narrowToolbar.workspaceBottom + 1), `${locale}: save controls are not reachable by scrolling`);
    for (const panel of [...narrowToolbar.readState.panels, ...narrowToolbar.panels]) {
      assert.ok(panel.left >= -1 && panel.right <= narrowToolbar.viewport + 1 && panel.bottom <= narrowToolbar.viewportHeight + 1 &&
        panel.content <= panel.width + 1, `${locale}: very narrow panel overflows: ${JSON.stringify(panel)}`);
      if (panel.kind === 'search') assert.ok(panel.inputWidth >= 80, `${locale}: search field is too narrow`);
      if (panel.kind === 'settings' && locale === 'ar') {
        assert.ok(panel.headingHeight <= 20, `${locale}: settings heading wraps awkwardly: ${JSON.stringify(panel)}`);
      }
    }
  }
  window.setContentSize(480, 700);
  window.webContents.setZoomFactor(1);
  for (const locale of locales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    await evaluate(window, `(() => {
      window.desktop.updateArchitecture = async () => 'x64';
      window.desktop.installUpdate = async () => { throw new Error('Native bridge failed'); };
      window.fetch = async () => ({ ok: true, json: async () => ({ tag_name: 'v${newerVersion}',
        assets: [{ name: 'Markdown-Vision-Native-Setup-${newerVersion}-Intel-AMD-x64.exe', digest: 'sha256:' + 'a'.repeat(64) }] }) });
      window.confirm = () => true;
      document.querySelector('.about-menu').open = true;
    })()`);
    await waitFor(window, '!document.querySelector("#updateLink").hidden', `${locale}: Windows update available`);
    await evaluate(window, 'document.querySelector("#updateLink").click()');
    await waitFor(window, `document.querySelector('#latestVersion').textContent === window.markdownVisionReader.interfaceText('Could not download, verify, or start the installer. Please try again.')`,
      `${locale}: Windows update bridge failure`);
    const status = await evaluate(window, `({ retryVisible: !document.querySelector('#updateLink').hidden,
      lang: document.querySelector('#latestVersion').lang, live: document.querySelector('#latestVersion').getAttribute('aria-live') })`);
    assert.equal(status.retryVisible, true, `${locale}: update retry should remain available`);
    assert.equal(status.lang, locale);
    assert.equal(status.live, 'polite');
  }
  for (const locale of locales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    await evaluate(window, `(() => {
      window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'x86_64', distribution: 'ubuntu' });
      window.desktop.installLinuxUpdate = async () => { throw new Error('The downloaded update failed verification.'); };
      window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: 'v${newerVersion}',
        assets: [{ name: 'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb', browser_download_url: 'https://example.invalid/update.deb',
          digest: 'sha256:' + 'a'.repeat(64) }] }] });
      document.querySelector('.about-menu').open = true;
    })()`);
    await waitFor(window, '!document.querySelector("#updateLink").hidden', `${locale}: Linux update available`);
    await evaluate(window, 'document.querySelector("#updateLink").click()');
    await waitFor(window, `document.querySelector('#latestVersion').textContent === window.markdownVisionReader.interfaceText('Update failed: {error}',
      { error: window.markdownVisionReader.localizedNativeError('The downloaded update failed verification.') })`,
    `${locale}: Linux update failure`);
    const status = await evaluate(window, `({ text: document.querySelector('#latestVersion').textContent,
      retryVisible: !document.querySelector('#updateLink').hidden, lang: document.querySelector('#latestVersion').lang,
      detailLanguage: document.querySelector('#latestVersion bdi')?.getAttribute('lang') })`);
    assert.doesNotMatch(status.text, /The downloaded update failed verification/);
    assert.equal(status.retryVisible, true, `${locale}: Linux update retry should remain available`);
    assert.equal(status.lang, locale);
    assert.equal(status.detailLanguage, locale, `${locale}: translated update detail language`);
    await evaluate(window, `window.desktop.installLinuxUpdate = async () => { throw new Error('System <detail> {error}'); };
      document.querySelector('#updateLink').click()`);
    await waitFor(window, `document.querySelector('#latestVersion bdi')?.textContent === 'System <detail> {error}'`,
      `${locale}: system update error`);
    assert.equal(await evaluate(window, `document.querySelector('#latestVersion bdi').getAttribute('lang')`), '',
      `${locale}: system update detail must not inherit the interface language`);
    assert.equal(await evaluate(window, `document.querySelector('#latestVersion bdi').children.length`), 0,
      `${locale}: system update detail must remain text`);
    await evaluate(window, `window.desktop.installLinuxUpdate = async () => {};
      window.desktop.restartAfterUpdate = async () => { throw new Error('System restart detail'); };
      document.querySelector('#updateLink').click()`);
    await waitFor(window, `!document.querySelector('#restartAfterUpdate').hidden`, `${locale}: restart action`);
    await evaluate(window, `document.querySelector('#restartAfterUpdate').click()`);
    await waitFor(window, `document.querySelector('#latestVersion bdi')?.textContent === 'System restart detail'`,
      `${locale}: system restart error`);
    const restartFailure = await evaluate(window, `({ text: document.querySelector('#latestVersion').textContent,
      detailLanguage: document.querySelector('#latestVersion bdi').getAttribute('lang'),
      disabled: document.querySelector('#restartAfterUpdate').disabled,
      expected: window.markdownVisionReader.interfaceText('Could not restart: {error}', { error: 'System restart detail' }) })`);
    assert.equal(restartFailure.text, restartFailure.expected, `${locale}: localized restart explanation`);
    assert.equal(restartFailure.detailLanguage, '', `${locale}: system restart detail language`);
    assert.equal(restartFailure.disabled, false, `${locale}: restart can be retried`);
  }
}

async function run() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-renderer-fixture-'));
  for (const file of copyFiles) {
    const target = path.join(fixtureRoot, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(sourceRoot, 'src', 'web', file), target);
  }
  const editorScript = path.join(fixtureRoot, 'editor-ui.js');
  fs.writeFileSync(editorScript, fs.readFileSync(editorScript, 'utf8').replace(/\}\)\(\);\s*$/, `
    window.__testCounterpart = () => {
      synchronizeCounterpart();
      const match = counterpartFieldMark && source.value.slice(counterpartFieldMark.start, counterpartFieldMark.end);
      const painted = Boolean(counterpartOverlay.firstElementChild);
      const heights = withTextareaLayout(source, (text, bounds) => ({ mirror: bounds.height, native: source.scrollHeight,
        fieldWidth: source.getBoundingClientRect().width, clientWidth: source.clientWidth,
        lineHeight: getComputedStyle(source).lineHeight, font: getComputedStyle(source).font,
        mirrorFont: getComputedStyle(text.parentElement).fontFamily }));
      return { match, painted, heights, visual: counterpartVisualRange?.toString() ?? null };
    };
  })();`));
  fs.copyFileSync(path.join(sourceRoot, 'tools/desktop-bridge-fixture.cjs'), path.join(fixtureRoot, 'desktop-bridge-fixture.js'));
  const indexFile = path.join(fixtureRoot, 'index.html');
  const html = fs.readFileSync(indexFile, 'utf8');
  const scriptAnchor = '<script src="vendor/markdown-it.js"></script>';
  if (!html.includes(scriptAnchor)) throw new Error('Could not find renderer script insertion point.');
  fs.writeFileSync(indexFile, html.replace(scriptAnchor,
    '<script src="desktop-bridge-fixture.js"></script>\n' +
    `<script>
      window.__desktopFixture = createDesktopBridgeFixture("preferences-pending");
      window.desktop = window.__desktopFixture;
      if (new URLSearchParams(location.search).has('testLinuxReadingDefaults')) {
        window.__markdownVisionPlatform = 'linux';
      }
      if (new URLSearchParams(location.search).has('testMacShortcuts')) {
        Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' });
      }
      const systemLanguage = new URLSearchParams(location.search).get('testSystemLanguage');
      window.__markdownVisionLanguageOverride = new URLSearchParams(location.search).get('testLanguageOverride');
      if (systemLanguage) {
        Object.defineProperty(navigator, 'languages', { configurable: true, value: [systemLanguage] });
      }
      if (new URLSearchParams(location.search).has('testNoSegmenter')) Intl.Segmenter = undefined;
      if (new URLSearchParams(location.search).has('testNoResizeObserver')) window.ResizeObserver = undefined;
      window.__menuAttempts = 0;
      window.desktop.setNativeMenuLabels = async labels => {
        window.__menuAttempts++;
        if (new URLSearchParams(location.search).has('testMenuDelay') && window.__menuAttempts < 3) {
          throw new Error('Application menu unavailable');
        }
        window.__nativeMenuLabels = labels;
      };
      const testLanguage = new URLSearchParams(location.search).get('testNativeLanguage');
      if (testLanguage) {
        sessionStorage.setItem('test-startup-loads', Number(sessionStorage.getItem('test-startup-loads') || 0) + 1);
        window.desktop.getPreferences = async () => {
          if (new URLSearchParams(location.search).has('testPreferenceFailure')) {
            throw new Error('Native preferences unavailable');
          }
          if (new URLSearchParams(location.search).has('testSlowPreferences')) {
            await new Promise(resolve => setTimeout(resolve, 500));
          }
          return { language: testLanguage };
        };
        window.desktop.getInitialDocument = async () => {
          sessionStorage.setItem('test-initial-requests', Number(sessionStorage.getItem('test-initial-requests') || 0) + 1);
          return { content: 'Startup document', name: 'startup.md' };
        };
      }
      if (new URLSearchParams(location.search).has('testRendererRecovery')) {
        window.__rendererRecoveryNotice = null;
        window.alert = message => { window.__rendererRecoveryNotice = message; };
        window.desktop.getInitialDocument = async () => ({ rendererRecoveryOnly: true, hadDocument: true });
        window.desktop.acknowledgeRendererRecovery = async () => {
          window.__desktopFixture.calls.push(['acknowledgeRendererRecovery']);
        };
      }
      window.fetch = () => Promise.reject(new Error("Offline fixture"));
    </script>\n` +
    scriptAnchor));

  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 750,
    webPreferences: { contextIsolation: false, nodeIntegration: false, sandbox: true, partition: `font-test-${process.pid}` },
  });
  window.webContents.on('console-message', (event) => {
    if (event.level >= 2) safeLog('error', `Renderer console (${event.sourceId}:${event.lineNumber}): ${event.message}`);
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    safeLog('error', `Renderer process exited: ${JSON.stringify(details)}`);
  });
  try {
    await window.loadFile(indexFile);
    await waitFor(window, 'window.markdownVisionReader && window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'renderer initialization');
    if (process.env.MV_READER_PAGE_VIRTUALIZER_ONLY === '1') {
      const virtualizedReader = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const paragraph = 'compressible reader page text '.repeat(2500);
        const source = Array.from({ length: 72 }, (_, index) =>
          '## Virtual page ' + index + '\\n\\n'
          + (index === 0 ? '[Go to page 51](#virtual-page-51)\\n\\n' : '')
          + 'PAGE-MARKER-' + String(index).padStart(2, '0') + ' ' + paragraph + ' [page link](#virtual-page-51)'
        ).join('\\n\\n');
        const store = { length: source.length, revision: 0, canEdit: true, needsDocumentContext: false,
          ready: Promise.resolve(), async readTextRange(start, end) { return source.slice(start, end); },
          async replaceRange() { throw new Error('The page virtualization fixture does not edit source'); },
          async dispose() {} };
        const timeout = setTimeout(() => reject(new Error('Reader page virtualization check timed out')), 45000);
        document.addEventListener('markdownvision:largefirstbatch', () => {
          if (!readerPageVirtualizer) throw new Error('The Reader virtualizer was not available at first content');
          readerPageVirtualizer.setHoldAll(true);
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timeout); reject(new Error(event.detail?.message || 'Reader page rendering failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', async () => {
          try {
            const initial = readerPageVirtualizer.getStats();
            if (initial.pages < 30) throw new Error('The fixture did not produce enough reader pages: ' + JSON.stringify(initial));
            if (initial.virtualPages !== 0 || !readerPageVirtualizer.holdAll) {
              throw new Error('The early-Find check did not begin before the first page eviction: ' + JSON.stringify(initial));
            }
            const search = document.querySelector('#searchInput');
            search.value = 'PAGE-MARKER-51';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            const searchWait = Date.now() + 15000;
            while ((searchMatchCount !== 1 || document.querySelector('#searchCount')?.getAttribute('aria-busy') === 'true')
                && Date.now() < searchWait) {
              await new Promise((resolve) => setTimeout(resolve, 30));
            }
            if (searchMatchCount !== 1) throw new Error('Early Find did not count the exact virtualized-page result');
            if (readerPageVirtualizer.holdAll) throw new Error('Early Find left page eviction permanently held');
            const evicted = readerPageVirtualizer.getStats();
            if (!evicted.virtualPages || evicted.compressedBytes <= 0) throw new Error('Find did not keep the reader page cache bounded');
            const accessibleRecord = readerPageVirtualizer.records.find((record) => record.virtual);
            if (!accessibleRecord?.section.getAttribute('aria-label')
                || accessibleRecord.section.getAttribute('role') !== 'group') {
              throw new Error('An evicted reader shell has no accessible label');
            }
            if (accessibleRecord.accessibility.headingTag
                && !accessibleRecord.section.querySelector('.reader-virtual-heading')) {
              throw new Error('An evicted reader shell did not preserve its heading outline entry');
            }
            setActiveSearchMatch(0, { scroll: false });
            const active = [...CSS.highlights.get('markdown-search-active')][0];
            if (active?.toString() !== 'PAGE-MARKER-51') throw new Error('Find did not highlight the exact restored match');
            search.value = 'compressible';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            const denseWait = Date.now() + 15000;
            while ((searchMatchCount !== 180000 || document.querySelector('#searchCount')?.getAttribute('aria-busy') === 'true')
                && Date.now() < denseWait) await new Promise((resolve) => setTimeout(resolve, 30));
            if (searchMatchCount !== 180000) throw new Error('Virtual Find did not count all repeated results: ' + searchMatchCount);
            const activeRangeSourceStart = () => {
              const range = [...CSS.highlights.get('markdown-search-active')][0];
              return Number(range?.startContainer?.parentElement?.closest('.large-markdown-section')?.dataset.sourceStart);
            };
            const activeTargets = [];
            for (const index of [0, 90000, 179999]) {
              setActiveSearchMatch(index, { scroll: false });
              const expectedMinimum = index === 0 ? 0 : source.length * (index === 90000 ? 0.4 : 0.9);
              const targetWait = Date.now() + 5000;
              let sourceStart = activeRangeSourceStart();
              while ((activeSearchMatchIndex !== index || !Number.isFinite(sourceStart) || sourceStart < expectedMinimum
                  || (index === 0 && sourceStart !== 0)) && Date.now() < targetWait) {
                await new Promise((resolve) => setTimeout(resolve, 20));
                sourceStart = activeRangeSourceStart();
              }
              activeTargets.push({ index: activeSearchMatchIndex, sourceStart });
            }
            if (activeTargets[0].sourceStart !== 0
                || activeTargets[1].sourceStart < source.length * 0.4
                || activeTargets[2].sourceStart < source.length * 0.9) {
              throw new Error('Dense Find navigation did not remount first/middle/last pages: ' + JSON.stringify(activeTargets));
            }
            search.value = '';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            const reevictWait = Date.now() + 15000;
            while (!readerPageVirtualizer.getStats().virtualPages && Date.now() < reevictWait) {
              await new Promise((resolve) => setTimeout(resolve, 30));
            }
            const targetRecord = readerPageVirtualizer.anchors.get('virtual-page-51');
            if (!targetRecord) throw new Error('The page registry did not index the heading anchor');
            targetRecord.inRange = false;
            if (!targetRecord.virtual) await readerPageVirtualizer._virtualize(targetRecord);
            const targetEvictionWait = Date.now() + 5000;
            while (!targetRecord.virtual && Date.now() < targetEvictionWait) await new Promise((resolve) => setTimeout(resolve, 20));
            const targetEvicted = targetRecord.virtual;
            if (!targetEvicted && !targetRecord.virtual) throw new Error('The target heading page could not be evicted for the link test: '
              + JSON.stringify({ index: targetRecord.index, sourceLength: targetRecord.sourceLength,
                pending: targetRecord.pending, inRange: targetRecord.inRange, held: readerPageVirtualizer.holdAll,
                paused: readerPageVirtualizer._isPaused(), pinned: readerPageVirtualizer._isPinned(targetRecord),
                connected: document.querySelector('#markdownOutput').contains(targetRecord.section) }));
            const fragmentLink = document.querySelector('#markdownOutput a[href="#virtual-page-51"]');
            if (!fragmentLink) throw new Error('The fixture is missing its local heading link');
            const originalRevealAnchor = readerPageVirtualizer.revealAnchor.bind(readerPageVirtualizer);
            let revealAnchorCalls = 0;
            readerPageVirtualizer.revealAnchor = (id) => { revealAnchorCalls += 1; return originalRevealAnchor(id); };
            fragmentLink.click();
            const anchorWait = Date.now() + 5000;
            while (!document.querySelector('#markdownOutput #virtual-page-51') && Date.now() < anchorWait) {
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            const clickRevealCalls = revealAnchorCalls;
            const target = document.querySelector('#markdownOutput #virtual-page-51');
            readerPageVirtualizer.revealAnchor = originalRevealAnchor;
            if (!target || target.textContent !== 'Virtual page 51') {
              throw new Error('Fragment remount failed: ' + JSON.stringify({ hasAnchor: readerPageVirtualizer.anchors.has('virtual-page-51'),
                link: fragmentLink.getAttribute('href'), revealAnchorCalls: clickRevealCalls,
                stats: readerPageVirtualizer.getStats(), targetText: target?.textContent }));
            }
            const restoreFailureRecord = readerPageVirtualizer.records[30];
            if (!restoreFailureRecord) throw new Error('The fixture lacks a page for restore-failure recovery');
            const expectedRestoreSource = source.slice(restoreFailureRecord.sourceStart, restoreFailureRecord.sourceEnd);
            restoreFailureRecord.inRange = false;
            restoreFailureRecord.pinned = false;
            if (!restoreFailureRecord.virtual) await readerPageVirtualizer._virtualize(restoreFailureRecord);
            if (!restoreFailureRecord.virtual) throw new Error('Could not prepare a virtual page for the restore-failure check');
            const originalDecompressionDescriptor = Object.getOwnPropertyDescriptor(window, 'DecompressionStream');
            const originalRestoreFailure = readerPageVirtualizer.onRestoreFailure;
            const originalVirtualizerError = readerPageVirtualizer.onError;
            let restoreFailureCalls = 0;
            let restoreFailureWasCaught = false;
            readerPageVirtualizer.onRestoreFailure = (...args) => {
              restoreFailureCalls += 1;
              return originalRestoreFailure(...args);
            };
            readerPageVirtualizer.onError = () => {};
            Object.defineProperty(window, 'DecompressionStream', { configurable: true, writable: true,
              value: class InjectedDecompressionFailure { constructor() { throw new Error('Injected page decompression failure'); } } });
            try {
              await readerPageVirtualizer._restore(restoreFailureRecord);
            } catch { restoreFailureWasCaught = true; }
            finally {
              if (originalDecompressionDescriptor) Object.defineProperty(window, 'DecompressionStream', originalDecompressionDescriptor);
              else delete window.DecompressionStream;
              readerPageVirtualizer.onRestoreFailure = originalRestoreFailure;
              readerPageVirtualizer.onError = originalVirtualizerError;
            }
            if (!restoreFailureWasCaught || restoreFailureRecord.virtual || !restoreFailureRecord.restoreFailed
                || restoreFailureRecord.section.dataset.readerRestoreFailed !== 'true'
                || restoreFailureRecord.section.querySelector('pre.reader-page-source-fallback')?.textContent !== expectedRestoreSource) {
              throw new Error('A decompression failure did not recover the page from stored Markdown: ' + JSON.stringify({
                restoreFailureWasCaught, virtual: restoreFailureRecord.virtual, restoreFailed: restoreFailureRecord.restoreFailed,
                fallback: restoreFailureRecord.section.textContent.slice(0, 100),
              }));
            }
            restoreFailureRecord.inRange = true;
            readerPageVirtualizer._observe([{ target: restoreFailureRecord.section, isIntersecting: true }]);
            if (restoreFailureCalls !== 1) throw new Error('An intersecting fallback page retried decompression automatically');
            restoreFailureRecord.inRange = false;
            const focusRecord = readerPageVirtualizer.records[22];
            if (!focusRecord) throw new Error('The fixture lacks a page for the keyboard-focus check');
            focusRecord.inRange = false;
            if (!focusRecord.virtual) await readerPageVirtualizer._virtualize(focusRecord);
            await readerPageVirtualizer._restore(focusRecord);
            focusRecord.inRange = false;
            const focusedLink = focusRecord.section.querySelector('a[href="#virtual-page-51"]');
            if (!focusedLink) throw new Error('Could not prepare a link for the keyboard-focus check');
            focusedLink.focus();
            if (!readerPageVirtualizer._isPinned(focusRecord) || await readerPageVirtualizer._virtualize(focusRecord)) {
              throw new Error('The virtualizer removed a page containing keyboard focus');
            }
            focusedLink.blur();
            document.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            if (readerPageVirtualizer._isPinned(focusRecord) || !await readerPageVirtualizer._virtualize(focusRecord)) {
              throw new Error('A page remained pinned after keyboard focus left it');
            }
            const oldLimits = {
              maxResidentPages: readerPageVirtualizer.maxResidentPages,
              edgePages: readerPageVirtualizer.edgePages,
              tailPages: readerPageVirtualizer.tailPages,
            };
            const selectionRecords = readerPageVirtualizer.records.slice(15, 18);
            if (selectionRecords.length !== 3) throw new Error('The fixture lacks three consecutive selectable pages');
            readerPageVirtualizer.maxResidentPages = 4;
            readerPageVirtualizer.edgePages = 0;
            readerPageVirtualizer.tailPages = 0;
            readerPageVirtualizer.setHoldAll(true);
            for (const record of selectionRecords) {
              record.inRange = false;
              await readerPageVirtualizer._restore(record);
            }
            const selectionStart = selectionRecords[0].section.querySelector('p')?.firstChild;
            const selectionEnd = selectionRecords[2].section.querySelector('p')?.firstChild;
            if (!selectionStart || !selectionEnd || selectionStart.nodeType !== Node.TEXT_NODE
                || selectionEnd.nodeType !== Node.TEXT_NODE) throw new Error('Could not prepare a cross-page text selection');
            const selection = window.getSelection();
            selection.removeAllRanges();
            const range = document.createRange();
            range.setStart(selectionStart, 0);
            range.setEnd(selectionEnd, selectionEnd.length);
            selection.addRange(range);
            document.dispatchEvent(new Event('selectionchange'));
            const selectedTextBeforeTrim = selection.toString();
            readerPageVirtualizer.setHoldAll(false);
            const selectionWait = Date.now() + 10000;
            const unrelatedRecords = readerPageVirtualizer.records.slice(1, 15);
            while (!unrelatedRecords.some((record) => record.virtual) && Date.now() < selectionWait) {
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            if (!unrelatedRecords.some((record) => record.virtual)) throw new Error('The selection test did not trigger page trimming');
            const selectedPagesEvicted = selectionRecords.map((record) => record.virtual);
            const selectedTextAfterTrim = selection.toString();
            if (selectedPagesEvicted.some(Boolean) || selectedTextAfterTrim !== selectedTextBeforeTrim) {
              throw new Error('Trimming changed a selection spanning three pages: ' + JSON.stringify({
                selectedPagesEvicted, beforeLength: selectedTextBeforeTrim.length, afterLength: selectedTextAfterTrim.length,
              }));
            }
            selection.removeAllRanges();
            document.dispatchEvent(new Event('selectionchange'));
            readerPageVirtualizer._scheduleTrim();
            const collapseWait = Date.now() + 10000;
            while (!selectionRecords.some((record) => record.virtual) && Date.now() < collapseWait) {
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            if (!selectionRecords.some((record) => record.virtual)) throw new Error('Pages stayed pinned after the selection was collapsed');
            readerPageVirtualizer.maxResidentPages = oldLimits.maxResidentPages;
            readerPageVirtualizer.edgePages = oldLimits.edgePages;
            readerPageVirtualizer.tailPages = oldLimits.tailPages;
            const restored = readerPageVirtualizer.getStats();
            clearTimeout(timeout);
            readerPageVirtualizer.dispose();
            readerPageVirtualizer = null;
            resolve({ initial, evicted, restored, revealAnchorCalls: clickRevealCalls, denseTargets: activeTargets,
              selectedTextLength: selectedTextBeforeTrim.length, selectedPagesEvicted,
              restoreFallbackSourceChars: restoreFailureRecord.section.querySelector('pre.reader-page-source-fallback')?.textContent.length || 0 });
          } catch (error) { clearTimeout(timeout); reject(error); }
        }, { once: true });
        reader.showDocument('', 'reader-page-virtualizer.md', 'reader-page-virtualizer-id', '', false,
          { documentStore: store });
      })`);
      assert.ok(virtualizedReader.initial.pages >= 30);
      assert.ok(virtualizedReader.evicted.virtualPages > 0);
      assert.ok(virtualizedReader.evicted.compressedBytes > 0);
      assert.equal(virtualizedReader.restored.virtualPages > 0, true,
        'restoring a fragment page leaves the rest of the document evicted');
      assert.equal(virtualizedReader.revealAnchorCalls, 1, 'a reader fragment link restores its evicted destination');
      safeLog('log', `Focused reader page virtualization check passed (${virtualizedReader.evicted.virtualPages} pages compressed).`);
      return;
    }
    if (process.env.MV_LARGE_TABLE_CELL_ONLY === '1') {
      await checkLargeMultilineTableCell(window);
      safeLog('log', 'Focused large multiline table-cell check passed.');
      return;
    }
    if (process.env.MV_LARGE_SOURCE_LIST_ONLY === '1') {
      await checkSourceListIndentIsScoped(window);
      safeLog('log', 'Focused large-source list-indentation check passed.');
      return;
    }
    if (process.env.MV_LOCALE_ONLY === '1') {
      await checkLocalizedInterface(window, indexFile);
      safeLog('log', 'Focused localized-interface check passed.');
      return;
    }
    // Run the large source-formatting regression without the full suite's cumulative document fixtures.
    if (process.env.MV_SOURCE_INLINE_ONLY === '1') {
      const sourceInlineResult = await evaluate(window, `(() => {
        const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
        const plain = Array.from({ length: 6000 }, (_, index) => 'row-' + String(index).padStart(5, '0') + '-wide').join('\\n');
        const codeMarker = String.fromCharCode(96);
        reader.showDocument(plain, 'source-inline-large.md'); toggle.click();
        document.querySelector('.editor-views [data-view="source"]').click();
        const source = document.querySelector('#markdownSource');
        window.__originalStringMatchAll = String.prototype.matchAll;
        window.__largeInlineMatchAllCalls = 0;
        String.prototype.matchAll = function(...args) {
          const value = String(this);
          const stack = new Error().stack || '';
          if (value.length > 65536
              && (value.startsWith('row-00000') || value.startsWith('**row-00000-wide**')
                || (value.charCodeAt(0) === 96 && value.startsWith('row-00000', 1)))
              && stack.split('\\n')[2]?.includes('at sourceInlineToggle ')) {
            window.__largeInlineMatchAllCalls += 1;
            window.__largeInlineMatchAllStack = stack;
          }
          return window.__originalStringMatchAll.apply(this, args);
        };
        source.focus(); source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="bold"]').click();
        const applied = source.value.startsWith('**row-00000-wide**\\n**row-00001-wide**')
          && source.value.endsWith('**row-05999-wide**');
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="bold"]').click();
        const removed = source.value === plain;
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="code"]').click();
        const codeApplied = source.value.startsWith(codeMarker + 'row-00000-wide' + codeMarker + '\\n'
          + codeMarker + 'row-00001-wide' + codeMarker) && source.value.endsWith(codeMarker + 'row-05999-wide' + codeMarker);
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="code"]').click();
        const codeRemoved = source.value === plain;
        const matchAllCalls = window.__largeInlineMatchAllCalls;
        const matchAllStack = window.__largeInlineMatchAllStack || null;
        delete window.__largeInlineMatchAllStack;
        String.prototype.matchAll = window.__originalStringMatchAll;
        delete window.__originalStringMatchAll;
        document.querySelector('.editor-views [data-view="visual"]').click();
        toggle.click();
        return { applied, removed, codeApplied, codeRemoved, matchAllCalls, matchAllStack };
      })()`);
      assert.deepEqual(sourceInlineResult,
        { applied: true, removed: true, codeApplied: true, codeRemoved: true, matchAllCalls: 0, matchAllStack: null });
      safeLog('log', 'Focused large source inline-formatting check passed.');
      return;
    }
    await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('# Find page coordinates', 'reader-find-pages.md');
      currentDocument.batched = true;
      const output = document.querySelector('#markdownOutput');
      output.replaceChildren();
      for (let page = 0; page < 4; page++) {
        const section = document.createElement('section');
        const heading = document.createElement('h2');
        heading.textContent = 'Page ' + page;
        const paragraph = document.createElement('p');
        paragraph.append('marker '.repeat(25_000));
        section.append(heading, paragraph);
        output.append(section);
      }
      const search = document.querySelector('#searchInput');
      search.value = 'marker';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, 'searchMatchCount === 100000', 'reader Find counts all four pages');
    const remountedFindResult = await evaluate(window, `(() => {
      const page = document.querySelector('#markdownOutput').children[2];
      setActiveSearchMatch(65000, { scroll: false });
      const original = page.querySelector('p');
      const oldText = original.firstChild;
      const replacement = original.cloneNode(true);
      original.replaceWith(replacement);
      setActiveSearchMatch(65000, { scroll: false });
      const range = [...CSS.highlights.get('markdown-search-active')][0];
      const result = { count: searchMatchCount, index: activeSearchMatchIndex, offset: range.startOffset,
        text: range.toString(), replacement: range.startContainer === replacement.firstChild && !oldText.isConnected };
      const search = document.querySelector('#searchInput');
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      return result;
    })()`);
    assert.deepEqual(remountedFindResult, { count: 100000, index: 65000, offset: 105000, text: 'marker', replacement: true },
      'a dense Find checkpoint can navigate into a replacement page without a second full scan');
    if (process.env.MV_READER_FIND_PAGES_ONLY === '1') {
      safeLog('log', 'Reader Find checkpoint replay after page replacement passed.');
      return;
    }
    if (process.env.MV_STREAMED_CODE_ONLY === '1') {
      const streamedCode = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const fence = String.fromCharCode(96).repeat(3);
        const source = '# Before code\\n\\n' + fence + 'js\\n' + String.fromCodePoint(0x1f600).repeat(525_000)
          + '\\n' + fence + '\\n\\n# After code\\n';
        const store = { length: source.length, revision: 0, canEdit: true, needsDocumentContext: false,
          ready: Promise.resolve(), async readTextRange(start, end) { return source.slice(start, end); },
          async replaceRange() { throw new Error('The mapping check does not edit source'); }, async dispose() {} };
        window.desktop.beginSave = async () => ({ status: 'ready', saveId: 'streamed-code-map' });
        window.desktop.writeSaveChunk = async () => true;
        window.desktop.commitSave = async () => ({ status: 'saved' });
        window.desktop.cancelSave = async () => true;
        const timer = setTimeout(() => reject(new Error('Streamed code source-map check timed out')), 30000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timer); reject(new Error(event.detail?.message || 'Streamed code rendering failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', () => {
          const code = document.querySelector('#markdownOutput pre > code.large-code-streamed');
          const segments = [...(code?.children || [])];
          const bodyStart = source.indexOf(fence + 'js\\n') + (fence + 'js\\n').length;
          const expectedEnd = source.indexOf(fence + '\\n\\n# After code\\n');
          let sourceCursor = bodyStart, visibleCursor = 0;
          const rangesValid = segments.length > 1 && segments.every((segment) => {
            const start = Number(segment.dataset.sourceStart), end = Number(segment.dataset.sourceEnd);
            const visibleStart = Number(segment.dataset.visibleStart), visibleEnd = Number(segment.dataset.visibleEnd);
            const text = segment.firstChild?.data || '';
            const first = text.charCodeAt(0), last = text.charCodeAt(text.length - 1);
            const valid = start === sourceCursor && visibleStart === visibleCursor
              && end - start === visibleEnd - visibleStart && end - start === text.length
              && !(first >= 0xdc00 && first <= 0xdfff) && !(last >= 0xd800 && last <= 0xdbff);
            sourceCursor = end; visibleCursor = visibleEnd; return valid;
          });
          const segment = segments[0];
          const textNode = segment?.firstChild;
          const selection = window.getSelection();
          selection?.setBaseAndExtent(textNode, 100, textNode, 104);
          const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
          const original = prototype.openSelection;
          const calls = [];
          prototype.openSelection = async function(anchor, focus, direction) {
            calls.push({ anchor, focus, direction }); return original.call(this, anchor, focus, direction);
          };
          document.querySelector('#editorToggle').click();
          const finish = () => {
            const toggle = document.querySelector('#editorToggle');
            const field = document.querySelector('#markdownSource');
            if (!document.body.classList.contains('is-editing') || !field.value.length || toggle.disabled) {
              setTimeout(finish, 10); return;
            }
            clearTimeout(timer);
            const result = { rangesValid, bodyStart, bodyEnd: sourceCursor, expectedEnd,
              visibleLength: visibleCursor, textLength: code?.textContent.length,
              after: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent,
              selectedText: field.value.slice(field.selectionStart, field.selectionEnd),
              selectedStart: calls[0]?.anchor, selectedEnd: calls[0]?.focus };
            prototype.openSelection = original;
            resolve(result);
          };
          setTimeout(finish, 0);
        }, { once: true });
        reader.showDocument('', 'streamed-code-map.md', 'streamed-code-map-id', '', false, { documentStore: store });
      })`);
      assert.equal(streamedCode.rangesValid, true, 'streamed code segments retain contiguous source and visible offsets');
      assert.equal(streamedCode.bodyEnd, streamedCode.expectedEnd, 'code source mapping excludes the closing fence');
      assert.equal(streamedCode.visibleLength, streamedCode.textLength, 'code mapping covers the full UTF-16 body');
      assert.equal(streamedCode.after, 'After code', 'Markdown after streamed code continues to render');
      assert.equal(streamedCode.selectedText, '😀😀', 'a reader selection within streamed code survives Edit entry');
      assert.equal(streamedCode.selectedStart, streamedCode.bodyStart + 100,
        'streamed code reader selection maps to its exact document-wide source start');
      assert.equal(streamedCode.selectedEnd, streamedCode.bodyStart + 104,
        'streamed code reader selection maps to its exact document-wide source end');
      safeLog('log', 'Focused streamed-code source-map check passed.');
      return;
    }
    if (process.env.MV_STREAM_FOOTNOTE_ONLY === '1') {
      const streamedFootnote = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const fence = String.fromCharCode(96).repeat(3);
        const source = '[go][later]\\n\\n'
          + ('streamed body\\n\\n').repeat(7000)
          + '\\nFootnote reference [^shared].\\n\\n'
          + 'Repeated reference: ' + '[^shared] '.repeat(299) + '\\n\\n'
          + '[later]: https://example.test/target\\n\\n'
          + '[^shared]: Streamed note body.\\n'
          + '    ' + fence + 'js\\n'
          + '    const footer = true;\\n'
          + '    ' + fence + '\\n'
          + '    | left | right |\\n    | --- | --- |\\n    | one | two |\\n'
          + '    \\n    Final sentence after the table.\\n';
        const store = { length: source.length, revision: 0, needsDocumentContext: true, canEdit: false,
          ready: Promise.resolve(), async readTextRange(start, end) { return source.slice(start, end); },
          async dispose() {} };
        const timer = setTimeout(() => reject(new Error('Streamed footnote UI check timed out')), 20000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timer); reject(new Error(event.detail?.message || 'Streamed footnote rendering failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', () => {
          clearTimeout(timer);
          const output = document.querySelector('#markdownOutput');
          const note = output.querySelector('.footnotes .footnote-item');
          const OriginalWorker = window.Worker;
          let backlinkBatchSeen = false;
          let footerAckHeld = false;
          window.Worker = new Proxy(OriginalWorker, {
            construct(target, args, newTarget) {
              const worker = Reflect.construct(target, args, newTarget);
              const postMessage = worker.postMessage.bind(worker);
              worker.addEventListener('message', ({ data }) => {
                if (data.type === 'stream-footnote-backlinks') backlinkBatchSeen = true;
              });
              worker.postMessage = (message, ...rest) => {
                if (message.type === 'stream-footer-next' && backlinkBatchSeen) {
                  backlinkBatchSeen = false;
                  footerAckHeld = true;
                  document.querySelector('#cancelPrint').click();
                  return;
                }
                return postMessage(message, ...rest);
              };
              return worker;
            },
          });
          const printCallsBeforeCancel = window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length;
          const cancelTimer = setTimeout(() => reject(new Error('Footer-batch print cancellation timed out')), 20000);
          void reader.printDocument().then(() => {
            clearTimeout(cancelTimer);
            window.Worker = OriginalWorker;
            const footerCancellation = {
              heldAck: footerAckHeld,
              platformCalls: window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length
                - printCallsBeforeCancel,
              readerBacklinks: note?.querySelectorAll('.footnote-backref').length || 0,
            };
            window.__footnotePrint = null;
            window.__footnotePrintOriginal = window.desktop.printMarkdown;
            window.desktop.printMarkdown = async function(...args) {
              const printed = document.querySelector('#printDocument .footnote-item');
              window.__footnotePrint = {
                backlinks: printed?.querySelectorAll('.footnote-backref').length || 0,
                backlinkParent: printed?.querySelector('.footnote-backref')?.parentElement?.tagName || '',
                table: Boolean(printed?.querySelector('table')),
                code: printed?.querySelector('pre > code')?.textContent || '',
              };
              return window.__footnotePrintOriginal.apply(this, args);
            };
            const progress = document.querySelector('#printProgress');
            const progressValues = [];
            let progressValue = progress.value;
            Object.defineProperty(progress, 'value', { configurable: true,
              get() { return progressValue; }, set(next) { progressValue = next; progressValues.push(next); } });
            const printTimer = setTimeout(() => reject(new Error('Streamed footnote Print check timed out')), 20000);
            void reader.printDocument().then(() => {
              clearTimeout(printTimer);
              window.desktop.printMarkdown = window.__footnotePrintOriginal;
              resolve({
                noteText: note?.textContent || '',
                backlinks: note?.querySelectorAll('.footnote-backref').length || 0,
                backlinkParent: note?.querySelector('.footnote-backref')?.parentElement?.tagName || '',
                link: output.querySelector('a[href="https://example.test/target"]')?.getAttribute('href') || '',
                codeControls: Boolean(note?.querySelector('pre .code-block-controls')),
                tableScroll: Boolean(note?.querySelector('.markdown-table-scroll table')),
                footerCancellation,
                print: window.__footnotePrint,
                printProgress: progressValues,
              });
            }, (error) => {
              clearTimeout(printTimer);
              window.desktop.printMarkdown = window.__footnotePrintOriginal;
              reject(error);
            });
          }, (error) => {
            clearTimeout(cancelTimer);
            window.Worker = OriginalWorker;
            reject(error);
          });
        }, { once: true });
        reader.showDocument('', 'streamed-footnote.md', 'streamed-footnote-id', '', false, { documentStore: store });
      })`);
      assert.match(streamedFootnote.noteText, /Streamed note body/);
      assert.equal(streamedFootnote.backlinks, 300, 'the streamed note receives every reference backlink');
      assert.equal(streamedFootnote.backlinkParent, 'P', 'the backlink is appended inside the note paragraph');
      assert.equal(streamedFootnote.link, 'https://example.test/target', 'collect/render passes preserve forward links');
      assert.equal(streamedFootnote.codeControls, true, 'Reader adds code controls to streamed footnote code');
      assert.equal(streamedFootnote.tableScroll, true, 'Reader contains a wide table inside a streamed footnote');
      assert.equal(streamedFootnote.footerCancellation.heldAck, true,
        'Print cancellation stops the worker between acknowledged backlink batches');
      assert.equal(streamedFootnote.footerCancellation.platformCalls, 0,
        'cancelled footer preparation does not open the system print dialog');
      assert.equal(streamedFootnote.footerCancellation.readerBacklinks, 300,
        'cancelling Print leaves the Reader footer intact');
      assert.equal(streamedFootnote.print.backlinks, 300, 'store-backed Print attaches every backlink batch');
      assert.equal(streamedFootnote.print.backlinkParent, 'P', 'Print keeps backlinks inside the final note paragraph');
      assert.equal(streamedFootnote.print.table, true, 'Print keeps a table inside the streamed note');
      assert.match(streamedFootnote.print.code, /const footer = true/);
      assert.ok(streamedFootnote.printProgress.length >= 2
        && streamedFootnote.printProgress.every((value, index, values) => value >= 0 && value <= 1
          && (!index || value >= values[index - 1]))
        && streamedFootnote.printProgress.at(-1) === 1,
      'Print footer progress stays monotonic and reaches completion');
      safeLog('log', 'Focused streamed-footnote Reader integration check passed.');
      return;
    }

    const click = async (selector) => evaluate(window, `document.querySelector(${JSON.stringify(selector)}).click()`);
    const checkTitle = async (expected, message) => assert.equal(await evaluate(window, 'document.title'), expected, message);
    const calls = async (name) => evaluate(window, `window.__desktopFixture.calls.filter(([call]) => call === ${JSON.stringify(name)}).length`);
    const key = async (value, modifiers = {}) => evaluate(window,
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(value)}, bubbles: true, cancelable: true, ctrlKey: ${Boolean(modifiers.ctrlKey)}, metaKey: ${Boolean(modifiers.metaKey)}, shiftKey: ${Boolean(modifiers.shiftKey)} }))`);
    const editSource = async (text) => evaluate(window, `(() => { const source = document.querySelector('#markdownSource'); source.value = ${JSON.stringify(text)}; source.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const pagedEditOnly = process.env.MV_PAGED_EDIT_ONLY === '1';
    if (!pagedEditOnly) {

    assert.equal(await calls('getInitialDocument'), 1, 'startup UI path requests its initial document');
    await window.loadFile(indexFile, { query: { previewLocale: 'fr', testRendererRecovery: '1' } });
    await waitFor(window, 'window.__rendererRecoveryNotice && window.__desktopFixture.calls.some(([name]) => name === "acknowledgeRendererRecovery")',
      'renderer recovery notice and acknowledgment');
    assert.equal(await evaluate(window, 'window.__rendererRecoveryNotice'), await evaluate(window,
      "interfaceText('Markdown Vision restarted after the document view stopped unexpectedly. The original file remains on disk; unsaved edits could not be recovered.')"),
    'renderer failure notice uses the active interface language');
    await window.loadFile(indexFile);
    await waitFor(window, 'window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'renderer initialization after recovery notice');
    assert.equal(await evaluate(window, 'document.querySelector("#fontInput").value'), 'Arboryx');
    assert.equal(await evaluate(window, 'document.querySelector("#monoFontInput").value'), 'Arboryx Mono');
    const measureReadingLayout = () => evaluate(window, `(() => {
      const page = document.querySelector('#markdownOutput');
      const viewport = document.querySelector('#readerShell');
      const style = getComputedStyle(page);
      return { size: parseFloat(style.fontSize), limit: parseFloat(style.maxWidth),
        width: page.getBoundingClientRect().width, viewport: viewport.clientWidth,
        horizontalOverflow: viewport.scrollWidth > viewport.clientWidth };
    })()`);
    await evaluate(window, "window.markdownVisionReader.showDocument('A responsive reading column.', 'layout.md')");
    assert.equal(await evaluate(window, "document.querySelector('#autoFontSize').checked && document.querySelector('#autoReadingWidth').checked"), true);
    window.setContentSize(420, 400);
    await waitFor(window, 'innerWidth === 420', 'compact reading window');
    const compact = await measureReadingLayout();
    assert.equal(compact.horizontalOverflow, false);
    assert.ok(compact.width < compact.viewport && compact.width > compact.viewport * .85, 'compact reader uses the available width');
    window.setContentSize(1280, 750);
    await waitFor(window, 'innerWidth === 1280', 'wide reading window');
    const wide = await measureReadingLayout();
    assert.ok(wide.size > compact.size && wide.limit > compact.limit, 'automatic settings scale with window width');
    assert.ok(wide.width < wide.viewport * .8, 'wide window keeps a readable column');
    const packetPath = path.join(path.dirname(sourceRoot), 'LOCALIZATION-REVIEW-PACKET.md');
    if (fs.existsSync(packetPath)) {
      const packet = fs.readFileSync(packetPath, 'utf8');
      await evaluate(window, `window.markdownVisionReader.showDocument(${JSON.stringify(packet)}, 'LOCALIZATION-REVIEW-PACKET.md')`);
      await waitFor(window, 'document.querySelector("#markdownOutput .large-markdown-section .markdown-table-scroll")',
        'streamed localization review table');
      const geometry = await evaluate(window, `(() => {
        const section = document.querySelector('#markdownOutput .large-markdown-section:has(.markdown-table-scroll)');
        const wrap = section.querySelector('.markdown-table-scroll');
        const table = wrap.querySelector('table'), cell = table.querySelector('th');
        cell.scrollIntoView({ block: 'center', inline: 'nearest' });
        const body = document.querySelector('#markdownOutput'), shell = document.querySelector('#readerShell');
        const point = cell.getBoundingClientRect(), clip = wrap.getBoundingClientRect();
        const x = Math.max(point.left + 4, clip.left + 4, 4);
        const y = Math.max(point.top + 4, 65);
        const hit = document.elementFromPoint(x, y);
      return { visibility: getComputedStyle(section).contentVisibility,
        overflowClipMargin: getComputedStyle(section).overflowClipMargin, x, cellLeft: point.left,
          wrapperLeft: clip.left, shellLeft: shell.getBoundingClientRect().left, shellRight: shell.getBoundingClientRect().right,
          wrapperRight: clip.right, bodyLeft: body.getBoundingClientRect().left, hit: !!hit && (cell === hit || cell.contains(hit)) };
      })()`);
      assert.equal(geometry.visibility, 'auto', 'off-screen streamed table sections defer layout');
      assert.notEqual(geometry.overflowClipMargin, '0px', 'viewport-wide table overflow remains visible under paint containment');
      assert.ok(geometry.wrapperLeft >= geometry.shellLeft - 1 && geometry.wrapperRight <= geometry.shellRight + 1,
        'streamed table wrapper stays within the reading viewport: ' + JSON.stringify(geometry));
      assert.ok(geometry.hit, 'first table column is visible and hit-testable: ' + JSON.stringify(geometry));
      await evaluate(window, `window.markdownVisionReader.showDocument('A responsive reading column.', 'layout.md')`);
    }
    window.setContentSize(1000, 750);
    await waitFor(window, 'innerWidth === 1000', 'normal reading window');
    const defaultToolbar = await evaluate(window, `(() => {
      const toolbar = document.querySelector('.toolbar');
      const controls = [...toolbar.querySelectorAll(':scope > button:not([hidden]), :scope > .about-menu > summary')]
        .map((control) => control.getBoundingClientRect().toJSON());
      return { viewport: innerWidth, width: toolbar.clientWidth, contentWidth: toolbar.scrollWidth, controls };
    })()`);
    assert.ok(defaultToolbar.contentWidth <= defaultToolbar.width + 1,
      'default toolbar icons fit without horizontal overflow');
    assert.ok(defaultToolbar.controls.every((control) => control.left >= -1 && control.right <= defaultToolbar.viewport + 1),
      'every default toolbar icon remains visible in the window');
    assert.equal(await evaluate(window, `Promise.all([
      document.fonts.load('400 18px "Arboryx"'),
      document.fonts.load('italic 700 18px "Arboryx"'),
      document.fonts.load('400 18px "Arboryx Mono"')
    ]).then(faces => faces.every(group => group.length && group.every(face => face.status === 'loaded')))`), true,
    'bundled fonts and bold italic face load successfully');
    await evaluate(window, `Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copiedCode = text; } } }); window.markdownVisionReader.showDocument('~~~js\\nconst value = "hello";\\n~~~\\n\\n    indented <text>\\n', 'copy.md');`);
    assert.equal(await evaluate(window, 'document.querySelectorAll("#markdownOutput pre .code-copy-button").length'), 2, 'fenced and indented blocks have copy buttons');
    await click('#markdownOutput pre:first-of-type .code-copy-button');
    await waitFor(window, 'window.__copiedCode === \'const value = "hello";\'', 'copying fenced code');
    await evaluate(window, 'document.querySelectorAll("#markdownOutput pre .code-copy-button")[1].click()');
    await waitFor(window, 'window.__copiedCode === "indented <text>\\n"', 'copying indented code exactly');
    await evaluate(window, `window.__originalExecCommand = document.execCommand.bind(document); document.execCommand = command => { if (command !== 'copy') return false; window.__fallbackCopy = document.activeElement.value; return true; }; navigator.clipboard.writeText = async () => { throw Error('Clipboard API unavailable'); }; void 0;`);
    await click('#markdownOutput pre:first-of-type .code-copy-button');
    await waitFor(window, 'window.__fallbackCopy === \'const value = "hello";\'', 'clipboard fallback');
    await evaluate(window, `document.execCommand = window.__originalExecCommand; navigator.clipboard.writeText = async text => { window.__copiedCode = text; }; void 0;`);
    const copyLayout = await evaluate(window, `(() => {
      window.markdownVisionReader.showDocument('~~~\\n' + 'M'.repeat(60) + '\\n~~~\\n', 'layout.md');
      const pre = document.querySelector('#markdownOutput pre');
      const code = pre.querySelector('code');
      const button = pre.querySelector('.code-copy-button');
      const lineWidth = code.getBoundingClientRect().width;
      pre.style.width = (lineWidth + parseFloat(getComputedStyle(pre).paddingLeft) + parseFloat(getComputedStyle(pre).paddingRight) + 4) + 'px';
      const near = { button: button.getBoundingClientRect().toJSON(), code: code.getBoundingClientRect().toJSON(), overflow: pre.scrollWidth > pre.clientWidth };
      pre.style.minWidth = '0';
      pre.style.width = '160px';
      const before = button.getBoundingClientRect().toJSON();
      const codeTop = code.getBoundingClientRect().top;
      const overflow = pre.scrollWidth > pre.clientWidth;
      const trackHeight = pre.offsetHeight - pre.clientHeight;
      const clearance = pre.getBoundingClientRect().top + pre.clientHeight - code.getBoundingClientRect().bottom;
      pre.scrollLeft = pre.scrollWidth;
      const after = button.getBoundingClientRect().toJSON();
      return { near, before, after, codeTop, overflow, trackHeight, clearance };
    })()`);
    assert.equal(copyLayout.near.overflow, false, 'nearly full code block does not scroll');
    assert.ok(copyLayout.near.code.top >= copyLayout.near.button.bottom, 'copy icon does not cover a nearly full line');
    assert.equal(copyLayout.overflow, true, 'long code block scrolls');
    assert.ok(copyLayout.trackHeight > 0 && copyLayout.clearance > 0, 'horizontal scrollbar has a separate track below reader code');
    assert.ok(copyLayout.codeTop >= copyLayout.before.bottom, 'copy icon does not cover an overflowing line');
    assert.ok(Math.abs(copyLayout.before.right - copyLayout.after.right) < 2, 'copy icon stays at the right while scrolling');
    assert.equal(await evaluate(window, 'document.querySelectorAll("#printDocument .code-copy-button").length'), 0, 'print output has no copy controls');
    await evaluate(window, `(() => { window.markdownVisionReader.showDocument('First **bold** text.\\n\\nRepeat line.\\n\\nRepeat line.\\n', 'position.md'); const node = document.querySelectorAll('#markdownOutput p')[2].firstChild; window.getSelection().collapse(node, 6); document.dispatchEvent(new Event('selectionchange')); })()`);
    await click('#editorToggle');
    const editorHeader = await evaluate(window, `(() => {
      const topbar = document.querySelector('.topbar').getBoundingClientRect();
      const toolbar = document.querySelector('.toolbar').getBoundingClientRect();
      const tools = document.querySelector('#editorTools').getBoundingClientRect();
      const toolsNode = document.querySelector('#editorTools');
      const toolsStyle = getComputedStyle(toolsNode);
      const row = document.querySelector('.editor-tool-row').getBoundingClientRect();
      const editorHeader = document.querySelector('.editor-header').getBoundingClientRect();
      const workspace = document.querySelector('#editorWorkspace').getBoundingClientRect();
      const toggle = document.querySelector('#editorToggle').getBoundingClientRect();
      return { topbarHeight: topbar.height, toolbarTop: toolbar.top, toolbarBottom: toolbar.bottom,
        toolsTop: tools.top, toolsHeight: tools.height, topbarBottom: topbar.bottom,
        toolsBottom: tools.bottom, toolsOffsetTop: toolsNode.offsetTop, toolsPosition: toolsStyle.position,
        toolsTransform: toolsStyle.transform, rowTop: row.top, rowBottom: row.bottom,
        editorHeaderTop: editorHeader.top, editorHeaderBottom: editorHeader.bottom,
        workspaceTop: workspace.top, toggleBottom: toggle.bottom };
    })()`);
    assert.equal(editorHeader.topbarHeight, 82, 'the editing header grows to contain both toolbar rows');
    assert.equal(editorHeader.toolsHeight, 72, 'the formatting controls occupy two complete rows');
    assert.ok(editorHeader.toolsTop >= editorHeader.editorHeaderTop && editorHeader.toolsBottom <= editorHeader.editorHeaderBottom,
      `the formatting rows remain inside the editor header: ${JSON.stringify(editorHeader)}`);
    assert.ok(editorHeader.toggleBottom <= editorHeader.topbarBottom,
      `the Visual toggle remains inside the top bar: ${JSON.stringify(editorHeader)}`);
    assert.equal(editorHeader.workspaceTop, editorHeader.topbarBottom, 'the editor workspace starts below the expanded header');
    window.setContentSize(464, 750);
    await waitFor(window, 'innerWidth === 464', 'compact editing window');
    const compactFormattingRows = await evaluate(window, `Array.from(document.querySelectorAll('.editor-tool-row'), row => {
      const bounds = row.getBoundingClientRect();
      const buttons = Array.from(row.querySelectorAll('button'), button => button.getBoundingClientRect());
      return { width: row.clientWidth, contentWidth: row.scrollWidth,
        buttonsInside: buttons.every(button => button.left >= bounds.left - 1 && button.right <= bounds.right + 1) };
    })`);
    assert.equal(compactFormattingRows.length, 2, 'both formatting rows exist in the compact editor');
    assert.ok(compactFormattingRows.every(row => row.contentWidth <= row.width + 1 && row.buttonsInside),
      `all formatting buttons fit in the compact editing window: ${JSON.stringify(compactFormattingRows)}`);
    window.setContentSize(1000, 750);
    await waitFor(window, 'innerWidth === 1000', 'normal editing window');
    assert.equal(await evaluate(window, 'window.getSelection().focusNode?.parentElement?.textContent'), 'Repeat line.', 'edit opens in the selected repeated paragraph');
    assert.equal(await evaluate(window, 'window.getSelection().focusOffset'), 6, 'edit retains the character position');
    assert.equal(await evaluate(window, 'Array.from(document.querySelectorAll("#editorPreview [data-visual-block]")).indexOf(window.getSelection().focusNode.parentElement)'), 2, 'second repeated paragraph remains selected');
    await click('.editor-views [data-view="source"]');
    await click('#editorToggle');
    await evaluate(window, `(() => { const node = document.querySelector('#markdownOutput strong').firstChild; window.getSelection().collapse(node, 2); document.dispatchEvent(new Event('selectionchange')); })()`);
    await click('#editorToggle');
    assert.equal(await evaluate(window, 'document.activeElement.id'), 'markdownSource', 'Markdown mode receives focus');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").selectionStart'), 'First **bo'.length, 'formatted reader text maps to Markdown source');
    await click('.editor-views [data-view="visual"]');
    await click('#editorToggle');
    await evaluate(window, `(() => { window.markdownVisionReader.showDocument('~~~\\ncode text\\n~~~\\n', 'position-code.md'); const node = document.querySelector('#markdownOutput pre code').firstChild; window.getSelection().collapse(node, 4); document.dispatchEvent(new Event('selectionchange')); })()`);
    await click('#editorToggle');
    assert.equal(await evaluate(window, 'window.getSelection().focusNode?.parentElement?.tagName'), 'CODE', 'code block receives edit focus');
    assert.equal(await evaluate(window, 'window.getSelection().focusOffset'), 4, 'code block caret retains its position');
    await click('#editorToggle');
    await evaluate(window, `(() => { window.markdownVisionReader.showDocument('~~~js\\ncode text\\n~~~\\n', 'position-code-language.md'); const node = document.querySelector('#markdownOutput pre code').firstChild; window.getSelection().collapse(node, 4); document.dispatchEvent(new Event('selectionchange')); })()`);
    await click('#editorToggle');
    assert.equal(await evaluate(window, 'document.activeElement.classList.contains("visual-code-editor")'), true, 'language-marked code receives edit focus');
    assert.equal(await evaluate(window, 'document.activeElement.selectionStart'), 4, 'language-marked code retains the character position');
    await click('#editorToggle');
    await click('#themeButton');
    await evaluate(window, `window.__desktopFixture.resolvePreferences({ theme: 'dark', font: 'Georgia', monoFont: 'Consolas', size: '20', line: '1.8', width: '800' })`);
    await waitFor(window, 'document.documentElement.dataset.theme === "light" && document.querySelector("#fontSize").value === "20" && document.querySelector("#lineHeight").value === "1.8" && document.querySelector("#readingWidth").value === "800"', 'late native preference restore without overwriting a newer theme change');
    assert.equal(await evaluate(window, 'document.querySelector("#fontInput").value'), 'Georgia');
    assert.equal(await evaluate(window, 'document.querySelector("#monoFontInput").value'), 'Consolas');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, value]) => name === "savePreferences" && value.theme === "light" && value.size === "20" && value.width === "800")', 'persisting merged preferences');
    window.setContentSize(420, 400);
    await waitFor(window, 'innerWidth === 420', 'compact window with manual settings');
    const manual = await measureReadingLayout();
    assert.equal(manual.size, 20);
    assert.equal(manual.limit, 800);
    assert.equal(manual.horizontalOverflow, false, 'manual page width is capped by the available space');
    await click('#autoFontSize');
    await click('#autoReadingWidth');
    const reset = await measureReadingLayout();
    assert.equal(reset.size, compact.size, 'switching back to automatic restores responsive text sizing');
    assert.equal(reset.limit, compact.limit, 'switching back to automatic restores responsive width');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, value]) => name === "savePreferences" && value.size === "auto" && value.width === "auto")', 'persisting automatic settings');
    window.setContentSize(1000, 750);
    await waitFor(window, 'innerWidth === 1000', 'restored reading window');
    await evaluate(window, `(() => {
      const open = window.desktop.openMarkdownFile;
      const bytes = new TextEncoder().encode('Start 😀 and finish');
      const reads = [];
      let release;
      const hold = new Promise((resolve) => { release = resolve; });
      window.__rangeFixture = { reads, release, closed: [], restore() {
        window.desktop.openMarkdownFile = open;
        delete window.desktop.readDocumentRange;
        delete window.desktop.closeDocumentReadSession;
      }};
      window.desktop.openMarkdownFile = async () => ({
        name: 'ranged.md', fileSession: { id: 'test-session', byteLength: bytes.length, chunkBytes: 8 }
      });
      window.desktop.readDocumentRange = async (id, offset) => {
        reads.push([id, offset]);
        if (offset === 0) await new Promise((resolve) => setTimeout(resolve, 120));
        if (offset === 8) await hold;
        return bytes.slice(offset, offset + 8);
      };
      window.desktop.closeDocumentReadSession = async (id) => window.__rangeFixture.closed.push(id);
    })()`);
    await click('#openButton');
    await waitFor(window, 'window.__rangeFixture.reads.length === 2 && !document.querySelector("#documentOpenStatus").hidden',
      'range-backed document reports byte progress during an in-flight read');
    assert.equal(await evaluate(window, 'document.querySelector("#documentOpenProgress").value'),
      0.1 * 8 / Buffer.byteLength('Start 😀 and finish'), 'read progress reflects received bytes within its phase');
    await evaluate(window, 'window.__rangeFixture.release()');
    await waitFor(window, 'document.title === "ranged.md"', 'range-backed Open');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownOutput").textContent.trim()'), 'Start 😀 and finish');
    assert.deepEqual(await evaluate(window, 'window.__rangeFixture.closed'), ['test-session']);
    await evaluate(window, `(() => {
      const original = { open: window.desktop.openMarkdownFile,
        read: window.desktop.readDocumentRange, close: window.desktop.closeDocumentReadSession };
      const header = '[jump][late]\\n\\n';
      const filler = ('Readable paragraph. '.repeat(64) + '\\n\\n').repeat(800);
      const source = header + filler + '[late]: https://example.test/reference-target\\n';
      const bytes = new TextEncoder().encode(source);
      const chunkBytes = 64 * 1024;
      window.__rangedContextFixture = { source, bytes, reads: [], restore() {
        window.desktop.openMarkdownFile = original.open;
        window.desktop.readDocumentRange = original.read;
        window.desktop.closeDocumentReadSession = original.close;
      }};
      window.desktop.openMarkdownFile = async () => ({ name: 'ranged-context.md',
        fileSession: { id: 'ranged-context-session', byteLength: bytes.length, chunkBytes } });
      window.desktop.readDocumentRange = async (id, offset) => {
        window.__rangedContextFixture.reads.push(offset);
        return bytes.slice(offset, offset + chunkBytes);
      };
      window.desktop.closeDocumentReadSession = async () => {};
    })()`);
    await click('#openButton');
    await waitFor(window, `document.title === 'ranged-context.md'
      && document.querySelector('#markdownOutput a[href="https://example.test/reference-target"]')?.textContent === 'jump'`,
      'range-backed streaming preserves a forward reference link', 30000);
    const rangedContext = await evaluate(window, `({ sourceLength: window.__rangedContextFixture.source.length,
      reads: window.__rangedContextFixture.reads.length,
      closed: document.title === 'ranged-context.md' })`);
    assert.ok(rangedContext.sourceLength > 1_000_000, 'context handoff is exercised on batched file rendering');
    assert.ok(rangedContext.reads > 10, 'native file bytes are decoded over multiple ranges');
    assert.equal(rangedContext.closed, true);
    await evaluate(window, 'window.__rangedContextFixture.restore()');
    await evaluate(window, `(() => {
      const sourceLength = 256 * 1024 * 1024;
      const chunkBytes = 1024 * 1024;
      const original = {
        open: window.desktop.openMarkdownFile,
        read: window.desktop.readDocumentRange,
        close: window.desktop.closeDocumentReadSession,
      };
      const storeApi = window.MarkdownVisionOpenDocumentStore;
      const openStore = storeApi.OpenDocumentStore.open;
      const pattern = new TextEncoder().encode('Large document paragraph.\\n\\n');
      const chunk = new Uint8Array(chunkBytes);
      for (let offset = 0; offset < chunk.length; offset += pattern.length) {
        chunk.set(pattern.subarray(0, Math.min(pattern.length, chunk.length - offset)), offset);
      }
      const fixture = { sourceLength, reads: [], closed: [], firstBatch: false, editorDisabled: null,
        startedAt: performance.now(), firstPreviewMs: null, firstRenderedMs: null,
        previewProgress: null, firstRenderedProgress: null,
        searchEnabledAtPreview: null, previewSearchCount: null,
        onDocumentChange(event) {
          if (event.detail?.name === 'large-store.md' && event.detail.preview && fixture.firstPreviewMs === null) {
            fixture.firstPreviewMs = performance.now() - fixture.startedAt;
            fixture.previewProgress = document.querySelector('#documentOpenProgress').value;
            const search = document.querySelector('#searchInput');
            fixture.searchEnabledAtPreview = !search.disabled;
            search.value = 'Large document paragraph';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            fixture.previewSearchCount = document.querySelector('#searchCount').textContent;
          }
        },
        onRenderBatch() {
          if (fixture.firstRenderedProgress === null) {
            fixture.firstRenderedProgress = document.querySelector('#documentOpenProgress').value;
          }
        },
        restore() {
          window.desktop.openMarkdownFile = original.open;
          window.desktop.readDocumentRange = original.read;
          window.desktop.closeDocumentReadSession = original.close;
          storeApi.OpenDocumentStore.open = openStore;
          document.removeEventListener('markdownvision:largefirstbatch', fixture.cancelOnFirstBatch);
          document.removeEventListener('markdownvision:documentchanged', fixture.onDocumentChange);
          document.removeEventListener('markdownvision:largedocumentbatch', fixture.onRenderBatch);
        },
        cancelOnFirstBatch: () => {
          fixture.firstBatch = true;
          fixture.firstRenderedMs = performance.now() - fixture.startedAt;
          fixture.editorDisabled = document.querySelector('#editorToggle').disabled;
        }
      };
      storeApi.OpenDocumentStore.open = (...args) => {
        fixture.store = openStore(...args);
        return fixture.store;
      };
      window.__largeStoreFixture = fixture;
      document.addEventListener('markdownvision:largefirstbatch', fixture.cancelOnFirstBatch, { once: true });
      document.addEventListener('markdownvision:documentchanged', fixture.onDocumentChange);
      document.addEventListener('markdownvision:largedocumentbatch', fixture.onRenderBatch);
      window.desktop.openMarkdownFile = async () => ({
        name: 'large-store.md', fileSession: { id: 'large-store-session', byteLength: sourceLength, chunkBytes }
      });
      window.desktop.readDocumentRange = async (id, offset) => {
        fixture.reads.push([id, offset]);
        if (offset === 0) await new Promise((resolve) => setTimeout(resolve, 220));
        return offset + chunkBytes <= sourceLength ? chunk : chunk.subarray(0, sourceLength - offset);
      };
      window.desktop.closeDocumentReadSession = async (id) => fixture.closed.push(id);
    })()`);
    await click('#openButton');
    try {
      await waitFor(window, 'window.__largeStoreFixture.firstBatch', 'store-backed 256 MiB file open and first rendered page', 60000);
    } catch (error) {
      const state = await evaluate(window, `({ title: document.title, reads: window.__largeStoreFixture.reads.length,
        closed: window.__largeStoreFixture.closed, label: document.querySelector('#documentOpenLabel').textContent,
        phase: document.querySelector('#documentOpenStatus').dataset.phase,
        statusVisible: !document.querySelector('#documentOpenStatus').hidden,
        dialog: document.querySelector('#openErrorDialog').open,
        message: document.querySelector('#openErrorMessage').textContent,
        output: document.querySelector('#markdownOutput').textContent.slice(0, 80) })`);
      throw new Error(`${error.message}; state=${JSON.stringify(state)}`);
    }
    const cancelAvailability = await evaluate(window, `({ hidden: document.querySelector('#cancelDocumentRead').hidden,
      disabled: document.querySelector('#cancelDocumentRead').disabled })`);
    assert.deepEqual(cancelAvailability, { hidden: false, disabled: false }, 'Cancel remains available while paged rendering is active');
    await click('#cancelDocumentRead');
    try {
      await waitFor(window, 'window.__largeStoreFixture.closed.length === 1 && document.querySelector("#documentOpenStatus").dataset.phase === "partial"',
        'cancelling the large render releases its file session', 10000);
    } catch (error) {
      const state = await evaluate(window, `({ closed: window.__largeStoreFixture.closed,
        phase: document.querySelector('#documentOpenStatus').dataset.phase,
        statusVisible: !document.querySelector('#documentOpenStatus').hidden,
        cancelHidden: document.querySelector('#cancelDocumentRead').hidden,
        cancelDisabled: document.querySelector('#cancelDocumentRead').disabled,
        loading: currentDocument?.loading, partial: currentDocument?.partial,
        storeState: currentDocument?.documentStore?.state,
        storeDisposed: currentDocument?.documentStore?._disposed,
        sessionId: currentDocument?.documentStore?.closeSession?.toString(),
        operationCancel: activeDocumentOpen?.cancel?.toString(),
        sections: document.querySelectorAll('#markdownOutput .large-markdown-section').length })`);
      throw new Error(`${error.message}; state=${JSON.stringify(state)}`);
    }
    const largeStoreOpen = await evaluate(window, `({ title: document.title, reads: window.__largeStoreFixture.reads.length,
      firstOffset: window.__largeStoreFixture.reads[0]?.[1], lastOffset: window.__largeStoreFixture.reads.at(-1)?.[1],
      closed: window.__largeStoreFixture.closed, firstBatch: window.__largeStoreFixture.firstBatch,
      storeState: window.__largeStoreFixture.store.state, storeDisposed: window.__largeStoreFixture.store._disposed,
      firstPreviewMs: window.__largeStoreFixture.firstPreviewMs, firstRenderedMs: window.__largeStoreFixture.firstRenderedMs,
      previewProgress: window.__largeStoreFixture.previewProgress,
      firstRenderedProgress: window.__largeStoreFixture.firstRenderedProgress,
      searchEnabledAtPreview: window.__largeStoreFixture.searchEnabledAtPreview,
      previewSearchCount: window.__largeStoreFixture.previewSearchCount,
      editorDisabled: window.__largeStoreFixture.editorDisabled, previewText: document.querySelector('#markdownOutput').textContent.slice(0, 40) })`);
    assert.equal(largeStoreOpen.title, 'large-store.md');
    assert.equal(largeStoreOpen.reads, 257, 'the 256 MiB index and first streamed page use bounded 1 MiB reads');
    assert.equal(largeStoreOpen.firstOffset, 0);
    assert.equal(largeStoreOpen.lastOffset, 0, 'rendering restarts at the first indexed page after cache eviction');
    assert.deepEqual(largeStoreOpen.closed, ['large-store-session']);
    assert.equal(largeStoreOpen.firstBatch, true);
    assert.ok(Number.isFinite(largeStoreOpen.firstPreviewMs), 'a bounded preview appears while the store indexes');
    assert.ok(Number.isFinite(largeStoreOpen.firstRenderedMs));
    assert.ok(largeStoreOpen.firstPreviewMs < largeStoreOpen.firstRenderedMs,
      'progressive preview precedes the full store render');
    assert.ok(largeStoreOpen.previewProgress > 0 && largeStoreOpen.previewProgress < 0.1,
      'the early preview reports bounded byte-read progress');
    assert.ok(largeStoreOpen.firstRenderedProgress >= 0.1,
      'rendering continues from the completed byte-read progress segment');
    assert.equal(largeStoreOpen.searchEnabledAtPreview, true,
      'Find is available while a bounded preview is still loading');
    assert.ok(largeStoreOpen.previewSearchCount.includes('…')
      && !largeStoreOpen.previewSearchCount.startsWith('0'),
    'preview Find reports matches so far while the rest of the file is loading');
    assert.equal(largeStoreOpen.storeState, 'disposed');
    assert.equal(largeStoreOpen.storeDisposed, true);
    assert.equal(largeStoreOpen.editorDisabled, true, 'store-backed documents do not expose an empty editor');
    assert.match(largeStoreOpen.previewText, /Large document paragraph/);
    await evaluate(window, `(() => {
      const search = document.querySelector('#searchInput');
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await evaluate(window, 'window.__largeStoreFixture.restore()');
    await evaluate(window, `(() => {
      const original = {
        open: window.desktop.openMarkdownFile,
        read: window.desktop.readDocumentRange,
        close: window.desktop.closeDocumentReadSession,
        report: window.desktop.reportOpenError,
      };
      const storeApi = window.MarkdownVisionOpenDocumentStore;
      const openStore = storeApi.OpenDocumentStore.open;
      const originalUint32ArrayFrom = Uint32Array.from;
      const chunkBytes = 1024 * 1024;
      const sourceLength = 256 * 1024 * 1024;
      const pattern = new TextEncoder().encode('Bounded preview before failure.\\n\\n');
      const chunk = new Uint8Array(chunkBytes);
      for (let offset = 0; offset < chunk.length; offset += pattern.length) {
        chunk.set(pattern.subarray(0, Math.min(pattern.length, chunk.length - offset)), offset);
      }
      const fixture = { reads: [], closed: [], store: null, indexAllocations: 0,
        restore() {
          window.desktop.openMarkdownFile = original.open;
          window.desktop.readDocumentRange = original.read;
          window.desktop.closeDocumentReadSession = original.close;
          window.desktop.reportOpenError = original.report;
          storeApi.OpenDocumentStore.open = openStore;
          Uint32Array.from = originalUint32ArrayFrom;
        }
      };
      Uint32Array.from = function(...args) {
        fixture.indexAllocations += 1;
        if (fixture.indexAllocations === 2) throw new RangeError('simulated index allocation failure');
        return originalUint32ArrayFrom.apply(this, args);
      };
      storeApi.OpenDocumentStore.open = (...args) => { fixture.store = openStore(...args); return fixture.store; };
      window.__largeReadFailureFixture = fixture;
      window.desktop.openMarkdownFile = async () => ({
        name: 'memory-pressure.md', fileSession: { id: 'memory-pressure-session', byteLength: sourceLength, chunkBytes }
      });
      delete window.desktop.reportOpenError;
      window.desktop.readDocumentRange = async (id, offset) => {
        fixture.reads.push([id, offset]);
        return chunk;
      };
      window.desktop.closeDocumentReadSession = async (id) => fixture.closed.push(id);
    })()`);
    await click('#openButton');
    try {
      await waitFor(window, 'document.querySelector("#openErrorDialog").open && window.__largeReadFailureFixture.closed.length === 1',
        'a large-file indexing failure closes its session and reports the error', 10000);
    } catch (error) {
      const state = await evaluate(window, `({ reads: window.__largeReadFailureFixture.reads,
        closed: window.__largeReadFailureFixture.closed, title: document.title,
        loading: currentDocument?.loading, partial: currentDocument?.partial, phase: document.querySelector('#documentOpenStatus').dataset.phase,
        status: !document.querySelector('#documentOpenStatus').hidden, openDialog: document.querySelector('#openErrorDialog').open,
        error: document.querySelector('#openErrorMessage').textContent,
        storeState: window.__largeReadFailureFixture.store?.state,
        storeDisposed: window.__largeReadFailureFixture.store?._disposed })`);
      throw new Error(`${error.message}; state=${JSON.stringify(state)}`);
    }
    const largeReadFailure = await evaluate(window, `({ title: document.title, reads: window.__largeReadFailureFixture.reads.length,
      closed: window.__largeReadFailureFixture.closed, storeState: window.__largeReadFailureFixture.store.state,
      storeDisposed: window.__largeReadFailureFixture.store._disposed, preview: document.querySelector('#markdownOutput').textContent.slice(0, 60),
      indexAllocations: window.__largeReadFailureFixture.indexAllocations,
      phase: document.querySelector('#documentOpenStatus').dataset.phase, error: document.querySelector('#openErrorMessage').textContent })`);
    assert.equal(largeReadFailure.title, 'memory-pressure.md');
    assert.equal(largeReadFailure.reads, 2);
    assert.deepEqual(largeReadFailure.closed, ['memory-pressure-session']);
    assert.equal(largeReadFailure.storeState, 'disposed');
    assert.equal(largeReadFailure.storeDisposed, true);
    assert.equal(largeReadFailure.indexAllocations, 2, 'the injected failure occurs after one complete page was indexed');
    assert.match(largeReadFailure.preview, /Bounded preview before failure/);
    assert.equal(largeReadFailure.phase, 'partial');
    assert.match(largeReadFailure.error, /simulated index allocation failure/);
    await evaluate(window, `(() => {
      document.querySelector('#openErrorDialog').close();
      window.__largeReadFailureFixture.restore();
    })()`);
    await evaluate(window, `(() => {
      let fail;
      window.desktop.openMarkdownFile = async () => ({
        name: 'cancelled.md', fileSession: { id: 'cancel-session', byteLength: 40, chunkBytes: 8 }
      });
      window.desktop.readDocumentRange = () => new Promise((_, reject) => { fail = reject; });
      window.desktop.closeDocumentReadSession = async () => fail(new DOMException('Read cancelled', 'AbortError'));
    })()`);
    await click('#openButton');
    await waitFor(window, '!document.querySelector("#documentOpenStatus").hidden && !document.querySelector("#cancelDocumentRead").hidden',
      'Cancel is offered while a file session is open');
    await click('#cancelDocumentRead');
    await waitFor(window, 'document.querySelector("#documentOpenStatus").dataset.phase === "partial" && !document.querySelector("#openButton").disabled',
      'cancelling a file read returns control to the partial reader preview');
    await checkTitle('memory-pressure.md', 'cancelling a bounded read keeps the previous document');
    await evaluate(window, 'window.__rangeFixture.restore()');
    await evaluate(window, 'window.__desktopFixture.setScenario("default")');
    await click('#openButton');
    await waitFor(window, 'document.title === "opened.md"', 'toolbar Open');
    assert.equal(await calls('openMarkdownFile'), 1);
    await key('o', { ctrlKey: true });
    await waitFor(window, 'window.__desktopFixture.calls.filter(([name]) => name === "openMarkdownFile").length === 2', 'Ctrl+O');
    await waitFor(window, 'document.title === "opened.md"', 'keyboard Open result');

    await evaluate(window, 'window.__desktopFixture.setScenario("open-cancel")');
    await click('#openButton');
    await waitFor(window, 'window.__desktopFixture.calls.filter(([name]) => name === "openMarkdownFile").length === 3', 'canceled Open');
    await checkTitle('opened.md', 'canceled Open keeps the current document');
    await evaluate(window, 'window.__desktopFixture.setScenario("open-error")');
    await click('#openButton');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name]) => name === "reportOpenError")', 'open error reporting');
    await checkTitle('opened.md', 'open error keeps the current document');
    await evaluate(window, `(() => {
      window.__savedOpenReporter = window.desktop.reportOpenError;
      delete window.desktop.reportOpenError;
    })()`);
    await click('#openButton');
    await waitFor(window, 'document.querySelector("#openErrorDialog").open', 'fallback open error reporting');
    const fallbackMessage = await evaluate(window, 'document.querySelector("#openErrorMessage").textContent');
    assert.match(fallbackMessage, /The document could not be opened/);
    assert.match(fallbackMessage, /Fixture open failure/);
    await checkTitle('opened.md', 'fallback open error keeps the current document');
    await evaluate(window, `(() => {
      document.querySelector('#openErrorDialog').close();
      window.__savedFileText = File.prototype.text;
      File.prototype.text = async () => { throw new Error('Fixture file read failure'); };
      const input = document.querySelector('#fileInput');
      const files = new DataTransfer();
      files.items.add(new File(['content'], 'failed.md', { type: 'text/markdown' }));
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(window, 'document.querySelector("#openErrorDialog").open', 'browser file read error');
    assert.match(await evaluate(window, 'document.querySelector("#openErrorMessage").textContent'), /Fixture file read failure/);
    assert.equal(await evaluate(window, 'document.querySelector("#fileInput").value'), '', 'failed file read can be retried');
    await checkTitle('opened.md', 'browser read error keeps the current document');
    await evaluate(window, `(() => {
      window.desktop.reportOpenError = window.__savedOpenReporter;
      document.querySelector('#openErrorDialog').close();
      File.prototype.text = window.__savedFileText;
    })()`);

    await evaluate(window, 'window.__desktopFixture.setScenario("default")');
    await click('#editorToggle');
    await waitFor(window, '!document.querySelector("#editorWorkspace").hidden', 'editor toolbar');
    await click('.editor-views [data-view="split"]');
    await editSource('```\nvisual code\n```\n');
    await waitFor(window, 'document.querySelector("#editorPreview pre .code-copy-button")', 'copy button in visual editor');
    await click('#editorPreview pre .code-copy-button');
    await waitFor(window, 'window.__copiedCode === "visual code"', 'copying editable code');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), '```\nvisual code\n```\n', 'copy does not modify Markdown source');
    await evaluate(window, `(() => {
      window.__originalStringSplit = String.prototype.split;
      window.__fullCodeSplitCalls = 0;
      String.prototype.split = function(separator, ...args) {
        const value = String(this);
        if (separator === '\\n' && value.length > 65536 && value.startsWith('~~~js\\n') && value.includes('\\n~~~')) {
          window.__fullCodeSplitCalls += 1;
          window.__fullCodeSplitStack = new Error('full code split').stack;
        }
        return window.__originalStringSplit.call(this, separator, ...args);
      };
    })()`);
    await editSource('~~~js\n' + 'M'.repeat(70 * 1024) + '\n~~~\n');
    const fullCodeSplitCalls = await evaluate(window, 'window.__fullCodeSplitCalls');
    await evaluate(window, 'String.prototype.split = window.__originalStringSplit; delete window.__originalStringSplit');
    assert.equal(fullCodeSplitCalls, 0, 'opening a long code block never splits its full source into a line array: '
      + await evaluate(window, 'window.__fullCodeSplitStack || "no captured call"'));
    await waitFor(window, 'document.querySelector("#editorPreview .visual-code-editor")?.value.length === 70 * 1024', 'long editable code block');
    assert.equal(await evaluate(window, `(() => {
      const field = document.querySelector('#editorPreview .visual-code-editor');
      return field.rows === 8 && field.scrollWidth > field.clientWidth && field.offsetHeight > field.clientHeight
        && field.clientHeight >= parseFloat(getComputedStyle(field).lineHeight);
    })()`), true, 'a long editable code line uses bounded rows and fits above its horizontal scrollbar');
    const jsonBefore = '~~~JSON sample\n{"x":90071992547409931,"x":1e400}\n~~~~\n';
    const jsonAfter = '~~~JSON sample\n{\n  "x": 90071992547409931,\n  "x": 1e400\n}\n~~~~\n';
    await editSource(jsonBefore);
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]")', 'JSON code editor');
    await evaluate(window, 'document.querySelector("#editorPreview [data-json]").focus()');
    await evaluate(window, 'document.activeElement.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))');
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools [role=status]").dataset.state === "warning"', 'duplicate key warning');
    const jsonColors = await evaluate(window, `(() => {
      const field = document.querySelector('#editorPreview [data-json]');
      const mirror = field.parentElement.querySelector('.code-color-mirror').shadowRoot;
      const root = document.documentElement;
      const theme = root.dataset.theme;
      try {
        return ['light', 'dark'].map(mode => {
          root.dataset.theme = mode;
          const rendered = document.createElement('div');
          rendered.innerHTML = window.markdownVisionReader.render('~~~JSON\\n' + field.value + '\\n~~~');
          document.body.append(rendered);
          try {
            const code = rendered.querySelector('code');
            const key = code.querySelector('.hljs-attr');
            const number = code.querySelector('.hljs-number');
            const color = node => getComputedStyle(node).color;
            return {
              readerMatchesSource: code.textContent === field.value + '\\n' && mirror.textContent === field.value,
              editorMatchesReader: color(mirror.querySelector('.hljs-attr')) === color(key),
              numberDiffersFromKey: color(number) !== color(key),
              keyColor: color(key),
            };
          } finally {
            rendered.remove();
          }
        });
      } finally {
        root.dataset.theme = theme;
      }
    })()`);
    for (const colors of jsonColors) {
      assert.equal(colors.readerMatchesSource, true, 'color markup preserves the exact JSON text');
      assert.equal(colors.editorMatchesReader, true, 'JSON keys use the same color in reading and editing');
      assert.equal(colors.numberDiffersFromKey, true, 'JSON numbers and keys have distinct colors');
    }
    assert.notEqual(jsonColors[0].keyColor, jsonColors[1].keyColor, 'syntax palette switches with the theme');
    const jsonLayout = await evaluate(window, `(() => {
      const frame = document.querySelector('#editorPreview [data-json]').closest('pre').getBoundingClientRect();
      const tools = document.querySelector('#editorPreview [data-json]').closest('pre').querySelector('.json-tools').getBoundingClientRect();
      const field = document.querySelector('#editorPreview [data-json]').getBoundingClientRect();
      return { frameBottom: frame.bottom, fieldBottom: field.bottom, toolsTop: tools.top, toolsBottom: tools.bottom };
    })()`);
    assert.ok(jsonLayout.toolsTop >= jsonLayout.fieldBottom && jsonLayout.toolsBottom <= jsonLayout.frameBottom,
      'JSON controls fit below the code inside the selected block');
    await evaluate(window, 'document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools button:nth-of-type(2)").click()');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), jsonAfter,
      'JSON formatting preserves duplicate properties, number tokens, and fence delimiters');
    await evaluate(window, 'document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }))');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), jsonBefore,
      'one undo restores the original block');
    await evaluate(window, `(() => {
      const field = document.querySelector('#editorPreview [data-json]');
      field.focus();
      field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText' }));
      field.value = '{\\n  "x": }';
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    })()`);
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools [role=status]").dataset.state === "error"', 'live syntax error');
    assert.equal(await evaluate(window, 'document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools button:nth-of-type(2)").disabled'), true);
    await evaluate(window, 'document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools button:nth-of-type(1)").click()');
    assert.equal(await evaluate(window, 'document.activeElement.selectionStart'), 9,
      'Go to JSON issue computes the correct cursor offset on a later line without splitting the source prefix');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), '~~~JSON sample\n{\n  "x": }\n~~~~\n',
      'invalid JSON stays in the Markdown draft');
    await editSource('~~~json\n{}\n~~~\n');
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]")?.value === "{}"', 'JSON indentation fixture');
    await evaluate(window, `(() => {
      const field = document.querySelector('#editorPreview [data-json]');
      field.focus();
      field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      field.setSelectionRange(1, 1);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    })()`);
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), '~~~json\n{\n  \n}\n~~~\n',
      'Enter indents between matching braces');
    await evaluate(window, 'document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }))');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), '~~~json\n{}\n~~~\n',
      'undo restores the block before indentation');
    await evaluate(window, `(() => {
      const value = '[\\n  "' + 'x'.repeat(300 * 1024) + '",\\n\\t0\\n]';
      const source = document.querySelector('#markdownSource');
      source.value = '~~~json\\n' + value + '\\n~~~\\n';
      source.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]")?.value.length > 300000',
      'large JSON indentation fixture');
    const largeJsonIndent = await evaluate(window, `(() => {
      const field = document.querySelector('#editorPreview [data-json]');
      field.focus();
      field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      field.setSelectionRange(1, 1);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      return field.value.startsWith('[\\n  \\n  "');
    })()`);
    assert.equal(largeJsonIndent, true,
      'JSON Enter infers indentation from a bounded source sample without scanning later lines');
    await editSource('# Unsaved draft\n');
    await click('#editorSaveAs');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, id, text, saveAs]) => name === "saveMarkdownFile" && saveAs === true && text.includes("Unsaved draft"))', 'Save As toolbar');
    await checkTitle('saved-as.md', 'Save As updates the document name');

    await editSource('# Canceled draft\n');
    await evaluate(window, 'window.__desktopFixture.setScenario("save-cancel")');
    await click('#editorSave');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, id, text, saveAs]) => name === "saveMarkdownFile" && saveAs === false && text.includes("Canceled draft"))', 'canceled Save');
    await assert.equal(await evaluate(window, 'document.querySelector("#editorDirty").textContent'), 'Unsaved', 'canceled Save leaves edits dirty');

    await evaluate(window, 'window.__desktopFixture.setScenario("save-error-result")');
    await editSource('# Error draft\n');
    await click('#editorSave');
    await waitFor(window, '!document.querySelector("#editorSaveError").hidden', 'save error UI');
    await assert.equal(await evaluate(window, 'document.querySelector("#editorDirty").textContent'), 'Unsaved', 'save error leaves edits dirty');
    await evaluate(window, 'window.__desktopFixture.setScenario("default")');
    await editSource('# Clean draft\n');
    await click('#editorSave');
    await waitFor(window, 'document.querySelector("#editorDirty").textContent === "Saved"', 'toolbar Save');

    await editSource('# Keyboard draft\n');
    const savesBeforeKeyboard = await calls('saveMarkdownFile');
    await key('s', { ctrlKey: true });
    await waitFor(window, `window.__desktopFixture.calls.filter(([name]) => name === "saveMarkdownFile").length === ${savesBeforeKeyboard + 1}`, 'Ctrl+S');
    await waitFor(window, 'document.querySelector("#editorDirty").textContent === "Saved"', 'keyboard Save');
    await editSource('# Keyboard Save As\n');
    const beforeSaveAsShortcut = await calls('saveMarkdownFile');
    await key('s', { ctrlKey: true, shiftKey: true });
    await waitFor(window, `window.__desktopFixture.calls.filter(([name]) => name === "saveMarkdownFile").length === ${beforeSaveAsShortcut + 1} && window.__desktopFixture.calls.at(-1)[3] === true`, 'Ctrl+Shift+S');

    const printBefore = await calls('printMarkdown');
    await click('#printButton');
    await waitFor(window, `window.__desktopFixture.calls.filter(([name]) => name === "printMarkdown").length === ${printBefore + 1}`, 'Print toolbar');
    await key('p', { ctrlKey: true });
    await waitFor(window, `window.__desktopFixture.calls.filter(([name]) => name === "printMarkdown").length === ${printBefore + 2}`, 'Ctrl+P');

    await evaluate(window, `(() => {
      if (document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click();
      const source = '<details><summary>Printable disclosure</summary>Disclosure body.</details>\\n\\n'
        + '[jump][later]\\n\\n' + ('Printable paragraph remains available while preparing output.\\n\\n').repeat(5000)
        + '[later]: https://example.test/print-target\\n\\n~~~text\\n'
        + 'x'.repeat(160_000) + 'MV-PRINT-CODE-END\\n~~~\\n\\n# After oversized code\\n';
      const store = { length: source.length, revision: 0, needsDocumentContext: true, disposed: false,
        delayNextRead: false, reads: [],
        async readTextRange(start, end, { signal } = {}) {
          this.reads.push([start, end]);
          if (this.delayNextRead) {
            this.delayNextRead = false;
            await new Promise((resolve, reject) => {
              const timer = setTimeout(resolve, 500);
              signal?.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(new DOMException('cancelled', 'AbortError'));
              }, { once: true });
            });
          }
          if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
          return source.slice(start, end);
        },
        async dispose() { this.disposed = true; }
      };
      window.__storePrintFixture = { source, store, outcomes: [], progressValues: [] };
      window.markdownVisionReader.showDocument('', 'store-print.md', 'store-print-id', '', false, { documentStore: store });
    })()`);
    await waitFor(window, `document.querySelector("#markdownOutput").textContent.includes("Printable paragraph remains available")
      && document.querySelector("#markdownOutput").textContent.includes("jump")`, 'store-backed print document rendered', 15000);
    await waitFor(window, `[...document.querySelectorAll("#markdownOutput h1")].at(-1)?.textContent === "After oversized code"`,
      'store-backed reader renders past the oversized code fence', 15000);
    const storeReaderCode = await evaluate(window, `(() => {
      const code = document.querySelector('#markdownOutput pre > code.large-code-streamed');
      return { segmentCount: code?.childElementCount || 0,
        tail: code?.lastElementChild?.textContent.slice(-32) || '',
        afterHeading: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent || '' };
    })()`);
    assert.ok(storeReaderCode.segmentCount > 1, 'store-backed reader keeps an oversized fence in bounded segments');
    assert.ok(storeReaderCode.tail.endsWith('MV-PRINT-CODE-END\n'), 'store-backed reader retains the oversized fence tail');
    assert.equal(storeReaderCode.afterHeading, 'After oversized code', 'reader renders Markdown after a streamed fence');
    const printBeforeStore = await calls('printMarkdown');
    await evaluate(window, `(() => {
      const fixture = window.__storePrintFixture;
      window.__originalStorePrint = window.desktop.printMarkdown;
      window.desktop.printMarkdown = async function(...args) {
        const output = document.querySelector('#printDocument');
        const code = output.querySelector('pre > code.large-code-streamed');
        window.__storePrintObserved = {
          paragraph: output.querySelectorAll('p')[1]?.textContent || '',
          href: output.querySelector('a')?.getAttribute('href'),
          codeSegments: code?.childElementCount || 0,
          codeTail: code?.lastElementChild?.textContent.slice(-32) || '',
          codeTerminalNewline: code?.closest('pre')?.dataset.codeTerminalNewline === 'true',
          afterCodeHeading: [...output.querySelectorAll('h1')].at(-1)?.textContent || '',
        };
        return window.__originalStorePrint.apply(this, args);
      };
      fixture.store.delayNextRead = true;
      window.__storePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__storePrintResult = 'resolved'; },
        (error) => { window.__storePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, '!document.querySelector("#cancelPrint").hidden', 'cancellable store print preparation');
    await click('#cancelPrint');
    await waitFor(window, 'window.__storePrintResult !== null && document.querySelector("#cancelPrint").hidden',
      'store print cancellation completes');
    assert.equal(await evaluate(window, 'window.__storePrintResult'), 'resolved',
      'cancelling preparation leaves the open document usable');
    assert.equal(await calls('printMarkdown'), printBeforeStore, 'cancelled preparation does not open the print dialog');
    assert.equal(await evaluate(window, 'window.__storePrintFixture.store.disposed'), false,
      'cancelling print retains the source store for later operations');
    assert.equal(await evaluate(window,
      'document.querySelector("#markdownOutput")?.textContent.includes("Printable paragraph remains available") || false'), true,
    'cancelling reader print preparation restores the original reader tree');

    await evaluate(window, `(() => {
      const fixture = window.__storePrintFixture;
      fixture.readsBeforePrint = fixture.store.reads.length;
      const progress = document.querySelector('#printProgress');
      let value = progress.value;
      Object.defineProperty(progress, 'value', { configurable: true,
        get() { return value; }, set(next) { value = next; fixture.progressValues.push(next); } });
      window.__storePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__storePrintResult = 'resolved'; },
        (error) => { window.__storePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, `window.__storePrintResult === 'resolved'
      && window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length === ${printBeforeStore + 1}`,
    'store-backed print is prepared and sent to the platform', 15000);
    const storedPrint = await evaluate(window, `(() => ({
      reads: window.__storePrintFixture.store.reads.length,
      printSectionsAfterRestore: document.querySelector('#printDocument')?.childElementCount || 0,
      progress: window.__storePrintFixture.progressValues,
      paragraph: window.__storePrintObserved?.paragraph || '',
      href: window.__storePrintObserved?.href || null,
      codeSegments: window.__storePrintObserved?.codeSegments || 0,
      codeTail: window.__storePrintObserved?.codeTail || '',
      codeTerminalNewline: window.__storePrintObserved?.codeTerminalNewline || false,
      afterCodeHeading: window.__storePrintObserved?.afterCodeHeading || '',
      statusHidden: document.querySelector('#printStatus').hidden,
      storeKept: !window.__storePrintFixture.store.disposed,
    }))()`);
    assert.ok(storedPrint.reads > 4, 'the reader originally rendered the store document through bounded ranges');
    assert.ok(storedPrint.progress.length > 2
      && storedPrint.progress.every((value, index, values) => value >= 0 && value <= 1 && (!index || value >= values[index - 1]))
      && storedPrint.progress.at(-1) === 1,
    'store print progress moves forward to completion');
    assert.ok(storedPrint.reads > await evaluate(window, 'window.__storePrintFixture.readsBeforePrint'),
      'print preparation streams bounded ranges from the store');
    assert.match(storedPrint.paragraph, /Printable paragraph remains available/);
    assert.equal(storedPrint.href, 'https://example.test/print-target', 'print preserves cross-page references');
    assert.ok(storedPrint.codeSegments > 1, 'store print retains an oversized fence in bounded segments');
    assert.ok(storedPrint.codeTail.endsWith('MV-PRINT-CODE-END\n'), 'store print retains the oversized fence tail');
    assert.equal(storedPrint.codeTerminalNewline, true, 'store print retains the code fence final newline');
    assert.equal(storedPrint.afterCodeHeading, 'After oversized code', 'store print retains Markdown after a streamed fence');
    assert.equal(storedPrint.statusHidden, true, 'print preparation status clears after the dialog opens');
    assert.equal(storedPrint.storeKept, true);
    await evaluate(window, `(() => { window.desktop.printMarkdown = window.__originalStorePrint; return true; })()`);
    await evaluate(window, `(() => {
      const target = document.querySelector('#printDocument');
      window.__originalPrintAppend = target.append;
      target.append = function(...nodes) {
        if (nodes.some((node) => node instanceof Element && node.matches('.large-markdown-section')))
          throw new RangeError('simulated print memory pressure');
        return window.__originalPrintAppend.apply(this, nodes);
      };
      window.__storePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__storePrintResult = 'resolved'; },
        (error) => { window.__storePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, 'document.querySelector("#printStatusLabel").textContent === "Could not open the print dialog."',
      'print memory pressure reports a recoverable failure', 15000);
    const printAllocationFailure = await evaluate(window, `(() => {
      const target = document.querySelector('#printDocument');
      target.append = window.__originalPrintAppend;
      return { result: window.__storePrintResult, outputNodes: target.childNodes.length,
        readerText: document.querySelector('#markdownOutput')?.textContent.includes('Printable paragraph remains available') || false,
        storeDisposed: window.__storePrintFixture.store.disposed,
        dialogCalls: window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length };
    })()`);
    assert.equal(printAllocationFailure.result, 'resolved', 'recoverable print allocation failures are handled');
    assert.equal(printAllocationFailure.outputNodes, 0, 'failed print markup is cleared');
    assert.equal(printAllocationFailure.readerText, true, 'failed print allocation restores the reader content');
    assert.equal(printAllocationFailure.storeDisposed, false, 'the readable source remains available after print failure');
    assert.equal(printAllocationFailure.dialogCalls, printBeforeStore + 1, 'failed preparation never opens the print dialog');
    await evaluate(window, `(() => {
      const fixture = window.__storePrintFixture;
      fixture.store.delayNextRead = true;
      window.__storePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__storePrintResult = 'resolved'; },
        (error) => { window.__storePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, '!document.querySelector("#cancelPrint").hidden', 'print preparation before opening another document');
    await evaluate(window, 'window.markdownVisionReader.showDocument("Replacement document.", "replacement.md")');
    await waitFor(window, 'window.__storePrintResult !== null && document.title === "replacement.md"',
      'replacing the document cancels stale print preparation');
    assert.equal(await evaluate(window, 'window.__storePrintResult'), 'resolved',
      'opening a different document cleanly cancels old print work');
    assert.equal(await calls('printMarkdown'), printBeforeStore + 1,
      'replaced print work does not open a dialog for the stale document');
    assert.equal(await evaluate(window, 'window.__storePrintFixture.store.disposed'), true,
      'replacing the document disposes its old byte session');

    await evaluate(window, `(() => {
      const source = '# Editor store print\\n\\n' + ('editor print body\\n\\n').repeat(300)
        + '\\n\\n~~~text\\n' + 'z'.repeat(160_000) + 'MV-EDITOR-PRINT-END\\n~~~\\n';
      const store = { length: source.length, revision: 0, needsDocumentContext: false,
        async readTextRange(start, end) { return source.slice(start, end); }, async dispose() {} };
      window.__editorStorePrintFixture = { store, source, progress: [], workers: 0, platformPrints: 0 };
      window.markdownVisionReader.showDocument('', 'editor-store-print.md', 'editor-store-print-id', '', false,
        { documentStore: store });
    })()`);
    await waitFor(window, 'document.querySelector("#markdownOutput").textContent.includes("Editor store print")',
      'editor-mode store print fixture is rendered', 15000);
    await evaluate(window, `(() => {
      const fixture = window.__editorStorePrintFixture;
      const OriginalWorker = window.Worker;
      window.__editorStorePrintOriginalWorker = OriginalWorker;
      window.Worker = new Proxy(OriginalWorker, { construct(target, args) {
        fixture.workers += 1;
        return Reflect.construct(target, args);
      } });
      const originalPrint = window.desktop.printMarkdown;
      window.__editorStorePrintOriginalPlatform = originalPrint;
      window.desktop.printMarkdown = async function(...args) {
        fixture.platformPrints += 1;
        return originalPrint.apply(this, args);
      };
      const progress = document.querySelector('#printProgress');
      let value = progress.value;
      Object.defineProperty(progress, 'value', { configurable: true,
        get() { return value; }, set(next) { value = next; fixture.progress.push(next); } });
      document.body.classList.add('is-editing');
      window.__editorStorePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__editorStorePrintResult = 'resolved'; },
        (error) => { window.__editorStorePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, 'window.__editorStorePrintResult === "resolved"',
      'editor-mode store print completes', 15000);
    const editorStorePrint = await evaluate(window, `(() => {
      const fixture = window.__editorStorePrintFixture;
      const code = document.querySelector('#printDocument pre > code.large-code-streamed');
      const result = { workers: fixture.workers, platformPrints: fixture.platformPrints,
        progress: fixture.progress, codeSegments: code?.childElementCount || 0,
        codeTail: code?.lastElementChild?.textContent.slice(-32) || '' };
      window.Worker = window.__editorStorePrintOriginalWorker;
      window.desktop.printMarkdown = window.__editorStorePrintOriginalPlatform;
      document.body.classList.remove('is-editing');
      window.markdownVisionReader.showDocument('Print test cleanup.', 'print-cleanup.md');
      return result;
    })()`);
    assert.equal(editorStorePrint.workers, 1, 'editor-mode store print starts exactly one render worker');
    assert.equal(editorStorePrint.platformPrints, 1, 'editor-mode store print opens the platform dialog once');
    assert.ok(editorStorePrint.progress.length > 2
      && editorStorePrint.progress.every((value, index, values) => value >= 0 && value <= 1 && (!index || value >= values[index - 1]))
      && editorStorePrint.progress.at(-1) === 1,
    'editor-mode store print progress advances monotonically');
    assert.ok(editorStorePrint.codeSegments > 1, 'editor-mode print keeps an oversized fence in bounded segments');
    assert.ok(editorStorePrint.codeTail.endsWith('MV-EDITOR-PRINT-END\n'),
      'editor-mode store print retains the code fence tail');

    await click('#searchButton');
    await waitFor(window, '!document.querySelector("#searchPanel").hidden', 'Search toolbar');
    await evaluate(window, 'document.querySelector("#searchPanel").hidden = true');
    await key('f', { ctrlKey: true });
    await waitFor(window, '!document.querySelector("#searchPanel").hidden', 'Ctrl+F');

    const titleBeforeMac = await evaluate(window, 'document.querySelector("#printButton").title');
    assert.match(titleBeforeMac, /Ctrl/);
    assert.equal(await evaluate(window, 'window.markdownVisionReader.applyShortcutLabels("MacIntel", "Mac OS X")'), '⌘');
    assert.match(await evaluate(window, 'document.querySelector("#printButton").title'), /⌘/);
    assert.match(await evaluate(window, 'document.querySelector("#editorSave").title'), /⌘/);
    assert.equal(await evaluate(window, 'window.markdownVisionReader.applyShortcutLabels("Linux x86_64", "Linux")'), 'Ctrl');
    assert.match(await evaluate(window, 'document.querySelector("#printButton").title'), /Ctrl/);
    await evaluate(window, 'window.markdownVisionReader.applyShortcutLabels()');

    await evaluate(window, 'window.fetch = (url) => url.includes("release-feed.json") ? Promise.reject(new Error("Offline fixture")) : new Promise((resolve, reject) => { window.__rejectReleaseCheck = reject; }); document.querySelector(".about-menu summary").click()');
    await waitFor(window, 'document.querySelector(".about-menu").open && document.querySelector("#latestVersion").textContent.includes("checking")', 'nonblocking About release check');
    await evaluate(window, 'window.__rejectReleaseCheck(new Error("Offline fixture"))');
    await waitFor(window, 'document.querySelector("#retryUpdateCheck").hidden === false', 'About offline state');
    assert.equal(await evaluate(window, 'document.querySelector("#latestVersion").textContent'), 'Release check failed');
    assert.equal(await evaluate(window, 'document.querySelector("#updateLink").hidden'), false);
    assert.match(await evaluate(window, 'document.querySelector("#updateLink").href'), /\/releases\/latest$/);
    await evaluate(window, `window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'x86_64', distribution: 'ubuntu' }); window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: "v${installedVersion}", assets: [] }] }); document.querySelector(".about-menu").open = false; document.querySelector(".about-menu").open = true`);
    await waitFor(window, `document.querySelector("#latestVersion").textContent === "Latest compatible version: ${installedVersion}"`, 'About current-version state');
    assert.equal(await evaluate(window, 'document.querySelector("#updateLink").hidden'), true);
    await evaluate(window, `window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: "v${newerVersion}", assets: [{name: 'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb', browser_download_url: 'https://example.com/update.deb'}] }] }); document.querySelector(".about-menu").open = false; document.querySelector(".about-menu").open = true`);
    await waitFor(window, `document.querySelector("#latestVersion").textContent === "Latest compatible version: ${newerVersion}"`, 'About newer-version state');
    assert.equal(await evaluate(window, 'document.querySelector("#updateLink").hidden'), false, 'manual release link appears without auto-updater capability');
    await evaluate(window, `window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'x86_64', distribution: 'fedora' }); window.desktop.installLinuxUpdate = async () => {}; window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: 'v${newerVersion}', assets: [{name: 'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb', browser_download_url: 'https://example.com/update.deb', digest: 'sha256:' + 'a'.repeat(64)}, {name: 'Markdown-Vision-${newerVersion}-fedora-x86_64.rpm', browser_download_url: 'https://example.com/update.rpm', digest: 'sha256:' + 'b'.repeat(64)}] }] }); document.querySelector('.about-menu').open = false; document.querySelector('.about-menu').open = true;`);
    await waitFor(window, 'document.querySelector("#updateLink").textContent === "Upgrade Markdown Vision" && document.querySelector("#updateLink").href.endsWith("update.rpm")', 'Fedora in-app RPM upgrade');
    await evaluate(window, `window.fetch = async (url) => url.includes('api.github.com')
      ? { ok: false, status: 403 }
      : { ok: true, json: async () => ({ version: '${newerVersion}', assets: {
        'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb': 'a'.repeat(64),
        'Markdown-Vision-${newerVersion}-fedora-x86_64.rpm': 'b'.repeat(64) } }) };
      void checkForUpdates();`);
    await waitFor(window, `document.querySelector('#updateLink').href.endsWith('/releases/download/v${newerVersion}/Markdown-Vision-${newerVersion}-fedora-x86_64.rpm')
      && document.querySelector('#updateLink').textContent === 'Upgrade Markdown Vision'`, 'verified Fedora update from the fallback feed');
    await evaluate(window, `document.querySelector('#installedVersion').dataset.version = '2.8.99'; window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: 'v2.9.0', assets: [{name: 'Markdown-Vision-2.9.0-fedora-x86_64.rpm', browser_download_url: 'https://example.com/2.9.0.rpm', digest: 'sha256:' + 'b'.repeat(64)}] }] }); document.querySelector('.about-menu').open = false; document.querySelector('.about-menu').open = true;`);
    await waitFor(window, 'document.querySelector("#latestVersion").textContent === "Latest compatible version: 2.9.0" && !document.querySelector("#updateLink").hidden', 'minor version upgrade 2.8 to 2.9');
    await evaluate(window, `document.querySelector('#installedVersion').dataset.version = '2.10.0'; document.querySelector('.about-menu').open = false; document.querySelector('.about-menu').open = true;`);
    await waitFor(window, 'document.querySelector("#latestVersion").textContent === "Latest compatible version: 2.10.0" && document.querySelector("#updateLink").hidden', 'reject older minor version');
    await evaluate(window, `document.querySelector('#installedVersion').dataset.version = '${installedVersion}'; void 0;`);
    await evaluate(window, `window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'x86_64', distribution: 'ubuntu' }); void 0;`);
    await evaluate(window, `window.__upgradeCalls = []; window.desktop.installLinuxUpdate = async (version, digest) => window.__upgradeCalls.push(['install', version, digest]); window.desktop.restartAfterUpdate = async id => window.__upgradeCalls.push(['restart', id]); window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: 'v${newerVersion}', assets: [{name: 'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb', browser_download_url: 'https://example.com/update.deb', digest: 'sha256:' + 'a'.repeat(64)}] }] }); document.querySelector('.about-menu').open = false; document.querySelector('.about-menu').open = true;`);
    await waitFor(window, 'document.querySelector("#updateLink").textContent === "Upgrade Markdown Vision"', 'graphical upgrade button');
    await click('#updateLink');
    await waitFor(window, '!document.querySelector("#restartAfterUpdate").hidden', 'restart option after installation');
    await evaluate(window, `window.__oldDirtyCheck = window.markdownVisionReader.hasUnsavedChanges; window.markdownVisionReader.hasUnsavedChanges = () => true; window.__desktopFixture.setScenario('keep-editing');`);
    await click('#restartAfterUpdate');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, action]) => name === "confirmDiscard" && action === "quit")', 'unsaved changes prompt before restart');
    assert.equal(await evaluate(window, 'window.__upgradeCalls.some(([name]) => name === "restart")'), false, 'cancelled restart keeps the app open');
    await evaluate(window, `window.markdownVisionReader.hasUnsavedChanges = () => false; void 0;`);
    await click('#restartAfterUpdate');
    await waitFor(window, 'window.__upgradeCalls.some(([name]) => name === "restart")', 'restart request');
    await evaluate(window, `window.markdownVisionReader.hasUnsavedChanges = window.__oldDirtyCheck; void 0;`);

    await editSource('# Quit handling draft\n');
    await evaluate(window, `window.__shutdownRequests = []; window.__markdownVisionRequestClose = async (quit = false) => { const action = quit ? 'quit' : 'close'; const discard = !window.markdownVisionReader.hasUnsavedChanges() || await window.desktop.confirmDiscard(action); if (discard) window.__shutdownRequests.push(action); }; window.__desktopFixture.setScenario('keep-editing'); window.__markdownVisionDispatchMenuCommand('quit')`);
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, action]) => name === "confirmDiscard" && action === "quit")', 'Quit unsaved-change prompt');
    assert.deepEqual(await evaluate(window, 'window.__shutdownRequests'), [], 'choosing Keep Editing cancels Quit');
    await evaluate(window, `window.__desktopFixture.setScenario('default'); window.__markdownVisionDispatchMenuCommand('close')`);
    await waitFor(window, 'window.__shutdownRequests.includes("close")', 'Close menu dispatch');
    await evaluate(window, 'window.__markdownVisionDispatchMenuCommand("quit")');
    await waitFor(window, 'window.__shutdownRequests.includes("quit")', 'Quit menu dispatch');

    await evaluate(window, "localStorage.removeItem('markdown-vision-preferences')");
    const linuxReading = { query: { testLinuxReadingDefaults: '1' } };
    const readingPreferences = () => evaluate(window, `({
      autoSize: document.querySelector('#autoFontSize').checked,
      autoWidth: document.querySelector('#autoReadingWidth').checked,
      size: parseFloat(getComputedStyle(document.querySelector('#markdownOutput')).fontSize)
    })`);
    await window.loadFile(indexFile, linuxReading);
    const freshLinux = await readingPreferences();
    assert.ok(freshLinux.autoSize && freshLinux.autoWidth, 'fresh Linux profiles start with both automatic options');
    assert.ok(freshLinux.size >= 15 && freshLinux.size <= 17, `automatic Linux body text uses the current default: ${freshLinux.size}px`);
    window.setContentSize(420, 400);
    await waitFor(window, 'innerWidth === 420', 'compact Linux reader');
    const compactLinux = await readingPreferences();
    assert.ok(compactLinux.size >= 15 && compactLinux.size < freshLinux.size, 'Linux text scales on compact windows');
    await evaluate(window, "window.__desktopFixture.resolvePreferences({ size: '18', width: '720', theme: 'light' })");
    await waitFor(window, `window.__desktopFixture.calls.some(([name, value]) => name === 'savePreferences'
      && value.size === 'auto' && value.width === 'auto' && value.theme === 'light' && value.readingDefaultsVersion === '1')`,
    'migration of the old Linux factory defaults');
    assert.deepEqual(await readingPreferences(), compactLinux);
    await window.loadFile(indexFile, linuxReading);
    await evaluate(window, "window.__desktopFixture.resolvePreferences({ size: '18', width: '720', readingDefaultsVersion: '1' })");
    await waitFor(window, "!document.querySelector('#autoFontSize').checked && !document.querySelector('#autoReadingWidth').checked",
      'explicit Linux choices after migration are preserved');
    assert.equal((await readingPreferences()).size, 18);
    await window.loadFile(indexFile, linuxReading);
    await evaluate(window, "window.__desktopFixture.resolvePreferences({ size: '21', width: '760' })");
    await waitFor(window, "document.querySelector('#fontSize').value === '21' && document.querySelector('#readingWidth').value === '760'",
      'older custom Linux sizes are preserved');
    await evaluate(window, "localStorage.removeItem('markdown-vision-preferences')");
    window.setContentSize(1000, 750);

    const torture = fs.readFileSync(path.join(sourceRoot, 'tests/fixtures/Markdown-total-torture-test.md'), 'utf8');
    const counterpart = await evaluate(window, `(() => {
      const markdown = ${JSON.stringify(torture)}.trimEnd();
      window.markdownVisionReader.showDocument(markdown, 'torture.md');
      document.querySelector('#editorToggle').click();
      document.querySelector('[data-view="split"]').click();
      const preview = document.querySelector('#editorPreview');
      preview.focus();
      const marked = [...preview.querySelectorAll('mark')].find(node => node.textContent === 'marked text').firstChild;
      window.getSelection().setBaseAndExtent(marked, 0, marked, marked.length);
      const result = window.__testCounterpart();
      document.querySelector('#editorToggle').click();
      return result;
    })()`);
    assert.equal(counterpart.match, 'marked text', 'selection maps to the inline HTML text in Markdown');
    assert.equal(counterpart.painted, true, 'the matching text is visible in the Markdown pane');
    assert.ok(Math.abs(counterpart.heights.mirror - counterpart.heights.native) <= 1,
      'highlight measurement matches the native textarea wrapping: ' + JSON.stringify(counterpart.heights));
    const selectionCases = await evaluate(window, `(() => {
      const line = 'Alpha '.repeat(20) + 'omega';
      const markdown = line + '\\n\\nSecond paragraph has **bold text** and a [link](https://example.com).';
      window.markdownVisionReader.showDocument(markdown, 'selection.md');
      document.querySelector('#editorToggle').click();
      document.querySelector('[data-view="split"]').click();
      const source = document.querySelector('#markdownSource');
      const preview = document.querySelector('#editorPreview');
      source.focus(); source.setSelectionRange(0, line.length);
      const long = window.__testCounterpart().visual;
      const bold = [...preview.querySelectorAll('strong')].find(n => n.textContent === 'bold text').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(bold, 0, bold, bold.length);
      const formatted = window.__testCounterpart().match;
      const first = preview.querySelector('p').firstChild;
      const last = [...preview.querySelectorAll('p')].at(-1).lastChild;
      preview.focus(); window.getSelection().setBaseAndExtent(first, 0, last, last.length);
      const multiline = window.__testCounterpart().match;
      document.querySelector('[data-view="source"]').click();
      const switched = source.value.slice(source.selectionStart, source.selectionEnd);
      document.querySelector('#editorToggle').click();
      return {line, markdown, long, formatted, multiline, switched};
    })()`);
    assert.equal(selectionCases.long, selectionCases.line, 'long source selection maps to Visual');
    assert.equal(selectionCases.formatted, 'bold text', 'formatted Visual selection maps to Markdown');
    assert.equal(selectionCases.multiline, selectionCases.markdown, 'multiline Visual selection maps to Markdown');
    assert.equal(selectionCases.switched, selectionCases.markdown, 'switching to Markdown keeps the selection');
    safeLog('log', 'Checking localized interfaces.');
    await checkLocalizedInterface(window, indexFile);
    safeLog('log', 'Localized interface checks passed.');
    await window.loadFile(indexFile, { query: { previewLocale: 'en' } });
    await waitFor(window, 'window.markdownVisionReader && window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'picture fixture initialization');
    await evaluate(window, `window.markdownVisionReader.showDocument('Place picture here.', 'pictures.md', 'picture-document', 'mvimage://localhost/picture-document/');`);
    await click('#editorToggle');
    await evaluate(window, `(() => {
      const paragraph = document.querySelector('#editorPreview p');
      paragraph.focus();
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      range.collapse(false);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      document.querySelector('#pictureFile').click = () => {};
    })()`);
    assert.equal(await evaluate(window, 'document.querySelector("#insertPicture").disabled'), false, 'picture insertion enables at a visual caret');
    await click('#insertPicture');
    const choosePicture = async (name, color) => evaluate(window, `(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      context.fillStyle = ${JSON.stringify(color)};
      context.fillRect(0, 0, 1, 1);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const file = new File([blob], ${JSON.stringify(name)}, { type: 'image/png' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const input = document.querySelector('#pictureFile');
      Object.defineProperty(input, 'files', { configurable: true, value: transfer.files });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await choosePicture('red-dot.png', '#c33');
    try {
      await waitFor(window, '/!\\[red-dot\\]\\(assets\\/mv-[0-9a-f-]+\\.png\\)/i.test(document.querySelector("#markdownSource").value)', 'managed picture insertion');
    } catch (error) {
      const state = await evaluate(window, `(() => ({
        source: document.querySelector('#markdownSource').value,
        preview: document.querySelector('#editorPreview').innerHTML.slice(0, 500),
        previewEditable: document.querySelector('#editorPreview').isContentEditable,
        pictureButtonDisabled: document.querySelector('#insertPicture').disabled,
        saveError: { hidden: document.querySelector('#editorSaveError').hidden, text: document.querySelector('#editorSaveError').textContent },
        calls: window.__desktopFixture.calls.filter(([name]) => ['stageImage','discardStagedImage'].includes(name))
      }))()`);
      throw new Error(`${error.message}: ${JSON.stringify(state)}`);
    }
    const insertedPicture = await evaluate(window, 'document.querySelector("#markdownSource").value');
    assert.match(insertedPicture, /!\[red-dot\]\(assets\/mv-[0-9a-f-]+\.png\)/i, 'inserted picture uses a managed relative asset path');
    const visualHistoryKey = async (value) => evaluate(window,
      `document.querySelector('#editorPreview').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(value)}, ctrlKey: true, bubbles: true, cancelable: true }))`);
    await visualHistoryKey('z');
    await waitFor(window, '!document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture undo');
    await visualHistoryKey('y');
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture redo');
    await click('#editorSaveAs');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, id, text, saveAs, references]) => name === "saveMarkdownFile" && saveAs && text.includes("assets/mv-") && references?.some(path => path === text.match(/assets\\/(mv-[0-9a-f-]+\\.png)/i)?.[1]))', 'Save As preserves referenced picture assets');

    await evaluate(window, 'document.querySelector("#editorPreview img").click()');
    await waitFor(window, 'document.querySelector("#visualEditDialog").open', 'picture edit dialog');
    await evaluate(window, `(() => { const dialog = document.querySelector('#visualEditDialog'); dialog.querySelector('select[name="operation"]').value = 'replace-image'; dialog.querySelector('form').requestSubmit(); })()`);
    await choosePicture('green-dot.png', '#3c3');
    await waitFor(window, '/!\\[red-dot\\]\\(assets\\/mv-[0-9a-f-]+\\.png\\)/i.test(document.querySelector("#markdownSource").value) && window.__desktopFixture.calls.filter(([name]) => name === "stageImage").length === 2', 'picture replacement');
    await evaluate(window, 'document.querySelector("#editorPreview img").click()');
    await waitFor(window, 'document.querySelector("#visualEditDialog").open', 'picture remove dialog');
    await evaluate(window, `(() => { const dialog = document.querySelector('#visualEditDialog'); dialog.querySelector('select[name="operation"]').value = 'remove'; dialog.querySelector('form').requestSubmit(); })()`);
    await waitFor(window, '!document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture removal');
    await visualHistoryKey('z');
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture removal undo');
    await visualHistoryKey('y');
    await waitFor(window, '!document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture removal redo');
    await window.loadFile(indexFile);
    await waitFor(window, 'window.markdownVisionReader && window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'GFM renderer initialization');
    safeLog('log', 'Checking GFM editing and alerts.');
    await checkLargeMultilineTableCell(window);
    await checkSourceListIndentIsScoped(window);
    const complexListSegments = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) toggle.click();
      const original = '- **Pen strokes** ` + String.fromCharCode(96) + `stroke(nodes)` + String.fromCharCode(96) + `: Metafont-like Hermite\\n  path through points with precise controls.\\n- Another item';
      reader.showDocument(original, 'complex-list.md'); toggle.click();
      const preview = document.querySelector('#editorPreview');
      const fields = [...preview.querySelectorAll('[data-editable-list-link]')];
      const field = fields.find((item) => item.textContent.includes('Metafont-like Hermite'));
      const code = fields.find((item) => item.textContent === 'stroke(nodes)');
      if (code) { code.focus(); window.getSelection().collapse(code.firstChild, code.firstChild.length);
        document.execCommand('insertText', false, 'X'); }
      if (field) { field.focus(); window.getSelection().collapse(field.firstChild, field.firstChild.length);
        document.execCommand('insertText', false, ' curves'); }
      const result = { fields: fields.map((item) => item.textContent), source: document.querySelector('#markdownSource').value };
      toggle.click(); return result;
    })()`);
    assert.ok(complexListSegments.fields.some((field) => field.includes('Metafont-like Hermite curves')),
      'plain text beside inline code in a wrapped list item is editable: ' + JSON.stringify(complexListSegments));
    assert.ok(complexListSegments.source.includes('Metafont-like Hermite curves\n  path through points'),
      'editing the visible text preserves the list and its continuation line');
    assert.ok(complexListSegments.source.includes('`stroke(nodes)X`'),
      'inline code in a protected list can be edited without changing its delimiters');
    const protectedTextCases = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const examples = [
        ['# Heading with [reference][id] and surrounding text\\n\\n[id]: https://example.com',
          'surrounding text', 'surrounding text updated'],
        ['> **Quoted label** and ` + String.fromCharCode(96) + `code` + String.fromCharCode(96) + ` followed by plain words\\n> continuation here',
          'followed by plain words', 'followed by plain words updated'],
      ];
      return examples.map(([original, fragment, expected]) => {
        reader.showDocument(original, 'protected.md'); toggle.click();
        const preview = document.querySelector('#editorPreview');
        let field = [...preview.querySelectorAll('[data-editable-list-link]')]
          .find((node) => node.textContent.includes(fragment));
        let text = field?.firstChild;
        if (!field) {
          const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) if (walker.currentNode.data.includes(fragment)
            && walker.currentNode.parentElement.isContentEditable) { text = walker.currentNode; field = text.parentElement; break; }
        }
        if (field && text) {
          field.focus(); window.getSelection().collapse(text, text.data.indexOf(fragment) + fragment.length);
          document.execCommand('insertText', false, ' updated');
        }
        const value = document.querySelector('#markdownSource').value;
        toggle.click();
        return { found: !!field, value, original, fragment, expected };
      });
    })()`);
    for (const item of protectedTextCases) {
      assert.equal(item.found, true, 'visible text in protected headings and quotes remains editable: ' + JSON.stringify(item));
      assert.equal(item.value, item.original.replace(item.fragment, item.expected),
        'editing protected text preserves surrounding Markdown');
    }
    const gfmFormatting = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
      reader.showDocument('alpha beta', 'gfm.md'); toggle.click();
      let text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(text, 0, text, 5);
      document.querySelector('[data-command="underline"]').click();
      text = preview.querySelector('p').lastChild;
      window.getSelection().setBaseAndExtent(text, 1, text, 5);
      document.querySelector('[data-command="subscript"]').click();
      const markdown = source.value;
      toggle.click(); reader.showDocument(markdown, 'gfm.md'); toggle.click();
      const underline = preview.querySelector('ins'), subscript = preview.querySelector('sub');
      return { markdown, underline: underline?.textContent, subscript: subscript?.textContent,
        editable: !!underline?.isContentEditable && !!subscript?.isContentEditable,
        protected: !!underline?.closest('.visual-protected-block') };
    })()`);
    assert.deepEqual(gfmFormatting, { markdown: '<ins>alpha</ins> <sub>beta</sub>', underline: 'alpha',
      subscript: 'beta', editable: true, protected: false }, 'GitHub HTML formatting survives reopening in Visual mode');
    const codeSelection = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
      const click = (command) => document.querySelector('[data-command="' + command + '"]').click();
      const tick = String.fromCharCode(96);
      const open = (text) => {
        if (document.body.classList.contains('is-editing')) toggle.click();
        reader.showDocument(text, 'selection.md'); toggle.click();
      };
      const type = (data) => !preview.dispatchEvent(new InputEvent('beforeinput',
        {inputType: 'insertText', data, cancelable: true, bubbles: true}));
      open('before selected after\\n\\nLater paragraph');
      let text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(text, 7, text, 15);
      click('codeblock');
      const selected = source.value;
      const exited = !preview.dispatchEvent(new KeyboardEvent('keydown',
        {key: 'Enter', ctrlKey: true, cancelable: true, bubbles: true}));
      document.execCommand('insertText', false, 'New prose');
      const afterCode = source.value;
      open('start end');
      text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().collapse(text, 6);
      click('code'); const typedCode = type('value'); click('code'); const typedPlain = type(' plain ');
      const inline = source.value;
      open('start end');
      text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().collapse(text, 6);
      click('highlight'); const typedMark = type('mark'); click('highlight'); const typedUnmarked = type(' plain ');
      const highlighted = source.value;
      open('\\nLater paragraph');
      document.querySelector('.editor-views [data-view="source"]').click();
      source.focus(); source.setSelectionRange(0, 0);
      click('codeblock'); document.execCommand('insertText', false, 'body');
      const markdownFence = source.value;
      document.querySelector('.editor-views [data-view="visual"]').click();
      return {selected, exited, afterCode, typedCode, typedPlain, inline, typedMark, typedUnmarked,
        highlighted, markdownFence, fence: tick.repeat(3)};
    })()`);
    const codeExitOnNewLine = await evaluate(window, `(() => {
      const toggle = document.querySelector('#editorToggle'), preview = document.querySelector('#editorPreview');
      if (document.body.classList.contains('is-editing')) toggle.click();
      window.markdownVisionReader.showDocument('Start', 'new-code.md'); toggle.click();
      preview.focus();
      const paragraph = preview.querySelector('p');
      window.getSelection().collapse(paragraph.firstChild, 5);
      const button = document.querySelector('[data-command="codeblock"]');
      button.click();
      document.execCommand('insertText', false, 'const x = 1;');
      document.execCommand('insertLineBreak');
      button.click();
      document.execCommand('insertText', false, 'ordinary text');
      return document.querySelector('#markdownSource').value;
    })()`);
    assert.equal(codeExitOnNewLine, '```\nStartconst x = 1;\n```\n\nordinary text',
      'turning off a code block on a new line preserves code and starts ordinary text');
    const fence = codeSelection.fence;
    assert.equal(codeSelection.selected, 'before\n\n' + fence + '\nselected\n' + fence + '\n\nafter\n\nLater paragraph');
    assert.equal(codeSelection.exited, true);
    assert.equal(codeSelection.afterCode.replace(/\n{2,}/g, '\n\n'),
      'before\n\n' + fence + '\nselected\n' + fence + '\n\nNew prose\n\nafter\n\nLater paragraph');
    assert.deepEqual([codeSelection.typedCode, codeSelection.typedPlain, codeSelection.inline], [true, true, 'start `value` plain end']);
    assert.deepEqual([codeSelection.typedMark, codeSelection.typedUnmarked, codeSelection.highlighted],
      [true, true, 'start <mark>mark</mark> plain end']);
    assert.equal(codeSelection.markdownFence, fence + '\nbody\n' + fence + '\nLater paragraph');
    const sourceInlineBounds = await evaluate(window, `(() => {
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) toggle.click();
      window.markdownVisionReader.showDocument('**keep before**\\n**first**\\n__second__\\n**keep after**', 'source-inline-bounds.md');
      toggle.click();
      document.querySelector('.editor-views [data-view="source"]').click();
      const source = document.querySelector('#markdownSource');
      const first = source.value.indexOf('first');
      const second = source.value.indexOf('second');
      source.focus();
      source.setSelectionRange(first + 1, second + 3);
      document.querySelector('[data-command="bold"]').click();
      const changed = source.value;
      document.querySelector('.editor-views [data-view="visual"]').click();
      toggle.click();
      return changed;
    })()`);
    assert.equal(sourceInlineBounds, '**keep before**\nfirst\nsecond\n**keep after**',
      'source inline toggle expands both selected boundary markers and preserves other lines');
    const sourceFenceContext = await evaluate(window, `(() => {
      const toggle = document.querySelector('#editorToggle');
      window.markdownVisionReader.showDocument('Before\\n\\n~~~js\\nfirst\\nsecond\\n~~~\\n\\nLater\\n\\n~~~\\nuntouched\\n~~~', 'source-fence-context.md');
      toggle.click();
      document.querySelector('.editor-views [data-view="source"]').click();
      const source = document.querySelector('#markdownSource');
      const caret = source.value.indexOf('second') + 2;
      source.focus(); source.setSelectionRange(caret, caret);
      document.querySelector('[data-command="codeblock"]').click();
      const changed = source.value;
      document.querySelector('.editor-views [data-view="visual"]').click();
      toggle.click();
      return changed;
    })()`);
    assert.equal(sourceFenceContext, 'Before\n\nfirst\nsecond\n\nLater\n\n~~~\nuntouched\n~~~',
      'source fence toggle finds both delimiters around the caret and preserves later fences');
    const largeSourceFenceToggle = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) toggle.click();
      const plain = 'plain-' + 'P'.repeat(70 * 1024);
      reader.showDocument(plain, 'large-source-fence.md'); toggle.click();
      document.querySelector('.editor-views [data-view="source"]').click();
      const source = document.querySelector('#markdownSource');
      window.__originalStringSplit = String.prototype.split;
      window.__fullCodeSplitCalls = 0;
      String.prototype.split = function(separator, ...args) {
        const value = String(this);
        if (separator === '\\n' && value.length > 65536 && value.startsWith('plain-') && value.endsWith('P')) {
          window.__fullCodeSplitCalls += 1;
        }
        return window.__originalStringSplit.call(this, separator, ...args);
      };
      source.focus(); source.setSelectionRange(0, source.value.length);
      const button = document.querySelector('[data-command="codeblock"]');
      button.click();
      const fence = String.fromCharCode(96).repeat(3);
      const wrapped = source.value.startsWith(fence + '\\nplain-') && source.value.endsWith('\\n' + fence)
        && source.value.length === plain.length + 8;
      source.setSelectionRange(0, source.value.length);
      button.click();
      const unwrapped = source.value === plain;
      const splitCalls = window.__fullCodeSplitCalls;
      String.prototype.split = window.__originalStringSplit;
      delete window.__originalStringSplit;
      document.querySelector('.editor-views [data-view="visual"]').click();
      toggle.click();
      return { wrapped, unwrapped, splitCalls };
    })()`);
    assert.deepEqual(largeSourceFenceToggle, { wrapped: true, unwrapped: true, splitCalls: 0 },
      'source fence wrap and unwrap preserve a long line without splitting the selection into arrays');
    const largeSourceQuoteToggle = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) toggle.click();
      const plain = Array.from({ length: 6000 }, (_, index) => 'row-' + String(index).padStart(5, '0') + '-wide').join('\\n');
      reader.showDocument(plain, 'large-source-quote.md'); toggle.click();
      document.querySelector('.editor-views [data-view="source"]').click();
      const source = document.querySelector('#markdownSource');
      window.__originalStringSplit = String.prototype.split;
      window.__fullBlockSplitCalls = 0;
      String.prototype.split = function(separator, ...args) {
        const value = String(this);
        if (separator === '\\n' && value.length > 65536 && value.startsWith('row-00000')) {
          window.__fullBlockSplitCalls += 1;
        }
        return window.__originalStringSplit.call(this, separator, ...args);
      };
      source.focus(); source.setSelectionRange(0, source.value.length);
      const button = document.querySelector('[data-command="quote"]');
      button.click();
      const wrapped = source.value.startsWith('> row-00000-wide\\n> row-00001-wide')
        && source.value.endsWith('> row-05999-wide');
      source.setSelectionRange(0, source.value.length);
      button.click();
      const unwrapped = source.value === plain;
      let formatted = false, formattingRoundTrip = false, formattingError = null;
      let inlineFormatted = false, inlineRoundTrip = false, matchAllCalls = 0;
      let codeFormatted = false, codeRoundTrip = false;
      try {
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="underline"]').click();
        formatted = source.value.startsWith('<ins>row-00000-wide</ins>\\n<ins>row-00001-wide</ins>')
          && source.value.endsWith('<ins>row-05999-wide</ins>');
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="underline"]').click();
        formattingRoundTrip = source.value === plain;
        window.__originalStringMatchAll = String.prototype.matchAll;
        window.__fullInlineMatchAllCalls = 0;
        String.prototype.matchAll = function(...args) {
          const value = String(this);
          const stack = new Error().stack || '';
          if (value.length > 65536
              && (value.startsWith('row-00000') || value.startsWith('**row-00000-wide**')
                || (value.charCodeAt(0) === 96 && value.startsWith('row-00000', 1)))
              && stack.split('\\n')[2]?.includes('at sourceInlineToggle ')) {
            window.__fullInlineMatchAllCalls += 1;
          }
          return window.__originalStringMatchAll.apply(this, args);
        };
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="bold"]').click();
        inlineFormatted = source.value.startsWith('**row-00000-wide**\\n**row-00001-wide**')
          && source.value.endsWith('**row-05999-wide**');
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="bold"]').click();
        inlineRoundTrip = source.value === plain;
        const codeMarker = String.fromCharCode(96);
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="code"]').click();
        codeFormatted = source.value.startsWith(codeMarker + 'row-00000-wide' + codeMarker + '\\n'
          + codeMarker + 'row-00001-wide' + codeMarker) && source.value.endsWith(codeMarker + 'row-05999-wide' + codeMarker);
        source.setSelectionRange(0, source.value.length);
        document.querySelector('[data-command="code"]').click();
        codeRoundTrip = source.value === plain;
        matchAllCalls = window.__fullInlineMatchAllCalls;
      } catch (error) { formattingError = error?.stack || String(error); }
      if (window.__originalStringMatchAll) {
        String.prototype.matchAll = window.__originalStringMatchAll;
        delete window.__originalStringMatchAll;
      }
      const splitCalls = window.__fullBlockSplitCalls;
      String.prototype.split = window.__originalStringSplit;
      delete window.__originalStringSplit;
      document.querySelector('.editor-views [data-view="visual"]').click();
      toggle.click();
      return { wrapped, unwrapped, formatted, formattingRoundTrip, inlineFormatted, inlineRoundTrip,
        codeFormatted, codeRoundTrip, splitCalls, matchAllCalls, formattingError };
    })()`);
    assert.deepEqual(largeSourceQuoteToggle,
      { wrapped: true, unwrapped: true, formatted: true, formattingRoundTrip: true, inlineFormatted: true,
        inlineRoundTrip: true, codeFormatted: true, codeRoundTrip: true, splitCalls: 0, matchAllCalls: 0,
        formattingError: null },
      'source quote, HTML, bold, and inline code toggle many lines without line or match arrays');
    const inlineFormatting = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview');
      const all = [['bold', 'strong'], ['italic', 'em'], ['strike', 'del'], ['underline', 'ins'],
        ['highlight', 'mark'], ['subscript', 'sub'], ['superscript', 'sup'], ['spoiler', '.markdown-spoiler'], ['code', 'code']];
      const type = (data) => !preview.dispatchEvent(new InputEvent('beforeinput',
        { inputType: 'insertText', data, cancelable: true, bubbles: true }));
      return all.map(([command, selector]) => {
        if (document.body.classList.contains('is-editing')) toggle.click();
        reader.showDocument('before selected after', 'inline-scope.md'); toggle.click();
        const button = document.querySelector('[data-command="' + command + '"]');
        preview.focus();
        const text = preview.querySelector('p').firstChild;
        const selection = window.getSelection();
        selection.setBaseAndExtent(text, 7, text, 15);
        button.click();
        const selected = preview.querySelector(selector)?.textContent;
        const afterSelection = preview.querySelector('p').textContent;
        button.click();
        const removed = !preview.querySelector(selector);
        const plain = preview.querySelector('p').firstChild;
        selection.collapse(plain, 6);
        button.click(); const on = type('one') && type('two');
        button.click(); const off = type(' plain');
        return { command, selected, afterSelection, removed, on, off, typed: preview.querySelector(selector)?.textContent,
          paragraph: preview.querySelector('p').textContent };
      });
    })()`);
    for (const { command, ...actual } of inlineFormatting) {
      assert.deepEqual(actual, { selected: 'selected', afterSelection: 'before selected after',
        removed: true, on: true, off: true, typed: 'onetwo', paragraph: 'beforeonetwo plain selected after' },
      `${command}: selected text and next typed text are formatted without changing surrounding text`);
    }
    await evaluate(window, `(() => {
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) toggle.click();
      window.markdownVisionReader.showDocument('start end', 'native-code-typing.md'); toggle.click();
      const preview = document.querySelector('#editorPreview'), text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().collapse(text, 6);
      document.querySelector('[data-command="code"]').click();
    })()`);
    window.webContents.debugger.attach('1.3');
    try {
      await window.webContents.debugger.sendCommand('Input.insertText', { text: 'first' });
      await window.webContents.debugger.sendCommand('Input.insertText', { text: 'second' });
      await evaluate(window, `document.querySelector('[data-command="code"]').click()`);
      await window.webContents.debugger.sendCommand('Input.insertText', { text: ' plain ' });
      assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), 'start `firstsecond` plain end',
        'native browser input follows the inline code typing state across multiple edits');
    } finally {
      window.webContents.debugger.detach();
    }
    const blockFormatting = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview');
      const source = document.querySelector('#markdownSource');
      return ['heading', 'quote', 'list', 'ordered', 'task'].map((command) => {
        toggle.click(); reader.showDocument('Before\\n\\nSelected\\n\\nAfter', 'block-scope.md'); toggle.click();
        const [before, selected, after] = preview.querySelectorAll('p');
        preview.focus(); window.getSelection().setBaseAndExtent(selected.firstChild, 0, after.firstChild, 0);
        document.querySelector('[data-command="' + command + '"]').click();
        return { command, markdown: source.value, before: preview.firstElementChild.textContent,
          after: preview.lastElementChild.textContent };
      });
    })()`);
    for (const [index, prefix] of ['# ', '> ', '- ', '1. ', '- [ ] '].entries()) {
      assert.equal(blockFormatting[index].markdown, 'Before\n\n' + prefix + 'Selected\n\nAfter',
        `${blockFormatting[index].command}: the selection endpoint leaves the adjacent paragraph alone`);
      assert.equal(blockFormatting[index].before, 'Before');
      assert.equal(blockFormatting[index].after, 'After');
    }
    const visualTaskFormatting = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
      const taskButton = document.querySelector('[data-command="task"]');
      if (document.body.classList.contains('is-editing')) toggle.click();
      reader.showDocument('alpha beta', 'visual-task.md'); toggle.click();
      const paragraphText = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(paragraphText, 0, paragraphText, 5);
      const initiallyEnabled = !taskButton.disabled;
      taskButton.click();
      const paragraphMarkdown = source.value;
      const paragraphPressed = taskButton.getAttribute('aria-pressed');
      preview.querySelector('input[type="checkbox"]')?.click();
      const checkedMarkdown = source.value;
      toggle.click(); reader.showDocument('- first item\\n- second item', 'visual-task-list.md'); toggle.click();
      const items = [...preview.querySelectorAll('li')];
      const textNode = (item) => [...item.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.data.trim())
        || item.querySelector('p')?.firstChild;
      const first = textNode(items[0]), last = textNode(items[1]);
      preview.focus(); window.getSelection().setBaseAndExtent(first, 0, last, last.length);
      taskButton.click();
      return { initiallyEnabled, paragraphMarkdown, paragraphPressed, checkedMarkdown, listMarkdown: source.value };
    })()`);
    assert.deepEqual(visualTaskFormatting, { initiallyEnabled: true, paragraphMarkdown: '- [ ] alpha beta',
      paragraphPressed: 'true', checkedMarkdown: '- [x] alpha beta', listMarkdown: '- [ ] first item\n- [ ] second item' },
    'Visual mode task-list formatting converts paragraphs and list items and preserves checked state');
    const taskNesting = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
      const original = '- [ ] Parent\\n- [x] Moving task\\n  - [x] Child task\\n- [ ] Last task';
      const tab = (target, shiftKey = false) => !target.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
      toggle.click(); reader.showDocument(original, 'nesting.md'); toggle.click();
      const field = [...preview.querySelectorAll('[data-editable-list-link]')]
        .find((item) => item.textContent === 'Moving task');
      field.focus(); window.getSelection().collapse(field.firstChild, 3);
      const visualHandled = tab(field);
      const nested = source.value;
      const focused = document.activeElement.textContent;
      const visualOutdentHandled = tab(document.activeElement, true);
      const visualRoundTrip = source.value;
      const checkboxHandlesTab = tab(preview.querySelector('input[type="checkbox"]'));
      toggle.click(); reader.showDocument('- [ ] Parent\\n  - [x] First child\\n    - [x] Grandchild\\n  - [ ] Second child\\n- [ ] Last task',
        'nesting.md'); toggle.click();
      document.querySelector('.editor-views [data-view="source"]').click();
      const caret = source.value.indexOf('First child') + 3;
      source.focus(); source.setSelectionRange(caret, caret);
      const sourceHandled = tab(source, true);
      const promoted = source.value;
      const caretPreserved = source.selectionStart === source.value.indexOf('First child') + 3;
      toggle.click(); reader.showDocument('1. [ ] Parent\\n2. [x] Ordered task', 'ordered-task.md'); toggle.click();
      document.querySelector('.editor-views [data-view="source"]').click();
      source.focus(); source.setSelectionRange(source.value.length, source.value.length);
      const numberedHandled = tab(source);
      const numbered = source.value;
      document.querySelector('.editor-views [data-view="visual"]').click();
      return { visualHandled, nested, focused, visualOutdentHandled, visualRoundTrip, original,
        checkboxHandlesTab, sourceHandled, promoted, caretPreserved, numberedHandled, numbered };
    })()`);
    assert.deepEqual(taskNesting, {
      visualHandled: true, nested: '- [ ] Parent\n  - [x] Moving task\n    - [x] Child task\n- [ ] Last task',
      focused: 'Moving task', visualOutdentHandled: true, visualRoundTrip: taskNesting.original,
      original: '- [ ] Parent\n- [x] Moving task\n  - [x] Child task\n- [ ] Last task',
      checkboxHandlesTab: false, sourceHandled: true,
      promoted: '- [ ] Parent\n  - [ ] Second child\n- [x] First child\n  - [x] Grandchild\n- [ ] Last task',
      caretPreserved: true, numberedHandled: true, numbered: '1. [ ] Parent\n   1. [x] Ordered task'
    }, 'Task-list shortcuts move subtrees, preserve checked states and keep Tab available on checkboxes');
    const quotedTasks = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      toggle.click(); reader.showDocument('> - [x] first\\n>   - [ ] second\\n> - [ ] third', 'tasks.md'); toggle.click();
      const boxes = [...document.querySelectorAll('#editorPreview input[type="checkbox"]')];
      const enabled = boxes.map((box) => !box.disabled);
      boxes[1].click();
      return { enabled, source: document.querySelector('#markdownSource').value,
        checked: [...document.querySelectorAll('#editorPreview input[type="checkbox"]')].map((box) => box.checked) };
    })()`);
    assert.deepEqual(quotedTasks, { enabled: [true, true, true], source: '> - [x] first\n>   - [x] second\n> - [ ] third',
      checked: [true, true, false] }, 'nested quoted tasks update only the selected Markdown checkbox');
    const gfmRoundTrips = await evaluate(window, `(() => {
      const examples = ['~~strike~~ and ~more~', '- [ ] todo\\n- [x] done', '> - [x] quoted task',
        '| a | b |\\n| :--- | ---: |\\n| a \\\\| b | **bold** |', '[link](mailto:a@example.com)',
        '[relative](../path.md)', '[reference][label]\\n\\n[label]: https://example.com',
        '\x60\x60\x60js\\nconst x = 1;\\n\x60\x60\x60',
        '<details><summary>Title</summary>\\n\\nText\\n\\n</details>',
        'Use <ins>underlined</ins> and <sub>lower</sub>.', 'www.example.notarealtld and x@y.example',
        'A footnote[^1].\\n\\n[^1]: The note.', '> [!NOTE]\\n> A **useful** note.'];
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      return examples.flatMap((markdown) => {
        if (toggle.getAttribute('aria-pressed') === 'true') toggle.click();
        reader.showDocument(markdown + '\\n\\ncanary', 'roundtrip.md'); toggle.click();
        const paragraph = [...preview.querySelectorAll('p')].find((node) => node.textContent === 'canary' && node.isContentEditable);
        if (!paragraph) return [{ markdown, error: 'Could not edit the following paragraph' }];
        paragraph.focus(); const text = paragraph.firstChild;
        window.getSelection().setBaseAndExtent(text, text.length, text, text.length);
        document.execCommand('insertText', false, '!');
        return source.value === markdown + '\\n\\ncanary!' ? [] : [{ markdown, actual: source.value }];
      });
    })()`);
    assert.deepEqual(gfmRoundTrips, [], 'editing adjacent text preserves representative GFM Markdown');
    const githubAlert = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, html = reader.render('> [!WARNING]\\n> **Careful** with this.');
      const container = document.createElement('div'); container.innerHTML = html;
      return { type: container.querySelector('blockquote')?.className,
        title: container.querySelector('.markdown-alert-title')?.textContent,
        content: container.querySelector('blockquote')?.textContent };
    })()`);
    assert.equal(githubAlert.type, 'markdown-alert markdown-alert-warning');
    assert.equal(githubAlert.title, 'Warning');
    assert.match(githubAlert.content, /Careful with this\./);
    const insertAlerts = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') toggle.click();
      reader.showDocument('alpha\\n\\nbeta', 'alerts.md'); toggle.click();
      const text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(text, 0, text, 5);
      document.querySelector('[data-command="alert"]').click();
      const dialog = document.querySelector('#visualEditDialog');
      const opened = dialog.open;
      dialog.querySelector('[name="operation"]').value = 'WARNING';
      dialog.querySelector('form').requestSubmit();
      const visual = source.value, title = preview.querySelector('.markdown-alert-title')?.textContent;
      preview.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true, cancelable: true}));
      const undo = source.value;
      toggle.click(); reader.showDocument('one\\ntwo\\nthree', 'alerts.md'); toggle.click();
      document.querySelector('[data-view="source"]').click(); source.focus(); source.setSelectionRange(4, 7);
      document.querySelector('[data-command="alert"]').click();
      dialog.querySelector('[name="operation"]').value = 'TIP'; dialog.querySelector('form').requestSubmit();
      const sourceResult = source.value;
      source.value = '\\ntext'; source.dispatchEvent(new Event('input', {bubbles: true}));
      source.focus(); source.setSelectionRange(0, 0); document.querySelector('[data-command="alert"]').click();
      dialog.querySelector('form').requestSubmit();
      return {opened, visual, title, undo, source: sourceResult, leadingBlank: source.value};
    })()`);
    assert.deepEqual(insertAlerts, { opened: true, visual: '> [!WARNING]\n> alpha\n\nbeta', title: 'Warning',
      undo: 'alpha\n\nbeta', source: 'one\n\n> [!TIP]\n> two\n\nthree', leadingBlank: '> [!NOTE]\n> \n\ntext' },
    'alert command preserves selected text, boundaries, and Visual undo');
    const emptyAlert = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      toggle.click(); reader.showDocument('', 'empty-alert.md'); toggle.click();
      document.querySelector('[data-view="visual"]').click(); preview.focus();
      const range = document.createRange(), selection = window.getSelection();
      range.selectNodeContents(preview); range.collapse(true); selection.removeAllRanges(); selection.addRange(range);
      document.querySelector('[data-command="alert"]').click();
      const dialog = document.querySelector('#visualEditDialog'), opened = dialog.open;
      dialog.querySelector('form').requestSubmit();
      const focused = document.activeElement.matches('.markdown-alert [data-editable-list-link]');
      document.execCommand('insertText', false, 'hello');
      return { opened, focused, source: source.value };
    })()`);
    assert.deepEqual(emptyAlert, { opened: true, focused: true, source: '> [!NOTE]\n> hello' },
      'a new alert in an empty document can be typed into in Visual mode');
    const alertTask = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      toggle.click(); reader.showDocument('> [!TIP]\\n> - [ ] task', 'alert-task.md'); toggle.click();
      const checkbox = document.querySelector('#editorPreview .markdown-alert input[type="checkbox"]');
      const enabled = !!checkbox && !checkbox.disabled;
      checkbox?.click();
      return { enabled, source: document.querySelector('#markdownSource').value };
    })()`);
    assert.deepEqual(alertTask, { enabled: true, source: '> [!TIP]\n> - [x] task' },
      'tasks inside an alert remain editable in Visual mode');
    const codeBlankLines = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') toggle.click();
      reader.showDocument('\x60\x60\x60\\nA\\n\\n\\n\x60\x60\x60', 'code-lines.md');
      const pre = document.querySelector('#markdownOutput pre'), rendered = pre.querySelector('code').textContent;
      const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard'); let copied;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copied = text; } } });
      pre.querySelector('.code-copy-button').click(); await new Promise((resolve) => setTimeout(resolve, 0));
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor); else delete navigator.clipboard;
      toggle.click(); const code = preview.querySelector('pre code'), text = code.firstChild;
      code.focus(); window.getSelection().setBaseAndExtent(text, 1, text, 1); document.execCommand('insertText', false, '!');
      return { rendered, copied, edited: source.value };
    })()`);
    assert.deepEqual(codeBlankLines, { rendered: 'A\n\n\n', copied: 'A\n\n', edited: '```\nA!\n\n\n```' },
      'fenced code retains blank lines when displayed, copied, and edited without toolbar text entering the document');
    const codeLineEndings = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') toggle.click();
      const original = '~~~js  \\r\\nalpha\\r\\n~~~ \\t\\r\\n';
      reader.showDocument(original, 'code-line-endings.md'); toggle.click();
      const field = preview.querySelector('.visual-code-editor');
      const initial = field.value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      const untouched = source.value;
      field.value = 'alpha!\\n~~~\\nomega';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return { initial, untouched, edited: source.value };
    })()`);
    assert.deepEqual(codeLineEndings, {
      initial: 'alpha',
      untouched: '~~~js  \nalpha\n~~~ \t\n',
      edited: '~~~~js  \nalpha!\n~~~\nomega\n~~~~ \t\n',
    }, 'Visual code edits preserve normalized source on no-op sync, widen embedded fences, and retain terminal line endings');
    const indentedCodeEdit = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') toggle.click();
      const original = '    alpha\\n\\tbeta\\n\\n    gamma\\n';
      reader.showDocument(original, 'indented-code-edit.md'); toggle.click();
      const field = preview.querySelector('.visual-code-editor');
      const initial = field.value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      const untouched = source.value;
      field.value = 'alpha!\\nnew\\nbeta\\n\\ngamma';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return { initial, untouched, edited: source.value };
    })()`);
    assert.deepEqual(indentedCodeEdit, {
      initial: 'alpha\nbeta\n\ngamma',
      untouched: '    alpha\n\tbeta\n\n    gamma\n',
      edited: '    alpha!\n    new\n\tbeta\n\n    gamma\n',
    }, 'indented code sync avoids rewriting unchanged blocks and inserts lines without array-based line reconstruction');
    safeLog('log', 'Checking large-document GFM rendering.');
    await evaluate(window, `(() => {
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) toggle.click();
      window.markdownVisionReader.showDocument('alpha beta\\n\\n~~~\\n' + 'word '.repeat(200001) + '\\n~~~', 'word-count-scale.md');
      toggle.click();
      document.querySelector('.editor-views [data-view="source"]').click();
      const field = document.querySelector('#markdownSource');
      field.focus();
      field.setSelectionRange(2, 2);
      window.__countsDuringInput = [];
      field.addEventListener('input', () => {
        window.__countsDuringInput.push(document.querySelector('#editorStats').textContent.replace(/[^0-9]/g, ''));
      }, { once: true });
    })()`);
    await waitFor(window, 'document.querySelector("#editorStats").textContent.replace(/[^0-9]/g, "") === "200005"',
      'large document initial word count', 15000);
    window.webContents.debugger.attach('1.3');
    try {
      await window.webContents.debugger.sendCommand('Input.insertText', { text: ' ' });
      assert.deepEqual(await evaluate(window, 'window.__countsDuringInput'), ['200006'],
        'inserting a space updates the large-document word count during the input event');
      await evaluate(window, 'document.querySelector("#markdownSource").addEventListener("input", () => window.__countsDuringInput.push(document.querySelector("#editorStats").textContent.replace(/[^0-9]/g, "")), { once: true })');
      await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
        { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
        { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      assert.deepEqual(await evaluate(window, 'window.__countsDuringInput'), ['200006', '200005'],
        'backspace merges words and updates the count during the input event');
    } finally {
      window.webContents.debugger.detach();
    }
    await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      const field = document.querySelector('#markdownSource');
      window.__longWordExpected = reader.interfaceText('Approximate word count: {count}', { count: 1 });
      field.value = '日'.repeat(1_100_000);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, 'document.querySelector("#editorStats").textContent === window.__longWordExpected',
      'bounded word counting for an oversized no-space run', 15000);
    await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      const field = document.querySelector('#markdownSource');
      window.__denseWordExpected = reader.wordCountLabel(100_000);
      field.value = 'a '.repeat(100_000);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, 'document.querySelector("#editorStats").textContent === window.__denseWordExpected',
      'yielding word counts for many short runs', 15000);
    const pagedRender = await evaluate(window, `new Promise((resolve, reject) => {
      const reader = window.markdownVisionReader;
      if (document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click();
      const OriginalWorker = window.Worker;
      const protocols = { stream: 0, legacy: 0 };
      window.Worker = new Proxy(OriginalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (message.type === 'stream-start') protocols.stream++;
            if (message.type === 'start') protocols.legacy++;
            return postMessage(message, ...rest);
          };
          return worker;
        },
      });
      const source = ('x'.repeat(1024) + '\\n\\n').repeat(1100) + '# End\\n';
      const progress = [];
      const partialSearch = [];
      document.querySelector('#searchInput').value = 'End';
      const recordProgress = () => progress.push(document.querySelector('#documentOpenProgress').value);
      const recordPartialSearch = () => partialSearch.push({ text: document.querySelector('#searchCount').textContent,
        aria: document.querySelector('#searchCount').getAttribute('aria-label') });
      document.addEventListener('markdownvision:largedocumentbatch', recordProgress);
      document.addEventListener('markdownvision:largedocumentbatch', recordPartialSearch);
      const timer = setTimeout(() => reject(new Error('Paged render timed out')), 20000);
      document.addEventListener('markdownvision:largedocumentrendered', () => {
        clearTimeout(timer);
        recordProgress();
        document.removeEventListener('markdownvision:largedocumentbatch', recordProgress);
        document.removeEventListener('markdownvision:largedocumentbatch', recordPartialSearch);
        window.Worker = OriginalWorker;
        const sections = [...document.querySelectorAll('#markdownOutput .large-markdown-section')];
        const firstEstimatedHeight = Number(/([0-9.]+)px/.exec(sections[0]?.style.containIntrinsicSize || '')?.[1]);
        resolve({ protocols, progress, partialSearch, sections: sections.length,
          firstStart: Number(sections[0]?.dataset.sourceStart), lastEnd: Number(sections.at(-1)?.dataset.sourceEnd),
          firstEstimatedHeight,
          firstActualHeight: sections[0]?.getBoundingClientRect().height,
          paragraphs: document.querySelectorAll('#markdownOutput .large-markdown-section p').length,
          firstTextLength: document.querySelector('#markdownOutput .large-markdown-section p')?.textContent.length,
          heading: document.querySelector('#markdownOutput h1')?.textContent });
      }, { once: true });
      reader.showDocument(source, 'paged-prose.md');
    })`);
    assert.equal(pagedRender.protocols.stream, 1, 'large prose without document-wide references renders in one pass');
    assert.equal(pagedRender.protocols.legacy, 0, 'bounded prose stays on the page renderer without falling back');
    assert.ok(pagedRender.progress.length > 1
      && pagedRender.progress.every((value, index, values) => value >= 0 && value <= 1 && (!index || value >= values[index - 1]))
      && pagedRender.progress.at(-1) === 1,
    'single-pass loading progress is monotonic and reaches 100 percent');
    assert.ok(pagedRender.partialSearch.some(({ text, aria }) => text.includes('…') && aria.includes('Loading document')),
      'Find labels results from pages available so far as incomplete during rendering');
    await waitFor(window, 'searchMatchCount === 1 && !document.querySelector("#searchCount").textContent.endsWith("…")',
      'Find refreshes to the exact result count after rendering completes', 10000);
    assert.ok(pagedRender.sections > 1, 'the app emits multiple bounded DOM sections');
    assert.equal(pagedRender.firstStart, 0);
    assert.equal(pagedRender.lastEnd, 1100 * (1024 + 2) + 6);
    assert.equal(pagedRender.paragraphs, 1100);
    assert.equal(pagedRender.firstTextLength, 1024);
    assert.equal(pagedRender.heading, 'End');
    await evaluate(window, `(() => { const search = document.querySelector('#searchInput'); search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const sectionHeightRatio = Math.max(
      pagedRender.firstEstimatedHeight / pagedRender.firstActualHeight,
      pagedRender.firstActualHeight / pagedRender.firstEstimatedHeight,
    );
    assert.ok(sectionHeightRatio < 2,
      `off-screen page height estimate tracks rendered prose height (ratio ${sectionHeightRatio.toFixed(2)})`);
    const storeBackedRender = await evaluate(window, `new Promise((resolve, reject) => {
      const reader = window.markdownVisionReader;
      const OriginalWorker = window.Worker;
      const protocols = { stream: 0, legacy: 0 };
      const source = ('s'.repeat(1024) + '\\n\\n').repeat(1100) + '# Store end\\n';
      let readCalls = 0;
      const store = {
        length: source.length,
        needsDocumentContext: false,
        async readTextRange(start, end) { readCalls++; return source.slice(start, end); },
        async dispose() { this.disposed = true; },
      };
      window.Worker = new Proxy(OriginalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (message.type === 'stream-start') protocols.stream++;
            if (message.type === 'start') protocols.legacy++;
            return postMessage(message, ...rest);
          };
          return worker;
        },
      });
      const timer = setTimeout(() => reject(new Error('Store-backed render timed out')), 20000);
      document.addEventListener('markdownvision:largedocumentrendered', () => {
        clearTimeout(timer);
        window.Worker = OriginalWorker;
        const current = reader.getDocument();
        resolve({
          protocols, readCalls, sourceLength: source.length,
          lastEnd: Number(document.querySelector('#markdownOutput .large-markdown-section:last-child')?.dataset.sourceEnd),
          heading: document.querySelector('#markdownOutput h1')?.textContent,
          editorDisabled: document.querySelector('#editorToggle').disabled,
          editorSourceLength: document.querySelector('#markdownSource').value.length,
          stored: current.documentStore === store,
        });
      }, { once: true });
      reader.showDocument('', 'store-backed.md', 'store-backed-id', '', false, { documentStore: store });
    })`);
    assert.deepEqual(storeBackedRender.protocols, { stream: 1, legacy: 0 },
      'store-backed documents use the same one-pass page renderer');
    assert.ok(storeBackedRender.readCalls > 1, 'the renderer reads bounded ranges from the document store');
    assert.equal(storeBackedRender.lastEnd, storeBackedRender.sourceLength, 'store rendering consumes the full source');
    assert.equal(storeBackedRender.heading, 'Store end');
    assert.equal(storeBackedRender.editorDisabled, true, 'editing stays disabled when the test store lacks revisioned edit operations');
    assert.equal(storeBackedRender.editorSourceLength, 0);
    assert.equal(storeBackedRender.stored, true);
    }
    safeLog('log', 'Checking paged-source edit, whole-document Find, streamed Save and rebind.');
    await evaluate(window, `(() => {
      const bytesBySession = new Map();
      const originalDesktop = {};
      const editorPrototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      const originalRebind = editorPrototype.rebind;
      editorPrototype.rebind = async function(store) {
        try { return await originalRebind.call(this, store); }
        catch (error) {
          window.__pagedEditorHarness.lastRebindError = String(error?.message || error);
          window.__pagedEditorHarness.lastRebindDebug = { start: this.start, end: this.end, windowChars: this.windowChars,
            oldLength: this.store?.length, newLength: store?.length };
          throw error;
        }
      };
      for (const name of ['readDocumentRange', 'closeDocumentReadSession', 'beginSave', 'writeSaveChunk', 'commitSave', 'cancelSave']) {
        originalDesktop[name] = window.desktop[name];
      }
      originalDesktop.saveMarkdownFile = window.desktop.saveMarkdownFile;
      let sourceText = 'a'.repeat(65533) + 'NeedleBoundary\\n\\n'
        + Array.from({length: 100}, (_, index) => 'Paragraph ' + index + ' ' + 'x'.repeat(3000)).join('\\n\\n')
        + '\\n\\n<!-- managed media: assets/mv-01234567-89ab-cdef-0123-456789abcdef.png -->'
        + '\\n\\nNeedle at end';
      for (const [offset, text] of [[2 * 65536 - 2, 'QQQQQ'], [3 * 65536 - 2, 'SSZ']]) {
        sourceText = sourceText.slice(0, offset) + text + sourceText.slice(offset + text.length);
      }
      const initialBytes = new TextEncoder().encode(sourceText);
      bytesBySession.set('paged-initial', initialBytes);
      let saveChunks = [];
      let saveNumber = 0;
      window.desktop.readDocumentRange = async (id, offset) => bytesBySession.get(id)?.slice(offset, offset + 65536) || null;
      window.desktop.closeDocumentReadSession = async () => true;
      window.desktop.beginSave = async () => { saveChunks = []; return { status: 'ready', saveId: 'paged-ui-save' }; };
      window.desktop.writeSaveChunk = async (saveId, sequence, bytes) => {
        if (saveId !== 'paged-ui-save' || sequence !== saveChunks.length) return false;
        saveChunks.push(bytes.slice()); return true;
      };
      window.desktop.commitSave = async () => {
        const length = saveChunks.reduce((total, chunk) => total + chunk.length, 0);
        const bytes = new Uint8Array(length); let offset = 0;
        for (const chunk of saveChunks) { bytes.set(chunk, offset); offset += chunk.length; }
        const sessionId = 'paged-saved-' + (++saveNumber);
        bytesBySession.set(sessionId, bytes);
        window.__pagedEditorHarness.lastSavedSession = sessionId;
        return { status: 'saved', documentId: 'paged-ui-document', fileSession: {
          id: sessionId, byteLength: bytes.length, chunkBytes: 65536
        } };
      };
      window.desktop.cancelSave = async () => true;
      window.desktop.saveMarkdownFile = async (documentId, markdown, saveAs, imageReferences) => {
        window.__pagedEditorHarness.saveAs = { documentId, markdown, saveAs, imageReferences };
        return { status: 'saved', name: 'paged-copy.md', documentId: 'paged-copy-document', imageBase: '' };
      };
      const store = window.MarkdownVisionOpenDocumentStore.OpenDocumentStore.open({
        byteLength: initialBytes.length, chunkBytes: 65536,
        readRange: (offset) => initialBytes.slice(offset, offset + 65536)
      }, { pageBytes: 65536, cacheBytes: 1024 * 1024 });
      window.__pagedEditorHarness = { originalDesktop, originalRebind, editorPrototype, store, sourceText, bytesBySession };
      return store.ready.then(() => window.markdownVisionReader.showDocument('', 'paged-edit.md', 'paged-ui-document', '', false,
        { documentStore: store }));
    })()`);
    await waitFor(window, '!window.markdownVisionReader.isLargeDocumentRendering() && window.markdownVisionReader.getDocument()?.documentStore?.length > 300000',
      'paged source fixture reader completion', 30000);
    await waitFor(window, '!document.querySelector("#editorToggle").disabled', 'paged editor host capability gate', 30000);
    const initialReaderSelection = await evaluate(window, `(async () => {
      const output = document.querySelector('#markdownOutput');
      const walker = document.createTreeWalker(output, NodeFilter.SHOW_TEXT);
      let textNode = null;
      while (walker.nextNode()) if (walker.currentNode.data.includes('Needle at end')) { textNode = walker.currentNode; break; }
      if (!textNode) throw new Error('Could not find the reader text selection fixture');
      const start = textNode.data.indexOf('Needle at end');
      const range = document.createRange(); range.setStart(textNode, start); range.setEnd(textNode, start + 'Needle at end'.length);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      const store = window.markdownVisionReader.getDocument().documentStore;
      const tailStart = Math.max(0, store.length - 64);
      const tail = await store.readTextRange(tailStart, store.length, { maxChars: 64 });
      const expectedStart = tailStart + tail.lastIndexOf('Needle at end');
      const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      const original = prototype.openSelection;
      const calls = [];
      prototype.openSelection = async function(anchor, focus, direction) {
        calls.push({ anchor, focus, direction }); return original.call(this, anchor, focus, direction);
      };
      window.__initialReaderSelectionHandoff = { prototype, original, calls };
      document.querySelector('#editorToggle').click();
      return { expectedStart, expectedEnd: expectedStart + 'Needle at end'.length };
    })()`);
    await waitFor(window, `document.body.classList.contains("is-editing") && document.querySelector("#markdownSource").value.length > 0
      && !document.querySelector("#editorToggle").disabled`,
      'paged source hydration');
    const initialEditorSelection = await evaluate(window, `(() => {
      const { calls } = window.__initialReaderSelectionHandoff;
      const source = document.querySelector('#markdownSource');
      const result = { text: source.value.slice(source.selectionStart, source.selectionEnd),
        globalStart: calls[0]?.anchor, globalEnd: calls[0]?.focus };
      window.__initialReaderSelectionHandoff.prototype.openSelection = window.__initialReaderSelectionHandoff.original;
      delete window.__initialReaderSelectionHandoff;
      return result;
    })()`);
    assert.equal(initialEditorSelection.text, 'Needle at end',
      'a fresh selection in reader prose survives entry into the paged editor');
    assert.equal(initialEditorSelection.globalStart, initialReaderSelection.expectedStart,
      'reader prose maps to its exact document-wide source start');
    assert.equal(initialEditorSelection.globalEnd, initialReaderSelection.expectedEnd,
      'reader prose maps to its exact document-wide source end');
    await click('.editor-views [data-view="visual"]');
    await waitFor(window, `document.querySelector('#editorPanes').dataset.view === 'visual'`,
      'paged editor switches to Visual mode');
    assert.equal(await evaluate(window, 'window.getSelection()?.toString()'), 'Needle at end',
      'the Reader selection is preserved in Visual mode');
    await click('#editorTools [data-command="bold"]');
    await waitFor(window, `window.markdownVisionReader.getDocument().documentStore.revision > 0
      && window.markdownVisionReader.hasUnsavedChanges()`, 'Visual format writes a paged revision');
    const visualBolded = await evaluate(window, `(async () => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      return await store.readTextRange(store.length - 32, store.length, { maxChars: 32 });
    })()`);
    assert.match(visualBolded, /\*\*Needle at end\*\*/, 'Visual formatting updates the shared source revision');
    await click('#editorTools [data-command="undo"]');
    await waitFor(window, `!window.markdownVisionReader.hasUnsavedChanges()`, 'Visual format undo returns to the saved revision');
    await click('#editorTools [data-command="redo"]');
    await waitFor(window, `window.markdownVisionReader.hasUnsavedChanges()`, 'Visual format redo restores the shared revision');
    await click('#editorTools [data-command="undo"]');
    await waitFor(window, `!window.markdownVisionReader.hasUnsavedChanges()`, 'Visual format undo leaves the source baseline intact');
    await click('.editor-views [data-view="source"]');
    await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      window.__pagedSelectionExpansionOriginal = prototype.openSelection;
      prototype.openSelection = async () => { throw new RangeError('A paged selection cannot exceed 524288 characters'); };
      source.focus(); source.setSelectionRange(0, source.value.length, 'backward');
      source.dispatchEvent(new Event('select', { bubbles: true }));
      return true;
    })()`);
    await waitFor(window, `document.querySelector('#visualRestrictionAnnouncement').textContent.includes('selection is too large')
      && !document.querySelector('#markdownSource').readOnly`, 'paged selection memory-cap announcement');
    await evaluate(window, `(() => {
      const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      prototype.openSelection = window.__pagedSelectionExpansionOriginal;
      delete window.__pagedSelectionExpansionOriginal;
      document.querySelector('#visualRestrictionAnnouncement').textContent = '';
      return true;
    })()`);
    await click('#searchButton');
    await evaluate(window, `(() => { const input = document.querySelector('#searchInput'); input.value = 'needleboundary'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("NeedleBoundary") && document.querySelector("#searchCount").textContent.includes("1")',
      'paged search across a 64 KiB range boundary', 30000);
    const boundarySearchSelection = await evaluate(window, `(() => { const source = document.querySelector('#markdownSource');
      return source.value.slice(source.selectionStart, source.selectionEnd); })()`);
    assert.equal(boundarySearchSelection, 'NeedleBoundary', 'Find preserves a match split across range reads');
    await evaluate(window, `(() => {
      const input = document.querySelector('#searchInput');
      input.value = 'qq';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, `searchMatchCount === 2 && document.querySelector('#markdownSource').value.includes('QQQQQ')`,
      'paged Find counts non-overlapping repeated matches at the boundary');
    await click('#nextSearchMatch');
    await waitFor(window, `(() => {
      const source = document.querySelector('#markdownSource');
      return source.selectionStart === source.value.indexOf('QQQQQ') + 2;
    })()`, 'paged Find navigates to the second non-overlapping match');
    await evaluate(window, `(() => {
      const input = document.querySelector('#searchInput');
      input.value = 'ßz';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, `(() => {
      const source = document.querySelector('#markdownSource');
      return searchMatchCount === 1 && source.value.slice(source.selectionStart, source.selectionEnd) === 'SSZ';
    })()`, 'paged Find preserves a folded match longer than the query across a source boundary');
    await evaluate(window, `(() => {
      const store = window.__pagedEditorHarness.store;
      const original = store.iterateTextRanges;
      const state = window.__pagedFindCancellation = { chunks: 0, started: false, closed: false };
      state.restore = () => { store.iterateTextRanges = original; };
      store.iterateTextRanges = async function* (options) {
        state.restore();
        try {
          for await (const chunk of original.call(this, options)) {
            state.chunks += 1;
            if (state.chunks === 1) {
              state.started = true;
              await new Promise((resolve) => { state.release = resolve; });
            }
            yield chunk;
          }
        } finally {
          state.closed = true;
        }
      };
      window.markdownVisionEditorSearch.find('missing marker in superseded query', false);
    })()`);
    await waitFor(window, 'window.__pagedFindCancellation.started', 'obsolete Find scan to begin');
    await evaluate(window, `(() => { const input = document.querySelector('#searchInput'); input.value = 'needle at'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("Needle at end") && document.querySelector("#searchCount").textContent.includes("1")',
      'document-wide paged search and window navigation', 30000);
    const pagedSearchSelection = await evaluate(window, `(() => { const source = document.querySelector('#markdownSource');
      return source.value.slice(source.selectionStart, source.selectionEnd); })()`);
    assert.equal(pagedSearchSelection, 'Needle at', 'Find selects a match beyond the initial source window');
    await evaluate(window, 'window.__pagedFindCancellation.release()');
    await waitFor(window, 'window.__pagedFindCancellation.closed', 'obsolete Find iterator to close');
    assert.equal(await evaluate(window, 'window.__pagedFindCancellation.chunks'), 1,
      'a superseded query stops before reading another source chunk');
    await evaluate(window, `(() => { const input = document.querySelector('#searchInput');
      input.value = 'paragraph'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(window, 'document.querySelector("#searchCount").textContent.includes("100")',
      'paged Find index for overlapping navigation', 30000);
    await evaluate(window, `(() => {
      const state = window.__pagedNavigationRace = { delayFirst: true, started: false, openOffsets: [] };
      const store = window.__pagedEditorHarness.store;
      const originalIterate = store.iterateTextRanges.bind(store);
      state.store = store;
      state.originalIterate = store.iterateTextRanges;
      store.iterateTextRanges = async function* (options) {
        if (state.delayFirst) {
          state.delayFirst = false;
          state.started = true;
          await new Promise((resolve) => { state.releaseFirst = resolve; });
        }
        yield* originalIterate(options);
      };
      const prototype = window.__pagedEditorHarness.editorPrototype;
      state.editorPrototype = prototype;
      state.originalOpen = prototype.open;
      prototype.open = async function(offset) {
        state.openOffsets.push(offset);
        return state.originalOpen.call(this, offset);
      };
      window.markdownVisionEditorSearch.show(0, true);
      return true;
    })()`);
    await waitFor(window, 'window.__pagedNavigationRace.started', 'first paged Find navigation to pause', 30000);
    await evaluate(window, 'window.markdownVisionEditorSearch.show(99, true)');
    await waitFor(window, 'window.__pagedNavigationRace.openOffsets.length === 1',
      'newer paged Find navigation to open its result window', 30000);
    await evaluate(window, 'window.__pagedNavigationRace.releaseFirst()');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const pagedNavigationRace = await evaluate(window, `(() => {
      const state = window.__pagedNavigationRace;
      const result = { openCount: state.openOffsets.length, selected: document.querySelector('#markdownSource')
        .value.slice(document.querySelector('#markdownSource').selectionStart,
          document.querySelector('#markdownSource').selectionEnd) };
      state.editorPrototype.open = state.originalOpen;
      state.store.iterateTextRanges = state.originalIterate;
      return result;
    })()`);
    assert.equal(pagedNavigationRace.openCount, 1,
      'the older paged Find navigation does not open a window after the newer result was selected');
    assert.equal(pagedNavigationRace.selected.toLowerCase(), 'paragraph',
      'the newer paged Find result remains selected after the older scan completes');
    await evaluate(window, `(() => { const input = document.querySelector('#searchInput');
      input.value = 'needle at'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(window, `document.querySelector("#markdownSource").value.includes("Needle at end")
      && document.querySelector("#searchCount").textContent.includes("1")`,
      'restore paged Find query after the overlapping navigation check', 30000);
    await evaluate(window, `(() => { const source = document.querySelector('#markdownSource');
      source.setRangeText('Needled', source.selectionStart, source.selectionStart + 6, 'end');
      source.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(window, 'window.markdownVisionReader.hasUnsavedChanges()', 'paged edit revision');
    await click('#editorTools [data-command="undo"]');
    try {
      await waitFor(window, 'document.querySelector("#markdownSource").value.includes("Needle at end") && !window.markdownVisionReader.hasUnsavedChanges()',
        'paged undo restores saved revision');
    } catch (error) {
      const state = await evaluate(window, `(() => ({ value: document.querySelector('#markdownSource').value.slice(-80),
        dirty: window.markdownVisionReader.hasUnsavedChanges(),
        undoDisabled: document.querySelector('#editorTools [data-command="undo"]').disabled,
        redoDisabled: document.querySelector('#editorTools [data-command="redo"]').disabled,
        error: document.querySelector('#editorSaveError').textContent }))()`);
      throw new Error(`${error.message}: ${JSON.stringify(state)}`);
    }
    await click('#editorTools [data-command="redo"]');
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("Needled at end") && window.markdownVisionReader.hasUnsavedChanges()',
      'paged redo restores edited revision');
    await evaluate(window, `(() => { const state = window.__pagedEditorHarness;
      const replaceRange = state.store.replaceRange.bind(state.store); let fail = true;
      state.store.replaceRange = (...args) => {
        if (fail) { fail = false; return Promise.reject(new Error('Injected transient edit failure')); }
        return replaceRange(...args);
      };
      const source = document.querySelector('#markdownSource');
      source.setRangeText('!', source.selectionEnd, source.selectionEnd, 'end');
      source.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(window, `!document.querySelector("#editorSaveError").hidden && !document.querySelector("#markdownSource").readOnly
      && document.querySelector("#markdownSource").value.includes("Needled! at end")`,
      'failed paged edit stays visible and recoverable');
    await evaluate(window, `(() => { const source = document.querySelector('#markdownSource');
      source.setRangeText('?', source.selectionEnd, source.selectionEnd, 'end');
      source.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(window, `document.querySelector("#editorSaveError").hidden
      && document.querySelector("#markdownSource").value.includes("Needled!? at end")`,
      'next paged input retries the complete pending edit');
    const recoveredEdit = await evaluate(window, `(async () => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      return await store.readTextRange(store.length - 24, store.length);
    })()`);
    assert.ok(recoveredEdit.endsWith('Needled!? at end'), 'retry commits the visible complete textarea value');
    await click('#editorSave');
    try {
    await waitFor(window, '!window.markdownVisionReader.hasUnsavedChanges() && window.markdownVisionReader.getDocument().documentStore.revision === 0 && window.__pagedEditorHarness.lastSavedSession === "paged-saved-1"',
        'paged streamed Save and session rebind', 30000);
    } catch (error) {
      const failure = await evaluate(window, `(() => ({ dirty: window.markdownVisionReader.hasUnsavedChanges(),
        sameStore: window.markdownVisionReader.getDocument().documentStore === window.__pagedEditorHarness.store,
        revision: window.markdownVisionReader.getDocument().documentStore.revision,
        saveError: document.querySelector('#editorSaveError').textContent,
        status: document.querySelector('#editorDirty').textContent,
        length: window.markdownVisionReader.getDocument().documentStore.length }))()`);
      throw new Error(`${error.message}; paged Save state: ${JSON.stringify(failure)}`);
    }
    const pagedSaveResult = await evaluate(window, `(async () => {
      const doc = window.markdownVisionReader.getDocument();
      const tail = await doc.documentStore.readTextRange(doc.documentStore.length - 20, doc.documentStore.length);
      return { tail, revision: doc.documentStore.revision, fullLength: doc.documentStore.length };
    })()`);
    assert.ok(pagedSaveResult.tail.endsWith('Needled!? at end'));
    assert.equal(pagedSaveResult.revision, 0, 'the fresh backing store becomes the new saved baseline');
    assert.ok(pagedSaveResult.fullLength > 300000);
    await click('#editorTools [data-command="undo"]');
    try {
      await waitFor(window, `document.querySelector("#markdownSource").value.includes("Needled at end")
        && window.markdownVisionReader.hasUnsavedChanges()`, 'undo after paged Save/rebind');
    } catch (error) {
      const state = await evaluate(window, `(() => ({ tail: document.querySelector('#markdownSource').value.slice(-64),
        dirty: window.markdownVisionReader.hasUnsavedChanges(), revision: window.markdownVisionReader.getDocument().documentStore.revision,
        undoDisabled: document.querySelector('#editorTools [data-command="undo"]').disabled,
        redoDisabled: document.querySelector('#editorTools [data-command="redo"]').disabled,
        error: document.querySelector('#editorSaveError').textContent }))()`);
      throw new Error(`${error.message}: ${JSON.stringify(state)}`);
    }
    const undoAfterPagedSave = await evaluate(window, `(async () => ({
      tail: await window.markdownVisionReader.getDocument().documentStore.readTextRange(
        window.markdownVisionReader.getDocument().documentStore.length - 24,
        window.markdownVisionReader.getDocument().documentStore.length),
      revision: window.markdownVisionReader.getDocument().documentStore.revision,
      dirty: window.markdownVisionReader.hasUnsavedChanges(),
    }))()`);
    assert.ok(undoAfterPagedSave.tail.endsWith('Needled at end'));
    assert.notEqual(undoAfterPagedSave.revision, 0, 'undo after Save creates an unsaved revision on the fresh store');
    assert.equal(undoAfterPagedSave.dirty, true);
    await click('#editorTools [data-command="redo"]');
    await waitFor(window, `document.querySelector("#markdownSource").value.includes("Needled!? at end")
      && window.markdownVisionReader.hasUnsavedChanges()`, 'redo after paged Save/rebind');
    const redoAfterPagedSave = await evaluate(window, `(async () => ({
      tail: await window.markdownVisionReader.getDocument().documentStore.readTextRange(
        window.markdownVisionReader.getDocument().documentStore.length - 24,
        window.markdownVisionReader.getDocument().documentStore.length),
      dirty: window.markdownVisionReader.hasUnsavedChanges(),
    }))()`);
    assert.ok(redoAfterPagedSave.tail.endsWith('Needled!? at end'));
    assert.equal(redoAfterPagedSave.dirty, true);
    await evaluate(window, `(() => { const source = document.querySelector('#markdownSource');
      const start = source.value.lastIndexOf('Needled');
      source.setRangeText('Needled twice', start, start + 7, 'end');
      source.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(window, 'window.markdownVisionReader.hasUnsavedChanges()', 'post-rebind edit');
    await click('#editorSave');
    try {
      await waitFor(window, '!window.markdownVisionReader.hasUnsavedChanges() && window.markdownVisionReader.getDocument().documentStore.revision === 0 && window.__pagedEditorHarness.lastSavedSession === "paged-saved-2"',
        'second paged streamed Save and rebind', 30000);
    } catch (error) {
      const failure = await evaluate(window, `(() => ({ dirty: window.markdownVisionReader.hasUnsavedChanges(),
        revision: window.markdownVisionReader.getDocument().documentStore.revision,
        savedSession: window.__pagedEditorHarness.lastSavedSession,
        savedTail: new TextDecoder().decode(window.__pagedEditorHarness.bytesBySession.get(window.__pagedEditorHarness.lastSavedSession)).slice(-32),
        rebindError: window.__pagedEditorHarness.lastRebindError || '',
        rebindDebug: window.__pagedEditorHarness.lastRebindDebug || null,
        saveError: document.querySelector('#editorSaveError').textContent,
        editorReadOnly: document.querySelector('#markdownSource').readOnly }))()`);
      throw new Error(`${error.message}; second paged Save state: ${JSON.stringify(failure)}`);
    }
    const secondSaveResult = await evaluate(window, `(async () => {
      const doc = window.markdownVisionReader.getDocument();
      return { tail: await doc.documentStore.readTextRange(doc.documentStore.length - 24, doc.documentStore.length),
        revision: doc.documentStore.revision, differentSession: doc.documentStore !== window.__pagedEditorHarness.store };
    })()`);
    assert.ok(secondSaveResult.tail.endsWith('Needled twice!? at end'));
    assert.equal(secondSaveResult.revision, 0, 'the second Save also establishes a fresh baseline');
    assert.equal(secondSaveResult.differentSession, true);
    const readerSelectionRestore = await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      const start = source.value.lastIndexOf('Needled twice');
      if (start < 0) throw new Error('The final paged edit is not present in the active source window');
      source.focus();
      source.setSelectionRange(start, start + 'Needled twice'.length);
      return { localStart: start, text: source.value.slice(start, start + 'Needled twice'.length) };
    })()`);
    assert.equal(readerSelectionRestore.text, 'Needled twice');
    await click('#editorToggle');
    await waitFor(window, `!document.body.classList.contains('is-editing')
      && window.markdownVisionReader.getDocument()?.loading === false`, 'paged reader restoration', 30000);
    const restoredReaderSelection = await evaluate(window, `(() => {
      const selection = window.getSelection();
      const node = selection?.anchorNode?.nodeType === Node.ELEMENT_NODE
        ? selection.anchorNode : selection?.anchorNode?.parentElement;
      const section = node?.closest('#markdownOutput > .large-markdown-section');
      return { text: selection?.toString() || '', sourceStart: Number(section?.dataset.sourceStart),
        sourceEnd: Number(section?.dataset.sourceEnd), outputEnd: Number(document.querySelector('#markdownOutput')
          ?.lastElementChild?.dataset.sourceEnd) };
    })()`);
    assert.equal(restoredReaderSelection.text, 'Needled twice',
      'returning from the paged editor restores the document-wide reader selection after releasing the textarea');
    assert.ok(restoredReaderSelection.sourceStart > restoredReaderSelection.outputEnd / 2,
      `reader selection restoration returns to the saved location near the document tail: ${JSON.stringify(restoredReaderSelection)}`);
    const readerSelectionHandoff = await evaluate(window, `(async () => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      const tailStart = Math.max(0, store.length - 64);
      const tail = await store.readTextRange(tailStart, store.length, { maxChars: 64 });
      const localStart = tail.lastIndexOf('Needled twice');
      if (localStart < 0) throw new Error('The saved selection marker is absent from the document tail');
      const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      const original = prototype.openSelection;
      const calls = [];
      prototype.openSelection = async function(anchor, focus, direction) {
        calls.push({ anchor, focus, direction });
        return original.call(this, anchor, focus, direction);
      };
      window.__pagedReaderSelectionHandoff = { prototype, original, calls };
      document.querySelector('#editorToggle').click();
      return { expectedStart: tailStart + localStart, expectedEnd: tailStart + localStart + 'Needled twice'.length };
    })()`);
    await waitFor(window, `document.body.classList.contains('is-editing')
      && document.querySelector('#markdownSource').value.length > 0
      && !document.querySelector('#editorToggle').disabled`, 'reader selection paged edit handoff');
    const restoredPagedSelection = await evaluate(window, `(() => {
      const { calls } = window.__pagedReaderSelectionHandoff;
      const source = document.querySelector('#markdownSource');
      const result = { text: source.value.slice(source.selectionStart, source.selectionEnd),
        globalStart: calls.at(-1)?.anchor, globalEnd: calls.at(-1)?.focus };
      window.__pagedReaderSelectionHandoff.prototype.openSelection = window.__pagedReaderSelectionHandoff.original;
      delete window.__pagedReaderSelectionHandoff;
      return result;
    })()`);
    assert.equal(restoredPagedSelection.text, 'Needled twice',
      'entering paged Edit preserves the selected reader text instead of jumping to the viewport');
    assert.equal(restoredPagedSelection.globalStart, readerSelectionHandoff.expectedStart,
      'reader selection start is resolved to its document-wide UTF-16 offset');
    assert.equal(restoredPagedSelection.globalEnd, readerSelectionHandoff.expectedEnd,
      'reader selection end is resolved to its document-wide UTF-16 offset');
    const unchangedReader = await evaluate(window, `(() => {
      const output = document.querySelector('#markdownOutput');
      const firstPage = output.firstElementChild;
      const lastPage = output.lastElementChild;
      document.querySelector('#editorToggle').click();
      return {
        reusedPages: Boolean(firstPage && lastPage && output.firstElementChild === firstPage
          && output.lastElementChild === lastPage),
        rendering: window.markdownVisionReader.isLargeDocumentRendering(),
        selected: window.getSelection().toString(),
      };
    })()`);
    assert.deepEqual(unchangedReader, { reusedPages: true, rendering: false, selected: 'Needled twice' },
      'returning from Edit at the same revision keeps the reader tree and selection without starting a render');
    await click('#editorToggle');
    await waitFor(window, `document.body.classList.contains('is-editing') && !document.querySelector('#editorToggle').disabled`,
      'paged Edit before simulated reader refresh failure');
    await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      const start = source.value.lastIndexOf('Needled twice');
      if (start < 0) throw new Error('The editor did not reopen at the tail');
      source.setRangeText('Unsaved needle', start, start + 'Needled twice'.length, 'select');
      source.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, `window.markdownVisionReader.hasUnsavedChanges() && !document.querySelector('#editorToggle').disabled`,
      'paged edit to commit before simulated reader refresh failure');
    await evaluate(window, `(() => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      const readTextRange = store.readTextRange;
      store.readTextRange = async function() {
        this.readTextRange = readTextRange;
        throw new RangeError('Injected reader refresh allocation failure');
      };
      window.__readerRefreshFailureStore = store;
      document.querySelector('#editorToggle').click();
    })()`);
    await waitFor(window, `(() => {
      const doc = window.markdownVisionReader.getDocument();
      return doc.partial && !doc.loading && doc.documentStore === window.__readerRefreshFailureStore
        && window.markdownVisionReader.hasUnsavedChanges() && !document.querySelector('#editorToggle').disabled;
    })()`, 'failed Reader refresh keeps the editable draft and marks the Reader incomplete');
    await click('#editorToggle');
    try {
      await waitFor(window, `(() => {
      const source = document.querySelector('#markdownSource');
      return document.body.classList.contains('is-editing') && source.value.includes('Unsaved needle');
      })()`, 'reentering Edit recovers unsaved tail text after reader refresh fails');
    } catch (error) {
      const state = await evaluate(window, `(async () => { const doc = window.markdownVisionReader.getDocument();
        const store = window.__readerRefreshFailureStore;
        const tail = await store.readTextRange(Math.max(0, store.length - 128), store.length);
        return { editing: document.body.classList.contains('is-editing'),
        activeElement: document.activeElement?.id, sourceLength: document.querySelector('#markdownSource')?.value.length,
        hasDraft: document.querySelector('#markdownSource')?.value.includes('Unsaved needle'),
        toggleDisabled: document.querySelector('#editorToggle')?.disabled,
        loading: doc?.loading, partial: doc?.partial, revision: store.revision,
        storeRetained: doc?.documentStore === store, disposed: store?._disposed, tail };
      })()`);
      throw new Error(`${error.message}: ${JSON.stringify(state)}`);
    }
    await waitFor(window, `!document.querySelector('#editorToggle').disabled`, 'Edit is ready after refresh recovery');
    await evaluate(window, `(() => {
      const store = window.__readerRefreshFailureStore;
      const readTextRange = store.readTextRange;
      store.readTextRange = async function(...args) {
        this.readTextRange = readTextRange;
        await new Promise((resolve) => { window.__releaseCancelledReaderRead = resolve; });
        return readTextRange.apply(this, args);
      };
      document.querySelector('#editorToggle').click();
    })()`);
    await waitFor(window, `window.__releaseCancelledReaderRead && !document.querySelector('#cancelDocumentRead').hidden`,
      'Reader refresh awaits a source range with Cancel available');
    await click('#cancelDocumentRead');
    await evaluate(window, `(() => { window.__releaseCancelledReaderRead(); delete window.__releaseCancelledReaderRead; })()`);
    await waitFor(window, `(() => {
      const doc = window.markdownVisionReader.getDocument();
      return doc.partial && !doc.loading && doc.documentStore === window.__readerRefreshFailureStore
        && window.markdownVisionReader.hasUnsavedChanges() && !document.querySelector('#editorToggle').disabled;
    })()`, 'cancelled Reader refresh also keeps the editable draft');
    await click('#editorToggle');
    await waitFor(window, `document.body.classList.contains('is-editing')
      && document.querySelector('#markdownSource').value.includes('Unsaved needle')`, 'reopen the draft after cancelling');
    await click('#editorSave');
    await waitFor(window, `window.__pagedEditorHarness.lastSavedSession === 'paged-saved-3'
      && !window.markdownVisionReader.hasUnsavedChanges()`, 'save the preserved draft after failure and cancellation');
    await click('#editorSaveAs');
    await waitFor(window, `(() => { const state = window.__pagedEditorHarness.saveAs;
      const doc = window.markdownVisionReader.getDocument();
      return state?.saveAs === true && doc?.name === 'paged-copy.md' && !doc.documentStore
        && !window.markdownVisionReader.hasUnsavedChanges(); })()`, 'store-backed Save As keeps the existing host dialog path');
    const pagedSaveAs = await evaluate(window, `(() => {
      const state = window.__pagedEditorHarness.saveAs;
      return { saveAs: state.saveAs, documentId: state.documentId, length: state.markdown.length,
        hasSavedDraft: state.markdown.includes('Unsaved needle'), mediaReferences: state.imageReferences };
    })()`);
    assert.equal(pagedSaveAs.saveAs, true, 'store-backed Save As opens the host Save As path');
    assert.equal(pagedSaveAs.documentId, 'paged-ui-document', 'Save As uses the current document identity');
    assert.equal(pagedSaveAs.hasSavedDraft, true, 'Save As includes the latest shared-store draft');
    assert.ok(pagedSaveAs.mediaReferences.includes('mv-01234567-89ab-cdef-0123-456789abcdef.png'),
      'Save As carries managed media references from the paged document');
    await evaluate(window, 'delete window.__readerRefreshFailureStore');
    await evaluate(window, `(() => window.markdownVisionReader.showDocument('# Harness end\\n', 'harness-end.md'))()`);
    await evaluate(window, `(() => {
      for (const [name, value] of Object.entries(window.__pagedEditorHarness.originalDesktop)) window.desktop[name] = value;
      window.__pagedEditorHarness.editorPrototype.rebind = window.__pagedEditorHarness.originalRebind;
      delete window.__pagedEditorHarness;
    })()`);
    if (pagedEditOnly) {
      const storeRenderFailure = await evaluate(window, `new Promise(async (resolve, reject) => {
        const reader = window.markdownVisionReader;
        const source = 'x'.repeat(300 * 1024);
        const bytes = new TextEncoder().encode(source);
        let closeCalls = 0;
        const store = window.MarkdownVisionOpenDocumentStore.OpenDocumentStore.open({
          byteLength: bytes.length, chunkBytes: 256 * 1024,
          async readRange(offset) { return bytes.subarray(offset, offset + 256 * 1024); },
          async closeSession() { closeCalls += 1; },
        }, { pageBytes: 256 * 1024, cacheBytes: 1024 * 1024 });
        await store.ready;
        window.__storeRenderFailureStore = store;
        const OriginalWorker = window.Worker;
        window.Worker = new Proxy(OriginalWorker, {
          construct(target, args, newTarget) {
            const worker = Reflect.construct(target, args, newTarget);
            const postMessage = worker.postMessage.bind(worker);
            worker.postMessage = (message, ...rest) => {
              if (message.type === 'stream-chunk') {
                setTimeout(() => worker.onmessage?.({ data: { type: 'error', code: 'MARKDOWN_BLOCK_TOO_LARGE',
                  message: 'injected oversized paragraph' } }), 0);
                return;
              }
              return postMessage(message, ...rest);
            };
            return worker;
          },
        });
        const timer = setTimeout(() => reject(new Error('Store-backed render failure recovery timed out: '
          + JSON.stringify({ renderFailed, loading: reader.getDocument()?.loading,
            partial: reader.getDocument()?.partial, rendering: reader.isLargeDocumentRendering(),
            fallback: document.querySelector('#markdownOutput pre.reader-page-source-fallback')?.textContent.length,
            label: document.querySelector('#documentOpenLabel')?.textContent,
            storeDisposed: store._disposed, closeCalls }))), 30000);
        let renderFailed = false;
        const onFailure = () => { renderFailed = true; window.Worker = OriginalWorker; };
        document.addEventListener('markdownvision:largedocumentrenderfailed', onFailure, { once: true });
        if (document.body.classList.contains('is-editing')) {
          document.querySelector('#editorToggle').click();
          const deactivateDeadline = Date.now() + 10000;
          while (document.body.classList.contains('is-editing') && Date.now() < deactivateDeadline) {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        }
        reader.showDocument('', 'oversized-paragraph.md', 'store-render-failure', '', false,
          { loading: true, partial: true, documentStore: store });
        const finish = () => {
          const documentState = reader.getDocument();
          const fallback = document.querySelector('#markdownOutput pre.reader-page-source-fallback');
          const label = document.querySelector('#documentOpenLabel');
          const progress = document.querySelector('#documentOpenProgress');
          if (!renderFailed || documentState?.loading || !fallback || !label?.textContent.includes('Loading stopped')) {
            setTimeout(finish, 10);
            return;
          }
          clearTimeout(timer);
          resolve({ retainedStore: documentState.documentStore === store, partial: documentState.partial,
            storeDisposed: store._disposed, closeCalls, fallbackLength: fallback.textContent.length,
            fallbackMatches: fallback.textContent === source.slice(0, 64 * 1024),
            toggleDisabled: document.querySelector('#editorToggle').disabled,
            statusHidden: document.querySelector('#documentOpenStatus').hidden,
            progressHidden: progress.hidden, label: label.textContent, sourceLength: store.length });
        };
        requestAnimationFrame(finish);
      })`);
      assert.equal(storeRenderFailure.retainedStore && storeRenderFailure.partial && !storeRenderFailure.storeDisposed, true,
        'an oversized store-backed block keeps the full source model after Reader rendering fails');
      assert.equal(storeRenderFailure.closeCalls, 0, 'the recoverable source session stays open');
      assert.equal(storeRenderFailure.fallbackMatches, true,
        'a bounded raw Markdown preview remains visible when no rendered page could be produced');
      assert.equal(storeRenderFailure.toggleDisabled, false, 'the user can enter the bounded editor after a render failure');
      assert.equal(storeRenderFailure.statusHidden, false, 'the incomplete preview state remains visible');
      assert.equal(storeRenderFailure.progressHidden, true, 'failed rendering clears the stale progress bar');
      assert.equal(storeRenderFailure.label, await evaluate(window,
        "interfaceText('Loading stopped. This preview is incomplete.')"),
      'the status clearly labels the retained source preview as incomplete');
      const beforeFailureEditorState = await evaluate(window,
        'document.body.classList.contains("is-editing")');
      if (!beforeFailureEditorState) await click('#editorToggle');
      try {
        await waitFor(window, `document.body.classList.contains('is-editing')
          && document.querySelector('#markdownSource')?.value.length > 0
          && !document.querySelector('#editorToggle').disabled`,
        'the retained store still hydrates the bounded Markdown editor after the Reader failure');
      } catch (error) {
        const state = await evaluate(window, `(() => { const doc = window.markdownVisionReader.getDocument();
          return { editing: document.body.classList.contains('is-editing'),
            sourceLength: document.querySelector('#markdownSource')?.value.length,
            sourceReadOnly: document.querySelector('#markdownSource')?.readOnly,
            toggleDisabled: document.querySelector('#editorToggle')?.disabled,
            saveError: document.querySelector('#editorSaveError')?.textContent,
            storeRetained: doc?.documentStore === window.__storeRenderFailureStore,
            loading: doc?.loading, partial: doc?.partial,
            status: document.querySelector('#documentOpenLabel')?.textContent } })()`);
        throw new Error(`${error.message}: ${JSON.stringify(state)}`);
      }
      await evaluate(window, `window.markdownVisionReader.showDocument('# Harness end\\n', 'harness-end.md')`);
      safeLog('log', 'Focused paged-editor Find/Save/rebind checks passed.');
      return;
    }
    const streamedOversizedFence = await evaluate(window, `new Promise((resolve, reject) => {
      const reader = window.markdownVisionReader;
      const fence = String.fromCharCode(96).repeat(3);
      const source = '# Before code\\n\\n' + fence + 'js\\n' + String.fromCodePoint(0x1f600).repeat(525_000)
        + '\\n' + fence + '\\n\\n# After code\\n';
      const readSizes = [];
      const store = {
        length: source.length,
        needsDocumentContext: false,
        async readTextRange(start, end) {
          readSizes.push(end - start);
          if (end - start > 128 * 1024) throw new Error('unbounded source read');
          return source.slice(start, end);
        },
        async dispose() { this.disposed = true; },
      };
      const fail = (event) => {
        clearTimeout(timer);
        reject(new Error('Oversized code block render failed: ' + (event.detail?.message || 'unknown renderer error')));
      };
      const timer = setTimeout(() => reject(new Error('Oversized code block render timed out')), 30000);
      document.addEventListener('markdownvision:largedocumentrenderfailed', fail, { once: true });
      document.addEventListener('markdownvision:largedocumentrendered', () => {
        clearTimeout(timer);
        document.removeEventListener('markdownvision:largedocumentrenderfailed', fail);
        const pre = document.querySelector('#markdownOutput pre');
        const code = pre?.querySelector(':scope > code');
        const segments = [...(code?.children || [])];
        let sourceCursor = source.indexOf(fence + 'js\\n') + (fence + 'js\\n').length;
        let visibleCursor = 0;
        const codeRangesValid = segments.every((segment) => {
          const start = Number(segment.dataset.sourceStart);
          const end = Number(segment.dataset.sourceEnd);
          const visibleStart = Number(segment.dataset.visibleStart);
          const visibleEnd = Number(segment.dataset.visibleEnd);
          const valid = start === sourceCursor && visibleStart === visibleCursor
            && end - start === visibleEnd - visibleStart && end - start === segment.textContent.length;
          sourceCursor = end;
          visibleCursor = visibleEnd;
          return valid;
        });
        resolve({ reads: readSizes.length, maxReadSize: Math.max(...readSizes), sourceLength: source.length, textLength: code?.textContent.length,
          codeRangesValid, codeBodyStart: source.indexOf(fence + 'js\\n') + (fence + 'js\\n').length,
          codeBodyEnd: sourceCursor, codeBodyEndExpected: source.indexOf(fence + '\\n\\n# After code\\n'),
          codeVisibleLength: visibleCursor,
          codeInfo: pre?.dataset.codeInfo, terminalNewline: pre?.dataset.codeTerminalNewline,
          detected: pre?.dataset.codeDetected, controls: Boolean(pre?.querySelector('.code-block-controls')),
          after: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent,
          lastEnd: Number(document.querySelector('#markdownOutput .large-markdown-section:last-child')?.dataset.sourceEnd),
        });
      }, { once: true });
      reader.showDocument('', 'oversized-fence.md', 'oversized-fence-id', '', false, { documentStore: store });
    })`);
    assert.ok(streamedOversizedFence.reads > 5, 'large fenced code uses bounded store range reads');
    assert.ok(streamedOversizedFence.maxReadSize > 64 * 1024 && streamedOversizedFence.maxReadSize <= 128 * 1024,
      'render source reads align with the bounded 128 KiB worker page size');
    assert.equal(streamedOversizedFence.textLength, 1_050_001, 'a single long code line renders without materializing its full block');
    assert.equal(streamedOversizedFence.codeRangesValid, true,
      'every rendered code segment keeps contiguous document-wide source and visible-text offsets');
    assert.equal(streamedOversizedFence.codeBodyEnd, streamedOversizedFence.codeBodyEndExpected,
      'streamed code source ranges stop immediately before the closing fence');
    assert.equal(streamedOversizedFence.codeVisibleLength, streamedOversizedFence.textLength,
      'visible code offsets account for the complete rendered body');
    assert.equal(streamedOversizedFence.codeInfo, 'js');
    assert.equal(streamedOversizedFence.terminalNewline, 'true');
    assert.equal(streamedOversizedFence.detected, '', 'large code skips an unbounded syntax-detection scan');
    assert.equal(streamedOversizedFence.controls, true, 'the completed large code block retains its copy and language controls');
    assert.equal(streamedOversizedFence.after, 'After code', 'GFM rendering resumes after the large code fence');
    assert.equal(streamedOversizedFence.lastEnd, streamedOversizedFence.sourceLength,
      'the code and surrounding Markdown cover the entire source');
    const referencedPagedRender = await evaluate(window, `new Promise((resolve, reject) => {
      const reader = window.markdownVisionReader;
      const OriginalWorker = window.Worker;
      const protocols = { stream: 0, legacy: 0 };
      window.Worker = new Proxy(OriginalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (message.type === 'stream-start') protocols.stream++;
            if (message.type === 'start') protocols.legacy++;
            return postMessage(message, ...rest);
          };
          return worker;
        },
      });
      const source = '[go][later]\\n\\n' + ('x'.repeat(1024) + '\\n\\n').repeat(1100) + '[later]: https://example.test/target\\n';
      const timer = setTimeout(() => reject(new Error('Forward-reference render timed out')), 20000);
      document.addEventListener('markdownvision:largedocumentrendered', () => {
        clearTimeout(timer);
        window.Worker = OriginalWorker;
        resolve({ protocols, href: document.querySelector('#markdownOutput a')?.getAttribute('href') });
      }, { once: true });
      reader.showDocument(source, 'forward-reference.md');
    })`);
    assert.deepEqual(referencedPagedRender.protocols, { stream: 2, legacy: 0 },
      'forward reference definitions use a context pass before paged rendering');
    assert.equal(referencedPagedRender.href, 'https://example.test/target', 'forward references resolve across streamed pages');
    const recoveredRender = await evaluate(window, `new Promise((resolve, reject) => {
      const reader = window.markdownVisionReader;
      const output = document.querySelector('#markdownOutput');
      const originalAppend = output.append;
      let throwOnSection = true;
      output.append = function(...nodes) {
        if (throwOnSection && nodes.some((node) => node instanceof Element && node.matches('.large-markdown-section'))) {
          throwOnSection = false;
          throw new RangeError('simulated renderer memory pressure');
        }
        return originalAppend.apply(this, nodes);
      };
      const timer = setTimeout(() => reject(new Error('Graceful render recovery timed out')), 20000);
      document.addEventListener('markdownvision:largedocumentrenderfailed', () => {
        clearTimeout(timer);
        output.append = originalAppend;
        resolve({
          heading: output.querySelector('h1')?.textContent,
          sections: output.querySelectorAll('.large-markdown-section').length,
          status: document.querySelector('#documentOpenLabel').textContent,
        });
      }, { once: true });
      reader.showDocument('# Safe preview\\n\\n' + ('x'.repeat(1024) + '\\n\\n').repeat(1100), 'render-pressure.md');
    })`);
    assert.equal(recoveredRender.heading, 'Safe preview', 'render allocation failure retains a bounded readable preview');
    assert.equal(recoveredRender.sections, 0, 'render allocation failure releases appended page DOM');
    assert.equal(recoveredRender.status, 'Could not open document', 'render allocation failure is reported in the live status');
    await evaluate(window, `(() => {
      if (document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click();
      window.__oversizeProtocols = { stream: 0, legacy: 0 };
      window.__originalWorker = window.Worker;
      window.Worker = new Proxy(window.__originalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (message.type === 'stream-start') window.__oversizeProtocols.stream++;
            if (message.type === 'start') window.__oversizeProtocols.legacy++;
            return postMessage(message, ...rest);
          };
          return worker;
        },
      });
      const padding = '~~~\\n' + 'x'.repeat(1_000_020) + '\\n~~~\\n\\n';
      window.markdownVisionReader.showDocument('Find **this** phrase.\\n\\nFind\\n\\nthis phrase.\\n\\n' + padding
        + 'Find *this* phrase near the end.\\n\\n' + 'marker '.repeat(20_001) + '\\n\\n**mark**er at the end.', 'streamed-search.md');
      if (document.querySelector('#searchPanel').hidden) document.querySelector('#searchButton').click();
      const search = document.querySelector('#searchInput');
      search.value = 'find this phrase';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, 'searchMatchCount === 2', 'streamed search finds phrases crossing inline formatting', 15000);
    const firstStreamMatch = await evaluate(window, '[...CSS.highlights.get("markdown-search-active")][0].toString()');
    assert.equal(firstStreamMatch, 'Find this phrase');
    await evaluate(window, 'document.querySelector("#nextSearchMatch").click()');
    await waitFor(window, 'activeSearchMatchIndex === 1 && CSS.highlights.get("markdown-search-active")?.size === 1',
      'streamed search activates the next cross-format match', 5000);
    const lastStreamMatch = await evaluate(window, `(() => {
      const active = CSS.highlights.get('markdown-search-active');
      const match = active && [...active][0];
      return { index: activeSearchMatchIndex, count: searchMatchCount, text: match?.toString() || null,
        paragraph: match?.startContainer.parentElement?.textContent || null };
    })()`);
    assert.deepEqual(lastStreamMatch, { index: 1, count: 2,
      text: 'Find this phrase', paragraph: 'Find this phrase near the end.' });
    await evaluate(window, `(() => {
      const search = document.querySelector('#searchInput');
      search.value = 'marker';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, 'searchMatchCount === 20002', 'streamed search counts every match beyond the old cap', 15000);
    const oversizeProtocols = await evaluate(window, `(() => {
      window.Worker = window.__originalWorker;
      return window.__oversizeProtocols;
    })()`);
    assert.equal(oversizeProtocols.stream, 1, 'oversized blocks are checked by the page protocol first');
    assert.equal(oversizeProtocols.legacy, 1, 'a block beyond the configured carry limit falls back to the compatible parser');
    await evaluate(window, 'document.querySelector("#previousSearchMatch").click()');
    const lastFrequentMatch = await evaluate(window, `(() => {
      const match = [...CSS.highlights.get('markdown-search-active')][0];
      return { text: match.toString(), paragraph: match.startContainer.parentElement.closest('p').textContent };
    })()`);
    assert.deepEqual(lastFrequentMatch, { text: 'marker', paragraph: 'marker at the end.' });
    await evaluate(window, 'document.querySelector("#nextSearchMatch").click()');
    assert.equal(await evaluate(window, 'activeSearchMatchIndex'), 0, 'navigation wraps from the last result to the first');
    await evaluate(window, `(() => {
      const output = document.querySelector('#markdownOutput');
      output.replaceChildren(document.createTextNode('marker '.repeat(1_000_001)));
      const search = document.querySelector('#searchInput');
      search.value = 'marker';
      window.__denseSearchStartedAt = performance.now();
      search.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(window, 'searchMatchCount === 1_000_001', 'reader search counts one million matches without retaining a range per result', 30000);
    await click('#previousSearchMatch');
    const denseSearchLastMatch = await evaluate(window, `(() => {
      const active = CSS.highlights.get('markdown-search-active');
      const range = active && [...active][0];
      return { index: activeSearchMatchIndex, count: searchMatchCount,
        activeRangeCount: active?.size || 0, passiveRangeCount: CSS.highlights.get('markdown-search')?.size || 0,
        text: range?.toString(), offset: range?.startOffset,
        elapsedMs: performance.now() - window.__denseSearchStartedAt };
    })()`);
    const { elapsedMs, ...denseSearchState } = denseSearchLastMatch;
    assert.deepEqual(denseSearchState, { index: 1_000_000, count: 1_000_001,
      activeRangeCount: 1, passiveRangeCount: 0, text: 'marker', offset: 7_000_000 },
    'checkpoint replay reaches the last of one million matches without keeping one DOM range per result');
    safeLog('log', `One million dense reader matches counted and navigated in ${Math.round(elapsedMs)} ms.`);
    const largeCodeCopy = await evaluate(window, `(async () => {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = 'small code';
      const controls = document.createElement('div');
      controls.className = 'code-block-controls';
      const button = document.createElement('button');
      button.className = 'code-copy-button';
      controls.append(button);
      pre.append(code, controls);
      document.body.append(pre);
      const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      let copied = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true,
        value: { writeText: async (text) => { copied.push(text); } } });
      let cloneCalls = 0;
      pre.cloneNode = () => { cloneCalls++; throw new Error('copy must not clone the code block'); };
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const successfulCopy = document.getElementById('codeCopyStatus')?.textContent;
      const originalWalker = document.createTreeWalker;
      document.createTreeWalker = () => {
        let read = false;
        return { currentNode: null, nextNode() {
          if (read) return false;
          read = true;
          this.currentNode = { data: { length: MAX_CODE_COPY_CHARS + 1 } };
          return true;
        } };
      };
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      document.createTreeWalker = originalWalker;
      const rejectedCopy = document.getElementById('codeCopyStatus')?.textContent;
      pre.remove();
      if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
      else delete navigator.clipboard;
      return { copied, cloneCalls, successfulCopy, rejectedCopy };
    })()`);
    assert.deepEqual(largeCodeCopy, { copied: ['small code'], cloneCalls: 0,
      successfulCopy: 'Code copied', rejectedCopy: 'Could not copy code' },
    'copy reads code without cloning the pre and rejects payloads above its bounded clipboard budget');
    await evaluate(window, 'document.querySelector("#closeSearch").click()');
    const streamProgress = await evaluate(window, `new Promise((resolve, reject) => {
      const worker = new Worker('large-markdown-worker.js');
      const source = '# Heading\\n\\n| A | B |\\n| --- | --- |\\n' + '| row | value |\\n'.repeat(4000) + '\\nAfter.';
      const progress = [];
      let tableStart, tableEnd, rowBatches = 0;
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('Progress check timed out')); }, 20000);
      worker.onmessage = ({data}) => {
        if (data.type === 'error') { clearTimeout(timer); worker.terminate(); reject(new Error(data.message)); return; }
        if (data.type !== 'batch') return;
        progress.push(data.progress);
        if (data.tableStart) { tableStart = data.sourceStart; tableEnd = data.sourceEnd; }
        if (data.rows !== undefined) rowBatches++;
        if (data.done) { clearTimeout(timer); worker.terminate(); resolve({progress, tableStart, tableEnd, rowBatches, length: source.length}); }
        else worker.postMessage({type: 'next'});
      };
      worker.postMessage({type: 'start', source});
    })`);
    assert.ok(streamProgress.rowBatches > 1, 'large tables render in multiple batches');
    assert.ok(streamProgress.progress.every((value, index, values) => value >= 0 && value <= 1 && (!index || value >= values[index - 1])),
      'loading progress is bounded and never moves backwards: ' + JSON.stringify(streamProgress.progress));
    assert.equal(streamProgress.progress.at(-1), 1, 'loading progress finishes at 100%');
    assert.ok(streamProgress.tableEnd > streamProgress.tableStart, 'streamed table retains its full source range');
    const workerGfm = await evaluate(window, `new Promise((resolve, reject) => {
      const worker = new Worker('large-markdown-worker.js');
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('GFM worker timed out')); }, 20000);
      let html = '';
      worker.onmessage = ({data}) => {
        if (data.type === 'error') { clearTimeout(timer); worker.terminate(); reject(new Error(data.message)); return; }
        if (data.type !== 'batch') return;
        html += data.html || '';
        if (data.done) { clearTimeout(timer); worker.terminate(); resolve(html); }
        else worker.postMessage({type: 'next'});
      };
      worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); reject(new Error(event.message)); };
      worker.postMessage({type: 'start', source: '> - [x] task\\n\\n~old~ www.example.notarealtld\\n\\n<iframe src="https://example.com"></iframe>\\n\\n> [!TIP]\\n> useful\\n\\n~~~\\nline\\n\\n\\n~~~', options: {locale: 'en', alertLabels: {tip: 'Tip'}}});
    })`);
    assert.match(workerGfm, /<input[^>]*checked/, 'large-document worker decorates quoted tasks');
    assert.match(workerGfm, /<del>old<\/del>/, 'large-document worker parses single-tilde strikethrough');
    assert.match(workerGfm, /href="http:\/\/www\.example\.notarealtld"/, 'large-document worker recognizes GFM autolinks');
    assert.match(workerGfm, /&lt;iframe/, 'large-document worker applies GFM HTML filtering');
    assert.match(workerGfm, /markdown-alert-tip/, 'large-document worker renders GitHub alerts');
    assert.match(workerGfm, /<code>line\n\n\n<\/code>/, 'large-document worker retains trailing code blank lines');
    safeLog('log', 'Checking oversized code blocks.');
    const oversizedFence = await evaluate(window, `new Promise((resolve, reject) => {
      const worker = new Worker('large-markdown-worker.js');
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('Oversized code worker timed out')); }, 20000);
      worker.onmessage = ({data}) => {
        if (data.type === 'error') { clearTimeout(timer); worker.terminate(); reject(new Error(data.message)); return; }
        if (data.code) {
          const result = { terminal: data.code.terminalNewline, trailing: data.code.text.endsWith('\\n\\n\\n'), length: data.code.text.length };
          clearTimeout(timer); worker.terminate(); resolve(result);
        } else if (data.done) { clearTimeout(timer); worker.terminate(); reject(new Error('Oversized code block was not streamed')); }
        else worker.postMessage({type: 'next'});
      };
      worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); reject(new Error(event.message)); };
      worker.postMessage({type: 'start', source: '\x60\x60\x60\\n' + 'x'.repeat(1000002) + '\\n\\n\\n\x60\x60\x60'});
    })`);
    assert.deepEqual(oversizedFence, { terminal: true, trailing: true, length: 1000005 },
      'oversized streamed code blocks retain trailing blank lines');
    safeLog('log', 'Checking lazy source hydration for batched documents.');
    const lazySource = await evaluate(window, `(() => {
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) toggle.click();
      const paragraph = 'Large source text remains available when editing starts. '.repeat(200) + '\\n\\n';
      const markdown = paragraph.repeat(110);
      document.querySelector('#editorPanes').dataset.view = 'source';
      window.markdownVisionReader.showDocument(markdown, 'lazy-source-hydration.md');
      const field = document.querySelector('#markdownSource');
      return { batched: window.markdownVisionReader.getDocument().batched,
        sourceLengthWhileReading: field.value.length, contentLength: window.markdownVisionReader.getDocument().content.length,
        toggleDisabled: toggle.disabled };
    })()`);
    assert.equal(lazySource.batched, true, 'the lazy source fixture takes the batched rendering path');
    assert.equal(lazySource.sourceLengthWhileReading, 0, 'reader mode does not retain a second complete textarea copy');
    assert.equal(lazySource.contentLength > 1_000_000, true);
    assert.equal(lazySource.toggleDisabled, false, 'the ordinary batched document remains editable');
    await click('#editorToggle');
    const hydratedSource = await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      const content = window.markdownVisionReader.getDocument().content;
      return { sourceLength: source.value.length, matches: source.value === content };
    })()`);
    assert.equal(hydratedSource.sourceLength, lazySource.contentLength, 'source text materializes when editing starts');
    assert.equal(hydratedSource.matches, true, 'lazy source hydration preserves the complete Markdown text');
    const editedLazySource = await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      source.setRangeText('Edited', 0, 6, 'end');
      source.dispatchEvent(new Event('input', { bubbles: true }));
      return window.markdownVisionReader.hasUnsavedChanges();
    })()`);
    assert.equal(editedLazySource, true, 'editing a hydrated large document marks the draft dirty');
    await click('#editorToggle');
    const releasedSource = await evaluate(window, `({ sourceLength: document.querySelector('#markdownSource').value.length,
      editing: document.body.classList.contains('is-editing'), dirty: window.markdownVisionReader.hasUnsavedChanges(),
      draftStartsWithEdit: window.markdownVisionReader.getDocument().content.startsWith('Edited') })`);
    assert.deepEqual(releasedSource, { sourceLength: 0, editing: false, dirty: true, draftStartsWithEdit: true },
      'returning to reader mode releases the textarea copy without losing the unsaved draft');
    await click('#editorToggle');
    const restoredDraft = await evaluate(window, `({ sourceStartsWithEdit: document.querySelector('#markdownSource').value.startsWith('Edited'),
      dirty: window.markdownVisionReader.hasUnsavedChanges() })`);
    assert.deepEqual(restoredDraft, { sourceStartsWithEdit: true, dirty: true },
      'reopening a lazy source editor restores the current draft and saved baseline');
    await click('#editorToggle');
    await waitFor(window, '!window.markdownVisionReader.isLargeDocumentRendering()', 'lazy source fixture reader render completion', 30000);
    await window.loadFile(indexFile, { query: { previewLocale: 'fr' } });
    await waitFor(window, 'window.markdownVisionReader && window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'localized alert initialization');
    const localizedAlert = await evaluate(window, `(() => {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = window.markdownVisionReader.render('> [!WARNING]\\n> contenu');
      const title = wrapper.querySelector('.markdown-alert-title');
      return { text: title?.textContent, language: title?.getAttribute('lang') };
    })()`);
    assert.deepEqual(localizedAlert, { text: 'Avertissement', language: 'fr' }, 'GitHub alert labels follow the interface language');
    writeLocaleScreenshotGallery();
    safeLog('log', 'Renderer UI harness passed: Open/cancel/error, Save/Save As/cancel/error, store-backed Print progress/cancel/recovery, Search, picture insert/replace/remove and image undo/redo, Windows/macOS/Linux shortcut labels, toolbar/keyboard parity, async preference merge/persistence, About offline/current/newer states, Close/Quit prompts, and localized dialogs and update status.');
  } finally {
    window.destroy();
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

app.whenReady().then(run).then(() => app.quit()).catch((error) => {
  safeLog('error', error);
  app.exit(1);
});
