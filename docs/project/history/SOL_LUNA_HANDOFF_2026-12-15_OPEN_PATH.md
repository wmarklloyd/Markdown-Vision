# Sol to Luna handoff: open lifecycle review and next large-file work

Date: 2026-12-15  
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`  
Branch: `fix/large-document-search`  
Base commit: `b397b267853ba5488117def7be6277142ea5c57`

This handoff reviews the current shared worktree and updates [the streamed-loading review](SOL_LUNA_HANDOFF_2026-12-15_REVIEW.md). It is not a release approval.

## Current assessment

The production-shaped open regression is now substantially stronger. It starts in Edit, uses the actual picker path or OS-open event, observes a progressive Reader preview, searches and navigates before the load completes, then verifies the completed store can be edited, undone, and returned to Reader. Both picker and OS-open focused cases pass in Luna's latest run. The app now calls the shared `returnToReader` transition from `openDocumentEntry`, so accepted picker, startup, and OS-open entries follow the same Reader policy. The stale loading-specific pause bypass has also been removed: `renderBatch` and `processStreamMessage` again honor `largeMarkdownPaused` unconditionally.

Sol's independent checks on this worktree passed the store, paged-editor, real sparse 1,000,000,001-byte store/edit/save, simulated Electron renderer-failure, WPF build, and isolated native C++ build checks. `git diff --check` and JavaScript syntax checks pass. These establish the covered store/session and host-build behavior; they do not prove actual OS OOM recovery or cross-platform large-document parity.

The first full renderer UI harness stalled after logging `Checking localized interfaces.` The Node and Electron renderer processes stayed responsive but their CPU and working set were flat for over eight minutes. Luna stopped it after capturing the last output. With per-locale breadcrumbs and watchdogs added, `MV_LOCALE_ONLY=1 node tools/run-renderer-ui-harness.cjs` passed all 21 locale views, and the next full run advanced through localization. That full run then hit the 30-second `executeJavaScript` watchdog in `checkLargeMultilineTableCell()` while building/editing its 5,000-line (about 95 KiB) table cell, at roughly 1.97 GiB renderer working set. The isolated `MV_LARGE_TABLE_CELL_ONLY=1` case passed in 0.57 seconds of renderer time (3.8 seconds command wall including Electron startup), so the table operation itself is not the 30-second cause. Luna is splitting its stages and sampling memory/event-loop drift in the full suite to identify cumulative retention. This is not a confirmed product failure or a successful full-harness result.

Reader page virtualization is already implemented in the current base/worktree; the prior handoff's recommendation to begin implementing it was stale. The harness has a focused `MV_READER_PAGE_VIRTUALIZER_ONLY=1` case for eviction, Find navigation to first/middle/last virtualized pages, fragment restoration, decompression-failure source fallback, keyboard-focus pinning, and cross-page selection pinning. The plan records a recent physical 1 GB mixed-GFM Print → Reader result with 26 resident and 6,779 virtual pages; the non-print mixed-GFM workflow's latest peak is 1,282 MiB during Save/rebind. These measurements supersede the older ~2.9 GiB peak quoted in the previous follow-up.

## Focused code-review findings

Sol independently ran `MV_READER_PAGE_VIRTUALIZER_ONLY=1 node tools/run-renderer-ui-harness.cjs` successfully. It compressed 33 pages and passed eviction, Find navigation to first/middle/last virtualized pages, fragment restoration, decompression-failure source fallback, keyboard-focus pinning, and cross-page selection pinning. `MV_STORE_OPEN_WHILE_EDITING_ONLY=1 node tools/run-renderer-ui-harness.cjs` also passes the picker and OS-open paths, dirty-picker single confirmation, dirty OS-open decline preserving the draft and closing its incoming session once, injected Reader-transition failure cleanup without range reads, progressive Reader Find, and post-load edit/undo.

The instrumented isolated `MV_LARGE_TABLE_CELL_ONLY=1` regression also passes: 296 ms in renderer code (0.873 s wall in Luna's repeat), with about 45 ms parsing, 70 ms Edit activation, 48–52 ms dialog opening, 76–78 ms submit, and a 252–271 ms maximum heartbeat delay. This is not a long standalone operation, but the event-loop stall is noticeable. The first process-memory sampler returned null because it used `webContents.getProcessMemoryInfo()` and swallowed its error; use the existing `app.getAppMetrics()` by renderer PID approach and do not treat memory as measured yet. The full-suite timeout after accumulated fixtures remains under investigation.

### 1. Preserve unsaved work on every open route — focused regression passes

`openDocumentEntry()` now checks dirty state for OS-open and startup routes; the picker passes `discardConfirmed: true` after its existing prompt to avoid asking twice. The focused harness passes both the dirty OS-open decline and dirty picker accept cases. Keep host-level confirmation semantics in the platform acceptance matrix.

### 2. Keep session cleanup around the mode transition — focused regression passes

`returnToReader()` now runs inside the guarded region, whose catch closes the incoming session. The focused fault-injection test verifies a failed transition reads no bytes, keeps the existing editor active, reports the error, and closes the native session once.

### 3. Keep the async harness failure path owned

`runStoreOpenWhileEditing()` restores mocked desktop methods on timeout, but still needs to remove its event listeners and cancel/settle any in-flight open when timing out. Ensure a failed focused case cannot leak a session or contaminate the next test. The success path checks exactly one close.

### 4. Confirm the pause and status contract

The current implementation pauses message processing while Edit is active and returns to Reader before the accepted load begins. Keep the regression proving the accepted path is unpaused before the first render batch, status/progress is visible while loading, and Find works on the progressive preview. Also retain the separate refresh-cancel test proving an existing dirty store draft remains editable and is not disposed. Do not restore a generic `loading` exception to `largeMarkdownPaused`; it can keep appending the entire Reader DOM while Edit is active.

## Required gate before commit

1. Capture exact success or first failure from the full `node tools/run-renderer-ui-harness.cjs` run. Keep the focused picker + OS-open test result in the handoff notes.
2. Re-run `MV_PAGED_EDIT_ONLY=1`, `MV_VISUAL_PASTE_HISTORY_ONLY=1`, `MV_STREAMED_CODE_ONLY=1`, and both store-open routes after any changes.
3. Re-run `node tools/qa/test-open-document-store.cjs`, `node tools/qa/test-paged-source-editor.cjs`, `node tools/qa/test-real-gigabyte-document-store.cjs`, renderer-failure QA, `git diff --check`, and relevant JavaScript/package checks.
4. Run the Linux installed-app lifecycle check and inspect its paste/undo/redo behavior. Treat WPF/C++ build success as compile/smoke evidence only, not runtime OOM recovery.
5. Summarize the changed open policy and measured memory/event-loop impact. Keep release assets unpublished until they are rebuilt from the final tested commit and platform checks, checksums, and feed are current.

## Next work toward the 1 GB objective

Reader DOM page-count eviction has made meaningful progress, but current trimming uses a page count and retains each evicted page as compressed HTML in renderer memory. Pages containing direct code blocks, interactive controls, or pages over 512 KiB are excluded, so count alone does not bound resident memory for wide or pathological pages. The 1 GB Print → Reader path still reaches about 2.2 GiB, and Save/rebind reaches about 1.3 GiB. The sparse-file store test's 57 MiB heap / 120 MiB RSS is not representative of the Electron renderer with mixed Markdown.

After the locale stall is diagnosed and the renderer gate is green, continue with the remaining measured memory risks: add a byte/weight budget for resident and compressed page payloads, handle large code/table/interactive sections without silently defeating the bound, and reduce the separate Print → Reader peak. Keep Find results keyed by page-local offsets and preserve exact first/middle/last navigation through remount. Keep save/rebind, editing latency, and Print measured separately. The detailed page identity, selection, reference/heading, footnote, and print dependencies are in [Sol's mixed-GFM memory follow-up](SOL_MIXED_GFM_MEMORY_FOLLOWUP.md#sol-code-review-dependencies-that-block-safe-reader-eviction); update any item already covered by the current virtualizer rather than reimplementing it.

The larger goal remains active: one responsive document engine with equivalent editing, formatting, Find, and Print behavior across file sizes; progressive loading; graceful memory-pressure recovery; and validation on each shipping host. Files above 1 GB must still be attempted rather than rejected by an arbitrary size gate. Below-64-MiB whole-source loading, Save As materialization, p95 input latency, Print memory, full GFM context parity, and host-level OOM validation remain open in the current plan.
