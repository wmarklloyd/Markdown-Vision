'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { attachIsolatedPrintHandlers } = require('../../src/electron/isolated-print.cjs');

app.disableHardwareAcceleration();

const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-print-integration-'));
const tempRoot = path.resolve(os.tmpdir()) + path.sep;
if (!path.resolve(fixtureRoot).startsWith(tempRoot)) throw new Error('The fixture escaped the system temp directory.');
const ownerHtml = path.join(fixtureRoot, 'owner.html');
const childHtml = path.join(fixtureRoot, 'print.html');
const preloadPath = path.resolve(__dirname, '../../src/electron/preload.cjs');
let canStartPrint = true;
fs.writeFileSync(ownerHtml, '<!doctype html><html><body>Print isolation owner</body></html>');
fs.writeFileSync(childHtml, `<!doctype html><html><body><script>
(() => {
  const charAt = (offset) => String.fromCharCode(33 + (offset * 37 % 90));
  window.markdownVisionReader = {
    async startIsolatedPrint() {
      try {
        if (!window.desktop?.isIsolatedPrintWindow) throw new Error('The isolation preload marker is missing.');
        const snapshot = await window.desktop.getIsolatedPrintSnapshot();
        if (snapshot.kind !== 'store') throw new Error('Expected the bounded store snapshot.');
        if (snapshot.name === 'activity.md') {
          for (let step = 1; step <= 4; step += 1) {
            await new Promise((resolve) => setTimeout(resolve, 400));
            window.desktop.reportIsolatedPrintProgress(0.1 + step * 0.01);
          }
          await window.desktop.finishIsolatedPrint('printed');
          return;
        }
        if (snapshot.name === 'staged-image.md') {
          const image = snapshot.stagedImages[0];
          const encoded = await window.desktop.readIsolatedPrintImageRange(
            snapshot.token, image.path, 0, image.size);
          if (atob(encoded).length !== image.size) throw new Error('The staged image range was truncated.');
          let rejectedOversizedRange = false;
          try {
            await window.desktop.readIsolatedPrintImageRange(snapshot.token, image.path, 0, 256 * 1024 + 1);
          } catch { rejectedOversizedRange = true; }
          if (!rejectedOversizedRange) throw new Error('An oversized image range was accepted.');
          await window.desktop.finishIsolatedPrint('printed');
          return;
        }
        if (snapshot.name === 'wait.md' || snapshot.name === 'crash.md' || snapshot.name === 'oom.md'
            || snapshot.name === 'hung-release.md' || snapshot.name === 'sync-throw.md') {
          window.desktop.reportIsolatedPrintProgress(0.1);
          await new Promise(() => {});
          return;
        }
        let total = 0;
        for (let start = 0; start < snapshot.length; start += 256 * 1024) {
          const end = Math.min(snapshot.length, start + 256 * 1024);
          const chunk = await window.desktop.readIsolatedPrintRange(snapshot.token, start, end, snapshot.revision);
          if (chunk.length !== end - start) throw new Error('A source range was truncated.');
          for (let offset = 0; offset < chunk.length; offset += 1) {
            if (chunk[offset] !== charAt(start + offset)) throw new Error('The isolated Print source changed.');
          }
          total += chunk.length;
          window.desktop.reportIsolatedPrintProgress(total / snapshot.length);
        }
        if (total !== snapshot.length) throw new Error('The source snapshot was incomplete.');
        await window.desktop.showIsolatedPrintWindow();
        await window.desktop.finishIsolatedPrint('printed');
      } catch (error) {
        try { await window.desktop.finishIsolatedPrint('failed', error.message); }
        catch { /* The host already closed the child. */ }
      }
    },
  };
})();
</script></body></html>`);

const sessions = attachIsolatedPrintHandlers({
  ipcMain,
  BrowserWindow,
  preloadPath,
  appHtml: childHtml,
  canStart: () => canStartPrint,
  inactivityTimeoutMs: 1_000,
  snapshotReleaseTimeoutMs: 100,
});

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(read, predicate, message, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (predicate(value)) return value;
    await sleep(25);
  }
  throw new Error(message);
}

app.whenReady().then(async () => {
  let owner;
  try {
    owner = new BrowserWindow({
      show: false,
      webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: false },
    });
    await owner.loadFile(ownerHtml);
    await owner.webContents.executeJavaScript(`(() => {
      const length = 1024 * 1024 + 73;
      const charAt = (offset) => String.fromCharCode(33 + (offset * 37 % 90));
      window.qaPrintState = { length, released: [], readRanges: [], progress: 0, requestName: 'normal.md',
        hangNextRelease: false, pendingReleaseResolvers: [], pendingSnapshotResolvers: [],
        delayedSnapshot: false, lateSnapshotReleased: false, imageRanges: [] };
      window.markdownVisionReader = {
        createIsolatedPrintSnapshot() {
          const snapshot = { kind: 'store', token: window.qaPrintState.delayedSnapshot
            ? 'qa-late-print-token' : 'qa-print-token', length, revision: 7,
            needsDocumentContext: false, name: window.qaPrintState.requestName,
            documentId: 'qa-document', imageBase: '' };
          snapshot.stagedImages = snapshot.name === 'staged-image.md'
            ? [{ path: 'assets/mv-1234.png', size: 5, type: 'image/png' }] : [];
          if (window.qaPrintState.delayedSnapshot) {
            window.qaPrintState.delayedSnapshot = false;
            return new Promise((resolve) => window.qaPrintState.pendingSnapshotResolvers.push(() => resolve(snapshot)));
          }
          return snapshot;
        },
        readIsolatedPrintRange(token, start, end, revision) {
          if (token !== 'qa-print-token' || revision !== 7) throw new Error('Invalid test Print snapshot.');
          window.qaPrintState.readRanges.push([start, end]);
          let result = '';
          for (let offset = start; offset < end; offset += 1) result += charAt(offset);
          return result;
        },
        readIsolatedPrintImageRange(token, imagePath, start, end) {
          if (token !== 'qa-print-token' || imagePath !== 'assets/mv-1234.png'
              || start < 0 || end > 5 || end <= start) throw new Error('Invalid staged image request.');
          window.qaPrintState.imageRanges.push([start, end]);
          return btoa(String.fromCharCode(...[137, 80, 78, 71, 0].slice(start, end)));
        },
        releaseIsolatedPrintSnapshot(token) {
          if (token === 'qa-late-print-token') window.qaPrintState.lateSnapshotReleased = true;
          if (window.qaPrintState.hangNextRelease) {
            window.qaPrintState.hangNextRelease = false;
            return new Promise((resolve) => window.qaPrintState.pendingReleaseResolvers.push(() => {
              window.qaPrintState.released.push(token);
              resolve(true);
            }));
          }
          window.qaPrintState.released.push(token);
          return true;
        },
      };
      window.desktop.onIsolatedPrintProgress((value) => { window.qaPrintState.progress = value; });
      window.startPrint = (name) => {
        window.qaPrintState.requestName = name;
        window.qaPrintState.printResult = null;
        window.qaPrintState.progress = 0;
        window.printTask = window.desktop.printInIsolatedWindow().then((result) => {
          window.qaPrintState.printResult = result;
          return result;
        });
      };
    })()`);

    const printChildren = [];
    app.on('browser-window-created', (_event, child) => printChildren.push(child));

    canStartPrint = false;
    const blockedOpen = await owner.webContents.executeJavaScript('window.desktop.printInIsolatedWindow()');
    assert.equal(blockedOpen.status, 'busy', 'Print does not start while the host reserves a document switch');
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), false);
    canStartPrint = true;

    await owner.webContents.executeJavaScript('window.startPrint("normal.md")');
    const printed = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null,
      'The isolated Print integration did not finish.');
    assert.equal(printed.status, 'printed');
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), false);
    const successfulState = await owner.webContents.executeJavaScript('window.qaPrintState');
    assert.ok(successfulState.readRanges.length >= 5, 'Print reads the source in bounded ranges');
    assert.ok(successfulState.readRanges.every(([start, end]) => end > start && end - start <= 256 * 1024));
    assert.equal(successfulState.readRanges[0][0], 0);
    assert.equal(successfulState.readRanges.at(-1)[1], successfulState.length);
    assert.deepEqual(successfulState.released, ['qa-print-token']);
    assert.equal(successfulState.progress, 1);

    await owner.webContents.executeJavaScript('window.startPrint("activity.md")');
    const active = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null,
      'Print with recurring progress exceeded its inactivity interval.', 10_000);
    assert.equal(active.status, 'printed', 'progress activity extends the long-print timeout');
    const afterActivity = await owner.webContents.executeJavaScript('window.qaPrintState');
    assert.deepEqual(afterActivity.released, ['qa-print-token', 'qa-print-token']);

    await owner.webContents.executeJavaScript('window.startPrint("staged-image.md")');
    const stagedImageResult = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null,
      'Isolated Print did not transfer its staged image.');
    assert.equal(stagedImageResult.status, 'printed');
    const stagedImageState = await owner.webContents.executeJavaScript('window.qaPrintState');
    assert.deepEqual(stagedImageState.imageRanges, [[0, 5]]);

    await owner.webContents.executeJavaScript('window.startPrint("wait.md")');
    await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.progress'),
      (value) => value >= 0.1,
      'The cancel scenario did not reach Print preparation.');
    const duplicate = await owner.webContents.executeJavaScript('window.desktop.printInIsolatedWindow()');
    assert.equal(duplicate.status, 'busy', 'only one Print worker runs per source window');
    const cancelled = await owner.webContents.executeJavaScript('window.desktop.cancelIsolatedPrint()');
    assert.equal(cancelled, true);
    const cancelResult = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null,
      'Cancel did not release the isolated Print request.');
    assert.equal(cancelResult.status, 'cancelled');
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), false);
    const afterCancel = await owner.webContents.executeJavaScript('window.qaPrintState');
    assert.deepEqual(afterCancel.released, ['qa-print-token', 'qa-print-token', 'qa-print-token', 'qa-print-token']);
    assert.equal(owner.isDestroyed(), false, 'the source window remains alive after Print cancellation');

    await owner.webContents.executeJavaScript(`(() => {
      window.qaPrintState.delayedSnapshot = true;
      window.startPrint('late-snapshot.md');
    })()`);
    await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.pendingSnapshotResolvers.length'),
      (value) => value === 1,
      'The delayed snapshot request did not reach the owner.');
    assert.equal(await owner.webContents.executeJavaScript('window.desktop.cancelIsolatedPrint()'), true);
    const lateCancelled = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null,
      'Cancel did not settle while snapshot acquisition was pending.', 5_000);
    assert.equal(lateCancelled.status, 'cancelled');
    await owner.webContents.executeJavaScript('window.qaPrintState.pendingSnapshotResolvers.shift()()');
    await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.lateSnapshotReleased'),
      Boolean,
      'A snapshot returned after cancellation remained pinned.');
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), false,
      'the owner reservation clears after late snapshot release');

    await owner.webContents.executeJavaScript('window.startPrint("crash.md")');
    await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.progress'),
      (value) => value >= 0.1,
      'The renderer-crash scenario did not reach Print preparation.');
    const crashedChild = printChildren.at(-1);
    assert.ok(crashedChild && !crashedChild.isDestroyed(), 'the isolated Print child is alive before the injected crash');
    crashedChild.webContents.forcefullyCrashRenderer();
    const failed = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null,
      'A crashed Print renderer did not resolve its owner request.');
    assert.equal(failed.status, 'failed');
    assert.equal(owner.isDestroyed(), false, 'a crashed Print child leaves the source window alive');
    const afterFailure = await owner.webContents.executeJavaScript('window.qaPrintState');
    assert.deepEqual(afterFailure.released,
      ['qa-print-token', 'qa-print-token', 'qa-print-token', 'qa-print-token',
        'qa-late-print-token', 'qa-print-token']);
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), false);

    await owner.webContents.executeJavaScript('window.startPrint("oom.md")');
    await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.progress'),
      (value) => value >= 0.1,
      'The simulated OOM scenario did not reach Print preparation.');
    const oomChild = printChildren.at(-1);
    assert.ok(oomChild && !oomChild.isDestroyed(), 'the isolated child is alive before the simulated OOM event');
    oomChild.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: -1 });
    const oomResult = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null,
      'A simulated OOM event did not resolve its owner request.');
    assert.equal(oomResult.status, 'failed');
    assert.equal(oomResult.errorCode, 'print_renderer_oom');
    assert.equal(oomResult.message, undefined, 'failure details cross IPC as stable codes, not untranslated English');
    assert.equal(owner.isDestroyed(), false, 'a simulated child OOM leaves the source window alive');
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), false, 'a simulated child OOM releases the reservation');
    const afterOom = await owner.webContents.executeJavaScript('window.qaPrintState');
    assert.deepEqual(afterOom.released,
      ['qa-print-token', 'qa-print-token', 'qa-print-token', 'qa-print-token',
        'qa-late-print-token', 'qa-print-token', 'qa-print-token'],
      'a simulated OOM releases the pinned source snapshot');
    assert.equal(await owner.webContents.executeJavaScript('1 + 1'), 2,
      'the owner renderer remains responsive after the simulated OOM');

    await owner.webContents.executeJavaScript(`(() => {
      window.qaPrintState.hangNextRelease = true;
      window.startPrint('hung-release.md');
    })()`);
    await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.progress'),
      (value) => value >= 0.1,
      'The hung-release scenario did not reach Print preparation.');
    const hangReleaseStartedAt = Date.now();
    assert.equal(await owner.webContents.executeJavaScript('window.desktop.cancelIsolatedPrint()'), true);
    const hungReleaseResult = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null,
      'A hung snapshot-release acknowledgement stranded the Print result.', 5_000);
    assert.equal(hungReleaseResult.status, 'cancelled');
    assert.ok(Date.now() - hangReleaseStartedAt >= 75,
      'the result settles through the configured snapshot-release timeout');
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), false,
      'the timed-out release clears the source reservation');
    const timedOutChild = printChildren.at(-1);
    await waitFor(() => Promise.resolve(timedOutChild?.isDestroyed()), Boolean,
      'The isolated child was not destroyed after its owner release timed out.');
    const pendingReleaseCount = await owner.webContents.executeJavaScript(
      'window.qaPrintState.pendingReleaseResolvers.length');
    assert.equal(pendingReleaseCount, 1, 'the injected owner release evaluation remains pending');

    await owner.webContents.executeJavaScript('window.startPrint("wait.md")');
    await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.progress'),
      (value) => value >= 0.1,
      'A subsequent Print did not become active after release timeout.');
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), true,
      'the new Print owns the reservation while the old release remains unresolved');
    await owner.webContents.executeJavaScript(
      'window.qaPrintState.pendingReleaseResolvers.shift()()');
    await sleep(150);
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), true,
      'the late old release cannot clear a newer Print reservation');
    assert.equal(await owner.webContents.executeJavaScript('window.desktop.cancelIsolatedPrint()'), true);
    const subsequentCancel = await waitFor(
      () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
      (value) => value !== null && value.status === 'cancelled',
      'The subsequent Print did not cancel cleanly.');
    assert.equal(subsequentCancel.status, 'cancelled');
    assert.equal(sessions.isOwnerBusy(owner.webContents.id), false);
    assert.equal(await owner.webContents.executeJavaScript('1 + 1'), 2,
      'the owner remains responsive after late release and subsequent cancellation');

    const evaluateOwner = owner.webContents.executeJavaScript.bind(owner.webContents);
    owner.webContents.executeJavaScript = (source, ...args) => {
      if (String(source).includes('releaseIsolatedPrintSnapshot')) {
        throw new Error('Injected synchronous owner teardown failure.');
      }
      return evaluateOwner(source, ...args);
    };
    try {
      await owner.webContents.executeJavaScript('window.startPrint("sync-throw.md")');
      await waitFor(
        () => owner.webContents.executeJavaScript('window.qaPrintState.progress'),
        (value) => value >= 0.1,
        'The synchronous-release-throw scenario did not reach Print preparation.');
      assert.equal(await owner.webContents.executeJavaScript('window.desktop.cancelIsolatedPrint()'), true);
      const syncThrowResult = await waitFor(
        () => owner.webContents.executeJavaScript('window.qaPrintState.printResult'),
        (value) => value !== null,
        'A synchronous release throw stranded the Print result.', 5_000);
      assert.equal(syncThrowResult.status, 'cancelled');
      assert.equal(sessions.isOwnerBusy(owner.webContents.id), false,
        'a synchronous release throw still clears the reservation');
      const syncThrowChild = printChildren.at(-1);
      await waitFor(() => Promise.resolve(syncThrowChild?.isDestroyed()), Boolean,
        'A synchronous release throw left the isolated child alive.');
    } finally {
      owner.webContents.executeJavaScript = evaluateOwner;
    }
    assert.equal(await owner.webContents.executeJavaScript('1 + 1'), 2,
      'the owner remains responsive after synchronous release failure');
    process.stdout.write(`Isolated Print IPC integration passed: ${successfulState.length} source units, ${successfulState.readRanges.length} bounded reads, cancellation, crash, simulated OOM, and stalled/late/synchronous snapshot-release cleanup.\n`);
  } catch (error) {
    process.stderr.write(`${error.stack || error}\n`);
    process.exitCode = 1;
  } finally {
    if (owner && !owner.isDestroyed()) owner.destroy();
    app.quit();
    const resolvedFixture = path.resolve(fixtureRoot);
    if (!resolvedFixture.startsWith(tempRoot)) throw new Error('Refusing to remove a path outside the system temp directory.');
    fs.rmSync(resolvedFixture, { recursive: true, force: true });
  }
});
