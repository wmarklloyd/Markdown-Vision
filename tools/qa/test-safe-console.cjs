'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { installSafeConsole } = require('../safe-console.cjs');

const stdout = new EventEmitter();
const stderr = new EventEmitter();
const outputProcess = { stdout, stderr };
const logs = [];
let failNextWrite = null;
const outputConsole = {
  log: (...values) => {
    if (failNextWrite) {
      const error = failNextWrite;
      failNextWrite = null;
      throw error;
    }
    logs.push(values);
  },
  error: (...values) => logs.push(values),
};
const safeLog = installSafeConsole(outputProcess, outputConsole);

const brokenPipe = Object.assign(new Error('broken pipe'), { code: 'EPIPE' });
failNextWrite = brokenPipe;
assert.doesNotThrow(() => safeLog('log', 'progress'));
assert.doesNotThrow(() => stdout.emit('error', brokenPipe));
assert.doesNotThrow(() => stderr.emit('error', brokenPipe));
safeLog('log', 'after closed pipe');
assert.equal(logs.length, 1, 'later harness output can be dropped after EPIPE');

const unexpected = Object.assign(new Error('disk failure'), { code: 'EIO' });
failNextWrite = unexpected;
assert.throws(() => safeLog('log', 'unexpected error'), (error) => error === unexpected,
  'errors other than a closed pipe still fail the harness');
assert.throws(() => stdout.emit('error', unexpected), (error) => error === unexpected,
  'stream errors other than EPIPE still fail the harness');

process.stdout.write('Harness console safely ignores closed output pipes.\n');
