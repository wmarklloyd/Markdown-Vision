# Sol to Luna handoff: streamed loading and editor review

Date: 2026-12-15  
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`  
Branch: `fix/large-document-search`  
Base commit: `b397b267853ba5488117def7be6277142ea5c57`

This is a follow-up to [the cancellation handoff](SOL_LUNA_HANDOFF_2026-12-14_CANCEL.md). It reviews the current shared worktree; it is not a release approval.

## Current worktree and evidence

The worktree has uncommitted changes in:

- `src/web/app.js`: scoped store disposal for initial-render cancellation; stream batch and message processing now continue while `currentDocument.loading` is true even when Edit mode set `largeMarkdownPaused`.
- `src/web/editor-ui.js`: resets the paged source editor's materialization baseline when a store-backed document changes; adds a Visual paste-history fallback when the platform mutates the contenteditable without dispatching `input`.
- `tools/renderer-ui-harness.cjs`: cancellation and no-input paste checks, an open-while-editing store fixture, and additional streamed-fence diagnostics.

`git diff --check` and `node --check` for all three JavaScript files pass at review time. Luna reports that focused cancellation and Visual paste-history checks pass. The new open-while-editing check rendered and hydrated a 150 KiB source window, but timed out because the editor toggle remained disabled. The full renderer harness has not yet passed with the latest pause-policy change. The full harness's previous oversized-fence timeout showed one worker acknowledgement and no following range read while Edit had paused streaming.

## Review findings and required decisions

### 1. Make the open-while-editing check exercise the real lifecycle

`runStoreOpenWhileEditing()` currently calls `reader.showDocument()` directly. It does not create and settle the normal `duringDocumentOpen()` operation. That path intentionally disables the toggle and makes the editor workspace inert while the open operation owns the UI. `releaseForBackground()` only re-enables the Open button; the normal open path clears the remaining disabled/inert state when its operation finishes. A direct `showDocument()` fixture can therefore inherit a disabled toggle from prior harness state and does not model production open behavior.

Please make this test use the actual desktop/open flow, or construct a faithful operation fixture and prove it settles its ownership. Do not force-enable the toggle in the test. On timeout, capture `openingDocument`, whether `activeDocumentOpen` exists, `workspace.inert`, `editorTools.inert`, `currentDocument.loading/partial`, the toggle state, source-window bounds, worker state, and progress phase. This should expose a lifecycle leak instead of hiding it.

The current assertion waits for rendering to finish before it checks editor readiness. The plan promises that available content remains usable during loading. Decide and encode the intended user contract: if users may edit while loading, assert real typing/formatting and draft preservation before load completion; if the editor intentionally remains locked until completion, the test should assert the visible reason and responsive Reader/search behavior during that interval. Merely keeping `body.is-editing` true is not evidence that the editor is usable.

### 2. Bound the pause exception to an explicit load policy

`renderBatch()` and `processStreamMessage()` now bypass `largeMarkdownPaused` whenever `currentDocument.loading === true`. This resolves the observed worker deadlock, but couples render scheduling to a mutable document flag and means Edit mode can continue appending the entire Reader DOM until loading completes. The existing `isLargeDocumentRendering()` still reports false whenever `largeMarkdownPaused` is true, even while these handlers continue processing load messages.

Please verify and document the intended policy with focused cases:

1. A new store-backed load can make bounded forward progress while Edit is active and cannot strand a stream acknowledgement.
2. The user can cancel or replace that load; stale worker messages do not mutate the new document and the owned store/session closes once.
3. When loading ends, ordinary Edit-mode pause behavior takes effect. Returning to Reader resumes any intentionally deferred work; it must not start duplicate reads or lose a dirty draft.
4. Progress/status and the rendering-state API report the real state while loading in Edit mode.

Prefer a named, document-scoped initial-load policy over using `loading` as an implicit override if the lifecycle needs more than one state. Keep the acknowledged one-chunk-at-a-time backpressure and measure whether finishing a full render in Edit mode causes unacceptable DOM or memory growth on a large file.

### 3. Strengthen the paste fallback's event-order coverage

The `visualInputSequence` fallback handles a synchronous `beforeinput` with no `input`, and the focused fixture simulates that case. Add a regression for delayed `input` delivery (or otherwise establish that the supported Chromium/platform event ordering is synchronous) so the fallback cannot commit one history item and then record a second item when a late native event arrives. Keep assertions for source synchronization and exactly one undo/redo step. The synthetic test is useful, but the Linux installed-app lifecycle must pass before calling the Linux regression fixed.

### 4. Preserve both cancellation contracts

Keep separate checks for:

- cancelling an initial native store-backed open disposes its owned store and closes the session exactly once while leaving a usable partial preview;
- cancelling a Reader refresh with a dirty draft preserves the existing store and draft.

The `disposeStoreOnCancel` option is the right kind of explicit ownership signal. Verify both cases in the full harness after changes to the shared loading lifecycle; do not infer cancellation ownership solely from `keepStoreOnFailure`.

## Required verification before committing this patch

1. Run `MV_PAGED_EDIT_ONLY=1` and `MV_VISUAL_PASTE_HISTORY_ONLY=1`.
2. Run `MV_STORE_OPEN_WHILE_EDITING_ONLY=1` against the production-like open lifecycle and include both the loading-time behavior and post-load Reader handoff.
3. Run `MV_STREAMED_CODE_ONLY=1` and the full renderer UI harness; the full run must not rely on a stale Edit-mode pause or a test-only state reset to pass.
4. Re-run store unit tests, JavaScript/package checks, and Linux installed-app lifecycle CI. Inspect the Linux paste/undo/redo captures.
5. Report exact commands/results and any peak memory or event-loop impact from the changed loading policy.

## Release status

Keep v2.8.91 as an unpublished draft until these checks and all platform workflows pass. At the last verified release inspection, its five attached Windows/macOS assets were built from `b397b26`, before the current app changes; Ubuntu/Fedora assets, refreshed checksums, and the release feed were still outstanding. The Arboryx source and bundled font hashes matched, and staging checks passed, but all binaries must correspond to the final tested commit. Follow the platform asset/checksum/feed/publish list in the prior handoff only after CI and acceptance checks are green.

The larger 1 GB objective remains active. The existing plan still lists store-backed editing parity, bounded Reader/Print DOM, cross-platform acceptance, and memory-pressure recovery as open work; this patch does not close those items.
