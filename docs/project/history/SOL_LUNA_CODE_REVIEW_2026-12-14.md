# Sol code review for Luna — 2026-12-14

This review covers the current shared worktree, focused on `ReaderPageVirtualizer`, Reader Find, and large-file Print restoration. Physical mixed-GFM Electron workflows pass at 100,000,000 bytes on the shared-store route, at 1,000,000,000 bytes, and at 1,000,000,001 bytes for open, Find, edit/format, streamed Save/reopen, undo/redo, and uncached reads. Print-to-Reader also passes at 100 MB and 1 GB with the saved tail remounted through the virtualizer and checked against the store. At 1 GB, first content appeared in 201 ms, open/render took 46.08 s, tail Find took 12.18 s, and Print reached 100% over 7,757 sections. Print peaked at 2,187 MiB working set; Reader-return allocation reached 2,254 MiB before settling near 955 MiB. Progress was monotonic over 872 updates, maximum sampled event-loop delay was 25.1 ms, and there were no renderer errors. The 1 GB + 1 byte run did not include Print. Native clipboard, screen readers, OOM behavior, and other hosts remain unverified.

The Print acceptance runs stub `window.print()` after preparing the full document DOM. They verify progress, cleanup, virtualized Reader return, and restored tail content; they do not verify the native print dialog, OS pagination, or spool completion.

## Next-build input: updated Arboryx fonts

The updated fonts in `C:\Users\Mark\MarkdownVision\typefaces\Arboryx` were newer than the eight copies in this worktree's `src/web/fonts/arboryx` (the bundled files were 1.16–1.41 MB while the updated files are 0.90–1.06 MB). I replaced all eight TTF assets with the user's updated files and verified each SHA-256 matches its source. The existing Electron, Tauri staging, C++ embedded-asset, and managed-Windows packaging lists already include these paths, so the next release build from this worktree will package the updated typefaces. Keep the OFL file already in the app asset directory.

## Luna checkpoint — 100 MB shared-store editor pass

The open threshold is now 64 MiB, so the 100,000,000-byte mixed-GFM fixture uses `OpenDocumentStore` and the paged editor. The physical Electron workflow passed first content (198 ms), open/render (4.3 s), tail Find, cross-window selection and formatting, tail edit, streamed Save/rebind, undo/redo, and uncached reads. Peak sampled working set was 577 MiB during Find, with no renderer errors. The prior whole-source run peaked near 847 MiB; the current result improves that measurement but still needs controlled repeats, phase-level memory, progress counters, and p95 input latency.

The physical check's keyboard window-expansion assertion initially failed because it was run while the editor was in Visual mode and the Markdown textarea was hidden. The harness now explicitly activates and focuses the Markdown pane before testing textarea selection expansion; rerunning the physical workflow passed. A focused Electron harness also passes store-backed Visual formatting, Undo/Redo, Save As/media-reference handoff, Find, and Save/rebind checks. Save As currently joins a full document snapshot before the host call, so it is not memory-bounded for 100 MB or larger files.

The corrected print-enabled 100 MB mixed-GFM workflow passed Print → Reader, remounted the last virtualized Reader page, and verified the stored and rendered edited tail. Peak sampled working set was about 611 MiB overall, 592 MiB during Print and 611 MiB during Reader restoration. It returned to 24–26 resident pages with about 656 virtual pages and had zero renderer errors. The earlier 180-second timeout was a harness bug: it checked `#markdownOutput.lastElementChild`, which cannot contain tail text after virtualization. The corrected 1 GB Print → Reader workflow also passes; its peak is 2,254 MiB during Reader-return allocation, detailed below.

Updated Arboryx fonts are staged and SHA-256 verified. No release artifact has been built.

## Print review — physical restoration verified, memory still high

The corrected 100 MB and 1 GB mixed-GFM Print → Reader runs pass with the tail page remounted through the virtualizer and checked against the store. At 100 MB, peak working set was about 592 MiB during Print and 611 MiB during Reader restoration; the app returned to 24–26 resident pages and about 656 virtualized pages with no renderer errors. At 1 GB, first content was 201 ms, open/render 46.08 s, tail Find 12.18 s, progress reached 100% in 872 monotonic updates, and maximum sampled event-loop delay was 25.1 ms. Print rendered 7,757 sections and reached 100%; working set peaked at 2,187 MiB during Print and 2,254 MiB while returning to Reader, then fell to about 955 MiB. The restored Reader had 6,805 pages, 26 resident and 6,779 virtualized, and displayed the saved edited tail. There were no renderer errors and the native session closed once. Print restoration is functionally verified, but its ~2.2 GiB peak remains a substantial performance risk.

### Earlier print-cache attempts, superseded by this passing run

A fresh 1 GB mixed-GFM Electron workflow completed print preparation after open, Find, cross-window formatting, streamed Save/reopen and undo/redo. It produced 7,757 print sections with monotonic progress at 100%, then restored the document. Peak sampled working set was 2,202 MiB during print and 2,251 MiB after returning to Reader. The restored Reader had 7,757 live sections but no page virtualizer; this was a post-print memory regression even though content remained available.

I added shared Reader-page virtualizer initialization for adopted print pages and source-range attributes on streamed print sections. A subsequent 1 GB run reached the new check that required the restored Reader to have no more than 40 eligible resident pages, but the QA process then exited on a test-only `ReferenceError` while collecting a nonexistent `readerState` variable. Before that exit, memory sampling reached 2,626 MiB working set while recompressing the adopted full print DOM. That cache-reuse path is too costly for large documents.

The current change limits print-tree reuse to source documents at or below 32 MiB. Larger store-backed documents discard the print DOM and use the normal progressive store renderer when returning to Reader. This policy now passes the corrected 100 MB and 1 GB physical print-to-reader checks. The 300 MB Find mismatch and transient editor syntax issue were from earlier checkpoints and are not current acceptance evidence; keep the current focused and physical tests as the gate.

Resolved: the print-tree reuse limit is now named `MAX_PRINT_TREE_CACHE_SOURCE_CODE_UNITS`, matching `documentStore.length`, and native QA derives its expectation from the same code-unit metric. The cutoff is a source-size heuristic for bounding DOM reuse; the current physical Print fixtures are ASCII, so a Unicode threshold-boundary case remains unverified.

| Fixture | First content | Open/render | Tail Find | Peak working set | Progress | Reopened size |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| 1,000,000,000-byte mixed GFM | 205 ms | 43.10 s | 12.21 s | 1,282 MiB | 815 monotonic updates, 100% | 1,000,000,010 bytes |
| 1,000,000,001-byte mixed GFM | 199 ms | 43.54 s | 11.78 s | 1,346 MiB | 825 monotonic updates, 100% | 1,000,000,011 bytes |

The non-print 1 GB phase peaks were 1,043 MiB working set for open/render, 1,245 MiB for Find, 992 MiB for cross-window formatting, and 1,282 MiB for Save/rebind. The +1-byte run measured 1,020 MiB, 1,346 MiB, 975 MiB, and 1,242 MiB respectively. Maximum sampled event-loop delay was 39.7 ms / 23.6 ms. Both runs had zero renderer errors and closed the native read session once. The separate 1 GB print-enabled phase peaks are recorded above.

## Findings and status

### Mitigated — an active selection can lose text from pages between its endpoints

`_isPinned()` now uses the selection's direct-child interval to pin every Reader section between its endpoints; selections extending outside the Reader use `Range.intersectsNode()`. It also pins the section containing keyboard focus. The focused Electron harness selects across three pages, forces trimming, confirms `Selection.toString()` is unchanged, then collapses the selection and confirms those pages can be evicted. It verifies a focused link remains mounted and can be evicted after blur. These checks do not yet verify native clipboard behavior or bound memory for a selection spanning a large fraction of a 1 GB document.

### Mitigated — a decompression error leaves a blank page with no recovery path

`_restore()` now asks the app to reread the page's revision-pinned source range. If available, the Reader shows that Markdown source in a visible fallback panel with an alert; it keeps the failed page resident and prevents automatic IntersectionObserver retries. If the source read also fails, the alert remains but content recovery is not guaranteed. The focused Electron harness injects a decompression-constructor failure, checks exact source-range fallback text, and verifies there is no automatic retry loop.

### Medium — renderer OOM recovery is not verified consistently across shipping hosts

Electron, the managed Windows host, and the native C++ host detect renderer OOM, explain that unsaved edits may be lost, and offer a clean reopen without the document that exhausted memory. The Electron event path passes its simulated OOM test. Tauri's Linux WebKit hook reacts specifically to `ExceededMemoryLimit`; the macOS Tauri hook handles any WebKit content-process termination because WebKit does not report a reason. Both Tauri paths allow one clean reload and exit on a repeated failure. No real low-memory run has verified the platform handlers, and none of these paths currently persists an unsaved large-document draft across renderer death.

Exercise host-level OOM behavior where practical and confirm the post-reload recovery notice is visible on macOS. If durable draft recovery is added, write it incrementally outside the renderer so a crash does not require serializing the entire in-memory editor state.

### Resolved — Find started before the first eviction could hold the cache open

Find now releases `holdAll` for a nonempty query and selects the page-checkpoint scanner when registered pages exceed the resident limit, even if no page has been virtualized yet. The scan pins its current page with an owned pin token and releases it in `finally`, so a stale scan cannot unpin a newer scan. The focused harness deliberately holds eviction at first content, starts Find with zero virtual pages, confirms the exact result, and observes page compression resume without clearing the query.

### High — virtualized content is still incomplete for assistive technology and select-all

Eviction now leaves a labelled `role="group"` shell and preserves a compact heading element when the page begins with a heading. That keeps a useful label and some heading navigation in the accessibility tree, and focus inside a page prevents eviction. The rest of the page's text is still absent until it is restored, and whole-document select/copy still cannot include virtualized content.

Provide an explicit way for assistive-technology users to read the entire document, or prove that screen-reader virtual navigation scrolls and restores each labelled shell reliably. Verify screen-reader traversal, keyboard navigation, select-all/copy, and forced-colors/zoom. Current harness assertions validate DOM labels/headings but do not exercise a screen reader or the accessibility tree.

### Resolved for the 100 MB target — shared store and editor routing

`LARGE_SOURCE_STORE_THRESHOLD_BYTES` is now 64 MiB, and the fresh 100 MB physical run passes Find, Visual/Markdown editing, cross-window formatting, streamed Save/rebind, undo/redo, uncached reads, and Print-to-Reader with about 611 MiB peak working set. This supersedes the historical 847 MiB whole-source run. Controlled repeat measurements, p95 typing/input latency, and exact progress counters remain open.

Keep the 100 MB workflow as a regression gate. Measure per-phase private/working-set memory and p95 input latency, then assess whether the threshold can safely cover smaller files without regressing their edit, Find, media, and Save As behavior.

### High — one oversized Markdown block or cross-reference map can fail an otherwise streamable file

`MarkdownPageStream` caps a page at 256 Ki characters and carry at 1 Mi characters. Fenced code has a special streaming path, but an oversized paragraph or other unsplittable block can raise `OversizedMarkdownBlockError`. In the document-store route, the legacy whole-source fallback is deliberately unavailable, so this can fail rendering for the entire document. Initial store-backed renders still use `keepStoreOnFailure=false`; `fail()` can release the store, removing the bounded source editing/save route with the preview. Reference collection rejects more than 250,000 entries or 32 Mi characters of context metadata. These are structural limits independent of total file size, and the current large-file fixtures do not approach them.

Stream or bound these structures without rejecting the rest of the document. At minimum, preserve a visible Reader fallback and keep the source store/edit/save path available if one block cannot be rendered. Add fixtures for an oversized paragraph, table cell/row, raw HTML block, and dense reference definitions, checking the document remains navigable, editable, and savable.

### Medium — large selection formatting has a fixed 512 Ki-character ceiling

`PagedSourceEditor._openSelection()` rejects selections larger than `MAX_WINDOW_CHARS` (512 Ki UTF-16 code units). The toolbar shows a translated explanation when a user extends a textarea selection beyond its loaded window. If a Reader selection already exceeds the limit on entering Edit, hydration now announces the limitation, but it still opens a bounded caret window rather than preserving the full range. A long section or whole document cannot use the same selection-formatting commands as a small document. Manual editing has a 4 Mi-character input buffer, while undo history is bounded to 16 MiB and 128 revisions.

Keep the bounded, atomic behavior. For parity, evaluate a streamed store transform that preserves Markdown context, reports progress, and commits one revision; or document the specific operations that intentionally require a small selection. Add tests for edits/formatting around these bounds and for the exact undo behavior when history is evicted.

### Medium — the resident limit is a page count, not a memory budget

The cap of 24 counts eligible sections, but source length is only capped at 512 KiB. Rendered HTML and DOM can be much larger than source, so `maxResidentPages` does not bound resident DOM bytes or compression peak. Compression no longer clones the subtree before serializing `innerHTML`, removing one avoidable duplicate DOM allocation; serialization and compression still create temporary buffers that need phase-level measurement.

Track estimated/resident rendered bytes and use a byte-weighted budget with a conservative maximum for a single page. Measure peak during serialization, compression, and decompression, not just final resident-page count. Keep oversized code/table structures on a separate bounded strategy rather than implying they fit this section cap.

### Medium — Find now highlights only the active result in virtualized mode

The virtualized Find branch records numeric checkpoints and can navigate results without retaining every match node, which is the right direction. However, it does not set the passive `markdown-search` highlight range used by the mounted-DOM path; only the active match is highlighted. Preserve visible-page match highlights or make the behavior intentional and consistent in the search UI. Test count, wraparound, stale-query cancellation, and highlighting after remount.

## Remaining order

1. **Harden and measure the 100 MB shared-store path.** Keep the physical mixed-GFM edit/Save workflow as a regression gate. Capture controlled repeats, per-phase memory, progress counters and p95 typing latency. Replace the full-revision Save As join with a streamed host path that carries managed media; preserve the store and usable partial Reader if one oversized block or allocation prevents rendering.
2. **Bound memory by bytes across Reader and Print.** The 24-page cap is not a memory budget. Measure HTML serialization, compression, restoration, and print preparation peaks; add a weighted resident budget and a bounded strategy for oversized code/table blocks. Keep Print pinned to a revision, cancellable, and able to avoid a second full-document DOM where possible.
3. **Complete virtualized Find and navigation semantics.** Restore passive highlights on mounted pages, verify counts/wraparound/stale-query cancellation, and test scroll anchoring when pages are compressed/restored. Preserve cross-page selection and clipboard behavior with real native clipboard checks.
4. **Finish access and failure recovery.** The labelled shell/heading is only partial screen-reader support. Verify screen-reader traversal, keyboard navigation, select-all/copy, zoom and forced colors. Inject read/decompression/allocation failures and prove the draft remains recoverable; exercise actual low-memory behavior on shipping hosts where feasible.

## Handoff for Luna — next implementation pass

The latest physical Electron runs establish that 100 MB, 1 GB, and 1 GB + 1 byte mixed-GFM workflows pass the tested open, Find, edit/format, streamed Save/reopen, undo/redo, and uncached-read checks. Print-to-Reader also passes at 100 MB and 1 GB, with 2,254 MiB peak working set during the 1 GB return path. Treat these as one-host evidence, not proof that every feature or platform scales.

The 100 MB shared-store/editor milestone passes the listed physical workflow, including Find, Visual/Markdown editing, cross-window formatting, tail edit, streamed Save/rebind, undo/redo and uncached reads. Next capture controlled repeats, p95 typing/input latency, exact progress counters, and phase memory. Add physical conflict and exact reopen-byte checks if not already covered by the runner, and replace Save As's full-document join with a streamed host/media API. Keep the old whole-source 847 MiB measurement as a comparison baseline.

After that, use phase measurements to address the largest remaining memory allocation. Do not increase the resident-page count or lower the store threshold as a substitute for parity or byte budgets. Keep the store attached and provide a visible partial Reader when a streaming/parser budget prevents rendering. Add focused coverage for Print cancellation and allocation/read failures, and keep native clipboard and screen-reader results explicitly separated from DOM-only harness evidence.

Release input: the eight updated Arboryx TTFs from `C:\Users\Mark\MarkdownVision\typefaces\Arboryx` are already copied into `src/web/fonts/arboryx`, and every SHA-256 matched the source. Existing Electron, Tauri, C++ and managed-Windows package manifests include them. Include these exact assets in the next build and check packaged outputs; retain `OFL.txt`. No new release artifact was produced as part of this review.

Focused check: `MV_READER_PAGE_VIRTUALIZER_ONLY=1 node tools/run-renderer-ui-harness.cjs` passes after the selection, focus, accessible-shell, early-Find, and restore-failure changes; the latest focused run compressed 34 fixture pages. Keep the 100 MB, 1 GB, and 1 GB + 1 byte physical mixed-GFM runs as regression gates. Also test native clipboard selection, Print cancellation, and injected restore/read failures. Do not call the 1 GB goal complete while full content access, bounded Save As, cross-platform parity, and low-memory recovery remain incomplete.
