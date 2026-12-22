'use strict';

// Test-only client for the local owner proof. Outstanding requests reject if
// the connection dies; a production transport needs a separately reviewed
// authentication, cancellation and reconnect protocol.
const net = require('node:net');
const { once } = require('node:events');

async function connectOwner(endpoint, secret) {
  const socket = net.createConnection(endpoint);
  await once(socket, 'connect');
  socket.setEncoding('utf8');
  let buffer = '';
  let nextId = 0;
  const pending = new Map();
  let closed = false;
  socket.on('data', text => {
    buffer += text;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      let response;
      try { response = JSON.parse(buffer.slice(0, end)); }
      catch { socket.destroy(); return; }
      buffer = buffer.slice(end + 1);
      const request = pending.get(response.id);
      if (!request) { socket.destroy(); return; }
      pending.delete(response.id);
      if (response.ok) request.resolve(response.value);
      else request.reject(new Error(response.error));
    }
  });
  const fail = error => {
    closed = true;
    for (const item of pending.values()) item.reject(error);
    pending.clear();
  };
  socket.on('error', fail);
  socket.on('close', () => fail(new Error('Document owner connection closed')));
  const request = (type, values = {}) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('Document owner connection closed'));
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.write(JSON.stringify({ id, type, ...values }) + '\n');
  });
  await request('authenticate', { secret });
  return { request, close: () => socket.destroy() };
}

module.exports = { connectOwner };
