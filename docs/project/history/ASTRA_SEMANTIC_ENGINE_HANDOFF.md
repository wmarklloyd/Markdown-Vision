# Shared Markdown parser handoff

The current semantic engine cannot guarantee Markdown equivalence for arbitrary blocks through the 1 GiB target. Its page stream requires a complete nested block for Markdown-it parsing. When a single block exceeds the carry budget and has no eligible child boundary, it emits source text. Reader and Print then show Markdown punctuation instead of the rendered structure. The formatting index also lacks the full parsed structure.

The revisioned source store, bounded reads, revision leases, durable owner and streaming Save are usable foundations. The missing contract is resumable Markdown parsing and publication of revision-bound semantic records for arbitrary nested blocks, including state that crosses transport windows.

## Reproduction

The single-line oversized item below now passes the shared semantic comparison across all six page and input configurations. The block parser retains the opening container frames while the inline parser consumes the leaf across bounded reads. A quoted ordered item with a plain leaf also passes, including its ordinal and full text. The Windows Electron fixture `MV_DURABLE_LONG_ITEM=1` verifies 1,100,000 filler characters with formatted text on both ends, including evicted Reader pages.

This coverage applies to the supported single-line leaves. Arbitrary multiline children, tables, definitions inside oversized blocks, and logical accessibility grouping across projected sections remain open. Reader projects separate container elements per section, suppressing repeated list markers. The oracle checks the logical record stream separately from that presentation.

Run from `large-document-search`.

```powershell
@'
const { createWorker, sendSource, currentRender } = require('./tools/qa/test-markdown-page-worker.cjs');
(async () => {
  const worker = await createWorker();
  const source = '- **start** ' + 'a'.repeat(1100000) + ' **end**\n';
  const messages = await sendSource(worker, source,
    { pageChars: 262144, maxCarryChars: 1048576 }, 'render', {},
    { inputChunkChars: 131072 });
  const whole = currentRender(worker, source);
  console.log({
    length: source.length,
    fallbackChunks: messages.filter(message => message.type === 'stream-source-block').length,
    renderedList: messages.some(message => message.html?.includes('<li>')),
    oracleList: whole.includes('<li>'),
    oracleBold: whole.includes('<strong>start</strong>'),
  });
})().catch(error => { console.error(error); process.exitCode = 1; });
'@ | node
```

On 17 December 2026 this produced 17 fallback chunks, no rendered list, and a whole-document result containing both a list and bold text. The fixture is 1,100,021 UTF-16 code units, well below the requested size. The existing page-stream test explicitly expects source fallback for an oversized single list item and table row.

Relevant implementation is in [MarkdownPageStream](../../../src/web/markdown-page-stream.js), [the Markdown worker](../../../src/web/large-markdown-worker.js), and [the page reconstruction service](../../../src/web/markdown-page-reconstruction.js). Page descriptors still declare `restartable: false`. Splitting only at direct list items, table rows or quote children does not resolve a single oversized child or dependencies that cross a cut.

## Required integration

Extend the shared parser so transport chunks do not decide Markdown meaning. The parser needs revision-bound continuation state for open containers and inline constructs, bounded working memory, and a seekable way to revisit source or spill deferred state. Publish records that Reader, editing context, Find and Print can consume with the same assignments for references, headings and footnotes. Preserve exact source offsets and cancellation. Do not select a different Markdown interpretation according to document size.

Use the bundled whole-document parser as an independent oracle on materializable inputs. Cover a single oversized list item, nested quote, table row and footnote body with formatting and forward references. Vary input boundaries and compare text, structure, destinations, numbering and source ranges. Then exercise the actual application, eviction and reconstruction, editing, Find and Print preparation. Scale the integrated path to physical large files after semantic parity passes.

Bounded native Print remains a separate missing output stage. The present Print renderer accumulates the complete DOM before the system dialog. See [the Print review](SOL_LUNA_HANDOFF_2026-12-16_PRINT_CODE_REVIEW.md).

The Save As asset manifest also needs a shared streaming contract. The editor's collector and the Electron and Tauri receivers reject more than 10,000 distinct managed image references, and the WebView2 bridge serializes reference names into a bounded message. A dense document can reach those limits well below 1 GiB. The replacement must preserve required versus history-only assets, avoid retaining the full manifest in memory, and keep the existing transactional Save As and rollback guarantees on every host. See [the capacity review](../LARGE_DOCUMENT_CAPACITY_REVIEW.md).

The working tree also contains uncommitted editor and store changes. Preserve them while changing the parser. The current branch and prior verification are recorded in [the core handoff](CORE_ENGINE_HANDOFF_2026-12-17.md).

## Shared source and rendered position contract

The production worker annotates mapped tokens with block offsets. In the reverse direction, `mappedTextNodes` in `src/web/editor-ui.js` searches for rendered node text in a slice of the source textarea. Closing the paged editor clears that textarea. `largeReaderEndpointForSourceOffset` can then estimate the visible position from the ratio of the source span to the visible text length. Block offsets by themselves cannot distinguish Markdown delimiters, repeated text, or source characters omitted from display.

The Windows Electron fixture `MV_DURABLE_LOCAL_SELECTION=format` originally restored only 599,999 of 600,000 characters. The paragraph's source interval included a newline absent from its visible text. The worker now emits `data-md-literal-start` for top-level paragraphs whose single text token exactly matches the source, allowing one trailing newline. Rendering and reconstruction use the same annotation. Reader retains it during sanitization and adjusts it during cache reuse. Both selection directions use exact UTF-16 offsets for those paragraphs. The local forward and owner-backed backward fixtures now pass the round trip, cancellation, formatting, Save, Undo and Redo. Formatted spans and other transformed text still need source maps.

Astra's semantic output needs to support exact lookup in both directions for selectable text in a given revision. Define which source boundary a visible endpoint represents at hidden syntax and adjacent runs. Preserve or reconstruct this information when pages are evicted. A lookup waiting for a page must report that state so callers can await it. Reader and Source should call the same implementation. Acceptance should compare both endpoints and direction after a round trip, including repeated visible text separated by hidden markup, with the source textarea released. Terra and Luna can reuse this contract wherever they need to restore a rendered selection.
