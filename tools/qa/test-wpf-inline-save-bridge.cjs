'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sourcePath = path.join(__dirname, '..', '..', 'native-windows', 'MainWindow.xaml.cs');
const source = fs.readFileSync(sourcePath, 'utf8');
const match = source.match(/private const string BridgeScript = """\r?\n([\s\S]*?)\r?\n\s*""";/);
assert.ok(match, 'WPF bridge script exists as a C# raw string');

let receiveMessage;
const writes = [];
const requests = [];
const chrome = {
  webview: {
    addEventListener(type, listener) {
      assert.equal(type, 'message');
      receiveMessage = listener;
    },
    postMessage(message) {
      requests.push(message);
      let result = true;
      if (message.method === 'document.beginInlineSave') {
        result = { status: 'ready', saveId: 'save-1', bom: true, lineEnding: '\r\n' };
      } else if (message.method === 'document.writeSaveChunk') {
        writes.push({ sequence: message.payload.sequence, bytes: Buffer.from(message.payload.bytesBase64, 'base64') });
        result = { status: 'written', sequence: message.payload.sequence };
      } else if (message.method === 'document.commitSave') {
        result = { status: 'saved', documentId: 'doc-1', name: 'saved.md', fileSession: { id: 'read-1' } };
      }
      queueMicrotask(() => receiveMessage({ data: { type: 'response', id: message.id, result } }));
    },
  },
};
const window = { markdownVisionReader: { interfaceText: (text) => text } };
vm.runInNewContext(match[1], { chrome, window, TextEncoder, Uint8Array, btoa });

async function main() {
  const content = `${'a'.repeat(128 * 1024 - 1)}😀\nΩ`;
  const result = await window.desktop.saveMarkdownFile('doc-1', content, false, ['mv-12345678-1234-1234-1234-123456789abc.png']);
  const actual = Buffer.concat(writes.sort((a, b) => a.sequence - b.sequence).map(({ bytes }) => bytes));
  const expected = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(content.replace(/\r\n?|\n/g, '\r\n'), 'utf8'),
  ]);

  assert.ok(writes.length > 1, 'large inline text is sent in bounded chunks');
  assert.deepEqual(writes.map(({ sequence }) => sequence), writes.map((_, index) => index), 'chunk sequence is contiguous');
  assert.deepEqual(actual, expected, 'chunked encoding preserves Unicode, BOM, and CRLF');
  const commit = requests.find(({ method }) => method === 'document.commitSave');
  assert.equal(commit.payload.writtenBytes, expected.length, 'commit reports the encoded byte count');
  assert.deepEqual(commit.payload.imageReferences, ['mv-12345678-1234-1234-1234-123456789abc.png']);
  assert.ok(requests.some(({ method, payload }) => method === 'document.closeReadSession' && payload.sessionId === 'read-1'),
    'inline save closes its returned read session');
  assert.equal(result.fileSession, undefined, 'ordinary editor does not retain an unused paged session');
  console.log('WPF inline-save bridge checks passed: bounded Unicode chunks, BOM and line endings, Save As media metadata, and session cleanup.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
