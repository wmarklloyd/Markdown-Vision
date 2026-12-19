'use strict';
// Temporary: where the Linux web process's memory goes while it opens, edits,
// saves and reopens 1 GB. Samples the process by kind of mapping and the
// collections of each JavaScript heap (JSC_logGC).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const title = process.argv[2];
const child = spawn('bash', ['tools/qa/drive-tauri.sh', '--bytes', '1000000000', '--until', 'find', '--timeout-minutes', '12',
  '--limit-minutes', '25'], { env: { ...process.env, JSC_logGC: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let step = '';
let tail = [];
for (const stream of [child.stdout, child.stderr]) {
  stream.setEncoding('utf8');
  stream.on('data', (text) => {
    process.stdout.write(text);
    const lines = text.split('\n').filter((line) => line.trim() && !line.startsWith('::'));
    tail = [...tail, ...lines].slice(-30);
    if (lines.length) step = lines.at(-1).slice(0, 70);
  });
}
const logFile = () => fs.readdirSync(os.tmpdir()).filter((name) => /^markdown-vision-qa-\d+\.log$/.test(name))
  .map((name) => path.join(os.tmpdir(), name)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
const samples = [];
function sample() {
  let best = null;
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      if (!fs.readFileSync(`/proc/${entry}/cmdline`, 'utf8').includes('WebKitWebProcess')) continue;
      const kinds = {};
      let name = '';
      let total = 0;
      for (const line of fs.readFileSync(`/proc/${entry}/smaps`, 'utf8').split('\n')) {
        const head = /^([0-9a-f]+)-([0-9a-f]+) (\S+) \S+ \S+ \S+\s*(.*)$/.exec(line);
        if (head) {
          const size = parseInt(head[2], 16) - parseInt(head[1], 16);
          name = (head[4].replace(/.*\//, '') || `anon ${head[3]}`) + (size >= 1 << 30 ? ' >=1G' : size >= 1 << 26 ? ' >=64M' : size >= 1 << 20 ? ' >=1M' : ' small');
        } else if (line.startsWith('Private_Dirty:')) {
          const size = Number(/(\d+) kB/.exec(line)[1]);
          total += size;
          if (size) kinds[name] = (kinds[name] || 0) + size;
        }
      }
      if (!best || total > best.total) {
        const threads = {};
        for (const thread of fs.readdirSync(`/proc/${entry}/task`)) {
          const comm = fs.readFileSync(`/proc/${entry}/task/${thread}/comm`, 'utf8').trim();
          threads[comm] = (threads[comm] || 0) + 1;
        }
        best = { pid: entry, total, kinds, threads };
      }
    } catch { /* ended */ }
  }
  if (!best) return;
  const file = logFile();
  samples.push({ at: Math.round(process.uptime()), step, offset: file ? fs.statSync(file).size : 0, ...best });
}
const timer = setInterval(sample, 3000);
const note = (name, text) => console.log(`::notice title=${title} ${name}::${text.replace(/%/g, '%25').replace(/\n/g, '%0A').slice(0, 3900)}`);
child.on('exit', (code) => {
  clearInterval(timer);
  const top = (object, count, unit = 1) => Object.entries(object).sort((a, b) => b[1] - a[1]).slice(0, count)
    .map(([key, value]) => `${key}=${Math.round(value / unit)}`).join(', ');
  const file = logFile();
  const log = file ? fs.readFileSync(file) : Buffer.alloc(0);
  const peak = samples.reduce((a, b) => (b.total > a.total ? b : a), samples[0]);
  note(`exit ${code}, peak ${Math.round(peak.total / 1024)} MiB`, `${peak.at}s ${peak.step}\n${top(peak.kinds, 14, 1024)}\nthreads ${top(peak.threads, 14)}`);
  // One line for every 8 s: the total and, per heap, collections (full) and size after the last.
  const rows = [];
  for (let index = 2; index < samples.length; index += 3) {
    const text = log.subarray(samples[index - 2].offset, samples[index].offset).toString('utf8');
    const heaps = {};
    for (const line of text.split('\n')) {
      const heap = /GC<(0x[0-9a-f]+)>/.exec(line)?.[1];
      if (!heap) continue;
      const entry = heaps[heap.slice(-5)] ||= { count: 0, full: 0, size: '' };
      entry.count += 1;
      if (/Full/.test(line)) entry.full += 1;
      entry.size = [...line.matchAll(/(\d+)kb/g)].map((match) => Math.round(match[1] / 1024)).join('>');
    }
    rows.push(`${samples[index].at}s ${Math.round(samples[index].total / 1024)} ${samples[index].step.replace(/^[\d:]+ /, '').slice(0, 24)} ${Object.entries(heaps)
      .map(([heap, entry]) => `${heap}:${entry.count}/${entry.full}:${entry.size}`).join(' ')}`);
  }
  const high = rows.findIndex((row) => Number(row.split(' ')[1]) >= peak.total / 1024 * 0.6);
  note('from the rise', rows.slice(Math.max(0, high - 12)).join('\n'));
  note('totals', rows.map((row) => row.split(' ').slice(0, 2).join(' ')).join(', '));
  const around = log.subarray(Math.max(0, peak.offset - 2500), peak.offset).toString('utf8');
  note('collections before the peak', around);
  note('driver', tail.join('\n').slice(-3800));
});
