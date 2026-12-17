'use strict';

const path = require('node:path');
const { fork } = require('node:child_process');

function startDocumentOwner({ onProgress, onPage, onFailure, execPath = process.execPath } = {}) {
  const child = fork(path.join(__dirname, 'document-owner.cjs'), [], {
    execPath,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    windowsHide: true,
  });
  const pending = new Map();
  const exited = new Promise(resolve => {
    child.once('exit', resolve);
    child.once('error', error => { if (!child.pid) resolve(error); });
  });
  let nextId = 0;
  let failure = null;
  let failureReported = false;

  function fail(error) {
    if (failure) return;
    failure = error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }
  function reportFailure() {
    if (failureReported) return;
    failureReported = true;
    try { onFailure?.(failure); } catch {}
  }
  child.on('error', error => {
    fail(error);
    // Do not reopen the same journal while a failed child may still own it.
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    else reportFailure();
  });
  child.on('exit', (code, signal) => {
    fail(new Error(`Document owner stopped (${signal || code})`));
    reportFailure();
  });
  child.on('message', message => {
    if (message?.type === 'progress') {
      try { onProgress?.(message.progress); } catch {}
      return;
    }
    if (message?.type === 'page') {
      try { onPage?.(message.page); } catch {}
      return;
    }
    const request = pending.get(message?.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.ok) request.resolve(message.value);
    else request.reject(new Error(message.error || 'Document owner request failed'));
  });

  function request(type, values = {}) {
    if (failure || !child.connected) return Promise.reject(failure || new Error('Document owner is unavailable'));
    if (pending.size >= 32) return Promise.reject(new Error('Too many outstanding document requests'));
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.send({ ...values, id, type }, error => {
        if (!error) return;
        pending.delete(id);
        reject(error);
      });
    });
  }

  return {
    request,
    isAvailable() { return !failure && child.connected; },
    waitForExit() { return exited; },
    terminate() { return child.kill(); },
    async close({ reclaimUnused = false, committedSave = null } = {}) {
      try { if (child.connected && !failure) await request('close', { reclaimUnused, committedSave }); }
      finally {
        child.ref();
        if (child.connected) child.disconnect();
        await exited;
      }
    },
  };
}

module.exports = { startDocumentOwner };
