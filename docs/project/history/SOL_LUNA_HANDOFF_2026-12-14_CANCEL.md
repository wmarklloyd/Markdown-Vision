# Sol to Luna handoff: cancellation regression

Date: 2026-12-14
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`
Branch/tag: `fix/large-document-search` / `v2.8.91` (draft release)

## Current state

The draft v2.8.91 includes the updated Arboryx font files and is not published. Its Linux lifecycle workflow failed at a combined paste/undo check, so commit `b397b26` made that check deterministic and retargeted the draft tag. GFM passed on that follow-up; the remaining platform workflows still need to finish. A separate localization workflow exposed a document-session leak when a user cancels the initial large-file render.

The working tree currently has one uncommitted app change in `src/web/app.js`. It makes `releaseDocumentStore(force)` bypass `keepStoreOnFailure` when forced, then calls `releaseDocumentStore(true)` from the render Cancel handler. This fixes the initial-open session leak, and the focused large-store cancellation assertion passes.

## Regression found in full UI harness

The generic Cancel button also cancels a Reader refresh after the user edited a store-backed document. In this path, the user must retain the store and unsaved draft. The full `node tools/run-renderer-ui-harness.cjs` passed localized UI and earlier large-document cases, then failed at:

`cancelled Reader refresh also keeps the editable draft`

The relevant acceptance cases are in `tools/renderer-ui-harness.cjs`:

- Around line 3722: cancelling the initial 256 MiB open must close the native file session, dispose the store, and leave an editable partial preview.
- Around lines 5747-5801: after editing a store-backed document, cancelling a Reader refresh must preserve `currentDocument.documentStore`, the dirty editor draft, and the ability to re-enter Edit and Save.

The failing refresh case deliberately blocks `store.readTextRange`, clicks Cancel, releases the read, and checks that the dirty draft remains available. This is user data preservation, not just a harness expectation.

## Requested next work

1. Scope forced disposal to cancellation of an initial open whose store is owned by that open. Do not dispose the store on a cancelled Reader refresh of the same dirty document.
2. Capture the relevant document identity/store and draft state before `showDocument()` replaces `currentDocument`, or pass an explicit cancellation policy into `renderLargeMarkdown()`. Avoid inferring ownership from `keepStoreOnFailure` alone: it is true for both paths.
3. Add/adjust a focused assertion for both cancellation cases, then run the full renderer UI harness. Preserve the initial-open guarantee that the native session closes exactly once and the preview remains usable.
4. Keep the fix uncommitted only until focused and full checks pass; then report the resulting commit hash and CI state so the release can be rebuilt and retargeted safely.

Useful existing API: `window.markdownVisionReader.hasUnsavedChanges()` in `src/web/editor-ui.js`. Any captured dirty-state predicate must be paired with matching document identity/store so a dirty draft from another document cannot affect this cancellation.

## Evidence / blocker to release

- `node --check src/web/app.js` and the focused renderer tests passed after the initial force-dispose patch.
- Full `node tools/run-renderer-ui-harness.cjs` failed at the cancelled Reader refresh draft-preservation assertion described above.
- Do not publish the draft until this regression is corrected, the full renderer harness passes, and the remaining platform workflows/assets are checked.

## Release completion checklist

The v2.8.91 draft currently contains the four Windows x64/ARM64 assets and one macOS universal DMG from `b397b26`; those are earlier than the current app changes. After the app and harness fixes are committed, rebuild and replace Windows and macOS packages, retarget the unpublished tag, and rerun localization, GFM, Ubuntu, Fedora, and macOS workflows. The Linux runs must pass the installed-app lifecycle and attach both architectures' packages.

Before publishing, verify all 13 platform assets, refresh `SHA256SUMS-2.8.91.txt` and `release-feed.json`, confirm the README links resolve to the attached checksum file, then publish the existing draft and verify its public asset list and digests. Earlier authorization to build and publish applies; keep the draft unpublished while any acceptance check or artifact is missing.

## Additional Linux CI finding

I inspected the failed Ubuntu x64 job artifact for commit `b397b26` (run `49489279459`, job `152351640048`, artifact `16856350550`). The exact failing stage is still `undoing the paste`; the clipboard evidence is:

| Capture | Clipboard contents |
| --- | --- |
| `clipboard.txt` | `Unsaved Linux test` |
| `clipboard-after-paste.txt` | `Unsaved Linux testUnsaved Linux test` |
| `clipboard-after-undo.txt` | `Unsaved Linux testUnsaved Linux test` |

This verifies that the CI lifecycle check does not observe the pasted duplicate being undone. Ubuntu x64 and ARM64 plus Fedora x64 and ARM64 all fail their installed-app lifecycle stage on this run; inspect their captured artifacts/logs to see whether the same clipboard state occurs. Keep the assertion: do not weaken or skip undo coverage. Inspect whether the Linux visual editor is receiving Ctrl+Z and whether `stepVisualHistory()` records the custom paste performed by the `paste` handler. The test copies the document after each action, so retain separate paste, undo, and redo evidence while adjusting either app behavior or focus choreography.

The current local patch addresses a likely cause: some clipboard implementations can mutate the `contenteditable` during `document.execCommand('insertText')` without dispatching `input`, so the visual source model and custom history were not updated. `MV_VISUAL_PASTE_HISTORY_ONLY=1` passes this no-input case. Before calling the Linux failure resolved, test the actual Linux lifecycle run and verify both source/counterpart synchronization and one-step undo/redo. The current fallback should also be reviewed for a `beforeinput`-without-`input` sequence; checking `visualInput` object identity may miss that case. Ensure the fallback updates toolbar and cursor state as well as the draft/history.

The oversized-fence timeout is now traced to test state: the full suite enters Edit mode for the store-recovery check and starts a Reader-only fence-render assertion without leaving Edit. The worker acknowledges its first chunk, but the renderer queues the acknowledgment while `largeMarkdownPaused` is true, so the next range read never starts. Keep that specific render test in Reader mode. Separately, opening a new store-backed document while Edit is already active must not leave the source editor blank or the load permanently paused. Verify the bounded editor hydrates, the initial render reaches completion (or a usable loading state is provided), Edit becomes usable, and returning to Reader resumes rendering. Resetting `sourceMaterialized` is needed for store hydration, but also verify the pause/resume policy because `setActive(true)`'s hydration early return does not itself unpause the worker.
