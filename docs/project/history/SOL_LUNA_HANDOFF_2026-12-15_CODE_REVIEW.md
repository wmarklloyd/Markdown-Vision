# Sol code review guidance for Luna

Date: 2026-12-15  
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`  
Branch: `fix/large-document-search`

This review covers the current oversized paragraph/code streaming changes, Reader Find, page virtualization, and store-backed Print. It is guidance for the active implementation; it is not a release sign-off.

## Fix these before claiming the 1 GB Reader path is complete

### 1. Make tail navigation work beyond the browser scroll-height limit

`revealReaderSearchRange()` in `src/web/app.js` scrolls only ancestors of `range.startContainer`. It cannot move a match past the browser's maximum physical document height, and it never scrolls the end node's separate nested code panel for a match crossing two code pages. The earlier 1 GB prose run found the tail marker, but the highlighted text remained thousands of pixels below the viewport at maximum scroll.

- Implement a bounded Reader page window with stable logical source offsets, top/bottom spacers, and scroll-anchor-preserving rebasing. Use that same page-mount/rebase operation for Find, ordinary scrolling, and fragment links.
- For a cross-page match, make both endpoint pages resident, scroll each endpoint's nested overflow panel to its own range endpoint, then position the outer Reader around the visible match.
- Test a middle and final marker in 1 GB prose and code through the normal Find buttons. Assert the highlighted glyph is actually inside the viewport after Find; do not manually adjust `scrollTop` in the assertion. Repeat at a changed width near the tail.

### 2. Restore oversized code controls and align the harness with paged DOM

`appendStreamedCodeChunk()` currently ignores `addCopyControls` (`void addCopyControls`) and emits a separate `<pre>` for each chunk. The renderer harness at `tools/renderer-ui-harness.cjs` still reads only the first `<pre>` and requires copy/language controls. On this snapshot, that check sees 131,072 characters rather than the full 1,050,001-character body and then expects controls that the implementation no longer creates.

- Change the test to aggregate all `pre.large-code-fragment` pages, validate contiguous source and visible offsets across pages, read language metadata from the first page, and terminal-newline metadata from the last page.
- Preserve a usable copy action with explicit, bounded behavior: put one control on the first page, reconstruct with bounded source reads only up to a declared clipboard limit, and report when the complete block exceeds that limit. Do not label a per-page copy as “Copy code.” Keep the language/highlighting affordance only if it can operate without materializing the whole block; otherwise make the limitation clear.
- Cover empty terminal chunks. `_appendFenceCode()` can emit a full page and leave an empty `done` chunk when the body length is an exact multiple of `pageChars`; the UI currently drops empty chunks, so the prior page may never receive its last-page/terminal metadata. Propagate final metadata to the last nonempty page.

### 3. Match CommonMark fence indentation before using source-backed restoration

`_isFenceCloser()` and `_canBeFenceCloserPrefix()` restrict closing indentation to `this.fence.indent`. CommonMark permits a closing fence with up to three leading spaces independently of the opener's indentation. Also, the normal Markdown parser removes up to the opener indentation from each code line; the streamed path currently emits raw body lines, and `makeSourceBackedCodePage()` restores the raw source range. A page can therefore change its displayed text after virtualization.

- Track raw source offsets separately from normalized displayed offsets.
- Accept a closer indented 0–3 spaces regardless of opener indentation; retain the existing marker character/length and trailing-whitespace checks.
- Apply the same per-line indentation removal as the normal parser both for the initial page and for restored pages.
- Compare streamed output byte-for-byte with the normal parser for opener indentation 0–3, closer indentation 0–3, tabs/content indentation, CRLF normalization, no terminal newline, and a closer exactly on a chunk boundary. Repeat comparisons after virtualize/restore and for Copy.

## Large content still has a hard limit

`MarkdownPageStream._plainParagraphIsSafe()` only accepts literal plain-text chunks; it rejects inline syntax, HTML/entities, and detected linkify content. If a large store-backed paragraph needs that fallback, `startLegacyParser()` clears the current render and reports `MARKDOWN_BLOCK_TOO_LARGE` instead of rendering the document. Thus a large file with a rich paragraph can fail even though the plain 1 GB prose fixture succeeds.

- Keep parsing large inline paragraphs in bounded chunks while carrying the minimum delimiter/linkify state needed to preserve Markdown semantics, or introduce a source-backed rich-fragment representation with equivalent fidelity.
- Add large fixtures containing emphasis/code spans across chunk boundaries, links and autolinks split at boundaries, entities, escaped delimiters, HTML, combining marks, emoji pairs, and GFM highlights. Assert the full document still opens and source ranges map back exactly.
- Keep unsupported/error recovery explicit and recoverable: retain the original store, show a usable partial/source preview, leave Save/Save As available, and never silently clear the user's only view.

## Print and performance gates

- Store-backed Print now appends every streamed prose and code chunk to one `#printDocument` DOM. That is unbounded renderer memory for a 1 GB document (including large text nodes and layout state). Establish measured 100 MB and 1 GB print memory behavior, cancellation, and failure recovery. Do not report Print success when any chunk is omitted or when resource exhaustion leaves a partial print tree. If the platform print API requires a complete DOM, make the memory tradeoff explicit and preserve the editable source on failure.
- `ReaderPageVirtualizer.register()` computes each page index with `indexOf(root.childNodes, section)`. With thousands of streamed pages this repeats a scan of the growing child list. Pass the append index at insertion time or maintain an index at the append site. Profile registration and trimming at 100 MB and 1 GB; keep resident pages/bytes bounded and verify the UI heartbeat while Find scans.
- Keep the 20,000-result decision separate from result storage. The current virtualized search counts every match and stores checkpoints rather than one DOM range per match, which bounds retained match metadata. Measure dense single-character queries on 100 MB/1 GB inputs and keep yielding to the UI; report exact or capped counts accurately.

## Current verification status

- The previous generated 1 GB fenced-code run demonstrated bounded source reads, source-backed virtual pages, and cross-page Find counting. It did not prove tail visibility, editing, Save/reopen, Print, or complete memory behavior.
- The current renderer harness's oversized-code assertion is stale for the new paged DOM and for the removed controls. Update the assertion and restore the intended control behavior before treating the full harness as green.
- The Print prose regression is a useful start; extend it with a code block whose size lands exactly on a page boundary, complete output checks, cancel/error cleanup, and retained document-store checks.
- This was a source review; I did not run a new test/build in this pass.

## Recommended order

1. Fix the paged-code regression test and restore meaningful code controls/metadata.
2. Implement the Reader window/rebase operation and verify real tail visibility for prose, code, and cross-page Find.
3. Fix fence normalization and eviction/restore fidelity against the normal parser.
4. Remove the rich oversized-paragraph hard failure while preserving bounded memory.
5. Measure and resolve Print memory/recovery, then profile page registration and dense Find.
6. Run the focused harnesses, full Electron harness, and the physical 100 MB/1 GB open/edit/Find/save/Print matrix.
