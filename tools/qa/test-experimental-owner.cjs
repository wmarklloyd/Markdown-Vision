'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { openSession } = require('./experimental-durable-session.cjs');

async function connect(endpoint, secret) {
  const socket = net.createConnection(endpoint);
  await once(socket, 'connect');
  socket.setEncoding('utf8');
  let buffer = '';
  let sequence = 0;
  const pending = new Map();
  socket.on('data', text => {
    buffer += text;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const response = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      const waiter = pending.get(response.id);
      pending.delete(response.id);
      if (response.ok) waiter.resolve(response.value);
      else waiter.reject(new Error(response.error));
    }
  });
  const request = (type, values = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.write(JSON.stringify({ id, type, ...values }) + '\n');
  });
  await request('authenticate', { secret });
  return { socket, request };
}

async function rendererChild(endpoint, secret) {
  const client = await connect(endpoint, secret);
  const result = await client.request('edit', { start: 0, end: 0, text: 'unsaved ', baseRevision: 0 });
  process.send({ result });
  setInterval(() => {}, 1000);
}

async function test() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-owner-proof-'));
  const name = `mv-owner-${randomUUID()}`;
  const endpoint = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(dir, 'owner.sock');
  const secret = randomUUID();
  const source = path.join(dir, 'source.md');
  const journal = path.join(dir, 'journal');
  let owner;
  let renderer;
  try {
    await fs.writeFile(source, 'original\n');
    owner = fork(path.join(__dirname, 'experimental-session-owner.cjs'), [], {
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      env: { ...process.env, MV_OWNER_PROOF: JSON.stringify({ endpoint, secret, source, journal }) },
    });
    const ownerExit = once(owner, 'exit');
    const [ready] = await once(owner, 'message');
    assert.equal(ready.state, 'ready');
    renderer = fork(__filename, ['renderer', endpoint, secret], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const rendererExit = once(renderer, 'exit');
    const [ack] = await once(renderer, 'message');
    assert.equal(ack.result.revision, 1);
    renderer.kill();
    await rendererExit;
    renderer = null;
    await fs.writeFile(source, 'changed externally');
    const replacement = await connect(endpoint, secret);
    assert.deepEqual(await replacement.request('status'), { revision: 1, length: 17 });
    assert.equal((await replacement.request('read', { start: 0, end: 17 })).text, 'unsaved original\n');
    await assert.rejects(replacement.request('edit', { start: 0, end: 0, text: 'bad', baseRevision: 0 }), /changed/);
    assert.equal((await replacement.request('edit', { start: 0, end: 0, text: 'new ', baseRevision: 1 })).revision, 2);
    const chunk = 'ab😀'.repeat(8192);
    const total = chunk.length * 32;
    await replacement.request('begin-edit', { start: 21, end: 21, textLength: total, baseRevision: 2 });
    for (let index = 0; index < 32; index++) {
      assert.equal((await replacement.request('edit-chunk', { text: chunk })).acceptedChars, chunk.length);
    }
    const streamed = await replacement.request('finish-edit');
    assert.equal(streamed.revision, 3, 'a multi-chunk edit creates one revision');
    assert.equal(streamed.length, 21 + total);
    assert.equal((await replacement.request('read', { start: streamed.length - 8, end: streamed.length })).text, 'ab😀ab😀');
    await replacement.request('begin-edit', { start: 0, end: 0, textLength: 100, baseRevision: 3 });
    await replacement.request('edit-chunk', { text: 'cancel me' });
    assert.equal((await replacement.request('abort-edit')).cancelled, true);
    assert.equal((await replacement.request('status')).revision, 3, 'cancelled chunks publish no revision');
    await replacement.request('begin-edit', { start: 0, end: 0, textLength: 100, baseRevision: 3 });
    const waiting = await connect(endpoint, secret);
    await waiting.request('begin-edit', { start: 0, end: 0, textLength: 100, baseRevision: 3 });
    const blockedChunk = assert.rejects(waiting.request('edit-chunk', { text: 'waiting' }), /cancelled/);
    assert.equal((await waiting.request('abort-edit')).cancelled, true,
      'a waiting transaction can be cancelled without waiting for the active editor');
    await blockedChunk;
    await replacement.request('abort-edit');
    waiting.socket.destroy();
    await replacement.request('begin-edit', { start: 0, end: 0, textLength: 100, baseRevision: 3 });
    await replacement.request('edit-chunk', { text: 'unfinished' });
    replacement.socket.destroy();
    const final = await connect(endpoint, secret);
    const afterDisconnect = await final.request('edit', { start: 0, end: 0, text: 'continued ', baseRevision: 3 });
    assert.equal(afterDisconnect.revision, 4, 'disconnect cancels the unfinished transaction without blocking later edits');
    const window = await final.request('editor-open', { offset: 0 });
    assert.equal(window.revision, 4);
    assert.equal((await final.request('editor-input', { text: 'Q' + window.text })).revision, 5);
    assert.equal((await final.request('editor-undo')).revision, 4);
    final.socket.destroy();
    const reconnected = await connect(endpoint, secret);
    const editorState = await reconnected.request('editor-state');
    assert.equal(editorState.revision, 4);
    assert.equal(editorState.canRedo, true, 'the owner keeps the editor history after its client disconnects');
    assert.equal((await reconnected.request('editor-redo')).revision, 5);
    assert.equal((await reconnected.request('editor-undo')).revision, 4);
    await reconnected.request('stop');
    await ownerExit;
    owner = null;
    const recovered = await openSession(source, journal);
    assert.equal(recovered.store.revision, 4);
    assert.equal(await recovered.store.readTextRange(recovered.store.length - 8, recovered.store.length), 'ab😀ab😀');
    await recovered.close();
    console.log('Experimental document owner retained acknowledged edits after a renderer client was terminated.');
  } finally {
    renderer?.kill();
    owner?.kill();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[2] === 'renderer') {
  rendererChild(process.argv[3], process.argv[4]).catch(error => { console.error(error); process.exitCode = 1; });
} else test().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
