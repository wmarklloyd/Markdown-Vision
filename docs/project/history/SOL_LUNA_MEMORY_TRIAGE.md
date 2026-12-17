# Sol review for Luna

## Sol follow-up — 2026-12-14

This follow-up resolves the duplicate-render and missing-code findings below. The original notes remain as the initial triage record; current implementation and measurements are here.

### Code changes

- Removed the second call to the store-backed print renderer in editor mode. One Print request now creates one worker.
- Added a shared bounded code-chunk builder for the reader and print surface. Store printing now handles worker `stream-code` messages and rejects a completion message if a fence is still open.
- Extended renderer and native QA to verify exact code tail/newline, following heading, monotone progress, one worker, and one print invocation.
- Added a native QA memory ceiling, a configurable print deadline, and five-second phase samples. These controls only affect tests; they do not limit document sizes in the app.
- Added separate fresh-process reader-only Find and print diagnostics. The print checks replace `window.print()` directly, so they measure preparation without invoking native pagination.

### Verified checks

- `node tools/qa/test-markdown-page-worker.cjs` passed.
- `node tools/qa/test-markdown-page-stream.cjs` passed.
- `node tools/run-renderer-ui-harness.cjs` passed, including the streamed-fence store print and editor-mode single-worker regression.
- A 300,000,000-byte mixed-GFM reader-only print prepared 2,327 sections in 17.4 seconds after an 18.4-second open/render. Peak renderer working set was 1,256 MiB; the store and reader remained available.
- A 300,000,000-byte fenced-code reader-only print prepared 2,289 bounded code segments in 2.0 seconds after a 4.6-second open/render. It retained the exact tail marker, terminal newline, and following heading. Peak renderer working set was 1,417 MiB.
- A 300,000,000-byte fenced-code editor run passed Find, the bounded selection guard, tail edit, atomic Save/reopen, undo/redo, editor-mode print, and reader restoration. Print used one worker and one print call; the code tail and following heading survived. The highest sampled renderer working set was 1,068 MiB during open/render; the print phase was 701 MiB.
- Fresh 300 MB mixed-GFM Find runs each found exactly one tail marker and called `scrollIntoView` once. With scrolling suppressed, Find took 562 ms and peaked at 810 MiB during Find. With scrolling enabled, Find took 835 ms and peaked at 767 MiB during Find. Run-to-run open peaks varied, so this does not show a memory spike from the jump.

### What these results say

The earlier greater-than-10-GiB print reports cannot be attributed to reader print preparation. With the renderer print fallback stubbed directly, the tested 300 MB preparation runs stayed below 1.5 GiB. The earlier harness had assigned the wrong print API, so it could invoke native pagination. Native pagination and spool memory remain unmeasured; the stubbed runs do not establish a safe limit for those steps.

The single-line code fixture also confirms a separate editing boundary: when a toolbar selection needs source-line context outside the loaded editor window, the app safely leaves it unchanged. That guard avoids modifying text with incomplete Markdown context, but currently gives no explanation in the editor. Add a visible, accessible explanation or a bounded context-aware operation before calling this formatting case fully supported.

The previously recorded 1,000,000,001-byte mixed-GFM open, exact tail Find, edit, Save, and reopen result remains the largest end-to-end editing measurement. These new print runs are 300 MB; they do not establish 1 GB printing or native PDF spooling.

### Reproduction settings

Use a fresh PowerShell process for each case. The harness defaults to an 8 GiB renderer working-set ceiling and a 180-second print deadline; the runs above set a 6 GiB ceiling.

Reader Find without scrolling:

```powershell
$env:MV_NATIVE_DOC_FIND_ONLY = '1'
$env:MV_NATIVE_DOC_FIND_SCROLL = '0'
$env:MV_NATIVE_DOC_MAX_RENDERER_WS_MIB = '6144'
node tools/qa/run-large-document-100mb-native-check.cjs 300000000 mixed-gfm
```

Reader Find with scrolling changes `MV_NATIVE_DOC_FIND_SCROLL` to `1`. For reader-only mocked printing, set `MV_NATIVE_DOC_PRINT_ONLY` and `MV_NATIVE_DOC_PRINT` to `1`; use `mixed-gfm` or `fenced-code` as the fixture kind.

### Remaining gates

- Measure native print-to-PDF or printer pagination separately with an external timeout and memory cap. Do not treat the renderer stub as pagination verification.
- Add explicit UX for the bounded source-line formatting guard.
- Continue evaluating Find and Edit handoff costs and any all-document geometry scans before adopting DOM page eviction. Preserve exact match counts and navigation.

## Initial evidence before the follow-up

The current Windows Electron branch opened a real 1,000,000,001-byte mixed GFM file, found the final marker, formatted and saved an edit, and reopened the expected byte length. One passing run peaked at 2,969 MiB working set. The separate print check prepared 7,757 sections from the editor and restored the reader. It mocked the platform print call.

The reader print experiments were reverted after two 300 MB runs exceeded 10 GiB working set. Both runs stopped before a complete phase report. The samples establish a spike but cannot identify its phase. The mock in those experiments also targeted the wrong API, so native pagination remains a plausible explanation.

## Initial code findings and current status

1. **RESOLVED — duplicate editor Print render.** The editor branch now performs reader cleanup and falls through to one shared store renderer. Renderer and native regressions assert one worker per request and monotone progress.
2. **RESOLVED — incorrect print mock.** Reader-only native QA stubs `window.print` directly, asserts exactly one invocation, and captures prepared output/progress in the callback. The native process samples renderer memory by phase. Real native pagination is still unverified.
3. **RESOLVED — omitted oversized code.** The print handler now consumes `stream-code` through the same bounded DOM builder as the reader, and treats an unfinished code fence at `stream-done` as an error. 300 MB reader and editor runs verify the tail, final newline, and following heading.
4. **PARTLY MEASURED — Find and Edit layout.** Fresh 300 MB runs compare exact tail Find with and without scrolling and show no reproducible memory jump. The cost of capturing the reader position during Edit entry, including any scan over prior sections, still needs a separate measurement.

## Diagnostic plan from the initial triage

1. Use the verified 300 MB mixed GFM fixture on the current code, with a fresh Electron process per case. Run open only, open plus tail Find without scrolling, open plus tail Find with scrolling, then open plus reader print with the platform bridge mocked. Start each print run from the top of the document before introducing the Find jump. Keep the edit and Save workflow out of these runs so its memory cannot carry into the measurement.
2. Emit phase start and completion markers as the run happens, outside the renderer where possible. Sample private bytes and working set from the Electron main process and keep recording during stalls. Log the last completed phase before stopping a runaway test. Give the harness a configurable working-set ceiling and deadline. Keep those limits in QA, independent of the size of any file a user can open.
3. Verify that the print stub is active before calling Print. In the Find comparison, keep the query and expected exact count identical. The reader currently highlights the match and calls smooth `scrollIntoView` on its parent. Disable scrolling for one diagnostic run so you can compare the search scan with the layout work triggered by the jump. Avoid any measurement that reads `textContent` from the whole reader or an oversized code block.
4. Only retest a print optimization after the baseline produces repeatable phase measurements. If scrolling triggers the spike, inspect layout around the destination range and the offscreen sections first. If print preparation triggers it, measure the live reader and print section counts and split the measurements around worker output, DOM insertion, resource preparation, bridge call, and cleanup. Keep the existing print route until the candidate passes cancellation, failure recovery, and a smaller memory peak.

## Next implementation gate

Keep exact Find counts and navigation. A bounded reader needs a revision-aware page index with searchable rendered text and anchors outside the live DOM, so Find can scroll to a result after its page has been remounted. Verify that behavior on a mixed file before evicting pages in the default reader. Measure printing separately. Successful HTML preparation with a mocked printer leaves native pagination and spooling unverified.
