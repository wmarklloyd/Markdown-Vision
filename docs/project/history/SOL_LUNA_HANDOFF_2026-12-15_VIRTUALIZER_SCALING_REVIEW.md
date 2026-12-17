# Sol code review: Reader virtualization scaling guidance for Luna

Date: 2026-12-15  
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`  
Branch: `fix/large-document-search`

This review inspects the current `src/web/reader-page-virtualizer.js` and the latest large-file evidence. It is implementation guidance, not a release sign-off. The findings below identify code paths that scale with total page count; profile them before attributing a measured slowdown to any one path.

## Highest-priority findings

### 1. Trimming repeats full-record scans as pages arrive

At `_trim()` (around line 839), each scheduled pass filters `this.records`, checks whether candidate sections are still in the root, sorts candidates by recency, then scans `this.records` again to recount resident pages and bytes. `_scheduleTrim()` is triggered by page registration, IntersectionObserver changes, selection/focus changes, and restore completion.

The virtualized-page cap keeps the candidate sort relatively small after trimming settles, but it does not bound the two visits over the growing record list. With `N` pages and `R` trim passes during a load, this is `O(N * R)` record checks. Registration happens in streamed batches, so the pass count can grow with the document. This is a credible optimization target; it is not yet proven to explain the full render-time difference.

Recommended change:

- Keep resident page count and estimated resident bytes as explicit counters, updating them only on registration, successful virtualize/restore, fallback, and removal/rebind transitions.
- Keep eviction order in a bounded or incrementally maintained LRU candidate structure. Revalidate `inRange`, focus, selection, pin tokens, eligibility, and DOM membership immediately before compressing a candidate.
- Avoid sorting all resident candidates on every pass. When a page becomes protected or returns to the viewport, update its candidate state rather than rebuilding the full list.
- Add counters for trim invocations, records inspected, candidates considered, compressions, and elapsed time. A scaling test should show bounded inspections per streamed batch after the resident budget is reached.

Do not remove selection/focus protection or the resident byte budget to improve the timing.

### 2. Every scroll-window rebase touches every section

`_applyWindow()` (around line 384) loops over the entire `windowSections` array and calls `_markWindowSection()` for every section each time the active window changes. One pass is expected when enabling windowing. Repeating that full pass on every rebase makes navigation cost proportional to the whole document even though the window is capped at 128 sections.

Recommended change:

- On the first transition, mark the initial window once.
- On later transitions, update only the sections leaving and entering the window, using the prior and next start/end indices. Preserve the current inclusion semantics for requested ranges and overlapping windows.
- Count section attribute writes and rebase duration. A test with 30,000 page shells should show work proportional to the window delta, not 30,000 writes per rebase.

Keep anchor preservation and the "match is visibly inside the viewport" acceptance when optimizing. Verify wheel/trackpad scrolling and repeated Find jumps to middle and tail; checking only logical page indices is insufficient.

### 3. Current virtualization stats omit pages that cannot be evicted

`register()` creates a `windowSection` for every section, but only creates a virtualizer `record` for sections that pass the interactive-content, source-length, table, and code eligibility checks. `getStats()` reports `records.length` as `pages`, so it does not report all retained Reader sections or explain exclusions. The 1 GB mixed-GFM run recorded 7,758 rendered sections versus 6,805 virtualizer records: about 953 sections were outside the virtualizer's record set.

Add separate metrics for total sections, eligible records, and ineligible sections grouped by reason, plus estimated retained bytes for ineligible content. Then prioritize oversized table/list/interactive blocks that dominate retained memory. A `display:none` window reduces layout work but does not release those nodes or their text.

Preserve behavior for links, controls, code/table scroll positions, selection, accessibility labels, and source-backed restoration as the eligibility rules expand.

## Performance evidence to reconcile

The latest physical 1 GB mixed-GFM run in the current worktree was reported at about 104.7 seconds for load/render, versus 43.031 seconds in the earlier recorded run. The latest result passed the covered open, Find, edit/format, Save/rebind, and Undo/Redo workflow; it showed content in about 200 ms, so first-content responsiveness remained good. The difference is significant but not yet a controlled regression attribution.

Before changing constants or accepting the slower result:

1. Repeat the same fixture and command at 100 MB and 1 GB at least twice; capture cold/warm cache and machine memory conditions.
2. Record time separately for source reads/indexing, worker rendering, DOM registration/metrics, trim/compression, window activation, and UI idle completion. Include event-loop delay and renderer private/working-set peaks.
3. Add temporary instrumentation or low-overhead counters for the code paths above; remove noisy per-page logging before the final benchmark.
4. Compare identical workflow phases with the existing 43.031-second baseline. Do not infer cause from the final wall time alone.

The page-registration fast path already uses the current last-child index when the section is appended at the tail. Avoid reintroducing an `indexOf(root.childNodes, section)` scan on that normal path.

## User experience and recovery gates

- Keep first readable content progressive and preserve monotonic, file-size-aware progress while the reader continues rendering.
- While a window rebases, retain the visible text anchor without jumps. Find and fragment links must mount the target and put the actual highlighted glyph in the viewport, including matches across code pages.
- Keep the code/table nested scroll position when a page is evicted and restored. Do not make an oversized or unsupported block silently disappear.
- Compression failure now uses a bounded raw-Markdown fallback for eligible offscreen pages whose exact source range is readable at the same store revision. Focused tests cover weight reduction, exact source/Find/fragment behavior, scroll-out shell restoration without retry, focus/selection changes during recovery, stale reads, and unbounded/interactive preservation. This releases rich DOM, not all page weight: visible or observer-margin fallbacks and ineligible content can still exceed the estimate; real OS memory exhaustion is unverified.
- Measure `compressedBytes`, source-backed page counts, nonvirtualizable bytes, and resident estimates together. A page-count cap alone does not guarantee a memory bound.

## Suggested work order

1. Reproduce and instrument the 100 MB / 1 GB timings.
2. Make trim bookkeeping incremental and add a page-count scaling regression.
3. Make window attribute updates incremental and test 30,000-page navigation, Find, anchor stability, and tail visibility.
4. Report nonvirtualizable page reasons and bytes; fix the largest safe categories while preserving content fidelity.
5. Inject a predictable compression/allocation failure and verify graceful recovery with no retry loop.

The full goal still includes large-block Markdown fidelity, Save As parity on all hosts, print memory, and Linux/macOS native acceptance. These virtualization improvements address Reader scaling and memory visibility; they do not close those other gates.
