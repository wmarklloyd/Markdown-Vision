'use strict';

function attachRendererFailureHandling({ webContents, window, dialog, closeSession, reopenWindow,
  hasRecoverableSession = () => false, appTitle = 'Markdown Vision' }) {
  let sessionClosed = false;
  let recoveryPromptShown = false;
  const closeSessionOnce = () => {
    if (sessionClosed) return;
    sessionClosed = true;
    void Promise.resolve().then(closeSession).catch(() => {});
  };
  const destroyWindow = () => {
    if (!window.isDestroyed()) window.destroy();
  };

  webContents.once('destroyed', closeSessionOnce);
  webContents.on('render-process-gone', (_event, details = {}) => {
    const unexpectedExit = ['oom', 'crashed', 'abnormal-exit', 'killed', 'launch-failed', 'integrity-failure'].includes(details.reason);
    const recoverable = unexpectedExit && hasRecoverableSession();
    if (!recoverable) closeSessionOnce();
    if (!unexpectedExit || recoveryPromptShown || window.isDestroyed()) return;
    recoveryPromptShown = true;

    let recoveryPrompt;
    try {
      recoveryPrompt = dialog.showMessageBox(window, {
        type: 'error',
        title: appTitle,
        message: details.reason === 'oom'
          ? 'Markdown Vision ran out of memory while displaying this document.'
          : 'Markdown Vision stopped displaying this document unexpectedly.',
        detail: recoverable ? 'An acknowledged draft is available to reopen. Recent edits that had not finished may be missing.' : details.reason === 'oom'
          ? 'Your file remains on disk. Any edits that were not saved before the crash may be lost. Reopen Markdown Vision without this document, then try again after closing other apps or opening a smaller file.'
          : 'Any edits that were not saved before the crash may be lost. Reopen Markdown Vision without this document to continue.',
        buttons: ['Reopen Markdown Vision', 'Close'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
    } catch {
      destroyWindow();
      return;
    }

    Promise.resolve(recoveryPrompt).then(({ response } = {}) => {
      if (window.isDestroyed()) return;
      if (response === 0 && reopenWindow(recoverable) === true) {
        recoveryPromptShown = false;
        return;
      }
      destroyWindow();
    }).catch(destroyWindow);
  });
}

module.exports = { attachRendererFailureHandling };
