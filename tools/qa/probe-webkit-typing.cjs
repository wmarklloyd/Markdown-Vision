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
    results.asIs = await bare('');
    const bareWith = async ({ at = 10, wait = 0, before = null }) => {
      const box = source.cloneNode(); box.id = ''; box.value = text; source.parentNode.append(box);
      box.focus(); box.setSelectionRange(at, at); await pause(50);
      const times = [];
      for (let i = 0; i < 5; i += 1) { before?.(box); const t = performance.now(); document.execCommand('insertText', false, 'x');
        times.push(Math.round(performance.now() - t)); await new Promise(requestAnimationFrame); if (wait) await pause(wait); }
      box.remove(); return times.join(' ');
    };
    results.bareAtStart = await bareWith({ at: 0 });
    results.bareWaiting = await bareWith({ wait: 150 });
    results.bareAtStartWaiting = await bareWith({ at: 0, wait: 150 });
    results.bareReselected = await bareWith({ before: (box) => box.setSelectionRange(box.selectionStart, box.selectionStart) });
    results.bareLayoutFirst = await bareWith({ before: (box) => void box.scrollHeight });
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
    // What changes on the page during one key.
    const changes = {};
    const seen = new MutationObserver((list) => { for (const entry of list) { const node = entry.target.nodeType === 1 ? entry.target : entry.target.parentElement;
      const name = entry.type + ' ' + (entry.attributeName || '') + ' ' + (node ? node.tagName + '#' + node.id + '.' + String(node.className).slice(0, 30) : '?');
      changes[name] = (changes[name] || 0) + 1; } });
    seen.observe(document, { attributes: true, childList: true, characterData: true, subtree: true });
    const sizes = []; const resized = new ResizeObserver(() => sizes.push(source.clientWidth + 'x' + source.clientHeight)); resized.observe(source);
    await pause(200); await key(); await key(); await pause(600); seen.disconnect(); resized.disconnect();
    results.changes = changes; results.sizes = sizes;
    // The app's box with some of the app's handlers kept out.
    const without = async (...names) => {
      const block = (event) => event.stopImmediatePropagation();
      for (const name of names) document.addEventListener(name, block, true);
      await pause(300);
      const times = [];
      for (let i = 0; i < 4; i += 1) { const t = performance.now(); document.execCommand('insertText', false, 'x'); times.push(Math.round(performance.now() - t)); await pause(120); }
      for (const name of names) document.removeEventListener(name, block, true);
      await pause(300);
      return times.join(' ');
    };
    results.with = await without('none');
    results.noSelectionChange = await without('selectionchange');
    source.setSelectionRange(10, 10); results.atTen = await without('none');
    const copy = source.cloneNode(); copy.id = ''; copy.value = source.value; source.after(copy); copy.focus(); copy.setSelectionRange(10, 10);
    results.copyWithout = await without('none'); copy.remove(); source.focus();
    results.noInput = await without('input');
    results.noBeforeInput = await without('input', 'beforeinput', 'selectionchange');
    const clean = source.value; source.value = clean + ' '; source.setSelectionRange(10, 10);
    results.valueSetAgain = await without('input', 'beforeinput', 'selectionchange');
    const alone = source.cloneNode(); alone.value = clean; source.replaceWith(alone); alone.focus(); alone.setSelectionRange(10, 10);
    results.replacedBox = await without('none');
    return results; })()`);
  say(`Typing probe ${process.platform}`, JSON.stringify(reply, null, 1));
  child.kill();
  process.exit(0);
})().catch((error) => { say('Typing probe', `${error.stack}\n${host.output().slice(-1500)}`, 'error'); process.exit(1); });
