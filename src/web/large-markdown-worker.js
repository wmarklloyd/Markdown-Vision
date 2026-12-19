'use strict';
importScripts('vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js', 'vendor/highlight-powershell.min.js', 'code-highlighting.js', 'markdown-rendering.js', 'markdown-page-stream.js', 'markdown-scan-index.js', 'rendered-search.js', 'word-count.js');
const { renderFence, decorateMarkdown, captureHeadingAssignments, captureFootnoteAssignments,
  applyHeadingAssignments, applyFootnoteAssignments, allocateResidentHeadings, setHeadingId,
  headingText } = self.markdownVisionRendering;
const { MarkdownPageStream, MarkdownContextBudget, MarkdownReferenceStorage, describeMarkdownPage,
  MAX_CARRY_CHARS, REFERENCE_LOOKUP_KEYS, validReferenceLookupKeys, validReferenceLookupResult,
  boundedSemanticContextJson, takeSource } =
  self.MarkdownVisionMarkdownPageStream;
const STREAM_CONTEXT_KINDS = new Map([
  ['fence', 'code'], ['code_block', 'code'],
  ['blockquote_open', 'quote'],
  ['bullet_list_open', 'list'], ['ordered_list_open', 'list'],
  ['table_open', 'table'], ['html_block', 'html'],
]);

const parser = self.markdownit({ html: true, linkify: true, maxNesting: 100 }).use(self.markdownitFootnote);
self.markdownVisionRendering.configureGfmLinks(parser);
parser.renderer.rules.softbreak = () => '\n';
const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
})[character]);

function renderPlainFence(tokens, index) {
  const { content, info } = tokens[index];
  const codeInfo = escapeHtml(info.trim().split(/\s+/, 1)[0].slice(0, 80));
  const attributes = ' data-code-info="' + codeInfo + '" data-code-detected=""'
    + (content.endsWith('\n') ? ' data-code-terminal-newline="true"' : '');
  return '<pre' + attributes + '><code>' + escapeHtml(content) + '</code></pre>\n';
}

function sourceBlockContext(text, sourceStart) {
  const ranges = [];
  const maxRanges = 2048;
  let overflow = false;
  let offset = 0;
  const add = (start, end, kind) => {
    if (end <= start) return true;
    if (ranges.length >= maxRanges) { overflow = true; return false; }
    ranges.push({ start, end, kind });
    return true;
  };
  const lines = text.split('\n');
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const lineStart = sourceStart + offset;
    const lineEnd = lineStart + line.length;
    const footnotePrefix = line.match(/^[ \t]{0,3}(?:(?:>[ \t]?)+)?(?:[-+*]|\d+[.)])?[ \t]*\[\^([^\]\n]+)\]:[ \t]*/);
    if (footnotePrefix) {
      const prefixEnd = Math.min(lineEnd, lineStart + footnotePrefix[0].length);
      if (!add(lineStart, prefixEnd, 'footnote-prefix') || !add(prefixEnd, lineEnd, 'footnote-body')) break;
      const body = line.slice(footnotePrefix[0].length);
      const bodyKind = /`/.test(body) ? 'inline-code'
        : /<(?:\/?[A-Za-z]|!--)/i.test(body) ? 'html'
          : /[\[\]()!]/.test(body) ? 'link' : '';
      if (bodyKind && !add(prefixEnd, lineEnd, bodyKind)) break;
    } else if (/^[ \t]{0,3}(?:(?:>[ \t]?)+)?(?:[-+*]|\d+[.)])?[ \t]*\[(?:\\.|[^\]\n])+\]:/.test(line)
        || /\[\^[^\]\n]+\]/.test(line)) {
      if (!add(lineStart, lineEnd, 'link')) break;
      if (/^[ \t]{0,3}(?:(?:>[ \t]?)+)?(?:[-+*]|\d+[.)])?[ \t]*\[(?:\\.|[^\]\n])+\]:/.test(line)) {
        const titleLine = lines[lineIndex + 1] || '';
        if (/^[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\))[ \t]*$/.test(titleLine)) {
          const titleStart = lineEnd + 1;
          if (!add(titleStart, titleStart + titleLine.length, 'link')) break;
        }
      }
    } else if (line.trim() && !add(lineStart, lineEnd, 'unknown')) break;
    offset += line.length + 1;
  }
  return { contextRanges: ranges, contextOverflow: overflow };
}

let locale = 'en';
let backReferenceLabel = 'Back to footnote reference';
let taskLabel = 'Task';
let plainCodeFences = false;
const footnoteAnchor = parser.renderer.rules.footnote_anchor;
parser.renderer.rules.footnote_anchor = (...args) => footnoteAnchor(...args).replace(
  '<a ', `<a lang="${escapeHtml(locale)}" aria-label="${escapeHtml(backReferenceLabel)}" `
);
parser.renderer.rules.fence = (...args) => {
  const usePlainFence = streamState?.mode === 'render'
    ? streamState.options?.plainCodeFences === true : plainCodeFences;
  return usePlainFence ? renderPlainFence(args[0], args[1]) : renderFence(...args);
};

let tokens = null;
let env = null;
let cursor = 0;
let sourceLength = 0;
let sourceCursor = 0;
let nextMappedLine = null;
let lineOffsets = null;
let table = null;
let streamState = null;
let collectedStreamContext = null;
let retainedReferenceGeneration = null;
let referenceStorageName = null;
const referenceStoragePattern = /^markdown-vision-references-(?:locked-)?[0-9a-f-]{36}$/i;
// Each metadata family can cache a small prefix before spilling records.
const SEMANTIC_CACHE_BYTES_PER_FAMILY = 2 * 1024 * 1024;
// The document core's Governor may grant a larger resident budget per
// semantic family. Spilling to IndexedDB is for documents beyond it.
const MAX_SEMANTIC_CACHE_BYTES_PER_FAMILY = 256 * 1024 * 1024;
function semanticCacheBudget(value) {
  return Number.isSafeInteger(value) && value >= SEMANTIC_CACHE_BYTES_PER_FAMILY
    ? Math.min(value, MAX_SEMANTIC_CACHE_BYTES_PER_FAMILY) : SEMANTIC_CACHE_BYTES_PER_FAMILY;
}
const REFERENCE_STORAGE_WRITE_ENTRIES = 1024;
let nextExternalReferenceRequestId = 0;
let externalReferenceRequest = null;

async function getExternalReferenceEntries(keys) {
  const entries = new Map();
  for (let processed = 0; processed < keys.length;) {
    const rest = keys.slice(processed);
    const { consumed, entries: batch } = await new Promise((resolve, reject) => {
      if (externalReferenceRequest) throw new Error('A Markdown reference lookup is already active');
      const id = ++nextExternalReferenceRequestId;
      externalReferenceRequest = { id, keys: rest, resolve, reject };
      self.postMessage({ type: 'stream-reference-request', id, keys: rest });
    });
    for (const [key, value] of batch) entries.set(key, value);
    processed += consumed;
  }
  return entries;
}

function finishExternalReferenceRequest({ id, result, error }) {
  const request = externalReferenceRequest;
  if (!request || (id !== undefined && id !== request.id)) return;
  externalReferenceRequest = null;
  if (error) { request.reject(new Error(error)); return; }
  if (!validReferenceLookupResult(request.keys, result)) {
    request.reject(new Error('The Markdown reference response is invalid'));
    return;
  }
  request.resolve(result);
}
const coreRule = name => parser.core.ruler.__rules__.find(rule => rule.name === name).fn;
const normalizeMarkdown = coreRule('normalize');
const parseMarkdownBlocks = coreRule('block');

async function openSemanticStorage(state) {
  if (state.semanticStorage) return state.semanticStorage;
  const locked = referenceStorageName.startsWith('markdown-vision-references-locked-');
  const locks = locked ? self.navigator?.locks : null;
  if (locked && !locks) throw new Error('Markdown semantic storage needs its generation lock');
  const storage = await MarkdownReferenceStorage.create(self.indexedDB, referenceStorageName, locks);
  if (state !== streamState) { await storage.dispose(); return null; }
  state.semanticStorage = storage;
  return storage;
}

async function allocateStreamHeadings(state, headings, usedIds, nextSuffix) {
  if (!state.headingStorage) {
    for (const { base, shortId } of headings) {
      state.residentHeadingBytes += 128 + 2 * (base.length + (shortId?.length || 0));
    }
    if (state.residentHeadingBytes <= state.semanticCacheBytes) {
      allocateResidentHeadings(headings, usedIds, nextSuffix);
      return;
    }
    const storage = await openSemanticStorage(state);
    if (!storage) return;
    await storage.seedHeadingIds(usedIds, nextSuffix);
    if (state !== streamState) return;
    state.headingStorage = storage;
    usedIds.clear();
    nextSuffix.clear();
  }
  const assignments = await state.headingStorage.allocateHeadingIds(headings);
  if (state !== streamState) return;
  if (assignments.length !== headings.length) throw new Error('The Markdown heading index returned an incomplete page');
  for (let index = 0; index < headings.length; index += 1) {
    setHeadingId(headings[index].token, assignments[index].id, assignments[index].section);
  }
}

async function saveHeadingAliases(state, aliases) {
  const entries = Object.entries(aliases);
  if (!entries.length) return;
  if (!state.aliasStorage) {
    const resident = state.env.anchorAliases;
    for (const [label, id] of entries) {
      const previous = resident[label];
      state.residentAliasBytes += previous === undefined ? 128 + 2 * (label.length + id.length)
        : 2 * (id.length - previous.length);
    }
    if (state.residentAliasBytes <= state.semanticCacheBytes) {
      Object.assign(resident, aliases);
      return;
    }
    const storage = await openSemanticStorage(state);
    if (!storage) return;
    state.aliasStorage = storage;
    state.env.anchorAliases = Object.create(null);
    await storage.writeHeadingAliases(state.aliasPass, Object.entries(resident));
    if (state !== streamState) return;
  }
  await state.aliasStorage.writeHeadingAliases(state.aliasPass, entries);
}

function footnoteLabelsInSource(source) {
  const labels = new Set();
  for (const match of source.matchAll(/\[\^([^\] \n]+)\]/g)) labels.add(':' + match[1]);
  return labels;
}

async function knownFootnoteLabels(state, source, labels = null) {
  if (!state.footnoteLabelStorage) return null;
  labels ??= footnoteLabelsInSource(source);
  return labels.size ? state.footnoteLabelStorage.readFootnoteLabels(labels) : null;
}

function pagedFootnoteList(count, items) {
  const list = Object.assign(Object.create(null), Object.fromEntries(items), { length: count });
  return new Proxy(list, {
    set(target, key, value) {
      target[key] = value;
      // markdown-it allocates the next ordinal with list[list.length].
      if (key !== 'length' && Number(key) >= target.length) target.length = Number(key) + 1;
      return true;
    },
  });
}

async function pageFootnoteEnvironment(state, source, { definitions = null, retainIds = false } = {}) {
  const storage = retainIds ? state.footnoteOrderStorage : null;
  const labels = storage ? footnoteLabelsInSource(source) : null;
  const known = await knownFootnoteLabels(state, source, labels);
  const items = storage && labels.size ? await storage.readFootnoteOccurrences({ labels }) : new Map();
  const assigned = new Map([...items.values()].map(item => [':' + item.label, item.id]));
  const committed = state.env.footnotes?.refs || Object.create(null);
  const refs = new Proxy(Object.create(null), {
    get(local, label) {
      if (assigned.has(label)) return assigned.get(label);
      if (retainIds && committed[label] >= 0) return committed[label];
      if (Object.hasOwn(local, label)) return local[label];
      return known?.has(label) || Object.hasOwn(committed, label) ? -1 : undefined;
    },
    set(local, label, value) {
      if (value === -1) definitions?.add(label);
      if (storage && value >= 0) assigned.set(label, value);
      else if (retainIds && value >= 0) committed[label] = value;
      else local[label] = value;
      return true;
    },
  });
  const list = storage ? pagedFootnoteList(state.footnoteOrderCount, items)
    : retainIds ? state.env.footnotes.list : [];
  return { refs, list };
}

async function saveFootnoteLabels(state, definitions) {
  if (!definitions.size) return;
  if (!state.footnoteLabelStorage) {
    const resident = state.env.footnotes.refs;
    for (const label of definitions) {
      if (!Object.hasOwn(resident, label)) state.residentFootnoteLabelBytes += 96 + 2 * label.length;
    }
    if (state.residentFootnoteLabelBytes <= state.semanticCacheBytes) {
      for (const label of definitions) resident[label] = -1;
      return;
    }
    const storage = await openSemanticStorage(state);
    if (!storage) return;
    state.footnoteLabelStorage = storage;
    state.env.footnotes.refs = Object.create(null);
    await storage.writeFootnoteLabels(Object.keys(resident));
    if (state !== streamState) return;
  }
  await state.footnoteLabelStorage.writeFootnoteLabels(definitions);
}

async function saveFootnoteBodies(state) {
  const bodies = state.pendingFootnoteBodies;
  if (!bodies?.size) return;
  if (!state.footnoteBodyStorage) {
    for (const [label, body] of bodies) {
      state.residentFootnoteBodyBytes += 128 + 2 * (label.length + (body.html?.length || 0));
    }
    if (!state.footnoteLabelStorage && state.residentFootnoteBodyBytes <= state.semanticCacheBytes) {
      for (const [label, body] of bodies) state.footnoteDefinitions.set(label, body);
      bodies.clear();
      return;
    }
    const storage = await openSemanticStorage(state);
    if (!storage) return;
    state.footnoteBodyStorage = storage;
    await storage.writeFootnoteBodies(state.footnoteDefinitions);
    if (state !== streamState) return;
    state.footnoteDefinitions.clear();
  }
  await state.footnoteBodyStorage.writeFootnoteBodies(bodies);
  bodies.clear();
}

async function saveFootnoteOrder(state, list) {
  if (!state.pendingFootnoteBodies || state.options.contextOnly || !list) return;
  if (state.footnoteOrderStorage) {
    const items = Object.keys(list).filter(key => key !== 'length').map(key => [Number(key), list[key]]);
    if (items.length) await state.footnoteOrderStorage.writeFootnoteOccurrences(items);
    state.footnoteOrderCount = list.length;
    return;
  }
  const previousCount = state.footnoteOrderCount;
  if (list.length === previousCount) return;
  for (let id = previousCount; id < list.length; id += 1) {
    state.residentFootnoteOrderBytes += 128 + 2 * (list[id].label?.length || 0);
  }
  state.footnoteOrderCount = list.length;
  if (state.residentFootnoteOrderBytes <= state.semanticCacheBytes) return;
  const storage = await openSemanticStorage(state);
  if (!storage) return;
  await storage.writeFootnoteOccurrences(list.entries());
  if (state !== streamState) return;
  state.footnoteOrderStorage = storage;
  state.env.footnotes.list = [];
  if (state.footnoteLabelStorage) state.env.footnotes.refs = Object.create(null);
  else {
    state.env.footnotes.refs = Object.fromEntries(
      Object.keys(state.env.footnotes.refs).map(label => [label, -1]));
  }
}

async function saveReferenceDefinitions(state, pageDefinitions) {
  const pending = Object.entries(pageDefinitions);
  if (!pending.length) return;
  state.hasLocalReference ||= pending.some(([, definition]) => /^#[\w-]+$/.test(definition.href));
  if (!state.referenceStorage) {
    for (const [label, definition] of pending) {
      state.residentReferenceBytes += 128 + 2 * (label.length + definition.href.length + definition.title.length);
    }
    if (state.residentReferenceBytes <= state.semanticCacheBytes) {
      Object.assign(state.env.references, pageDefinitions);
      return;
    }
    const storage = await openSemanticStorage(state);
    if (!storage) return;
    state.referenceStorage = storage;
    const resident = state.env.references;
    state.env.references = Object.create(null);
    let batch = [];
    for (const label in resident) {
      batch.push([label, resident[label]]);
      if (batch.length === REFERENCE_STORAGE_WRITE_ENTRIES) {
        await storage.addFirst(batch);
        batch = [];
      }
    }
    if (batch.length) await storage.addFirst(batch);
  }
  for (let cursor = 0; cursor < pending.length; cursor += REFERENCE_STORAGE_WRITE_ENTRIES) {
    await state.referenceStorage.addFirst(pending.slice(cursor, cursor + REFERENCE_STORAGE_WRITE_ENTRIES));
  }
}

async function loadPageReferences(state, source, current = () => streamState === state) {
  const values = Object.create(null);
  if (!source.includes('[')) return values;
  const knownNotes = await knownFootnoteLabels(state, source);
  if (!current()) return values;
  // Block parsing discovers the actual inline inputs, so definition-only
  // pages are never read back from the index. Resolve exact normalized keys
  // by observing the parser's own lookups, including nested inline parsing.
  const localFootnotes = Object.create(null);
  const blockState = new parser.core.State(source, parser, {
    references: Object.create(null), footnotes: { refs: localFootnotes },
  });
  normalizeMarkdown(blockState);
  parseMarkdownBlocks(blockState);
  const inlines = blockState.tokens.filter(token => token.type === 'inline' && token.content.includes('['));
  if (!inlines.length) return values;
  const lookedUp = new Set();
  for (;;) {
    const missing = new Set();
    const refs = new Proxy(Object.create(null), {
      get(target, key) {
        if (Object.hasOwn(target, key)) return target[key];
        return Object.hasOwn(localFootnotes, key) || knownNotes?.has(key) || Object.hasOwn(state.env.footnotes?.refs || {}, key)
          ? -1 : undefined;
      },
    });
    const provisional = new Proxy(Object.create(null), {
      get(target, key) {
        if (Object.hasOwn(target, key)) return target[key];
        if (Object.hasOwn(values, key)) return values[key];
        if (typeof key === 'string' && !lookedUp.has(key)) missing.add(key);
        return undefined;
      },
    });
    const env = { references: provisional, footnotes: { refs, list: [] } };
    for (const token of inlines) parser.inline.parse(token.content, parser, env, []);
    if (!missing.size) return values;
    const keys = [...missing];
    for (let cursor = 0; cursor < keys.length;) {
      let end = cursor;
      let chars = 0;
      while (end < keys.length && end - cursor < REFERENCE_LOOKUP_KEYS
          && chars + keys[end].length <= MAX_CARRY_CHARS) chars += keys[end++].length;
      const requested = keys.slice(cursor, end);
      if (!validReferenceLookupKeys(requested)) throw new Error('A Markdown reference lookup key is invalid');
      const entries = await state.referenceStorage.get(requested);
      if (!current()) return values;
      for (const label of requested) lookedUp.add(label);
      for (const [label, definition] of entries) {
        if (definition) values[label] = definition;
      }
      cursor = end;
    }
  }
}
let nextRenderRecordId = 0;

function emitRenderRecord(state, record) {
  if (!state.options.acknowledgeRenderRecords) {
    self.postMessage(record);
    return;
  }
  if (state.pendingRenderRecord) throw new Error('The previous Markdown render record is still in use');
  const renderRecordId = ++nextRenderRecordId;
  return new Promise(resolve => {
    state.pendingRenderRecord = { id: renderRecordId, resolve };
    self.postMessage({ ...record, renderRecordId });
  });
}

function acknowledgeRenderRecord(state, id) {
  const pending = state?.pendingRenderRecord;
  if (!pending || pending.id !== id) return;
  state.pendingRenderRecord = null;
  pending.resolve();
}

function releaseRenderRecord(state) {
  if (state?.pendingRenderRecord) acknowledgeRenderRecord(state, state.pendingRenderRecord.id);
}
let pageReconstructionContext = null;
let activeStreamPageSource = null;
const footnoteDefinitionRule = parser.block.ruler.__rules__.find((rule) => rule.name === 'footnote_def');
if (!footnoteDefinitionRule) throw new Error('Markdown footnote definition rule is unavailable');
const parseFootnoteDefinition = footnoteDefinitionRule.fn;
const footnoteDefinitionAlternates = [...footnoteDefinitionRule.alt];
parser.block.ruler.at('footnote_def', (state, startLine, endLine, silent) => {
  const firstToken = state.tokens.length;
  const matched = parseFootnoteDefinition(state, startLine, endLine, silent);
  if (matched && !silent) {
    const span = [startLine, state.line];
    if (state.tokens[firstToken]?.type === 'footnote_reference_open') state.tokens[firstToken].map = span;
    if (Array.isArray(activeStreamPageSource?.footnoteMaps)
        && state.src.length === activeStreamPageSource.source.length) {
      activeStreamPageSource.footnoteMaps.push(span);
    }
  }
  return matched;
}, { alt: footnoteDefinitionAlternates });
// markdown-it removes reference tokens before returning its final token list.
// Capture their parser-proven spans before that core rule runs.
parser.core.ruler.before('strip_references', 'markdown_vision_reference_spans', (state) => {
  if (!Array.isArray(activeStreamPageSource?.referenceMaps)
      || state.src.length !== activeStreamPageSource.source.length) return;
  for (const token of state.tokens) {
    if (token.type === 'reference_definition' && Array.isArray(token.map)) {
      activeStreamPageSource.referenceMaps.push(token.map.slice());
    }
  }
});
let activeFootnoteReparse = null;
let nextFootnoteSourceRequestId = 1;
const pendingFootnoteSourceRequests = new Map();
const FOOTNOTE_SOURCE_BATCH_MAX_ITEMS = 16;
const FOOTNOTE_SOURCE_BATCH_MAX_CHARS = 256 * 1024;

const streamFootnoteList = Symbol('streamFootnoteList');
const streamFootnoteDefinitions = Symbol('streamFootnoteDefinitions');
parser.core.ruler.before('footnote_tail', 'markdown_vision_stream_footnote_capture', (state) => {
  if (activeFootnoteReparse) {
    const definitions = [];
    const definitionStack = [];
    for (const token of state.tokens) {
      if (token.type === 'footnote_reference_open') {
        const definition = { label: token.meta.label, tokens: [] };
        definitions.push(definition);
        definitionStack.push(definition);
      } else if (token.type === 'footnote_reference_close') {
        definitionStack.pop();
      } else if (definitionStack.length) {
        definitionStack.at(-1).tokens.push(token);
      }
    }
    const requestedLabels = activeFootnoteReparse.labels || new Set([activeFootnoteReparse.label]);
    for (const definition of definitions) {
      if (!requestedLabels.has(definition.label)) continue;
      const body = definition.tokens;
      activeFootnoteReparse.results.set(definition.label, {
        html: parser.renderer.render(body, parser.options, state.env),
        endsParagraph: body.at(-1)?.type === 'paragraph_close',
      });
    }
    if (state.env.footnotes?.list) {
      state[streamFootnoteList] = state.env.footnotes.list;
      delete state.env.footnotes.list;
    }
    state[streamFootnoteDefinitions] = [];
    return;
  }
  if (streamState?.mode !== 'render') return;
  const definitions = [];
  const definitionStack = [];
  for (const token of state.tokens) {
    if (token.type === 'footnote_reference_open') {
      const definition = { label: token.meta.label, tokens: [] };
      definitions.push(definition);
      definitionStack.push(definition);
    } else if (token.type === 'footnote_reference_close') {
      definitionStack.pop();
    } else if (definitionStack.length) {
      definitionStack.at(-1).tokens.push(token);
    }
  }
  // Let the plugin strip definition tokens without building a footer for
  // every note and backlink seen so far. The stream emits that footer at EOF.
  if (state.env.footnotes?.list) {
    state[streamFootnoteList] = state.env.footnotes.list;
    delete state.env.footnotes.list;
  }
  state[streamFootnoteDefinitions] = definitions;
});

parser.core.ruler.after('footnote_tail', 'markdown_vision_stream_footnote_restore', (state) => {
  if (state[streamFootnoteList]) state.env.footnotes.list = state[streamFootnoteList];
  if (activeFootnoteReparse) return;
  if (streamState?.mode !== 'render') return;

  // Convert page-local footnote token trees to renderer HTML now, then drop
  // the tokens instead of retaining every note body until document EOF.
  for (const definition of state[streamFootnoteDefinitions] || []) {
    if (streamState.options?.contextOnly === true) {
      definition.tokens = null;
      continue;
    }
    const body = definition.tokens;
    const sourceInfo = activeStreamPageSource && sourceRangeForTokens(body, activeStreamPageSource);
    const sourceText = sourceInfo
      ? activeStreamPageSource.source.slice(sourceInfo.sourceStart - activeStreamPageSource.sourceStart,
        sourceInfo.sourceEnd - activeStreamPageSource.sourceStart)
      : '';
    const bodySource = sourceText.replace(/^[ \t]{0,3}(?:(?:>[ \t]?)+)?(?:[-+*]|\d+[.)])?[ \t]*\[\^[^\]\n]+\]:[ \t]*/, '');
    const openerLine = sourceText.split('\n', 1)[0].replace(/^[ \t]{0,3}(?:>[ \t]?)+/, '');
    const requiresEagerHtml = /(?:\[\^[^\]\n]+\]|\^\[)/.test(bodySource)
      || /^[ \t]{4,}/.test(openerLine);
    const bodies = streamState.pendingFootnoteBodies || streamState.footnoteDefinitions;
    const sourceBacked = sourceInfo && !requiresEagerHtml
      && sourceInfo.sourceEnd - sourceInfo.sourceStart <= FOOTNOTE_SOURCE_BATCH_MAX_CHARS;
    bodies.set(`:${definition.label}`, sourceBacked
      ? { ...sourceInfo, endsParagraph: body.at(-1)?.type === 'paragraph_close' }
      : { html: parser.renderer.render(body, parser.options, state.env),
        endsParagraph: body.at(-1)?.type === 'paragraph_close' });
    definition.tokens = null;
  }
  const footnoteList = state.env.footnotes?.list || [];
  for (let index = streamState.footnoteProcessedCount || 0; index < footnoteList.length; index += 1) {
    const item = footnoteList[index];
    if (!item?.tokens) continue;
    if (streamState.options?.contextOnly !== true) {
      const html = `<p>${parser.renderer.renderInline(item.tokens, parser.options, state.env)}</p>\n`;
      if (streamState.pendingFootnoteBodies) {
        item.inline = true;
        streamState.pendingFootnoteBodies.set('#' + index, { html });
      } else item.html = html;
    }
    item.tokens = null;
    item.content = '';
  }
  streamState.footnoteProcessedCount = footnoteList.length;
});

function sourceRangeForTokens(body, page) {
  let startLine = Infinity;
  let endLine = -Infinity;
  for (const token of body) {
    if (!Array.isArray(token.map) || token.map.length < 2
        || !Number.isInteger(token.map[0]) || !Number.isInteger(token.map[1])) continue;
    startLine = Math.min(startLine, token.map[0]);
    endLine = Math.max(endLine, token.map[1]);
  }
  if (!Number.isFinite(startLine) || endLine <= startLine
      || startLine < 0 || endLine >= page.lineOffsets.length) return null;
  const localStart = page.lineOffsets[startLine];
  const localEnd = endLine < page.lines.length ? page.lineOffsets[endLine] : page.source.length;
  if (!Number.isSafeInteger(localStart) || !Number.isSafeInteger(localEnd)
      || localEnd <= localStart || localEnd > page.source.length) return null;
  return {
    sourceStart: page.sourceStart + localStart,
    sourceEnd: page.sourceStart + localEnd,
  };
}

function requestFootnoteSources(state, records, purpose = 'footnote') {
  const ranges = records.map((record) => ({ sourceStart: record.sourceStart, sourceEnd: record.sourceEnd }));
  const totalChars = ranges.reduce((sum, range) => {
    const length = range.sourceEnd - range.sourceStart;
    if (!Number.isSafeInteger(range.sourceStart) || !Number.isSafeInteger(range.sourceEnd)
        || range.sourceStart < 0 || range.sourceEnd <= range.sourceStart
        || range.sourceEnd > state.sourceLength || length > FOOTNOTE_SOURCE_BATCH_MAX_CHARS) {
      throw new RangeError('A footnote source range is outside the bounded read size');
    }
    return sum + length;
  }, 0);
  if (ranges.length < 1 || ranges.length > FOOTNOTE_SOURCE_BATCH_MAX_ITEMS
      || !Number.isSafeInteger(totalChars) || totalChars > FOOTNOTE_SOURCE_BATCH_MAX_CHARS) {
    return Promise.reject(new RangeError('A footnote source batch exceeds the bounded read size'));
  }
  const id = nextFootnoteSourceRequestId++;
  return new Promise((resolve, reject) => {
    pendingFootnoteSourceRequests.set(id, { resolve, reject, stream: state, ranges });
    self.postMessage({ type: 'stream-footnote-source-request', id, ranges, totalChars, purpose });
  });
}

function nextFootnoteSourceBatch(state, entries, startIndex, bodies = state.footnoteDefinitions) {
  const records = [];
  let totalChars = 0;
  let endIndex = startIndex;
  while (endIndex < entries.length && endIndex - startIndex < FOOTNOTE_SOURCE_BATCH_MAX_ITEMS) {
    const item = entries[endIndex];
    const body = typeof item?.label === 'string' ? bodies.get(`:${item.label}`) : null;
    const length = Number.isSafeInteger(body?.sourceStart) && Number.isSafeInteger(body?.sourceEnd)
      ? body.sourceEnd - body.sourceStart : 0;
    if (length > 0) {
      if (length > FOOTNOTE_SOURCE_BATCH_MAX_CHARS) {
        throw new RangeError('A single footnote source range exceeds the bounded read size');
      }
      if (records.length && totalChars + length > FOOTNOTE_SOURCE_BATCH_MAX_CHARS) break;
      records.push({ index: endIndex, label: item.label, ...body });
      totalChars += length;
    }
    endIndex += 1;
  }
  if (endIndex === startIndex) endIndex += 1;
  return { records, endIndex, totalChars };
}

async function renderFootnoteDefinitionSources(records, state) {
  if (!records.length) return new Map();
  const source = records.map(record => record.source).join('\n');
  const references = state.referenceStorage ? await loadPageReferences(state, source) : state.env.references;
  const footnotes = await pageFootnoteEnvironment(state, source);
  if (streamState !== state) return new Map();
  const labels = new Set(records.map((record) => record.label));
  const active = { labels, results: new Map() };
  const previous = activeFootnoteReparse;
  activeFootnoteReparse = active;
  const env = {
    references: referenceOverlay(references || {}),
    footnotes,
  };
  try {
    // One bounded parser invocation per <=16-note source batch avoids paying
    // the full Markdown-it setup cost once per definition. A blank line keeps
    // otherwise independent top-level/quote/list definitions separated.
    parser.parse(source, env);
  } finally {
    activeFootnoteReparse = previous;
  }
  if (active.results.size !== labels.size) {
    throw new Error('One or more streamed footnote sources could not be reparsed');
  }
  return active.results;
}

function cloneContextRecord(record) {
  const copy = {};
  for (const key of Object.keys(record || {})) copy[key] = record[key];
  return copy;
}

function collectAnchorAliases(tokens, aliases) {
  for (const token of tokens) {
    if (token.type !== 'inline') continue;
    const children = token.children || [];
    for (let index = 0; index < children.length - 2; index += 1) {
      const link = children[index];
      const label = children[index + 1];
      const href = link.type === 'link_open' && link.attrGet('href');
      if (href && /^#[\w-]+$/.test(href) && label.type === 'text' && children[index + 2].type === 'link_close') {
        aliases[label.content.toLowerCase()] = href.slice(1);
      }
    }
  }
}

async function* renderStreamFootnotes(state) {
  const footnotes = state.env.footnotes;
  const count = state.footnoteOrderStorage ? state.footnoteOrderCount : footnotes?.list?.length;
  if (!count) return;
  const progress = (id, fraction) => Math.min(0.999, (id + fraction) / count);
  const callRule = (name, token) => parser.renderer.rules[name](
    token ? [token] : [], 0, parser.options, state.env, parser.renderer,
  );
  yield { type: 'stream-footer-start', progress: 0 };
  let entryIndex = 0;
  while (entryIndex < count) {
    const endIndex = Math.min(count, entryIndex + FOOTNOTE_SOURCE_BATCH_MAX_ITEMS);
    let entries = footnotes.list;
    if (state.footnoteOrderStorage) {
      const items = await state.footnoteOrderStorage.readFootnoteOccurrences({ start: entryIndex, end: endIndex });
      if (items.size !== endIndex - entryIndex) throw new Error('The streamed footnote order was incomplete');
      entries = Object.assign(Object.fromEntries(items), { length: endIndex });
    }
    if (streamState !== state) return;
    let labels = null;
    if (state.footnoteBodyStorage) {
      labels = [];
      for (let id = entryIndex; id < endIndex; id += 1) {
        if (entries[id]) labels.push(footnoteBodyKey(entries[id], id));
      }
    }
    const bodies = labels ? await state.footnoteBodyStorage.readFootnoteBodies(labels) : state.footnoteDefinitions;
    if (streamState !== state) return;
    const batch = nextFootnoteSourceBatch(state, entries, entryIndex, bodies);
    const sourceTexts = batch.records.length ? await requestFootnoteSources(state, batch.records) : [];
    const reparseRecords = batch.records.map((record, index) => ({
      ...record,
      source: sourceTexts[index],
    }));
    if (reparseRecords.some((record) => typeof record.source !== 'string'
        || record.source.length !== record.sourceEnd - record.sourceStart)) {
      throw new Error('The streamed footnote source range was incomplete');
    }
    const parsedByLabel = reparseRecords.length
      ? await renderFootnoteDefinitionSources(reparseRecords, state) : new Map();
    for (let id = entryIndex; id < batch.endIndex; id += 1) {
      const item = entries[id];
      if (!item) continue;
      const label = item.label;
      const inlineNote = item.inline === true || typeof item.html === 'string';
      const bodyKey = footnoteBodyKey(item, id);
      let body = inlineNote ? item.html ?? bodies.get(bodyKey)?.html : bodies.get(bodyKey);
      if (item.inline && typeof body !== 'string') throw new Error('The streamed inline footnote body was unavailable');
      if (!inlineNote && body && typeof body.html !== 'string'
          && Number.isSafeInteger(body.sourceStart) && Number.isSafeInteger(body.sourceEnd)) {
        body = parsedByLabel.get(label);
        if (!body) throw new Error('The streamed footnote source range was incomplete');
      }
      parsedByLabel.delete(label);
      const anchorCount = Math.max(1, item.count || 0);
      const inParagraph = inlineNote || body?.endsParagraph === true;
      let html = callRule('footnote_open', { meta: { id, label } });
      if (inlineNote) {
        html += body;
      } else if (body?.html) {
        html += inParagraph ? body.html.replace(/<\/p>\s*$/, '') : body.html;
      }
      html += callRule('footnote_close', { meta: { id, label } });

      // Drop the serialized body after creating the one item message. Its DOM
      // consumer becomes the source of truth while backlink batches are sent.
      item.html = null;
      item.content = '';
      entries[id] = null;
      bodies.delete(bodyKey);
      body = null;

      yield { type: 'stream-footnote-item', html, inParagraph, progress: progress(id, 0.5) };
      for (let start = 0; start < anchorCount; start += 128) {
        let backlinks = '';
        const end = Math.min(anchorCount, start + 128);
        for (let subId = start; subId < end; subId += 1) {
          backlinks += callRule('footnote_anchor', { meta: { id, subId, label } });
        }
        yield { type: 'stream-footnote-backlinks', html: backlinks, inParagraph,
          progress: progress(id, 0.5 + 0.5 * end / anchorCount) };
      }
    }
    entryIndex = batch.endIndex;
  }
}

function footnoteBodyKey(item, id) {
  return item.inline === true || typeof item.html === 'string' ? '#' + id : ':' + item.label;
}

function sendNextStreamFooter() {
  const state = streamState;
  if (!state?.footer) throw new Error('The Markdown footnote stream has not started');
  void state.footer.next().then(async (next) => {
    if (streamState !== state) return;
    if (!next.done) {
      self.postMessage(next.value);
      return;
    }
    const referenceGeneration = await completeReferenceGeneration(state);
    if (streamState !== state) return;
    await emitRenderRecord(state, { type: 'stream-footer-end', progress: 1 });
    if (streamState !== state) return;
    self.postMessage({ type: 'stream-done', pages: state.pageIndex, referenceGeneration });
    streamState = null;
    collectedStreamContext = null;
  }).catch((error) => {
    if (streamState !== state) return;
    rejectPendingFootnoteSourceRequests(state, error);
    void state.semanticStorage?.dispose().catch(() => {});
    streamState = null;
    collectedStreamContext = null;
    self.postMessage({ type: 'error', message: String(error?.message || error), ...(error?.code ? { code: error.code } : {}) });
  });
}

async function completeReferenceGeneration(state) {
  if (!state.semanticStorage) return null;
  if (state.referenceStorage !== state.semanticStorage || !state.options.retainReferenceGeneration) {
    await state.semanticStorage.dispose();
    return null;
  }
  await state.footnoteBodyStorage?.clearFootnoteBodies();
  await state.footnoteOrderStorage?.clearFootnoteOccurrences();
  if (streamState !== state) return null;
  retainedReferenceGeneration = {
    referenceStorage: state.referenceStorage,
    footnoteLabelStorage: state.footnoteLabelStorage,
    env: { footnotes: { refs: state.env.footnotes?.refs } },
  };
  return { storageName: referenceStorageName,
    semanticContextJson: state.aliasStorage || state.footnoteLabelStorage
      ? null : boundedSemanticContextJson({ ...state.env, references: {} }) };
}

async function queryRetainedReferences({ id, source }) {
  const generation = retainedReferenceGeneration;
  if (!generation || streamState || !Number.isSafeInteger(id)
      || typeof source !== 'string' || source.length > MAX_CARRY_CHARS) {
    throw new Error('The requested Markdown reference generation is unavailable');
  }
  const references = await loadPageReferences(generation, source, () => retainedReferenceGeneration === generation);
  if (retainedReferenceGeneration === generation) {
    self.postMessage({ type: 'reference-query-result', id, references });
  }
}

function rejectPendingFootnoteSourceRequests(state, error) {
  for (const [id, pending] of pendingFootnoteSourceRequests) {
    if (pending.stream !== state) continue;
    pendingFootnoteSourceRequests.delete(id);
    pending.reject(error);
  }
}

// An oversized top-level paragraph can be scanned with source offsets
// instead of keeping the open inline span's text in memory. Admit only
// syntax this resolver can prove. Complex paragraphs keep the source view.
class BacktickRuns {
  constructor(visit, width = 0) {
    this.visit = visit;
    this.width = width;
  }

  finishRun() {
    if (!this.width) return;
    this.visit(this.width, this.start);
    this.width = 0;
  }

  append(text, offset) {
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (char === '`') {
        if (this.width === 0) this.start = offset + i;
        this.width += 1;
      } else {
        this.finishRun();
      }
    }
  }
}

// N distinct run widths consume at least N*(N+1)/2 source units.
const MAX_BACKTICK_WIDTHS_IN_GIB = Math.floor((Math.sqrt(1 + 8 * 2 ** 30) - 1) / 2);

class BacktickEndPositions {
  constructor(state, start) {
    this.state = state;
    this.start = start;
    this.last = new Map();
    this.storage = null;
    this.scratchStorage = null;
    this.needsReplay = false;
    this.replayWindowOnly = false;
    this.runs = new BacktickRuns((width, position) => this.last.set(width, position));
  }

  async append(text, offset, done) {
    this.end = offset + text.length;
    if (this.needsReplay) return;
    this.runs.append(text, offset);
    if (done) this.runs.finishRun();
    const canSpill = referenceStorageName && self.indexedDB;
    const residentWidths = canSpill ? 1024 : MAX_BACKTICK_WIDTHS_IN_GIB;
    if (this.last.size <= residentWidths && !(done && this.storage)) return;
    try {
      if (!this.storage && canSpill) {
        this.storage = await openSemanticStorage(this.state);
        this.scratchStorage = this.storage;
      }
      if (this.storage) await this.storage.writeBacktickPositions(this.last);
      else this.needsReplay = true;
    } catch (error) {
      if (streamState !== this.state) throw error;
      this.storage = null;
      this.needsReplay = true;
    }
    this.last.clear();
  }

  async load(widths) {
    if (!this.storage && !this.needsReplay) return;
    if (this.storage) {
      try {
        this.last = widths.size ? await this.storage.get(widths, 'backtick-positions') : new Map();
        return;
      } catch (error) {
        if (streamState !== this.state) throw error;
        this.storage = null;
        this.needsReplay = true;
      }
    }
    this.last.clear();
    if (!widths.size) return;
    let allWidths = this.replayWindowOnly ? null : new Map();
    const runs = new BacktickRuns((width, pos) => {
      if (widths.has(width)) this.last.set(width, pos);
      if (allWidths) {
        allWidths.set(width, pos);
        if (allWidths.size > MAX_BACKTICK_WIDTHS_IN_GIB) {
          allWidths = null;
          this.replayWindowOnly = true;
        }
      }
    });
    for await (const part of readReplayWindows(this.state, this.start, this.end)) {
      runs.append(part.text, part.start);
    }
    runs.finishRun();
    if (allWidths && streamState === this.state) {
      this.last = allWidths;
      this.needsReplay = false;
    }
  }

  async prepare(parser, text, start) {
    if (!this.storage && !this.needsReplay) return;
    const widths = new Set();
    const runs = new BacktickRuns(width => widths.add(width),
      parser.phase === 'open' && parser.marker === '`' ? parser.width : 0);
    runs.append(text, start);
    runs.finishRun();
    await this.load(widths);
  }

  isLast(width, start) {
    return this.last.get(width) === start;
  }
}

class LongInlineParagraph {
  constructor(start, continuation, backticks = null, onSpan = null) {
    this.start = start;
    this.textStart = start;
    this.textEnd = start;
    this.phase = 'text';
    this.cachedSpans = [];
    this.onSpan = onSpan;
    this.hasSpan = false;
    this.continuation = continuation;
    this.backticks = backticks;
  }

  recordSpan(span) {
    if (this.onSpan) this.onSpan(span);
    else if (this.cachedSpans) {
      if (this.cachedSpans.length < 2048) this.cachedSpans.push(span);
      else this.cachedSpans = null;
    }
  }

  closeSpan(nextChar) {
    const code = this.marker === '`';
    if (!code && (this.firstBody === ' ' || this.lastBody === ' '
        || nextChar && nextChar !== ' ' && nextChar !== '\n')) return false;
    const trim = code && this.hasNonSpace && this.firstBody === ' ' && this.lastBody === ' ' ? 1 : 0;
    if (this.open > this.textStart) this.recordSpan({ kind: 'text', start: this.textStart, end: this.open });
    this.recordSpan({ kind: code ? 'code' : this.width === 2 ? 'strong' : 'em',
      start: this.bodyStart + trim, end: this.close - trim,
      sourceStart: this.open, sourceEnd: this.close + this.width });
    this.hasSpan = true;
    this.textStart = this.close + this.width;
    this.textEnd = this.textStart;
    this.phase = 'text';
    return true;
  }

  append(text, offset) {
    for (let i = 0; i < text.length && this.phase !== 'invalid'; i += 1) {
      const char = text[i];
      const pos = offset + i;
      if (this.phase === 'text') {
        if (char === '`' || char === '*') {
          this.marker = char;
          this.open = pos;
          this.width = 1;
          this.hasNonSpace = false;
          this.phase = 'open';
        } else if (char === '\n' && (this.hasSpan || this.containerLeaf)) this.phase = 'trailing';
        // Characters past ASCII start no inline syntax (linkify needs an
        // ASCII '.', '@' or ':', which stay excluded), and markdown-it trims
        // only ASCII spaces, so Unicode whitespace is ordinary text here.
        else if (!(/[A-Za-z0-9 ]/.test(char) || char > '\x7f')
            || !this.continuation && pos === this.start && char === ' ') this.phase = 'invalid';
        else if (char !== ' ') this.textEnd = pos + 1;
      } else if (this.phase === 'open') {
        if (char === this.marker) this.width += 1;
        else if (this.marker === '`' && this.backticks?.isLast(this.width, this.open)) {
          this.textEnd = pos;
          this.phase = 'text';
          i -= 1;
        } else {
          this.bodyStart = pos;
          this.firstBody = char === '\n' ? ' ' : char;
          this.phase = this.marker === '*' && this.width > 2 ? 'invalid' : 'body';
          i -= 1;
        }
      } else if (this.phase === 'span-line-start') {
        // A line beginning with a letter at column zero continues this
        // top-level paragraph. Other starts may be blank, indented, or
        // introduce a new Markdown block, so leave them to the source view.
        this.phase = /[A-Za-z]/.test(char) ? 'body' : 'invalid';
        i -= 1;
      } else if (this.phase === 'body') {
        if (char === this.marker) {
          this.close = pos;
          this.run = 1;
          this.phase = 'close';
        } else if (char === '\n') {
          // In emphasis, trailing spaces can change a soft line break into
          // a hard break. Those lines need the more general parser.
          const canContinue = this.marker === '`' || this.lastBody !== ' ';
          this.lastBody = ' ';
          this.phase = canContinue ? 'span-line-start' : 'invalid';
        } else if (this.marker === '*' && !/[A-Za-z0-9 ]/.test(char) && !/[\p{L}\p{N}]/u.test(char)) {
          // Emphasis flanking treats Unicode punctuation, symbols (emoji)
          // and whitespace specially, so its body admits only letters,
          // digits and spaces. A lone surrogate half is not a letter.
          this.phase = 'invalid';
        }
        else {
          this.lastBody = char;
          this.hasNonSpace ||= char !== ' ';
        }
      } else if (this.phase === 'close') {
        if (char === this.marker) this.run += 1;
        else {
          if (this.run === this.width) {
            if (!this.closeSpan(char)) this.phase = 'invalid';
          } else if (this.marker === '`') {
            // The code span only ends at a maximal run of the opening width.
            // A different run is literal content, including across reads.
            this.lastBody = '`';
            this.hasNonSpace = true;
            this.phase = 'body';
          } else this.phase = 'invalid';
          i -= 1;
        }
      } else if (char !== '\n' && char !== ' ') this.phase = 'invalid';
    }
  }

  finish() {
    if (this.phase === 'close' && this.run === this.width) this.closeSpan('');
    if (this.phase === 'open' && this.marker === '`' && this.backticks?.isLast(this.width, this.open)) {
      this.textEnd = this.open + this.width;
      this.phase = 'text';
    }
    if ((this.phase !== 'text' && this.phase !== 'trailing') || !(this.hasSpan || this.containerLeaf)) return false;
    if (this.textEnd > this.textStart) this.recordSpan({ kind: 'text', start: this.textStart, end: this.textEnd });
    return true;
  }
}

async function* readReplayWindows(state, start, end) {
  const chunk = Math.min(32 * 1024, state.pages.pageChars - 1 || 1);
  while (start < end) {
    const requestedEnd = Math.min(end, start + chunk + 1);
    const [source] = await requestFootnoteSources(state, [{ sourceStart: start, sourceEnd: requestedEnd }], 'inline');
    if (streamState !== state) return;
    let length = Math.min(chunk, source.length);
    if (/[\uD800-\uDBFF]/.test(source[length - 1] || '') && /[\uDC00-\uDFFF]/.test(source[length] || '')) length += 1;
    yield { start, next: start + length, text: source.slice(0, length) };
    start += length;
  }
}

async function emitLongInlineParagraph(state, candidate, end, backticks, structure) {
  let valid = candidate.finish();
  if (!valid && candidate.marker === '`') await backticks.load(new Set([candidate.width]));
  if (!valid && candidate.marker === '`' && backticks.isLast(candidate.width, candidate.open)) {
    // The first speculative walk treated this run as an opener. With the
    // end positions available, a second walk can leave unmatched runs
    // literal and discover spans that follow them.
    const resolved = new LongInlineParagraph(candidate.start, candidate.continuation, backticks);
    for await (const { start, text } of readReplayWindows(state, candidate.start, end)) {
      await backticks.prepare(resolved, text, start);
      resolved.append(text, start);
      if (resolved.phase === 'invalid') break;
    }
    candidate = resolved;
    valid = candidate.finish();
  }
  // A full cache changes the cost of traversal only. Replay the verified
  // parser state from the pinned source and keep one descriptor batch live.
  async function* spanBatches() {
    if (candidate.cachedSpans) {
      yield candidate.cachedSpans;
      return;
    }
    let batch = [];
    const replay = new LongInlineParagraph(candidate.start, candidate.continuation,
      candidate.backticks, span => batch.push(span));
    for await (const { start, text } of readReplayWindows(state, candidate.start, end)) {
      if (candidate.backticks) await candidate.backticks.prepare(replay, text, start);
      replay.append(text, start);
      if (batch.length) { yield batch; batch = []; }
    }
    if (streamState !== state) return;
    if (!replay.finish()) throw new Error('Markdown inline replay diverged from its source revision');
    if (batch.length) yield batch;
  }
  const batches = spanBatches();
  let batch = [], spanIndex = 0, exhausted = false;
  for await (const { start, next, text } of readReplayWindows(state, structure?.start ?? candidate.start, end)) {
    if (streamState !== state) return;
    const progress = state.sourceLength ? next / state.sourceLength : 1;
    if (valid) {
      const segments = [];
      const contextRanges = [];
      let contextOverflow = false;
      while (!exhausted) {
        if (spanIndex === batch.length) {
          const result = await batches.next();
          if (streamState !== state) return;
          if (result.done) { exhausted = true; break; }
          batch = result.value;
          spanIndex = 0;
        }
        const { kind, start: from, end: to, sourceStart = from, sourceEnd = to } = batch[spanIndex];
        // Keep delimiters and trimmed padding protected even when they occupy
        // a different source window from the visible body.
        if (sourceStart >= next) break;
        if (kind === 'code' && sourceEnd > start) {
          if (contextRanges.length >= 2048) contextOverflow = true;
          else contextRanges.push({ start: Math.max(sourceStart, start), end: Math.min(sourceEnd, next), kind: 'inline-code' });
        }
        if (from < next && to > start) {
          const value = text.slice(Math.max(0, from - start), to - start);
          segments.push({ kind, start: Math.max(from, start), end: Math.min(to, next),
            text: kind === 'code' ? value.replace(/\n/g, ' ') : value });
        }
        if (sourceEnd > next) break;
        spanIndex += 1;
      }
      await emitRenderRecord(state, { type: 'stream-paragraph', paragraph: { text: segments.map(part => part.text).join(''),
        segments, first: start === (structure?.start ?? candidate.start), done: next === end,
        ...(structure ? { structure } : {}) }, sourceStart: start, sourceEnd: next,
        contextRanges: structure ? [...contextRanges, { start, end: next, kind: 'unknown' }] : contextRanges,
        contextOverflow, progress });
    } else {
      await emitRenderRecord(state, { type: 'stream-source-block',
        sourceBlock: { text, first: start === (structure?.start ?? candidate.start), done: next === end },
        sourceStart: start, sourceEnd: next, ...sourceBlockContext(text, start), progress });
    }
  }
}

async function streamPages(pages) {
  const state = streamState;
  for (const page of pages) {
    if (streamState !== state) return;
    if (page.code?.replay) {
      if (state.mode !== 'render') continue;
      for await (const { start, next, text } of readReplayWindows(state, page.code.sourceStart, page.code.sourceEnd)) {
        if (streamState !== state) return;
        const first = start === page.code.sourceStart;
        await streamPage({ start: first ? page.start : start, end: next,
          code: { info: page.code.info, first: first && page.code.first, done: false,
            sourceStart: start, sourceEnd: next, text } });
      }
    } else if (page.sourceBlock?.inlineCandidate && state.mode === 'render') {
      const structure = page.sourceBlock.structure;
      const { candidate, backticks } = state.longInline ||= {
        candidate: new LongInlineParagraph(structure?.bodyStart ?? page.start, page.sourceBlock.inlineContinuation),
        backticks: new BacktickEndPositions(state, page.start),
      };
      const skip = Math.min(page.sourceBlock.text.length, Math.max(0, candidate.start - page.start));
      candidate.containerLeaf = Boolean(structure);
      const body = page.sourceBlock.text.slice(skip);
      if (structure && (body.includes('\n') && !(page.sourceBlock.done && body.indexOf('\n') === body.length - 1))) {
        candidate.phase = 'invalid';
      }
      candidate.append(body, page.start + skip);
      await backticks.append(body, page.start + skip, page.sourceBlock.done);
      if (streamState !== state) return;
      if (page.sourceBlock.done) {
        state.longInline = null;
        await emitLongInlineParagraph(state, candidate, page.end, backticks, structure);
        if (streamState === state && backticks.scratchStorage) {
          // Every queried run width has been recorded in its own paragraph.
          // Stale scratch keys cannot supply its final position. Generation
          // disposal ultimately deletes the database if eager cleanup fails.
          await backticks.scratchStorage.clearBacktickPositions().catch(error => {
            console.warn('Could not reclaim Markdown delimiter scratch storage', error);
          });
        }
      }
    } else await streamPage(page);
  }
}

function parseContainerPage(page, env) {
  const prefix = page.container?.prefix || '';
  const tokens = parser.parse(prefix + page.source, env);
  if (prefix) {
    const end = tokens.findIndex(token => token.type === 'thead_close');
    if (tokens[0]?.type !== 'table_open' || end < 0) throw new Error('Invalid Markdown table continuation');
    tokens.splice(1, end);
    for (const token of tokens) {
      if (token.map) token.map = token.map.map(line => Math.max(0, line - 2));
    }
  }
  if (page.container?.ordinal !== undefined && !page.container.first && tokens[0]?.type === 'ordered_list_open') {
    tokens[0].attrSet('start', String(page.container.ordinal));
  }
  return tokens;
}

function pageContextRanges(page, tokens, lines, lineOffsets, pageSourceContext) {
  const contextRanges = [];
  const maxContextRangesPerPage = 2048;
  let contextOverflow = false;
  const addContextRange = (start, end, kind) => {
    if (end <= start) return true;
    if (contextRanges.length >= maxContextRangesPerPage) {
      contextOverflow = true;
      return false;
    }
    contextRanges.push({ start, end, kind });
    return true;
  };
  for (const map of pageSourceContext.referenceMaps) {
    const start = page.start + (lineOffsets[map[0]] ?? 0);
    const end = page.start + (lineOffsets[map[1]] ?? page.source.length);
    if (!addContextRange(start, end, 'reference-definition')) break;
  }
  for (const map of pageSourceContext.footnoteMaps) {
    const start = page.start + (lineOffsets[map[0]] ?? 0);
    const end = page.start + (lineOffsets[map[1]] ?? page.source.length);
    if (!addContextRange(start, end, 'footnote-definition')) break;
  }
  for (const token of tokens) {
    if (!token.map || !Number.isInteger(token.map[0]) || !Number.isInteger(token.map[1])) continue;
    if (token.type === 'inline' && token.content.includes('[')) {
      const start = page.start + (lineOffsets[token.map[0]] ?? 0);
      const end = page.start + (lineOffsets[token.map[1]] ?? page.source.length);
      if (!addContextRange(start, end, 'potential-reference-definition')) break;
    }
    if (token.type === 'html_block') {
      const start = page.start + (lineOffsets[token.map[0]] ?? 0);
      const end = page.start + (lineOffsets[token.map[1]] ?? page.source.length);
      if (!addContextRange(start, end, 'html-block-dependency')) break;
    }
    let kind = STREAM_CONTEXT_KINDS.get(token.type) || '';
    if (token.type === 'fence') {
      const openLineIndex = token.map[0];
      const openLine = lines[openLineIndex] || '';
      const opener = openLine.match(/^ {0,3}(`{3,}|~{3,})/);
      if (opener) {
        const openStart = page.start + (lineOffsets[openLineIndex] ?? 0);
        if (!addContextRange(openStart, openStart + openLine.length, 'fence-open')) break;
        const closeLineIndex = token.map[1] - 1;
        if (closeLineIndex > openLineIndex) {
          const closeLine = lines[closeLineIndex] || '';
          const closer = closeLine.match(/^ {0,3}(`+|~+)[ \t]*$/);
          if (closer && closer[1][0] === opener[1][0] && closer[1].length >= opener[1].length) {
            const closeStart = page.start + (lineOffsets[closeLineIndex] ?? page.source.length);
            if (!addContextRange(closeStart, closeStart + closeLine.length, 'fence-close')) break;
          }
        }
      }
    }
    if (!kind && token.type === 'inline' && Array.isArray(token.children)) {
      if (token.children.some((child) => child.type === 'code_inline')) kind = 'inline-code';
      else if (token.children.some((child) => child.type === 'html_inline')) kind = 'html';
      else if (token.children.some((child) => child.type === 'link_open'
          || child.type === 'link_close' || child.type === 'image' || child.type === 'footnote_ref')) kind = 'link';
    }
    if (!kind) continue;
    const start = page.start + (lineOffsets[token.map[0]] ?? 0);
    const end = page.start + (lineOffsets[token.map[1]] ?? page.source.length);
    if (!addContextRange(start, end, kind)) break;
  }
  for (let lineIndex = 0; lineIndex < lines.length && !contextOverflow; lineIndex += 1) {
    const line = lines[lineIndex];
    const lineStart = page.start + (lineOffsets[lineIndex] ?? 0);
    const lineEnd = lineStart + line.length;
    const footnotePrefix = line.match(/^[ \t]{0,3}(?:(?:>[ \t]?)+)?(?:[-+*]|\d+[.)])?[ \t]*\[\^([^\]\n]+)\]:[ \t]*/);
    if (footnotePrefix) {
      const prefixEnd = Math.min(lineEnd, lineStart + footnotePrefix[0].length);
      if (!addContextRange(lineStart, prefixEnd, 'footnote-prefix')
          || !addContextRange(prefixEnd, lineEnd, 'footnote-body')) break;
      const body = line.slice(footnotePrefix[0].length);
      const bodyKind = /`/.test(body) ? 'inline-code'
        : /<(?:\/?[A-Za-z]|!--)/i.test(body) ? 'html'
          : /[\[\]()!]/.test(body) ? 'link' : '';
      if (bodyKind && !addContextRange(prefixEnd, lineEnd, bodyKind)) break;
      // Indented continuations can contain nested paragraphs or block syntax.
      // Keep them blocked until the parser supplies exact body intervals.
      for (let continuation = lineIndex + 1; continuation < lines.length; continuation += 1) {
        const bodyLine = lines[continuation];
        if (!bodyLine.trim()) break;
        if (!/^(?: {2,}|\t)/.test(bodyLine)) break;
        const continuationStart = page.start + (lineOffsets[continuation] ?? 0);
        if (!addContextRange(continuationStart, continuationStart + bodyLine.length, 'unknown')) break;
      }
      continue;
    }
    if (/^[ \t]{0,3}(?:(?:>[ \t]?)+)?(?:[-+*]|\d+[.)])?[ \t]*\[(?:\\.|[^\]\n])+\]:/.test(line)) {
      if (!addContextRange(lineStart, lineEnd, 'link')) break;
      const titleLine = lines[lineIndex + 1] || '';
      if (/^[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\))[ \t]*$/.test(titleLine)) {
        const titleStart = page.start + (lineOffsets[lineIndex + 1] ?? page.source.length);
        if (!addContextRange(titleStart, titleStart + titleLine.length, 'link')) break;
      }
    }
  }
  return { contextRanges, contextOverflow };
}

async function streamPage(page) {
  if (!streamState || streamState.mode === 'collect' || streamState.mode === 'resolve') {
    // Oversized top-level fenced code is emitted as bounded text chunks by
    // MarkdownPageStream. Its contents cannot contain Markdown references,
    // footnotes, or heading aliases, so the context pass can skip the code.
    if (streamState) {
      if (page.code || page.paragraph || page.sourceBlock) return;
      if (streamState.mode === 'collect' && page.source.includes('[') && streamState.candidateRanges) {
        if (!page.container && streamState.candidateRanges.length < 16384) {
          streamState.candidateRanges.push([page.start, page.end]);
        } else {
          // Fall back to a sequential resolution scan when the compact
          // in-memory candidate index reaches its budget.
          streamState.candidateRanges = null;
        }
      }
      if (streamState.mode === 'resolve' && !page.source.includes('[')) return;
      const state = streamState;
      const collectPersistently = state.mode === 'collect' && state.persistReferences;
      const references = (state.mode === 'resolve' || state.externalReferences) && state.referenceStorage
        ? await loadPageReferences(state, page.source) : state.env.references;
      const definitions = state.persistFootnotes ? new Set() : null;
      const footnotes = definitions
        ? await pageFootnoteEnvironment(state, page.source, { definitions }) : state.env.footnotes;
      if (streamState !== state) return;
      const env = {
        references: collectPersistently || state.externalReferences ? referenceOverlay(references) : references || {},
        footnotes,
      };
      const tokens = parseContainerPage(page, env);
      if (definitions) await saveFootnoteLabels(state, definitions);
      if (streamState !== state) return;
      if (state.persistAliases) {
        const aliases = Object.create(null);
        collectAnchorAliases(tokens, aliases);
        await saveHeadingAliases(state, aliases);
        if (streamState !== state) return;
      } else collectAnchorAliases(tokens, state.env.anchorAliases);
      if (collectPersistently) await saveReferenceDefinitions(state, env.references);
      else if (!state.referenceStorage) state.env.references = env.references || {};
      if (streamState !== state) return;
      if (!definitions) state.env.footnotes = env.footnotes || { refs: Object.create(null) };
      // The collect pass needs footnote labels, but not the inline footnote
      // token bodies or numbering list. Discard those page-local objects so a
      // long document cannot retain every inline note while indexing context.
      if (Array.isArray(streamState.env.footnotes.list)) streamState.env.footnotes.list.length = 0;
    }
    return;
  }
  const pageDescriptor = describeMarkdownPage(page);
  if (page.code) {
    const contextRanges = [];
    if (page.code.first && page.code.sourceStart > page.start) {
      contextRanges.push({ start: page.start, end: page.code.sourceStart, kind: 'fence-open' });
    }
    if (page.code.done && page.code.sourceEnd < page.end) {
      contextRanges.push({ start: page.code.sourceEnd, end: page.end, kind: 'fence-close' });
    }
    return emitRenderRecord(streamState, {
      type: 'stream-code', code: page.code, pageDescriptor,
      sourceStart: page.start, sourceEnd: page.end,
      contextRanges,
      progress: streamState.sourceLength ? Math.min(1, page.end / streamState.sourceLength) : 1,
    });
  }
  if (page.paragraph) {
    return emitRenderRecord(streamState, {
      type: 'stream-paragraph', paragraph: page.paragraph, pageDescriptor,
      sourceStart: page.start, sourceEnd: page.end,
      progress: streamState.sourceLength ? Math.min(1, page.end / streamState.sourceLength) : 1,
    });
  }
  if (page.sourceBlock) {
    const context = sourceBlockContext(page.sourceBlock.text, page.start);
    return emitRenderRecord(streamState, {
      type: 'stream-source-block', sourceBlock: page.sourceBlock, pageDescriptor,
      sourceStart: page.start, sourceEnd: page.end,
      ...context,
      progress: streamState.sourceLength ? Math.min(1, page.end / streamState.sourceLength) : 1,
    });
  }
  const state = streamState;
  const pageReferences = state.referenceStorage ? await loadPageReferences(state, page.source) : state.env.references;
  if (streamState !== state) return;
  const localFootnotes = state.footnoteLabelStorage || state.footnoteOrderStorage || state.options.contextOnly;
  const pageEnv = state.referenceStorage || localFootnotes
    ? { ...state.env, references: referenceOverlay(pageReferences || {}) } : state.env;
  if (localFootnotes) {
    pageEnv.footnotes = await pageFootnoteEnvironment(state, page.source, { retainIds: !state.options.contextOnly });
    if (streamState !== state) return;
  }
  const lines = page.source.split('\n');
  const lineOffsets = new Array(lines.length + 1);
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    lineOffsets[index] = offset;
    offset += lines[index].length + (index + 1 < lines.length ? 1 : 0);
  }
  lineOffsets[lines.length] = page.source.length;
  const pageSourceContext = { sourceStart: page.start, source: page.source, lines, lineOffsets,
    referenceMaps: [], footnoteMaps: [] };
  activeStreamPageSource = pageSourceContext;
  let tokens;
  try {
    tokens = parseContainerPage(page, pageEnv);
  } finally {
    activeStreamPageSource = null;
  }
  await saveFootnoteBodies(state);
  if (streamState !== state) return;
  await saveFootnoteOrder(state, pageEnv.footnotes?.list);
  if (streamState !== state) return;
  const allocateHeadings = state.options.contextOnly ? () => {}
    : referenceStorageName && self.indexedDB
      ? (headings, ids, suffixes) => allocateStreamHeadings(state, headings, ids, suffixes) : null;
  if (state.aliasStorage && !state.options.contextOnly) {
    const labels = new Set();
    for (let index = 0; index < tokens.length; index += 1) {
      if (tokens[index].type === 'heading_open') labels.add(headingText(tokens[index + 1]));
    }
    state.decorationState.aliases = labels.size
      ? await state.aliasStorage.readHeadingAliases(state.aliasPass, labels) : new Map();
    if (streamState !== state) return;
  }
  await decorateMarkdown(tokens, lines, locale, taskLabel, state.options.alertLabels, state.decorationState, allocateHeadings);
  if (streamState !== state) return;
  const headingAssignments = captureHeadingAssignments(tokens);
  const footnoteAssignments = captureFootnoteAssignments(tokens);
  const { contextRanges, contextOverflow } = pageContextRanges(page, tokens, lines, lineOffsets, pageSourceContext);
  annotateSourcePositions(tokens, page.source, lineOffsets, page.start);
  if (state.options.contextOnly === true) {
    return emitRenderRecord(state, { type: 'stream-context-page', sourceStart: page.start, sourceEnd: page.end,
      contextRanges, contextOverflow });
  }
  const html = parser.renderer.render(tokens, parser.options, pageEnv);
  const reusableProse = contextRanges.length === 0 && !contextOverflow && !page.source.includes('[')
    && tokens.every(token => token.type === 'paragraph_open' || token.type === 'paragraph_close'
      || token.type === 'inline' && token.children?.every(child => child.type === 'text' || child.type === 'softbreak'));
  return emitRenderRecord(state, {
    type: 'stream-page',
    pageDescriptor,
    reusableProse,
    ...(state.verifyPageReconstruction ? { verificationSource: page.source } : {}),
    ...(headingAssignments.length ? { headingAssignments } : {}),
    ...(footnoteAssignments.length ? { footnoteAssignments } : {}),
    page: state.pageIndex++,
    html,
    sourceStart: page.start,
    sourceEnd: page.end,
    contextRanges,
    contextOverflow,
    progress: state.sourceLength ? Math.min(1, page.end / state.sourceLength) : 1,
  });
}

function startStream(data) {
  if (retainedReferenceGeneration) throw new Error('The Markdown worker is serving an indexed revision');
  rejectPendingFootnoteSourceRequests(streamState, new Error('The Markdown footnote stream was replaced'));
  releaseRenderRecord(streamState);
  streamState = null;
  if (data.mode === 'scan') {
    startScanStream(data);
    return;
  }
  if (data.mode === 'footer') {
    startScanFooter(data);
    return;
  }
  if (!['collect', 'resolve', 'render'].includes(data.mode)) throw new TypeError('Unknown Markdown stream mode');
  if (!Number.isSafeInteger(data.sourceLength) || data.sourceLength < 0) {
    throw new TypeError('A valid Markdown source length is required');
  }
  if (data.sourceLengthUpperBound === true && data.mode !== 'collect') {
    throw new TypeError('Only context collection may use an upper source-length bound');
  }
  if (data.resolutionRanges !== undefined) {
    if (!Array.isArray(data.resolutionRanges) || data.resolutionRanges.length > 16384) {
      throw new TypeError('Invalid indexed resolution plan');
    }
    let previousEnd = 0;
    for (const range of data.resolutionRanges) {
      if (!Array.isArray(range) || range.length !== 2 || !Number.isSafeInteger(range[0])
          || !Number.isSafeInteger(range[1]) || range[0] < previousEnd || range[1] <= range[0]
          || (data.mode === 'render' && range[0] !== previousEnd)
          || range[1] > data.sourceLength || range[1] - range[0] > MAX_CARRY_CHARS) {
        throw new RangeError('Invalid indexed resolution range');
      }
      previousEnd = range[1];
    }
    if (data.mode === 'render' && previousEnd !== data.sourceLength) throw new RangeError('Incomplete Markdown render plan');
  }
  const inheritedContext = data.reuseContext ? collectedStreamContext : null;
  if (data.reuseContext && !inheritedContext) throw new Error('The collected Markdown context is no longer available');
  const incomingContext = inheritedContext || data.env || {};
  // Resolution has its own budget and derives aliases afresh. Copy the
  // collected maps so a second proxy does not retain or mutate the budget
  // belonging to the earlier collection pass.
  const streamEnvironment = data.mode === 'resolve' ? {
    references: cloneContextRecord(incomingContext.references),
    footnotes: { refs: cloneContextRecord(incomingContext.footnotes?.refs) },
    anchorAliases: Object.create(null),
  } : incomingContext;
  if (data.mode === 'collect') collectedStreamContext = null;
  locale = data.options?.locale || 'en';
  backReferenceLabel = data.options?.backReferenceLabel || 'Back to footnote reference';
  taskLabel = data.options?.taskLabel || 'Task';
  plainCodeFences = data.mode === 'render' && data.options?.plainCodeFences === true;
  const usePersistentContext = data.mode !== 'render' && referenceStorageName !== null && Boolean(self.indexedDB)
    && !data.contextBudget;
  streamState = {
    mode: data.mode,
    candidateRanges: data.mode === 'collect' ? [] : null,
    resolutionRanges: Array.isArray(data.resolutionRanges) ? data.resolutionRanges : null,
    resolutionPosition: 0,
    env: streamEnvironment,
    externalReferences: data.options?.externalReferences === true,
    persistReferences: usePersistentContext && data.mode === 'collect' && data.options?.externalReferences !== true,
    residentReferenceBytes: 0,
    semanticCacheBytes: semanticCacheBudget(data.options?.semanticCacheBytes),
    referenceStorage: data.options?.externalReferences ? { get: getExternalReferenceEntries }
      : inheritedContext?.referenceStorage ?? null,
    semanticStorage: inheritedContext?.semanticStorage ?? null,
    persistAliases: usePersistentContext,
    persistFootnotes: usePersistentContext,
    residentFootnoteLabelBytes: 0,
    residentFootnoteBodyBytes: 0,
    residentFootnoteOrderBytes: 0,
    footnoteOrderCount: 0,
    footnoteOrderStorage: null,
    footnoteLabelStorage: inheritedContext?.footnoteLabelStorage ?? null,
    footnoteBodyStorage: null,
    pendingFootnoteBodies: data.mode === 'render' && referenceStorageName && self.indexedDB ? new Map() : null,
    residentAliasBytes: 0,
    aliasStorage: data.mode === 'render' ? inheritedContext?.aliasStorage ?? null : null,
    aliasPass: data.mode === 'render' ? inheritedContext?.aliasPass : data.mode,
    residentHeadingBytes: 0,
    headingStorage: null,
    sourceLength: data.sourceLength,
    sourceLengthUpperBound: data.sourceLengthUpperBound === true,
    receivedChars: 0,
    pageIndex: 0,
    plainCode: data.mode === 'render' && data.options?.plainCode === true,
    codeInfo: data.options?.codeInfo || '',
    codeEmitted: false,
    pendingCodeText: '',
    pendingCodeStart: 0,
    lastSourceCharacter: '',
    options: data.options || {},
    verifyPageReconstruction: data.mode === 'render' && data.options?.verifyPageReconstruction === true,
    footnoteDefinitions: new Map(),
    decorationState: { aliases: new Map(), aliasesComplete: Boolean(inheritedContext || data.env?.anchorAliases),
      usedIds: new Set(), nextSuffix: new Map() },
    pages: new MarkdownPageStream({
      parser,
      pageChars: data.pageChars || 64 * 1024,
      maxCarryChars: data.maxCarryChars || 1024 * 1024,
    }),
  };
  if (data.reuseContext) collectedStreamContext = null;
  if (streamState.mode === 'collect' || streamState.mode === 'resolve') {
    const budget = new MarkdownContextBudget(data.contextBudget || {});
    streamState.contextBudget = budget;
    const footnotes = streamState.env.footnotes ||= {};
    const noteRefs = footnotes.refs || Object.create(null);
    footnotes.refs = streamState.persistFootnotes ? noteRefs : budget.wrap(noteRefs);
    if (!streamState.persistReferences && !streamState.referenceStorage) {
      streamState.env.references = budget.wrap(streamState.env.references || Object.create(null));
    } else {
      streamState.env.references ||= Object.create(null);
    }
    const aliases = streamState.env.anchorAliases || Object.create(null);
    streamState.env.anchorAliases = streamState.persistAliases ? aliases : budget.wrap(aliases);
  } else {
    const refs = streamState.env.footnotes?.refs || Object.create(null);
    const stableRefs = new Proxy({ ...refs }, {
      set(target, label, value) {
        // The footnote plugin resets a label to -1 whenever its definition is
        // parsed. Keep an ID already assigned by an earlier streamed page.
        if (value === -1 && Number.isInteger(target[label]) && target[label] >= 0) return true;
        target[label] = value;
        return true;
      },
    });
    streamState.env.footnotes = { refs: stableRefs, list: [] };
    streamState.decorationState.aliases = new Map(Object.entries(streamState.env.anchorAliases || {}));
  }
}

// Scan index stream: the Reader's open path. See markdown-scan-index.js.
function startScanStream(data) {
  if (!Number.isSafeInteger(data.sourceLength) || data.sourceLength < 0
      || !Number.isSafeInteger(data.pageChars) || data.pageChars <= 0
      || !Number.isSafeInteger(data.maxCarryChars) || data.maxCarryChars < data.pageChars) {
    throw new TypeError('Invalid Markdown scan stream');
  }
  const { MarkdownScanIndex } = self.MarkdownVisionScanIndex;
  // A region scan (after an edit) starts at regionStart with the document's
  // references and may stop at any of cutOffsets (see markdown-scan-index.js).
  const region = data.region || null;
  if (region && (!Number.isSafeInteger(region.start) || region.start < 0
      || !(region.cutOffsets instanceof Float64Array))) {
    throw new TypeError('Invalid Markdown region scan');
  }
  const cutOffsets = region ? new Set(region.cutOffsets) : null;
  const state = { mode: 'scan', receivedChars: region?.start || 0, sourceLength: data.sourceLength,
    sourceLengthUpperBound: data.sourceLengthUpperBound === true, chunkChars: data.maxCarryChars, abandoned: false,
    region: Boolean(region) };
  state.scan = new MarkdownScanIndex({
    parser, headingText, pageChars: data.pageChars, maxPageChars: data.maxCarryChars,
    maxReferenceBytes: semanticCacheBudget(data.options?.semanticCacheBytes),
    ...(region ? { startOffset: region.start, references: region.references || null,
      aliases: region.aliases || new Map(), noteAliases: region.noteAliases || null,
      cutAt: (offset) => cutOffsets.has(offset) } : {}),
    onPage: (page) => self.postMessage({ type: 'stream-index-page', ...page,
      progress: state.sourceLength ? Math.min(1, page.sourceEnd / state.sourceLength) : 1 }),
  });
  // The whole document passes through here, so its words are counted too.
  if (!region) {
    // The page segments the chunks that need it, if it can.
    const { WordStream, SEGMENT_LATER } = self.MarkdownVisionWordCount;
    state.words = new WordStream({ segmenter: data.options?.segmentWords ? SEGMENT_LATER : null });
  }
  streamState = state;
}

function reportScanAbandoned(state) {
  if (state.abandoned || state.scan.eligible) return;
  state.abandoned = true;
  self.postMessage({ type: 'stream-index-abandoned', reason: state.scan.reason });
}

function appendScanStream(data) {
  const state = streamState;
  // Source arrives in transport chunks, independent of the page size.
  if (typeof data.source !== 'string' || data.source.length > state.chunkChars) {
    throw new RangeError('A Markdown source range exceeds the configured chunk limit');
  }
  if (!Number.isSafeInteger(data.sourceStart) || data.sourceStart !== state.receivedChars) {
    throw new Error('Markdown source ranges arrived out of order');
  }
  if (!state.sourceLengthUpperBound && data.source.length > state.sourceLength - state.receivedChars) {
    throw new RangeError('A Markdown source range exceeds the document length');
  }
  state.receivedChars += data.source.length;
  state.scan.push(data.source);
  state.words?.push(data.source);
  reportScanAbandoned(state);
  // A converged region scan needs no more source.
  self.postMessage({ type: 'stream-ack', id: data.id, converged: state.scan.converged !== null });
}

function finishScanStream() {
  const state = streamState;
  if (!state.sourceLengthUpperBound && state.receivedChars !== state.sourceLength) {
    throw new Error('The Markdown source stream ended before the document was complete');
  }
  const result = state.scan.finish();
  streamState = null;
  const words = state.words?.finish() ?? null;
  if (!result) {
    reportScanAbandoned(state);
    self.postMessage({ type: 'stream-scan-abandoned', reason: state.scan.reason, words });
    return;
  }
  // The footer renders once the Reader holds the pages (startScanFooter).
  const footnotes = result.footnotes;
  scanFootnotes = footnotes?.items.length && !state.region
    ? { items: footnotes.items, ids: footnotes.ids, references: result.references, sourceLength: result.length } : null;
  self.postMessage({ type: 'stream-indexed', pages: result.pages, references: cloneContextRecord(result.references),
    referenceGeneration: null, footnoteIds: footnotes?.ids ?? null, footnoteCount: footnotes?.items.length || 0,
    aliases: result.aliases, aliasMap: state.region ? null : result.aliasMap,
    noteAliases: state.region ? null : result.noteAliases, converged: result.converged, words });
}

// The scan's footnotes, kept for the footer pass that follows it.
let scanFootnotes = null;

function startScanFooter(data) {
  const notes = scanFootnotes;
  scanFootnotes = null;
  if (!notes) throw new Error('The Markdown footnotes are unavailable');
  const options = data.options || {};
  locale = options.locale || 'en';
  taskLabel = options.taskLabel || 'Task';
  backReferenceLabel = options.backReferenceLabel || 'Back to footnote reference';
  const state = { mode: 'footer', sourceLength: notes.sourceLength, options, footer: null };
  state.footer = renderScanFootnotes(state, notes);
  streamState = state;
  sendNextStreamFooter();
}

// A definition longer than one request, read in parts.
async function readLongFootnoteSource(state, { sourceStart, sourceEnd }) {
  const parts = [];
  for (let start = sourceStart; start < sourceEnd && streamState === state;) {
    const end = Math.min(sourceEnd, start + FOOTNOTE_SOURCE_BATCH_MAX_CHARS);
    parts.push(...await requestFootnoteSources(state, [{ sourceStart: start, sourceEnd: end }]));
    start = end;
  }
  return parts.join('');
}

// The footer of an indexed document, in the messages the render pass sends.
// Definitions are read again from the document in bounded batches.
async function* renderScanFootnotes(state, { items, ids, references }) {
  const { renderFootnoteBody } = self.MarkdownVisionScanIndex;
  const count = items.length;
  const env = {};
  const progress = (id, fraction) => Math.min(0.999, (id + fraction) / count);
  const callRule = (name, meta) => parser.renderer.rules[name]([{ meta }], 0, parser.options, env, parser.renderer);
  const decorate = (tokens, lines) => decorateMarkdown(tokens, lines, locale, taskLabel, state.options.alertLabels || {});
  yield { type: 'stream-footer-start', progress: 0 };
  for (let start = 0; start < count;) {
    const records = [];
    let chars = 0;
    let end = start;
    while (end < count && end - start < FOOTNOTE_SOURCE_BATCH_MAX_ITEMS) {
      const item = items[end];
      if (item.sourceEnd > item.sourceStart) {
        const size = item.sourceEnd - item.sourceStart;
        if (records.length && chars + size > FOOTNOTE_SOURCE_BATCH_MAX_CHARS) break;
        records.push(item);
        chars += size;
      }
      end += 1;
    }
    const sources = !records.length ? [] : chars > FOOTNOTE_SOURCE_BATCH_MAX_CHARS
      ? [await readLongFootnoteSource(state, records[0])] : await requestFootnoteSources(state, records);
    if (streamState !== state) return;
    const sourceOf = new Map(records.map((record, index) => [record, sources[index]]));
    for (let id = start; id < end; id += 1) {
      const item = items[id];
      items[id] = null;
      const label = item.label ?? undefined;
      const body = renderFootnoteBody(parser, item, sourceOf.get(item) ?? '', ids, references, decorate);
      const inParagraph = body.endsParagraph;
      const html = callRule('footnote_open', { id, label })
        + (inParagraph ? body.html.replace(/<\/p>\s*$/, '') : body.html)
        + callRule('footnote_close', { id, label });
      yield { type: 'stream-footnote-item', html, inParagraph, progress: progress(id, 0.5) };
      const anchorCount = Math.max(1, item.count || 0);
      for (let first = 0; first < anchorCount; first += 128) {
        let backlinks = '';
        const last = Math.min(anchorCount, first + 128);
        for (let subId = first; subId < last; subId += 1) backlinks += callRule('footnote_anchor', { id, subId, label });
        yield { type: 'stream-footnote-backlinks', html: backlinks, inParagraph,
          progress: progress(id, 0.5 + 0.5 * last / anchorCount) };
      }
    }
    start = end;
  }
}

async function appendStream(data) {
  if (streamState?.mode === 'scan') return appendScanStream(data);
  if (!streamState) throw new Error('The Markdown page stream has not started');
  const state = streamState;
  if (typeof data.source !== 'string' || data.source.length > streamState.pages.pageChars) {
    throw new RangeError('A Markdown source range exceeds the configured page limit');
  }
  if (!Number.isSafeInteger(data.sourceStart) || data.sourceStart !== streamState.receivedChars) {
    throw new Error('Markdown source ranges arrived out of order');
  }
  if (data.source.length > streamState.sourceLength - streamState.receivedChars) {
    throw new Error('Markdown source range exceeds the declared document length');
  }
  const sourceStart = streamState.receivedChars;
  streamState.receivedChars += data.source.length;
  if (streamState.plainCode) {
    streamState.lastSourceCharacter = data.source.at(-1) ?? streamState.lastSourceCharacter;
    let codeText = streamState.pendingCodeText + data.source;
    let codeStart = streamState.pendingCodeText ? streamState.pendingCodeStart : sourceStart;
    streamState.pendingCodeText = '';
    if (codeText.length && streamState.receivedChars < streamState.sourceLength) {
      const last = codeText.charCodeAt(codeText.length - 1);
      if (last >= 0xd800 && last <= 0xdbff) {
        streamState.pendingCodeText = codeText.slice(-1);
        streamState.pendingCodeStart = codeStart + codeText.length - 1;
        codeText = codeText.slice(0, -1);
      }
    }
    if (codeText) {
      const codeEnd = codeStart + codeText.length;
      const code = { text: codeText, info: streamState.codeInfo, first: !streamState.codeEmitted,
        done: false, terminalNewline: false };
      await emitRenderRecord(state, {
        type: 'stream-code', code,
        pageDescriptor: describeMarkdownPage({ start: codeStart, end: codeEnd, code, plainCode: true }),
        sourceStart: codeStart,
        sourceEnd: codeEnd,
        progress: streamState.sourceLength ? Math.min(1, codeEnd / streamState.sourceLength) : 1,
      });
      if (streamState !== state) return;
      streamState.codeEmitted = true;
    }
    self.postMessage({ type: 'stream-ack', id: data.id });
    return;
  }
  const pages = streamState.pages.append(data.source);
  await streamPages(pages);
  if (streamState !== state) return;
  self.postMessage({ type: 'stream-ack', id: data.id });
}

async function resolveSourcePage(data) {
  const state = streamState;
  if (!state || !state.resolutionRanges) throw new Error('Indexed Markdown context is unavailable');
  const range = state.resolutionRanges[state.resolutionPosition];
  if (!range || !Array.isArray(range) || range.length !== 2 || !Number.isSafeInteger(range[0])
      || !Number.isSafeInteger(range[1]) || range[0] < 0 || range[1] <= range[0]
      || range[1] > state.sourceLength || data.sourceStart !== range[0]
      || typeof data.source !== 'string' || data.source.length !== range[1] - range[0]
      || data.source.length > MAX_CARRY_CHARS) throw new RangeError('Invalid indexed resolution range');
  await streamPage({ start: range[0], end: range[1], source: data.source });
  if (streamState !== state) return;
  state.resolutionPosition += 1;
  self.postMessage({ type: 'stream-ack', id: data.id });
}

async function reuseSourcePage(data) {
  const state = streamState;
  const range = state?.resolutionRanges?.[state.resolutionPosition];
  if (state?.mode !== 'render' || state.options.contextOnly || !range || range[0] !== data.sourceStart) {
    throw new Error('Invalid Markdown page reuse request');
  }
  const [start, end] = range;
  state.resolutionPosition += 1;
  await emitRenderRecord(state, { type: 'stream-page', reused: true, reusableProse: true,
    pageDescriptor: describeMarkdownPage({ start, end }), page: state.pageIndex++,
    sourceStart: start, sourceEnd: end, contextRanges: [],
    progress: state.sourceLength ? end / state.sourceLength : 1 });
  if (streamState !== state) return;
  self.postMessage({ type: 'stream-ack', id: data.id });
}

async function finishStream() {
  if (streamState?.mode === 'scan') return finishScanStream();
  if (!streamState) throw new Error('The Markdown page stream has not started');
  const state = streamState;
  if (state.resolutionRanges ? state.resolutionPosition !== state.resolutionRanges.length
    : !state.sourceLengthUpperBound && state.receivedChars !== state.sourceLength) {
    throw new Error('The Markdown source stream ended before the document was complete');
  }
  if (state.sourceLengthUpperBound) state.sourceLength = state.receivedChars;
  if (state.plainCode) {
    if (state.pendingCodeText) {
      const codeText = state.pendingCodeText;
      const codeStart = state.pendingCodeStart;
      const code = { text: codeText, info: state.codeInfo, first: !state.codeEmitted,
        done: false, terminalNewline: false };
      await emitRenderRecord(state, {
        type: 'stream-code', code,
        pageDescriptor: describeMarkdownPage({ start: codeStart, end: codeStart + codeText.length, code, plainCode: true }),
        sourceStart: codeStart,
        sourceEnd: codeStart + codeText.length,
        progress: state.sourceLength ? 1 : 0,
      });
      if (streamState !== state) return;
      state.codeEmitted = true;
    }
    const code = { text: '', info: state.codeInfo, first: !state.codeEmitted, done: true,
      terminalNewline: state.sourceLength > 0 && state.lastSourceCharacter === '\n' };
    await emitRenderRecord(state, {
      type: 'stream-code',
      code,
      pageDescriptor: describeMarkdownPage({ start: state.sourceLength, end: state.sourceLength, code, plainCode: true }),
      sourceStart: state.sourceLength,
      sourceEnd: state.sourceLength,
      progress: 1,
    });
    if (streamState !== state) return;
    self.postMessage({ type: 'stream-done', pages: 0 });
    streamState = null;
    collectedStreamContext = null;
    return;
  }
  if (!state.resolutionRanges) await streamPages(state.pages.append('', { final: true }));
  if (streamState !== state) return;
  if (state.mode === 'collect' || state.mode === 'resolve') {
    const rendererNeedsContext = state.options.returnContext !== false
      && state.options.returnContext !== 'ready-only';
    const footnoteRefs = Object.fromEntries(Object.keys(state.env.footnotes?.refs || {}).map((label) => [label, -1]));
    const context = {
      references: rendererNeedsContext ? cloneContextRecord(state.env.references) : state.env.references || {},
      footnotes: { refs: footnoteRefs },
      anchorAliases: rendererNeedsContext ? cloneContextRecord(state.env.anchorAliases) : state.env.anchorAliases || {},
      ...(state.mode === 'collect' ? { candidateRanges: state.candidateRanges } : {}),
    };
    // Only a local reference target can affect the document-wide heading
    // aliases collected by decorateMarkdown. External references are already
    // resolved by the render pass and do not require a source replay here.
    let needsResolution = false;
    if (state.mode === 'collect') {
      for (const label in context.references) {
        const href = context.references[label]?.href;
        if (typeof href === 'string' && /^#[\w-]+$/.test(href)) {
          needsResolution = true;
          break;
        }
      }
    }
    if (state.referenceStorage || state.semanticStorage) {
      const spilledReferences = Boolean(state.referenceStorage && !state.externalReferences);
      const spilledAliases = Boolean(state.aliasStorage);
      collectedStreamContext = { ...context, referenceStorage: state.referenceStorage, semanticStorage: state.semanticStorage,
        aliasStorage: state.aliasStorage, aliasPass: state.aliasPass, footnoteLabelStorage: state.footnoteLabelStorage };
      self.postMessage({ type: 'stream-context-ready', needsResolution: needsResolution || (state.mode === 'collect'
        && state.hasLocalReference === true), spilledReferences, spilledAliases,
        spilledFootnotes: Boolean(state.footnoteLabelStorage),
        ...(spilledReferences ? { referenceStorageName } : {}),
        ...(!spilledReferences && state.options.returnContext !== 'ready-only'
          ? { references: cloneContextRecord(context.references) } : {}),
        candidateRanges: context.candidateRanges });
    } else if (state.options.returnContext === false || state.options.returnContext === 'ready-only') {
      collectedStreamContext = context;
      // The worker keeps the full render context for its second pass. Reader
      // rendering also returns references for Visual editing, while Print
      // needs only this readiness signal.
      const semanticContextJson = state.options.shareSemanticSnapshot && !needsResolution
        ? boundedSemanticContextJson(context) : null;
      self.postMessage(state.options.returnContext === 'ready-only'
        ? { type: 'stream-context-ready', needsResolution, candidateRanges: context.candidateRanges }
        : { type: 'stream-context-ready', needsResolution, candidateRanges: context.candidateRanges,
          references: cloneContextRecord(context.references),
          ...(semanticContextJson ? { semanticContextJson } : {}) });
    } else {
      self.postMessage({ type: 'stream-context', context, needsResolution });
    }
  } else {
    if (state.options.contextOnly === true) {
      const referenceGeneration = await completeReferenceGeneration(state);
      if (streamState !== state) return;
      self.postMessage({ type: 'stream-done', pages: state.pageIndex, referenceGeneration });
      streamState = null;
      collectedStreamContext = null;
      return;
    }
    state.footer = renderStreamFootnotes(state);
    sendNextStreamFooter();
    return;
  }
  streamState = null;
}

function isOversizedFence(token) {
  // All supported highlighters decline input above this size.
  return token.type === 'fence' && token.level === 0 && token.content.length > 1_000_001;
}

function startsLargeTable(token) {
  return token.type === 'table_open' && token.level === 0 && token.map
    && token.map[1] - token.map[0] >= 1000;
}

function streamableTable(first) {
  let body = -1;
  for (let index = first + 1; index < tokens.length; index++) {
    const token = tokens[index];
    // Raw HTML can change the browser's table parsing context across rows.
    if (token.children?.some(({ type }) => type === 'html_inline')) return null;
    if (token.type === 'tbody_open') body = index;
    if (token.type === 'table_close' && token.level === 0) return body < 0 ? null : { body, end: index };
  }
  return null;
}

function renderTokens(first, last) {
  return parser.renderer.render(tokens.slice(first, last), parser.options, env);
}

function publishBatch(first, data, sourceEnd, progressEnd = sourceEnd) {
  const start = sourceCursor;
  sourceCursor = Math.max(start, sourceEnd);
  const done = cursor >= tokens.length;
  self.postMessage({
    type: 'batch', ...data, sourceStart: start, sourceEnd: sourceCursor,
    ...(first === 0 ? { references: env.references || {} } : {}),
    progress: done ? 1 : Math.min(1, progressEnd / Math.max(1, sourceLength)), done
  });
  if (done) {
    tokens = null;
    env = null;
    lineOffsets = null;
    nextMappedLine = null;
  }
}

function sendTableRows() {
  const first = cursor;
  let size = 0;
  let progressEnd = 0;
  while (cursor < table.end - 1) {
    const token = tokens[cursor++];
    if (token.map) progressEnd = Math.max(progressEnd, lineOffsets[token.map[1]] ?? sourceLength);
    size += token.content?.length || 24;
    if (size >= 24_000 && token.type === 'tr_close') break;
  }
  const rows = renderTokens(first, cursor);
  const tableDone = cursor >= table.end - 1;
  if (tableDone) {
    cursor = table.end + 1;
    table = null;
  }
  publishBatch(first, { rows, tableDone }, sourceCursor, progressEnd || sourceCursor);
}

function sendNextBatch() {
  if (table) { sendTableRows(); return; }
  const first = cursor;
  if (cursor < tokens.length && startsLargeTable(tokens[cursor])) {
    table = streamableTable(cursor);
    if (table) {
      const end = lineOffsets[tokens[cursor].map[1]] ?? sourceLength;
      cursor = table.body + 1;
      const progressEnd = lineOffsets[tokens[first].map[0]] ?? sourceCursor;
      publishBatch(first, { html: renderTokens(first, cursor) + '</tbody></table>', tableStart: true }, end, progressEnd);
      return;
    }
  }
  let count = 0;
  let nesting = 0;
  let htmlDepth = 0;
  let code = null;
  if (cursor < tokens.length && isOversizedFence(tokens[cursor])) {
    const { content, info } = tokens[cursor++];
    code = { text: content, terminalNewline: content.endsWith('\n'), info: info.trim().split(/\s+/, 1)[0].slice(0, 80) };
  }
  while (!code && cursor < tokens.length) {
    if (cursor > first && nesting === 0 && htmlDepth === 0
        && (isOversizedFence(tokens[cursor]) || startsLargeTable(tokens[cursor]))) break;
    const token = tokens[cursor++];
    nesting += token.nesting;
    count += token.content?.length || 24;
    if (token.type === 'html_block') {
      for (const tag of token.content.matchAll(/<\s*(\/?)\s*(address|article|aside|blockquote|details|dialog|div|dl|fieldset|figure|footer|form|h[1-6]|header|main|menu|nav|ol|p|pre|section|table|ul)\b[^>]*>/gi)) {
        if (tag[1]) htmlDepth = Math.max(0, htmlDepth - 1);
        else if (!/\/\s*>$/.test(tag[0])) htmlDepth += 1;
      }
    }
    if (count >= 24_000 && nesting === 0 && htmlDepth === 0) break;
  }

  const nextLine = nextMappedLine[cursor];
  const end = nextLine < 0 ? sourceLength : (lineOffsets[nextLine] ?? sourceLength);
  publishBatch(first, code ? { code } : { html: renderTokens(first, cursor) }, end);
}

// Rebuild one complete ordinary page in a dedicated, idle worker. This does
// not certify the supplied source or dependencies: the caller owns the
// revision lease and must validate those before accepting the response.
async function startPageReconstructionContext(data) {
  if (streamState || tokens || collectedStreamContext) throw new Error('The Markdown worker is busy');
  if (typeof data.documentId !== 'string' || !data.documentId
      || !Number.isSafeInteger(data.revision) || data.revision < 0
      || !data.references || typeof data.references !== 'object' || Array.isArray(data.references)
      || (data.referenceStorageName !== undefined && !referenceStoragePattern.test(data.referenceStorageName))) {
    throw new TypeError('Invalid Markdown page context');
  }
  // Install atomically: a failed replacement leaves the previous revision
  // usable. The context budget bounds the persistent worker-side map.
  const references = Object.assign(Object.create(null), data.references);
  new MarkdownContextBudget().wrap(references);
  const referenceStorage = data.referenceStorageName
    ? await MarkdownReferenceStorage.openExisting(self.indexedDB, data.referenceStorageName, self.navigator?.locks) : null;
  pageReconstructionContext?.referenceStorage?.close();
  pageReconstructionContext = { documentId: data.documentId, revision: data.revision, references, referenceStorage };
  self.postMessage({ type: 'page-context-ready', id: data.id, documentId: data.documentId, revision: data.revision });
}

function referenceOverlay(base) {
  const changes = Object.create(null);
  return new Proxy(changes, {
    get(target, key) { return Object.hasOwn(target, key) ? target[key] : base[key]; },
    has(target, key) { return Object.hasOwn(target, key) || Object.hasOwn(base, key); },
    getOwnPropertyDescriptor(target, key) {
      return Object.getOwnPropertyDescriptor(target, key) || Object.getOwnPropertyDescriptor(base, key);
    },
  });
}

async function reconstructPage(data) {
  const { references } = await pageRequestReferences(data);
  const html = buildReconstructedHtml(data, references);
  self.postMessage({ type: 'page-reconstructed', id: data.id, documentId: data.documentId, revision: data.revision,
    sourceStart: data.sourceStart, sourceEnd: data.sourceStart + data.source.length, html });
}

// Find in a page's rendered text: the page is rendered as for the Reader
// (code without highlighting, which changes no text), its search text is
// taken from the HTML, and the matches that the page alone decides are
// counted. A page with HTML from the document is left to the Reader's DOM.
async function searchPage(data) {
  const { query, locale = 'en', from = 0, allowedTags = null } = data;
  if (typeof query !== 'string' || !query || query.length > 4096 || !Number.isSafeInteger(from) || from < 0
      || typeof locale !== 'string' || (allowedTags !== null && !Array.isArray(allowedTags))) {
    throw new TypeError('Invalid Markdown page search request');
  }
  const began = performance.now();
  const { references } = await pageRequestReferences(data);
  const referencesDone = performance.now();
  const rendered = buildReconstructedHtml({ ...data, options: { ...(data.options || {}), plainCodeFences: true } },
    references, { inspect: true });
  const renderDone = performance.now();
  const { htmlSearchText, countPageMatches, matchReach } = self.MarkdownVisionRenderedSearch;
  const text = rendered.rawHtml ? null : htmlSearchText(rendered.html, { allowedTags: allowedTags ? new Set(allowedTags) : null });
  const textDone = performance.now();
  let result;
  if (!text) result = { needsDom: true, reason: rendered.rawHtml ? 'document html' : htmlSearchText.lastFailure };
  else if (text.text.length <= 2 * matchReach(query)) result = { text: text.text, leading: text.leading, trailing: text.trailing };
  else result = { ...countPageMatches(text.text, query, locale, Math.min(from, text.text.length)), leading: text.leading, trailing: text.trailing };
  if (data.returnText && text) result.fullText = text.text;
  result.timing = { references: referencesDone - began, render: renderDone - referencesDone, text: textDone - renderDone,
    count: performance.now() - textDone };
  self.postMessage({ type: 'page-searched', id: data.id, documentId: data.documentId, revision: data.revision,
    sourceStart: data.sourceStart, sourceEnd: data.sourceStart + data.source.length, ...result });
}

async function pageRequestReferences(data) {
  if (streamState || tokens || collectedStreamContext) throw new Error('The Markdown worker is busy');
  if (typeof data.source !== 'string' || data.source.length > MAX_CARRY_CHARS || data.source.includes('\r')
      || !Number.isSafeInteger(data.sourceStart) || data.sourceStart < 0
      || !Number.isSafeInteger(data.sourceStart + data.source.length)
      || !Number.isSafeInteger(data.revision) || data.revision < 0
      || !Array.isArray(data.headings) || !Array.isArray(data.footnotes)
      || !pageReconstructionContext || data.documentId !== pageReconstructionContext.documentId
      || data.revision !== pageReconstructionContext.revision) {
    throw new TypeError('Invalid Markdown page reconstruction request');
  }
  const context = pageReconstructionContext;
  const references = context.referenceStorage
    ? await loadPageReferences({ referenceStorage: context.referenceStorage,
      env: { footnotes: { refs: noteRefsForAssignments(data.footnotes) } } }, data.source,
    () => pageReconstructionContext === context) : context.references;
  if (pageReconstructionContext !== context) throw new Error('The reconstructed Markdown revision changed');
  return { references };
}

function hasDocumentHtml(tokens) {
  for (const token of tokens) {
    if (token.type === 'html_block' || token.type === 'html_inline') return true;
    if (token.children && hasDocumentHtml(token.children)) return true;
  }
  return false;
}

function noteRefsForAssignments(footnotes) {
  const refs = Object.create(null);
  for (const entry of footnotes) {
    if (entry?.label !== null && typeof entry?.label === 'string') refs[`:${entry.label}`] = -1;
  }
  return refs;
}

function annotateSourcePositions(tokens, source, offsets, base) {
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.level !== 0 || !token.map || token.nesting !== 1 || !token.tag) continue;
    const start = offsets[token.map[0]] ?? 0;
    const end = offsets[token.map[1]] ?? source.length;
    token.attrSet('data-md-start', String(base + start));
    token.attrSet('data-md-end', String(base + end));
    const inline = tokens[index + 1];
    if (token.type !== 'paragraph_open' || inline?.type !== 'inline'
        || inline.children?.length !== 1 || inline.children[0].type !== 'text') continue;
    const literal = inline.children[0].content;
    if (literal && start + literal.length <= end && source.startsWith(literal, start)
        && (end === start + literal.length || (end === start + literal.length + 1 && source[end - 1] === '\n'))) {
      token.attrSet('data-md-literal-start', String(base + start));
    }
  }
}

function buildReconstructedHtml(data, references, { inspect = false } = {}) {
  const pageEnv = { references: referenceOverlay(references), footnotes: { refs: noteRefsForAssignments(data.footnotes), list: [] } };
  const lines = data.source.split('\n');
  const offsets = new Array(lines.length + 1);
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    offsets[index] = offset;
    offset += lines[index].length + (index + 1 < lines.length ? 1 : 0);
  }
  offsets[lines.length] = data.source.length;
  const previousLocale = locale;
  const previousTaskLabel = taskLabel;
  const previousBackReferenceLabel = backReferenceLabel;
  const previousStreamState = streamState;
  const previousPageSource = activeStreamPageSource;
  try {
    locale = data.options?.locale || 'en';
    taskLabel = data.options?.taskLabel || 'Task';
    backReferenceLabel = data.options?.backReferenceLabel || 'Back to footnote reference';
    streamState = { mode: 'render', options: data.options || {}, footnoteDefinitions: new Map() };
    activeStreamPageSource = { sourceStart: data.sourceStart, source: data.source, lines, lineOffsets: offsets };
    const pageTokens = parser.parse(data.source, pageEnv);
    // HTML from the document, before decoration adds the renderer's own
    // (task checkboxes, for one).
    const rawHtml = inspect && hasDocumentHtml(pageTokens);
    decorateMarkdown(pageTokens, lines, locale, taskLabel, data.options?.alertLabels || {});
    if (!applyHeadingAssignments(pageTokens, data.headings)
        || !applyFootnoteAssignments(pageTokens, data.footnotes)) {
      throw new Error('Markdown page assignments do not match the source');
    }
    annotateSourcePositions(pageTokens, data.source, offsets, data.sourceStart);
    const html = parser.renderer.render(pageTokens, parser.options, pageEnv);
    return inspect ? { html, rawHtml } : html;
  } finally {
    streamState = previousStreamState;
    activeStreamPageSource = previousPageSource;
    locale = previousLocale;
    taskLabel = previousTaskLabel;
    backReferenceLabel = previousBackReferenceLabel;
  }
}

function begin(source, options) {
  locale = options.locale || 'en';
  backReferenceLabel = options.backReferenceLabel || 'Back to footnote reference';
  taskLabel = options.taskLabel || 'Task';
  plainCodeFences = options.plainCodeFences === true;
  source = source.replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  env = {};
  tokens = parser.parse(source, env);
  decorateMarkdown(tokens, lines, locale, taskLabel, options.alertLabels);
  lineOffsets = new Uint32Array(lines.length);
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    lineOffsets[index] = offset;
    offset += lines[index].length + 1;
  }
  annotateSourcePositions(tokens, source, lineOffsets, 0);
  nextMappedLine = new Int32Array(tokens.length + 1);
  let next = -1;
  nextMappedLine[tokens.length] = next;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token.level === 0 && token.map) next = token.map[0];
    nextMappedLine[index] = next;
  }
  sourceLength = source.length;
  sourceCursor = 0;
  cursor = 0;
  table = null;
  sendNextBatch();
}

self.onmessage = async (event) => {
  try {
    takeSource(event.data);
    if (event.data.type === 'configure-reference-storage') {
      if (!streamState && referenceStoragePattern.test(event.data.name)) {
        referenceStorageName = event.data.name;
      }
    } else if (event.data.type === 'page-context-start') {
      await startPageReconstructionContext(event.data);
    } else if (event.data.type === 'page-context-close') {
      if (pageReconstructionContext?.documentId === event.data.documentId
          && pageReconstructionContext.revision === event.data.revision) {
        pageReconstructionContext.referenceStorage?.close();
        pageReconstructionContext = null;
      }
      self.postMessage({ type: 'page-context-closed', id: event.data.id });
    } else if (event.data.type === 'reconstruct-page') {
      await reconstructPage(event.data);
    } else if (event.data.type === 'search-page') {
      await searchPage(event.data);
    } else if (event.data.type === 'reference-query') {
      await queryRetainedReferences(event.data);
    } else if (event.data.type === 'stream-start') {
      startStream(event.data);
    } else if (event.data.type === 'stream-chunk') {
      await appendStream(event.data);
    } else if (event.data.type === 'stream-resolve-page') {
      await resolveSourcePage(event.data);
    } else if (event.data.type === 'stream-reuse-page') {
      await reuseSourcePage(event.data);
    } else if (event.data.type === 'stream-render-ack') {
      acknowledgeRenderRecord(streamState, event.data.id);
    } else if (event.data.type === 'stream-finish') {
      await finishStream();
    } else if (event.data.type === 'stream-footer-next') {
      sendNextStreamFooter();
    } else if (event.data.type === 'stream-reference-result') {
      finishExternalReferenceRequest(event.data);
    } else if (event.data.type === 'stream-footnote-source') {
      const pending = pendingFootnoteSourceRequests.get(event.data.id);
      if (!pending) return;
      pendingFootnoteSourceRequests.delete(event.data.id);
      if (event.data.error) pending.reject(new Error(String(event.data.error)));
      else if (!Array.isArray(event.data.sources) || event.data.sources.length !== pending.ranges.length
          || event.data.sources.some((source, index) => typeof source !== 'string'
            || source.length !== pending.ranges[index].sourceEnd - pending.ranges[index].sourceStart)) {
        pending.reject(new TypeError('The footnote source response was invalid'));
      } else pending.resolve(event.data.sources);
    } else if (event.data.type === 'stream-cancel') {
      const storage = streamState?.semanticStorage || collectedStreamContext?.semanticStorage;
      rejectPendingFootnoteSourceRequests(streamState, new Error('The Markdown footnote stream was cancelled'));
      finishExternalReferenceRequest({ error: 'The Markdown reference lookup was cancelled' });
      releaseRenderRecord(streamState);
      streamState = null;
      collectedStreamContext = null;
      await storage?.dispose();
      self.postMessage({ type: 'stream-cancelled', id: event.data.id });
    } else if (event.data.type === 'start') {
      const payload = event.data.source;
      const source = typeof Blob !== 'undefined' && payload instanceof Blob ? await payload.text() : payload;
      begin(source, event.data.options || {});
    } else if (event.data.type === 'next' && tokens) {
      sendNextBatch();
    }
  } catch (error) {
    if (event.data.type?.startsWith('stream-')) {
      const storage = streamState?.semanticStorage || collectedStreamContext?.semanticStorage;
      rejectPendingFootnoteSourceRequests(streamState, error);
      releaseRenderRecord(streamState);
      streamState = null;
      collectedStreamContext = null;
      finishExternalReferenceRequest({ error: String(error?.message || error) });
      void storage?.dispose().catch(() => {});
    }
    self.postMessage({ type: 'error', message: String(error?.message || error),
      // Page requests carry their id back so the caller's request settles.
      ...(['reconstruct-page', 'search-page', 'page-context-start'].includes(event.data.type)
        ? { id: event.data.id, documentId: event.data.documentId, revision: event.data.revision } : {}),
      ...(event.data.type === 'reference-query' ? { id: event.data.id } : {}),
      ...(error?.code ? { code: error.code } : {}) });
  }
};
