'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { attachRendererFailureHandling } = require('../../src/electron/renderer-failure.cjs');

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

async function exercise(reason, response = 0) {
  const webContents = new EventEmitter();
  const state = { closeCalls: 0, dialogs: [], reopened: 0, destroyed: 0, isDestroyed: false };
  const window = {
    isDestroyed: () => state.isDestroyed,
    destroy: () => { state.destroyed += 1; state.isDestroyed = true; },
  };
  const dialog = { showMessageBox: async (_window, options) => { state.dialogs.push(options); return { response }; } };
  attachRendererFailureHandling({
    webContents, window, dialog,
    closeSession: async () => { state.closeCalls += 1; },
    reopenWindow: () => { state.reopened += 1; },
  });
  webContents.emit('render-process-gone', {}, { reason });
  await flush();
  return state;
}

(async () => {
  const recovered = await exercise('oom', 0);
  assert.equal(recovered.closeCalls, 1, 'OOM closes the native read session');
  assert.equal(recovered.dialogs.length, 1, 'OOM shows one recovery prompt');
  assert.match(recovered.dialogs[0].message, /out of memory/i);
  assert.match(recovered.dialogs[0].detail, /not saved/i);
  assert.equal(recovered.reopened, 1, 'Reopen starts a fresh window without the failed document');
  assert.equal(recovered.destroyed, 1, 'The crashed window is removed after the user chooses recovery');

  const closed = await exercise('oom', 1);
  assert.equal(closed.reopened, 0, 'Close does not reopen Markdown Vision');
  assert.equal(closed.destroyed, 1, 'Close removes the crashed window');

  const ordinaryCrash = await exercise('crashed', 0);
  assert.equal(ordinaryCrash.closeCalls, 1, 'Any renderer exit closes its native read session');
  assert.equal(ordinaryCrash.dialogs.length, 1, 'A crash offers recovery even when Electron does not classify it as OOM');
  assert.doesNotMatch(ordinaryCrash.dialogs[0].message, /out of memory/i, 'An unknown crash is not misdiagnosed as OOM');
  assert.equal(ordinaryCrash.reopened, 1);
  assert.equal(ordinaryCrash.destroyed, 1);
  for (const reason of ['abnormal-exit', 'killed', 'launch-failed', 'integrity-failure']) {
    const exited = await exercise(reason, 1);
    assert.equal(exited.dialogs.length, 1, `${reason} offers recovery`);
    assert.equal(exited.destroyed, 1);
  }
  const clean = await exercise('clean-exit');
  assert.equal(clean.dialogs.length, 0, 'An orderly renderer exit does not show a crash prompt');

  const contents = new EventEmitter();
  let prompts = 0, closes = 0;
  attachRendererFailureHandling({ webContents: contents,
    window: { isDestroyed: () => false, destroy() {} },
    dialog: { showMessageBox() { prompts++; return Promise.resolve({ response: 1 }); } },
    closeSession() { closes++; throw new Error('injected close failure'); }, reopenWindow() {},
  });
  contents.emit('render-process-gone', {}, { reason: 'crashed' });
  contents.emit('render-process-gone', {}, { reason: 'oom' });
  contents.emit('destroyed');
  await flush();
  assert.equal(closes, 1, 'Cleanup runs once even when its callback throws synchronously');
  assert.equal(prompts, 1, 'Repeated exit notifications show one recovery prompt');

  process.stdout.write('Electron renderer failure recovery checks passed.\n');
})().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
