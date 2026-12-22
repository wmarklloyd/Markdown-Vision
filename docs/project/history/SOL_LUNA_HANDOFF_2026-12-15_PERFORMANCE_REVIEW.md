# Sol to Luna handoff: source editing performance and large document follow-through

Date: 2026-12-15  
Worktree: `C:\Users\Mark\MarkdownVision\large-document-search`  
Branch: `fix/large-document-search`  
Current release line: 2.8.91

## Current source-edit history status

The non-paged editor now coordinates Source range patches and Visual snapshots on one chronological timeline. Toolbar Undo/Redo and Source/Visual `beforeinput` history commands step the latest operation across either surface. A Source patch coalesces only when it is the immediately previous timeline entry; Visual typing has the same rule. A new edit after Undo truncates the shared future and clears redo on both surfaces. Undoing a Visual snapshot while Source is active restores Source focus and selection.

The underlying history remains bounded: Source patches retain at most 1,000 entries and 8 MiB of UTF-16 text; Visual snapshots retain at most 100 entries and about 4 MB of snapshot strings. Timeline entries reference those existing patches/snapshots rather than copying their payloads. Source patches validate document length and the affected local range before applying; they do not hash or copy the full document per keystroke. The paged source editor remains on its separate store-backed revision history.

### Focused verification completed

Luna reports these current-snapshot checks passed:

- `MV_MIXED_SURFACE_HISTORY_ONLY=1 node tools/run-renderer-ui-harness.cjs`: passed the exact chronology acceptance. Source `alpha`→`ALPHA`, Visual `beta`→`BETA`; Undo restored `ALPHA/beta`, then the original; Redo restored Source, then Visual. A Source edit after undo cleared both redo futures. Visual Undo from Source retained Source focus/view. Source Undo from Visual rerendered the preview and preserved the selected `gamma` text.
- `MV_LARGE_SOURCE_QUOTE_ONLY=1 node tools/run-renderer-ui-harness.cjs`: ordinary edit, format, type, and undo/redo restored exact source; typing coalescing, paste, multi-event composition, and quote/underline/bold/inline-code wrap and unwrap passed. The 90 KiB quote format took 9 ms and dispatched one input event; toolbar Undo/Redo each took under 7 ms. The detached 100 KiB `setRangeText` probe took 23 ms for apply/readback after 202 ms of fixture setup. Native `execCommand('undo')` did not restore the original after `setRangeText`, confirming the app must own that history path.
- `MV_VISUAL_PASTE_HISTORY_ONLY=1 node tools/run-renderer-ui-harness.cjs`: focused Visual custom-paste Undo/Redo passed.
- `MV_PAGED_EDIT_ONLY=1 node tools/run-renderer-ui-harness.cjs`: paged bulk bold performed one input and one store range replacement; store-backed Undo/Redo restored exact content.
- `MV_LARGE_TABLE_CELL_ONLY=1 node tools/run-renderer-ui-harness.cjs`: passed after source-map diff alignment was updated. Direct edits preserved `left\\|RIGHT`, `prefix &amp; SUFFIX`, and `line<br>BREAK`; 😀→😎 emitted a complete pair; `&NotEqualTilde;` rendered as `≂̸`, and editing only U+0338 yielded `≂x`. All five cells stayed directly editable. The 95 KB fixture took 264 ms total with about 238 ms maximum heartbeat delay; sampled renderer private/working set rose from 36/86 MiB to a 154/209 MiB peak. The full renderer harness has not yet been rerun after this latest source-map alignment change.
- `node tools/run-renderer-ui-harness.cjs`: complete renderer UI harness passed twice on the current shared snapshot, including after the Visual refresh/selection fix (exit 0). It covered localized UI, source formatting/history, large GFM rendering, paged Find/edit/Save/rebind, dense Reader Find, oversized code, lazy source hydration, Open/Save/Print, images, shortcuts, preferences, and close/update prompts. Electron required the sandbox escalation retry because the default run failed to create its Mojo channel with Access denied (0x5).
- `MV_LARGE_SOURCE_LIST_ONLY=1 node tools/run-renderer-ui-harness.cjs`: the 2 MiB prefix assignment took about 1.4 ms and the Tab handler about 5.2 ms; sampled renderer private memory/working set rose from 35/86 MiB to 51/106 MiB. This focused run did not reproduce the earlier 154-162 ms full-suite observation, so investigate cumulative pressure before prioritizing a context-index rewrite.
- `MV_LARGE_TABLE_CELL_ONLY=1 node tools/run-renderer-ui-harness.cjs`: for a 95,045-character multiline cell, source generation 0.9 ms, parse 44.2 ms, Edit activation 71.6 ms, dialog open 50.1 ms, and submit 80.0 ms. Total harness phase was 287 ms with 259 ms maximum heartbeat delay; renderer memory rose from 35/86 MiB to 148/203 MiB private/working set. The long-cell allocation and blocking remain measurable.
- `node --check` on renderer harness and editor UI; `git diff --check` on the changed source and harness.
- Formatter actions remained in the single-digit millisecond range and emitted one source input event.

The full run initially exposed an empty-alert test setup assumption: after the store-open tests, the app could already be in Reader, so unconditional toggles returned the test to Reader before it typed. The harness now ensures Reader mode before replacing the document, then enters Edit and selects Visual explicitly. The focused preceding-test chain and full harness both pass with that setup; no product change was needed.

Chromium diagnostic: `execCommand('insertText', '\\nDIAGNOSTIC')` can emit two `input` events and no `beforeinput`. That legacy behavior is isolated in a diagnostic. It is not a valid model for a single ordinary typing/paste transaction, and production source formatting no longer uses that mutation path.

### Mixed Source/Visual history fix

The shared timeline resolves the mixed-surface ordering bug. It links each accepted Source patch or Visual snapshot to its chronological operation while leaving each existing compact history entry as the payload. The regression verifies two-level Undo/Redo across surfaces, preserves the active Source view after Visual Undo, refreshes Visual and keeps its text selection after Source Undo from Visual, and checks that a new Source edit after Undo leaves no stale Source or Visual redo operation. It also verifies the toolbar and `beforeinput` routes; Visual paste and paged histories were separately rechecked and remain on their surface-specific handling.

## Arboryx typeface packaging audit

The updated eight TTF files in `C:\Users\Mark\MarkdownVision\typefaces\Arboryx` match byte-for-byte (SHA-256) with all eight files in this worktree's `src/web/fonts/arboryx` and the 2.8.91 Windows native output at `dist/MarkdownVision-Native-Editor-2.8.91/web/fonts/arboryx` (8/8 matches). The newest existing Windows output already contains the updated typeface; no font copy is pending in the current source or Windows build output.

The packaging paths include the files for each target: Electron Builder includes `src/web/fonts/arboryx/**/*`; the Windows C++ build copies and embeds the font assets; the WPF project copies the directory; and `tools/stage-tauri.cjs` explicitly stages all eight TTFs plus `OFL.txt` for Tauri macOS/Linux/Windows bundles. The app CSS loads the bundled web fonts directly.

This check proves font inclusion only. The existing 2.8.91 output predates the current uncommitted large-document source changes, so it is not a candidate package of the current editor work. Build the next version from the tested source and keep these verified font assets. Do not replace them from the older `release-feed-update-2.8.90` snapshot, whose font files differ.

## Remaining work and order

1. Rerun the full renderer UI harness after the latest source-map diff-alignment change. Its focused case now passes escaped pipe, named entity, `<br>`, astral surrogate-pair replacement, and editing the second code point of a multi-code-point entity.
2. Reconcile source-list performance under cumulative load. The focused 2 MiB prefix case completed its Tab handler in 5.2 ms and added about 20 MiB working set, unlike the earlier 154-162 ms full-suite observation. Capture the same per-stage metrics during a cumulative run before deciding whether a cached/incremental context index is needed. Preserve fenced code, raw HTML, and directive correctness.
3. Continue the one-engine large-file matrix: 100 MiB and 1 GiB ordinary and mixed-GFM documents; progressive open and size-aware progress; Find; edit/format/Undo/Redo; save/reopen fidelity; Print memory behavior; and graceful recovery when memory allocation fails. A sparse store-only test does not establish full renderer equivalence.
4. Run Windows, macOS, and Linux packaging checks after source and focused/full tests stabilize. Verify that the generated artifacts contain the tested source and the Arboryx hashes above before publishing.

Do not treat a longer timeout, a sparse-file store test, or a successful build by itself as proof of the 1 GiB user experience. Keep the UI responsive, retain equivalent editing behavior, and ensure memory-pressure failures leave the current document recoverable.
