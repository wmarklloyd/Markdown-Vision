'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const appHtml = path.resolve(__dirname, '../../src/web/index.html');

app.whenReady().then(async () => {
  let owner;
  let printWindow;
  try {
    owner = new BrowserWindow({
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false },
    });
    printWindow = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        partition: `markdown-vision-print-poc-${process.pid}-${Date.now()}`,
      },
    });
    await Promise.all([owner.loadFile(appHtml), printWindow.loadFile(appHtml)]);
    const ownerPid = owner.webContents.getOSProcessId();
    const printPid = printWindow.webContents.getOSProcessId();
    assert.ok(Number.isInteger(ownerPid) && ownerPid > 0, 'the owner renderer has an OS process ID');
    assert.ok(Number.isInteger(printPid) && printPid > 0, 'the print renderer has an OS process ID');
    assert.notEqual(printPid, ownerPid,
      'the isolated partition places Print in a different renderer process');
    process.stdout.write(`Electron isolated Print POC passed: owner PID ${ownerPid}, print PID ${printPid}.\n`);
  } catch (error) {
    process.stderr.write(`${error.stack || error}\n`);
    process.exitCode = 1;
  } finally {
    if (printWindow && !printWindow.isDestroyed()) printWindow.destroy();
    if (owner && !owner.isDestroyed()) owner.destroy();
    app.quit();
  }
});
