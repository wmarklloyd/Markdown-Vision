# Markdown Vision: audit and core-engine finish plan

**17 December 2026.** This supersedes the handoff and review documents in this folder as the working plan. Keep the earlier documents as history. Do not add another handoff document. Update this one.

## Standards

| Standard | Size | Meaning, measured on the **shipping** hosts |
| --- | --- | --- |
| **Responsive** | 100 MB | First content under 1 s. Typing latency p95 under 50 ms. Scrolling, Find navigation and Undo never block the UI for more than 100 ms. Full open under 15 s. Peak memory across all app processes under 2,000 MB (the owner, 22 December; 1.5 GB before). On macOS, times over these are reported and do not fail a check (the owner, 20 December). |
| **Working** | 1 GB | Open, read anywhere, Find, edit, Undo/Redo, Save and Save As all complete correctly. Peak memory is reported when it passes 4 GB and does not fail the standard (the owner, 20 December); use it sparingly all the same (the owner's direction, 19 December: a 1 GB file is rare, so large memory use is fine as long as everything works). No size-based refusal, and files above 1 GB still open. Slower is acceptable. Losing content, crashing or refusing is not. |

The same engine and code path serve a 2 KB file and a 1 GB file. Size changes only scheduling and cache residency, never which code runs.

## Audit findings

### Project state

1. **The work is in an unusual, fragile location.** The real code lives in the nested worktree `large-document-search` (branch `fix/large-document-search`, owned by the `release-2.8.80/.git` repository). The version is 2.8.92. The last commit was 14 December. There are about 20,500 uncommitted lines across 64 tracked files, plus about 80 untracked files. Those untracked files include the core modules (`durable-document-session.cjs`, `markdown-context-index.js`, `markdown-page-reconstruction.js`, `remote-document-store.js`, `streaming-inline-format.js` and others) and most tests. The top-level `C:\Users\Mark\MarkdownVision` checkout is a different, stale tree (`master`, 2.8.16) with its own unrelated edits. A disk failure or a careless `git checkout` would lose the project's latest week.
2. **The 1 GB work targeted a host that does not ship.** Releases are the C++/WebView2 app (`native-cpp/`) on Windows and Tauri (`native-tauri/`) on macOS and Linux. Electron builds no release artifact. Every 1 GB measurement in these documents ran Electron. The following components exist only in Electron: the durable owner process, the edit journal, crash recovery, file-backed inserts and isolated Print. Before today, nobody had measured either shipping host on a large file.
3. **The shipping Windows host does not compile from the current tree.** `native-cpp/WebViewHost.cpp:568` calls `JsonString` (declared at `:1098`) inside the anonymous namespace before its declaration. No CI job compiles `native-cpp`. A one-line forward declaration fixes it (verified in a scratch build). After that fix, the host's built-in document-session self-test passes.
4. **The release gate is red.** `npm run check:semantic-core` runs in `predist`/`preinstaller`. Its `check-markdown-semantic-oracle.cjs` step fails all 6 configurations ("oversized nested item keeps Unicode source boundaries and emphasis"). The other 16 component suites pass.
5. **Documentation drift.** There are 37 planning, handoff and review documents. Each added requirements, and none closed the scope. `PROJECT_DESCRIPTION.md` still describes version 2.8.41 and an in-memory editor.

### Measured on the shipping Windows host (current tree, patched compile)

Fixture: `tools/generate-large-document.cjs`, 100,000,000 bytes of repeated mixed GFM (heading, emphasis, inline code, forward reference, task list, table, fenced code). Driven through WebView2 DevTools. The harness is in the session scratchpad and should be moved to `tools/qa/native-cpp-large-document.cjs`.

| Measure | Result |
| --- | --- |
| First content | 0.6 s (good) |
| Open at 48% source progress | 6.2 million DOM nodes, 43 MB of live text, renderer **9.5 GB private memory** and still climbing |
| Outcome | Renderer stopped responding (60 s evaluate timeout). Open never completed. Find and Print could not run. |
| 1 GB | Not attempted: 100 MB already fails |

**Root cause (a core bug on every host, not a Windows problem).** `ReaderPageVirtualizer.register` refuses any page whose `canSafelyVirtualizeSection` count exceeds `MAX_RESTORABLE_STATE_NODES = 4096` (`reader-page-virtualizer.js:16`, `:26-44`). Each 256 Ki-character page of this fixture holds about 868 code blocks (each with copy and language controls), 868 table wrappers and 1,736 task checkboxes. That gives about 5,200 state nodes, so all 29 of 29 pages were refused (instrumented: `register` returned `false` 29 times while `enabled` was `true`). A refused page can never be evicted. Dense GFM therefore makes Reader memory proportional to file size. The Electron runs used a less dense fixture and never hit this.

This is the pattern behind most of the project's trouble. The page DOM is treated as the store of UI state (checkbox state, code-language choice, details open state). Eviction then has to prove it can capture and restore that state, and gives up when the state is large. In a core-engine design, that state lives in the engine, keyed by source offset. The DOM is always disposable.

### What is sound and should be kept

- `OpenDocumentStore` provides a piece tree with revision leases, bounded range reads, a line index, streamed UTF-8 Save with BOM and CRLF handling, and a saved-index rebind. It has been exercised at 1 GiB.
- **All three shipping hosts already implement the same byte-session contract:** open session, `readRange(offset)` in 256 KiB chunks, `beginSave` / `beginSaveAs`, `writeSaveChunk`, `commitSave` and `cancelSave`, with 64-bit offsets and atomic staged writes. This is the right host boundary and needs no expansion for the core.
- The Markdown page worker protocol with acknowledgement backpressure, and the parser-produced dependency records (definitions, footnotes, heading assignments).
- `IndexedDbInsertBuffer` is a browser-side persistent store for inserted text. It works on every host.
- The semantic oracle (chunk-size independence) is the right release gate for the parser.

### What went wrong architecturally

Each feature built its own large-file path over the shared store. Reader has its virtualizer, reconstruction worker and compressed-page database. The editor has its context index, edit-replay limit, rebuild scheduler and paged window. Find has two engines. Print has its own renderer and isolated process. Electron added an out-of-process owner. The UI files carry the split: `app.js` has about 120 `documentStore` branches and `editor-ui.js` about 140 size or paging branches. Most fixes went into consumers instead of the core: edit classifiers, invalidation heuristics, per-feature caps. As a result, every new feature must solve "large" again.

## The core engine

One engine, one API. Everything above it is a consumer that holds only view state.

```
Host (C++ / Tauri / Electron) ── byte session: open · readRange · save stream ──┐
                                                                                 │
DocumentCore (web layer, all hosts)                                              │
 ├─ Source     piece tree, revisions, leases, edits, Undo/Redo, streamed Save ◄─┘
 ├─ Journal    edits + inserted text in IndexedDB, keyed by base-file identity → crash recovery on every host
 ├─ Semantics  one parser-owned, revision-keyed block/dependency index (worker; spill to IndexedDB)
 ├─ UI state   checkbox / language / details state keyed by source offset (not in the DOM)
 └─ Governor   one memory and disk budget; cancellation; progress
        │
Consumers: Reader viewport · Source editor · Visual editor · Find · Save · Print · word count · outline
```

### API that consumers program against

```js
const doc = await DocumentCore.open(hostSession | text);   // same call for 2 KB and 1 GB
doc.on('progress' | 'revision' | 'semantics', handler);
const rev = doc.current();                                // immutable, leased; rev.release()
rev.length; rev.read(start, end); rev.iterate(start, end); rev.lineAt(offset); rev.offsetAt(line)
await doc.apply([{ start, end, text }], { label });       // returns new revision; one Undo step
doc.undo(); doc.redo();
await doc.save({ as: false, signal });                   // streams the revision through the host
rev.blocks(start, end)       // semantic records: kind, source span, resolved ids/targets; 'pending' where unresolved
rev.render(start, end)       // HTML for a span, from records (Reader, Visual, Print all use this)
rev.find(query, { mode: 'source' | 'rendered', signal })  // async cursor with exact count and checkpoints
rev.outline(); rev.wordCount();
doc.uiState.get(offset, key); doc.uiState.set(offset, key, value)
```

With this API, the features become close to trivial:

- **Reader** mounts `rev.render()` for the viewport and drops everything else. Eviction can never fail, because nothing lives only in the DOM.
- **Source editor** is a window over `rev.read()`. Typing calls `doc.apply()`.
- **Visual editor** renders spans and maps DOM edits back to `doc.apply()` ranges.
- **Find** calls `rev.find()`.
- **Word count and outline** come from `rev.wordCount()` and `rev.outline()`, which the index maintains.
- **Print** paginates `rev.blocks()` into pages (see Phase 5).

### Decisions that resolve the conflicting assumptions in earlier documents

1. **The core lives in the web layer, not in a host process.** The shipping hosts provide only the byte-session contract. Building an owner process three times (Electron, C++ and Rust) is how the project stalled. Crash safety comes from the IndexedDB journal, which survives a renderer crash on every host. On restart, the app offers recovery when the journal's base-file identity (size, mtime, chain hash) matches.
2. **Retire the Electron owner process from the critical path.** Electron becomes one more host adapter behind the same byte contract. `document-owner*.cjs`, `durable-*`, `document-edit-journal.cjs` and `document-insert-buffer.cjs` move to `src/experimental/`, or are deleted once the journal exists.
3. **The UI holds no state.** Interactive state is keyed by source offset in `doc.uiState`. This removes `MAX_RESTORABLE_STATE_NODES` and the capture/restore code.
4. **There is one semantic index, owned by the parser.** Merge `markdown-page-stream`, `large-markdown-worker`, `markdown-context-index`, `markdown-page-reconstruction` and `streaming-inline-format` behind `rev.blocks` and `rev.render`. Delete the edit classifiers and invalidation heuristics in `paged-source-editor.js` and `editor-ui.js`, and replace them with index invalidation from the edited range forward until state converges.
5. **There is one code path for every size.** Delete the string paths (`usesBatchedMarkdown`, `renderPrintDocument` for strings, `MAX_LEGACY_MARKDOWN_FALLBACK_CHARS`, `virtualSearchThreshold`, the `sourceLength > 1_000_000` gates). A small document is a one-page core document.
6. **Open indexes with a line scanner, not a full parse** (added in Phase 1). `markdown-scan-index.js` cuts the source into pages at safe block boundaries and collects only the facts that cross pages: heading ids, reference definitions, link aliases and raw-HTML anchors. Groups of lines that can hold one of those facts are block-parsed by markdown-it; the rest are only scanned. A page is rendered from its source only when it is shown. A document the scanner cannot index exactly (footnotes, `^[` notes, local reference targets, late aliases, carriage returns, blocks over 1 MiB) reports why and opens through the full render pass. `test-markdown-scan-index` checks the scanned pages against a whole-document render on thousands of generated documents.

## Path to finish

Each phase ends with a measured result on the **shipping** Windows host, and a commit. Phases 1–4 deliver the Working and Responsive standards for Open, Read, Find, Edit and Save. Phases 5–6 cover the rest.

### Phase 0: Stabilize (1–2 days)

- Commit the current worktree as a snapshot on its branch, with untracked sources and tests, and push it. Leave out `build/arboryx-*` backups and fixtures.
- Fix the `JsonString` forward declaration. Add a CI job (Windows runner) that compiles `native-cpp` and runs `--markdown-vision-test-document-sessions`.
- Move the native WebView2 large-document driver into `tools/qa/` and add `npm run qa:native-100mb` and `qa:native-1gb`. These become the acceptance commands.
- Take the semantic oracle out of `predist` until Phase 3, and run it as a tracked report instead. The current build cannot ship either way, but a red gate that everyone ignores teaches people to ignore gates.
- Reduce this folder to this plan, `PROJECT_DESCRIPTION.md` (updated) and the capacity review. Archive the rest under `docs/project/history/`.

### Phase 1: Core API and Reader (Responsive at 100 MB, Working at 1 GB for reading)

- Create `src/web/document-core.js` exposing the API above over the existing `OpenDocumentStore`, with `doc.uiState` and a Governor.
- Move checkbox, code-language and details state into `doc.uiState`. Delete `canSafelyVirtualizeSection` limits and state capture. Every page becomes evictable.
- Reader mounts only viewport pages and re-renders evicted pages from source plus the current reference context. The verified-reconstruction proof stays as a debug assertion, not a gate.
- **Exit:** `qa:native-100mb` completes open, scroll to the end and back, with peak memory under 1.5 GB and the Responsive timings. `qa:native-1gb` completes open and scroll with peak memory under 2 GB.

### Phase 2: Edit, Undo and Save through the core, with crash recovery on every host

- The source and visual editors call `doc.apply()` only. Undo and Redo are revision moves. Save is `doc.save()`. Delete the editor's paged-history and replay limits.
- Journal applied edits to IndexedDB before acknowledging them. On startup, offer recovery when the base file still matches.
- **Exit:** native 100 MB typing p95 under 50 ms; at 1 GB, edits at start/middle/end, Undo/Redo, Save, reopen and Save As pass with matching SHA-256 hashes. Killing the renderer after an acknowledged edit recovers it.

### Phase 3: One semantic index

- Merge the five parser modules behind `rev.blocks` and `rev.render`. Restart points come from the parser. Re-parse forward from the edit until block state and the following source match. Changes to definitions, footnotes or headings invalidate their recorded consumers.
- Make the semantic oracle pass in all configurations (including the oversized list item), then restore it as a release gate.
- **Exit:** an edit near the start of a 1 GB file reads about as many bytes as the same edit in a 100 KB file, unless it opens or closes a fence or HTML block. Formatting is never disabled document-wide.

### Phase 4: Find on the core

- Implement one `rev.find` with `source` and `rendered` modes, exact counts, checkpoints, cancellation and early navigation. Remove Reader Find's separate page reconstruction.
- **Exit:** at 100 MB, first match under 1 s and full count under 10 s; at 1 GB, the count is exact and navigation works while counting.

### Phase 5: Print (honest scope)

- **Now:** above a measured threshold (start at 32 MiB of source), Print offers to print the current section or a chosen range, and explains why. It must never build a whole-document DOM in the window that holds the draft. This removes a data-loss risk on the shipping hosts today.
- **Later:** a paginating consumer over `rev.blocks()` that writes finished pages to a file-backed PDF and hands it to the OS print dialog. Treat this as its own project after Phase 4.

### Phase 6: macOS and Linux

- The Tauri host already speaks the byte contract. Run `qa:*` against Tauri builds in the existing Linux and macOS workflows.
- Return binary IPC responses for document reads, with the bridge read-ahead the native host uses (decision 7).
- **Exit:** the Phase 1–4 exits pass on Tauri for Ubuntu, Fedora and macOS.

### Phase 7: Feature equivalence and one mode (finishing gate)

- Inventory every user-facing feature of the release before large-file handling (`master`, 2.8.16): Reader rendering of every GFM construct, footnotes, alerts, task lists, code highlighting and copy buttons, outline and heading links, word count, Find in both modes, the source and visual editors with their toolbar and shortcuts, Undo/Redo, Open, Save, Save As, Close/Quit prompts, recent files, pictures, Print, themes and fonts, localization, updates and About. The list goes in this plan.
- Check each one on the core at 2 KB, 100 MB and 1 GB, on the native host and on Tauri. Record pass, or the bug.
- Remove the remaining small-file paths (decision 9) and add the test that a small note goes through the store and the scan index.
- **Exit:** every inventoried feature passes at every size on every shipping host; no code branches on document size outside the core's budgets.

## Core file handling audit (17 December 2026, after Phase 1)

Checked against the standards: one engine for every size, 1 GB works, 100 MB is responsive, and features on the core are close to trivial. Measured on the native Windows host with the 100 MB mixed-GFM fixture unless noted.

### The open pipeline

| Stage | Unit | Measured | Limit it sets |
| --- | --- | --- | --- |
| Host read, native | 256 KiB per request. The host reopens the file, checks its identity, reads, closes, base64-encodes and sends a JSON message. | 38.6 MB/s. A round trip without payload is 0.45 ms; page-side base64 decode is 0.07 ms and JSON 0.25 ms per chunk. That leaves about 6 ms per chunk inside the host. | About 28 s of the 31 s open at 1 GB. Find over the source and reopening after Save inherit it. |
| Host read, Tauri | Same 256 KiB base64 strings, decoded in JavaScript one byte at a time. | Not measured here (no macOS or Linux machine). Same shape, slower decode. | Same as native or worse. |
| Store index pass, page thread | Decode, normalize line endings, line index, SHA-256 chain per 256 KiB. | 168 MB/s when fed from memory. | About 6 s per GB once reads are fast. |
| Scan index, worker | Overlaps the store by two pages. | 77 MiB/s on the fixture. | About 13 s per GB once reads are fast. |
| Reader page | One 256 KiB store page, then a markdown-it parse of 64 KiB. | 0.26 s for a jump to the end at 100 MB and at 1 GB. | None found. |
| Store memory | Page metadata, 8 MiB decoded-page cache, 1 MiB default read limit. | 1 GB peak 1,175 MiB in total. | Bounded. |

### Findings, most serious first

1. **The fallback open path breaks the standards.** Fixed 19 December: see "One open path". As found: a document the scan index rejects opens through the old full render pass. One footnote added to the 100 MB fixture: open 51 s, peak 2,211 MiB, failing both Responsive budgets; at 1 GB that path does not finish. Triggers:
   - footnotes (now indexed, except the cases listed under the results below);
   - any single block over 1 MiB, such as a large table or code block;
   - a `[text](#anchor)` link after the heading it renames;
   - a heading that uses a reference defined later;
   - reference definitions that point inside the document;
   - the reference and heading-id budgets.

   It also means every consumer must handle two shapes of open document (indexed pages and streamed render records), which is the opposite of trivial features.
2. **Host transport bounds every large operation.** See the table. Fixing it moves the 1 GB open limit to the scan index and the store pass.
3. **Save reopens the whole file on the native host.** `OpenDocumentStore` uses a saved index only when the session has no content hash, and the native session always has one. Saving a 1 GB document therefore costs a full reread. Phase 2 has to compute the chain while writing.
4. **One host read at a time.** Index reads, Reader restores and Find share one queue. A background whole-file pass (Find in Phase 4, reindexing) delays visible pages unless restores get priority.
5. **Store memory is bounded.** No change needed.

### Decisions

7. **Hosts deliver raw bytes in batches.** Native posts up to 4 MiB through a WebView2 shared buffer; Tauri returns binary IPC responses. Each bridge reads ahead while access is sequential and hands the store 256 KiB slices, so the store contract and the hash unit do not change.
8. **One open path.** Extend the scan index to footnotes and oversized blocks, then delete the render-pass open path (decision 5). Done 19 December: see "One open path".
9. **One file-handling mode, with no size threshold** (the owner's direction, 17 December). The large-file engine is the only engine. A 2 KB note opens, renders, edits, finds, saves and prints through the same store, scan index and Reader pages as a 1 GB file. Every small-file path is removed, not kept beside it: the string paths in decision 5 and any branch on document size in a consumer. A test opens a small note and asserts that it went through the store and the scan index.
10. **Feature equivalence is a finishing gate** (the owner's direction, 17 December). The finished app does everything the release before large-file handling did (`master`, Markdown Vision 2.8.16), at every size. Large files are an addition, never a reason to drop or weaken a feature. See Phase 7.

### Results of the improvements (17 December 2026)

| Change | Before | After |
| --- | --- | --- |
| Native reads in shared-buffer batches of up to 4 MiB, with bridge read-ahead (decision 7) | 38.6 MB/s sequential | 919 MB/s sequential; a random 256 KiB read takes 0.6 ms. A hash chain over the whole 100 MB fixture read through the bridge matches Node. |
| Native 100 MB exit (open, scroll to the end and back) | Open 3.4 s, peak 578 MiB | Open 1.9 s, peak 505 MiB, scroll 269/265 ms |
| Native 1 GB exit | Open 31.4 s, peak 1,175 MiB | Open 17.2 s, peak 1,092 MiB, scroll 267/301 ms |
| Scan index: one pass per line for the characters its checks need | 55 MiB/s on this machine | 70 MiB/s (same machine and run) |
| Footnotes indexed by the scan (part of decision 8) | 100 MB with one footnote: open 51 s, peak 2,211 MiB; 1 GB did not finish | 100 MB: open 2.1 s, peak 501 MiB. 1 GB: open 12.4 s, peak 957 MiB, scroll 263/262 ms. The footer is rendered by the worker after the scan, from each shown definition read again in bounded batches. |

How footnotes are indexed: each new label or inline note takes the next ordinal in source order, including references inside definitions, which is how markdown-it numbers them. Pages carry ordinals. At the end of the scan, ordinals whose labels are defined get numbers, and a page's ordinals are resolved when it loads. Cases the scan still sends to the render pass: a note nested inside an inline note (markdown-it gives it the outer note's number), a definition that refers to itself, a heading inside a definition, an undefined label inside a heading or link, and a definition indented under a container marker on an earlier line.

Still open from this audit:

- **Tauri binary reads (decision 7) are not done.** This machine has no Rust toolchain, so the change cannot be compiled or tested here. It belongs with Phase 6.
- **The remaining render-pass triggers** (decision 8): blocks over 1 MiB, a heading alias after its heading, a heading that uses a later reference, references that point inside the document (`markdown-torture-test-2.md` hits this one), and the budgets.
- **A footnote backlink has no space before it** in the Reader's footer, where a whole-document render has one. Both the render pass and the scan footer build the footer with the same Reader code, so this predates the change. Add it to the Phase 7 inventory.

## Working rules to prevent another drift

1. Measure on the shipping host. An Electron-only result does not close a phase.
2. A fix to a large-file symptom goes into the core or the host contract, never into a consumer. If a consumer needs a size branch, the core API is missing something. Add that instead.
3. Commit at least daily. No untracked source files.
4. Update this plan's phase status. Do not write new handoff documents.
5. A phase is complete only when its exit command passes. A component test alone does not complete it.

## Status

| Phase | Status |
| --- | --- |
| 0 Stabilize | Done 17 Dec. Snapshot pushed; C++ host compiles; native acceptance commands, asset-list guard and CI workflow added; oracle report-only; docs archived. |
| 1 Core API + Reader | Done 17 Dec. Both exit commands pass on the native host. Results below. |
| Core file handling audit | Done 17 Dec. Native batched reads and footnote indexing landed; Phase 1 exits and the footnote fixture pass. See "Results of the improvements". |
| 2 Edit, Undo, Save | Exit passes on Windows (Tauri in Phase 6). Edit step in the native driver; edits at the start, middle and end, Undo/Redo and Save are byte-correct at 20 KB, 2 MB, 100 MB and 1 GB. The 100 MB and 1 GB edit exits pass (1 GB peak 1,775 MiB). After an edit the Reader rescans only the changed pages, heading edits included. Save copies unchanged pages from the open file on the native host. Edits are journaled, and killing the renderer recovers them on Windows. Save As and reopen are checked by hash. `--until saveas` passes at 20 KB, 2 MB, 100 MB and 1 GB. Open risk: the 1 GB reopen peaks at 1.7–2.6 GiB (one run in six over budget). Tauri recovery waits for Phase 6. |
| 3 One semantic index | Exit passes on Windows. Semantic oracle passes and gates again. The editor's formatting context comes from the scan, one page at a time: exact at every size, ready 0.9 s after a structural edit at 100 MB and 1 GB; classified pages carry across edits; large selections are checked in the background. **Exit passes on Windows:** an edit near the start reads the same 328 K characters at 100 MB and 1 GB, and no file bytes. The module merge behind `rev.blocks` moves to Phases 4–5, driven by Find and Print. |
| 4 Find | Exit passes on Windows. Reader Find renders and searches pages in up to four workers and settles matches that span pages on the main thread; it reads the same text as the page on screen. At 100 MB: first match 110 ms, full count 4.0–4.2 s (was 87 s). At 1 GB: exact counts (3,048,779), first match 116 ms, navigation while counting, count 51–58 s, peak 1,821 MiB. Results below. |
| 5 Print | Part A done on Windows: Print asks what to print at every size (whole document, current section, sections through a chosen heading), limited to 1,000 estimated pages to stay within the memory budget. Passes at 20 KB, 2 MB, 100 MB and 1 GB, while reading and while editing. Part B (whole document to a PDF file, in 100-page batches joined by the host) passes on Windows. After every other step, 100 MB gives 122,793 pages in 10.8 min at a peak of 1,209 MiB (budget 1,536), and 1 GB gives 1,227,932 pages in six files in 116 min; that run's highest peak, over every step, is 1,758 MiB (budget 2,048). **Exit passes on Windows.** |
| 6 macOS and Linux | In progress. CI compiles the host, runs its tests and drives the app on macOS and Ubuntu: 200 KB through the PDF on every push, 100 MB and 1 GB through Print on request. On `1b01cdc` every function passes at 1 GB on both, the toolbar's commands and the Visual view's list, table and code edits included; its peaks, 2,549 MiB on Ubuntu and 2,290 MiB on macOS, were over the old budget of 2,048 and are within the new one of 3,072 (5,851 and 2,465 on `a5abbcc`). Two faults that showed in the next run only are fixed: see "One open path". Typing in a 200 KB document has a p95 of 72 to 96 ms on the CI machines, once past their allowance of 88. 100 MB through Print, on `6fe0995`, had only check faults, corrected since. |
| 7 Feature equivalence, one mode | In progress. One mode is done on Windows: every document of every size opens in the same store, editor, Find and Print, and the small-file code is deleted. Build `test-build-2026-12-19g` passes the native driver at 200 KB and 100 MB through the PDF, and at 1 GB through Print. Open: the features marked "small" below are checked only on small documents, and macOS and Linux have had only the checks in phase 6. See "Phase 7 progress" and "One open path". |

### One open path (19 December 2026)

Every document opens through the scan index, and the render-pass path is deleted: about 1,400 lines of the worker, its page splitter and reference store, the Reader's compressed pages, and the memory fallback view.

- **Long blocks.** A page grows to hold its block, up to 64 MiB. A paragraph is kept whole up to 4 MiB; a longer one, and code, lists, tables and quotes past their limits, show as pieces of about 64K characters.
- **Late facts.** A document whose facts come late (a renamed heading, a late definition) is scanned once or twice more, at about 13 s per GB each.
- **Limits.** Past 512 MiB of link definitions, later definitions are ignored. Past 512 MiB of heading IDs, later headings get long number suffixes. Footnote data over 1 GiB still fails with an error.
- **Tests.** The generated documents hold a long paragraph, one over 4 MiB, code, list, table, quote, unbroken text and a large embedded picture. With `--footnotes` they also hold unusual footnotes. The driver's `blocks` step compares each with its source, and follows the footnote links there and back. The UI suite's same check passes at 200 KB, 20 MB and 100 MB in Electron.
- **Run the tests** with `node tools/qa/run-tests.cjs`; `TEST_RUN_HANDOFF.md` describes the runs.

- **Memory on macOS and Linux.** Counting the editor's Find matches in a worker was tried and taken out: the peaks of two runs differ by 300 to 375 MiB in steps that the change did not touch, so it showed no gain. Most of the excess is garbage that WebKit has not collected; forcing it with `JSC_forceRAMSize` slowed the Linux run from 535 s to 706 s.
- **Two faults of timing, fixed.** Leaving the editor returns the Reader to the edited place once its pages load; scrolling away meanwhile was ignored, and Edit then opened at the old place. Select All while the last edit was still being stored kept the older revision, so formatting stayed off and a typed replacement was ignored. The UI suite's `editor-handoff-check.cjs` fails on the old code and passes now.
- **Four causes behind the failures of the 1 GB and Windows runs (19 December, evening; not yet in a build or on CI).**
  - The scroll bar's ends at 1 GB. Dragged to the top, the Reader showed the third page, and at the bottom it stopped two or three pages short: the spacer mapped from the middle of the view. This was "the caret at the start" at offset 98,404 on macOS and Linux. `MV_READER_WINDOW_ONLY` checks both ends with 14,000 pages.
  - Visual view did not open on Windows after an edit, Markdown view and Undo, in a document longer than the editing window. Undo cut the window at another place and every section boundary was dropped. Boundaries now follow by what the document grew, and edits that take in all of them leave the blocks around the caret.
  - The toolbar froze Visual view for seconds in documents of thousands of blocks, on every system and in 2.8.16 too: it asked `Range.intersectsNode` about every block for every button. It now walks only the selection, once. The table row "not added" was an edit waiting behind this.
  - The print-while-editing failure was the check's: its typed markers turn the first heading into text.
- **Two memory peaks on `9752046` (19 December, night; not yet in a build or on CI).** Reading the document was not the cause: the store's page cache is bounded and file bytes are freed after decoding. Both were garbage that piled up around a whole-document pass.
  - macOS at 1 GB reached 5,035 MiB while Find counted matches in the editor (2,186 to 3,143 in the six earlier runs on record). The shared finder folded each 64 KiB piece whole and mapped every character whenever the piece held one that was not ASCII, which in the fixture is nearly all of them: about 6.8 GiB of offset arrays and 5.6 GiB of strings for one Find. It now searches ASCII lines as they are, folds only the others, maps only those that can match, and reuses the arrays: none and 1.7 GiB, in about 60% of the time (estimated in Node from 64 samples of the fixture). The Reader's Find, the editor's and the workers' all use it. That this was the cause of the macOS peak is inferred; only a macOS run can show it.
  - Windows at 100 MB with footnotes reached 1,569 to 1,668 MiB on the way back to the Reader (budget 1,536; four runs). The new Reader was built on top of what the editor had left. `renderAfterStoreScan`, which every rebuild passes through, now asks for the release first. With the release triggered from outside on build 19x, three runs peaked at 1,197 to 1,387 MiB. macOS and Linux have no such release.
  - The typing and first-content failures of the same Windows runs (65 and 68 ms; 1,587 and 1,882 ms) did not come back: six plain runs gave 34 to 37 ms and 288 to 401 ms, with build 19w no different. Their cause is not known.
- **Known limit.** Where footnotes contain headings, an edit that adds or removes a heading scans the document once more in the background. The app check allows for it.

Open:

- The Windows app checks on `test-build-2026-12-19w`, plain and with footnotes, at 200 KB, 100 MB and 1 GB. The last footnoted 200 KB run, on build 19u, failed four checks. Two, video and list text, were faults of the checks; the two about printing a section while editing are not explained; the footnoted 1 GB run was invalid, because the screen was locked.
- Fixed 20 December: every formatting command, Copy and Cut now work on a selection wider than the loaded text, in Markdown view and, after Select All, in Visual view. The line-by-line rules are written once (streaming-inline-format.js) for both sizes. Copy and Cut stop at 128 M characters, the most one string holds. Divider, Table and Video go after such a selection, in Markdown view.
- Fixed 20 December: Visual view wrote each wrapped line of an edited paragraph back as its own paragraph (the new build kept line wraps as line breaks; 2.8.16 showed them as spaces). Paragraphs with reference links are now editable in Visual view, which 2.8.16 did not allow.
- Still different by size: Visual view shows one section of a large document at a time, and Find in the editor covers the source only there. A Visual view Select All on a large document selects the section on screen but acts on the whole document.
- The host adds no Print to the right-click menu on macOS and Linux, and WebKit's own menu is not known to have one. Not tried in the app.

### Phase 7 progress (19 December 2026)

- **One mode.** `showDocument`, a new file, a pasted note and an opened file all get an `OpenDocumentStore` and the `PagedSourceEditor`. Removed: string-mode editing with its undo history and snapshots, the editor's "virtual search" above 1 million characters, the in-page (`<mark>`) Find, the whole-document print renderer and parser fallbacks, and the size thresholds. Only the short preview shown while a file opens has no store.
- **Word count.** The scan worker counts words as it reads the file. Chunks with Japanese, Chinese, Thai, Lao, Khmer or Myanmar text are left to the page, which segments them in the background while the document is edited: segmenting makes an object per word, and in the worker that grew a heap that stays for the document's life (about 150 MiB). The counter follows Undo and Redo; it used to start over, and showed the undone text until it did. An intermediate version that segmented every word group on its own took the 100 MB edit step to 1,750 MiB.
- **The background check of wide selections is gone.** It existed to enable formatting buttons for selections wider than the context cache. The Markdown view now offers formatting always, as 2.8.16 did, so nothing asks.
- **Driver.** The edit step now also checks formatting after a structural edit and for Select All, and fails when edits read more than 32 million characters or the word count reads the document more than once.

Measured on `test-build-2026-12-19g`:

| | 200 KB | 100 MB | 1 GB |
| --- | --- | --- | --- |
| Steps passed | all, with the PDF | all, with the PDF | all through Print |
| Open complete | 1.3 s | 2.1 s | 16.0 s |
| Typing p95 | 16 ms | 24 ms | 31 ms |
| Peak private memory | 849 MiB | 1,209 MiB (budget 1,536) | 1,772 MiB (budget 2,048) |

**Feature inventory against 2.8.16.** "All sizes" is the native driver at 200 KB, 100 MB and 1 GB. "Small" is the UI suite, which runs the same engine on documents up to a few MB. Windows only.

| Feature | Checked |
| --- | --- |
| Open, progress, cancel, read errors | All sizes; cancel and errors small |
| Reader scrolling and page windowing | All sizes |
| GFM rendering, footnotes, alerts, task lists, code highlighting, copy buttons | Small, and the semantic oracle |
| Headings, links and anchors | Small, and the semantic oracle |
| Find in the Reader, next and previous | All sizes |
| Find in the editor | Small |
| Markdown editing, Undo, Redo, Select All | All sizes |
| Toolbar formatting and shortcuts | Availability at all sizes; results small |
| Visual view: text, lists, tables, pictures, links, code and JSON blocks | Small |
| Word count | Reads at all sizes; values small |
| Save, Save As, reopen | All sizes, compared byte for byte |
| Pictures carried by Save As, including ones Undo can restore | Small |
| Mixed line endings: Save explains, Save As writes a copy | Small |
| Crash recovery | All sizes |
| Close and Quit prompts | Small |
| Print | All sizes; 1,000 pages at most in one job |
| Save as PDF | 200 KB and 100 MB on this build; 1 GB on 18j |
| Themes, fonts, localization, About, updates | Small |

Known differences from 2.8.16: a footnote backlink has no space before it, and Visual view shows a document of more than 256 K characters one section at a time.

### Phase 2 progress (17 December 2026)

- **Driver.** `--until edit` copies the fixture, then types at the start, middle and end in the source editor, checks Undo and Redo, saves, and checks that the saved file without the markers matches the original byte for byte. It records typing latency (input to next frame). `--console`, `--worker-heaps` and `--allocators` print diagnostics.
- **Results.** 100 MB: typing p95 30–40 ms, Save 1.5–2.0 s, peak 1.1 GiB: PASS. 1 GB: typing p95 30–43 ms, Save 11.5 s, saved file verified, peak 2.1–2.3 GiB (budget 2 GiB): FAIL on memory only.
- **What changed.**
  - Save writes through one 4 MiB WebView2 shared buffer instead of 256 KiB base64 messages. At 1 GB, Save went from 38 s of writing to about 11 s.
  - After Save the native host reports the committed file's hash, and the store adopts the index it built while writing, so Save no longer rereads the file. At 1 GB that removed 11 s.
  - A stored document without a page index (after an edit) is scanned from the store into indexed pages, like an opened file, instead of taking the render pass. At 100 MB, reopening the Reader after an edit went from 36 s to under 1 s. A read failure in that scan fails the render as before, and Cancel works during it.
  - The editor's context rebuild waits while the Reader scans, so two full passes never run at once.
  - Batched reads copy each 256 KiB slice out of the shared buffer and release the buffer, so cached slices no longer pin 4 MiB batches.
  - Returning from the editor fills the selected Reader pages before restoring the selection, because the Reader mounts pages near the viewport.
- **Incremental page index (later the same day).**
  - The Reader keeps its scan's page list with the edits made since, composed into one changed span per revision (Undo and Redo included). On the next refresh it rescans from the page before the span until the scan reaches an old page start at a neutral cut. It keeps the pages before, shifts the pages after, and moves their page metadata (including pages spilled to IndexedDB) instead of copying it. At 1 GB a typing edit rescans 2–3 pages instead of 15,069.
  - The region takes the heading IDs of the pages it replaces when its sequence of heading bases and short IDs is unchanged (`adoptHeadingIds`): duplicate-heading suffixes depend only on that sequence. A region that changes a heading, holds a reference or footnote definition, or a document with link aliases or footnotes, scans everything as before. `test-markdown-scan-index.cjs` checks 3,337 random edits on two seeds against whole-document renders.
  - Reader pages read from the source wait as placeholders while the source is newer than the Reader, instead of failing with "Could not recover the source". A search running then stops and runs again when the Reader is refreshed.
  - The editor opened at the wrong place in a windowed Reader: pages outside the window report a top of 0, which broke its binary search for the page in view. It now searches only the laid-out pages.
  - The driver had been typing all three markers in one place: its middle caret expression never ran (an escaped newline), a closed toggle was sometimes ignored, and a restored Reader selection decided where the editor opened. It now checks that the markers land at the start (≤ 2%), middle (20–80%) and end (≥ 98%) of the saved file.
- **Save from a recipe and heading edits (later the same day).** These closed the 1 GB edit exit: peak 2,571 → 1,775 MiB, edit step 34.7 → 22.1 s.
  - Save sends the host copy requests for runs of whole original pages and encodes only the rest. A copied run starts and ends on clean UTF-8 and line-ending boundaries, has no BOM page and is at most 16 MiB. It is used only when the file is valid UTF-8 with one line ending (not lone CR) that the save keeps, and the save index adopts the copied pages' records. The native host reads the range through the read session, which checks the file has not changed since it was opened, and writes it in sequence with the written chunks (`document.saveStreamCopy`). Save As keeps the full path (it rewrites image references). 100 MB Save went from 1.3–1.9 s to 0.5 s. `test-open-document-store.cjs` checks 160 random saves (LF, CRLF, CR, mixed, BOM, emoji) against normal saves, and that the adopted index matches a fresh one.
  - A region whose headings changed no longer forces a full scan. The page list keeps every heading's base and short ID in typed arrays (`HeadingTable`, about 8 bytes a heading). Heading IDs interact only within a class of strings (a base, its short ID, and strings one "-" suffix apart). Classes whose sequence in the region is unchanged keep their IDs; changed classes are numbered from the document start through the region, unless a heading after the region is in one of them (then it scans everything). In the random edit test about 27% of merges number this way and about 1.4% still need everything.
  - The scan trusted a `#` line as a heading without parsing it. A line with a pipe can be a table's header row, so those lines now go through the parser (found by the random edit test).
- **Edit journal and crash recovery (18 December 2026).**
  - The per-session IndexedDB database that already held inserted text also keeps the journal: one record per published revision (the edited ranges with the slabs of their inserted text, or a move to an earlier revision for Undo and Redo), plus the base file's identity (length and SHA-256 chain hash) and how to reopen it. The store writes the record before it publishes the revision, so an edit the editor has seen is in the journal. A session that ends normally deletes its database; one that crashes leaves it.
  - At startup the app lists abandoned databases with a journal and asks whether to recover the newest (a dialog in the page, translated into all 21 locales as drafts). Recovering reopens the file, checks that its length and hash are unchanged, replays the journal (revision numbers continue, so the recovered session keeps journaling) and shows the document as unsaved. A changed file discards the journal with an explanation; a file that cannot be opened keeps it for the next start.
  - The renderer never learns file paths, so the native host gives each file session a `recoveryTicket`: the path sealed with DPAPI for this Windows user. `document.openRecovery` unseals it and opens that file, so a compromised page can only reopen files it was given. The host now reloads the page after any unexpected renderer exit, not only out of memory; a second exit during that reload closes the window instead of looping.
  - The native driver's `recover` step types an edit, waits until it is stored, kills the renderer process, accepts the prompt after the reload and saves. Recovery takes 2.5 s at 20 KB, 4.8 s at 100 MB and 31 s at 1 GB (reopen, hash and Reader scan); peak 1,555 MiB at 1 GB through every step. Typing p95 with the journal is 31–37 ms. `test-edit-journal.cjs` checks random edits, multi-range edits and Undo moves through two crash-and-recover cycles each in real IndexedDB, and that a journal for another file is refused.
  - `check-native-dialog-labels.cjs` had been failing since the shared-buffer bridge (its mock refused the new event); fixed.
- **Save As and reopen (18 December 2026).**
  - The isolated test build takes the Save As and Open paths from `MARKDOWN_VISION_TEST_SAVE_AS_PATH` and `MARKDOWN_VISION_TEST_OPEN_PATH` instead of a dialog. The driver's `saveas` step saves as a new file (it must equal the document byte for byte), saves an edit there (only the new file changes), and reopens the new file through Open (the store's chain hash must equal the file's). The full Phase 2 exit is `--until saveas`.
  - Save As now copies unchanged pages on the host too. The image-reference scan still reads every character in order, but copied text is no longer encoded and transferred: 1 GB Save As went from 12.2 s to 4.5 s.
  - After a save the Reader keeps its page record: the saved file holds exactly the saved revision, so the record moves to the new store and the next refresh rescans only what changed since the Reader rendered. Before, leaving the editor after a save rescanned the whole document.
  - Watch: reopening a 1 GB file while a 1 GB document is open peaks at 1.82–1.92 GiB (three runs), the highest point of the exit. The old store is disposed when the new preview appears, so this is mostly uncollected garbage on top of the open.
- **Still open.**
  - Tauri has no recovery ticket yet, so it keeps no recoverable journal (Phase 6).
  - The 1 GB reopen (Open of a 1 GB file while a 1 GB document is open) peaks at 1.72, 1.82, 1.92, 2.03, 2.60 and 2.15 GiB across six runs; the high one is a transient renderer spike (2,375 MiB in the renderer) between samples, in the run with the fastest reopen. The old document stays whole until the new one shows, so Cancel can return to it. Releasing it when the read starts would bound this, at the cost of what Cancel restores.

### Print rebuilt (21 December 2026)

This replaces how Print worked after Part A below; the PDF export (Part B) keeps its design.

- **Why.** On Windows the preview was blank: one empty sheet for a 52-page document. The app emptied the print document when `printMarkdown()` returned, and WebView2's `ShowPrintUI` returns while the preview is still opening. The macOS and Linux calls returned as early. The tests did not see it, because they replaced `printMarkdown()` with a recorder that held the pages.
- **One page builder.** The whole document, a part and a PDF batch are all copies of the Reader's pages (`buildPrintDocument`, `readerPrintPage` and `appendPrintPage` in `app.js`). The separate whole-document renderer, which scanned the source again, the string renderer in `beforeprint`, and Electron's isolated print window are gone.
- **One rule for the hosts.** `printMarkdown()` resolves when the system has finished printing or the user has cancelled, and until then the pages stay: the system reads them again when the user changes the paper, say. Windows waits for `afterprint`. macOS and Linux run a WebKit print operation and wait for its end (`native-tauri/src/pdf/print.rs`, shared with the PDF export). The app's Cancel button also ends the wait.
- **What the user sees.** Print goes straight to the system's window, as in 2.8.16. The app asks what to print (the current section, a range, or the whole document as a PDF file) only when the document is longer than 1,000 pages. This supersedes the decision of 18 December to ask at every size.
- **Checks on real output.** The Windows driver opens the real print window, compares its page count with the document's, checks that the pages stay until it closes, and cancels. On macOS and Linux the test build prints to a file through the same operation, and the driver reads its first and last page. The Linux package test prints through the real window and reads the document's first and last lines from the file.

### Phase 5 measurements (18 December 2026)

- **How Print works on Windows.** Print renders the whole document into `#printDocument` in the window that holds the draft, then opens WebView2's print dialog, whose preview paginates all of it. The isolated print window exists only on Electron, which does not ship.
- **Driver.** `--until print` replaces the dialog call with a recorder, times the preparation, then times Chromium's pagination with `Page.printToPDF` (the preview's work) and checks the window afterwards.

  | Source | Prepare | Elements | Pagination | Pages | PDF | Peak | Window afterwards |
  | --- | --- | --- | --- | --- | --- | --- | --- |
  | 2 MB | 1.0 s | 140 K | 12.4 s | 2,439 | 51 MB | 1,827 MiB | fine |
  | 20 MB | 13.6 s | 1.4 M | failed after ~9 min ("Printing failed") | – | – | 1,598 MiB | unresponsive |

- **What follows.** About 1,200 printed pages per MB of the mixed fixture: 100 MB would be about 120,000 pages, 1 GB about 1.2 million (about 25 GB of PDF). Whole-document Print in one window cannot reach 100 MB, and at 20 MB it hangs the window holding the draft. 2.8.16 used the same path, so it had the same ceiling.
- **Decision (18 December 2026): C.**
  - **A first, at every size:** Print asks what to print: the whole document, the current section, or a range of headings, plus "from the current position" for documents without headings. Each choice shows an estimated page count. A choice above the measured whole-document ceiling is greyed out with the reason. The ceiling lies between 2 and 20 MB; measure 5 and 10 MB first.
  - **B after:** the whole document goes to a PDF file in batches of about 1 MB, joined on disk and opened in the system PDF viewer. This needs a PDF combiner in the C++ and Tauri hosts.
- **Part A results (18 December 2026).**
  - Print opens a dialog at every size for a stored document. The choices are the whole document, the current section (the heading in the top quarter of the view, or the caret's while editing), and the sections from the current one through a chosen later heading (up to 200, or "as much as fits" where there are none). Each choice shows an estimated page count. A choice over the limit is greyed out with the reason. A draft held as a string (a small document being edited) still prints whole without the dialog until Phase 7.
  - **Limit: 1,000 estimated pages.** Chromium's print memory grows with the page count, about 0.85 MiB per page (610 pages: 1,025 MiB peak; 1,220: 1,543 MiB; 2,439: 2,542 MiB, mostly the renderer and the print compositor). 1,000 pages keeps Print within the 1.5 GiB budget; the mixed fixture reaches it at about 0.8 MB. Whole documents longer than that go to part B. 2.8.16 printed them whole at that memory cost, up to about 10 MB.
  - **Estimates.** Pages are measured in an off-screen box with the print page's width and type size, so the estimate covers the measured pages exactly. The whole document is extrapolated from them. Measured against Chromium's page counts: 23 vs 25, 81 vs 86, 143 vs 152, 979 vs 1,043, 2,290 vs 2,439 (4–8% low).
  - **Parts render from the Reader's pages** (`getSearchPageContent`), clipped at the heading elements, so their cost does not grow with the document. At 1 GB the dialog plans in about 110 ms, and a 154-page range prepares in 111 ms and lays out in 1.1 s; peak 1,802 MiB.
  - Without current Reader pages (an edit not yet shown), a document whose last estimate fits prints whole at once; otherwise Print waits up to 5 s for the Reader.
  - Driver `--until print`: the whole document at small sizes, unavailable above the limit; the current section; the longest range; and the current section while editing. Each checks Chromium's page count against the estimate (within a factor of two) and that the window still responds afterwards.
- **Part B (18 December 2026): the whole document to a PDF file.**
  - **What the user sees.** The Print dialog has a fourth choice, "Whole document as a PDF file", at every size, with the document's estimated page count; its button reads "Save as PDF". After the save dialog, the status line shows progress with Cancel, and the finished file opens in the system PDF viewer. Above the 1,000-page limit the dialog's note points to it.
  - **How.** The page renders about 100 pages at a time (measured as Part A measures) from the Reader's pages into `#printDocument`, and asks the host for each batch (`pdf.batch`). The host has Chromium write that batch as a PDF (DevTools `Page.printToPDF`, untagged, on the region's paper: A4, Letter, Legal or A3) and reads it back in 8 MiB pieces. A worker thread joins it into the output file (`native-cpp/PdfJoin.h`): objects renumbered, link annotations written inside their page (about two objects a page), each batch's page tree kept under one tree built at the end, and destinations merged. The file is written beside the chosen path as `.partial` and moved into place when finished. Past 2 GB the joiner continues in a new file (see Part files).
  - **Links across batches.** Chromium keeps a link only when its target is in the batch, names destinations by the URL-encoded fragment, and writes one only for a target that a link in the batch points to. So each batch gets an empty element for every target outside it (the joiner drops those placeholder destinations) and hidden links to its own targets that are linked from elsewhere: fragments found by a scan of the source, fragments linked by earlier batches, and footnote references, which their notes link back to. Footnote references, their notes' links back, and heading links all resolve in the joined file.
  - **Memory and batch size.** The renderer's memory while Chromium writes a batch depends on the batch, not on how many batches came before: at 10 MB, 400-page batches peak at 1,309 MiB, 200 at 1,015, 100 at 899 and 50 at 884, and 100 takes a fifth longer than 400 (48 s against 40 s). Batches are 100 pages. With 400-page batches 100 MB peaked at 1,665 MiB, over the budget.
  - **Part files.** Windows' own PDF reader refuses a file of 4 GiB or more (a 3 GB test file opens, a 5 GB one does not, with either cross-reference form), and 1 GB of Markdown makes 11.6 GB of PDF. Past 2 GB the output continues in numbered files, "Notes (part 2 of 6).pdf", named in the interface language; the first opens at the end. A link to a target in another part is a `GoToR` action to that file. Viewers differ in whether they follow those; this was checked in the files' structure, not by clicking in a viewer.
  - **Garbage.** With a 1 GB document's JavaScript heap the renderer lets 700 MiB or more of Blink garbage build up, during a PDF, Print and Reader rebuilds, so whether a 1 GB run stayed under budget depended on when a collection happened to run (Print alone ranged from 1,940 to 2,452 MiB). One host step now decides: it asks for a full collection once the renderer has grown 256 MiB since the last one (about 0.34 s at 1 GB, 0.1 s at 100 MB). It runs before every PDF batch, when a document finishes loading, when Find's workers end, and around Print. It replaces the collection every 8th batch.
  - **The Reader during a PDF.** Each batch changed the page layout, so the Reader's 14,035 page sections were styled and laid out again every time. From the second batch on the Reader is hidden, with progress and Cancel still shown, and it returns to the same place at the end. Find's count waits until the export ends.
  - **Found by running every step before the PDF.** Reader Find kept its workers until the document closed, about 550 MiB at 100 MB; they now end after 5 s without a request. Print after an edit the Reader had not shown failed on a large document and offered no choices on a small one. Part A's "while editing" check had no such edit, so its pass did not cover this; Print now refreshes the Reader first, and the driver types an edit before that check. That refresh then reran Find inside the editor, which moved the caret to the first match and printed the wrong section; a Reader render no longer searches while the editor is open.
  - **Results.**

    | Source | Pages (estimate) | Time | PDF | Peak | Windows reads |
    | --- | --- | --- | --- | --- | --- |
    | 20 KB | 25 (23) | 1 s | 0.3 MB | – | all pages |
    | 2 MB | 2,442 (2,290) | 9 s | 21 MB | 1,323 MiB (400-page batches) | all pages |
    | 10 MB | 12,279 (11,448) | 59 s | 107 MB | 735 MiB | all pages |
    | 100 MB, after every other step | 122,793 (114,524) | 10.8 min | 1.16 GB | 1,209 MiB | all pages |
    | 1 GB, after every other step | 1,227,932 (1,144,295) | 116 min | 11.6 GB in six files | 1,636 MiB (p99 1,471) | all pages of all six |

    Before these fixes, 1 GB peaked at 2,276 MiB in one file that Windows refused, then at 2,572 MiB in six files; 100 MB peaked at 1,488 MiB and took 12.5 min. Checking the 1 GB files' structure took 3 min. Their 3,048,779 links are all external: the mixed fixture has no internal links, so links between parts are covered only by the smaller tests.

    The computer ran about 25% slower for the later runs: the build that took 9.3 min at 100 MB wrote 284 MiB in its first two minutes then, and 216 MiB when run again.

    Checking the 100 MB file's structure took 5 s, and Windows opened it and drew the first and last pages in 5 s.
  - **Checks.** `tools/qa/test-pdf-join.cjs` joins three Chromium batches with links between them (both cross-reference forms), checks the structure with `tools/qa/pdf-structure.cjs` and has Windows' own PDF reader (`Windows.Data.Pdf`) open the file and draw pages; it also checks that the joiner refuses input it does not read. The harness saves a document of 26 sections in one-page batches and checks, as Chromium and the joiner treat them, that every link resolves and that cancelling leaves nothing behind. The driver's `--until pdf` saves the fixture as a PDF through the dialog, then checks the file's structure, its page count against the estimate, its links, and that Windows reads every page and draws the first and last.
- **Approach found for A.** Don't stream from offset 0: `renderLargeStoredPrintDocument` runs a reference-collecting pass over the whole file. Instead, render only the Reader pages that cover the range, in context, through the virtualizer (`getSearchPageContent` → `readSourceBackedPage`, the same path that remounts pages). Clone them into `#printDocument`, and trim at the heading elements on the first and last pages. In edit mode, wait for the Reader's region rescan so the page records match the revision. The driver's `--until print` step measures it.

### Phase 4 progress (18 December 2026)

- **Before.** Reader Find mounted every page in the DOM, sanitized it and walked its text nodes on the main thread: 2 MB in 1.6 s, 100 MB in 87 s. A 10 s profile at 100 MB: matching 2.6 s, sanitizing and building the DOM 2.6 s, walking text nodes 1.1 s, idle 1.7 s.
- **What changed.**
  - `rendered-search.js` (new, shared by the page and the workers) holds the Unicode matcher that used to be in `app.js`. It also derives a page's search text straight from the worker's HTML: the text the page shows, without controls, with a line break where a block starts or ends, and with the fragment's edges trimmed as the sanitizer trims them. Where it cannot be sure (HTML from the document, an unknown entity, unbalanced tags) it says so, and that page is searched in the DOM as before.
  - The worker's `search-page` renders one page with plain code fences, derives its text, and counts only the matches that cannot reach the next page. The page side keeps a pool of `max(1, min(4, cores − 2))` workers and asks for pages ahead of the merge.
  - `RenderedFindMerger` joins the pages in order and settles the matches near each page boundary as one left-to-right scan of the whole text would. If a match across a boundary covers the start of the next page's count, it asks for that page again from the right offset. It keeps checkpoints, so the n-th match maps to its page and offset without holding the text.
  - Navigation works while counting: the next match mounts its page and locates the match in the page's DOM text. The driver checks that this DOM text equals the worker's text on sample pages, and the app counts any page where the two disagree (`searchState().mismatches`).
  - The old DOM Find stays as the reference (`window.markdownVisionDomFind`). The driver compares the two at 2 MB and below. It went in Phase 7.
- **Faults found on the way.** Every page went to the DOM: the worker reported HTML from the document because the task-list checkboxes, which the renderer adds after parsing, were counted as document HTML. Now the check runs on the parser's output, before decoration. Then a growing string flattened on every text node, which cost 37 ms per page. Now the text is joined once (2 ms per page). Last, the text's end differed by the whitespace the sanitizer trims.
- **Measured (native host, mixed fixture).** Per 64 KiB page in a worker: render 7.5–8.8 ms, text 1.5 ms, count 1.9 ms, read 0.3 ms.

  | Size | Query | First match | Full count | Matches |
  | --- | --- | --- | --- | --- |
  | 2 MB | Arboryx | 111 ms | 242 ms | 6,096 (DOM Find agrees) |
  | 100 MB | Arboryx, CAFÉ, example | 107–112 ms | 4.0–4.2 s | 304,876 each |
  | 100 MB | MV-FIXTURE-LAST | 4.2 s (last page) | 4.2 s | 1 |
  | 1 GB | Arboryx | 116 ms | 51 s | 3,048,779 |
  | 1 GB | MV-FIXTURE-LAST | 58 s (last page) | 58 s | 1 |

  No page disagreed with its DOM text, and no page fell back to the DOM. **The Phase 4 exit passes on Windows.** Peak private memory at 1 GB: 1,821 MiB.
- **Not done.** Source-mode Find (the editor's search) still has its own index in `editor-ui.js`; it shares the matcher but has not been measured at 1 GB. Merging both behind one `rev.find` waits for Phase 7, together with removing the DOM Find.

### Phase 3 progress (18 December 2026)

- **Semantic oracle.** Passes in every configuration and gates `check:semantic-core` and CI (details under Harness and tools).
- **Formatting context from the scan.** (Phase 7 removed the toolbar blocking described here; the index now serves link and definition freshness.) The toolbar blocks formatting wherever the context index cannot prove the caret is in prose. Two faults made it unusable on large documents:
  - At open the index took the scan's line ranges, capped at 2,048 per page. The mixed fixture has about 2,170 per 64 KiB page, so 28 of 29 pages overflowed and formatting was blocked almost everywhere. Keeping every range would not scale: about 35 million at 1 GB, against a 32 MiB (1.3 million range) budget, which a full markdown-it pass also exceeds about 50 MB in.
  - After a structural edit (Enter, say) the rebuild never ran: the region path threw on `retainRevision(...).catch` and the timer swallowed it. Before the region path, the fallback was a full markdown-it pass (about 54 s at 100 MB).
- **What changed.** `ScanContextIndex` (in `markdown-context-index.js`) keeps only page starts. The scan cuts pages where parsing restarts exactly, so a page's ranges come from scanning that page alone (`classifyScanPage` in `app.js`, page side, about 1 ms per 64 KiB) the first time a query needs it; 32 pages are cached. It keeps the edit-log mapping of `MarkdownContextIndex`, pins its revision until disposed, and answers `index-incomplete` until a needed page is classified. After an edit, the rebuild rescans only the changed region from the Reader's scan record (read, not consumed) and makes a new page list; the full pass remains the fallback when the record is missing or the region changes definitions.
- **Results.** At 20 KB, 100 MB and 1 GB the caret context after Enter and Backspace is exact (`known-prose` in prose) and ready 0.85–0.91 s later, most of it the 750 ms debounce; the rebuild itself takes about 30 ms. `scanContextMatchesWholeScan` checks page-by-page answers against an index of the whole document's scan (4,400 queries per seed, small caches with evictions, edit mapping, reuse, release).
- **Scan fix.** A setext underline inside a quote (`> text` then `> - `) is a heading to markdown-it but the scan missed it, so heading IDs could be wrong after such an edit (seed 7 of the region-edit test). Such lines now go to the parser.
- **Pages across edits.** A rebuilt index takes the classified pages outside the edit from the one it replaces, shifted by the edit's length change, where `store.sameSourceRange` proves the source identical. In the app every cached page outside the edited pages is kept (the cursor's 1–3 pages; the edited ones are rescanned).
- **Large selections.** A selection wider than the 32-page cache is checked page by page in the background, stopping at the first range that blocks formatting, and the answer is kept until the next edit. Only Bold, Italic, Strikethrough and Inline code use it (the whole-document selection path). The editor's edit-dependency check stays refused for wide ranges: it never spans more than one editor window.
- **Measured (native host).** Page classification run one page at a time, text read included: 0.7 ms per page at 2 MB, 1.3–1.6 ms at 100 MB and 1 GB. A pure-prose Select All therefore takes about 2.5 s per 100 MB, about 25 s at 1 GB, in the background. In the mixed fixture the first page blocks, and Select All settles in 70–80 ms at 1 GB. The toolbar's page lookups hit the cache 85–99% of the time. Queued classifications average 18–37 ms from request to answer, mostly waiting behind the other three. The driver reports these in `checks.contextPages` and `checks.selectAll`.
- **Open finding.** At 100 MB only, the first Ctrl+A in the source editor takes 3.3–3.5 s, all inside Chromium's `Editor::SyncSelection` (11–21 ms at 2 MB and 20 MB, 70–80 ms at 1 GB; a second Ctrl+A takes 58 ms). Not paging (page faults equal across sizes), not garbage collection (heap 70 MB) and not the DOM (about 30,000 elements at both sizes); the cause is not yet known.
- **Exit measured.** The driver counts bytes read from the file and characters handed out by the store (`checks.fileReads`). An edit near the start, its context rebuild and the Reader's rescan included: no file bytes at any size; 327,689 characters at 100 MB and at 1 GB, 157,735 at 100 KB (a rescan reads two 64 KiB scan pages, more than that whole document). The whole edit step before Save reads about 6 MB from the file at both 100 MB and 1 GB, to show the middle and the end. Formatting is not disabled document-wide (see above). **The Phase 3 exit passes on Windows.**
- **Parser modules (inventory).** Six modules parse Markdown:
  - `markdown-scan-index.js` (1,339 lines): the open-time scan. Pages cut where parsing restarts exactly, heading IDs, context ranges, references; the region rescan after edits. Runs in the worker and in the page.
  - `large-markdown-worker.js` (2,300): markdown-it in a worker. Streams rendered pages for the Reader and Print (`stream-*`), re-renders a page in context (`page-reconstructed`), long-paragraph streaming.
  - `markdown-page-stream.js` (1,207): a second page splitter (render pages of up to 256 KiB carrying block context) and reference storage in IndexedDB, used by the Reader, Print and the paged editor.
  - `markdown-page-reconstruction.js` (147): asks the worker to re-render one page in context (Reader remounts, Reader Find).
  - `markdown-context-index.js` (1,266): the editor's formatting context; `ScanContextIndex` now draws on the scan's pages.
  - `streaming-inline-format.js` (264): Bold, Italic, Strikethrough and Inline code over a whole-document selection.
  - Edit classifiers on top: `markdownContextEdit`, `provenPlainParagraphEdit` and `changesDocumentDefinition` in `paged-source-editor.js`, and `sourceMarkdownContextBlocksCommand` and the fence checks in `editor-ui.js`.
  - The duplication that matters: two page splitters (scan pages and render pages) and two block-state trackers. The scan's pages are exact restart points, so they can serve as the render pages too.
- **Not done, and where it goes.** Merging the modules behind `rev.blocks` and `rev.render`. The exit passes without it, so the merge is driven by its consumers: Find (Phase 4) is the first `rev.blocks` consumer and removes Reader Find's page reconstruction; Print (Phase 5) paginates the same records. The edit classifiers go when the editor takes its context from `rev.blocks`.

### Phase 1 results (17 December 2026)

- **Exit, 100 MB** (`qa:native-100mb -- --until scroll`): PASS. First content 187 ms after page load (490 ms including host start). Open complete in 3.4 s. Scroll to the end 259 ms and back 260 ms. Peak 578 MiB private (budget 1.5 GB). The Phase 0 baseline stopped at 36% open with 4.6 GiB.
- **Exit, 1 GB** (`qa:native-1gb -- --until scroll`): PASS. First content 164 ms after page load. Open complete in 31 s. Scroll to the end 272 ms and back 279 ms. Peak 1,175 MiB private (budget 2 GB).
- **Small files:** 20 KB and 2 MB pass every budget, including Find. The 2 MB first content went from 2.6 s to 0.5 s and its peak from 1.8 GiB to 318 MiB.
- **What changed.** `document-core.js` holds the store, `uiState` and the Governor. Every Reader page can be dropped and rebuilt from source. Open uses the scan index (decision 6), not the markdown-it context pass; at 100 MB it went from 54 s to 3.4 s. Indexed pages are 64 KiB of source, not 256 KiB. Dragging the scroll bar deep into a spacer now jumps straight to the matching page, instead of mounting every page on the way. That jump is what removed 600,000 retained DOM nodes and the 2.2 GB peak at 1 GB.
- **Find is not done.** The full `qa:native-100mb` still fails on Find: 78 s against 10 s, peak 999 MiB. That is Phase 4's exit.
- **Known slow paths.** Documents with footnotes are not indexed and open through the full render pass. The host reads files at about 37 MB/s, which is most of the 31 s open at 1 GB; WebView2 shared buffers are the fix.
- **Harness and tools.**
  - The renderer UI harness copied its own asset list. That list lacked `markdown-scan-index.js`, `document-core.js`, `streaming-inline-format.js` and `indexeddb-insert-buffer.js`, so it had been testing the Reader without DocumentCore. `check-web-asset-lists.cjs` now covers that list too.
  - The harness never printed renderer errors, because Electron 42 reports the console level as a name. Printing them found that opening Settings threw (`refreshLanguageSelection`, left over from 2.8.27) before installed fonts could load. That is fixed.
  - The native driver now stops with a clear failure when its window is hidden (minimized, or the session locked), instead of waiting forever.

### Phase 0 results (17 December 2026)

- **Acceptance commands.** `npm run qa:native-build` builds an isolated-test host into `dist/qa-native`. `npm run qa:native-100mb` and `qa:native-1gb` run `tools/qa/native-cpp-large-document.cjs` against it. The driver opens a generated mixed-GFM file through DevTools, runs Find for the last line and samples private memory for all host and WebView2 processes. It exits 0 on pass and 1 on fail, and `--out` writes a JSON report.
- **Baseline, 100 MB:** FAIL. The safety stop ended the run at 36% open: 2.37 million DOM nodes, 4.6 GiB private memory. First content had appeared. Find and Save were not reached. 1 GB is not run until 100 MB passes.
- **Small documents:** a 20 KB file passes every budget. A 2 MB file opens and finds correctly but misses the responsive budgets: 2.6 s to first content and 1.8 GiB peak. Phase 1 has to cover both, not just very large files.
- **Packaging.** `tools/check-web-asset-lists.cjs` compares the six packaging lists with the scripts the page and worker load. It found `build.bat` missing 3 scripts and `installer.nsi` missing 8. Releases were unaffected only because the host rewrites its embedded assets at startup. Both lists are fixed, and the check now runs in `build.bat`, `predist` and CI.
- **CI** (`.github/workflows/core-engine-check.yml`). On Ubuntu: asset check and the 15 core component suites, plus the semantic oracle (a gate since Phase 3). On Windows: builds the x64 host, runs `--markdown-vision-test-document-sessions` and opens a 20 KB document with Find through the QA driver (`--smoke`: timings reported, not enforced). All three are gates. `build.bat` now finds Visual Studio through vswhere.
- **CI DevTools on the hosted runner:** resolved. The runner is elevated, and an elevated WebView2 host ignores `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` and the per-user policy. CI passes the port through the machine `AdditionalBrowserArguments` policy, and the small-document open is now a gate. The note at the top of the driver explains how to do the same locally when the host runs elevated.
- **Semantic oracle:** passes in every configuration since 18 December 2026 and is a gate again, in `check:semantic-core` (so `predist` and `preinstaller`) and in CI. The 6 failures had one cause: the offset resolver for paragraphs larger than the carry window admitted only `[A-Za-z0-9 ]` as plain text, so any é or emoji showed the whole paragraph as raw source. Characters past ASCII start no inline syntax (linkify needs an ASCII `.`, `@` or `:`) and markdown-it trims only ASCII spaces, so they are now ordinary text; emphasis bodies admit Unicode letters and digits but not punctuation, symbols or whitespace, which change flanking. A randomized test (`longInlineUnicodeMatchesWholeParser`) compares 60 long paragraphs per seed, top level and in lists and quotes, with the whole-document parser.
- **Documents.** This folder now holds this plan, `PROJECT_DESCRIPTION.md` (updated to 2.8.92 and the shipping hosts), the capacity review and the unrelated editor plans. The 33 earlier handoffs are in `history/`.