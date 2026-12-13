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

## Verification

Use the same workloads at small sizes, 100 MB, and 1 GB. Include ordinary prose, long lines, dense tables and lists, code fences, multilingual text, forward references, and files just above 1 GB. Exercise open, cancel, scroll during loading, find a match near the end, edit across pages, undo, save and reopen, and prepare output for print.

At 100 MB, measure time to first useful content and input latency during loading and editing. Track peak memory, total load time, and search time at both sizes. Record hardware, operating system, and cold versus warm cache conditions. Set performance budgets from repeatable measurements and check against the current app before switching engines. A 1 GB completion result alone does not establish that the 100 MB experience is responsive.

Use a constrained memory budget and injected failures to exercise cache eviction, cancellation, interrupted saves, and worker or renderer termination. Verify that the original file remains intact, partial results are clearly marked, the app can still open another document, and restart recovery restores the last confirmed checkpoint.
