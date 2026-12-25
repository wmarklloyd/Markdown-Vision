const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
  await win.loadFile(path.resolve(__dirname, '../../src/web/index.html'));
  const evaluate = script => win.webContents.executeJavaScript(script);
  const samples = {
    python: 'def greet(name):\n    print("hello", name)\n    return True',
    javascript: 'function greet(name) { const result = "hello"; return result; }',
    typescript: 'interface User { name: string; }\nconst greet = (u: User): string => u.name;',
    java: 'public class Example { public static void main(String[] args) { System.out.println("hello"); } }',
    c: '#include <stdio.h>\nint main(void) { printf("hello"); return 0; }',
    cpp: '#include <iostream>\nint main() { std::cout << "hello"; return 0; }',
    csharp: 'using System;\nclass Example { static void Main() { Console.WriteLine("hello"); } }',
    go: 'package main\nimport "fmt"\nfunc main() { fmt.Println("hello") }',
    rust: 'fn main() { let value = 42; println!("{}", value); }',
    ruby: 'class Greeter\n  def greet(name)\n    puts "hello #{name}"\n  end\nend',
    php: '<?php\nfunction greet($name) { return "Hello, " . $name; }',
    swift: 'import SwiftUI\nfunc greet(name: String) -> String { return "Hello, " + name }',
    kotlin: 'fun main() { val message: String = "hello"; println(message) }',
    powershell: 'Get-Process | Where-Object { $_.CPU -gt 10 } | Select-Object Name, CPU',
    xml: '<!DOCTYPE html>\n<html><body><div>Hello</div></body></html>',
    sql: 'SELECT id, name FROM users WHERE active = TRUE ORDER BY name;',
    bash: '#!/bin/bash\nfor item in *.txt; do\n  echo "$item"\ndone',
    yaml: 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: example\nspec:\n  containers: []',
    diff: 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new',
    json: '{"message": "hello", "items": [1, 2, 3]}'
  };
  for (const [language, text] of Object.entries(samples)) {
    assert(await evaluate(`window.markdownVisionCode.highlight(${JSON.stringify(text)}, ${JSON.stringify(language)})?.includes('hljs-')`), language);
  }
  for (const [language, text] of Object.entries(samples)) {
    assert.equal(await evaluate(`window.markdownVisionCode.detect(${JSON.stringify(text)})`), language, `detect ${language}`);
  }
  assert.equal(await evaluate(`window.markdownVisionCode.highlight('This is ordinary prose about functions and examples.', '')`), null);
  assert.equal(await evaluate(`window.markdownVisionCode.highlight('x'.repeat(16001), 'python')`), null);
  assert.equal(await evaluate(`window.markdownVisionCode.highlight('const x = 42;', 'plaintext')`), null);
  assert.equal(await evaluate(`window.markdownVisionCode.normalize('C++ extra')`), 'cpp');
  for (const [alias, language] of Object.entries({ html: 'xml', svg: 'xml', toml: 'ini', yml: 'yaml', sh: 'bash', ps1: 'powershell', kt: 'kotlin', patch: 'diff' })) {
    assert.equal(await evaluate(`window.markdownVisionCode.normalize(${JSON.stringify(alias)})`), language, alias);
  }
  assert.equal(await evaluate(`window.hljs.listLanguages().filter(name => name !== 'plaintext' && !window.markdownVisionCode.languages.some(([id]) => id === name)).join(',')`), '', 'every bundled grammar appears in the menu');
  await evaluate(`window.markdownVisionReader.showDocument(${JSON.stringify('```python\nprint("hello")\n```')}, 'test.md')`);
  assert.equal(await evaluate(`document.querySelector('#markdownOutput .code-language-select').value`), 'python');
  await evaluate(`(() => { const menu = document.querySelector('#markdownOutput .code-language-select'); menu.dispatchEvent(new Event('markdownvision:populate-languages')); menu.value = 'plaintext'; menu.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  assert.equal(await evaluate(`document.querySelector('#markdownOutput pre code').classList.contains('syntax-code')`), false);
  assert.equal(await evaluate(`document.querySelector('#markdownOutput pre code').textContent`), 'print("hello")\n');
  assert.equal(await evaluate(`(() => { const pre = document.querySelector('#markdownOutput pre').cloneNode(true); pre.querySelector('.code-block-controls').remove(); return pre.textContent; })()`), 'print("hello")\n');
  await evaluate(`document.querySelector('#editorToggle').click()`);
  await evaluate(`document.querySelector('.editor-views [data-view="visual"]').click()`);
  assert(await evaluate(`!!document.querySelector('#editorPreview .code-language-select')`));
  await evaluate(`(() => { const menu = document.querySelector('#editorPreview .code-language-select'); menu.dispatchEvent(new Event('markdownvision:populate-languages')); menu.value = 'javascript'; menu.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  assert((await evaluate(`document.querySelector('#markdownSource').value`)).startsWith('```javascript\n'));
  await evaluate(`(() => { const menu = document.querySelector('#editorPreview .code-language-select'); menu.dispatchEvent(new Event('markdownvision:populate-languages')); menu.value = 'plaintext'; menu.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  assert((await evaluate(`document.querySelector('#markdownSource').value`)).startsWith('```plaintext\n'));
  assert.equal(await evaluate(`document.querySelector('#editorPreview .code-field').classList.contains('has-code-colors')`), false);
  await evaluate(`document.querySelector('#editorToggle').click()`);
  // The closed control names the detected language before anything is pressed.
  const shown = (root) => evaluate(`document.querySelector('${root} .code-language-select').selectedOptions[0].text`);
  await evaluate(`window.markdownVisionReader.showDocument(${JSON.stringify('```\ndef hello(name):\n    return name\n```')}, 'detected.md')`);
  assert.equal(await shown('#markdownOutput'), 'Automatic (Python)');
  await evaluate(`document.querySelector('#editorToggle').click(); document.querySelector('.editor-views [data-view="visual"]').click()`);
  assert.equal(await shown('#editorPreview'), 'Automatic (Python)');
  await evaluate(`(() => { const code = document.querySelector('#editorPreview pre code'); document.querySelector('#editorPreview').focus(); getSelection().selectAllChildren(code); document.execCommand('insertText', false, 'const total = (a) => a;'); })()`);
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(await shown('#editorPreview'), 'Automatic (JavaScript)');
  await evaluate(`document.querySelector('#editorToggle').click()`);
  await evaluate(`window.markdownVisionReader.showDocument(${JSON.stringify('~~~js title="sample"\r\nconst x = 42;\r\n~~~')}, 'metadata.md')`);
  await evaluate(`document.querySelector('#editorToggle').click(); document.querySelector('.editor-views [data-view="visual"]').click()`);
  await evaluate(`(() => { const menu = document.querySelector('#editorPreview .code-language-select'); menu.dispatchEvent(new Event('markdownvision:populate-languages')); menu.value = ''; menu.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  const metadata = await evaluate(`document.querySelector('#markdownSource').value`);
  assert(metadata.startsWith('~~~auto title="sample"'), 'automatic selection retains fence metadata');
  assert(metadata.replace(/\r\n/g, '\n').endsWith('\nconst x = 42;\n~~~'), 'automatic selection retains the code body and closing fence');
  await evaluate(`document.querySelector('#editorToggle').click()`);
  const large = await evaluate(`new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('large document timeout')), 90000);
    document.addEventListener('markdownvision:largedocumentrendered', () => {
      clearTimeout(timer);
      const pre = document.querySelector('#markdownOutput pre');
      resolve({ language: pre.querySelector('select')?.value, highlighted: !!pre.querySelector('code.syntax-code'),
        info: pre.dataset.codeDetected, text: pre.querySelector('code').textContent });
    }, {once:true});
    window.markdownVisionReader.showDocument('\\x60\\x60\\x60\\ndef hello(name):\\n    print(name)\\n    return True\\n\\x60\\x60\\x60\\n\\n' + 'ordinary text line\\n'.repeat(53000), 'large.md');
  })`);
  assert.equal(large.info, 'python');
  assert.equal(large.language, '');
  assert.equal(large.highlighted, true);
  assert.equal(large.text, 'def hello(name):\n    print(name)\n    return True\n');
  console.log('Code language checks passed, including the large-document worker.');
  win.destroy(); app.quit();
}).catch(error => { console.error(error); app.exit(1); });
