#!/usr/bin/env bash
# Runs a command in CI. If it fails, publishes the errors from its output as
# annotations, which are readable without log access.
#   bash tools/qa/run-annotated.sh "<title>" <command> [argument...]
set -u
title=$1; shift
log=$(mktemp)
"$@" 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
if [ "$code" -ne 0 ]; then
  escape() { sed 's/\x1b\[[0-9;]*m//g; s/%/%25/g' | awk '{ printf "%s%%0A", $0 }' | cut -c1-3800; }
  errors=$(grep -n -E '^(error(\[|:)|failures:)|panicked at' "$log" | grep -v 'could not compile' | cut -d: -f1 | head -n 9)
  for line in $errors; do
    echo "::error title=$title::$(tail -n "+$line" "$log" | head -n 22 | escape)"
  done
  [ -n "$errors" ] || echo "::error title=$title (exit $code)::$(tail -n 30 "$log" | escape)"
fi
exit "$code"
