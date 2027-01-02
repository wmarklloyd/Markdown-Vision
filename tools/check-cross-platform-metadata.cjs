const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const electron = JSON.parse(read('package.json'));
const electronBuilderConfig = JSON.parse(read('tools/electron-builder.json'));
const tauri = JSON.parse(read('native-tauri/tauri.conf.json'));
const cargo = read('native-tauri/Cargo.toml');
const winResource = read('native-cpp/MarkdownVision.rc');
const pageVersion = /<span id="installedVersion" data-version="([^"]+)">Version ([^<]+)<\/span>/.exec(read('src/web/index.html'));
const versions = [
  ['package.json', electron.version],
  ['tauri.conf.json', tauri.version],
  ['Cargo.toml', /^version\s*=\s*"([^"]+)"/m.exec(cargo)?.[1]],
  ['src/web/index.html data-version', pageVersion?.[1]],
  ['src/web/index.html label', pageVersion?.[2]],
  ['MarkdownVision.rc', /^ FILEVERSION\s+([\d,]+)/m.exec(winResource)?.[1]?.split(',').slice(0, 3).join('.')],
];
for (const [source, version] of versions) assert.ok(version, `Version is missing from ${source}`);
assert.equal(new Set(versions.map(([, version]) => version)).size, 1, `Version mismatch: ${JSON.stringify(versions)}`);

function localElectronRuntimeFiles(entrypoints) {
  const files = new Set();
  const pending = [...entrypoints];
  while (pending.length) {
    const relative = pending.pop().replaceAll('\\', '/');
    if (files.has(relative)) continue;
    files.add(relative);
    const source = read(relative);
    for (const match of source.matchAll(/require\(["'](\.[^"']+)["']\)/g)) {
      const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(relative), match[1]));
      const withExtension = path.posix.extname(dependency) ? dependency : `${dependency}.js`;
      assert.ok(fs.existsSync(path.join(root, withExtension)), `Electron runtime dependency is missing: ${relative} -> ${withExtension}`);
      pending.push(withExtension);
    }
  }
  return files;
}

const electronRuntimeFiles = localElectronRuntimeFiles(['src/electron/main.cjs', 'src/electron/preload.cjs']);
const webScripts = Array.from(read('src/web/index.html').matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi),
  (match) => `src/web/${match[1]}`).filter((file) => !file.startsWith('src/web/vendor/'));
for (const [configPath, packagedFiles] of [
  ['package.json', electron.build.files],
  ['tools/electron-builder.json', electronBuilderConfig.files],
]) {
  const included = new Set(packagedFiles.map((file) => file.replaceAll('\\', '/')));
  for (const runtimeFile of electronRuntimeFiles) {
    assert.ok(included.has(runtimeFile), `${configPath} does not package Electron runtime dependency ${runtimeFile}`);
  }
  for (const script of webScripts) {
    assert.ok(fs.existsSync(path.join(root, script)), `Web entrypoint script is missing: ${script}`);
    assert.ok(included.has(script), `${configPath} does not package web entrypoint script ${script}`);
  }
}

const expectedExtensions = ['md', 'markdown', 'mdown', 'mkd'];
const associations = tauri.bundle.fileAssociations;
assert.ok(Array.isArray(associations) && associations.length > 0, 'Tauri file associations are missing');
assert.deepEqual(associations[0].ext, expectedExtensions);
assert.equal(associations[0].mimeType, 'text/markdown');
const jsonAssociation = associations.find((association) => association.ext?.includes('json'));
assert.ok(jsonAssociation, 'JSON file association is missing');
assert.equal(jsonAssociation.mimeType, 'application/json');
assert.equal(jsonAssociation.role, 'Viewer');
assert.equal(jsonAssociation.rank, 'Alternate', 'JSON must be registered as an alternate viewer, not the default');
assert.equal(tauri.identifier, 'com.markdownvision.desktop');
assert.equal(tauri.productName, 'Markdown Vision');
assert.equal(tauri.bundle.macOS.files.Resources, 'macos-localizations', 'macOS localized resources are not bundled');
assert.equal(associations[0].name, 'Markdown document', 'macOS document type must match InfoPlist.strings');
for (const packageType of ['deb', 'rpm']) {
  assert.equal(tauri.bundle.linux[packageType].desktopTemplate, 'launcher.desktop');
}
assert.ok(tauri.bundle.linux.deb.depends.includes('zenity'), 'Linux confirmation dialog dependency is missing');
assert.ok(tauri.bundle.linux.deb.depends.includes('xdg-utils'), 'Linux default-browser integration dependency is missing');
for (const required of ['webkit2gtk4.1', 'gtk3', 'zenity', 'xdg-utils', 'fontconfig', 'curl', 'polkit', 'dnf']) {
  assert.ok(tauri.bundle.linux.rpm.depends.includes(required), `Linux RPM runtime dependency is missing: ${required}`);
}
const archDepends = /^depends=\(([^)]*)\)/m.exec(read('native-tauri/arch/PKGBUILD'))?.[1] ?? '';
for (const required of ['webkit2gtk-4.1', 'gtk3', 'zenity', 'xdg-utils', 'fontconfig', 'curl', 'polkit']) {
  assert.ok(archDepends.includes(`'${required}'`), `Arch Linux runtime dependency is missing: ${required}`);
}
console.log(`Metadata checks passed: version ${versions[0][1]}, Electron runtime packaging, product identity, Markdown and JSON associations, and DEB/RPM/Arch dependencies.`);
