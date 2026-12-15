'use strict';

function attachRendererFailureHandling({ webContents, window, dialog, closeSession, reopenWindow, appTitle = 'Markdown Vision' }) {
  let sessionClosed = false;
  let recoveryPromptShown = false;
  const closeSessionOnce = () => {
    if (sessionClosed) return;
    sessionClosed = true;
    void Promise.resolve(closeSession()).catch(() => {});
  };
  const destroyWindow = () => {
    if (!window.isDestroyed()) window.destroy();
  };

  webContents.once('destroyed', closeSessionOnce);
  webContents.on('render-process-gone', (_event, details = {}) => {
    closeSessionOnce();
    if (details.reason !== 'oom' || recoveryPromptShown || window.isDestroyed()) return;
    recoveryPromptShown = true;

    let recoveryPrompt;
    try {
      recoveryPrompt = dialog.showMessageBox(window, {
        type: 'error',
        title: appTitle,
        message: 'Markdown Vision ran out of memory while displaying this document.',
        detail: 'Your file remains on disk. Any edits that were not saved before the crash may be lost. Reopen Markdown Vision without this document, then try again after closing other apps or opening a smaller file.',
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
      if (response === 0) reopenWindow();
      destroyWindow();
    }).catch(destroyWindow);
  });
}

module.exports = { attachRendererFailureHandling };
