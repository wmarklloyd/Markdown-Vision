// Every host packages the web renderer from its own hand-written file list,
// and the renderer UI harness copies it from another. Fail when any list
// omits a script the page or the Markdown worker loads.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const required = new Set(['index.html', 'styles.css', 'large-markdown-worker.js']);
for (const match of read('src/web/index.html').matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) required.add(match[1]);
const imports = /importScripts\(([^)]*)\)/.exec(read('src/web/large-markdown-worker.js'));
for (const match of (imports?.[1] || '').matchAll(/'([^']+)'/g)) required.add(match[1]);
for (const file of required) {
  if (!fs.existsSync(path.join(root, 'src/web', file))) throw new Error(`Required web asset is missing: src/web/${file}`);
}

const normalize = (value) => value.replace(/\\/g, '/');
const lists = {
  'native-cpp/embed-web-assets.ps1': (text) => [...text.matchAll(/RelativePath = '([^']+)'/g)].map((m) => m[1]),
  'native-cpp/build.bat': (text) => [...text.matchAll(/src\\web\\([^"*]+)" "%OUT%/g)].map((m) => normalize(m[1])),
  'native-cpp/installer.nsi': (text) => [...text.matchAll(/File "\$\{SOURCE_DIR\}\\web\\([^"]+)"/g)].map((m) => normalize(m[1])),
  'tools/stage-tauri.cjs': (text) => [...text.matchAll(/^\s*'([^']+)',$/gm)].map((m) => m[1]),
  'tools/electron-builder.json': (text) => JSON.parse(text).files.filter((f) => f.startsWith('src/web/')).map((f) => f.slice(8)),
  'tools/renderer-ui-harness.cjs': (text) => {
    const list = /const copyFiles = \[([\s\S]*?)\];/.exec(text)?.[1] || '';
    return [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  },
  'package.json (build.files)': () => JSON.parse(read('package.json')).build.files.filter((f) => f.startsWith('src/web/')).map((f) => f.slice(8)),
};

const failures = [];
for (const [name, extract] of Object.entries(lists)) {
  const file = name.split(' ')[0];
  const text = read(file);
  const listed = new Set(extract(text));
  const copiesVendorFolder = /web[\\/]vendor[\\/]?(\*|"|\*\*)/.test(text);
  const covers = (asset) => listed.has(asset)
    || (asset.startsWith('vendor/') && (copiesVendorFolder || listed.has('vendor/**/*')));
  const missing = [...required].filter((asset) => !covers(asset));
  if (missing.length) failures.push(`${name} is missing: ${missing.join(', ')}`);
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`All ${Object.keys(lists).length} packaging lists include the ${required.size} web assets the renderer loads.`);
}
