'use strict';
// Shows each of the document's long blocks (see generate-large-document.cjs)
// through a link to its heading, and compares all of its pages' text and
// elements with the source. With --footnotes also follows each unusual
// footnote's link, and its link back.
async function runBlocksStep({ evaluate, sample = () => {}, log = () => {}, result, bytes, withFootnotes }) {
  const { longBlocks, unusualNotes } = require('../generate-large-document.cjs');
  const blocks = longBlocks(bytes);
  const begun = Date.now();
  const fail = (message) => result.failures.push(`blocks: ${message}`);
  const hashOf = (text) => {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    return hash >>> 0;
  };
  // Reads a block's pages, from its heading to the next one.
  const readBlock = (id) => evaluate(`(async () => { const view = readerPageVirtualizer;
    const heading = await view.revealAnchor(${JSON.stringify(id)});
    const found = { heading: heading?.tagName || null, pages: 0, li: 0, td: 0, quoted: 0, strong: 0, img: 0,
      written: 0, refs: [], alt: null };
    let text = '';
    const start = heading && [...view.root.childNodes].indexOf(heading.closest('.large-markdown-section'));
    let inside = false;
    for (let index = start; heading && index < start + 400; index += 1) {
      const page = await view.getSearchPageContent(index);
      if (!page) break;
      const copy = page.cloneNode(true);
      copy.querySelectorAll('.code-block-controls').forEach((node) => node.remove());
      let ended = false;
      for (const node of [...copy.childNodes]) {
        const title = /^H[1-6]$/.test(node.nodeName) ? node : null;
        if (inside && title) { ended = true; break; }
        if (!inside) { inside = title?.id === ${JSON.stringify(id)}; continue; }
        text += node.textContent;
        if (node.nodeType !== 1) continue;
        const all = (selector) => [...node.matches(selector) ? [node] : [], ...node.querySelectorAll(selector)];
        for (const [name, selector] of [['li', 'li'], ['td', 'td'], ['strong', 'strong'], ['img', 'img'], ['written', '.large-source-block-fragment']]) found[name] += all(selector).length;
        found.quoted += all('blockquote p').length;
        found.alt ??= all('img')[0]?.alt ?? null;
        for (const link of all('.footnote-ref a')) found.refs.push([link.id, link.getAttribute('href').slice(1)]);
      }
      found.pages += 1;
      if (ended) { found.ended = true; break; }
    }
    text = text.replace(/\\s+/g, '');
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    return { ...found, chars: text.length, hash: hash >>> 0, head: text.slice(0, 40), tail: text.slice(-40) }; })()`, 120000);
  const check = { blocks: {} };
  for (const block of blocks) {
    const at = Date.now();
    const found = await readBlock(block.id);
    if (found?.unresponsive) { fail(`${block.id}: ${found.unresponsive}`); return; }
    check.blocks[block.id] = { pages: found.pages, chars: found.chars, ms: Date.now() - at };
    if (found.heading !== 'H3' || !found.ended) fail(`${block.id}: its heading or its end was not found (${found.heading}, ${found.pages} pages)`);
    if (found.chars !== block.text.length || found.hash !== hashOf(block.text)) {
      fail(`${block.id}: shows ${found.chars} characters of ${block.text.length}, ${JSON.stringify([found.head, found.tail])}`);
    }
    for (const name of ['li', 'td', 'quoted', 'strong', 'img']) {
      if (found[name] !== (block[name] ?? 0)) fail(`${block.id}: ${found[name]} ${name}, expected ${block[name] ?? 0}`);
    }
    // As in 2.8.16, the page keeps the picture's place and description; the
    // sanitizer does not load pictures written into the document.
    if (block.img && found.alt !== 'MV picture') fail(`${block.id}: the picture's place is not shown`);
    if (found.written) fail(`${block.id}: shown as Markdown source`);
    sample('blocks');
  }
  if (withFootnotes && blocks.length) {
    // Where a click on a link to id leads: to what is on the page already, or
    // to a page the Reader brings in.
    const follow = (id) => `(await view.revealAnchor(${JSON.stringify(id)}) || document.querySelector('#markdownOutput #' + CSS.escape(${JSON.stringify(id)})))`;
    const { refs } = await readBlock(unusualNotes.id);
    const followed = [];
    for (const [reference, note] of refs || []) {
      followed.push(await evaluate(`(async () => { const view = readerPageVirtualizer;
        const shown = ${follow(note)};
        const back = [...shown?.querySelectorAll('.footnote-backref') || []].map((link) => link.getAttribute('href').slice(1));
        const text = shown?.textContent || '';
        const reference = ${follow(reference)};
        return { text: text.trim().slice(0, 60), back: back.includes(${JSON.stringify(reference)}), returned: reference?.id === ${JSON.stringify(reference)} }; })()`, 120000));
    }
    check.notes = followed.length;
    if (followed.length !== unusualNotes.notes.length || followed.some((entry, index) => !entry.text?.startsWith(unusualNotes.notes[index])
        || !entry.back || !entry.returned)) fail(`footnotes: ${JSON.stringify(followed)}`);
    for (const [id, text] of Object.entries(unusualNotes.headings)) {
      const shown = await evaluate(`(async () => { const view = readerPageVirtualizer; return ${follow(id)}?.textContent || null; })()`, 120000);
      if (shown !== text) fail(`the link to ${id} leads to ${JSON.stringify(shown)}`);
    }
  }
  check.ms = Date.now() - begun;
  result.checks.blocks = check;
  log('blocks complete', JSON.stringify(check));
  await evaluate(`(() => { (document.querySelector('#readerShell') || document.scrollingElement).scrollTop = 0; return true; })()`);
  await new Promise((resolve) => setTimeout(resolve, 500));
}

module.exports = { runBlocksStep };
