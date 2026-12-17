'use strict';

// Feasibility slice for deferred cross-reference consumers. This deliberately
// refuses page-stream fallbacks: those are not proven Markdown boundaries.
// The compact candidate ranges are file-backed; reference and alias maps are
// still in memory and must be replaced before this can support arbitrary input.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const MarkdownIt = require('../../src/web/vendor/markdown-it.js');
const footnote = require('../../src/web/vendor/markdown-it-footnote.js');
require('../../src/web/code-highlighting.js');
require('../../src/web/markdown-rendering.js');
const { MarkdownPageStream } = require('../../src/web/markdown-page-stream.js');

function makeParser() {
  const parser = new MarkdownIt({ html: true, linkify: true, maxNesting: 100 }).use(footnote);
  globalThis.markdownVisionRendering.configureGfmLinks(parser);
  return parser;
}

async function writeAll(file, bytes, position) {
  let offset = 0;
  while (offset < bytes.length) {
    const result = await file.write(bytes, offset, bytes.length - offset, position + offset);
    if (!result.bytesWritten) throw new Error('Could not write a reference index range');
    offset += result.bytesWritten;
  }
}

async function buildReferenceIndex(store, { revision = store.revision, pageChars = 64 * 1024,
  inputChunkChars = 32 * 1024, signal } = {}) {
  const release = store.retainRevision(revision);
  const filename = path.join(os.tmpdir(), `mv-reference-index-${randomUUID()}.tmp`);
  let file;
  try {
    file = await fs.open(filename, 'wx+', 0o600);
    const parser = makeParser();
    const stream = new MarkdownPageStream({ parser, pageChars, maxCarryChars: Math.max(pageChars, 1024 * 1024) });
    const env = { references: Object.create(null) };
    let count = 0;
    async function consume(pages) {
      for (const page of pages) {
        signal?.throwIfAborted();
        if (page.code) continue;
        if (typeof page.source !== 'string') {
          throw new Error('Reference index requires a proven boundary for oversized Markdown blocks');
        }
        parser.parse(page.source, env);
        // Any bracketed text can become a reference after a later edit. Keep
        // even unresolved consumers; exact resolution happens after all
        // definitions have been collected.
        if (page.source.includes('[')) {
          const record = Buffer.alloc(16);
          record.writeBigUInt64LE(BigInt(page.start), 0);
          record.writeBigUInt64LE(BigInt(page.end), 8);
          await writeAll(file, record, count * 16);
          count++;
        }
      }
    }
    for await (const chunk of store.iterateTextRanges({ revision, chunkChars: inputChunkChars, signal })) {
      await consume(stream.append(chunk));
    }
    await consume(stream.append('', { final: true }));
    const aliases = Object.create(null);
    const record = Buffer.alloc(16);
    for (let index = 0; index < count; index++) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(record, 0, record.length, index * record.length);
      if (bytesRead !== record.length) throw new Error('The reference index ended unexpectedly');
      const start = Number(record.readBigUInt64LE(0));
      const end = Number(record.readBigUInt64LE(8));
      const source = await store.readTextRange(start, end, { revision, signal });
      const tokens = parser.parse(source, { references: env.references });
      for (const token of tokens) {
        if (token.type !== 'inline') continue;
        const children = token.children || [];
        for (let child = 0; child < children.length - 2; child++) {
          const link = children[child];
          const label = children[child + 1];
          const href = link.type === 'link_open' && link.attrGet('href');
          if (href && /^#[\w-]+$/.test(href) && label.type === 'text' && children[child + 2].type === 'link_close') {
            aliases[label.content.toLowerCase()] = href.slice(1);
          }
        }
      }
    }
    return { revision, references: env.references, aliases, candidatePages: count,
      async close() { await file.close(); await fs.unlink(filename).catch(() => {}); release(); } };
  } catch (error) {
    await file?.close().catch(() => {});
    await fs.unlink(filename).catch(() => {});
    release();
    throw error;
  }
}

module.exports = { buildReferenceIndex };
