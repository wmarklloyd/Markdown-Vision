#!/usr/bin/env bash
# Runs native-cpp-large-document.cjs against the built macOS or Linux app, on
# Linux in a virtual desktop of its own.
set -eu
driver=(node tools/qa/native-cpp-large-document.cjs --host tauri --exe native-tauri/target/release/markdown-vision "$@")
if [ "$(uname)" = Linux ]; then
  exec xvfb-run -a -s '-screen 0 1400x1000x24' dbus-run-session -- "${driver[@]}"
fi
exec "${driver[@]}"
