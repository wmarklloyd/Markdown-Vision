'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function main() {
  const root = path.resolve(__dirname, '../..');
  const messages = [];
  const context = vm.createContext({
    Blob,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint32Array,
    Int32Array,
  });
  context.self = context;
  context.globalThis = context;
  context.importScripts = (...scripts) => {
    for (const script of scripts) {
      const filename = path.join(root, 'src/web', script);
      vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    }
  };
  context.postMessage = (message) => messages.push(message);

  const workerPath = path.join(root, 'src/web/large-markdown-worker.js');
  vm.runInContext(fs.readFileSync(workerPath, 'utf8'), context, { filename: workerPath });

  const marker = 'BLOB_SOURCE_REACHED_THE_MARKDOWN_WORKER';
  const markdown = `# Blob worker message\n\n${marker}\n`;
  await context.onmessage({
    data: { type: 'start', source: new Blob([markdown]), options: { locale: 'en' } },
  });

  assert.equal(messages[0]?.type, 'batch', `expected a batch, received ${JSON.stringify(messages[0])}`);
  assert.equal(messages.at(-1)?.done, true, 'small Blob document should render in one completed batch');
  assert.ok(messages.map(({ html = '' }) => html).join('').includes(marker), 'rendered Blob content is present');
  assert.ok(!messages.some(({ type }) => type === 'error'), 'worker reports no Blob conversion error');
  console.log('Large Markdown worker accepts Blob start messages and renders their content.');
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
