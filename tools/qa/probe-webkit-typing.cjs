'use strict';
// Temporary: what a keystroke costs in WebKit, in a bare text box styled in
// several ways and in the app's editor.
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const port = 9556;
const host = require('./host-tauri.cjs')({ port });
const say = (title, text, level = 'notice') => console.log(`::${level} title=${title}::${String(text).slice(0, 3900).replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
setTimeout(() => { say('Typing probe stopped', host.output().slice(-1500), 'error'); process.exit(1); }, 150000).unref();
(async () => {
  const file = path.join(os.tmpdir(), `typing-probe-${Date.now()}.md`);
  execFileSync(process.execPath, [path.join(__dirname, '../generate-large-document.cjs'), file, '200000']);
  const child = spawn(path.resolve('native-tauri/target/release/markdown-vision'), [file], { stdio: host.stdio(), env: { ...process.env, ...host.environment() } });
  host.launched(child);
  const socket = await host.connect({});
  const call = (expression) => new Promise((resolve) => {
    socket.onmessage = ({ data }) => resolve(JSON.parse(data).result);
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }));
  });
  const reply = await call(`(async () => {
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const until = async (test) => { for (let i = 0; i < 300 && !test(); i += 1) await pause(100); };
    const reader = window.markdownVisionReader, source = document.querySelector('#markdownSource');
    await until(() => reader.getDocument() && !reader.isOpeningDocument() && !reader.isLargeDocumentRendering());
    document.querySelector('#editorToggle').click();
    await until(() => document.body.classList.contains('is-editing'));
    document.querySelector('.editor-views [data-view="source"]').click();
    await until(() => source.value.length > 100000 && source.offsetParent);
    await pause(1500);
    const median = (list) => list.slice().sort((a, b) => a - b)[list.length >> 1];
    const text = source.value;
    const bare = async (style, value = text, where = null) => {
      const box = source.cloneNode(); box.id = ''; box.style.cssText = style; box.value = value;
      (where || source.parentNode).append(box);
      box.focus(); box.setSelectionRange(10, 10);
      await pause(50);
      const times = [];
      for (let i = 0; i < 5; i += 1) { const at = performance.now(); document.execCommand('insertText', false, 'x'); void box.scrollHeight;
        times.push(performance.now() - at); await new Promise(requestAnimationFrame); }
      box.remove();
      return Math.round(median(times));
    };
    const results = { agent: navigator.userAgent.slice(-60), cores: navigator.hardwareConcurrency, font: getComputedStyle(source).fontFamily.slice(0, 80) };
    const styles = { asIs: '', absolute: 'position:absolute;inset:0', contain: 'contain:strict;position:absolute;inset:0', noWrap: 'white-space:pre',
      wrapNormal: 'overflow-wrap:normal', noLigatures: 'font-variant-ligatures:none;font-feature-settings:normal', noKerning: 'font-kerning:none;font-variant-ligatures:none',
      speed: 'text-rendering:optimizeSpeed', systemMono: 'font-family:monospace', speedMono: 'font-family:monospace;text-rendering:optimizeSpeed', noTab: 'tab-size:8', ltr: 'unicode-bidi:normal;direction:ltr' };
    for (const [name, style] of Object.entries(styles)) results[name] = await bare(style);
    results.ascii = await bare('', text.replace(/[^\\x00-\\x7f]/g, 'a'));
    results.latin = await bare('', text.replace(/[^\\x00-\\xff]/g, 'a'));
    results.chars128K = await bare('', text.slice(0, 131072));
    results.chars64K = await bare('', text.slice(0, 65536));
    results.chars32K = await bare('', text.slice(0, 32768));
    results.bodyFixed = await bare('position:fixed;inset:100px', text, document.body);
    // One keystroke of the app, in parts.
    const spent = {};
    const watch = (proto, name) => {
      const own = Object.getOwnPropertyDescriptor(proto, name);
      if (!own || !own.configurable) return;
      const timed = (call, label) => function (...args) { const at = performance.now(); try { return call.apply(this, args); } finally {
        const entry = spent[label] ||= { calls: 0, ms: 0 }; entry.calls += 1; entry.ms += performance.now() - at; } };
      if (typeof own.value === 'function') Object.defineProperty(proto, name, { ...own, value: timed(own.value, name) });
      else Object.defineProperty(proto, name, { ...own, ...(own.get ? { get: timed(own.get, 'get ' + name) } : {}), ...(own.set ? { set: timed(own.set, 'set ' + name) } : {}) });
    };
    for (const name of ['value', 'selectionStart', 'selectionEnd', 'selectionDirection', 'setSelectionRange', 'setRangeText']) watch(HTMLTextAreaElement.prototype, name);
    for (const name of ['getBoundingClientRect', 'clientWidth', 'clientHeight', 'scrollHeight', 'scrollTop', 'scrollLeft', 'scrollIntoView', 'innerHTML', 'replaceChildren', 'setAttribute', 'removeAttribute', 'toggleAttribute']) watch(Element.prototype, name);
    for (const name of ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetParent', 'innerText', 'hidden', 'focus']) watch(HTMLElement.prototype, name);
    watch(Node.prototype, 'textContent'); watch(window, 'getComputedStyle'); watch(Document.prototype, 'getSelection'); watch(window, 'getSelection');
    let marks = null;
    window.addEventListener('beforeinput', () => { marks?.push(['beforeinput', performance.now()]); }, true);
    window.addEventListener('input', () => { marks?.push(['input', performance.now()]); }, true);
    window.addEventListener('input', () => { marks?.push(['handled', performance.now()]); });
    const key = async () => {
      marks = [['start', performance.now()]];
      const own = marks;
      document.execCommand('insertText', false, 'x');
      own.push(['returned', performance.now()]);
      const channel = new MessageChannel();
      await new Promise((resolve) => { channel.port1.onmessage = resolve; channel.port2.postMessage(0); });
      own.push(['idle', performance.now()]);
      await new Promise(requestAnimationFrame);
      own.push(['frame', performance.now()]);
      const after = new MessageChannel();
      await new Promise((resolve) => { after.port1.onmessage = resolve; after.port2.postMessage(0); });
      own.push(['painted', performance.now()]);
      marks = null;
      return own.map(([name, at], index) => name + ' ' + Math.round(at - own[Math.max(0, index - 1)][1])).join(', ');
    };
    source.focus(); source.setSelectionRange(0, 0);
    await pause(500);
    for (const name of Object.keys(spent)) delete spent[name];
    results.keys = [];
    for (let i = 0; i < 6; i += 1) { results.keys.push(await key()); await pause(120); }
    await pause(1200);
    results.spent = Object.fromEntries(Object.entries(spent).filter(([, entry]) => entry.ms >= 2).map(([name, entry]) => [name, entry.calls + ' calls, ' + Math.round(entry.ms) + ' ms']));
    // The same without the footer, the toolbar and the header changing.
    const quiet = document.createElement('style');
    quiet.textContent = '.editor-status, .editor-tools, .editor-save-actions { display: none !important; }';
    document.head.append(quiet); await pause(300);
    results.keysQuiet = []; for (let i = 0; i < 4; i += 1) { results.keysQuiet.push(await key()); await pause(120); }
    quiet.remove();
    source.style.cssText = 'position:absolute;inset:0;contain:strict'; await pause(300);
    results.keysContained = []; for (let i = 0; i < 4; i += 1) { results.keysContained.push(await key()); await pause(120); }
    return results; })()`);
  say(`Typing probe ${process.platform}`, JSON.stringify(reply, null, 1));
  child.kill();
  process.exit(0);
})().catch((error) => { say('Typing probe', `${error.stack}\n${host.output().slice(-1500)}`, 'error'); process.exit(1); });
