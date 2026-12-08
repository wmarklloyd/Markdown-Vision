const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1400, height: 900 });
  await win.loadFile(path.resolve(__dirname, '../../src/web/index.html'));
  for (const width of [800, 1400, 1900]) {
    win.setContentSize(width, 900);
    await new Promise(resolve => setTimeout(resolve, 200));
    const result = await win.webContents.executeJavaScript(`(() => {
      const shell = document.querySelector('.reader-shell');
      shell.hidden = false;
      const body = document.querySelector('#markdownOutput');
      body.innerHTML = '<div class="markdown-table-scroll"><table><tr><td>Example</td></tr></table></div>';
      const table = body.firstElementChild.getBoundingClientRect();
      const pane = shell.getBoundingClientRect();
      return { pane: pane.width, table: table.width, left: table.left - pane.left, right: pane.right - table.right, readingWidth: parseFloat(getComputedStyle(body).maxWidth) };
    })()`);
    console.log(width, JSON.stringify(result));
    assert(result.pane > width - 40 && result.table > result.pane - 100 && result.left >= 14 && result.right >= 14);
    assert(Math.abs(result.readingWidth - (width === 800 ? 540 : 680)) < 1);
  }
  const visual = await win.webContents.executeJavaScript(`(() => {
    document.querySelector('#editorWorkspace').hidden = false;
    const pane = document.querySelector('.preview-pane');
    const body = document.querySelector('#editorPreview');
    body.innerHTML = '<div class="markdown-table-scroll"><table><tr><td>Example</td></tr></table></div>';
    const a = pane.getBoundingClientRect(), b = body.firstElementChild.getBoundingClientRect();
    return { pane: a.width, table: b.width, left: b.left - a.left, right: a.right - b.right };
  })()`);
  console.log('visual', JSON.stringify(visual));
  assert(visual.table > visual.pane - 120 && visual.left >= 14 && visual.right >= 14);
  const sizes = await win.webContents.executeJavaScript(`(() => {
    const body = document.querySelector('#markdownOutput');
    const measure = text => {
      body.innerHTML = '<div class="markdown-table-scroll"><table><tr><td>' + text + '</td><td>Value</td></tr></table></div>';
      const wrapper = body.firstElementChild;
      const a = wrapper.getBoundingClientRect(), b = wrapper.firstElementChild.getBoundingClientRect();
      return { table: b.width, available: wrapper.clientWidth, centerOffset: (b.left + b.right - a.left - a.right) / 2 };
    };
    return { small: measure('Hi'), medium: measure('medium '.repeat(20)), wide: measure('medium '.repeat(80)), identifier: measure('<code>' + 'identifier_'.repeat(300) + '</code>') };
  })()`);
  console.log('content sizes', JSON.stringify(sizes));
  assert(sizes.small.table < sizes.small.available / 2);
  assert(Math.abs(sizes.small.centerOffset) < 1);
  assert(Math.abs(sizes.medium.centerOffset) < 1);
  assert(sizes.medium.table > 600 && sizes.medium.table < sizes.medium.available - 100);
  assert(sizes.wide.table > sizes.small.table && sizes.wide.table <= sizes.wide.available + 1);
  assert(sizes.identifier.table > sizes.small.table && sizes.identifier.table < sizes.identifier.available / 2);
  const visualCenter = await win.webContents.executeJavaScript(`(() => {
    const wrapper = document.querySelector('#editorPreview .markdown-table-scroll');
    const a = wrapper.getBoundingClientRect(), b = wrapper.firstElementChild.getBoundingClientRect();
    return (b.left + b.right - a.left - a.right) / 2;
  })()`);
  assert(Math.abs(visualCenter) < 1);
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { media: 'print' });
  const printed = await win.webContents.executeJavaScript(`(() => {
    const body = document.querySelector('#printDocument');
    body.innerHTML = '<table><tr><td><code>long_key_with_unbroken_words_123456789</code></td><td>Example</td></tr></table>';
    const table = body.firstElementChild;
    return { table: table.getBoundingClientRect().width, body: body.getBoundingClientRect().width, layout: getComputedStyle(table).tableLayout };
  })()`);
  console.log('print', JSON.stringify(printed));
  assert(printed.table <= printed.body + 1 && printed.layout === 'fixed');
  win.destroy(); app.quit();
}).catch(error => { console.error(error); app.exit(1); });
