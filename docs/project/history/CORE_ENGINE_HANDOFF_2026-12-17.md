# Markdown Vision core engine handoff

**17 December 2026 · Windows development checkout · 1 GB acceptance remains open**

## Subsequent integration

- Electron now selects the durable document owner by default. An unpacked Windows build opened, edited and saved a temporary document through that owner. The environment variable `MARKDOWN_VISION_DURABLE_SESSION=0` selects the earlier local path.
- The paged editor can replace a document-wide range and retain its before and after revisions without keeping large replacement text in memory. Local-store Save stages history in IndexedDB before replacing the store. Undo and Redo restore those ranges as streamed edits after rebind. The owner-backed path retains its revisioned session through Save.
- Electron application tests passed forward and backward 600,000-character Reader selections, Select All, typed and pasted replacements, Save, Save As, Undo, Redo and cancellation during local history staging. A 5 MiB paste also passed Save and history. Copy, cut and formatting for a document-wide selection remain unavailable.
- A synthetic 1,073,741,825-byte source passed a streamed transformation, IndexedDB history staging, rebind, Undo and Redo. This test uses generated source ranges and a simulated saved source. The physical file and real application tests below cover different workflows.
- The Windows managed host builds with the new assets. Its Save and Save As host test passed a 1,000,000,001-byte streamed commit. That host test ran on the installed .NET 10 runtime using major-version roll-forward.
- The Markdown oracle now includes an oversized single list item and fails all six chunk configurations. The [parser handoff](ASTRA_SEMANTIC_ENGINE_HANDOFF.md) records the reproduction and the shared semantic contract needed to address it.

Work in `C:\Users\Mark\MarkdownVision\large-document-search`. This is a nested Git checkout on `fix/large-document-search`, with HEAD `b397b26` and package version `2.8.92`. The parent directory has a different source tree. **The implementation and tests include uncommitted and untracked files.** A clone of HEAD or a plain `git diff` will omit work. Give implementers the current working tree or a reviewed snapshot that includes the new files. No release was published.

Start with **R1** for the first independent verification task. Assign **P1** to the engineer responsible for Print architecture. The next parser and editor tasks can proceed independently. Coordinate edits to `app.js`, the worker and the real-app test harness before merging.

## What must remain true

Cover ordinary and dense Markdown through 1,073,741,824 physical bytes, including expansion after editing and encoding. Larger files remain eligible to open. File lengths and encoded output are bytes. Source positions are UTF-16 code units in a particular revision. Keep global coordinates exact and narrow only within a bounded window. Preserve the acknowledged draft, selection, Undo and Redo across cancellation and recoverable resource failures.

Use the [capacity inventory](../LARGE_DOCUMENT_CAPACITY_REVIEW.md), [source index](../LARGE_DOCUMENT_CAPACITY_SOURCE_INDEX.tsv) and [architecture](UNIFIED_DOCUMENT_ARCHITECTURE.md) together. The index is a candidate inventory. Its line numbers predate recent edits. Locate code by symbol and update the evidence when changing a limit. Record units, growth, worst case, behavior at capacity and any user-visible loss within the target.

## What is in the working tree

| Area | Current behavior and implementation entry points |
| --- | --- |
| Source and edits | [OpenDocumentStore](../../../src/web/open-document-store.js) and [RemoteDocumentStore](../../../src/web/remote-document-store.js) provide revision leases, bounded range reads, iteration and streamed Save. Windows Electron's [durable session](../../../src/electron/durable-document-session.cjs) owns the source and journal in the tested workflow. Save transfers are capped at 256 KiB of encoded bytes each. The [paged editor](../../../src/web/paged-source-editor.js) can wrap a large range with two marker edits in one revision. UI integration remains open. |
| Shared Markdown | [MarkdownSession](../../../src/web/markdown-context-index.js) coordinates collection, resolution and rendering. Reader, formatting context and stored Print acknowledge output records. An asynchronous consumer must return its storage or layout promise to maintain backpressure. IndexedDB can hold definitions, heading state, footnote state and Reader pages. Queries and temporary data belong to their creating generation. |
| Long inline spans | [LongInlineParagraph, BacktickEndPositions and readReplayWindows](../../../src/web/large-markdown-worker.js) validate a supported paragraph and replay the pinned source above 2,048 cached descriptors. Backtick positions spill after 1,024 distinct widths when storage is available. Failed scratch reads and writes can recover by scanning the revision. Code context includes the matched delimiters and padding. More than 2,048 ranges on a page marks its editing context incomplete. |
| Containers and fences | [MarkdownPageStream._drainContainer and _appendFence](../../../src/web/markdown-page-stream.js) and [parseContainerPage](../../../src/web/large-markdown-worker.js) split oversized containers at direct child boundaries. Continuations carry list ordinals or an inert table header for alignment. The renderer removes the synthetic header and adjusts token maps. A long possible fence closer retains its length and padding state once recognized. A disqualifying suffix triggers bounded source replay. |
| Reader eviction | [createReaderPageVirtualizer](../../../src/web/app.js) owns a disposable database for footer markup and compressed pages. [ReaderPageVirtualizer](../../../src/web/reader-page-virtualizer.js) prefers verified reconstruction. Otherwise, with a store and IndexedDB, it writes compressed markup before removing the DOM. Search reads detached markup and restoration remounts it. The stats separate compressedBytes in memory from storedCompressedBytes for currently evicted pages. Neither is an actual disk usage measurement. |
| Print | [Isolated Print broker](../../../src/electron/isolated-print.cjs) and [renderLargeStoredPrintDocument](../../../src/web/app.js) pin a revision, reuse available semantic context and stream records into a separate renderer. That renderer still retains the complete output DOM before the native dialog. |

## Evidence and limits

| Windows check | Observed result | Coverage boundary |
| --- | --- | --- |
| Physical sparse store, 1,073,741,825 bytes | Open, document-wide wrap, Undo, Redo, edits, Save, reopen and Save As passed. Each output used 4,097 transfers. Matching SHA-256 was `118fe8558ca574d10372e567a4503b6a8e708309d9c40c8183e0367bca702171`. | Node and Electron file host. Sparse filler does not exercise rich layout. |
| Electron repeated prose, 1,073,741,825 bytes | Preview at 129 ms, ready at 113,743 ms. The workflow checked progress, edit, Save, output length, inserted marker and tail. | One observation on the durable owner path. This run preceded the compressed Reader storage change. It did not exercise native Print or UI Undo and Redo. |
| Electron container fixture | Reader and isolated Print preparation preserved 1,024 numbered items with nested lists, 1,024 table rows, a single header, 1,024 quoted paragraphs and a following heading. The final run also evicted a table page and compared its exact markup during Find and restoration. | Print was intercepted before the system dialog. This fixture is several MiB. |
| Parser and store tests | Page stream, worker protocol, context index, paged editor, open store and semantic comparisons passed. The comparison suite used three page sizes and two input sizes. Scratch fault tests compared rendered HTML under successful access, failed writes and failed reads. | Finite fixtures. General Markdown equivalence, peak memory and all platform paths remain open. |

## Reproduce locally

Run from the nested checkout using Node and the project's Electron dependencies. Start with a clean test shell so unrelated fixture flags are absent. The application harness enables `MARKDOWN_VISION_DURABLE_SESSION=1`, uses temporary files and intercepts Print for the container case. Run large fixtures individually with temporary disk headroom for source, snapshots and output.

This workstation resolved Electron from `C:\Users\Mark\MarkdownVision\node_modules\electron\index.js` in the parent directory. On a separate machine, install dependencies from the nested checkout's package lock and confirm the Electron version before comparing results.

```powershell
Set-Location 'C:\Users\Mark\MarkdownVision\large-document-search'
git status --short
node -p "require.resolve('electron')"
node tools/qa/test-markdown-page-stream.cjs
node tools/qa/test-markdown-page-worker.cjs
node tools/qa/check-markdown-semantic-oracle.cjs
node tools/qa/test-markdown-context-index.cjs
node tools/qa/test-paged-source-editor.cjs
node tools/qa/test-open-document-store.cjs
```

These commands use child processes so each fixture's environment ends with that test.

```powershell
node -e "process.env.MV_DURABLE_LONG_INLINE='1'; require('./tools/qa/run-durable-real-app.cjs')"
node -e "process.env.MV_DURABLE_CONTAINERS='1'; require('./tools/qa/run-durable-real-app.cjs')"
node tools/qa/test-real-gigabyte-document-store.cjs
node -e "process.env.MV_DURABLE_LARGE_BYTES='1073741825'; process.env.MV_DURABLE_LARGE_WORKFLOW='1'; require('./tools/qa/run-durable-real-app.cjs')"
```

Inspect [the harness](../../../tools/qa/test-durable-real-app.cjs) for exact assertions and [the runner](../../../tools/qa/run-durable-real-app.cjs) for timeout and cleanup. A zero exit from Electron alone is insufficient. The runner checks the workflow completion marker.

## Assignable work

### R1 · Verify the latest Reader storage change

**Start here.** Rerun both physical tests above on the current tree. Add a mixed, poorly compressible fixture with enough unreconstructible pages to force repeated eviction. Sample virtualizer stats, process private memory, working set and temporary disk at regular intervals. Record the high-water values and final cleanup. Exercise scrolling, Find, anchor navigation, selection, switching documents and closing during a pending write.

**Done when** the first, middle and final pages restore exactly, old generations cannot publish, and repeated cycles do not accumulate resident payloads or abandoned databases. Inject quota failure, failed reads and unavailable IndexedDB. Check readable recovery and retained edits. Measure actual disk use independently of virtualizer stats. Document retained metadata, pinned pages and any unbounded fallback separately.

### M1 · Oversized Markdown fidelity

Extend [the semantic comparisons](../../../tools/qa/check-markdown-semantic-oracle.cjs) before changing the parser. Start with a single list item, table row, footnote body and nested quote paragraph each larger than the carry window. Then test tight and loose lists, lazy continuations, escaped pipes, references, multiline content and split surrogate pairs. Existing container support depends on a safe child boundary. A single oversized child can still fall back to source.

**Done when** Reader, reconstruction, Find and Print preserve content order, numbering, reference targets and exact source intervals across chunk sizes. Verify physical layout and accessibility grouping separately because continuation pages create separate DOM containers. Keep a regression for a read ending halfway through indentation and for a blank line between a table and quote.

### E1 · Large selections and formatting

Follow [large selection transactions](LARGE_SELECTION_TRANSACTIONS.md). In [editor-ui.js](../../../src/web/editor-ui.js), locate `keepReaderRange`. The Reader handoff drops ranges above the textarea window. Represent anchor, focus, direction and revision separately from the visible slice. Use `wrapSourceRange` only after verifying the transformation against the selected Markdown. Preserve toggle semantics. Add revision-aware context lookup for pages that overflow the current interval budget.

**Done when** a forward and backward selection larger than 512 Ki code units survives Reader to Source and back, edits the complete intended range, and supports one-step Undo, Redo, Save and reopen. Include cancellation, stale revisions, Unicode boundaries and selections crossing code. Prove bounded reads.

### P1 · Bounded Print architecture and native delivery

Read the [measured crash review](SOL_LUNA_HANDOFF_2026-12-16_PRINT_CODE_REVIEW.md) and the Print layout section of the [architecture](UNIFIED_DOCUMENT_ARCHITECTURE.md). An earlier 1 GB attempt crashed during preparation at roughly 5.2 GB sampled private memory. The cause was not confirmed as OS memory exhaustion. Avoid another unguarded full-size attempt.

First separate pagination from `renderLargeStoredPrintDocument`. Take paper size, margins, orientation and scale from the host. Keep only active layout state and persist finished physical pages with an ordered destination index. Await the writer before acknowledging more input. Preserve continuous flow across worker records, table geometry, images, links and footnote destinations. Then connect each host to a single native job with page ranges, copies, cancellation and cleanup.

**Done when** guarded small and intermediate runs show stable working memory, consistent page breaks across input sizes and exact output order. Scale through the size matrix below only after those checks pass. Verify cancellation and write failures release the revision and partial artifacts while the dirty editor and history remain usable. Capture native spool evidence separately from PDF or intercepted-dialog tests.

### D1 · Remaining store, search and recovery limits

Use the sizing inventory to split work by subsystem. Priorities include whole multi-edit manifests in [the journal](../../../src/electron/document-edit-journal.cjs), owner request saturation, dense search checkpoints, managed asset manifests during Save As, and the default host paths. Test many small edits as well as a single large one. Include disk exhaustion, destination conflicts, cancellation and process loss.

**Done when** each item has a quantified bound, behavior on saturation, regression fixture and evidence that acknowledged edits and original files survive failure. Keep open items visible in the capacity inventory.

### X1 · Platform acceptance and release evidence

Run the verified workflows on Windows, macOS and Linux using the actual packaged default entry points. Record which host and feature flags were active. Compare Electron's durable-owner path separately. Inspect [Tauri](../../../native-tauri/src/document.rs), [WebView2](../../../native-cpp/WebViewHost.cpp) and [WPF](../../../native-windows/MainWindow.xaml.cs) where shipped. macOS and Linux were unavailable in this Windows session.

**Done when** each shipping target has evidence for 100 MB, 1 GB decimal, 1 GiB and above 1 GiB. Include ordinary prose, mixed GFM, dense syntax, a long single construct and edit growth. Record open and preview, rendered tail, Find, Reader and editor navigation, edits, Undo and Redo, Save, Save As, recovery, Print and cancellation. Report omissions explicitly.

## Return format for each assignment

Attach the checkout revision and local changes, host and build, fixture generator and byte count, exact commands, observed results, peak memory by process, temporary disk peak, cleanup evidence and remaining failures. Update the capacity review alongside code and tests. A passing component test closes only the behavior it exercises.
