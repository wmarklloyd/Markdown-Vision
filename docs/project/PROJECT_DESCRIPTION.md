# Markdown Vision Project Description

## Overview and current status

Markdown Vision is a reading-first desktop application for Markdown and plain-text documents on Windows, macOS and Linux. It combines a formatted reader, configurable typography, document search, and Visual, Split and Markdown editing. All hosts share the web renderer in `src/web/`.

| Shipping host | Platforms | Source |
| --- | --- | --- |
| Win32 C++ with WebView2 | Windows x64 and ARM64 (installer and portable ZIP) | `native-cpp/` |
| Tauri | Ubuntu, Fedora and Arch Linux (DEB, RPM, AppImage, pacman), macOS universal DMG | `native-tauri/` |

Electron (`src/electron/`) and the WPF host (`native-windows/`) are development hosts. They produce no release artifacts.

The last published release is **3.0.4**, which repairs bugs in 3.0.0 to 3.0.3 that could replace or duplicate text while a long document was edited; **3.0.3** checks, formats and colors JSON of any size, opens files on Remote Desktop drives, and raises size limits; **3.0.2** detects the language of unlabeled code blocks more often and leaves plain text uncolored; **3.0.1** updated the Arboryx and Arboryx Mono fonts, and **3.0.0** brought the core document engine for large files: one engine for every size, responsive at 100 MB and working at 1 GB. Version **3.0.5** repairs two bugs in 3.0.0 to 3.0.4 that could replace text typed after Undo. See [the core engine audit and finish plan](CORE_ENGINE_AUDIT_AND_PLAN_2026-12-17.md) for the engine's status.

| Area | Current state |
| --- | --- |
| Reader | Opens files through the picker, a launch argument or the OS file association. Displays formatted GitHub Flavored Markdown with themes, reading settings and search. Large documents stream in pages. |
| Editor | Visual, Split and Markdown views. Edits go to a revisioned document store with Undo and Redo. |
| Save | Save and Save As stream the current revision to the host in 256 KiB chunks through an atomic staged write. BOM and line endings are preserved. External changes are detected. |
| Large documents | Opening, reading and editing at 100 MB and 1 GB is the subject of the core engine plan. On the shipping Windows host, a dense 100 MB file currently exceeds its memory budget during open. |
| Explorer Preview Pane | A separate native COM DLL implements a read-only RTF preview of the whole file. It is not bounded for large files. |

## User experience

The application starts in reader view, including when no document is open. The Edit button creates an untitled document when needed. The reader opens `.md`, `.markdown`, `.mdown`, `.mkd`, and `.txt` files. It shows the file name in the document header and native window title. Reading settings include a proportional font, a separate fixed-width font for source and code, font size, line spacing, and page width. The defaults are Georgia and Consolas at 18 px, with 1.75 line spacing and a 720 px reading width. Ctrl+F opens case-insensitive search with previous and next navigation.

The editor offers three views:

- **Visual** presents editable rendered Markdown. Code blocks accept direct typing. Structured controls edit task and list items, links, images and linked badges, and tables. Supported headings, nested and multiline list text, link labels, inline code, and ordinary table cells can be edited in place. Blocked edits show a nearby explanation and provide navigation to the relevant Markdown.
- **Split** shows Markdown on the left and Visual on the right. The divider starts at 50/50 and supports dragging or keyboard resizing. Toolbar actions follow the pane with focus. The matching word or selection is highlighted in the other pane when it can be mapped to rendered text.
- **Markdown** exposes the raw source in a textarea. It shows line and column position and supports the full set of current toolbar commands.

Both editing surfaces offer undo and redo, heading cycling, bold, italic, strikethrough, bulleted and numbered lists, quotes, inline code, fenced code blocks, and links. Task-list and table insertion are available in the source pane. The Visual cell editor accepts multiple lines and stores line breaks as `<br>` inside the Markdown row. Existing task lists show interactive checkboxes in Visual and read-only checkboxes in the reader. Markdown view can continue list and task markers on Enter and inserts two spaces on Tab. The status bar shows the draft word count.

Editor search uses the active view. In Split, a shared list of matches pairs rendered words with their Markdown. Next and Previous highlight and center the current occurrence in both panes where it exists. The counter identifies hits that appear in just one pane, such as a URL found only in Markdown.

The Print button and Ctrl+P open the Windows system print dialog from the native app. Printing renders the current Markdown, including the unsaved editor draft, with paper styles for page margins, wrapped code, and repeating table headings.

The pencil also returns to the reader, which can display the draft. **Save** in the editor header, or Ctrl+S, writes the current draft. **Save As**, or Ctrl+Shift+S, chooses a destination. The **Unsaved** indicator compares the buffer against the last loaded or successfully saved snapshot. Opening another file or exiting can lose an unsaved draft.

## Runtime architecture

| Component | Responsibility |
| --- | --- |
| [`native-cpp/WebViewHost.cpp`](../../native-cpp/WebViewHost.cpp) | Win32 window and WebView2 lifecycle, file picker, startup argument handling, UTF-8 reads, installed-font enumeration, native title updates, and the JavaScript bridge. This is the host compiled by the primary build. |
| [`index.html`](../../src/web/index.html) and [`styles.css`](../../src/web/styles.css) | Shared reader and editor layout, toolbars, settings and search panels, theme variables, Markdown typography, and protected-block presentation. |
| [`app.js`](../../src/web/app.js) | Renderer bootstrap, document display, Markdown parsing, HTML filtering, settings, font suggestions, and in-document search. |
| [`editor-ui.js`](../../src/web/editor-ui.js) | In-memory draft, source and Visual editing, command handling, selection, history, and pane synchronization. |
| [`native-cpp/PreviewHandler.cpp`](../../native-cpp/PreviewHandler.cpp) | Explorer preview handler. Converts a Markdown subset to RTF and displays it in a Rich Edit control. |
| [`native-cpp/installer.nsi`](../../native-cpp/installer.nsi) | Machine-wide setup, replacement of an earlier installation, application shortcuts, Markdown associations, and preview-handler registration. |

### Native host and document flow

1. The host chooses the first existing launch argument with a supported extension. A file launch starts a detached copy with the absolute path, allowing its window to outlive the process that invoked it.
2. The Win32 window initializes WebView2 and navigates to `web/index.html` beside the executable. The default WebView2 profile is under `%LOCALAPPDATA%\Markdown Vision Native\WebView2`.
3. Before the page scripts run, the host injects `window.desktop`. Requests use `chrome.webview.postMessage` with an ID and method separated by a pipe. The host resolves the Promise with `window.__markdownVisionResolve`.
4. The native bridge implements `document.initial`, `document.open`, `document.save`, `document.saveAs`, `document.print`, and `fonts.list`. A document payload contains `{ name, content, documentId }`. The host keeps the path and original bytes. Saving preserves a UTF-8 BOM and consistent line endings, checks for external changes before in-place replacement, and writes through a temporary file in the destination directory. Mixed line endings and invalid UTF-8 require Save As for a UTF-8 copy. Printing calls WebView2's Windows system dialog on the dedicated print surface.
5. `showDocument` renders the reading view, updates the page and window title, and sends the `markdownvision:documentchanged` event to initialize the editor buffer. The Visual editor calls the same parser through `window.markdownVisionReader`.

The host uses Windows font enumeration. Opening Reading settings starts the font request. The renderer can display a seven-day local cache while it refreshes the installed-font list. Appearance preferences and the font cache use the local-storage keys `markdown-vision-preferences` and `markdown-vision-font-cache`. Document edits live in the editor buffer.

### Markdown rendering

The shared JavaScript parser handles headings, paragraphs, flat lists, blockquotes, thematic breaks, fenced code, pipe tables with column alignment, and a subset of inline emphasis, code, links, and images. Two trailing spaces create a hard line break within a paragraph. Embedded HTML is filtered through tag, attribute, style, and URL checks. Supported picture sources can respond to the app's theme. The native host sends links that request a new window to the Windows shell.

The parser is a project-specific subset. Nested Markdown structures, reference-style links, relative media resolution, and full CommonMark or GitHub Flavored Markdown compatibility remain incomplete. Explorer uses its own RTF parser and has a more limited rendering feature set.

### Editing, synchronization, and code formatting

The source textarea holds the current Markdown draft. The renderer returns HTML and source ranges for each block. Structured Visual controls patch the affected range and use a single undo step. Direct Visual typing preserves unchanged block source and whitespace between tracked blocks while serializing the edited DOM back to Markdown. Changes in Visual update the source immediately. Typing in the Split source pane schedules a Visual refresh after 180 ms. The Visual editor manages undo and redo snapshots that include the corresponding Markdown. Source toolbar commands use the browser's textarea editing operations where available. Rebuilding Visual after a source-pane edit resets its local history.

Converting a normal block to code in Visual copies its original Markdown when available. For a block already modified in Visual, the editor serializes its current formatting first. Code displays that Markdown literally, retaining markers, indentation, and line breaks. The serializer chooses a fence longer than any backtick run in its body. Source toggling and the shared parser use the same fence recognition for backticks and tildes, including delimiter length and matching closing lines.

An unchanged code block can toggle back to its original Visual formatting while its origin is still held in the current Visual editor. After a reload, removing the fence in Markdown view exposes the preserved source. Visual conversion of loaded or edited code back to normal text uses the existing plain-text paragraph behavior and retains line breaks in the Visual view. Other Visual edits can normalize Markdown syntax and the blank lines between blocks.

## Build and distribution

The Windows build script targets x64 or ARM64, uses Visual Studio 18 Community at its default path or the newest Visual Studio with C++ tools found by vswhere and Windows SDK, and looks for WebView2 SDK version `1.0.3537.50` in the user's NuGet cache. The script links the WebView2 static loader. The target machine needs the Microsoft Edge WebView2 Runtime.

```powershell
.\native-cpp\build.bat
.\native-cpp\build-installer.bat
```

The default output directory is `dist\MarkdownVision-Native-Editor-3.0.5\`. Its archive is `dist\MarkdownVision-Native-Editor-3.0.5-win-x64.zip`; an ARM64 build produces its own ZIP. Build output folders contain installer assets, while portable ZIPs contain only `Markdown-Vision.exe`. The executable embeds its HTML, CSS, and JavaScript assets and prepares them under `%LOCALAPPDATA%\Markdown Vision Native\web` when no adjacent `web\` directory exists. Both architectures require the target machine's Microsoft Edge WebView2 Runtime.

The [native installer entry point](../../native-cpp/build-installer.bat) invokes the standalone build and then uses the cached NSIS compiler. The script currently locates that compiler under an Electron Builder cache path. That path is a build-time dependency only. The setup defaults to `%ProgramFiles%\MarkdownVision`, uses the previous product's uninstall identity for replacement, and registers the app and Explorer handler for the four Markdown extensions. The setup checkbox controls the registry association written for `.md`.

NSIS reads the architecture-specific 3.0.5 build directories and includes the complete web asset list. Its outputs are `dist\Markdown-Vision-Native-Setup-3.0.5-Intel-AMD-x64.exe` and `dist\Markdown-Vision-Native-Setup-3.0.5-Windows-ARM64.exe`. The executables and installers expose version 3.0.5 in Windows file properties.

## Repository and integration status

- Development happens on `fix/large-document-search`. The plan, phase status and working rules are in [the core engine audit and finish plan](CORE_ENGINE_AUDIT_AND_PLAN_2026-12-17.md). Earlier handoffs and reviews are in [history](history/README.md).
- Electron (`src/electron/`) holds the experimental durable owner process and edit journal. These are not used by the shipping hosts. The plan moves the core engine into the shared web layer instead.
- `native-cpp/MarkdownVision.cpp` is the earlier Win32 reader. The build compiles `WebViewHost.cpp` and `PreviewHandler.cpp`.
- `native-windows/` (WPF) and `native-github/` are not part of any release.
- Packaging lists in `native-cpp/build.bat`, `native-cpp/installer.nsi`, `native-cpp/embed-web-assets.ps1`, `tools/stage-tauri.cjs` and the Electron Builder files are checked against the scripts the renderer loads by `tools/check-web-asset-lists.cjs`.

## Verification

| Command | Covers |
| --- | --- |
| `npm run check:web-assets` | Every packaging list includes the renderer's scripts |
| `npm run check:semantic-core` | Page worker protocol and page reconstruction |
| `npm run report:semantic-oracle` | Chunk-size independence of Markdown output. A release gate |
| `node tools/qa/run-tests.cjs suites`, `ui` or `app BUILD` | Every suite, the UI check, or the Windows app checks, with a short report; see `TEST_RUN_HANDOFF.md` |
| `node tools/qa/<suite>.cjs` | Core component suites, listed in `.github/workflows/core-engine-check.yml` |
| `npm run qa:native-build` then `npm run qa:native-100mb` / `qa:native-1gb` | The shipping Windows host against the 100 MB responsive and 1 GB working standards |

CI (`core-engine-check.yml`) runs the asset check, component suites and oracle, builds the x64 Windows host, runs its document-session self-test and opens a small document in it. Linux and macOS packages are built and checked by `linux-build.yml`, `fedora-build.yml`, `arch-build.yml` and `macos-build.yml`.

Latest native results are recorded in the plan's status table. Installer upgrade behavior and the Explorer Preview Pane are outside automated verification.
