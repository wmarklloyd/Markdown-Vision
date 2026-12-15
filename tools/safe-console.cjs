'use strict';

function installSafeConsole(outputProcess = process, outputConsole = console) {
  const ignoreClosedOutput = (error) => {
    if (error?.code !== 'EPIPE') throw error;
  };
  outputProcess.stdout.on('error', ignoreClosedOutput);
  outputProcess.stderr.on('error', ignoreClosedOutput);
  return (method, ...values) => {
    try { outputConsole[method](...values); }
    catch (error) { ignoreClosedOutput(error); }
  };
}

module.exports = { installSafeConsole };
