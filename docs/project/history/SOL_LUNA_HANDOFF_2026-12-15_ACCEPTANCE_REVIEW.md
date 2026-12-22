# Sol review for Luna on large document acceptance

## Current status — 2026-12-16

The [overnight source audit](SOL_LUNA_OVERNIGHT_CODE_AUDIT_2026-12-16.md) records the Print lease race, unsaved image handling, editing context limits, and the next acceptance checks.

This summary and the final Luna update below supersede older open-gate lists in the dated review entries.

- **Verified:** isolated Electron Print now waits for persisted preferences. A focused delayed-preference run confirmed light-theme and French UI/alert fidelity in a 1 MB dense-GFM PDF.
- **Measured:** after state-preserving GFM virtualization, the 100 MB mixed-GFM run registers all 384 Reader sections (24 resident, 360 virtual) and leaves zero unregistered sections. The 12,766,952 resident-weight figure is an estimator, while the sampled process working set peaked at 573 MiB; this is not a hard memory bound.
- **Verified:** the focused browser-file Electron harness reads `Blob.slice()` ranges without calling `File.text()`, edits through the shared store, streams Save As, reopens the result, and preserves JSON as literal code. A separate 1,000,000,001-byte synthetic File-like object also passed through the real Electron file-input handler: 7,630 bounded reads, first preview within four reads (3 ms), exact tail Find, monotonic progress to 100%, and one session close. Its generator allocates only a small pattern and at most one 256 KiB chunk at a time; it is not an actual browser picker or a 1 GB Blob/string. Supported-browser picker acceptance remains open.
- **Verified:** isolated Print host cleanup is bounded if owner snapshot-release evaluation hangs or throws synchronously. A focused integration also confirms a late release cannot clear a newer Print reservation; details are recorded below.
- **Improved and measured:** ordinary block-footnote bodies now retain exact revision-pinned ranges and reparse in bounded batches. In a 10 MB worker fixture, retained definition HTML fell from 11.8 million characters to zero; a controlled larger-batch experiment was faster but raised worker memory, so the smaller cap remains. This does not bound footer DOM or Print memory.
- **Blocked safely:** Windows Print dialog/spool was not attempted because the required Computer Use `node_repl`/`@oai/sky` runtime is unavailable. No dialog/job was started and no physical printer was targeted.
- **Still open:** OS spool/pagination, staged-image transfer, actual OS memory-pressure recovery, 1 GB PDF, and non-Electron host parity. The 1 GB PDF remains unattempted due measured 10 MB compositor memory exceeding 1 GiB.

Reviewed the shared `fix/large-document-search` worktree at base `b397b26` with its local changes. This review includes subsequent Sol changes to browser import, Reader eviction, and stream sizing. The worktree does not establish individual ownership for every change. Findings are from source inspection. Benchmark figures come from previous harness runs.

## Assessment

Luna's shared range store and streamed save work are on the right track. A physical 1 GB Windows Electron file has gone through progressive open, tail Find, a formatting operation across source windows, a tail edit, in-place Save and reopen, and Undo/Redo after saving. The managed Windows Save As checks include conflict rollback and a byte-for-byte copy of a file just above 1 GB. These demonstrate useful workflows. The host coverage, Markdown fidelity, and memory results still leave release gates open. [Recorded workflows](LARGE_DOCUMENT_PLAN.md)

## Findings

1. **Closed — C++ Save As capability.** Paged editing now uses the native `beginSaveAs` streaming contract, with native code handling staged writes and destination conflicts. Automated checks passed; the real native dialog and external-conflict acceptance check remain open. [C++ save bridge](../../../native-cpp/WebViewHost.cpp#L2120) · [Editor capability check](../../../src/web/editor-ui.js#L1283)
2. **Closed — browser import editability and overlapping-session ownership.** Browser range stores can edit and stream Save As through `showSaveFilePicker`; reads have stable IDs so a superseded import cannot hide the active import's Cancel control. The focused browser-file harness passed. Real browser Save As/reopen acceptance remains open. [Browser import](../../../src/web/app.js#L4333)
3. **Closed for document-wide failure — oversized Markdown blocks.** A block larger than the parser page budget now appears as bounded, exact-source fragments; parsing resumes at the next ordinary block. This preserves content and offsets while leaving the oversized block's Markdown syntax visible for editing. Stream, Reader, and Print checks passed. [Page stream](../../../src/web/markdown-page-stream.js#L467)
4. **Closed — virtualizer recovery rejection handling.** Intersection-triggered restore errors are caught at the observer boundary, the readable fallback remains, and failed compression pages are excluded from retry loops. Focused failure-injection checks passed. [Virtualizer](../../../src/web/reader-page-virtualizer.js#L796)
5. **Open P1 — Print memory remains high.** Print builds its full document tree in an isolated Electron renderer, keeping the owner editor separate. The physical 1 GB child peaked around 2,508 MiB working set. Bound child memory or improve graceful failure recovery, then verify the real OS dialog, assets, localization, and cross-platform behavior.

## Order of work

1. Continue Print acceptance on the isolated child path. Its full DOM is still memory intensive; verify the actual OS dialog and pagination, staged image transfer, theme/locale fidelity, real memory-pressure/OOM recovery, and cross-platform behavior. Explicit child-process crash recovery is verified on the actual app path for 10 MB at early and near-complete Print progress; the service OOM-reason branch has a simulated event test. [Print path](../../../src/web/app.js#L3540) · [Renderer exit handling](../../../src/electron/renderer-failure.cjs#L16)
2. **Completed for 100 MB and 1 GB renderer page sizing — 2026-12-16.** Both four-run 128/256 KiB comparisons used alternating order, a fixed mixed-GFM fixture, the same worktree/machine within each sweep, and 256 KiB host reads. Detailed timing and phase-memory results are below. The samples do not establish a winner. Direct input latency/p95 remains unmeasured; actual Print/OOM and cross-host gates remain open. [Section metrics](../../../src/web/reader-page-virtualizer.js#L18)
3. Exercise C++ Save As through its native dialog, including external destination conflicts. Run ordinary browser open/edit/Save As/reopen and overlapping-import cancellation in a supported browser.
4. Run the Windows, macOS, Linux, WPF, C++, and Tauri acceptance matrix, including actual 1 GB read/edit/save and representative resource-pressure recovery. The current checks do not constitute a multi-host release sign-off.

## Follow-up status

Work continued in the shared `fix/large-document-search` worktree after this review. Findings 1, 2, and 4 have implementation changes and focused verification in the current worktree:

- **C++ paged Save As:** the C++ bridge now has a streamed Save As session, staged target replacement, source/destination conflict checks, managed-image handling, and post-save range-session rebind. The isolated native build and save-session smoke checks passed. The actual native dialog workflow still needs interactive acceptance.
- **Browser imports:** imported browser files now receive stable session IDs, remain range-store-backed and editable, and can stream Save As through `showSaveFilePicker`. The non-picker download fallback is bounded to 32 MiB. The focused browser-file harness passed.
- **Reader recovery:** intersection-triggered restore failures are caught at the observer boundary and preserve the fallback; failed compression pages are excluded from retry loops. The focused virtualizer harness passed, including injected first-restore and compression failures.

Finding 3 is partly addressed. `MarkdownPageStream` now emits indivisible oversized blocks as bounded exact-source pages, resumes ordinary Markdown parsing at the following block, and preserves contiguous source offsets. The Worker skips source-fallback chunks during reference collection, and Reader and streamed Print both display them as readable Markdown source. Oversized lists, tables, complex paragraphs, reference definitions, and footnotes have bounded stream tests. Reader verification covered exact content across a 1.5 MB store-backed paragraph and a 16 MiB direct-string paragraph; the full Electron renderer suite passed with an oversized table in both Reader and Print and verified that following code, references, and headings remain available.

**Print memory remains an open P1.** Oversized-block handling prevents one large structure from aborting Print, and isolation keeps the complete tree out of the owner renderer. The 1 GB child still peaks around 2.5 GiB working set. Explicit app-level renderer-crash recovery passes on a 10 MB source at 10% and 99% progress; the service's `reason: 'oom'` branch is simulated in IPC tests, but actual memory-pressure/OOM recovery is unverified.

### Verification from this follow-up

- `node tools/qa/test-markdown-page-stream.cjs` — passed; oversized structured blocks retain exact source, bounded fragments, contiguous offsets, and ordinary parsing after the block.
- `node tools/qa/test-markdown-page-worker.cjs` — passed.
- `MV_READER_PAGE_VIRTUALIZER_ONLY=1 node tools/run-renderer-ui-harness.cjs` — passed; restore/compression failures, cross-page Find, Find inside source-rendered fallback, 1.5 MB store source and 16 MiB direct source continuity.
- `node tools/run-renderer-ui-harness.cjs` — passed; full Electron renderer UI suite, including the oversized Print table, streamed save/rebind, localization, editor operations, and print cancellation/recovery.
- `node --check` on the modified Worker, page stream, app, and renderer harness passed. `git diff --check` passed; Git only reported the worktree's existing LF-to-CRLF normalization warnings.

### Arboryx typeface update

- Updated all eight Arboryx and Arboryx Mono styles in `../typefaces/Arboryx` and the app's `src/web/fonts/arboryx` assets. The M center valley and W center peak now sit at each font's OS/2 x-height (520 units).
- `tools/update-arboryx-center-joins.py` stages by default, applies only with `--apply`, and is idempotent. Its dry run now reports both joins already at 520 in every style.
- FontTools checksum loading, source/app byte equality, cmap and advance-width preservation, unchanged hinting programs, and point-level diffs all passed. In each face, exactly four point y-coordinates changed: two in M and two in W.
- Before/after visual proof: [`build/arboryx-mw-xheight-proof.png`](../../../build/arboryx-mw-xheight-proof.png). Original TTFs are backed up under `build/arboryx-xheight-backup-20261215-153058-078989/`.
- The current package version remains 2.8.92. A separate unpacked Windows verification build is at `build/arboryx-xheight-win-2.8.92/win-unpacked`; all eight embedded TTFs were extracted from `app.asar` and matched the updated app assets byte-for-byte. Existing `dist` artifacts were left untouched; no installer or release was published.

### Remaining acceptance work

1. Verify the real OS dialog and pagination; transfer staged image previews and confirm theme/locale fidelity in the isolated renderer. Test actual OOM recovery separately from the simulated OOM event. The generated 100 MB and 1 GB edit/Print/Undo/Redo/Reader-restore runs passed; memory results are recorded below.
2. Re-run alternating 128/256 KiB performance baselines on the same build, fixture, and machine; record load/render/Find/edit/save timings and memory.
3. Complete native C++ Save As acceptance. Its paged bridge already streams through staging and checks source/destination conflicts; the native dialog workflow remains unverified. The browser file picker reads bounded `Blob.slice()` ranges into the shared store. The focused Electron harness verifies small-file edit/Save As/reopen and a 1,000,000,001-byte synthetic File-like open/Find/progress/close path. Still run actual large-file picker and Save As workflows in supported browsers and verify their native picker/download behavior.
4. Run the Windows, macOS, Linux/WPF/C++/Tauri release acceptance matrix, including actual 1 GB read/edit/save and representative resource-pressure recovery. The current verification is not a multi-host release sign-off.

### Isolated Electron Print follow-up

The worktree now has an Electron isolated-renderer Print path. `src/electron/isolated-print.cjs` creates a single-use BrowserWindow with a unique in-memory partition, checks that its renderer PID differs from the source window, and brokers revision-pinned source reads in ranges capped at 256 KiB. The child reuses the existing streamed Markdown Print renderer. The parent keeps its document selected and unsaved source state intact while preparation runs. Print sessions also keep a host-side reservation around document opening so a concurrent file-session replacement cannot invalidate source reads. The module is included in the Electron package file list.

Verification now covers the integration boundary and the renderer route:

- `node tools/qa/run-electron-isolated-print-integration.cjs` passed in Electron. Its 1,048,649-unit store fixture was checked character-by-character across five bounded reads; it also verified the unique print-window preload marker, session pin release, duplicate-request rejection, host open reservation, cancellation, and cleanup after forcibly crashing the child renderer. The owner window remained alive after cancellation and renderer termination.
- `node tools/run-renderer-ui-harness.cjs` passed. The isolated-route case confirms the parent keeps unsaved editor text, disables Save/Open/New during the request, rejects a document switch, and coalesces concurrent Print requests. Existing local Print cancellation by switching documents also remains functional.
- `node tools/qa/test-open-document-store.cjs`, `node tools/qa/test-markdown-page-worker.cjs`, and `node tools/qa/test-electron-renderer-failure.cjs` passed. JavaScript syntax checks and `git diff --check` passed.
- The earlier Electron partition POC observed distinct renderer PIDs. The integration service enforces that PID check on every session before it requests a source snapshot.

The isolated Electron path and physical 100 MB/1 GB generated-prose workflows are verified; see the final Luna update below. The IPC integration fixture uses a 1 MiB store and a test child page. Still open: actual OS pagination/dialog, transfer of staged `blob:` previews, theme/locale fidelity, host Open/Save while Print is active, and app recovery from actual memory-pressure/OOM termination.

## Sol follow-up on cross-page fidelity and Print isolation

The range store is a sound foundation. Keep the existing edit and save paths and fix the following gaps in the shared worktree before using memory benchmarks as release evidence.

1. **P1, reproduced: edited Markdown can miss cross-page definitions.** The import pass sets `needsDocumentContext` once. `replaceRange()` publishes a new tree and revision without updating that flag. Reader refresh and streamed Print both consult it, so adding a definition near the end of a document can leave an earlier reference unresolved. A Node probe opened `[Jump][target]` followed by plain text, appended `[target]: https://example.com` using `replaceRange()`, and confirmed that the store flag stayed false while a fresh context probe returned true. Start with conservative, sticky invalidation when an edit can add context syntax. Inspect the edited boundary as well as the inserted text. Deletions and joins can form syntax across pieces. Run the context pass for uncertain edits and avoid scanning the whole source on each keystroke. Cover a reference and a footnote whose definitions are added on a different parser page, including undo and redo. [Store edit](../../../src/web/open-document-store.js#L814) · [Reader refresh](../../../src/web/app.js#L4327) · [Print](../../../src/web/app.js#L3464)
2. **P1: Ctrl+P and native Print can start during pending edits.** `updatePrintButton()` checks loading and editor activity, but `printCurrentDocument()` does not. The keyboard and native entry points call it directly. A store-backed draft exposes the last applied revision while paged input is still queued. Put the eligibility check in the shared entry point, or explicitly drain pending input before taking a snapshot. Then stream from a pinned revision or a captured immutable root, with a release in `finally`. The current Print reads by revision number on every chunk, and the store can evict old revisions while printing. Add a test that queues a paged edit, invokes the keyboard and native-facing entry points, and verifies the printed output or a deliberate deferral. Also exercise rapid edits during an already-started print. [Toolbar guard](../../../src/web/app.js#L3305) · [Print entry point](../../../src/web/app.js#L3698) · [Editor draft](../../../src/web/editor-ui.js#L8860) · [Revision eviction](../../../src/web/open-document-store.js#L769)
3. **P1: keep reducing and validating isolated Print memory.** The single-use Electron child, revision-pinned source ranges, distinct PID, and physical 100 MB/1 GB runs are implemented. The child still holds the complete rendered Print DOM and the 1 GB working set is about 2.5 GiB. Validate real pagination/assets/theme/locale and owner recovery after actual OOM termination; explicit child-crash recovery and simulated OOM reason cleanup are covered separately. [Page append](../../../src/web/app.js#L3572) · [Print retention](../../../src/web/app.js#L3698) · [Renderer exit handling](../../../src/electron/renderer-failure.cjs#L3)
4. **P2: remove the unused Print reference payload.** Print already reuses the worker's collected context and ignores `data.references`; the worker still clones and sends the full reference map for `stream-context-ready`. Give Print an explicit ready-only response and preserve the Reader's reference payload for Visual editing. Exercise this with a reference-heavy fixture. This reduces a transient allocation without changing the print tree. [Worker payload](../../../src/web/large-markdown-worker.js#L373) · [Print handler](../../../src/web/app.js#L3567)

Verification for this follow-up consisted of source review and the focused store reproduction. The Print races and process isolation remain to be tested. The separate root checkout has a partially edited search implementation. Continue from `large-document-search` for this handoff, where the range-store editing and Reader virtualization are already integrated.

## Luna acceptance follow-up, 2026-12-15

Findings 1, 2, and 4 now have implementation changes and focused coverage in this worktree:

1. **Edited context detection:** `replaceRange()` conservatively sets the sticky context flag when inserted text or bounded windows around either edited boundary can form reference syntax. Detection covers block quote and list prefixes because those definitions also populate the Markdown parser's document-wide reference map. The flag remains enabled across checkout-based undo and redo. Tests include a newly formed reference definition, a tail footnote definition in a multi-page source, block-quoted and list-contained definitions, split range boundaries, undo, and redo. The worker parity fixture verifies forward references declared in quote/list containers and cross-page footnote definitions. The permissive prefix may schedule a needless context pass for a code example that resembles a definition.
2. **Print edit drain and snapshot:** the shared Print entry point waits for queued paged-editor input before capturing the draft. It pins the captured store revision and reads all print chunks from that revision, releasing the pin in `finally`. A request lock prevents Ctrl+P and the direct Print API from starting duplicate drains or preparations. The toolbar remains disabled during the drain. The Electron harness checks that simultaneous requests produce one drain, a new live revision committed during print preparation does not alter the print output, the pin is released after printing, and cancellation restores the Reader.
3. **Print context transfer:** Print now asks the Worker for a ready-only context handoff. The Worker retains reference, heading, and footnote context for its own render pass without cloning the unused reference map to the renderer. Reader mode still receives its reference map for Visual editing. A reference-heavy worker test verifies both behavior and omitted payload.

**Finding 3 remains an open P1 for memory and actual OOM recovery.** The isolated child and distinct PID are implemented, and physical 100 MB/1 GB generated-prose workflows pass through the QA pagination stub. The complete Print DOM still accumulates in the child. Explicit app-level crash recovery passes on a 10 MB source, and the service's simulated OOM-reason cleanup passes; real memory exhaustion and actual OS-dialog acceptance remain open. Do not treat Print as low-memory or OS-dialog accepted for 1 GB.

### Print-isolation implementation notes from source review

- `src/electron/main.cjs` owns window creation and `documentSessions` currently holds one active file session per `webContents`. The Electron preload has range-read IPC but no print-window or print-range IPC. Electron currently reaches `window.print()` from the active renderer.
- Reuse the existing streamed Worker and print DOM code in a secondary Electron window. Have the owner renderer return only snapshot metadata and a revision lease. The child should request source ranges through a token-checked, backpressured IPC path capped at 256 KiB. Do not transfer or join the complete source text in the main process.
- `showDocument()` always starts the Reader stream for a store-backed source. Add an explicit deferred-render option for the child so it can set `currentDocument` without building a second Reader tree, then call the existing store Print preparation locally.
- Create the child with a unique in-memory Chromium partition and require `child.webContents.getOSProcessId() !== owner.webContents.getOSProcessId()` before sending document data. Report preparation progress to the owner and make Cancel destroy the child and release the snapshot lease through one cleanup path.
- A parent document switch currently closes its native range session. Either disable Open/New/Close until the child finishes or extend native sessions to keep the pinned source readable. Staged image previews use blob URLs owned by the parent renderer, so image-preview transfer/resolution needs a deliberate path. Pass the same name, `imageBase`, theme, locale, and print labels.
- Acceptance must terminate the child during preparation, verify the parent editor and Undo/Redo still work, and prove exact output from an unsaved pinned revision. Record both renderer PIDs and per-process private bytes for 100 MB and 1 GB.

### Verification for this follow-up

- `node tools/qa/test-open-document-store.cjs` — passed after adding block quote/list and footnote context cases.
- `node tools/qa/test-markdown-page-worker.cjs` — passed; forward references from block quotes and lists, cross-page footnotes, and ready-only Print handoff preserve parser parity.
- `node tools/run-renderer-ui-harness.cjs` — passed after the Print request lock, revision pin, and cancellation changes. The suite covers Ctrl+P and direct Print during a deferred paged edit drain, then advances the live store during a delayed print read and confirms output comes from the pinned revision.
- `node tools/qa/test-electron-renderer-failure.cjs` — passed; existing OOM cleanup/recovery prompt behavior remains intact. This does not simulate killing an isolated Print renderer because that renderer does not exist yet.
- `node --check` on changed JavaScript files and `git diff --check` — passed. Git reports only existing line-ending normalization warnings.

### Exploratory page-size comparison

The Worker benchmark now accepts `--input-chunk-chars` so parser page size and incoming chunk size can match. On one sequential 50,000,000-character mixed-prose/footnote fixture, both modes produced the same 91.27 million HTML characters in two passes:

| Chunk/page size | Total | First rendered page | JS heap | Process RSS | Pages per pass |
|---|---:|---:|---:|---:|---:|
| 128 KiB | 14.63 s | 7.06 s | 58 MiB | 206 MiB | 382 |
| 256 KiB | 18.80 s | 8.43 s | 104 MiB | 299 MiB | 191 |

This synthetic Worker-only run favors 128 KiB for both time and sampled memory, despite twice the page count. It does not include Electron IPC, DOM/layout, Reader virtualization, Find, editing, or Save. Keep 256 KiB unchanged until a repeatable physical 100 MB and 1 GB Electron A/B measures those user-visible paths, input delay, and phase memory.

### Remaining work from this handoff

1. Verify the OS print dialog/spool, theme, locale, and external assets through the isolated path. Chromium PDF pagination is now covered through 10 MB; the OS dialog and 1 GB PDF remain unverified.
2. Exercise owner recovery under real memory pressure/OOM, preserving dirty state, visible status, and Undo/Redo. Explicit forced child termination already passes in the app harness, and the service OOM-reason branch passes a synthetic event test.
3. Compare 128 KiB and 256 KiB stream-size runs against the same fixture and machine, with load, render, Find, edit, save, memory, and input-delay measurements.
4. Complete native C++ Save As dialog/conflict acceptance, browser-file open/edit/Save As/reopen checks, and the Windows/macOS/Linux/WPF/C++/Tauri matrix.

## Luna physical isolated-Print acceptance update — 2026-12-15

This update supersedes the older statements above that isolated Print or the physical 100 MB/1 GB runs were still outstanding. The Electron app prepares Print in a separate renderer, and the physical 100 MB/1 GB workflow checks use generated prose fixtures and replace `window.print()` with a QA stub. That workflow did not exercise OS printing; the later Chromium PDF compositor follow-up below verifies pagination at 1 MB and 10 MB.

- **100 MB full edit/Print/restore:** `MV_NATIVE_DOC_PRINT=1 node tools/qa/run-large-document-100mb-native-check.cjs 100000000 prose` passed. The child prepared 382 sections in 4.059 s, printed the unsaved `MV-FIXTURE-EDITED` revision, and had a sampled peak of 702 MiB private bytes / 590 MiB working set. The owner kept the same dirty document and revision, had an empty Print DOM, and remained available for Undo/Redo and source-backed Reader restoration. Owner sampled working-set peak was 434 MiB; the returned Reader had 25 resident and 356 virtual pages. No child or owner renderer errors were reported.
- **10 MB mixed-GFM Print:** `MV_NATIVE_DOC_PRINT=1 node tools/qa/run-large-document-100mb-native-check.cjs 10000000 mixed-gfm` passed after the child summary asserted table, task checkbox, nested list, blockquote, GFM alert, and fenced code. It rendered 39 sections in 572 ms, kept the unsaved edited tail and completed progress at 100%; sampled child peak was 151 MiB private bytes / 190 MiB working set.
- **1 GB full edit/Print/restore:** `MV_NATIVE_DOC_PRINT=1 node tools/qa/run-large-document-100mb-native-check.cjs 1000000000 prose` passed. The child prepared 3,818 sections in 38.664 s, preserved the unsaved edited tail, and peaked at about 3,091 MiB private bytes / 2,508 MiB working set. The owner stayed on the same dirty revision; Undo/Redo worked after Print, and Reader restoration returned from the store with 24 resident / 3,793 virtual pages. Owner restore peak was about 512 MiB private bytes / 529 MiB working set. This is successful workflow evidence, not a low-memory result.
- **App-level explicit child-crash recovery passes; OOM recovery remains open.** The new real-app harness loads the actual Markdown Vision parent and isolated Print child, without querying process-memory metrics. On a 10 MB source, it forcefully crashed the child at progress `0.2076` (the first update above the 10% threshold) and `0.99`. Both runs received `render-process-gone` with reason `crashed` / code 2, showed the Print failure message, released the owner reservation, and kept the main-process heartbeat advancing. The owner remained dirty on the same document, revision, and tail; Undo returned to the clean saved baseline, Redo restored the exact dirty tail, Reader restoration worked, and the status cleared. Each run completed in about 8 seconds. The original synchronous service cleanup passes these tests, so no product cleanup change was retained. The first diagnostic attempt waited incorrectly for Undo to remain dirty after it had returned to the saved baseline; correcting that QA predicate resolved the apparent stall. The prior broad-harness hang is not reproduced here, so its exact cause remains unconfirmed.
- **Other open Print gates:** verify the actual OS dialog/spool, staged image transfer, and macOS/Linux parity. Theme/locale fidelity is verified in the 2026-12-16 follow-up below. The OS dialog/spool check is blocked because this session lacks the `node_repl` + `@oai/sky` runtime required by the Windows Computer Use skill; no dialog or print job was started, the Windows default printer was not changed, and no Brother/physical printer was targeted. A 1 GB PDF was not attempted because the measured 10 MB compositor peak already exceeds 1 GiB. Electron currently does not expose `stageImage`, so the editor hides Insert Picture there; staged `blob:` previews are not a user-reachable Electron Print case. The isolated child still builds a complete Print DOM and its 1 GB stubbed workflow sampled over 2.4 GiB working set.

`node tools/run-renderer-ui-harness.cjs`, the isolated Print IPC integration, syntax checks, and `git diff --check` passed during this follow-up. The physical 100 MB and 1 GB assertions cover dirty source preservation, post-Print Undo/Redo, and Reader restore. No release or package was published.

### Owner-cancel acceptance follow-up

`MV_NATIVE_DOC_PRINT=1 MV_NATIVE_DOC_CANCEL_PRINT=1 node tools/qa/run-large-document-100mb-native-check.cjs 10000000 mixed-gfm` passed in the physical Electron app. The first launch hit Chromium's managed-environment Mojo access denial; the elevated retry completed. At child progress `0.2076`, the harness clicked the actual owner `#cancelPrint` button and confirmed it was visible and enabled. No completed pagination summary was emitted. The owner reservation cleared; Print was re-enabled; status text, status container, progress, and Cancel control were cleared. The owner retained the exact same dirty source tail, document ID, length, and revision. Undo restored the prior plain tail; Redo restored the exact edited tail; switching back to Reader restored the source-backed document with 24 resident pages. The cancellation phase took 255 ms and sampled the isolated child at 81 MiB private / 138 MiB working set. The end-to-end harness finished with no owner or child renderer errors.

This checks app-level user cancellation and recovery. It does not verify the OS print dialog/pagination, image transfer, theme/locale fidelity, OOM recovery, or non-Electron hosts.

### Explicit child-crash recovery follow-up

`node tools/qa/run-electron-app-print-crash-recovery.cjs` passed at both 10% and 99% progress against a generated 10,000,000-byte file, using the real app page for both owner and child. The harness disabled hardware acceleration but did not sample `app.getAppMetrics()` or process memory. At the early threshold, the first progress update was `0.207618`; the late threshold was exactly `0.99`. Both runs observed child exit `crashed` / code 2, immediate owner error status and reservation release, unchanged dirty tail/revision, clean Undo, exact Redo, and successful source-backed Reader restoration. The main-process heartbeat remained active throughout. `node tools/qa/run-electron-isolated-print-integration.cjs` also passed on the final synchronous cleanup implementation. The suspected production reentrancy issue was tested by deferring `finish()` from `render-process-gone`, but both early/late app tests also passed after restoring synchronous cleanup, so the speculative change was reverted. This validates explicit renderer termination, not OOM or actual OS printing.

### Simulated Print OOM event and localized recovery — 2026-12-15

`$env:MV_APP_PRINT_CRASH_REASON='oom'; $env:MV_APP_PRINT_PREVIEW_LOCALE='fr'; $env:MV_APP_PRINT_CRASH_AT='0.1'; node tools/qa/run-electron-app-print-crash-recovery.cjs` passed in the real app owner/isolated-child workflow. The harness emitted Chromium's `render-process-gone` event with `reason: 'oom'`; it did not exhaust memory. At child progress `0.1817`, the French owner showed `Le processus de rendu d’impression isolé a manqué de mémoire.`, released the Print reservation, and retained the exact dirty document ID, revision, length, and tail. Undo/Redo restored the original and dirty tails, and Reader restoration succeeded with 39 pages and 25 resident. The harness recorded `actualMemoryPressure:false` and kept its main-process heartbeat active.

Isolated Print failures now cross IPC as stable error codes. The renderer maps the OOM code to the localized catalog source; other failure codes use the existing localized generic Print failure text. `node tools/qa/run-electron-isolated-print-integration.cjs` passed bounded range reads, cancellation, child crash, and simulated OOM cleanup. Catalog/export checks passed for all 21 locales. This validates the synthetic OOM-event UI and recovery path only; actual operating-system OOM remains open.

### Physical 100 MB host-read and renderer-page A/B — 2026-12-15

Command (run outside the sandbox after Electron's Chromium Mojo channel was denied inside it):

```powershell
$env:MV_NATIVE_DOC_READ_CHUNK_SWEEP='131072,262144'
$env:MV_NATIVE_DOC_RENDER_CHUNK_SWEEP='131072,262144'
node tools/qa/run-large-document-100mb-native-check.cjs 100000000 mixed-gfm
```

The runner created one 100,000,000-byte mixed-GFM fixture, saved a baseline copy, restored it between each Electron run, and verified SHA-256 `b1fb692f2a60bde258c5226ac5330c3df677bc4116a41f07871baef1da69560f` before every run. The test-only session factory varied host read size; the renderer-page override is accepted only from the native QA preload and only for 128 or 256 KiB. Production defaults remain 256 KiB. All three configurations passed progressive open, tail Find, cross-window format/edit, streamed Save/rebind, Undo/Redo, and uncached reads, closed the native session once, and reported no renderer errors.

| Host read / renderer page | First content | Open and render | Tail Find | Range reads | Peak sampled owner working set | Reader sections / registered pages | `estimateSectionMetrics` profile |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 128 / 256 KiB | 216 ms | 5.309 s | 1.981 s | 4,582 | 551 MiB | 384 / 290 (24 resident) | 384 calls, 336 ms self-time, 85,717 nodes |
| 256 / 256 KiB | 202 ms | 5.018 s | 2.273 s | 2,294 | 547 MiB | 384 / 290 (24 resident) | 384 calls, 367 ms self-time, 85,717 nodes |
| 256 / 128 KiB | 202 ms | 5.283 s | 1.999 s | 2,294 | 586 MiB | 776 / 682 (24 resident) | 776 calls, 513 ms self-time, 85,325 nodes |

The 128 KiB renderer page size roughly doubled page count and `estimateSectionMetrics` calls, raised its measured self-time from 367 ms to 513 ms, and raised peak sampled working set by about 39 MiB in this run. It did not improve first-content time and was slightly slower to finish rendering. A 128 KiB host read size doubled native range calls without reducing transferred bytes or memory; its first-content and open/render times were 14 ms and 291 ms slower in this sequential run. Keep these as directional single-run measurements: OS cache state and run order were not controlled, and no direct p95 typing/input latency was measured. The recorded 27.5–49.3 ms figure is sampled event-loop delay, not input response time.

The QA profile measured `getComputedStyle` and parent-width reads below 1 ms total per run; those calls did not dominate this fixture. The original A/B profile recorded eligible pages only. The 2026-12-16 baseline rerun below adds an estimate for the 94 sections outside registered-page stats; that weight uses the virtualizer's section estimator and is not a measured allocation or a total Reader DOM/process-memory bound.

### Chromium PDF compositor verification — 2026-12-15

The native Electron QA harness now calls `webContents.printToPDF()` on the isolated child before the `finish` IPC closes it. Its test-only `window.print()` stub suppresses exactly the app's terminal `#printDocument.replaceChildren()` cleanup so the real compositor can consume the prepared tree; production cleanup remains unchanged. The harness captures child DOM state after each `beforeprint` handler and requires the revision-pinned content to remain present. `printToPDF` observed two callbacks; both retained all prepared sections and text. The production `beforeprint` handler now preserves an existing store-backed Print tree only when it belongs to the current revision-pinned snapshot or prepared cache. Otherwise it still invokes the legacy string renderer. `MV_BEFOREPRINT_FALLBACK_ONLY=1 node tools/run-renderer-ui-harness.cjs` passed for an unprepared small content document, confirming its direct `beforeprint` fallback still renders.

- **1 MB prose:** `MV_NATIVE_DOC_PRINT=1 MV_NATIVE_DOC_PRINT_ONLY=1 MV_NATIVE_DOC_PRINT_TO_PDF=1 node tools/qa/run-large-document-100mb-native-check.cjs 1000000 prose` passed. Chromium produced a 617,058-byte PDF with 228 pages. Store Print preparation took 236 ms and PDF composition 489 ms. The isolated child peaked at 151 MiB private bytes / 216 MiB working set. Both `beforeprint` observations retained 4 sections and 999,693 text characters.
- **10 MB prose:** the full dirty-editor Print workflow passed and produced a 5,740,099-byte, 2,268-page PDF in 5.343 s of compositor time. The full click-to-owner-release interval was 6.081 s, including PDF composition. Child peak was 969 MiB private bytes / 1,087 MiB working set. Owner dirty state, Undo/Redo, and source-backed Reader restoration remained correct.
- **10 MB mixed GFM:** `MV_NATIVE_DOC_PRINT=1 MV_NATIVE_DOC_PRINT_ONLY=1 MV_NATIVE_DOC_PRINT_TO_PDF=1 node tools/qa/run-large-document-100mb-native-check.cjs 10000000 mixed-gfm` passed. Chromium produced a 5,198,044-byte PDF with 2,328 pages in 5.119 s; streamed DOM preparation took 688 ms. The child peak was 973 MiB private bytes / 1,119 MiB working set. The 39-section/9,994,594-character output preserved the first and tail markers, table, task, nested list, quote, alert, and fenced code; progress reached 100% and the native read session closed once.

The 1 MB and 10 MB fixtures produce roughly ten times as many PDF pages when source size increases tenfold (228 to about 2,300), while isolated child working set rises from about 216 MiB to 1.1 GiB. Across these samples, the increase is roughly 0.4 MiB per additional PDF page after a substantial fixed baseline. A linear projection to a 1 GB prose PDF would imply roughly 90–100 GiB of compositor memory; this is only a warning from three measurements, not a capacity guarantee. **Do not run a 1 GB PDF or claim Print is memory-bounded.** Optimize pagination/DOM working-set growth or add an explicit user-facing limit with a recoverable failure path before attempting that scale. The isolated child keeps the owner renderer separate; tested explicit child crashes and a simulated OOM event preserve the owner's dirty revision and Undo/Redo. Actual OS memory exhaustion/OOM, the actual OS dialog/spool, the 1 GB PDF, staged-image transfer, and non-Electron hosts remain open. The theme/locale fidelity gate is covered by the 2026-12-16 follow-up below.

### Owner cancellation during Chromium pagination — 2026-12-15

`MV_NATIVE_DOC_PRINT=1 MV_NATIVE_DOC_PRINT_TO_PDF=1 MV_NATIVE_DOC_CANCEL_DURING_PDF=1 node tools/qa/run-large-document-100mb-native-check.cjs 10000000 mixed-gfm` passed. The QA main process started `webContents.printToPDF()` on the isolated child, confirmed the compositor promise was still pending, then queried and clicked the real owner `#cancelPrint` control. At the click, owner progress was exactly `1`; the progress bar and status were visible, Cancel was visible/enabled, and the click was accepted. Chromium's PDF promise rejected 66 ms after cancellation (`Failed to generate PDF: Printing failed`); no completed PDF was kept. The child window was destroyed and the owner Print reservation released.

The owner stayed responsive to status reads and the click. It retained the same dirty 10,000,010-unit document at revision 2 with the exact unsaved `MV-FIXTURE-EDITED` tail. After cancellation, Print was re-enabled and status, progress, and Cancel were cleared. Undo restored the preceding tail and Redo restored the exact bold edit at revision 4; Reader restoration then completed with 24 resident pages and the edited tail intact. The run reported no renderer errors. This verifies app-level cancellation during a 10 MB Chromium compositor operation, not OS-dialog cancellation or recovery from real memory exhaustion. The 1 GB PDF remains unattempted.

### Historical Reader compression failure recovery audit — 2026-12-15 (superseded)

> **Implementation update:** the requested source-backed compression-failure fallback is implemented and verified; the P1 status and next-step recommendations below are superseded by this update.

When gzip compression fails, the virtualizer validates an exact bounded `[sourceStart, sourceEnd)` read against the current document store and revision, then rechecks viewport, focus, selection, pins, DOM membership, bounds, and interactive content. Eligible pages are replaced with a small shell that preserves heading and fragment anchors and announces the low-memory Markdown-source view. On intersection, the page loads exact raw Markdown into a labeled source view; on scroll-out, that text is released and the shell returns without another compression attempt. Resident accounting uses the bounded source text estimate while the plain fallback is visible.

Focused coverage verifies exact source/Find and fragment restoration, rich-DOM resident-weight reduction, scroll-out shell restoration without retry, asynchronous focus and selection changes, stale range/revision failure, and unbounded/interactive-page preservation. The focused virtualizer Electron harness passed, followed by the full renderer UI harness. Generated localization, native error localization, JavaScript syntax, and `git diff --check` passed.

The fallback intentionally shows raw Markdown without rendered GFM styling. It applies only to registered pages of at most 512 Ki source characters with a current store revision. It reduces rich-DOM residency but is not a hard process-memory cap: visible source fallback pages, pages inside the observer margin, and ineligible large or interactive content can still exceed the estimate. Rich restoration would need revision-pinned parser context for references, footnotes, and other cross-page constructs. Real OS memory exhaustion remains unverified.

**Historical note (superseded):** Earlier compression failures left the rich page resident. The source-backed shell fallback above addresses that case; its narrower memory limitations are documented immediately before this note.

The remaining risk is narrower: visible or observer-margin raw-source pages and content excluded from virtualization can still exceed the estimate. The fallback is a graceful degradation, not a hard process-memory cap; GFM rendering, full accessibility traversal, and real operating-system OOM recovery remain separate acceptance work.

### Safe Windows Print dialog/spool and fidelity follow-up — 2026-12-16

**Windows Print dialog/spool remains unverified and was not attempted.** The installed printer inventory includes `Microsoft Print to PDF` (`Microsoft Print To PDF` driver, `PORTPROMPT:`), as well as Brother devices. The Windows Computer Use skill requires a `node_repl` session with `@oai/sky`; neither runtime/tool is exposed in this session, and the read-only window inventory showed no targetable dialog. I therefore could not deterministically verify the selected printer or output path before submission. No print dialog was opened, no job was submitted, the system default printer was not changed, and no Brother/physical printer was targeted. Resume this gate only with the supported Computer Use runtime, verifying `Microsoft Print to PDF` and a unique temp output path before confirming the spool job.

**Theme and interface-locale fidelity passed in isolated Electron Print.** The child now awaits the in-flight `preferencesReady` promise before snapshot/render, preventing a fresh partition from printing with the default theme while its persisted preferences are still loading. The focused QA fixture uses an in-memory light theme and French UI, delays the isolated child's `preferences:get` response by 250 ms, and asserts the prepared Print output still matches the owner. Command:

```powershell
$env:MV_NATIVE_DOC_PRINT='1'
$env:MV_NATIVE_DOC_PRINT_ONLY='1'
$env:MV_NATIVE_DOC_PRINT_TO_PDF='1'
$env:MV_NATIVE_DOC_PRINT_FIDELITY='1'
node tools/qa/run-large-document-100mb-native-check.cjs 1000000 dense-gfm
```

The pass produced a 643,922-byte PDF with 236 pages; Print preparation took 482 ms and Chromium composition 500 ms. The child peak was 158 MiB private / 222 MiB working set. Owner and child both used `data-theme=light`, background `#e5dfd1`, and French (`fr`). The prepared status was `Imprimer le document`; the rendered alert contained `Conseil` and carried `lang=fr`. Table, task, nested list, blockquote, alert, and code were all present. Preferences were deliberately delayed so this run covers the startup race, not merely the fast IPC case. This is a renderer/PDF assertion; it does not verify the Windows printer dialog or spooler.

**Previously omitted Reader section weight is now estimated.** `snapshotRendererState()` sums `ReaderPageVirtualizer.windowSections[].estimatedResidentBytes` for pages not marked `readerVirtualizerRegistered`. A 100,000,000-byte `mixed-gfm` workflow passed open, progressive render, tail Find, cross-window format/edit, streamed Save/rebind, Undo/Redo, and uncached reads with fixture SHA-256 `b1fb692f2a60bde258c5226ac5330c3df677bc4116a41f07871baef1da69560f`. First content appeared in 202 ms; open/render took 4.914 s; tail Find took 2.341 s; sampled maximum event-loop delay was 23.6 ms (not a direct input-latency measurement). Peak sampled renderer working set was 618 MiB during Find, and there were no renderer errors.

At the open/render snapshot, 290 sections were eligible registered pages (25 resident, 265 virtual), with 13,220,064 estimated resident bytes. Another 94 sections were unregistered/ineligible; the same estimator assigned them 53,433,290 bytes (about 50.95 MiB). This is a model estimate, not measured memory; interactive/large exclusions and platform DOM allocation can differ. It closes the prior instrumentation gap while leaving the weighted total DOM/process memory cap open.

Remaining Print gates: Windows dialog/spool automation, actual OS memory-pressure recovery, a 1 GB compositor PDF, staged-image transfer, and non-Electron host parity. The 1 GB PDF remains intentionally unattempted because the 10 MB Chromium compositor reached roughly 1.1 GiB working set.

### GFM page eligibility and state-preserving virtualization â€” 2026-12-16

The previous 100 MB snapshot had 94 unregistered GFM sections and assigned them 53,433,290 estimated bytes. A QA-only overlap profile found that all 94 sections contained a disabled task checkbox, an ordinary `<pre>`, app-generated code language/copy controls, and a table scroller; one section also contained `<details>`. No media was present. The old eligibility predicate checked interactive content before `<pre>` and table structure, so its exclusive rejection counts were 93 sections / 52,858,502 estimated bytes for controls and 1 / 574,788 for `<details>`. These features overlap in every section; the profile cannot attribute the estimate to one control or structural feature. The byte values are the virtualizer's DOM model estimate, not measured allocation.

The virtualizer admits sanitized disabled task checkboxes, the app's own code-language selectors/copy buttons, nested sanitized `<details>`/`<summary>`, ordinary rendered `<pre>` blocks, and table scrollers. It still rejects media, unknown/enabled controls, orphan summaries, and sections with more than 4,096 restorable state nodes. Before eviction it captures checkbox checked state, code-language selection, every nested disclosure's `open` state, and scroll offsets for ordinary `<pre>` and `.markdown-table-scroll`; on restore it rebinds language-select listeners from each `<pre>`'s `data-code-info` and reapplies captured state. The low-memory raw-source shell uses the same safe-content predicate and remains exact-range/revision validated. The raw-source view is explicit and bounded; it does not claim rendered GFM styling while visible.

`MV_READER_GFM_VIRTUALIZER_ONLY=1 node tools/run-renderer-ui-harness.cjs` passed. It verified disabled task state, selected code language and its restored change listener, copy control presence, table and code horizontal scroll offsets, nested detail states `[open, closed]`, and a revealed spoiler's `.revealed`/`aria-expanded="true"` state after eviction/restoration. The restored spoiler still toggled with both Enter and click. It rejected an unknown button, orphan `<summary>`, and media. An injected compression failure produced the exact Markdown source fallback, including the literal `<details>` and spoiler markup; scrolling out returned to the shell without retry, and scrolling back restored the exact source. The existing `MV_READER_PAGE_VIRTUALIZER_ONLY=1` regression passed after the details-specific change, covering compression fallback, source-backed code, and cross-page Find. The complete `node tools/run-renderer-ui-harness.cjs` passed after the details change, including localization, document lifecycle, Save/Save As, Print preparation/cancel, editor formatting/history, and large-document Find. The final spoiler addition was test-only; the focused GFM command was rerun and passed.

The final physical command was:

```powershell
$env:MV_NATIVE_DOC_PRINT='0'
node tools/qa/run-large-document-100mb-native-check.cjs 100000000 mixed-gfm
```

It passed on the 100,000,000-byte mixed-GFM fixture (SHA-256 `b1fb692f2a60bde258c5226ac5330c3df677bc4116a41f07871baef1da69560f`): progressive open, tail Find, cross-window format/edit, streamed Save/rebind, Undo/Redo, uncached reads, and one native session close, with no renderer errors. First content appeared in 201 ms; render completed in 4.868 s; tail Find took 2.394 s. The maximum sampled event-loop delay was 22.6 ms, not a direct typing/input-latency measurement. Peak sampled owner working set was 573 MiB during Reader open/render (436 MiB during Find in this run). The virtualizer registered all 384 sections, with 24 resident / 360 virtual and 12,766,952 estimated resident bytes; unregistered-section count and modeled weight were both zero. The earlier 53,433,290-byte excluded-section estimate was only the virtualizer model. These estimates are not process-memory measurements; actual peak working set varied across runs, and no controlled before/after measurement isolates these DOM nodes.

Remaining Reader eligibility risks are media playback/embedded content, unknown controls, sections above 512 Ki source characters, and the 4,096-state-node cap. The 573 MiB process peak is still not a hard memory bound. This update does not change the prior 1 GB Print, actual OS OOM, printer dialog/spool, or non-Electron host gates.

### Revision-aware Markdown context follow-up — 2026-12-16

Paged source formatting now consumes parser-derived context intervals from the active render worker. The worker reports code/fence, table, quote/list, HTML, inline-code, link and footnote-reference ranges, reference-definition lines and one-line titles, and footnote-definition prefixes/bodies. Large parser-unsafe source blocks are marked unknown. Missing or malformed page metadata, per-page range overflow (2,048 entries), global range overflow (100,000 entries), stale revisions, and edit-log overflow (512 retained edits) fail closed. Safe formatter-generated bold/italic/strike intent remains valid across paged Undo/Redo; manual syntax edits mark the affected paragraph uncertain, and structural edits invalidate the suffix. Quote/list/table/footnote-body inline operations are restricted to single lines away from container prefixes, table delimiters/alignment rows, and footnote prefixes.

The focused regression also found and fixed two offset-sensitive cases. First, a generated table link now escapes label pipes as `\\|` and encodes destination pipes as `%7C`; the Electron test parses the result and verifies one body row with three cells and the encoded URL. Second, the local-syntax uncertainty interval now shifts its end into the post-edit coordinate space when the formatter expands Markdown. The fixture includes a resolved footnote reference and verifies that it is classified as a link rather than ordinary prose.

Passing checks on this snapshot:

- `node tools/qa/test-markdown-context-index.cjs`
- `node tools/qa/test-paged-source-editor.cjs`
- `node tools/qa/test-markdown-page-worker.cjs`
- `$env:MV_PAGED_MARKDOWN_CONTEXT_ONLY='1'; node tools/run-renderer-ui-harness.cjs` (focused Electron context regression; elevated retry required because the normal sandbox hit Chromium Mojo access denial)
- `node tools/run-renderer-ui-harness.cjs` (full Electron renderer harness, final clean run passed)
- `node --check` for the changed source, worker, and harness JavaScript plus `git diff --check`

This is not complete formatting parity. Context is conservative: link/image/inline-code ranges may cover an entire parsed paragraph; unknown and source-fallback blocks remain blocked; only one-line indented reference titles are explicitly marked; footnote continuations remain unknown; and after a syntax edit the affected paragraph stays disabled until parser context is rebuilt. Context index/overflow limits and small-window edges also intentionally disable operations. An initial full run timed out while evaluating the narrow toolbar for `pt-br`; the locale-only suite passed, and a clean full rerun then passed after a render-only store fixture without a revision was correctly excluded from index construction. Shipping-host builds and physical large-file workflows were not rerun for this context-only follow-up. Do not treat it as closing the broader 1 GB editing or cross-platform acceptance gates.

The final focused Electron pass also verifies exact toolbar follow-up behavior: a newly created inline link and supported inline-code span remain editable/removable through their parser-backed commands, while unrelated commands remain disabled for the locally uncertain paragraph. Underline, highlight, spoiler, superscript, and subscript can be toggled off when the full generated wrapper remains selected. A body-only Markdown selection is deliberately disabled and leaves source unchanged because `sourceHtmlMark()` would nest another wrapper. Rebuilding parser context in Reader does not change this safety rule; select the complete raw wrapper in Markdown to toggle it, or use Visual mode for body-level selection. Complete fenced blocks can be toggled off only when the worker supplied both parsed delimiter ranges in the current source window; clipped, incomplete, or unknown fences stay blocked. These tests do not establish general HTML-mark selection semantics or structural-command parity.

### Alternating 100 MB renderer page-size A/B — 2026-12-16

The final captured four-run sequence used one 100,000,000-byte `mixed-gfm` fixture (SHA-256 `b1fb692f2a60bde258c5226ac5330c3df677bc4116a41f07871baef1da69560f`), the same shared worktree at `b397b267853ba5488117def7be6277142ea5c57b`, and fixed 256 KiB native file reads. Renderer page sizes alternated 128, 256, 128, 256 KiB. The existing app process PID 13740 was left running and untouched throughout. Command:

```powershell
$env:MV_NATIVE_DOC_READ_CHUNK_BYTES='262144'
$env:MV_NATIVE_DOC_RENDER_CHUNK_ORDER='131072,262144,131072,262144'
$env:MV_NATIVE_DOC_SUMMARY_ONLY='1'
$env:MV_NATIVE_DOC_PRINT='0'
node tools/qa/run-large-document-100mb-native-check.cjs 100000000 mixed-gfm
```

Each run passed open/render, tail Find, cross-window edit/format, streamed Save/rebind, Undo/Redo, uncached reads, and session cleanup; all `rendererErrors` arrays were empty. Every run made 2,294 native range reads totaling 600,524,298 bytes. The runner verified the same fixture hash before each child, restored the baseline file between runs, and printed `Temporary native benchmark fixture and summaries were removed.` on completion.

| Run | Renderer page size | First content | Open/render | Tail Find | Edit/format | Streamed Save | Sampled event-loop delay | Max sampled working set | Pages (resident / virtual) | Estimated resident page weight |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 128 KiB | 205 ms | 5,368 ms | 1,894 ms | 21 ms | 1,337 ms | 15.1 ms | 507 MiB | 776 (24 / 752) | 6,461,326 B |
| 2 | 256 KiB | 205 ms | 5,103 ms | 2,162 ms | 25 ms | 1,369 ms | 25.1 ms | 552 MiB | 384 (24 / 360) | 12,766,952 B |
| 3 | 128 KiB | 228 ms | 5,668 ms | 2,654 ms | 21 ms | 1,390 ms | 32.5 ms | 533 MiB | 776 (24 / 752) | 6,461,326 B |
| 4 | 256 KiB | 209 ms | 5,237 ms | 2,028 ms | 22 ms | 1,398 ms | 28.6 ms | 588 MiB | 384 (24 / 360) | 12,766,952 B |

Two-run means were: 128 KiB — first content 216.5 ms, open/render 5,518 ms, Find 2,274 ms, edit/format 21 ms, Save 1,363.5 ms, sampled event-loop delay 23.8 ms, and max sampled working set 520 MiB; 256 KiB — 207 ms, 5,170 ms, 2,095 ms, 23.5 ms, 1,383.5 ms, 26.85 ms, and 570 MiB respectively. These small samples vary by run and do not establish a winning page size. The event-loop figure is a responsiveness proxy, not measured typing/input latency. `estimated resident page weight` is the virtualizer model, not process memory; all sections were registered in these runs. The per-phase process-memory maxima (private/working-set MiB), in order open/render, Find, editor hydration, cross-window selection/format, tail Find/edit, streamed Save/rebind, post-Save undo/redo, uncached reads, were:

| Run | Per-phase private / working-set maxima (MiB) |
| --- | --- |
| 1, 128 KiB | 465/507, 448/502, 348/415, 314/382, 325/393, 381/421, 382/422, 383/423 |
| 2, 256 KiB | 530/552, 373/435, 377/441, 306/375, 348/417, 428/468, 429/470, 430/470 |
| 3, 128 KiB | 502/533, 346/403, 314/382, 292/360, 278/347, 332/371, 333/372, 334/373 |
| 4, 256 KiB | 569/588, 389/445, 325/393, 313/383, 371/440, 439/480, 409/450, 410/450 |

The measured `estimateSectionMetrics()` work was 776 calls / 304.8 ms self-time for 128 KiB run 1, 384 / 186.3 ms for 256 KiB run 2, 776 / 323.8 ms for run 3, and 384 / 194.8 ms for run 4. Computed-style and width reads were each below 2 ms per run. These results provide a 100 MB renderer-page baseline, not broad 1 GB acceptance. Direct p95 input latency remains unmeasured; full 1 GB Print, supported-browser, host-parity, and resource-pressure gates remain open.

### Resource-guarded physical 1 GB renderer page-size A/B — 2026-12-16

The same physical mixed-GFM workflow was repeated at 1,000,000,000 bytes with renderer pages alternating 128/256/128/256 KiB and native reads fixed at 256 KiB. All runs used worktree HEAD `b397b267853ba5488117def7be6277142ea5c57`. Fixture SHA-256 was `5f946421fa406191c66251a3c082fae6a67a4b9ca2c770ac9804fbe0f3937e1e`; every child verified the hash, the runner restored the baseline between runs, and its `finally` cleanup logged `Temporary native benchmark fixture and summaries were removed.` The existing Electron PID 13740 remained responsive and untouched at about 50.8 MiB working set. Preflight reported 8.88 GiB free RAM and 161.75 GiB free temp space; the in-run guard reported 8.81 GiB and 161.70 GiB at start. Between-run guard readings were 8.56, 8.62, and 8.61 GiB; the lowest additional RAM sample during a run was 7.45 GiB, above the 6 GiB abort limit. No Print was invoked.

```powershell
$env:MV_NATIVE_DOC_READ_CHUNK_BYTES='262144'
$env:MV_NATIVE_DOC_RENDER_CHUNK_ORDER='131072,262144,131072,262144'
$env:MV_NATIVE_DOC_SUMMARY_ONLY='1'
$env:MV_NATIVE_DOC_PRINT='0'
$env:MV_NATIVE_DOC_RESOURCE_GUARD='1'
node tools/qa/run-large-document-100mb-native-check.cjs 1000000000 mixed-gfm
```

All runs passed progressive open/render, tail Find, cross-window edit/format, streamed Save/rebind, Undo/Redo, uncached reads, and native-session cleanup. `rendererErrors` was empty in every summary. Each run made 22,892 native range reads totaling 6,000,524,298 bytes.

| Run | Renderer page size | First content | Open/render | Tail Find | Edit/format | Streamed Save | Sampled event-loop delay | Max sampled working set | Pages (24 resident) | Estimated resident page weight |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 128 KiB | 220 ms | 52,960 ms | 8,191 ms | 23 ms | 12,680 ms | 38.0 ms | 655 MiB | 7,757 (7,733 virtual) | 6,440,986 B |
| 2 | 256 KiB | 212 ms | 49,971 ms | 7,109 ms | 23 ms | 10,800 ms | 22.5 ms | 551 MiB | 3,831 (3,807 virtual) | 12,911,350 B |
| 3 | 128 KiB | 213 ms | 51,065 ms | 7,039 ms | 22 ms | 11,487 ms | 27.6 ms | 556 MiB | 7,757 (7,733 virtual) | 6,440,986 B |
| 4 | 256 KiB | 211 ms | 47,530 ms | 6,508 ms | 23 ms | 10,743 ms | 27.2 ms | 591 MiB | 3,831 (3,807 virtual) | 12,911,350 B |

Two-run means: 128 KiB — first content 216.5 ms, open/render 52,012.5 ms, Find 7,615 ms, edit/format 22.5 ms, Save 12,083.5 ms, sampled event-loop delay 32.8 ms, maximum sampled working set 605.5 MiB. 256 KiB — 211.5 ms, 48,750.5 ms, 6,808.5 ms, 23 ms, 10,771.5 ms, 24.85 ms, and 571 MiB. The 256 KiB cases were faster on render, Find, Save, and sampled event-loop delay in this sample; the 128 KiB cases had roughly half the modeled resident-page weight. Run-to-run memory varied and there are only two measurements per size, so this does not establish a general winner. The resident weight is the virtualizer model, not process memory. Event-loop delay is only a responsiveness proxy; direct typing latency/p95 was not measured.

Per-phase private / working-set maxima in MiB, ordered open/render, Find, editor hydration, cross-window selection/format, tail Find/edit, streamed Save/rebind, post-Save undo/redo, uncached reads: run 1 (128 KiB) `617/655, 424/483, 344/413, 382/450, 433/503, 509/542, 464/498, 464/499`; run 2 (256 KiB) `532/551, 409/465, 329/394, 315/384, 395/465, 468/501, 447/481, 448/481`; run 3 (128 KiB) `522/556, 426/484, 308/374, 338/406, 432/501, 502/535, 452/484, 452/485`; run 4 (256 KiB) `575/591, 475/530, 355/423, 386/455, 450/519, 500/533, 500/532, 500/533`. `estimateSectionMetrics()` ran 7,757 times / 6,334.0 ms self-time and 7,757 / 5,329.0 ms for the 128 KiB cases; the 256 KiB cases were 3,831 / 3,361.8 ms and 3,831 / 2,734.8 ms. Style and width reads were each below 13 ms per run. This closes the 1 GB renderer page-size A/B only; Print, browser picker, native dialog, memory-pressure recovery, and non-Electron hosts remain unverified.

### Isolated Print snapshot-release timeout — 2026-12-16

`src/electron/isolated-print.cjs` now waits at most five seconds for the owner renderer's snapshot-release acknowledgement before clearing the matching owner reservation and resolving the Print request. A synchronous `executeJavaScript()` throw and a rejected acknowledgement are normalized to a completed release attempt. Child destruction remains scheduled independently. Cleanup checks `byOwner.get(owner.id) === session`, and the release timer is cleared when either the acknowledgement or timeout wins.

`node tools/qa/run-electron-isolated-print-integration.cjs` passed after this change. The fixture used a 100 ms timeout and injected an owner release evaluation that never resolved. Cancel returned a bounded result, the child closed, and `isOwnerBusy` cleared. A subsequent Print acquired the reservation; resolving the old release afterward did not clear the new reservation. The harness also injected a synchronous release-evaluation throw and verified that the child and reservation still clean up. The owner remained responsive. Existing normal completion, cancel, child crash, and simulated OOM scenarios passed too; the fixture processed 1,048,649 source units in five bounded reads.

This recovers the host-side Print lifecycle when release acknowledgement stalls. It cannot forcibly release a snapshot retained in an owner renderer that never resumes; that renderer may retain its pinned store until a late release executes or its process exits. Actual OS memory exhaustion, Windows Print dialog/spool, and the 1 GB PDF remain open.

### 2026-12-16 source-backed footnote batches and isolated Print verification

The worker benchmark runs this source inside a Node `vm` context. Heap/RSS values cover the whole benchmark process, not a separately isolated Web Worker, and exclude Electron DOM and Chromium compositor memory.

Block footnote definitions with safe source context are now retained as revision-pinned source offsets instead of serialized body HTML. At EOF, the worker requests at most 16 exact note ranges and 256 Ki UTF-16 source units per batch; the host reads those exact ranges at the pinned revision and responds together. The worker reparses one bounded batch in one Markdown-it call, then emits notes in first-reference order with existing backlink batching and acknowledgement pacing. No whole parser page is cached or transferred. A nested-list continuation whose range starts with four-space indentation omits its enclosing list opener, so it stays on the existing eager-HTML path; the same applies to the tested blockquote-plus-nested-list case. Top-level, blockquote, and simple list definitions remain exact-range backed. Worker parity tests compare streamed output with the full parser across these cases.

The current worker and saved `HEAD:src/web/large-markdown-worker.js` baseline were measured with the same 10,000,000-character footnote-heavy fixture (`--page-chars=65536 --input-chunk-chars=65536`): source length 9,997,727, 2,419 definitions, 4,096-character bodies. In a serial comparison, `HEAD` rendered in 753 ms with sampled peak heap/RSS 125/248 MiB; the current worker rendered in 1,299 ms with 45/118 MiB. Another current run rendered in 1,268 ms (2,035 ms total). Current sampled peaks varied between 45-77 MiB heap and 117-187 MiB RSS, so retained body payload is the stronger measure: the old worker retained 11,785,368 definition-HTML characters at peak; the current worker retained zero definition HTML and 2,419 source-range records. It requested 9,939,671 exact source characters in 152 batches, with a maximum batch of 65,744 characters. The generated bodies occupy almost all of this dense source, so exact reads still transfer about one source-length; this is not a sparse-file result. Current render remains about 1.7x slower than the old worker, despite recovering most of the initial per-note reparse cost by parsing once per batch. This worker-only benchmark excludes Electron DOM, full-app memory, and Print compositor costs.

A controlled alternating worker-only experiment compared a 64-note ceiling with the retained 16-note cap. Sixty-four notes reduced parser batches from 152 to 39 and mean render time from 1,298 ms to 1,212 ms (6.6%), but sampled peak heap/RSS increased from 44.5/116 MiB to 72/174.5 MiB. Both variants stayed under the 256 Ki character aggregate bound; the 16-note cap remains the better memory tradeoff for this goal. The benchmark uses an in-memory range responder, so it does not compare host IPC or storage latency.

Two 1,000,000-character adversarial transfer models used 64 KiB page/input chunks. One note per parser page in reverse reference order produced 23 notes in 2 exact-range batches: 94,507 characters read versus 941,520 characters across 22 simulated four-page-LRU reads (about 10x less transfer). Interleaved two-notes-per-page order produced 38 notes in 3 batches: 156,142 exact characters versus 1,944,784 characters / 37 reads in the simulated LRU (about 12.5x less). These LRU figures are a model computed from parser-page ranges, not measured I/O from the removed cache. Reproduction commands:

```powershell
node tools/qa/benchmark-markdown-page-worker.cjs 10000000 --footnote-heavy --page-chars=65536 --input-chunk-chars=65536
node tools/qa/benchmark-markdown-page-worker.cjs 1000000 --footnote-heavy --one-note-per-page --reverse-reference-order --page-chars=65536 --input-chunk-chars=65536
node tools/qa/benchmark-markdown-page-worker.cjs 1000000 --footnote-heavy --interleaved-page-order --page-chars=65536 --input-chunk-chars=65536
```

The focused worker test passes exact output, forward/repeated references, quote/list placement, reverse ordering, 19 notes over two requests, one Markdown parse per request, request bounds, and cancellation/read-failure cleanup. The focused Electron Reader/Print renderer run passed with `MV_STREAM_FOOTNOTE_ONLY=1 node tools/run-renderer-ui-harness.cjs`.

A physical 1,000,000-byte mixed-GFM Print-only fixture exercised the isolated child and Chromium PDF compositor. The child rendered the block note and requested its exact 98-character source range `[90,188)` in one batch; Print progress reached 100%, with no renderer errors. The PDF was 566,173 bytes / 233 pages; compositor time was 477 ms; sampled child peak was 132 MiB private / 197 MiB working set and owner peak was 70/127 MiB. The runner removed its temporary fixture, PDF, and output directory. This 1 MB fixture contains the footnote in its prefix but is too small to include the repeated GFM pattern, so it verifies source-backed note transport and PDF capture, not full GFM Print parity. Command:

```powershell
$env:MV_NATIVE_DOC_PRINT='1'
$env:MV_NATIVE_DOC_PRINT_ONLY='1'
$env:MV_NATIVE_DOC_PRINT_TO_PDF='1'
node tools/qa/run-large-document-100mb-native-check.cjs 1000000 mixed-gfm
```

Remaining footnote limits: inline `^[...]` notes still serialize eagerly during page parsing and retain HTML until EOF; nested-list continuation definitions use eager HTML; reference/range metadata and the collected note list still grow O(note count). The document-wide context budget remains 250,000 entries / 32 Mi characters; when exceeded the worker returns `MARKDOWN_CONTEXT_LIMIT` and clears its partial stream, while the store-backed app keeps the source store, unlocks recovery controls, and can show a raw Markdown prefix capped at 64 KiB. A single source-backed note larger than 256 Ki is rejected rather than transferred over the cap. Reader/Print still accumulate emitted footer DOM through EOF; this is not a Print memory bound. The 1 GB Chromium PDF remains unattempted; OS printer dialog/spool, real OOM recovery, and non-Electron host behavior remain open.


### 2026-12-16 Print-only fenced-code rendering

Print CSS removes syntax-highlight token colors, but the Markdown worker was still highlighting every fenced code block into nested `<span>` elements before pagination. Print now requests a plain-fence mode in both direct-source and store-backed rendering. The worker escapes and emits the exact code body without invoking the highlighter, while retaining the fence's language metadata and terminal-newline marker. Reader rendering remains syntax highlighted. Worker protocol coverage verifies both Print paths with a highlighter stub that throws if called; the 10 MB Electron mixed-GFM QA runner also asserts that Print contains plain fences and no highlighted fence trees.

Verification passed: `node tools/qa/test-markdown-page-worker.cjs`, syntax checks for the worker, app, and focused QA files, and `git diff --check` (only existing line-ending normalization warnings). The physical 10,000,000-byte mixed-GFM Electron fixture completed load/render in 1,170 ms and Print preparation in 971 ms. It emitted 8 plain fences and 0 highlighted fences, preserved tables, tasks, nested lists, quotes, alerts, code, the fixture tail, and the source-backed note, and reported Print progress 1. The test's `window.print` was stubbed and its PDF result was null: this measures the application's Print DOM preparation, not pagination, the OS dialog/spool, or PDF compositor memory. The run observed 196 native read calls / 50,262,144 bytes across its native-file workflow. No before/after memory or timing comparison was run, so this verifies the code path and removed highlight nodes rather than a quantified performance gain.

```powershell
$env:MV_NATIVE_DOC_PRINT='1'
$env:MV_NATIVE_DOC_PRINT_ONLY='1'
$env:MV_NATIVE_DOC_MAX_RENDERER_WS_MIB='2048'
node tools/qa/run-large-document-100mb-native-check.cjs 10000000 mixed-gfm
```

Full Print DOM retention and the unattempted 1 GB PDF remain open memory risks; this change does not establish an overall Print memory bound.

A 100,000,000-byte mixed-GFM follow-up passed with the same PDF-compositor-disabled setup and 2 GiB renderer working-set ceiling. Print DOM preparation took 8,200 ms after an 8,434 ms load/render, retained all tested GFM and the source-backed note, and emitted 94 plain / 0 highlighted fences. The isolated Print renderer peaked at 1,105 MiB private bytes and 781 MiB working set; its owner peaked at 421 MiB working set. It reported no renderer errors, reached progress 1, and was cleaned up. The private-memory footprint is high for 100 MB input; this run makes the unresolved full-DOM cost concrete. It still did not invoke PDF pagination or the OS printer, and does not justify extrapolating a 1 GB Print result.


### 2026-12-16 native C++ Save As commit with unavailable snapshot

The native atomic destination commit can succeed before its follow-up `GetFileSnapshot` call. Treating that lookup failure as a generic save failure risks deleting sidecars even though the destination has already been replaced. `ProcessDocumentSave` now records the durable commit independently from snapshot availability; `FinishDocumentSave` preserves copied sidecars, updates the saved destination/hash, and returns `status:saved` with `fileSession:null` and `rebindRequired:true`. The existing paged-editor path already marks the revision saved, locks editing until rebind, and tells the user it could not reopen the document.

The isolated C++ regression creates a staged destination, commits exact bytes, injects the unavailable-snapshot result through the production commit-result helper, and verifies saved/rebind-required response fields and retained sidecar ownership. Source review and `git diff --check -- native-cpp/WebViewHost.cpp` passed. The C++ isolated test was not built or run; native dialog and platform acceptance remain open.

### 2026-12-16 Print private-memory guard

The physical 100 MB Print preparation run observed about 1.1 GiB private memory in its isolated child, so the native QA harness now caps both working set and private bytes for owner and Print renderers. `MV_NATIVE_DOC_MAX_RENDERER_PRIVATE_MIB` defaults to 8192 MiB and accepts 0 to disable that cap. Sampling runs every 100 ms. When a cap is crossed, the Electron harness writes a stop marker and quits; the parent runner converts the marker into a nonzero result and removes its temp fixture.

The 100 MB isolated Print run with a 1024 MiB private-byte cap stopped at 1080 MiB, then the parent observed the marker and cleaned all test files. The sampler can overshoot a configured cap while an allocation is in flight, so leave headroom. This is a test-run guard, not an app memory quota or actual OS OOM test. The normal 100 MB Print preparation completed with the default cap, reached progress 1, and reported no renderer errors; PDF pagination remained disabled.


### 2026-12-16 resource-guarded physical 1 GB Print child recovery

The physical mixed-GFM fixture (`SHA-256 50bd09fb2e72af534920571c01ca70195794241bd6e2dc6e25cd144a2eba0d9f`) completed owner open/render and progressive loading at 1,000,000,000 bytes. The isolated Print child crossed its 1,024 MiB private-memory ceiling at 1,026 MiB private / 700 MiB working set. With `MV_NATIVE_DOC_ABORT_PRINT_CHILD_ON_LIMIT=1`, the QA harness force-crashed only that child. The owner stayed alive, retained the selected document, 1 GB store, 3,833 Reader sections, and tail marker; its Print button re-enabled, progress and Cancel controls cleared, and the failure message appeared. The Print session released and the native source session closed. The runner removed the physical fixture. Its startup resource guard observed 35.14 GiB free RAM and 239.10 GiB free temp.

Reproduction command:

```powershell
$env:MV_NATIVE_DOC_PRINT='1'
$env:MV_NATIVE_DOC_PRINT_ONLY='1'
$env:MV_NATIVE_DOC_MAX_RENDERER_WS_MIB='2048'
$env:MV_NATIVE_DOC_MAX_RENDERER_PRIVATE_MIB='1024'
$env:MV_NATIVE_DOC_RESOURCE_GUARD='1'
$env:MV_NATIVE_DOC_ABORT_PRINT_CHILD_ON_LIMIT='1'
node tools/qa/run-large-document-100mb-native-check.cjs 1000000000 mixed-gfm
```

This verifies the isolated-child crash recovery path at a measured memory ceiling, not actual OS OOM behavior. The Print child did not finish DOM preparation, no PDF compositor or native dialog was started, and successful 1 GB Print remains unverified.


### 2026-12-16 physical 1 GB Print preparation crash at 5.2 GiB

The same physical 1,000,000,000-byte mixed-GFM fixture (`SHA-256 50bd09fb2e72af534920571c01ca70195794241bd6e2dc6e25cd144a2eba0d9f`) was retried with a 12 GiB private-memory cap and a 16 GiB working-set cap. The guarded run began with about 33.12 GiB free RAM and 240 GiB free temp space. The isolated child exited with Electron reason `crashed` at a sampled peak of 5,204 MiB private / 3,968 MiB working set, before reaching the configured cap.

The QA `window.print` hook is installed before child startup and emits its summary only when the app reaches `window.print()`. The run exited without that summary and did not enable PDF capture. The failure therefore occurred during document rendering/preparation, before Chromium pagination or the OS print dialog; it does not establish compositor failure or actual OS OOM. The current Print implementation still appends every rendered page to one child DOM, and Print CSS forces the complete tree visible. Bounded input reads and parser pages do not bound that output tree.

The owner recovered with the full store, 3,833 Reader sections and the source tail intact. The Print session and source lease were released, Print was re-enabled, and progress/Cancel controls were hidden. Since Electron reported `crashed`, the owner displayed “Could not open the print dialog.” rather than the specific OOM message. Treat this as an unexpected isolated-renderer crash, not confirmed OOM. See the [Sol code review](SOL_LUNA_HANDOFF_2026-12-16_PRINT_CODE_REVIEW.md) for the instrumentation and bounded-PDF recommendations. Successful 1 GB Print, PDF pagination, OS printing, and actual OOM recovery remain open.

### 2026-12-16 post-commit Save As retry and partial-state follow-up

The native C++ host now tracks whether its file snapshot is still trustworthy after a committed save. If post-commit snapshot acquisition fails, an in-place streamed Save is rejected; a later Save As verifies the current source against the committed content hash while checking stable file identity before and after the hash. The isolated C++ regression now covers retry to a new destination and rejection after an external source change. The paged editor's no-session recovery uses a metadata-only Reader API, preserving source revision and partial/loading/render state while displaying the committed destination name and keeping Save As available.

`MV_PAGED_EDIT_ONLY=1 node tools/run-renderer-ui-harness.cjs` passed, including no-session Save As recovery and a metadata-only update against a retained partial Reader. JavaScript syntax, scoped `git diff --check`, and localization checks passed. The native C++ isolated regression was added but not executed: creating `dist\NativeSaveAsSnapshotRegression` was denied, and automatic review rejected the elevated retry based on the earlier no-build instruction. Do not call the C++ path verified until that isolated regression runs. No product build or release was made.

### 2026-12-16 Print crash messaging and phase evidence

The owner now shows a localized unexpected-renderer-stop message for `print_renderer_stopped`; confirmed OOM text remains exclusive to `print_renderer_oom`. Simulated French crash and OOM events both preserved the dirty owner revision/tail, Undo/Redo, Reader restoration, and reservation cleanup. These are injected renderer-exit checks, not actual OS memory exhaustion.

The guarded 10 MB prose PDF run used fixture SHA-256 `8e226458b4239111a8fc3bd26e0d7b5595bef9394a4ba7fda181d6e25f4ff582`, 256 KiB reads/pages, and 4,096 MiB private / 3,072 MiB working-set caps. It produced a 5,736,013-byte, 2,268-page PDF in 4,558 ms. The DOM had 39 sections, 1,307 elements, 2,496 text nodes, and 9,997,390 text characters. The sampled app `print-entry` peak was 168 MiB private / 196 MiB WS; the separate Chromium `pdf-capture-start` phase peaked at 949 / 1,064 MiB, then resolved at 507 / 570 MiB. Neither cap was hit.

The 100 MB prose preparation-only run used SHA-256 `43a110a662bf489630a9062580e000b3d894f5cb74dd64688c122827f1230034`, the same chunk sizes and caps, and PDF capture disabled. It rendered 382 sections, 12,988 elements, 24,829 text nodes, and 99,974,371 text characters. Load/render took 4,215 ms and Print preparation 3,971 ms. Child phase peaks were 701 MiB private / 586 MiB WS during `print-render`, 393 / 373 at stream completion, and 617 / 550 at `print-entry`. No cap was reached; the runner removed its temporary fixture. These sampled values do not bound memory or justify scaling the 10 MB compositor figure. A 100 MB PDF, 1 GB PDF, actual OS OOM, and real OS Print dialog/spool remain open.
