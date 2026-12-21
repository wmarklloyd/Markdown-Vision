# Test run handoff

You run the tests and report what happened. Another session diagnoses and fixes. You do not need to understand the code.

## Where

Work in `C:\Users\Mark\MarkdownVision\large-document-search` (branch `fix/large-document-search`). It is a git worktree; do not go up to the original repository. Start every command in that folder.

## Commands

Run them in this order, one at a time. Each prints only its outcome; full logs are in `dist/qa-logs`.

1. Unit suites, about a minute:

   ```powershell
   node tools/qa/run-tests.cjs suites
   ```

2. Full UI check, about 6 minutes. It has timing checks, so run nothing else on the PC beside it:

   ```powershell
   node tools/qa/run-tests.cjs ui
   ```

3. Windows app checks on the latest build. The screen must be unlocked and stay unlocked, and nothing else may run beside them:

   ```powershell
   node tools/qa/run-tests.cjs app visual-after-edits
   ```

   This runs `200kb`, `200kb-footnotes`, `100mb`, `100mb-footnotes`, `1gb` and `1gb-footnotes`, in that order. To run only some, add their names to the end. The app's window opens and drives itself; nobody should touch it.

If the request names another build, use that folder name from `dist` instead. If it asks for a new build, run this first, with today's date and a letter no folder in `dist` has yet:

```powershell
cmd /c "native-cpp\build.bat test-build-YYYY-MM-DDa x64 isolated-test"
```

Run steps 2 and 3 in the background and wait for the notice that they ended. Do not check on them in between: that work can spoil the timings. A 1 GB check can take up to 40 minutes.

4. GitHub's checks, only when asked. Put the pushed commit in place of `COMMIT`:

   ```powershell
   (Invoke-RestMethod -UserAgent generic-client "https://api.github.com/repos/wmarklloyd/Markdown-Vision/commits/COMMIT/check-runs?per_page=100").check_runs | Sort-Object name | Format-Table name, status, conclusion, id -AutoSize
   ```

   `success` is a pass, `skipped` is expected, `failure` is a failure: report its name and id. If some are not `completed`, say which and stop; look again when the user asks. They take 30 to 60 minutes. Do not push, start or rerun anything on GitHub.

## What counts as a pass

- Exit code 0 is a pass, 1 is a failure, 2 means the test could not run. A run that could not run is neither a pass nor a failure.
- `CANNOT RUN: the screen is locked` — stop, and ask the user to unlock the screen. Then run only the checks it lists as not run.
- `CANNOT RUN: … is still running` — another test run is active. Wait for it to end; do not stop it.
- If a check fails, run that one check a second time. Report both results. Do not report a check that failed once as passed.

The limits are built into the checks. For reference:

| | Up to 100 MB | 1 GB |
| --- | --- | --- |
| Opens in | 15 s | no limit |
| First content | 1 s | 2 s |
| Typing, 95th percentile | 50 ms | no limit |
| Find | 10 s | no limit |
| Peak memory | 1,536 MiB | 4,096 MiB, reported only |

## Do not

- Edit, commit, push, stash or delete anything in the project. That includes a test that looks wrong, and its limits.
- Stop any program you did not start. Outlook's `msedgewebview2` and an unrelated `electron.exe` are not part of the tests.
- Download or install anything.
- Work out why something failed. Copy the failure and stop there.

## Report

Reply with this, and nothing from the logs beyond the failure lines:

1. The commit (`git log --oneline -1`) and the build that was tested.
2. One table: each check, then passed, failed or not run, then the figures line for the app checks.
3. For each failure: the lines the command printed, word for word, the log's path, and whether the second run failed the same way.
4. What was not run, and why.

## Not covered here

macOS and Linux are tested by GitHub's checks after a push, not on this PC. Diagnosing a failure is for the other session: a check that fails here has more than once been a fault in the app, not in the test.
