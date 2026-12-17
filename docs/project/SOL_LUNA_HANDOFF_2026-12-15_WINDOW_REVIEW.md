# Sol review: Reader window and rebase implementation

Date: 2026-12-15  
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`  
Scope: static code review of the current `ReaderPageVirtualizer` window/rebase implementation and its Find/fragment callers. No source edits or tests were made in this review.

## Fix before relying on the scroll-window result

### 1. Find and fragment navigation restore content without mounting its window

`restorePageRange()` calls `restorePageIndex()`, which only restores virtualized HTML. Neither method clears `data-reader-outside-window` or adjusts the window. The CSS still applies `display:none` to those pages. `searchVirtualizedReader()` then replays the requested range and `displayLargeReaderSearchMatch()` scrolls the resulting DOM range, so a result outside the current window can remain hidden and have empty geometry.

`revealAnchor()` has the same issue. In addition, the ordinary fragment click handler in `app.js` only calls it if the target is missing or its page is virtual. A present target in an outside-window page is neither, so it takes the normal `scrollIntoView()` path while hidden.

Add one awaited `mountPageRange(first, last, {reveal})` path that expands the window to include the target pages, restores them, waits for layout, and then reveals the actual range/anchor. Route Find and every large-document fragment link through it. Keep search/document generation checks around the await so a stale navigation cannot scroll a newly opened document. Test the normal Find action and normal heading link; do not manually change scroll offsets in the test.

### 2. Initial window activation can hide the beginning of the document

`_visibleWindowSection()` always returns `null` until `windowStartSection` has been initialized. If the 8-million-pixel threshold is crossed while the worker is appending pages, `_scheduleWindowRefresh(pageIndex)` falls back to that newly appended page. `_buildWindow()` then centers the first window near the render tail and marks earlier sections `display:none`, even when the reader viewport is still at the document start.

On first activation, find the actual section intersecting the current Reader viewport from the registered sections; if none intersects, choose the first readable section. Preserve that section's viewport offset through activation. Add a regression that streams beyond the activation threshold while the user remains at the top and verifies the opening text stays visible.

### 3. Serialize window changes

`_applyWindow()` updates shared window fields and then awaits `requestAnimationFrame()`. Concurrent calls can overlap (for example Find while a scroll rebase is queued). The boolean `windowTransitioning` is not an operation identity: an earlier call can resume after a later call and apply a stale alignment or clear the transition flag while the newer call is still active.

Use a monotonically increasing transition token or a serialized queue. After every await, confirm the call is still current before changing scroll position or transition state. Test rapid Find/anchor navigation during forward and backward rebases.

### 4. Dispose must undo the window and its listeners

`dispose()` disconnects the intersection observer but leaves the Reader scroll listener and `ResizeObserver` active. It also leaves `.reader-windowed`, spacer custom properties, and `data-reader-outside-window` attributes behind. Since the app reuses `markdownOutput`, the next document can inherit hidden sections or keep callbacks from the prior virtualizer alive.

On dispose, remove the scroll listener, disconnect the resize observer, remove the window class and spacer properties, and clear per-section outside-window attributes. Add a document-switch regression that disposes a windowed Reader and verifies all new content is visible and old observers no longer run.

## Follow-up constraints to keep explicit

- `_buildWindow()` may exceed its height/page limits when the required Find range itself is larger than the cap. Define what happens for a cross-page result or active selection spanning more than the bounded window; do not silently hide one endpoint or selected text.
- `estimatedDocumentHeight` is updated from measurements, but spacer heights remain fixed at one million CSS pixels. Treat this as a bounded sequential scroller, not a document-proportional scrollbar. Preserve a logical page/source position and expose accurate loading/reading progress separately if users need document position.
- Page windowing limits layout work but does not release DOM for sections the content virtualizer cannot evict (interactive blocks, oversized direct blocks, tables, and other excluded sections). Track those separately in resident-memory stats and keep the OOM/recovery requirement open.
- Width/font changes can alter page heights. Preserve a visible page anchor during resize/reflow; observing new height after layout does not by itself preserve the previous viewport offset.

## Acceptance checks

1. Activate windowing during progressive render with the viewport at the beginning; opening text remains visible.
2. Use ordinary Find to reach middle and final results, including a result spanning two code pages; highlighted text is visible after Find without manual scrolling.
3. Follow a heading link to an off-window, virtualized page; the heading becomes visible.
4. Rebase forward/backward repeatedly, resize near the tail, and issue a rapid Find during rebase; no jumps to stale pages or stuck transition state.
5. Open another document after disposing a windowed one; no hidden content or retained listeners remain.
6. Cover a match/selection whose range exceeds the configured window and assert the chosen behavior explicitly.

This is code-review feedback, not a verification or release sign-off.
