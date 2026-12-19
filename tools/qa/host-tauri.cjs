'use strict';
// Lets native-cpp-large-document.cjs drive the macOS and Linux app. It answers
// the DevTools messages the driver sends through the app's test channel
// (native-tauri/src/qa.rs), and measures the app's processes.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mac = process.platform === 'darwin';

function run(command, args) {
  try { return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); }
  catch { return ''; }
}

module.exports = function createTauriHost({ port }) {
  let hostPid = null;
  const webKit = /com\.apple\.WebKit\.(WebContent|Networking|GPU)/;
  const listMac = () => run('ps', ['-axo', 'pid=,rss=,command=']).split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean)
    .map(([, pid, rss, command]) => ({ pid: Number(pid), rss: Number(rss) * 1024, command }));
  // WebKit's processes are children of launchd, not of the app: those that
  // were not there before it started are its own.
  const before = new Set(mac ? listMac().filter((item) => webKit.test(item.command)).map((item) => item.pid) : []);

  // The driver's names for the processes.
  const kind = (command) => (/WebKitWebProcess|WebContent/.test(command) ? '--type=renderer'
    : /Network/.test(command) ? '--type=network' : /GPU/.test(command) ? '--type=gpu' : 'markdown-vision.exe');

  let footprint = new Map();
  let footprintAt = 0;
  function processesMac() {
    const own = listMac().filter((item) => item.pid === hostPid || (webKit.test(item.command) && !before.has(item.pid)));
    if (!own.length) return [];
    // The memory Activity Monitor shows (physical footprint). Reading it takes
    // about a second, so a reading serves for five.
    const units = { K: 1024, M: 1048576, G: 1073741824, B: 1 };
    if (Date.now() - footprintAt > 5000) {
      footprint = new Map(run('top', ['-l', '1', '-stats', 'pid,mem']).split('\n')
        .map((line) => /^\s*(\d+)\s+([\d.]+)([BKMG])/.exec(line)).filter(Boolean)
        .map(([, pid, size, unit]) => [Number(pid), Number(size) * units[unit]]));
      footprintAt = Date.now();
    }
    return own.map((item) => ({ pid: item.pid, privateBytes: footprint.get(item.pid) ?? item.rss, workingSet: item.rss,
      command: kind(item.command) }));
  }

  function processesLinux() {
    const children = new Map();
    const names = new Map();
    for (const entry of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        const status = fs.readFileSync(`/proc/${entry}/status`, 'utf8');
        const parent = Number(/^PPid:\s+(\d+)/m.exec(status)[1]);
        names.set(Number(entry), fs.readFileSync(`/proc/${entry}/cmdline`, 'utf8').replace(/\0/g, ' '));
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(Number(entry));
      } catch { /* ended */ }
    }
    const own = [];
    const visit = (pid) => { if (names.has(pid)) own.push(pid); for (const child of children.get(pid) || []) visit(child); };
    visit(hostPid);
    return own.flatMap((pid) => {
      try {
        const memory = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
        const size = (name) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(memory)?.[1] || 0) * 1024;
        return [{ pid, privateBytes: size('Private_Dirty') + size('Private_Clean') + size('Swap'), workingSet: size('Rss'),
          command: kind(names.get(pid)) }];
      } catch { return []; }
    });
  }

  const processes = () => (hostPid === null ? [] : mac ? processesMac() : processesLinux());

  // Keys as a person presses them: the page's own handlers first, then what
  // the web view does by default.
  const pressKey = ({ key, code, modifiers = 0 }) => `(() => {
    const target = document.activeElement || document.body;
    const init = { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, ctrlKey: ${Boolean(modifiers & 2)},
      shiftKey: ${Boolean(modifiers & 8)}, bubbles: true, cancelable: true };
    const handled = !target.dispatchEvent(new KeyboardEvent('keydown', init));
    if (!handled) {
      if (init.key === 'Backspace') document.execCommand('delete');
      else if (init.ctrlKey && init.key === 'a') target.select?.();
      else if (init.key === 'ArrowRight' && 'selectionEnd' in target) target.setSelectionRange(target.selectionEnd, target.selectionEnd);
    }
    target.dispatchEvent(new KeyboardEvent('keyup', init));
    return true; })()`;

  let channel = null;
  let buffered = '';
  const waiting = new Map();
  let nextId = 0;
  const openChannel = () => new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.setEncoding('utf8');
    socket.once('connect', () => { channel = socket; resolve(); });
    socket.once('error', reject);
    socket.on('close', () => { if (channel === socket) channel = null; });
    socket.on('data', (data) => {
      buffered += data;
      for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
        const reply = JSON.parse(buffered.slice(0, end));
        buffered = buffered.slice(end + 1);
        waiting.get(reply.id)?.(reply);
        waiting.delete(reply.id);
      }
    });
  });
  // Resolves to { value } or { error }; a page that is loading never answers,
  // so callers set their own limit.
  const evaluate = (expression) => new Promise((resolve) => {
    if (!channel) { resolve({ error: 'the test channel is closed' }); return; }
    const id = ++nextId;
    waiting.set(id, resolve);
    channel.write(`${JSON.stringify({ id, expression })}\n`);
  });

  // The copy has no name; Linux lists the app's open files. macOS clones it
  // at once, so there it is ready a moment after the document.
  const hasPrivateCopy = (size) => mac || fs.readdirSync(`/proc/${hostPid}/fd`).some((entry) => {
    const file = `/proc/${hostPid}/fd/${entry}`;
    try { return /\/open-documents\/.* \(deleted\)$/.test(fs.readlinkSync(file)) && fs.statSync(file).size === size; } catch { return false; }
  });

  // What the app and WebKit print.
  const outputFile = path.join(os.tmpdir(), `markdown-vision-qa-${port}.log`);
  const output = () => { try { return fs.readFileSync(outputFile, 'utf8'); } catch { return ''; } };

  return {
    processes,
    hasPrivateCopy,
    output,
    // Ends the test channel, which keeps Node running.
    close() { channel?.destroy(); },
    // What the system's PDF reader (PDFKit, or Poppler on Linux) finds: the
    // pages, and the letters on the first and the last.
    readPdf(file, last) {
      if (mac) {
        const script = `ObjC.import('PDFKit'); const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(${JSON.stringify(file)}));
          const letters = (page) => pdf.pageAtIndex(page).string.js.trim().length;
          // The line of text at the place each link within the document leads to.
          const links = (page) => pdf.pageAtIndex(page).annotations.js.map((item) => item.destination).filter((place) => !place.isNil() && !place.page.isNil())
            .map((place) => { const { page, point } = place, box = page.boundsForBox(0);
              const area = $.NSMakeRect(box.origin.x, point.y - 60, box.size.width, 62);
              return page.selectionForRect(area).string.js.trim().split('\\n')[0].trim(); });
          JSON.stringify({ pages: Number(pdf.pageCount), letters: [letters(0), letters(Number(pdf.pageCount) - 1)],
            links: [...links(0), ...links(Number(pdf.pageCount) - 1)] })`;
        try { return JSON.parse(execFileSync('osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8' })); }
        catch (error) { return { error: String(error.stderr || error).slice(0, 300), letters: [] }; }
      }
      const pages = Number(/^Pages:\s+(\d+)/m.exec(run('pdfinfo', [file]))?.[1]) || undefined;
      const letters = (page) => run('pdftotext', ['-f', String(page), '-l', String(page), file, '-']).trim().length;
      return { pages, error: pages ? undefined : 'pdfinfo cannot read the file', letters: [letters(1), letters(last)] };
    },
    stdio() { const file = fs.openSync(outputFile, 'w'); return ['ignore', file, file]; },
    paginates: false,
    launched(host) { hostPid = host.pid; },
    environment: () => ({
      MARKDOWN_VISION_QA_PORT: String(port),
      ...(mac ? {} : Object.fromEntries(['DATA', 'CONFIG', 'CACHE'].map((name) => [`XDG_${name}_HOME`,
        path.join(os.tmpdir(), 'markdown-vision-qa-profile', name.toLowerCase())]))),
    }),
    async connect(result) {
      const started = Date.now();
      let last = null;
      for (;;) {
        try {
          if (!channel) await openChannel();
          last = await Promise.race([evaluate(`({ ready: document.readyState === 'complete' && Boolean(window.markdownVisionReader),
            state: document.readyState, page: location.href, text: document.body?.innerText.slice(0, 200) })`),
            sleep(1000).then(() => ({ error: 'no answer' }))]);
          if (last.value?.ready === true) break;
        } catch (error) { last = { error: String(error.message || error) }; }
        if (Date.now() - started > 60000) {
          throw new Error(`The app did not answer within 60 s. Host exit: ${JSON.stringify(result.hostExit ?? 'still running')}. `
            + `Page: ${JSON.stringify(last)}. Processes: ${processes().map((item) => item.command).join(', ')}. `
            + `Output: ${output().slice(-1500).replace(/\s*\n/g, ' | ')}`);
        }
        await sleep(200);
      }
      const page = {
        onmessage: null, onclose: null,
        close() {},
        send(text) {
          const { id, method, params = {} } = JSON.parse(text);
          const answer = (message) => page.onmessage?.({ data: JSON.stringify({ id, ...message }) });
          const evaluated = (expression) => evaluate(expression).then(({ value, error }) => answer({ result: error === undefined
            ? { result: { value } } : { exceptionDetails: { text: error } } }));
          if (method === 'Runtime.evaluate') void evaluated(params.expression);
          else if (method === 'Input.insertText') {
            // The time the key starts: WebKit lays the text out before the input event.
            void evaluated(`(window.__mvKeyAt = performance.now(), document.execCommand('insertText', false, ${JSON.stringify(params.text)}))`);
          }
          else if (method === 'Input.dispatchKeyEvent') {
            if (params.type === 'keyDown') void evaluated(pressKey(params));
            else answer({ result: {} });
          } else answer({ result: {} });
        },
      };
      return page;
    },
  };
};
