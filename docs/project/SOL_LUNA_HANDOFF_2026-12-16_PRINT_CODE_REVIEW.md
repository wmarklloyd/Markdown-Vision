# Sol code review: isolated Print and post-commit Save As

Date: 2026-12-16  
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`  
Branch: `fix/large-document-search`

This is a source-level review for Luna's active 1 GB work. I did not change application code or run another large-file stress test.

## Print findings

### 1. The bounded part ends before the output DOM

`renderLargeStoredPrintDocument()` reads one source range at a time, capped by `LARGE_MARKDOWN_STREAM_CHARS`, waits for a worker acknowledgement, and sends no whole-document source string to the child renderer. The worker parses bounded pages and uses the `ready-only` context handoff for Print. This is sound for source and parser working memory.

The output side is still unbounded. In `src/web/app.js`, every `stream-page`, paragraph, source-block, code, table-row, and footnote message is converted to DOM and appended under `#printDocument`. The child keeps the full tree through `waitForPrintResources()` and `window.print()`. Print CSS forces every `.large-markdown-section` visible and removes its intrinsic containment. Plain fences eliminate highlight spans but do not bound text nodes, block nodes, or layout state. The 1 GB mixed-GFM fixture has no repeated images and only one initial disclosure, so eager images and disclosure expansion are secondary causes for this particular crash.

This matches the observed high private-memory use and makes page-size tuning, `DocumentFragment` flushing, or more source-range streaming insufficient as a 1 GB fix. Those changes still leave one complete paginated DOM.

### 2. The 5.2 GiB crash occurred before the pagination checkpoint

The high-cap physical 1 GB run had a 12 GiB private-memory cap and started with about 33 GiB free RAM / 240 GiB free temp space. The child exited with Electron reason `crashed` at a sampled peak of 5,204 MiB private / 3,968 MiB working set. The QA child installs its `window.print` summary hook before startup; that hook emits `MV_NATIVE_ISOLATED_PRINT` only when the app reaches `window.print()`. The run exited without that summary and without PDF capture. Therefore the measured crash occurred before the application's print/pagination checkpoint, during document rendering/preparation; it is not evidence of compositor failure or actual OS OOM.

The owner recovered with the 1 GB store, all 3,833 Reader sections and the tail marker intact, Print re-enabled, progress/Cancel hidden, and the Print snapshot released. Because Electron reported `crashed` rather than `oom`, the owner showed the generic “Could not open the print dialog.” text. Preserve this classification: do not label this run as confirmed OOM.

### 3. Prioritize two separate deliverables

**Near-term user experience and evidence:**

- Add phase breadcrumbs around stream completion, resource waiting, immediately before `window.print()`, and PDF completion. Record DOM child/element/text counts and child private/working-set memory during 10 MB and 100 MB DOM-preparation runs with PDF capture disabled. If compositor completion needs measurement, limit it to a 10 MB run with a strict private-memory guard. Do not run 100 MB PDF capture yet: prior review records 10 MB compositor memory above 1 GiB, while 100 MB DOM preparation alone peaked near 1.1 GiB private.
- Distinguish confirmed `oom` from an unexpected renderer crash. For `crashed`, show a localized message that says Print stopped unexpectedly and the document remains open. Avoid claiming memory exhaustion when the OS/Electron reason does not say `oom`.
- Keep the owner document, unsaved revision, and Undo/Redo available after either failure, and release the source pin and child reservation on every exit path.

**Path to bounded 1 GB output:**

- A real 1 GB solution likely needs page-wise PDF generation with a streaming PDF writer/merge stage, or another backend that does not require one whole-document Chromium DOM. The current single-document `window.print()`/`printToPDF` flow cannot provide bounded renderer memory for a 1 GB tree.
- Before retrying 1 GB PDF, prototype with 10 MB and 100 MB inputs and verify exact text/order, Markdown block and page-boundary fidelity, repeated table headers where supported, images, and footnote IDs/backlinks. Verify cancellation stops the active page, deletes partial output, releases the lease, and leaves the dirty owner draft and Undo/Redo usable.
- If the product keeps native Print as one operation, define how pagination and continuous layout are preserved across batches; do not silently print disjoint chunks with altered layout. PDF export may need a distinct, clearly named workflow if its output model differs.

Do not run another uncapped 1 GB Print attempt yet. First capture phase metrics at 10/100 MB and establish a guarded prototype path.

## Save As recovery follow-up

Luna implemented the two Save As fixes from this review:

- `OpenDocument.snapshotValid` distinguishes a trusted file snapshot from the stale prior identity left after a durable commit whose follow-up snapshot lookup failed. Regular in-place streamed Save fails closed while the snapshot is untrusted. A subsequent Save As verifies the current source against the committed content hash, brackets the hash with stable file snapshots, then adopts the refreshed snapshot for later sidecar checks. A different-target retry test and an external-source-change rejection test were added to the isolated C++ regression.
- `updateCurrentDocumentMetadata()` changes the displayed destination name and image base without mutating the Reader store's `loading`, `partial`, `batched`, or revision state. This preserves the reachable `loading:false, partial:true` state when a retained-store render fails and the user saves the draft.

`MV_PAGED_EDIT_ONLY=1 node tools/run-renderer-ui-harness.cjs` passed on this diff. It covers the committed/no-file-session Save As retry in the paged editor and the metadata-only update while Reader is partial. JavaScript syntax, scoped `git diff --check`, and `node tools/check-native-error-localization.cjs` also passed.

The native C++ isolated regression is present but unexecuted. Its normal attempt was denied while creating `dist\NativeSaveAsSnapshotRegression`; an elevated retry was rejected by automatic review because the earlier instruction prohibited building. No alternate output path was attempted. The native retry/conflict logic therefore has source review and test coverage authored, but no executed C++ regression result yet. No product build or publish was run.

## Recommended order

1. Record the confirmed pre-pagination 1 GB renderer crash and owner recovery in the acceptance plan; keep it distinct from controlled memory-ceiling aborts and actual OOM.
2. Add 10/100 MB phase diagnostics and correct unexpected-crash user messaging.
3. Run the native isolated retry/conflict regression when a focused test build is authorized; then keep it in host acceptance.
4. Prototype bounded paged-PDF generation/merge with fidelity and cancellation checks; retry a guarded 1 GB PDF only after 100 MB succeeds below the chosen cap.

## 2026-12-16 localized failure status and phase measurements

The owner now distinguishes `print_renderer_oom` from `print_renderer_stopped`: only the Electron `oom` reason uses the OOM wording; an unexpected child crash says that Print stopped and the document remains open. Simulated French `crashed` and `oom` recovery runs both passed on 10 MB fixtures. In both, the dirty owner revision and tail survived, Undo/Redo worked, Reader restoration completed, and the child reservation cleared. The crashed case showed the new French stopped-renderer text; the `oom` case retained its existing French OOM text. These were injected exit events, not real OS memory exhaustion.

The native QA harness now reports isolated child phases at `print-render`, `stream-done`, `resource-wait-complete`, `print-entry`, `pdf-capture-start`, and `pdf-resolution`. It counts DOM elements, text nodes, and total text-node characters without joining the document's full `textContent`, and records child PID plus sampled private/working-set memory. The PDF capture start and resolution phases separate Chromium pagination from the app's `window.print()` entry.

Both guarded runs used 256 KiB host reads and renderer pages, 4,096 MiB private-byte / 3,072 MiB working-set ceilings, and the child-abort recovery path; neither cap was reached. The generated temporary fixtures and PDF were removed by the runner.

| Fixture | Phases and DOM | Print result and child memory | Scope |
| --- | --- | --- | --- |
| 10,000,000-byte prose, SHA-256 `8e226458b4239111a8fc3bd26e0d7b5595bef9394a4ba7fda181d6e25f4ff582` | 39 sections, 1,307 elements, 2,496 text nodes, 9,997,390 text characters. Load/render 629 ms; Print preparation 557 ms. | `print-entry` phase peak 168 MiB private / 196 MiB WS; PDF/compositor `pdf-capture-start` peak 949 / 1,064 MiB; `pdf-resolution` sample 507 / 570 MiB. Chromium produced a 5,736,013-byte, 2,268-page PDF in 4,558 ms. | Guarded actual Chromium PDF capture; no OS dialog/spool. The compositor peak is above 1 GiB and must not be linearly extrapolated to larger inputs. |
| 100,000,000-byte prose, SHA-256 `43a110a662bf489630a9062580e000b3d894f5cb74dd64688c122827f1230034` | 382 sections, 12,988 elements, 24,829 text nodes, 99,974,371 text characters. Load/render 4,215 ms; Print preparation 3,971 ms. | `print-render` phase peak 701 MiB private / 586 MiB WS; stream completion 393 / 373 MiB; `print-entry` phase peak 617 / 550 MiB. | Preparation only. PDF capture was disabled; no 100 MB compositor attempt was made. |

These are sampled Electron process metrics, not a memory bound. The 1 GB Print preparation crash at 5,204 MiB private / 3,968 MiB working set remains open, as do bounded 1 GB PDF generation, real OS Print dialog/spool, and actual OOM recovery.

## 2026-12-16 bounded-output architecture review

### Current host contract and blocker

Normal Print remains a single WebView document and one native print job on the current hosts. Electron prepares one isolated child DOM and calls `window.print()`; the QA-only `webContents.printToPDF()` path returns the entire PDF as a main-process `Buffer` before it is written. C++ calls WebView2 `ShowPrintUI`; WPF's bridge has no print method, so the app calls `window.print()` in its WebView2; Tauri calls native `window.print()` on macOS and evaluates `window.print()` elsewhere. None of the checked host paths accepts incremental pages for the same continuing spool job. Native spool buffering was not measured, so this review makes no bounded-memory claim for it.

`renderLargeStoredPrintDocument()` bounds source reads and worker input, but it appends all rendered sections into one `#printDocument`; Print CSS exposes that full tree to layout. The output DOM/compositor is still unbounded. Electron's QA PDF buffer is a second unbounded output allocation. The repository has no PDF writer/merger dependency in Electron, Rust/Tauri, WebView2, or WPF. A page-wise PDF path therefore has no safe existing-dependency prototype, and repeated per-range Print calls would create separate jobs/dialogs with restarted pagination rather than equivalent Print.

### Recommended architecture

Defer a page-batched exporter until both a file-backed streaming PDF writer and a continuous pagination/layout model are selected. Keep native Print as the existing single-document job; introduce bounded PDF export as a distinct workflow unless a host API is proven to accept incrementally generated pages in one spool job. Do not report Print as successful after only a subset of pages.

The exporter should pin an immutable source revision plus image/resource manifest, stream parser blocks into a continuous layout state, and emit one PDF incrementally to an app-owned temporary file. The layout state must carry line wrapping and paragraph continuation, nested list/quote indentation, code-fence and long-line behavior, table rows/header policy, links/images, and footnote order/IDs/backlinks across source ranges. One writer should share fonts/resources and append page objects as output is produced; merging independent batch PDFs risks resource/object remapping and altered pagination.

Bound the current page/layout buffer, writer memory, and temporary-disk bytes separately. Report progress by completed pages, cancel current render/write work, close the file, remove partial output, and release the revision lease. Only after a valid trailer/cross-reference is written should the destination be atomically replaced. Validate exact text/order, page-boundary fidelity for mixed GFM, destination preservation on failure, cancellation cleanup, and owner edit/Undo/Redo on a guarded 10 MB prototype before testing 100 MB; do not attempt 1 GB PDF until 100 MB stays within explicit memory and disk caps.

This export can be shared at the semantic/layout layer, but its UI delivery is not the same as the native Print dialog: Electron could offer/open the completed PDF; WebView2 and Tauri currently print their live WebView. A generated PDF would need a separate OS/viewer or spool adapter, with per-host UX and dialog acceptance. No current API wiring proves that one writer can feed the existing native print job incrementally. Preserve the 10 MB guarded PDF and 100 MB preparation-only measurements above; they do not validate this proposed exporter. The authored C++ Save As regression also remains unexecuted as recorded above.
