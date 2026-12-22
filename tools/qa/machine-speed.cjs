'use strict';
// How much slower than the PC the timing standards were set on this machine
// runs JavaScript: a fixed workload of the kind the app does (splitting,
// matching, counting and joining text), none of it the app's own code.
//   node tools/qa/machine-speed.cjs
const REFERENCE_MS = 17;
const REFERENCE_WORKERS = 4;

function workload() {
  let text = '';
  for (let index = 0; index < 12_000; index += 1) text += `word${index % 977} **bold** [link](https://example.test/${index}) café\n`;
  const counts = new Map();
  let matches = 0;
  for (const line of text.split('\n')) {
    for (const word of line.split(' ')) counts.set(word, (counts.get(word) || 0) + 1);
    matches += [...line.matchAll(/\*\*([^*]+)\*\*|\[([^\]]*)\]\(([^)]*)\)/g)].length;
  }
  const html = text.replace(/[&<>"]/g, '').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').toLocaleLowerCase('en').normalize('NFD');
  return counts.size + matches + JSON.parse(JSON.stringify(html.split('\n'))).length;
}

// The workload's typical time, in milliseconds.
function measure() {
  const times = [];
  for (let round = 0; round < 40; round += 1) {
    const began = performance.now();
    workload();
    times.push(performance.now() - began);
  }
  const settled = times.slice(20).sort((a, b) => a - b);
  return settled[settled.length >> 1];
}

// { ms, thread, pool }: how many times longer one thread's work takes here,
// and work shared by Find's workers, of which a small machine has fewer.
function machineSpeed(cores = require('node:os').cpus().length) {
  const ms = measure();
  const thread = Math.max(1, ms / REFERENCE_MS);
  const workers = Math.max(1, Math.min(REFERENCE_WORKERS, cores - (cores > 4 ? 2 : 1)));
  const round = (value) => Math.round(value * 100) / 100;
  return { ms: round(ms), cores, thread: round(thread), pool: round(thread * REFERENCE_WORKERS / workers) };
}

module.exports = { machineSpeed };
if (require.main === module) console.log(JSON.stringify(machineSpeed()));
