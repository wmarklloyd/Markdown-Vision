# Large document baseline for 2.8.90

Baseline checkout: `fix/large-document-search` at `5fe08312387127ad34693978d557404dd62d164d`.

Environment: Windows 11, build `10.0.26300`, AMD Ryzen 7 9700X, 64 GiB physical RAM (61.41 GiB reported), Node 24.21.0, Electron 42.4.1. The generated fixture was read immediately after generation, so the file transport measurement used a warm OS cache. These are one-run baseline observations, not performance budgets.

## 100 MB fixture

The standard mixed Markdown fixture was generated at exactly 100,000,000 bytes. The host range reader was exercised with 256 KiB reads, then decoded and joined using the current `loadOpenedDocument` strategy.

| Metric | Baseline |
| --- | ---: |
| Range reads | 382 |
| Open session | 1.7 ms |
| First decoded bytes available | 2.3 ms |
| Read and incremental UTF-8 decode | 102.6 ms |
| Join decoded chunks | 21.5 ms |
| Text ready for the renderer | 124.1 ms |
| Node process peak RSS during read/decode/join | 399 MiB |
| Linear search for the final fixture marker after join | 16 ms |

The Node transport probe uses the production `openDocumentFile` implementation and reproduces the renderer's range/decode/join loop. It does not measure actual DOM input latency or the Reader's asynchronous search. The input file was locally cached.

The existing worker was measured separately in a Node VM using the checked-in 2.8.90 `large-markdown-worker.js`, real vendor parser scripts, and the checked-in mixed Markdown fixture generator. It parses the complete source before returning its first batch. The reproducible runner is `tools/qa/benchmark-large-document-worker.cjs`; it records first-batch progress, total time, batch count, output characters, and process memory high water. It discards emitted HTML after counting it, so it does not simulate the real renderer retaining DOM.

Reproduce a 100 MB run in PowerShell with:

```powershell
node tools/generate-large-document.cjs "$env:TEMP\markdown-vision-100mb.md" 100000000
node --max-old-space-size=8192 --expose-gc tools/qa/benchmark-large-document-worker.cjs "$env:TEMP\markdown-vision-100mb.md"
```

The large heap limit is needed because the baseline worker's temporary token graph exceeds Node's default heap. `process.resourceUsage().maxRSS` is reported in MiB as the high water mark; sampled RSS and heap figures are also reported before and after garbage collection.

| Worker measurement | 100 MB | 10 MB |
| --- | ---: | ---: |
| Time to first rendered batch | 28.5 s | 2.5 s |
| First-batch source progress | 0.0074% | — |
| Parse and all batches complete | 39.2 s | 3.2 s |
| Batches | 13,256 | — |
| HTML emitted | about 322 million characters | — |
| Worker RSS before GC | 5,472 MiB | 814 MiB |
| Worker heap before GC | 4,618 MiB | — |
| Worker heap after GC | 182 MiB | — |

The VM run excludes worker structured-clone copies, renderer source/reference copies, sanitized HTML, and retained DOM, so it understates full-app peak memory. These results show that the read transport is fast, while the current full-source parse blocks useful content for tens of seconds and creates a large temporary token/line graph. The recorded baseline figures came from a prior run; the checked-in script makes the procedure repeatable and reports the process high water mark for future comparisons.

## Not measured yet

This baseline does not include actual keystroke p95, retained memory per edit, print preparation, native Tauri/C++ host timings, cold-cache runs, 1 GB end-to-end workflows, or memory-pressure recovery. Those remain acceptance checks for the paged engine.
