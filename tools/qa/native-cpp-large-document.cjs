// Acceptance check for the shipping Windows host (native-cpp, WebView2).
//
// Opens a generated mixed-GFM document in an isolated-test build, drives it
// through the WebView2 DevTools protocol, and checks the core-engine standards
// in docs/project/CORE_ENGINE_AUDIT_AND_PLAN_2026-12-17.md (open, scroll to the end and back, Find):
//   100 MB  responsive: first content < 1 s, open < 15 s, peak memory < 1.5 GiB
//   1 GB    working:    open and tail Find complete, peak memory < 2 GiB
//
// Build first:   npm run qa:native-build
// Then:          npm run qa:native-100mb   |   npm run qa:native-1gb
// Options:       --bytes N  --exe PATH  --fixture-dir DIR  --out FILE.json  --port N
//                --timeout-minutes N  --no-guard
//                --smoke   open and Find must succeed; timing budgets are reported, not enforced
//
// The DevTools port reaches WebView2 through WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS. An elevated
// host ignores that variable; there, set the machine policy instead (see core-engine-check.yml):
// HKLM\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments
//   "Markdown-Vision.exe" = "--remote-debugging-port=<port>"
'use strict';
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const GiB = 1024 ** 3;
const argument = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback;
};
const bytes = Number(argument('bytes', '100000000'));
const exe = path.resolve(argument('exe', path.join(root, 'dist', 'qa-native', 'Markdown-Vision.exe')));
const fixtureDir = path.resolve(argument('fixture-dir', path.join(os.tmpdir(), 'markdown-vision-qa')));
const outFile = argument('out', null);
const port = Number(argument('port', '9361'));
const timeoutMs = Number(argument('timeout-minutes', bytes > 500e6 ? '40' : '10')) * 60000;
const useGuard = !process.argv.includes('--no-guard');
const smoke = process.argv.includes('--smoke');
// The last step to run: open, scroll or find (default). Each plan phase's exit
// names the steps it covers; later steps belong to later phases.
const until = argument('until', 'find');
const STEPS = ['open', 'scroll', 'find'];
const runs = (step) => STEPS.indexOf(step) <= STEPS.indexOf(until);

function validateArguments() {
if (process.platform !== 'win32') throw new Error('The native C++ host check runs on Windows only.');
if (!Number.isSafeInteger(bytes) || bytes < 4096) throw new Error('--bytes must be an integer of at least 4096.');
if (!STEPS.includes(until)) throw new Error(`--until must be one of ${STEPS.join(', ')}.`);
if (!fs.existsSync(exe)) throw new Error(`Build the isolated test host first (npm run qa:native-build). Missing: ${exe}`);
if (!fs.existsSync(path.join(path.dirname(exe), 'web', 'index.html'))) {
  throw new Error('The isolated test host needs its adjacent web folder. Rebuild with npm run qa:native-build.');
}
}

// Standards. The responsive budget applies up to 100 MB, the working budget above it.
const responsive = bytes <= 100_000_000;
const budget = responsive
  ? { firstContentMs: 1000, openMs: 15000, peakBytes: 1.5 * GiB, findMs: 10000 }
  : { firstContentMs: 2000, openMs: null, peakBytes: 2 * GiB, findMs: null };
// Stop a run that is far over budget before it destabilizes the machine.
const guardBytes = budget.peakBytes * 3;

const log = (...values) => console.log(new Date().toISOString().slice(11, 19), ...values);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mib = (value) => Math.round(value / 1048576);
const hostDirectory = path.dirname(exe).toLowerCase();

function hostProcesses() {
  const script = "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe' OR Name='Markdown-Vision.exe'\" | "
    + "ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId,$_.PrivatePageCount,$_.WorkingSetSize,$_.CommandLine }";
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  const processes = [];
  for (const line of output.split(/\r?\n/)) {
    const [pid, privateBytes, workingSet, ...command] = line.split('|');
    // Only processes started from this test build: its exe or its test-profile folder.
    if (pid && command.join('|').toLowerCase().includes(hostDirectory)) {
      processes.push({ pid: Number(pid), privateBytes: Number(privateBytes), workingSet: Number(workingSet), command: command.join('|') });
    }
  }
  return processes;
}

function stopHost() {
  for (const { pid } of hostProcesses()) {
    try { process.kill(pid); } catch { /* already exited */ }
  }
}

function ensureFixture() {
  fs.mkdirSync(fixtureDir, { recursive: true });
  const file = path.join(fixtureDir, `mixed-gfm-${bytes}.md`);
  if (fs.existsSync(file) && fs.statSync(file).size === bytes) return file;
  if (fs.existsSync(file)) fs.rmSync(file);
  log(`Generating ${bytes.toLocaleString()} byte fixture at ${file}`);
  const result = spawnSync(process.execPath, [path.join(root, 'tools', 'generate-large-document.cjs'), file, String(bytes)],
    { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Fixture generation failed.');
  return file;
}

async function connect(result) {
  let last = 'no DevTools response';
  for (let attempt = 0; attempt < 300; attempt += 1) {
    await sleep(200);
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      last = `targets: ${JSON.stringify(targets.map((target) => ({ type: target.type, url: target.url })))}`;
      const page = targets.find((target) => target.type === 'page' && /index\.html/.test(target.url));
      if (page) {
        const socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
        return socket;
      }
    } catch (error) { if (!last.startsWith('targets')) last = `DevTools: ${error.cause?.code || error.message}`; }
  }
  const listed = hostProcesses();
  const withSwitch = listed.filter((item) => item.command.includes('--remote-debugging-port')).length;
  const processes = `${listed.length}, ${withSwitch} with --remote-debugging-port`;
  const browser = listed.find((item) => /msedgewebview2/i.test(item.command) && !/--type=/.test(item.command));
  const browserCommand = browser ? browser.command.slice(0, 700) : 'no browser process';
  throw new Error(`The host did not expose a DevTools page within 60 s. Last ${last}. `
    + `Host exit: ${JSON.stringify(result.hostExit ?? 'still running')}. Host processes: ${processes}. Browser command line: ${browserCommand}`);
}

async function main() {
  validateArguments();
  stopHost();
  const fixture = ensureFixture();
  const result = { host: 'native-cpp', exe, fixture, bytes, standard: responsive ? 'responsive' : 'working',
    budget: { ...budget, peakMiB: mib(budget.peakBytes) }, checks: {}, failures: [] };
  const started = Date.now();
  const host = spawn(exe, ['--markdown-vision-detached', fixture], { stdio: 'ignore',
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` } });
  host.on('exit', (code) => { result.hostExit = { code, afterMs: Date.now() - started }; });

  const socket = await connect(result);
  let nextId = 0;
  let closed = false;
  const pending = new Map();
  socket.onclose = () => { closed = true; };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
  };
  // Resolves to the expression's value, or to { unresponsive } when the renderer cannot answer.
  const evaluate = (expression, waitMs = 30000) => new Promise((resolve) => {
    if (closed) { resolve({ unresponsive: 'DevTools connection closed' }); return; }
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); resolve({ unresponsive: `no answer in ${waitMs} ms` }); }, waitMs);
    pending.set(id, (message) => {
      clearTimeout(timer);
      const value = message.result?.result?.value;
      resolve(value !== undefined ? value : { unresponsive: message.result?.exceptionDetails?.text || 'evaluation failed' });
    });
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });

  const peak = { privateBytes: 0, workingSet: 0, largestProcess: 0 };
  const phasePeaks = {};
  let lastSample = 0;
  const sample = (phase, force = false) => {
    if (!force && Date.now() - lastSample < 2000) return null;
    lastSample = Date.now();
    const processes = hostProcesses();
    const total = processes.reduce((sum, item) => sum + item.privateBytes, 0);
    peak.privateBytes = Math.max(peak.privateBytes, total);
    const phaseName = phase.split(' ')[0] === 'after' ? phase.split(' ')[1] : phase.split(' ')[0];
    phasePeaks[phaseName] = Math.max(phasePeaks[phaseName] || 0, total);
    peak.workingSet = Math.max(peak.workingSet, processes.reduce((sum, item) => sum + item.workingSet, 0));
    peak.largestProcess = Math.max(peak.largestProcess, ...processes.map((item) => item.privateBytes), 0);
    if (useGuard && total > guardBytes) {
      throw Object.assign(new Error(`${phase}: ${mib(total)} MiB exceeded the ${mib(guardBytes)} MiB safety stop`), { guard: true });
    }
    return total;
  };

  // A hidden page (host window minimized, or the Windows session locked) gets
  // no animation frames or intersection reports, so the Reader stops moving
  // and every timing taken from then on is meaningless. Stop instead of waiting.
  const stopIfHidden = (state, phase) => {
    if (state?.hidden) {
      throw Object.assign(new Error(`${phase}: the host window is hidden (minimized or the session is locked); `
        + 'the Reader does not render a hidden window, so this run is not valid'), { guard: true });
    }
  };

  try {
    // Open.
    const openState = `(() => { const reader = window.markdownVisionReader; const status = document.querySelector('#documentOpenStatus');
      return { opening: reader?.isOpeningDocument?.(), rendering: reader?.isLargeDocumentRendering?.(),
        name: reader?.getDocument?.()?.name || null, failed: reader?.getDocument?.()?.renderFailed === true,
        progress: status && !status.hidden ? document.querySelector('#documentOpenProgress')?.value ?? null : null,
        text: document.querySelector('#markdownOutput')?.textContent.length || 0,
        nodes: document.getElementsByTagName('*').length, hidden: document.visibilityState === 'hidden' }; })()`;
    let firstContentMs = null;
    let lastLog = 0;
    for (;;) {
      const state = await evaluate(openState, 60000);
      const elapsed = Date.now() - started;
      if (state.unresponsive) { result.failures.push(`open: renderer unresponsive (${state.unresponsive})`); break; }
      stopIfHidden(state, 'open');
      if (firstContentMs === null && state.text > 0) firstContentMs = elapsed;
      if (state.failed) { result.failures.push('open: the document reported a render failure'); break; }
      if (state.name && state.text > 0 && !state.opening && !state.rendering) {
        // Page-relative first content excludes host process and WebView2
        // startup, which vary by about a second between identical runs.
        const pageFirstContent = await evaluate(`performance.getEntriesByName('markdownvision:first-content')[0]?.startTime ?? null`);
        result.checks.open = { firstContentMs, pageFirstContentMs: typeof pageFirstContent === 'number'
          ? Math.round(pageFirstContent) : null, openMs: elapsed, nodes: state.nodes };
        break;
      }
      const total = sample('open');
      if (total !== null && Date.now() - lastLog > 10000) {
        lastLog = Date.now();
        log(`open ${Math.round((state.progress ?? 0) * 100)}%  ${state.nodes.toLocaleString()} DOM nodes  ${mib(total)} MiB`);
      }
      if (elapsed > timeoutMs) { result.failures.push(`open: not finished after ${timeoutMs / 60000} min`); break; }
      await sleep(250);
    }
    sample('after open', true);
    if (result.checks.open) log('open complete', JSON.stringify(result.checks.open));

    // Scroll to the end and back, as a reader dragging the scroll bar would.
    // Each end counts only when its marker is on screen in a rendered page.
    if (result.checks.open && runs('scroll')) {
      const scrollTo = async (where, marker) => {
        const begun = Date.now();
        for (let step = 0; ; step += 1) {
          const state = await evaluate(`(() => { const shell = document.querySelector('#readerShell') || document.scrollingElement;
            shell.scrollTop = ${where === 'end' ? 'shell.scrollHeight' : '0'};
            const box = shell.getBoundingClientRect();
            const visible = [...document.querySelectorAll('#markdownOutput > .large-markdown-section')].find((section) => {
              if (section.dataset.readerVirtualized === 'true' || !section.textContent.includes('${marker}')) return false;
              const rect = section.getBoundingClientRect();
              return rect.bottom > box.top && rect.top < box.bottom;
            });
            return { found: Boolean(visible), nodes: document.getElementsByTagName('*').length,
              hidden: document.visibilityState === 'hidden' }; })()`, 60000);
          if (state.unresponsive) { result.failures.push(`scroll ${where}: renderer unresponsive (${state.unresponsive})`); return null; }
          stopIfHidden(state, `scroll ${where}`);
          if (state.found) return { ms: Date.now() - begun, steps: step + 1, nodes: state.nodes };
          sample(`scroll ${where}`);
          if (Date.now() - begun > timeoutMs) { result.failures.push(`scroll ${where}: ${marker} never came into view`); return null; }
          await sleep(250);
        }
      };
      const end = await scrollTo('end', 'MV-FIXTURE-LAST');
      const back = end ? await scrollTo('start', 'MV-FIXTURE-FIRST') : null;
      if (end && back) {
        result.checks.scroll = { endMs: end.ms, endSteps: end.steps, backMs: back.ms, backSteps: back.steps, nodes: back.nodes };
        log('scroll complete', JSON.stringify(result.checks.scroll));
      }
      sample('after scroll', true);
    }

    // Reader Find for the marker in the final section.
    if (result.checks.open && runs('find')) {
      const findStarted = Date.now();
      await evaluate(`(() => { document.querySelector('#searchButton').click(); const input = document.querySelector('#searchInput');
        input.value = 'MV-FIXTURE-LAST'; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      for (;;) {
        await sleep(500);
        const state = await evaluate(`(() => { const count = document.querySelector('#searchCount');
          return { text: count.textContent.trim(), busy: count.getAttribute('aria-busy') === 'true',
            hidden: document.visibilityState === 'hidden' }; })()`, 60000);
        if (state.unresponsive) { result.failures.push(`find: renderer unresponsive (${state.unresponsive})`); break; }
        stopIfHidden(state, 'find');
        if (!state.busy && /^[1-9][\d,]*\b/.test(state.text)) {
          result.checks.find = { ms: Date.now() - findStarted, count: state.text };
          break;
        }
        sample('find');
        if (Date.now() - findStarted > timeoutMs) { result.failures.push('find: tail marker not found in time'); break; }
      }
      if (result.checks.find) log('find complete', JSON.stringify(result.checks.find));
    }
  } catch (error) {
    if (!error.guard) throw error;
    result.failures.push(error.message);
  } finally {
    result.peak = { privateMiB: mib(peak.privateBytes), workingSetMiB: mib(peak.workingSet), largestProcessMiB: mib(peak.largestProcess),
      byPhaseMiB: Object.fromEntries(Object.entries(phasePeaks).map(([name, bytes]) => [name, mib(bytes)])) };
    try { socket.close(); } catch { /* closed */ }
    stopHost();
  }

  // Compare against the standard.
  const open = smoke ? null : result.checks.open;
  if (smoke) result.standard += ' (smoke: timing not enforced)';
  if (until !== 'find') result.standard += ` (through ${until})`;
  if (!result.checks.open) result.failures.push('open did not complete');
  else if (runs('scroll') && !result.checks.scroll) result.failures.push('scroll to the end and back did not complete');
  else if (runs('find') && !result.checks.find) result.failures.push('find did not complete');
  const firstContent = open?.pageFirstContentMs ?? open?.firstContentMs;
  if (open && firstContent > budget.firstContentMs) result.failures.push(`first content ${firstContent} ms > ${budget.firstContentMs} ms`);
  if (open && budget.openMs && open.openMs > budget.openMs) result.failures.push(`open ${open.openMs} ms > ${budget.openMs} ms`);
  if (!smoke && result.checks.find && budget.findMs && result.checks.find.ms > budget.findMs) result.failures.push(`find ${result.checks.find.ms} ms > ${budget.findMs} ms`);
  if (peak.privateBytes > budget.peakBytes) result.failures.push(`peak private memory ${mib(peak.privateBytes)} MiB > ${mib(budget.peakBytes)} MiB`);
  result.passed = result.failures.length === 0;

  const report = JSON.stringify(result, null, 2);
  if (outFile) fs.writeFileSync(path.resolve(outFile), report + '\n');
  console.log(report);
  console.log(result.passed ? `PASS: ${result.standard} standard at ${bytes.toLocaleString()} bytes`
    : `FAIL: ${result.standard} standard at ${bytes.toLocaleString()} bytes\n  - ${result.failures.join('\n  - ')}`);
  if (!result.passed && process.env.GITHUB_ACTIONS) {
    console.log(`::error title=Native document check failed::${[...result.failures, JSON.stringify({ checks: result.checks, peak: result.peak, hostExit: result.hostExit })].join('%0A')}`);
  }
  process.exitCode = result.passed ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=Native document check error::${String(error?.stack || error).split(/\r?\n/).slice(0, 8).join('%0A')}`);
  try { stopHost(); } catch { /* best effort */ }
  process.exitCode = 2;
});
