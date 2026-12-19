'use strict';
// Temporary: shows the structure of the PDF files WebKit prints.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const port = 9555;
const host = require('./host-tauri.cjs')({ port });
const exe = path.resolve('native-tauri/target/release/markdown-vision');
const say = (title, text, level = 'notice') => console.log(`::${level} title=${title}::${text.slice(0, 3700).replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
const inflate = (bytes) => { try { return zlib.inflateSync(bytes); } catch { return null; } };
setTimeout(() => {
  say('PDF sample stopped', `no result in 45 s\n${host.output()}`, 'error');
  if (process.platform === 'linux') say('WebKitGTK', require('node:child_process').spawnSync('dpkg-query', ['-W', 'libwebkit2gtk-4.1-0', 'libgtk-3-0t64', 'libcups2t64'], { encoding: 'utf8' }).stdout);
  if (process.platform === 'linux') {
    // Where the app and the web process wait.
    for (const { pid, command } of host.processes()) {
      if (/network/.test(command)) continue;
      const stack = require('node:child_process').spawnSync('sudo', ['env', 'DEBUGINFOD_URLS=https://debuginfod.ubuntu.com', 'gdb', '-batch', '-ex', 'set debuginfod enabled on',
        '-ex', 'set auto-solib-add off', '-ex', `attach ${pid}`, '-ex', 'sharedlibrary libc\\.|libwebkit2gtk|libjavascriptcore|libgtk-3|libglib', '-ex', 'thread apply 1 bt 45'],
        { encoding: 'utf8', timeout: 240000 });
      say(`PDF sample: ${command}`, stack.stdout.split('\n').filter((line) => line.startsWith('#')).join('\n') || stack.stderr, 'error');
    }
  }
  process.exit(1);
}, 45000).unref();
(async () => {
  const file = path.join(os.tmpdir(), 'sample.md');
  fs.writeFileSync(file, '# Sample\n\ntext\n');
  const child = spawn(exe, [file], { stdio: host.stdio(), env: { ...process.env, ...host.environment(), WEBKIT_DEBUG: 'Printing,Process,IPC' } });
  host.launched(child);
  const result = {};
  const socket = await host.connect(result);
  const call = (expression) => new Promise((resolve) => {
    socket.onmessage = ({ data }) => resolve(JSON.parse(data));
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }));
  });
  const output = path.join(os.tmpdir(), 'sample.pdf');
  fs.rmSync(output, { force: true });
  const paragraphs = Array.from({ length: 60 }, (_, i) => `<p>Paragraph ${i} of café text with <b>bold</b> and <code>code</code>.</p>`).join('');
  // A script dialog or print() would block the page: report it and go on.
  await call(`(() => { window.__calls = []; for (const name of ['alert', 'confirm', 'prompt', 'print']) window[name] = (...args) => {
    const note = name + ' ' + String(args[0] ?? '').slice(0, 120) + ' ' + String(new Error().stack).slice(0, 600);
    window.__calls.push(note); window.__TAURI__.core.invoke('qa_note', { note }); return false; }; return true; })()`);
  const reply = await call(`(async () => {
    window.addEventListener('beforeprint', (event) => event.stopImmediatePropagation(), true);
    const note = (text) => window.__TAURI__.core.invoke('qa_note', { note: text });
    for (const name of ['beforeprint', 'afterprint']) window.addEventListener(name, () => note(name), true);
    await note('start');
    document.querySelector('.print-document').innerHTML = '<h1 id="first">First</h1><p><a href="#second">to second</a> '
      + '<a href="#mv-missing">to missing</a> <a href="https://example.com/a?b=1">outside</a></p>' + ${JSON.stringify(paragraphs)}
      + '<h2 id="second">Second</h2><p><a href="#first">to first</a></p><div class="print-link-targets"><span id="mv-missing"></span></div>';
    await note('content');
    const started = performance.now();
    await window.__TAURI__.core.invoke('qa_print', { path: ${JSON.stringify(output)} });
    return Math.round(performance.now() - started); })()`);
  if (!fs.existsSync(output)) { say('PDF sample', `${JSON.stringify(reply)}\n${host.output()}`, 'error'); child.kill(); process.exit(1); }
  const bytes = fs.readFileSync(output);
  const text = bytes.toString('latin1');
  const parts = [];
  for (const match of text.matchAll(/(\d+) 0 obj\s([\s\S]*?)endobj/g)) {
    const at = match[2].search(/stream\r?\n/);
    const head = at < 0 ? match[2] : match[2].slice(0, at);
    let body = '';
    if (at >= 0 && /\/ObjStm/.test(head)) {
      const start = match.index + match[0].indexOf(match[2]) + at + /stream\r?\n/.exec(match[2].slice(at))[0].length;
      body = `\n   OBJSTM ${inflate(bytes.subarray(start))?.toString('latin1').replace(/\s+/g, ' ').slice(0, 5000)}`;
    }
    parts.push(`${match[1]}: ${head.replace(/\s+/g, ' ').slice(0, 420)}${body}`);
  }
  say(`PDF sample ${process.platform} 1`, `${JSON.stringify(reply)} ${bytes.length} bytes, ${text.slice(0, 8)}\nTAIL ${text.slice(-400)}`);
  const all = parts.join('\n');
  for (let i = 0; i * 3600 < all.length && i < 6; i += 1) say(`PDF sample ${process.platform} ${i + 2}`, all.slice(i * 3600, (i + 1) * 3600));
  child.kill();
  process.exit(0);
})().catch((error) => { say('PDF sample', `${error.stack}\n${host.output()}`, 'error'); process.exit(1); });
