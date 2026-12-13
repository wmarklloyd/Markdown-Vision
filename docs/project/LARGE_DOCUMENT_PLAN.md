# Large document performance

Use one document engine for every file size. A 100 MB file is the everyday performance target. A 1 GB file must complete the same workflows while the app stays responsive. Measure both independently on each supported desktop platform. Treat 1 GB as the tested range and attempt to open larger files with the same engine.

## Opening and working

- Show the first readable portion once it is safe to render. Keep the current view available until the new document has content to show. Continuing to load should preserve the reader's scroll position, selection, and focus.
- Show progress in a stable, unobtrusive location. Use bytes read against the known file size during reading. If indexing or rendering is still underway, label that phase and use a determinate bar only when it has a meaningful total. Coalesce updates so progress reporting does not compete with input. Keep Cancel available, and let the user open another file without waiting for stale results.
- Let the user read, select, and copy available content while loading continues. Search must distinguish results found so far from a completed search. A command that requires the complete document, such as printing, should show that it is preparing and allow cancellation.
- Use the same Visual and Markdown commands at every size, including selections that cross internal page boundaries. Preserve Markdown structure, Unicode, line endings, reference links, and footnotes. Resolve forward references as they are discovered without moving the reader's cursor or rewriting their edits.

## Engine work

1. Give each native host the same file session contract. Return the file size and an opaque session identifier, then read bounded byte ranges asynchronously. Decode incrementally across character and line-ending boundaries. Keep byte positions distinct from text positions. Bound transfer and cache sizes independently of file size.
2. Keep a shared, paged document model and compact block index. Build the index in the background and render a bounded window of blocks around the viewport. Preserve the semantics of an oversized table, fence, or paragraph when rendering it in pieces. Keep edits and undo history in the document model, and stream saves through the existing atomic replacement and conflict checks.
3. Make search, selection, and print operate on the shared model. Search across page and formatting boundaries with accurate counts and navigation. Generate print output from a stable snapshot, with progress during document preparation. Test app preparation separately from operating system print limits.

## Running low on memory

- Reduce memory use before allocations fail. Pause background indexing and prefetch, discard cached render pages outside the viewport, and spill rebuildable indexes to disk where available. Keep enough headroom for cancellation and recovery. Base these decisions on memory pressure and working-set budgets, regardless of the file's size.
- If work still cannot continue, stop the affected operation, clear its progress indicator, and keep the current document usable where possible. If a new file fails to open, return to the previous document. When partial content remains usable, clearly label it as incomplete. For example, “Loading stopped because memory ran low. The part already loaded is available to read.”
- Protect edits throughout recovery. Journal pending edits incrementally so recovery does not require allocating or serializing the entire document at the point of failure. Use the existing atomic save path and preserve the original file if a save stops. If a worker or renderer exits, the surviving app process should offer to reopen the original and restore the latest recovery checkpoint. If the operating system terminates the whole app, offer that recovery on restart. State clearly how much work was recovered instead of implying that every pending keystroke survived.

## Edit operation audit

This is a code audit. Editor latency at 100 MB and 1 GB has yet to be measured.

| Operations | Current scaling issue | Engine work |
| --- | --- | --- |
| Typing, deletion, Enter, selection, cut, paste, and view switching | Source mode uses a full-document textarea. Visual input serializes the active preview and replaces that section in the source string. Split view can repeat preview work. | Apply range edits to the paged model and render only changed, visible blocks. Keep caret and selection offsets in the shared model. |
| Bold, italic, underline, strikethrough, subscript, superscript, highlight, spoiler, and inline code | Source marker detection for Bold, Italic, Strikethrough, and Inline code now scans only the selected lines. Visual formatting uses the same document synchronization path as typing. | Limit DOM changes to selected blocks and avoid rewriting the document for an edit to one inline run. |
| Heading, quote, alert, horizontal rule, bullet, numbered and task lists, indentation, and fenced code | The simpler source transforms take a line range. List indentation can reparse the document. Fence toggling scans for surrounding delimiters and allocates line data only for the replacement. Visual mode can fall back to Markdown for oversized sections. | Query the block index for list, fence, and container boundaries, then update the affected block ranges. |
| Links, pictures, videos, tables, checkbox state, and footnote edits | Source link lookup and some nested table and footnote actions scan or parse the full source. Many operations patch a local range and still reconstruct the document string. | Index link and block ranges, use bounded edits, and check that media references survive save and undo. |
| JSON validation, formatting, and code editing | JSON validation runs after a delay and still parses the entire field. Oversized code can exceed the Visual section limit. | Put expensive validation off the UI thread. Keep oversized blocks editable through a bounded text view. |
| Undo and redo | Visual undo builds before-and-after HTML and Markdown snapshots of the active scope. It trims older entries after making the snapshots. Source undo depends on the full-document textarea. | Keep reversible edit records and selection positions, with bounded memory and a disk-backed journal. |
| Find, match navigation, word count, and cursor status | Editor Find scans the full source. Streamed Reader Find counts and navigates all matches using checkpoints from bounded search batches. For frequent queries, it paints only the current result. Once the initial count finishes, ordinary source typing and deletion update it from nearby words. Other edits still trigger a batched recount. Large Source mode shows an offset in place of line and column. | Maintain searchable text, line, and count indexes incrementally for all edits. |
| Save, Save As, reopen, and print | Save sends the complete draft to the native host. Reopen and print still depend on whole-document data even where rendering is batched. | Stream revision snapshots and preserve external-change checks and atomic saves. Verify output on each platform. |

## Verification

Use the same workloads at small sizes, 100 MB, and 1 GB. Include ordinary prose, long lines, dense tables and lists, code fences, multilingual text, forward references, and files just above 1 GB. Exercise open, cancel, scroll during loading, find a match near the end, edit across pages, undo, save and reopen, and prepare output for print.

At 100 MB, measure time to first useful content and input latency during loading and editing. Track peak memory, total load time, and search time at both sizes. Record hardware, operating system, and cold versus warm cache conditions. Set performance budgets from repeatable measurements and check against the current app before switching engines. A 1 GB completion result alone does not establish that the 100 MB experience is responsive.

Measure the same one-character edit, formatting toggle, and undo near the start, middle, and end at each size. Track the median and 95th-percentile input latency, memory retained per edit, and bytes or blocks visited by each command. Local edits should scale with the affected range. Full-document work such as an initial index or printing should run in interruptible batches, with bounded memory and progress the user can see.

Use a constrained memory budget and injected failures to exercise cache eviction, cancellation, interrupted saves, and worker or renderer termination. Verify that the original file remains intact, partial results are clearly marked, the app can still open another document, and restart recovery restores the last confirmed checkpoint.
