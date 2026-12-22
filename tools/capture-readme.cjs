const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1120, height: 700, show: false, webPreferences: { contextIsolation: true } });
  await window.loadFile(path.join(root, 'src/web/index.html'), { query: { previewLocale: 'en' } });
  const sample = '# Markdown Vision\n\nMarkdown Vision is a Markdown reader and editor for Windows, Linux, and macOS. Open local files to read headings, tables, images, and code blocks. Automatic text size and page width adapt to your window, and you can choose your own fonts and spacing.\n\nUse Visual mode to edit formatted text, Markdown mode to edit the source, or Split view to see both side by side. Save changes to the Markdown file, search the document, copy code blocks, and print or save a PDF. Download it from the [releases page](https://github.com/wmarklloyd/Markdown-Vision/releases).\n\n```javascript\n// Open a file and count its headings\nconst text = await open(\'notes.md\');\nconst headings = text.split(\'\\n\').filter(line => line.startsWith(\'#\'));\nconsole.log(`${headings.length} headings`, { words: 86 });\n```';
  await window.webContents.executeJavaScript(`window.markdownVisionReader.showDocument(${JSON.stringify(sample)}, 'example.md'); document.querySelector('#settingsButton').click(); document.fonts.ready`);
  await new Promise(resolve => setTimeout(resolve, 700));
  fs.writeFileSync(path.join(root, 'docs/markdown-vision-reading.png'), (await window.webContents.capturePage()).toPNG());
  await window.webContents.executeJavaScript(`document.querySelector('#settingsButton').click(); document.querySelector('#editorToggle').click(); document.querySelector('[data-view="split"]').click();`);
  await new Promise(resolve => setTimeout(resolve, 700));
  fs.writeFileSync(path.join(root, 'docs/markdown-vision-editing.png'), (await window.webContents.capturePage()).toPNG());
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
