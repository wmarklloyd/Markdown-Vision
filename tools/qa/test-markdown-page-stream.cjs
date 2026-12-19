'use strict';

const assert = require('node:assert/strict');

// Text goes to a worker as bytes given to it outright, and arrives exactly.
function sourceTravelsAsFreedBytes() {
  const { postSource, takeSource } = require('../../src/web/markdown-page-stream.js');
  const deliver = (message) => {
    let received;
    postSource({ postMessage: (data, transfer) => { received = structuredClone(data, { transfer }); } }, message);
    return received;
  };
  for (const source of ['', 'plain\n', 'caf\u00e9 \u{1F600}\n', '\uFEFFa mark at the start', 'x\uFEFFy\0z']) {
    const received = deliver({ type: 'stream-chunk', id: 4, source });
    assert.equal('source' in received, false, 'no string is left in the message');
    const { sourceBytes } = received;
    assert.deepEqual(takeSource(received), { type: 'stream-chunk', id: 4, source });
    assert.equal(sourceBytes.buffer.detached, true, 'the bytes are freed once read');
  }
  // Half a surrogate pair cannot be written as bytes.
  for (const source of ['\uD83D', 'a\uDE00b']) {
    const received = deliver({ type: 'stream-chunk', id: 5, source });
    assert.equal(takeSource(received).source, source);
  }
  assert.deepEqual(takeSource({ type: 'stream-finish' }), { type: 'stream-finish' });
}

sourceTravelsAsFreedBytes();
console.log('Worker transport tests passed.');
