const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

const source = fs.readFileSync('native-cpp/WebViewHost.cpp', 'utf8');
const filterBlocks = [...source.matchAll(/const auto addFilter = \[&\]\([\s\S]*?\n    \};/g)];
assert.equal(filterBlocks.length, 1, 'Expected a save filter builder; the open dialog uses IFileOpenDialog');
for (const [block] of filterBlocks) {
  assert.match(block, /rightToLeft\) filter\.push_back\(L'\\x2066'\)/);
  assert.match(block, /rightToLeft\) filter\.push_back\(L'\\x2069'\)/);
  assert.match(block, /filter\.push_back\(L'\\0'\);\s*filter \+= extensions;\s*filter\.push_back\(L'\\0'\)/,
    'The actual file pattern must remain separate and unmodified');
}
const openDialog = /std::wstring PickDocument\(\) \{([\s\S]*?)\n\}/.exec(source)?.[1];
assert.ok(openDialog, 'Windows open dialog implementation not found');
assert.match(openDialog, /COMDLG_FILTERSPEC filters\[\]/);
assert.match(openDialog, /SetClientGuid\(kMarkdownOpenDialogClientGuid\)/,
  'The Markdown open picker must not restore state from an older dialog');
assert.match(openDialog, /SetClientGuid\(kMarkdownOpenDialogClientGuid\)[\s\S]*ClearClientData\(\)/,
  'The picker must clear its own persisted search state before opening');
assert.doesNotMatch(openDialog, /if\s*\(FAILED\(dialog->ClearClientData\(\)\)\)\s*return/,
  'A missing saved state must not prevent the picker opening');
assert.match(openDialog, /if\s*\(!lastSelectedDirectory\.empty\(\)\)[\s\S]*SetFolder\(folder\.Get\(\)\)/,
  'The picker should reuse the last selected folder during this session');
assert.match(openDialog, /RememberLastSelectedDirectory\(selectedPath\)/,
  'The picker should persist the selected folder');
const rememberDirectory = /void RememberLastSelectedDirectory\(const std::wstring& selectedPath\) \{([\s\S]*?)\n\}/.exec(source)?.[1];
assert.ok(rememberDirectory, 'Windows selected-folder persistence helper not found');
assert.match(rememberDirectory, /LastSelectedDirectory\(\) = directory/);
assert.match(rememberDirectory, /WriteLastOpenDirectory\(HKEY_CURRENT_USER/);
const savePicker = /std::wstring PickSavePath\(const OpenDocument\* document\) \{([\s\S]*?)\n\}/.exec(source)?.[1];
assert.ok(savePicker, 'Windows Save As picker not found');
assert.match(savePicker, /if\s*\(directory\.empty\(\)\) directory = LastSelectedDirectory\(\)/,
  'An untitled Save As should start in the remembered folder');
const saveDocument = /std::wstring SaveDocument\([\s\S]*?\) \{([\s\S]*?)\n\}/.exec(source)?.[1];
assert.ok(saveDocument, 'Windows document save implementation not found');
assert.match(saveDocument, /if\s*\(choosePath\) RememberLastSelectedDirectory\(next\.path\)/,
  'A successful Save As should update the remembered folder');
assert.match(openDialog, /g_fileDialogLabels\.markdown\.c_str\(\)/);
assert.match(openDialog, /g_fileDialogLabels\.text\.c_str\(\)/);
assert.match(openDialog, /SetFileTypeIndex\(1\)/, 'Markdown files must be the initial file type');
assert.match(openDialog, /SetTitle\(g_fileDialogLabels\.open\.c_str\(\)\)/);
assert.doesNotMatch(openDialog, /SetFileName|SetDefaultExtension/,
  'The open dialog must not pre-populate the search field');
const bridge = /const wchar_t\* bridge = LR"JS\(([\s\S]*?)\)JS";/.exec(source)?.[1];
assert.ok(bridge, 'Windows WebView bridge not found');

const requests = [];
const window = {
  markdownVisionReader: { interfaceText: text => 'translated ' + text, interfaceDirection: 'rtl' },
};
window.top = window;
let handleNativeMessage;
const opened = { name: 'Document.md', content: 'Markup with "quotes", \\ and \n' };
const chrome = { webview: {
  addEventListener(type, listener) {
    // Shared-buffer reads and saves have their own event; this check covers messages.
    assert.ok(type === 'message' || type === 'sharedbufferreceived', `unexpected bridge event ${type}`);
    if (type === 'message') handleNativeMessage = listener;
  },
  postMessage(message) {
    requests.push(message);
    const [id, method] = message.split('|', 2);
    const result = method === 'document.initial' || method === 'document.open' ? opened : true;
    queueMicrotask(() => handleNativeMessage({ data: { id, result } }));
  },
} };
vm.runInNewContext(bridge, { window, chrome, Promise });

(async () => {
  assert.equal(await window.desktop.getInitialDocument(), opened);
  assert.equal(await window.desktop.openMarkdownFile(), opened);
  await window.desktop.saveMarkdownFile('id', '100%\0text', true);
  await window.desktop.saveMarkdownFile('id', 'image markdown', true, ['mv-12345678-1234-1234-1234-123456789abc.png']);
  assert.match(requests[0], /^1\|document\.labels\|translated Open Markdown file\|translated Save Markdown file\|translated Markdown files\|translated Text files\|translated All files\|translated Markdown Vision could not read this file\.\|translated Untitled\.md\|rtl$/);
  assert.equal(requests[1], '2|document.initial');
  assert.match(requests[2], /^3\|document\.labels\|/);
  assert.equal(requests[3], '4|document.open');
  assert.match(requests[4], /^5\|document\.labels\|/);
  assert.equal(requests[5], '6|document.saveAs|id||100%25%00text');
  assert.equal(requests[6], '7|document.labels|translated Open Markdown file|translated Save Markdown file|translated Markdown files|translated Text files|translated All files|translated Markdown Vision could not read this file.|translated Untitled.md|rtl');
  assert.equal(requests[7], '8|document.saveAs|id|mv-12345678-1234-1234-1234-123456789abc.png|image markdown');
  window.markdownVisionReader.interfaceText = () => 'bad|label';
  await window.desktop.openMarkdownFile();
  assert.equal(requests[8], '9|document.open');
  window.markdownVisionReader.interfaceText = () => 'bad\u0085label';
  await window.desktop.openMarkdownFile();
  assert.equal(requests[9], '10|document.open');
  console.log('Windows dialog label bridge preserves save payloads and rejects invalid labels.');
})().catch(error => { console.error(error); process.exitCode = 1; });

const electronHost = fs.readFileSync(path.join(root, 'src/electron/main.cjs'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src/web/app.js'), 'utf8');
const electronOpenHandler = /ipcMain\.handle\('document:open',[\s\S]*?\n\}\);/.exec(electronHost)?.[0];
assert.ok(electronOpenHandler, 'Electron open-dialog handler not found');
for (const [key, label] of [['open', 'Open Markdown file'], ['markdown', 'Markdown files'], ['text', 'Text files']]) {
  assert.ok(electronOpenHandler.includes(`label('${key}', '${label}')`),
    `Electron open dialog must use the localized ${key} label`);
  assert.ok(renderer.includes(`${key}: interfaceText('${label}')`),
    `Renderer must send the localized ${key} label to Electron`);
}

const generated = /\/\/ BEGIN GENERATED LOCALE PREVIEW\s*([\s\S]*?)\/\/ END GENERATED LOCALE PREVIEW/.exec(renderer)?.[1];
assert.ok(generated, 'Generated application translations not found');
const messages = vm.runInNewContext(`${generated}\npreviewMessages`);
for (const [locale, translation] of Object.entries(messages)) {
  for (const label of ['Open Markdown file', 'Markdown files', 'Text files']) {
    assert.ok(translation.ui?.[label], `${locale}: Electron dialog label is untranslated: ${label}`);
  }
}
console.log('Electron open dialog receives translated labels in every locale.');
