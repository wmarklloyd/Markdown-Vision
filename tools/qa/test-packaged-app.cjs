'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function main() {
  const executable = process.argv[2];
  if (!executable) throw new Error('Provide the unpacked application executable');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-packaged-app-'));
  const source = path.join(directory, 'document.md');
  const profile = path.join(directory, 'profile');
  await fs.mkdir(profile);
  await fs.writeFile(source, '# Original\n\nBody.\n');
  const port = await freePort();
  const child = spawn(executable, ['--markdown-vision-detached', source,
    `--remote-debugging-port=${port}`, '--no-sandbox'], {
    windowsHide: true, stdio: 'ignore',
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, TEMP: directory, TMP: directory },
  });
  let socket;
  try {
    const deadline = Date.now() + 45000;
    let target;
    while (Date.now() < deadline && !target) {
      if (child.exitCode !== null) throw new Error(`Application exited with ${child.exitCode}`);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`);
        target = (await response.json()).find(item => item.type === 'page' && item.webSocketDebuggerUrl);
      } catch {}
      if (!target) await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!target) throw new Error('The packaged application did not expose its test window');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let sequence = 0;
    const pending = new Map();
    socket.addEventListener('message', event => {
      const response = JSON.parse(event.data);
      const request = pending.get(response.id);
      if (!request) return;
      pending.delete(response.id);
      if (response.error) request.reject(new Error(response.error.message));
      else request.resolve(response.result);
    });
    const call = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluation = await call('Runtime.evaluate', {
      awaitPromise: true, returnByValue: true,
      expression: `(async () => {
        const wait = async (predicate, label) => {
          const deadline = Date.now() + 30000;
          while (Date.now() < deadline) {
            const value = await predicate();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          throw new Error('Timed out waiting for ' + label);
        };
        const store = await wait(() => window.markdownVisionReader?.getDocument()?.documentStore, 'document');
        if (!(store instanceof window.MarkdownVisionRemoteDocumentStore.RemoteDocumentStore)) {
          throw new Error('Packaged application did not use the document owner');
        }
        await wait(() => !document.querySelector('#editorToggle').disabled, 'editor');
        document.querySelector('#editorToggle').click();
        const field = await wait(() => document.querySelector('#markdownSource')?.value && document.querySelector('#markdownSource'), 'source');
        document.querySelector('.editor-views [data-view="source"]').click();
        field.focus();
        field.setRangeText('PACKAGED ', 0, 0, 'end');
        field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'PACKAGED ', bubbles: true }));
        await wait(() => store.revision === 1, 'edit');
        document.querySelector('#editorSave').click();
        await wait(() => document.querySelector('#editorSave').disabled && !field.readOnly, 'save');
        return await store.readTextRange(0, store.length);
      })()`,
    });
    if (evaluation.exceptionDetails) throw new Error(evaluation.exceptionDetails.exception?.description || 'Application workflow failed');
    assert.equal(evaluation.result.value, 'PACKAGED # Original\n\nBody.\n');
    assert.equal(await fs.readFile(source, 'utf8'), evaluation.result.value);
    console.log('Packaged application opened, edited and saved through the document owner.');
  } finally {
    socket?.close();
    if (child.exitCode === null) child.kill();
    await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
