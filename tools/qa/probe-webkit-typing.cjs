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
setTimeout(() => { say('Typing probe stopped', host.output().slice(-1500), 'error'); process.exit(1); }, 240000).unref();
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
    const keys = async (box) => {
      const times = [];
      for (let i = 0; i < 4; i += 1) { const t = performance.now(); document.execCommand('insertText', false, 'x'); times.push(Math.round(performance.now() - t)); await new Promise(requestAnimationFrame); await pause(30); }
      return times.join(' ');
    };
    const copy = async (change) => {
      const box = source.cloneNode(); box.value = text; source.parentNode.append(box); await pause(50);
      const undo = await change(box);
      box.focus(); box.setSelectionRange(10, 10); await pause(50);
      const times = await keys(); if (typeof undo === 'function') undo(); box.remove(); return times;
    };
    const nothing = () => {};
    results.copies = { plain: await copy(nothing), observed: await copy((box) => { const o = new ResizeObserver(nothing); o.observe(box); return () => o.disconnect(); }),
      readOnlyToggled: await copy(async (box) => { box.readOnly = true; await pause(50); box.readOnly = false; }),
      hiddenParent: await copy(async (box) => { box.style.display = 'none'; await pause(50); box.value = text; await pause(50); box.style.display = ''; await pause(50); }),
      setTwice: await copy(async (box) => { box.value = text + ' '; await pause(50); box.value = text; }),
      shortFirst: await copy(async (box) => { box.value = ''; await pause(50); box.value = text; }),
      selectedAll: await copy(async (box) => { box.focus(); box.setSelectionRange(0, text.length); await pause(50); }),
      scrolled: await copy(async (box) => { box.scrollTop = 100000; await pause(100); box.scrollTop = 0; await pause(50); }) };
    for (const type of ['scroll', 'compositionstart', 'beforeinput', 'input', 'focus', 'mousedown', 'click', 'keyup', 'select', 'mouseup', 'keydown']) {
      results.copies['on ' + type] = await copy((box) => { box.addEventListener(type, nothing); });
    }
    const own = async (change) => { source.focus(); source.setSelectionRange(10, 10); await pause(80); await change?.(); source.focus(); source.setSelectionRange(10, 10); await pause(80); return keys(); };
    const parent = source.parentNode;
    results.own = { plain: await own(), again: await own() };
    results.own.hiddenAndShown = await own(async () => { source.style.display = 'none'; await pause(80); source.style.display = ''; await pause(80); });
    results.own.parentHidden = await own(async () => { parent.style.display = 'none'; await pause(80); parent.style.display = ''; await pause(80); });
    results.own.movedBack = await own(async () => { source.remove(); await pause(80); parent.append(source); await pause(80); });
    const other = document.createElement('div'); other.style.cssText = 'position:fixed;inset:100px;display:grid';
    results.own.elsewhere = await own(async () => { document.body.append(other); other.append(source); await pause(80); });
    results.own.home = await own(async () => { parent.append(source); other.remove(); await pause(80); });
    results.own.valueEmptied = await own(async () => { const value = source.value; source.value = ''; await pause(80); source.value = value; await pause(80); });
    results.own.attributes = source.getAttributeNames().map((name) => name + '=' + source.getAttribute(name)).join(' ');
    results.own.adopted = await own(async () => { const page = document.implementation.createHTMLDocument(''); page.body.append(source); parent.append(source); await pause(80); });
    return results; })()`);
  say(`Typing probe ${process.platform}`, JSON.stringify(reply, null, 1));
  child.kill();
  process.exit(0);
})().catch((error) => { say('Typing probe', `${error.stack}\n${host.output().slice(-1500)}`, 'error'); process.exit(1); });
