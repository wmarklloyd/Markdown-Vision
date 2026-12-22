'use strict';

// Local owner-process proof. This protocol is intentionally not wired into the
// app: authentication, resource limits, reconnect, and lifecycle need production
// design. A disconnected client must not dispose the authoritative session.
const net = require('node:net');
const { openSession } = require('../../src/electron/durable-document-session.cjs');
const { createOwnedSourceEditor } = require('./experimental-owned-source-editor.cjs');
const MAX_LINE = 512 * 1024;

// One outstanding chunk per client. The journal consumes chunks directly;
// acknowledgement provides backpressure rather than accumulating a paste.
class ChunkChannel {
  constructor() { this.item = null; this.waiter = null; this.ended = false; this.error = null; }
  [Symbol.asyncIterator]() { return this; }
  next() {
    if (this.error) return Promise.reject(this.error);
    if (this.item) {
      const item = this.item;
      this.item = null;
      item.resolve();
      return Promise.resolve({ value: item.text, done: false });
    }
    if (this.ended) return Promise.resolve({ done: true });
    return new Promise((resolve, reject) => { this.waiter = { resolve, reject }; });
  }
  push(text) {
    if (this.error) return Promise.reject(this.error);
    if (this.ended || this.item) return Promise.reject(new Error('The edit stream is unavailable'));
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      waiter.resolve({ value: text, done: false });
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => { this.item = { text, resolve, reject }; });
  }
  finish() {
    this.ended = true;
    if (this.waiter) { this.waiter.resolve({ done: true }); this.waiter = null; }
  }
  fail(error) {
    if (this.error) return;
    this.error = error;
    if (this.waiter) { this.waiter.reject(error); this.waiter = null; }
    if (this.item) { this.item.reject(error); this.item = null; }
  }
}

async function main() {
  const { endpoint, secret, source, journal } = JSON.parse(process.env.MV_OWNER_PROOF);
  const session = await openSession(source, journal, { create: true });
  const editor = createOwnedSourceEditor(session, { windowChars: 1024 });
  const server = net.createServer(socket => {
    let buffered = '';
    let authenticated = false;
    let work = Promise.resolve();
    let transaction = null;
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('close', () => transaction?.channel.fail(new Error('The editing client disconnected')));
    socket.on('data', text => {
      buffered += text;
      if (buffered.length > MAX_LINE) return socket.destroy();
      let newline;
      while ((newline = buffered.indexOf('\n')) !== -1) {
        const raw = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        // Cancellation must not wait behind a chunk that is itself waiting
        // for the owner to become available.
        if (authenticated && transaction) {
          try {
            if (JSON.parse(raw)?.type === 'abort-edit') {
              transaction.channel.fail(new Error('The streamed edit was cancelled'));
            }
          } catch { /* The normal request handler reports malformed JSON. */ }
        }
        work = work.then(async () => {
          let request;
          try {
            request = JSON.parse(raw);
            if (!authenticated) {
              if (request.type !== 'authenticate' || request.secret !== secret) return socket.destroy();
              authenticated = true;
              socket.write(JSON.stringify({ id: request.id, ok: true }) + '\n');
              return;
            }
            let value;
            if (request.type === 'read') {
              if (!Number.isSafeInteger(request.start) || !Number.isSafeInteger(request.end)
                  || request.end - request.start > 64 * 1024) throw new RangeError('Invalid read range');
              value = { text: await session.store.readTextRange(request.start, request.end), revision: session.store.revision };
            } else if (request.type === 'edit') {
              if (typeof request.text !== 'string' || request.text.length > 64 * 1024) throw new RangeError('Invalid edit payload');
              value = await session.edit(request.start, request.end, request.text, request.baseRevision);
            } else if (request.type === 'begin-edit') {
              if (transaction) throw new Error('An edit stream is already in progress');
              const channel = new ChunkChannel();
              const edit = session.editChunks(request.start, request.end, channel, request.textLength, request.baseRevision);
              void edit.catch(error => channel.fail(error));
              transaction = { channel, edit };
              value = { started: true };
            } else if (request.type === 'edit-chunk') {
              if (!transaction || typeof request.text !== 'string' || request.text.length > 32 * 1024) {
                throw new RangeError('Invalid edit chunk');
              }
              await transaction.channel.push(request.text);
              value = { acceptedChars: request.text.length };
            } else if (request.type === 'finish-edit') {
              if (!transaction) throw new Error('No edit stream is in progress');
              const pending = transaction;
              pending.channel.finish();
              try { value = await pending.edit; } finally { transaction = null; }
            } else if (request.type === 'abort-edit') {
              if (!transaction) throw new Error('No edit stream is in progress');
              const pending = transaction;
              pending.channel.fail(new Error('The streamed edit was cancelled'));
              // The owner may be busy with another client. Cancellation is
              // acknowledged immediately; the queued edit will fail when it
              // reaches its channel and then roll back any journal bytes.
              void pending.edit.catch(() => {});
              transaction = null;
              value = { cancelled: true };
            } else if (request.type === 'status') {
              value = { revision: session.store.revision, length: session.store.length };
            } else if (request.type === 'editor-open') {
              value = await editor.open(request.offset);
            } else if (request.type === 'editor-input') {
              if (typeof request.text !== 'string' || request.text.length > 128 * 1024) throw new RangeError('Invalid editor input');
              value = await editor.applyInput(request.text, request.options);
            } else if (request.type === 'editor-state') {
              value = editor.state();
            } else if (request.type === 'editor-undo') {
              value = await editor.undo(request.offset);
            } else if (request.type === 'editor-redo') {
              value = await editor.redo(request.offset);
            } else if (request.type === 'save-recovery-copy') {
              value = await session.saveRecoveryCopy(request.destination);
            } else if (request.type === 'stop') {
              socket.write(JSON.stringify({ id: request.id, ok: true }) + '\n', () => {
                socket.end();
                server.close(() => { void session.close().then(() => process.exit(0)); });
              });
              return;
            } else throw new Error('Unknown session request');
            socket.write(JSON.stringify({ id: request.id, ok: true, value }) + '\n');
          } catch (error) {
            socket.write(JSON.stringify({ id: request?.id ?? null, ok: false, error: error.message }) + '\n');
          }
        }).catch(() => socket.destroy());
      }
    });
  });
  server.on('error', error => { console.error(error); process.exitCode = 1; });
  server.listen(endpoint, () => process.send?.({ state: 'ready', scratch: session.store.addText.filename }));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
