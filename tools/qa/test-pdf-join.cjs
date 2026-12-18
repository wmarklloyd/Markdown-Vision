'use strict';
// The host's PDF joiner on PDFs Chromium writes: three batches with links
// that cross between them (each batch carries placeholder targets for the
// links that leave it, as the app's batches do). Checks the joined file's
// structure, that every link resolves to the right batch, that both
// cross-reference forms are read by Windows' own PDF reader, and that the
// joiner refuses what it does not read.
//   node tools/qa/test-pdf-join.cjs   (needs dist/tools/test-pdf-join.exe)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { checkPdf, checkPdfParts } = require('./pdf-structure.cjs');

const root = path.resolve(__dirname, '../..');
const joinTool = path.join(root, 'dist/tools/test-pdf-join.exe');
if (!fs.existsSync(joinTool)) throw new Error(`Build ${joinTool} first (native-cpp/build.bat builds it).`);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-pdf-join-'));

const tall = (pages) => `<div style="height:${pages * 900}px"></div>`;
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVQI12P4z8DwnwEJMDEgARQOAEXQBAEJTKFSAAAAAElFTkSuQmCC';
// As the app's batches: an empty element for each link target outside the
// batch, and hidden links to the batch's own targets that other batches link
// to (Chromium writes a destination only for a target linked in the batch).
const placeholders = (ids) => `<div>${ids.map((id) => `<span id="${id}"></span>`).join('')}</div>`;
const targets = (ids) => `<div style="display:none">${ids.map((id) => `<a href="#${id}"></a>`).join('')}</div>`;
const batches = [
  { html: `<h1 id="intro">Intro</h1><p><a href="#intro">self</a> <a href="#second">second</a> <a href="#third">third</a>
      <a href="#caf\u00e9">caf\u00e9</a> <a href="https://example.invalid/">external</a></p>${tall(2)}<p>end of one</p>
      ${placeholders(['second', 'third', 'caf\u00e9'])}`, placeholders: ['second', 'third', 'caf%C3%A9'], internal: 4 },
  { html: `${tall(1)}<h2 id="second">Second</h2><p><img src="${image}" width="40" height="40"> <a href="#intro">back</a></p>
      ${tall(1)}${placeholders(['intro'])}${targets(['second'])}`, placeholders: ['intro'], internal: 1 },
  { html: `<h2 id="third">Third</h2><p><a href="#second">to second</a></p>${tall(3)}<h2 id="caf\u00e9">Caf\u00e9</h2>
      ${placeholders(['second'])}${targets(['third', 'caf\u00e9'])}`, placeholders: ['second'], internal: 1 },
];
fs.writeFileSync(path.join(work, 'batches.json'), JSON.stringify(batches.map((batch) => batch.html)));
fs.writeFileSync(path.join(work, 'print.cjs'), `
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
app.whenReady().then(async () => {
  const dir = process.argv.at(-1);
  const batches = JSON.parse(fs.readFileSync(path.join(dir, 'batches.json'), 'utf8'));
  const window = new BrowserWindow({ show: false });
  for (const [index, html] of batches.entries()) {
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta charset="utf-8">' + html));
    const pdf = await window.webContents.printToPDF({ generateTaggedPDF: false, printBackground: true });
    fs.writeFileSync(path.join(dir, 'batch-' + index + '.pdf'), pdf);
  }
  app.quit();
});`);
const electron = require('electron');
const printed = spawnSync(electron, [path.join(work, 'print.cjs'), work], { encoding: 'utf8', timeout: 120000 });
assert.equal(printed.status, 0, printed.stderr);

const batchFiles = batches.map((_, index) => path.join(work, `batch-${index}.pdf`));
const batchChecks = batchFiles.map((file) => checkPdf(file));
const pageStarts = [];
let total = 0;
for (const check of batchChecks) { pageStarts.push(total); total += check.pages; }

function join(output, options = []) {
  const args = [output, ...options, ...batchFiles.map((file, index) => `${file}|${batches[index].placeholders.join(',')}`)];
  const result = spawnSync(joinTool, args, { encoding: 'utf8' });
  return JSON.parse(result.stdout.trim() || '{"error":"no output"}');
}

function windowsPages(file, render) {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'windows-pdf-pages.ps1'), '-Path', file, '-Render', render.join(',')], { encoding: 'utf8', timeout: 120000 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
}

for (const [label, options] of [['table', []], ['stream', ['--xref-stream']]]) {
  const output = path.join(work, `joined-${label}.pdf`);
  const joined = join(output, options);
  assert.ok(!joined.error, joined.error);
  assert.equal(joined.pages, total, `${label}: the joiner counts every page`);
  const check = checkPdf(output);
  assert.deepEqual(check.problems, [], `${label}: structure`);
  assert.equal(check.pages, total, `${label}: page tree`);
  assert.equal(check.links.internal, batches.reduce((sum, batch) => sum + batch.internal, 0), `${label}: internal links kept`);
  assert.deepEqual(check.links.unresolved, [], `${label}: every link resolves`);
  assert.equal(check.links.external, 1);
  // Each destination is in the batch that has the real target.
  const expect = { '/intro': 0, '/second': 1, '/third': 2, '/caf#25C3#25A9': 2 };
  assert.deepEqual(Object.keys(check.destinations).sort(), Object.keys(expect).sort(), `${label}: placeholders dropped`);
  for (const [name, batch] of Object.entries(expect)) {
    const page = check.destinations[name];
    assert.ok(page >= pageStarts[batch] && page < pageStarts[batch] + batchChecks[batch].pages, `${label}: ${name} on page ${page}`);
  }
  assert.ok(check.objects <= total * 3 + 200, `${label}: annotations are written inside their pages (${check.objects} objects)`);
  const windows = windowsPages(output, [1, pageStarts[1] + 1, total]);
  assert.equal(windows.pages, total, `${label}: Windows reads every page`);
  assert.equal(windows.rendered.length, 3);
  assert.ok(windows.rendered.every((page) => page.pngBytes > 1000), `${label}: pages draw`);
  console.log(`${label}: ${total} pages, ${check.objects} objects, ${check.links.internal} links resolved; Windows reads ${windows.pages} pages.`);
}

// Parts: with a limit of one byte each batch starts a new file. Links that
// stay in a batch resolve there; the others open the part with the target.
{
  const output = path.join(work, 'joined-parts.pdf');
  const joined = join(output, ['--part-bytes', '1']);
  assert.ok(!joined.error, joined.error);
  assert.equal(joined.parts, 3);
  assert.ok(!fs.existsSync(output), 'parts take numbered names');
  const files = [1, 2, 3].map((part) => path.join(work, `joined-parts (part ${part} of 3).pdf`));
  const check = checkPdfParts(files);
  assert.deepEqual(check.problems, [], 'parts: structure');
  assert.equal(check.pages, total);
  check.parts.forEach((part, index) => assert.equal(part.pages, batchChecks[index].pages, `part ${index + 1} has its batch`));
  assert.deepEqual(check.links.unresolved, [], 'parts: every link resolves');
  assert.equal(check.links.internal, 1, 'the link to its own batch stays inside the part');
  assert.equal(check.links.remote, 5);
  assert.equal(check.links.remoteResolved, 5);
  assert.deepEqual([...check.parts[0].links.remote.keys()].sort(), [
    'joined-parts (part 2 of 3).pdf\n/second', 'joined-parts (part 3 of 3).pdf\n/caf#25C3#25A9', 'joined-parts (part 3 of 3).pdf\n/third']);
  for (const [index, file] of files.entries()) {
    const windows = windowsPages(file, [1]);
    assert.equal(windows.pages, batchChecks[index].pages, `Windows reads part ${index + 1}`);
    assert.ok(windows.rendered[0].pngBytes > 1000);
  }
  assert.deepEqual(fs.readdirSync(work).filter((name) => /partial|dests/.test(name)), [], 'no temporary files are left');
  console.log(`parts: ${files.length} files, ${check.links.remoteResolved} links between them resolve; Windows reads each.`);
}

// Refusals: a cross-reference stream input, a truncated file.
const original = fs.readFileSync(batchFiles[0]);
fs.writeFileSync(path.join(work, 'truncated.pdf'), original.subarray(0, Math.floor(original.length / 2)));
let refused = spawnSync(joinTool, [path.join(work, 'refused.pdf'), path.join(work, 'truncated.pdf')], { encoding: 'utf8' });
assert.match(refused.stdout, /"error"/, 'a truncated batch is refused');
assert.ok(!fs.existsSync(path.join(work, 'refused.pdf')) || refused.status !== 0);
refused = spawnSync(joinTool, [path.join(work, 'refused2.pdf'), path.join(work, 'joined-stream.pdf')], { encoding: 'utf8' });
assert.match(refused.stdout, /cross-reference stream/, 'a cross-reference stream input is refused');
fs.rmSync(work, { recursive: true, force: true });
console.log('PDF join test passed.');
