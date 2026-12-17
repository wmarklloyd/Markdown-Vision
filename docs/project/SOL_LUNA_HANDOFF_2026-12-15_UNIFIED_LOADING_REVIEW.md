# Sol code review: unified loading and current large-file risks

Date: 2026-12-15  
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`  
Branch: `fix/large-document-search`

## Current code review

Native file sessions now all enter `OpenDocumentStore`; the old size-based whole-source route has been removed. This is the right direction for making 100 MB files behave well, and it avoids maintaining two independent native-file document models.

I found and fixed a small render-protocol bug while checking the unified path. The worker's terminal `stream-done` message contains no HTML, but the renderer routes it through the normal batch function to finish progress and load state. `renderBatch()` now skips DOM insertion for a completion-only payload, and `appendMarkdownBatch()` rejects missing HTML rather than allowing `undefined` to appear as visible text. The range-backed Unicode fixture checks exact rendered text and would catch a regression.

The first full renderer harness run then exposed a stale session-count assertion. Loading the next range-backed file correctly closes the previous document's session; canceling the new document closes its session too. The harness now asserts that each session ID closes exactly once instead of expecting only one close in total.

Verification on this worktree:

- `MV_STORE_OPEN_WHILE_EDITING_ONLY=1 node tools/run-renderer-ui-harness.cjs` passed.
- `node tools/run-renderer-ui-harness.cjs` passed after updating the session assertions, including the tiny range-backed render, cancellation, paged editing, Save/Save As, Print preparation/cancel/recovery, Find, and existing UI coverage.

## Prioritized guidance for Luna

1. **Finish the single-engine route at the input boundary.** Native file sessions use the store, but the browser file picker still calls `file.text()` at `src/web/app.js:4324`, materializing the full file before render. Add a File/Blob range adapter based on `slice()` and feed it through the same store contract, or explicitly scope that entry point out of the desktop support claim.

2. **Do not hide incomplete Markdown rendering.** `MarkdownPageStream` still rejects complex indivisible blocks beyond its 1 MiB carry limit. Keep the source store and bounded recovery preview usable, clearly label rendering as incomplete, and add representative oversized list, table, raw HTML, rich paragraph, and reference/footnote cases. Do not route a large document to whole-source parsing to make a test pass.

3. **Treat Print as a separate memory path.** `renderLargeStoredPrintDocument()` appends the complete print tree. The 1 GB mixed-GFM run peaked around 2.2 GiB during Print/Reader restoration. Measure peak memory by phase and reduce duplicate Reader/print DOM retention before claiming 1 GB Print support.

4. **Complete C++ paged Save As.** `native-cpp/WebViewHost.cpp:1837-1862` has streamed in-place save methods. The Save As bridge at `1868-1879` still passes a complete content payload to `SaveDocument`; it does not use the paged stream protocol. Port destination staging, conflict checks, sidecars, cancellation, atomic publication, and rebind.

5. **Keep >1 GB claims precise.** The 1,000,000,001-byte case establishes a workflow one byte beyond 1 GB, not a practical upper bound. The code uses safe-integer offsets; retain overflow validation, test larger representative sizes when feasible, and ensure failures above available memory preserve the old document and last confirmed edits.

6. **Measure who remains outside the virtualizer budget.** `reader-page-virtualizer.js:223-224` excludes sections over the page-character cap and those containing interactive controls or certain nested content. The resident-byte budget applies to virtualized eligible pages, so count and memory-profile excluded sections on mixed-GFM documents.

7. **Keep progress and phase cancellation truthful.** Reading, context indexing, rendering, Print preparation, and Save/rebind have different work units. Expose progress only against a known phase total, stop stale reads promptly when the user opens another file, and check that a failed phase leaves the active document and session recoverable.

## Documentation correction

The implementation handoff now records that all native file-session opens use the shared store and that browser-picked files remain whole-source. Older 64 MiB benchmark observations remain useful historical comparisons; they should not be phrased as the current routing rule.

The Arboryx source fonts are already verified against the 2.8.92 Windows artifacts. The next build should package the current tested source while retaining those font assets; no font recopy is pending.

The overall 1 GB goal remains open: complex oversized-block parity, Print memory, browser file input, C++ paged Save As, deterministic low-memory recovery, full Reader selection/copy behavior, and Linux/macOS native acceptance are not closed by the renderer harness pass.
