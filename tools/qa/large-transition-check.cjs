const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');

const fixture = fs.readFileSync(path.resolve(__dirname, '../../tests/fixtures/Markdown-total-torture-test.md'), 'utf8').trimEnd()
  + '\n~~~~\n';
const firstMarker = 'TRANSITION_LANDMARK_ALPHA_80421';
const nextMarker = 'TRANSITION_LANDMARK_OMEGA_31957';
const editedMarker = 'EDITED_TRANSITION_LANDMARK_80421';
const largeCodeMarker = 'OVERSIZED_CODE_BLOCK_LANDMARK_77129';
const serializedEditedMarker = editedMarker.replace(/_/g, '\\_');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, backgroundThrottling: false } });
  await window.loadFile(path.resolve(__dirname, '../../src/web/index.html'));
  const run = async (script) => {
    try { return await window.webContents.executeJavaScript(script); }
    catch (error) {
      console.error(`Renderer evaluation failed (${script.length} chars): ${script.slice(0, 180)}`);
      throw error;
    }
  };

  const generatedLength = await run(`(() => {
    const fixture = ${JSON.stringify(fixture)};
    const targetLength = 10 * 1024 * 1024;
    const firstMarker = ${JSON.stringify(firstMarker)};
    const nextMarker = ${JSON.stringify(nextMarker)};
    let markdown = '';
    const inserted = new Set();
    while (markdown.length < targetLength) {
      let addition = fixture + '\\n\\n';
      for (const [marker, point] of [[firstMarker, 0.5], [nextMarker, 0.8]]) {
        if (!inserted.has(marker) && markdown.length + addition.length >= targetLength * point) {
          addition = marker + '\\n\\n' + (marker === firstMarker ? '[Cross-section guide][transition-ref]\\n\\n' : '') + addition;
          inserted.add(marker);
        }
      }
      markdown += addition;
    }
    markdown += '\\n[transition-ref]: https://example.org/guide\\n';
    window.__transitionOriginal = markdown;
    window.__transitionMarkers = { firstMarker, nextMarker };
    window.markdownVisionReader.showDocument(markdown, '10mb-transition-torture.md');
    return markdown.length;
  })()`);
  assert.ok(generatedLength >= 10 * 1024 * 1024, 'torture fixture is at least 10 MB');
  await run(`document.addEventListener('markdownvision:largedocumentrenderfailed',
    (event) => { window.__largeRenderFailure = event.detail; });`);

  async function waitForReader() {
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      if (!(await run('window.markdownVisionReader.isLargeDocumentRendering()'))) return;
      await wait(200);
    }
    throw new Error('Timed out waiting for the large Markdown document to render');
  }

  try {
    const earlyEdit = await run(`(() => {
      const hasProgress = !document.querySelector('#documentOpenStatus').hidden;
      document.querySelector('#editorToggle').click();
      return { hasProgress, view: document.querySelector('#editorPanes').dataset.view };
    })()`);
    assert.deepEqual(earlyEdit, { hasProgress: true, view: 'visual' },
      'opening the editor during loading stays in Visual view');
    const editorDeadline = Date.now() + 45000;
    while (!(await run('document.querySelector("#editorPreview").isContentEditable'))) {
      if (Date.now() > editorDeadline) throw Error('Visual editing did not become ready during loading');
      await wait(100);
    }
    await run("document.querySelector('#editorToggle').click()");
    await waitForReader();
    const renderState = await run(`(() => ({
      documentLength: window.markdownVisionReader.getDocument().content.length,
      sectionCount: document.querySelectorAll('#markdownOutput .large-markdown-section').length,
      statusHidden: document.querySelector('#documentOpenStatus').hidden,
      renderFailure: window.__largeRenderFailure || null,
      hasFirstMarker: document.querySelector('#markdownOutput').textContent.includes(${JSON.stringify(firstMarker)}),
      outputStart: document.querySelector('#markdownOutput').textContent.slice(0, 120)
    }))()`);
    assert.equal(renderState.hasFirstMarker, true, `torture render contains its landmark: ${JSON.stringify(renderState)}`);
    assert.equal(renderState.statusHidden, true, 'loading indicator is dismissed when rendering finishes');
    const selected = await run(`(async () => {
      const marker = ${JSON.stringify(firstMarker)};
      const section = [...document.querySelectorAll('#markdownOutput .large-markdown-section')]
        .find((node) => node.textContent.includes(marker));
      if (!section) return { error: 'section missing', sectionCount: document.querySelectorAll('#markdownOutput .large-markdown-section').length };
      const paragraph = [...section.querySelectorAll('p')].find((node) => node.textContent.includes(marker));
      const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
      let text = null;
      while (walker.nextNode()) if (walker.currentNode.data.includes(marker)) { text = walker.currentNode; break; }
      if (!text) return { error: 'text node missing', paragraph: paragraph?.outerHTML || null, sectionStart: section.dataset.sourceStart, sectionEnd: section.dataset.sourceEnd };
      const start = text.data.indexOf(marker);
      const mapped = text.parentElement.closest('[data-md-start][data-md-end]');
      window.getSelection().setBaseAndExtent(text, start, text, start + marker.length);
      const readerBefore = { selected: window.getSelection().toString(), text: text.data,
        mappedStart: mapped?.dataset.mdStart, mappedEnd: mapped?.dataset.mdEnd, mappedWithin: start,
        sectionStart: section.dataset.sourceStart, sectionEnd: section.dataset.sourceEnd,
        sourceOffset: window.markdownVisionReader.getDocument().content.indexOf(marker) };
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const started = performance.now();
      const ready = new Promise((resolve) => document.addEventListener('markdownvision:largevisualready', (event) => {
        resolve({ elapsed: performance.now() - started, detail: event.detail });
      }, { once: true }));
      document.querySelector('#editorToggle').click();
      const elapsed = performance.now() - started;
      const readyResult = await ready;
      const readyElapsed = readyResult.elapsed;
      const activeReadyMs = (readyResult.detail?.totalMs || 0) + 34;
      const selection = window.getSelection();
      return {
        elapsed,
        readyElapsed,
        activeReadyMs,
        readyProfile: readyResult.detail,
        readerBefore,
        view: document.querySelector('#editorPanes').dataset.view,
        actual: selection.toString(),
        anchorText: selection.anchorNode?.data || '', anchorOffset: selection.anchorOffset,
        focusText: selection.focusNode?.data || '', focusOffset: selection.focusOffset,
        markerVisible: document.querySelector('#editorPreview').textContent.includes(marker),
        crossSectionLink: !!document.querySelector('#editorPreview a[href="https://example.org/guide"]'),
        crossSectionText: document.querySelector('#editorPreview').textContent.includes('Cross-section guide'),
        previewStart: document.querySelector('#editorPreview').firstElementChild?.dataset.sourceStart,
        previewEnd: document.querySelector('#editorPreview').lastElementChild?.dataset.sourceEnd,
        visualStart: document.querySelector('#editorPreview').dataset.visualSourceStart,
        visualEnd: document.querySelector('#editorPreview').dataset.visualSourceEnd,
        visualSourceLength: document.querySelector('#editorPreview').dataset.visualSourceLength,
        sourceMarkerOffset: document.querySelector('#markdownSource').value.indexOf(marker),
        referenceCount: Object.keys(window.markdownVisionReader.documentReferencesFor(document.querySelector('#markdownSource').value) || {}).length,
        sourceLength: document.querySelector('#markdownSource').value.length,
        sourceSelection: document.querySelector('#markdownSource').selectionStart,
        contentEditable: document.querySelector('#editorPreview').isContentEditable,
        inEditor: document.querySelector('#editorPreview').contains(selection.focusNode),
        previewTextLength: document.querySelector('#editorPreview').textContent.length,
        previewBlockCount: document.querySelector('#editorPreview').children.length
      };
    })()`);
    assert.equal(selected.view, 'visual', `a 10 MB document opens in the Visual editor: ${JSON.stringify(selected)}`);
    assert.equal(selected.actual, firstMarker, 'Reader selection is preserved in Visual editing');
    assert.equal(selected.inEditor, true, 'selection focus is inside the Visual editor');
    assert.equal(selected.crossSectionLink, true, `Visual resolves a link defined in another section: ${JSON.stringify(selected)}`);
    assert.ok(Number(selected.visualSourceLength) <= 32 * 1024,
      `Visual source stays within one 32 KiB window (${selected.visualSourceLength} source characters)`);
    assert.ok(selected.previewTextLength < 50000, `Visual editor DOM stays bounded (${selected.previewTextLength} rendered characters)`);
    assert.ok(selected.previewBlockCount < 350, `Visual editing stays bounded (${selected.previewBlockCount} blocks)`);
    assert.ok(selected.elapsed < 1500 && selected.activeReadyMs < 1500,
      `Reader-to-Visual active work stays responsive through selection restore (${selected.elapsed.toFixed(0)} ms click, ${selected.activeReadyMs.toFixed(0)} ms including the scheduled focus delay; hidden harness wall time ${selected.readyElapsed.toFixed(0)} ms): ${JSON.stringify(selected.readyProfile)}`);

    await run("document.querySelector('#editorToggle').click()");
    assert.equal(await run('window.getSelection().toString()'), firstMarker, 'Visual selection returns to Reader');
    assert.equal(await run('document.querySelector("#markdownOutput").contains(window.getSelection().focusNode)'), true,
      'returned selection is inside the Reader');
    await run(`new Promise((resolve) => {
      document.addEventListener('markdownvision:largevisualready', resolve, { once: true });
      document.querySelector('#editorToggle').click();
    })`);
    assert.equal(await run('window.getSelection().toString()'), firstMarker, 'selection survives a repeated transition');

    const sectionNavigation = await run(`(() => {
      const preview = document.querySelector('#editorPreview');
      const next = document.querySelector('#visualNextSection');
      const previous = document.querySelector('#visualPreviousSection');
      next.click();
      const moved = !preview.textContent.includes(${JSON.stringify(firstMarker)}) && preview.isContentEditable;
      previous.click();
      return { moved, returned: preview.textContent.includes(${JSON.stringify(firstMarker)}),
        intact: document.querySelector('#markdownSource').value === window.__transitionOriginal.replace(/\\r\\n?/g, '\\n') };
    })()`);
    assert.deepEqual(sectionNavigation, { moved: true, returned: true, intact: true });

    const edit = await run(`(() => {
      try {
      const marker = ${JSON.stringify(firstMarker)};
      const replacement = ${JSON.stringify(editedMarker)};
      const walker = document.createTreeWalker(document.querySelector('#editorPreview'), NodeFilter.SHOW_TEXT);
      let text = null;
      while (walker.nextNode()) if (walker.currentNode.data.includes(marker)) { text = walker.currentNode; break; }
      if (!text) return { error: 'Visual landmark missing before edit' };
      const start = text.data.indexOf(marker);
      window.getSelection().setBaseAndExtent(text, start, text, start + marker.length);
      document.execCommand('insertText', false, replacement);
      const sourceField = document.querySelector('#markdownSource');
      const preview = document.querySelector('#editorPreview');
      const undo = () => document.querySelector('[data-command="undo"]').click();
      const redo = () => document.querySelector('[data-command="redo"]').click();
      const original = window.__transitionOriginal.replace(/\\r\\n?/g, '\\n');
      const firstEdit = sourceField.value;
      document.querySelector('#visualNextSection').click();
      const secondParagraph = [...preview.querySelectorAll('p[data-visual-block]')]
        .find(p => p.firstChild?.nodeType === Node.TEXT_NODE && p.firstChild.length > 4);
      if (!secondParagraph) return { error: 'No editable paragraph in the neighboring section' };
      window.getSelection().collapse(secondParagraph.firstChild, 2);
      document.execCommand('insertText', false, ' neighboring section edit ');
      const bothEdits = sourceField.value;
      if (bothEdits === firstEdit) return { error: 'The neighboring edit did not reach Markdown' };
      document.querySelector('#visualPreviousSection').click();
      undo();
      if (sourceField.value !== firstEdit || preview.textContent.includes(replacement)) {
        return { error: 'Undo did not return to and restore the neighboring section' };
      }
      undo();
      if (sourceField.value !== original || !preview.textContent.includes(marker)) {
        return { error: 'Undo did not restore the original 10 MB document and first section' };
      }
      redo();
      if (sourceField.value !== firstEdit || !preview.textContent.includes(replacement)) {
        return { error: 'Redo did not restore the first edit and section', sourceIsFirst: sourceField.value === firstEdit,
          sourceHasReplacement: sourceField.value.includes(replacement), previewHasReplacement: preview.textContent.includes(replacement),
          previewText: preview.textContent.slice(0, 500), sourceLength: sourceField.value.length,
          firstEditLength: firstEdit.length, visualStart: preview.dataset.visualSourceStart,
          visualEnd: preview.dataset.visualSourceEnd, scopeSource: sourceField.value.slice(Number(preview.dataset.visualSourceStart), Number(preview.dataset.visualSourceEnd)) };
      }
      redo();
      if (sourceField.value !== bothEdits || !preview.textContent.includes('neighboring section edit')) {
        return { error: 'Redo did not restore the neighboring edit and section' };
      }
      undo();
      document.querySelector('#visualPreviousSection').click();
      const afterNavigation = document.createTreeWalker(document.querySelector('#editorPreview'), NodeFilter.SHOW_TEXT);
      let editedText;
      while (afterNavigation.nextNode()) {
        if (!afterNavigation.currentNode.data.includes(replacement)) continue;
        editedText = afterNavigation.currentNode;
        break;
      }
      if (!editedText) return { error: 'Edited section missing after navigation' };
      if (!document.querySelector('#editorPreview a[href="https://example.org/guide"]')) {
        return { error: 'Cross-section reference missing after Visual edit' };
      }
      window.getSelection().collapse(editedText, editedText.data.indexOf(replacement) + replacement.length);
      document.querySelector('#editorToggle').click();
      const source = document.querySelector('#markdownSource').value;
      const expected = window.__transitionOriginal.replace(/\\r\\n?/g, '\\n').replace(marker, ${JSON.stringify(serializedEditedMarker)});
      return {
        view: document.querySelector('#editorPanes').dataset.view,
        workspaceHidden: document.querySelector('#editorWorkspace').hidden,
        completeDocumentPreserved: source === expected,
        length: source.length,
        expectedLength: expected.length
      };
      } catch (error) { return { error: String(error), stack: error.stack }; }
    })()`);
    assert.equal(edit.completeDocumentPreserved, true,
      `editing the bounded Visual window preserves the complete 10 MB document around the change: ${JSON.stringify(edit)}`);
    assert.equal(edit.length, edit.expectedLength);
    assert.equal(edit.workspaceHidden, true, 'editing returns to Reader mode');
    await waitForReader();
    const returned = await run(`(() => {
      const selection = window.getSelection();
      const output = document.querySelector('#markdownOutput');
      const anchor = selection.anchorNode;
      return {
        selected: selection.toString(),
        inReader: output.contains(anchor),
        context: anchor?.textContent || anchor?.parentElement?.textContent || '',
        containsEditedMarker: output.textContent.includes(${JSON.stringify(editedMarker)})
      };
    })()`);
    assert.equal(returned.inReader, true, 'edited caret returns to the Reader');
    assert.equal(returned.containsEditedMarker, true, 'Reader displays the edit');
    assert.ok(returned.context.includes(editedMarker), 'Reader caret stays at the edited passage');

    await run(`document.querySelector('#editorToggle').click()`);
    assert.equal(await run('document.querySelector("#editorPanes").dataset.view'), 'visual');
    assert.equal(await run(`document.querySelector('#editorPreview').textContent.includes(${JSON.stringify(editedMarker)})`), true,
      'the edited passage reopens in the Visual window');
    const navigation = await run(`(() => {
      const source = document.querySelector('#markdownSource');
      const marker = ${JSON.stringify(nextMarker)};
      const start = source.value.indexOf(marker);
      const preview = document.querySelector('#editorPreview');
      const edited = ${JSON.stringify(editedMarker)};
      const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode()) && !node.data.includes(edited)) {}
      if (!node) throw new Error('Edited Visual text is missing');
      const offset = node.data.indexOf(edited);
      preview.focus();
      window.getSelection().setBaseAndExtent(node, offset + edited.length, node, offset);
      document.querySelector('.editor-views [data-view="source"]').click();
      const transferred = source.value.slice(source.selectionStart, source.selectionEnd);
      const direction = source.selectionDirection;
      source.setSelectionRange(start, start + marker.length);
      document.querySelector('.editor-views [data-view="split"]').click();
      source.focus();
      source.setSelectionRange(start, start + marker.length);
      document.querySelector('.editor-views [data-view="source"]').click();
      const retained = source.value.slice(source.selectionStart, source.selectionEnd);
      document.querySelector('.editor-views [data-view="visual"]').click();
      const selection = window.getSelection();
      return {
        transferred, direction, retained,
        selected: selection.toString(),
        inEditor: document.querySelector('#editorPreview').contains(selection.focusNode),
        markerVisible: document.querySelector('#editorPreview').textContent.includes(marker),
        blockCount: document.querySelector('#editorPreview').children.length
      };
    })()`);
    assert.equal(navigation.transferred, serializedEditedMarker, 'large Visual selection transfers to Markdown');
    assert.equal(navigation.direction, 'backward', 'large Visual selection keeps its direction');
    assert.equal(navigation.retained, nextMarker, 'switching from Split keeps the active Markdown selection');
    assert.equal(navigation.selected, nextMarker, 'source selection moves the Visual window and is restored');
    assert.equal(navigation.inEditor, true, 'navigated selection is inside the Visual editor');
    assert.equal(navigation.markerVisible, true, 'the selected source passage is shown in Visual mode');
    assert.ok(navigation.blockCount < 1000, 'navigating stays bounded');

    const viewportScript = [
      '(async () => {',
      "document.querySelector('#editorToggle').click();",
      'const marker = ' + JSON.stringify(nextMarker) + ';',
      "const section = [...document.querySelectorAll('#markdownOutput .large-markdown-section')].find((node) => node.textContent.includes(marker));",
      "const reader = document.querySelector('#readerShell');",
      "const sections = [...document.querySelectorAll('#markdownOutput .large-markdown-section')];",
      "const mappedBlocks = [...section.querySelectorAll('[data-md-start][data-md-end]')].filter(node => !node.parentElement?.closest('[data-md-start][data-md-end]'));",
      'const targetBlock = mappedBlocks.find(node => node.textContent.includes(marker));',
      'const targetBlockIndex = mappedBlocks.indexOf(targetBlock);',
      'mappedBlocks.forEach((node, index) => {',
      '  const top = node === targetBlock ? 0 : index < targetBlockIndex ? -100 : 1000;',
      '  Object.defineProperty(node, "getBoundingClientRect", { configurable: true, value: () => ({ top, bottom: top + 100 }) });',
      '});',
      'const targetIndex = sections.indexOf(section);',
      'Object.defineProperty(reader, "getBoundingClientRect", { configurable: true, value: () => ({ top: 0 }) });',
      'sections.forEach((node, index) => {',
      '  const top = index < targetIndex ? -100 : index === targetIndex ? 0 : 1000;',
      '  Object.defineProperty(node, "getBoundingClientRect", { configurable: true, value: () => ({ top }) });',
      '});',
      'window.getSelection().removeAllRanges();',
      'await new Promise((resolve) => requestAnimationFrame(resolve));',
      'const started = performance.now();',
      "document.querySelector('#editorToggle').click();",
      'const elapsed = performance.now() - started;',
      'delete reader.getBoundingClientRect;',
      'sections.forEach((node) => delete node.getBoundingClientRect);',
      'mappedBlocks.forEach((node) => delete node.getBoundingClientRect);',
      'return { view: document.querySelector("#editorPanes").dataset.view,',
      '  workspaceVisible: !document.querySelector("#editorWorkspace").hidden,',
      '  readerHidden: reader.hidden, markerVisible: document.querySelector("#editorPreview").textContent.includes(marker),',
      '  previewBlockCount: document.querySelector("#editorPreview").children.length, elapsed,',
      '  expectedStart: section.dataset.sourceStart, expectedEnd: section.dataset.sourceEnd, targetBlockStart: targetBlock?.dataset.mdStart,',
      '  cursor: document.querySelector("#markdownSource").selectionStart,',
      '  markerOffset: document.querySelector("#markdownSource").value.indexOf(marker),',
      '  sourceContainsMarker: document.querySelector("#markdownSource").value.slice(Number(section.dataset.sourceStart), Number(section.dataset.sourceEnd)).includes(marker),',
      '  previewStart: document.querySelector("#editorPreview").textContent.slice(0, 100),',
      '  readerTop: reader.getBoundingClientRect().top, targetTop: section.getBoundingClientRect().top };',
      '})()'
    ].join('\n');
    const viewport = await run(viewportScript);
    assert.equal(viewport.view, 'visual', 'a Reader viewport without a text selection opens in Visual mode');
    assert.equal(viewport.workspaceVisible, true);
    assert.equal(viewport.readerHidden, true);
    assert.equal(viewport.markerVisible, true, 'Visual mode opens at the Reader viewport');
    assert.ok(viewport.previewBlockCount < 1000, 'viewport restoration stays bounded');
    assert.ok(viewport.elapsed < 1500, `viewport transition stays responsive: ${JSON.stringify(viewport)}`);

    await run("document.querySelector('#editorToggle').click()");
    const largeCodeLength = await run([
      '(() => {',
      'const targetLength = 10 * 1024 * 1024;',
      'const marker = ' + JSON.stringify(largeCodeMarker) + ';',
      "const chunk = 'a long unclosed code fence line with ordinary text\\n'.repeat(512);",
      "let body = ''; let inserted = false;",
      'while (body.length < targetLength) {',
      '  if (!inserted && body.length + chunk.length >= targetLength / 2) { body += marker + "\\n"; inserted = true; }',
      '  body += chunk;',
      '}',
      'const markdown = "~~~~text\\n" + body;',
      "window.markdownVisionReader.showDocument(markdown, '10mb-single-code-block.md');",
      'return markdown.length;',
      '})()'
    ].join('\n'));
    assert.ok(largeCodeLength >= 10 * 1024 * 1024, 'single code block is at least 10 MB');
    await waitForReader();
    const largeCodeTransition = await run([
      '(async () => {',
      'const marker = ' + JSON.stringify(largeCodeMarker) + ';',
      "const section = document.querySelector('#markdownOutput .large-markdown-section');",
      'const root = section.querySelector("pre code") || section;',
      'const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);',
      'let text = null;',
      'while (walker.nextNode()) if (walker.currentNode.data.includes(marker)) { text = walker.currentNode; break; }',
      "if (!text) return { error: 'large code marker missing from Reader' };",
      'const start = text.data.indexOf(marker);',
      'window.getSelection().setBaseAndExtent(text, start, text, start + marker.length);',
      'const readerSelected = window.getSelection().toString();',
      'await new Promise((resolve) => requestAnimationFrame(resolve));',
      'const started = performance.now();',
      "document.querySelector('#editorToggle').click();",
      'const elapsed = performance.now() - started;',
      'const source = document.querySelector("#markdownSource");',
      'return { view: document.querySelector("#editorPanes").dataset.view,',
      '  selected: source.value.slice(source.selectionStart, source.selectionEnd),',
      '  readerSelected, markerOffset: source.value.indexOf(marker),',
      '  sourceStart: source.selectionStart, sourceEnd: source.selectionEnd,',
      '  sourceScrollTop: source.scrollTop, sourceClientHeight: source.clientHeight,',
      '  elapsed, workspaceVisible: !document.querySelector("#editorWorkspace").hidden };',
      '})()'
    ].join('\n'));
    assert.equal(largeCodeTransition.view, 'source',
      'an unsplittable 10 MB code block avoids synchronous Visual parsing');
    assert.equal(largeCodeTransition.selected, largeCodeMarker,
      'the oversized block selection is preserved in source editing');
    assert.equal(largeCodeTransition.workspaceVisible, true);
    assert.ok(largeCodeTransition.sourceScrollTop > 0,
      `the large Source selection is scrolled into view without counting all document lines: ${JSON.stringify(largeCodeTransition)}`);
    assert.ok(largeCodeTransition.elapsed < 1500,
      'oversized-block transition stays responsive (' + largeCodeTransition.elapsed.toFixed(0) + ' ms)');
    await run("document.querySelector('#editorToggle').click()");
    assert.equal(await run('window.getSelection().toString()'), largeCodeMarker,
      'the oversized block selection returns to Reader');

    const denseTable = await run([
      '(() => {',
      'const dense = "| A | B | C |\\n|---|---|---|\\n" + "| a | b | c |\\n".repeat(10000) + "| end | b | c |\\n";',
      'window.markdownVisionReader.showDocument(dense, "dense.md");',
      'return window.markdownVisionReader.getDocument().batched && dense.length < 1_000_000;',
      '})()'
    ].join('\n'));
    assert.equal(denseTable, true, 'dense Markdown uses batched rendering below the size cutoff');
    await waitForReader();
    const tableContents = await run(`(() => {
      const tables = document.querySelectorAll('#markdownOutput table');
      const body = tables[0]?.tBodies[0];
      return { tables: tables.length, rows: body?.rows.length, last: body?.rows[body.rows.length - 1]?.cells[0].textContent };
    })()`);
    assert.deepEqual(tableContents, { tables: 1, rows: 10001, last: 'end' });

    const jsonScroll = await run([
      '(() => {',
      'const json = JSON.stringify(Array.from({ length: 250 }, (_, i) => ({ entry: i })), null, 2);',
      'window.markdownVisionReader.showDocument(json, "scroll.json");',
      'document.querySelector("#editorToggle").click();',
      'const source = document.querySelector("#markdownSource");',
      'const mirror = document.querySelector("#standaloneJsonColors");',
      'const originalNode = mirror.firstChild;',
      'source.scrollTop = 120;',
      'source.dispatchEvent(new Event("scroll"));',
      'return { reusedJson: !!originalNode && mirror.firstChild === originalNode,',
      '  scrollSynced: source.scrollTop > 0 && mirror.scrollTop === source.scrollTop };',
      '})()'
    ].join('\n'));
    assert.deepEqual(jsonScroll, { reusedJson: true, scrollSynced: true });

    const pendingOpen = await run(`(async () => {
      const source = document.querySelector('#markdownSource');
      const oldText = source.value;
      document.querySelector('#editorToggle').click();
      window.desktop = { openMarkdownFile: () => new Promise(resolve => { window.__finishOpen = resolve; }) };
      document.querySelector('#openButton').click();
      await new Promise(resolve => setTimeout(resolve, 230));
      const status = document.querySelector('#documentOpenStatus');
      const pending = !status.hidden && document.querySelector('#editorWorkspace').inert && source.value === oldText;
      const position = () => {
        const { x, y, width, height } = status.getBoundingClientRect();
        return JSON.stringify([x, y, width, height]);
      };
      const originalPosition = position();
      let steady = true;
      let visibleBatches = 0;
      const checkPosition = () => {
        if (status.hidden) { steady = false; return; }
        steady &&= position() === originalPosition;
        visibleBatches++;
      };
      document.addEventListener('markdownvision:largedocumentbatch', checkPosition);
      const finished = new Promise((resolve, reject) => {
        document.addEventListener('markdownvision:largedocumentrendered', resolve, { once: true });
        document.addEventListener('markdownvision:largedocumentrenderfailed', () => reject(Error('Render failed')), { once: true });
      });
      const markdown = 'A paragraph of words. '.repeat(45).concat('\\n\\n').repeat(1100);
      window.__finishOpen({ content: markdown, name: 'new.md' });
      await finished;
      document.removeEventListener('markdownvision:largedocumentbatch', checkPosition);
      return { pending, completed: status.hidden && !document.querySelector('#editorWorkspace').inert
        && source.value === markdown && !document.querySelector('#openButton').disabled,
        statusHidden: status.hidden, workspaceInert: document.querySelector('#editorWorkspace').inert,
        sourceLength: source.value.length, markdownLength: markdown.length,
        openDisabled: document.querySelector('#openButton').disabled,
        steady: steady && visibleBatches > 1 };
    })()`);
    assert.equal(pendingOpen.pending, true);
    assert.equal(pendingOpen.completed, true, JSON.stringify(pendingOpen));
    assert.equal(pendingOpen.steady, true, JSON.stringify(pendingOpen));

    console.log('10 MB Reader ↔ Visual transitions passed', {
      sourceLength: generatedLength,
      readerToVisualMs: Math.round(selected.elapsed),
      visualBlocks: selected.previewBlockCount,
      fullDocumentPreserved: edit.completeDocumentPreserved,
      sourceNavigationBlocks: navigation.blockCount,
      viewportMs: Math.round(viewport.elapsed),
      oversizedCodeMs: Math.round(largeCodeTransition.elapsed),
      oversizedMode: largeCodeTransition.view
    });
  } finally {
    window.destroy();
    app.quit();
  }
}).catch((error) => { console.error(error); app.exit(1); });
