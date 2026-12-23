'use strict';
// Scan index: the Reader's open path for documents of any size.
//
// Opening a document needs only a few document-wide facts: where pages can be
// cut so each page parses on its own, the reference definitions, and each
// heading's ID (heading IDs depend on every earlier heading and on link
// aliases anywhere in the document). Everything else renders on demand from
// a page's own source.
//
// The scanner reads the source line by line. It cuts pages only where the
// cut cannot change how either side parses: after a blank line, before a
// column-0 line that does not start a list item, outside fenced code and
// HTML blocks that can span blank lines. Between cuts, a group of lines that
// cannot contain a heading, reference definition, link alias, footnote or
// HTML ID needs no parse at all. Column-0 ATX headings are read directly.
// Any other group is block-parsed by markdown-it, alone, to get its facts
// exactly.
//
// Some facts can be defined after the text that depends on them: a link in a
// heading whose reference comes later, a link that names a heading above it,
// a reference to another place in the document, or a footnote label that is
// never defined. When a document has one that matters, finish() returns
// { again: facts } and the caller scans the source once more with those
// facts given; at most three passes settle every document.
//
// A page is about pageChars long. A block longer than maxPageChars becomes
// several pages, each with a `part` saying which piece of the block it is
// (see parsePage): code by lines, a list, quote or table by its items, blocks
// or rows. Each part renders and is searched from its own source like any
// other page. A block that has no such pieces stays one page up to
// maxWholeChars; beyond that it is shown as pieces of running text.
(function (root) {
  const SPACE = 32;
  const TAB = 9;
  const HASH = 35;
  const HEADING_FAST_UNSAFE = /[\\`*_~[\]!<>&:\0\n]/;
  const HTML_SPAN_OPENERS = [
    [/^<(script|pre|style|textarea)(?=(\s|>|$))/i, /<\/(script|pre|style|textarea)>/i],
    [/^<!--/, /-->/],
    [/^<\?/, /\?>/],
    [/^<![A-Za-z]/, />/],
    [/^<!\[CDATA\[/, /\]\]>/],
  ];
  const LOCAL_LINK = /\]\([ \t]*(?:<[ \t]*)?#|\]\([ \t]*$/;
  const ANCHOR_ATTRIBUTE = /\s(?:id|data-section-anchor)="([^"]+)"/g;
  // The length past which a code line wraps in the Reader, as highlighted code
  // does (code-highlighting.js).
  const LONG_CODE_LINE = 2000;
  const MAX_CONTEXT_RANGES_PER_PAGE = 2048;
  // Beyond this many link aliases only those naming a heading are kept, and
  // beyond this many unknown labels in headings the scan repeats unasked.
  const MAX_ALIASES = 65536;
  const LOCAL_HREF = /^#[\w-]+$/;
  const BRACKETED = /\[([^[\]]*)\]/g;
  // Pages with more link aliases than this keep only their sum.
  const MAX_PAGE_ALIAS_PAIRS = 256;
  // An embedded picture's data counts for nothing in a page's length (it
  // makes one element), up to this much data.
  const MAX_DATA_CHARS = 64 * 1024 * 1024;
  const DATA_URI = /data:[\w.+-]+\/[\w.+-]+[;,][\w;=,+/%.~-]*/g;
  // The most source one page can have.
  const MAX_PAGE_SOURCE_CHARS = MAX_DATA_CHARS;
  function dataChars(text) {
    if (text.length < 4096 || text.indexOf('data:') === -1) return 0;
    let total = 0;
    for (const match of text.matchAll(DATA_URI)) total += match[0].length;
    return total;
  }
  // What ends an HTML block that starts with this line, where a blank line
  // does not.
  const htmlCloser = (line) => HTML_SPAN_OPENERS.find(([opener]) => opener.test(line.trimStart()))?.[1] || null;
  const headingSlug = (text) => text.replace(/[^\p{L}\p{N}_ -]/gu, '').replace(/\s+/g, '-');

  const isSpace = (code) => code === SPACE || code === TAB;

  // A footnote definition's opening token records the lines it spans, so its
  // source can be read again for the footer.
  const DEFINITION_MAPS = Symbol.for('markdownVision.footnoteDefinitionMaps');
  function mapFootnoteDefinitions(parser) {
    if (parser[DEFINITION_MAPS]) return;
    parser[DEFINITION_MAPS] = true;
    const rule = parser.block.ruler.__rules__.find((entry) => entry.name === 'footnote_def');
    if (!rule) return;
    const parse = rule.fn;
    parser.block.ruler.at('footnote_def', (state, startLine, endLine, silent) => {
      const first = state.tokens.length;
      const matched = parse(state, startLine, endLine, silent);
      const token = state.tokens[first];
      if (matched && !silent && token?.type === 'footnote_reference_open' && !token.map) token.map = [startLine, state.line];
      return matched;
    }, { alt: [...rule.alt] });
  }
  const hasFootnoteSyntax = (text) => text.indexOf('[^') !== -1 || text.indexOf('^[') !== -1;

  // One pass over a line records which special characters it holds, so each
  // check below scans the line only when its characters are present.
  const F_CARET = 1, F_OPEN = 2, F_CLOSE = 4, F_PAREN = 8, F_EQUALS = 16, F_QUOTE = 32;
  const F_TICK = 64, F_LESS = 128, F_PIPE = 256, F_BANG = 512, F_CR = 1024;
  const LINE_FLAG = new Uint16Array(128);
  for (const [character, flag] of [['^', F_CARET], ['[', F_OPEN], [']', F_CLOSE], ['(', F_PAREN], ['=', F_EQUALS],
    ['"', F_QUOTE], ['`', F_TICK], ['<', F_LESS], ['|', F_PIPE], ['!', F_BANG], ['\r', F_CR]]) {
    LINE_FLAG[character.charCodeAt(0)] = flag;
  }
  function lineFlags(text) {
    let flags = 0;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (code < 128) flags |= LINE_FLAG[code];
    }
    return flags;
  }
  const SETEXT_UNDERLINE = /^(?:=+|-+)[ \t]*$/;
  const mayUnderline = (code) => code === 61 || code === 45;
  const plainLabel = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 160);

  function hash32(text) {
    let value = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 0x01000193);
    }
    return (value >>> 0) || 1;
  }

  // A footnote reference, inline note or definition as 52 bits of its text,
  // for telling whether an edit left a page's notes as they were.
  function noteKey(text) {
    return hash32(text) * 2 ** 20 + (hash32(text.length + '\n' + text) & 0xfffff);
  }

  // The links to a place in the document that name it with plain text, as
  // [lowercase text, anchor]. A heading with that text gets that ID.
  function* localLinks(children) {
    for (let index = 0; index < children.length - 2; index += 1) {
      const link = children[index];
      const label = children[index + 1];
      const href = link.type === 'link_open' && link.attrGet('href');
      if (!href || !LOCAL_HREF.test(href) || label.type !== 'text' || children[index + 2].type !== 'link_close') continue;
      yield [label.content.toLowerCase(), href.slice(1)];
    }
  }

  // Open-addressing set of nonzero 32-bit values.
  class HashSet32 {
    constructor() {
      this.table = new Uint32Array(1024);
      this.size = 0;
    }

    has(value) {
      const mask = this.table.length - 1;
      for (let slot = value & mask; ; slot = (slot + 1) & mask) {
        const entry = this.table[slot];
        if (entry === value) return true;
        if (entry === 0) return false;
      }
    }

    add(value) {
      if ((this.size + 1) * 2 > this.table.length) {
        const previous = this.table;
        this.table = new Uint32Array(previous.length * 2);
        this.size = 0;
        for (const entry of previous) if (entry) this.add(entry);
      }
      const mask = this.table.length - 1;
      for (let slot = value & mask; ; slot = (slot + 1) & mask) {
        const entry = this.table[slot];
        if (entry === value) return;
        if (entry === 0) {
          this.table[slot] = value;
          this.size += 1;
          return;
        }
      }
    }

    get bytes() { return this.table.byteLength; }
  }

  // Exact set of heading IDs. Each ID has one canonical form, prefix plus an
  // optional numeric suffix, so sequential suffixes of a repeated heading
  // ("intro", "intro-1", "intro-2", ...) cost one entry.
  class HeadingIdSet {
    constructor() {
      this.entries = new Map();
      this.bytes = 0;
    }

    // Equivalent to /^(.*)-([1-9]\d{0,8})$/.
    static split(id) {
      const dash = id.lastIndexOf('-');
      const digits = id.length - dash - 1;
      if (dash < 0 || digits < 1 || digits > 9 || id.charCodeAt(dash + 1) === 48) return [id, 0];
      let value = 0;
      for (let index = dash + 1; index < id.length; index += 1) {
        const code = id.charCodeAt(index);
        if (code < 48 || code > 57) return [id, 0];
        value = value * 10 + code - 48;
      }
      return [id.slice(0, dash), value];
    }

    has(id) {
      const [prefix, suffix] = HeadingIdSet.split(id);
      const entry = this.entries.get(prefix);
      if (!entry) return false;
      if (suffix === 0) return entry.bare;
      return suffix <= entry.max || entry.extra?.has(suffix) === true;
    }

    add(id) {
      const [prefix, suffix] = HeadingIdSet.split(id);
      let entry = this.entries.get(prefix);
      if (!entry) {
        entry = { bare: false, max: 0, extra: null };
        this.entries.set(prefix, entry);
        this.bytes += 96 + 2 * prefix.length;
      }
      if (suffix === 0) entry.bare = true;
      else if (suffix === entry.max + 1) {
        entry.max = suffix;
        while (entry.extra?.delete(entry.max + 1)) {
          entry.max += 1;
          this.bytes -= 16;
        }
      } else if (suffix > entry.max && !entry.extra?.has(suffix)) {
        (entry.extra ||= new Set()).add(suffix);
        this.bytes += 16;
      }
    }
  }

  function listMarkerEnd(text, start) {
    const code = text.charCodeAt(start);
    let position = start;
    if (code === 45 || code === 43 || code === 42) position += 1;
    else {
      while (position < text.length && position - start < 9) {
        const digit = text.charCodeAt(position);
        if (digit < 48 || digit > 57) break;
        position += 1;
      }
      if (position === start) return -1;
      const delimiter = text.charCodeAt(position);
      if (delimiter !== 46 && delimiter !== 41) return -1;
      position += 1;
    }
    return position === text.length || isSpace(text.charCodeAt(position)) ? position : -1;
  }

  // The text after leading whitespace and any blockquote or list markers.
  function containerRemainder(text, start) {
    let position = start;
    for (;;) {
      while (position < text.length && isSpace(text.charCodeAt(position))) position += 1;
      if (text.charCodeAt(position) === 62) { position += 1; continue; }
      const marker = listMarkerEnd(text, position);
      if (marker > position) { position = marker; continue; }
      return text.slice(position);
    }
  }

  // Inside a quote, "> - " may underline the paragraph above rather than
  // start a list item (containerRemainder would take the "-" as a marker).
  function quotedUnderline(text, start) {
    let position = start;
    while (position < text.length && (isSpace(text.charCodeAt(position)) || text.charCodeAt(position) === 62)) position += 1;
    return mayUnderline(text.charCodeAt(position)) && SETEXT_UNDERLINE.test(text.slice(position));
  }

  function fenceOpener(text, indent) {
    const code = text.charCodeAt(indent);
    if (code !== 96 && code !== 126) return null;
    let end = indent;
    while (text.charCodeAt(end) === code) end += 1;
    if (end - indent < 3) return null;
    if (code === 96 && text.indexOf('`', end) !== -1) return null;
    return { code, length: end - indent };
  }

  function closesFence(text, fence) {
    let position = 0;
    while (position < 3 && text.charCodeAt(position) === SPACE) position += 1;
    const start = position;
    while (text.charCodeAt(position) === fence.code) position += 1;
    if (position - start < fence.length) return false;
    while (position < text.length && isSpace(text.charCodeAt(position))) position += 1;
    return position === text.length;
  }

  // markdown-it's ATX heading rule for a line with no indentation.
  function atxHeading(text) {
    let position = 0;
    let level = 1;
    let code = text.charCodeAt(++position);
    while (code === HASH && position < text.length && level <= 6) {
      level += 1;
      code = text.charCodeAt(++position);
    }
    if (level > 6 || (position < text.length && !isSpace(code))) return null;
    let end = text.length;
    while (end > position && isSpace(text.charCodeAt(end - 1))) end -= 1;
    let closing = end;
    while (closing > position && text.charCodeAt(closing - 1) === HASH) closing -= 1;
    if (closing > position && isSpace(text.charCodeAt(closing - 1))) end = closing;
    return { level, content: text.slice(position, end).replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, '') };
  }

  class MarkdownScanIndex {
    // A region scan (after an edit) starts at a page boundary, startOffset,
    // with the document's references, and may stop at the first offset where
    // cutAt(offset) is true and a page can be cut there: from that line on,
    // the document parses as it did before the edit (converged).
    constructor({ parser, headingText, pageChars, maxPageChars, partChars = null, maxWholeChars = 4 * 1024 * 1024,
      plainCode = null, maxReferenceBytes = 512 * 1024 * 1024,
      maxHeadingIdBytes = 512 * 1024 * 1024, maxFootnoteBytes = 1024 * 1024 * 1024, onPage,
      startOffset = 0, references = null, aliases = null, noteAliases = null, cutAt = null, maxContextRanges = MAX_CONTEXT_RANGES_PER_PAGE,
      facts = null }) {
      // What an earlier pass over the whole document found (finish().again):
      // its references, the defined footnote labels and, once they are
      // final, the link aliases.
      this.facts = facts;
      // A scan of part of a document gives up where the whole one repeats.
      this.partial = startOffset !== 0 || references !== null || aliases !== null || cutAt !== null;
      // A whole-document scan bounds the ranges it keeps per page; a caller
      // that classifies one page on demand (the editor) keeps them all.
      this.maxContextRanges = maxContextRanges;
      mapFootnoteDefinitions(parser);
      this.parser = parser;
      this.maxFootnoteBytes = maxFootnoteBytes;
      // Footnote numbers follow the order of first references. A label's
      // definition may come after its references, so each new label or
      // inline note takes the next ordinal; finish() numbers the ordinals
      // whose labels are defined.
      this.noteLabels = new Map();
      this.noteOrdinals = [];
      this.noteDefinitions = new Map();
      this.noteBytes = 0;
      this.headingText = headingText;
      this.pageChars = pageChars;
      this.maxPageChars = maxPageChars;
      this.partChars = partChars || Math.max(1, Math.min(maxPageChars >> 1, 64 * 1024));
      this.maxWholeChars = Math.max(maxPageChars, maxWholeChars);
      // The long list, quote or table, code block, or running text whose
      // parts are being made.
      this.block = null;
      this.code = null;
      this.text = null;
      this.maxReferenceBytes = maxReferenceBytes;
      this.maxHeadingIdBytes = maxHeadingIdBytes;
      this.onPage = onPage;
      this.eligible = true;
      this.reason = '';
      this.references = facts ? facts.references : Object.assign(Object.create(null), references || {});
      // Labels of references to a place in the document, whose links can
      // name a heading without "](".
      this.localLabels = null;
      for (const label in this.references) {
        if (LOCAL_HREF.test(this.references[label]?.href || '')) (this.localLabels ||= new Set()).add(label);
      }
      this.cutAt = cutAt;
      this.converged = null;
      this.referenceCount = 0;
      this.referenceBytes = 0;
      // A region scan is given the document's aliases and changes none; an
      // alias it cannot tell is null (see mergeRegionAliases).
      const givenAliases = aliases || facts?.aliases;
      this.fixedAliases = givenAliases instanceof Map;
      this.aliases = this.fixedAliases ? givenAliases : new Map();
      // Too many aliases: only those whose text (hash) is a heading's.
      this.aliasFilter = facts?.aliasFilter || null;
      this.aliasOverflow = false;
      // A link named a heading that already had its ID.
      this.aliasLate = false;
      // The document's link aliases inside footnote definitions (hashes), for a
      // region scan: a heading with such a text needs the whole document.
      this.fixedNoteAliases = noteAliases?.length ? new Set(noteAliases) : null;
      this.headingTexts = new HashSet32();
      this.usedIds = new HeadingIdSet();
      this.nextSuffix = new Map();
      this.missedHeadingKeys = new Set();
      this.missedOverflow = false;
      this.fastText = new Map();
      // The line so far, in the pieces it arrived in.
      this.carry = [];
      this.carryLength = 0;
      this.carryCheckAt = maxPageChars;
      this.offset = startOffset;
      this.pages = 0;
      this.pageStart = startOffset;
      this.lineNumber = 0;
      this.page = this._newPage();
      this.group = this._newGroup();
      this.prevBlank = true;
      this.span = null;
      // The whole document is one code block (a JSON file).
      if (plainCode) this.code = this._newCode(null, plainCode, startOffset);
    }

    _newPage() {
      return { weight: 0, firstLine: this.lineNumber, headings: [], anchors: [], ranges: [], footnotes: [], overflow: false,
        accessibility: null, label: '', referenceDefinitions: 0, aliasPairs: [], aliasSum: 0, aliasedHeadings: [], noteKeys: [] };
    }

    _newGroup() {
      return { lines: [], sizes: [], weight: 0, drainAt: 0, prefix: null, firstLine: this.lineNumber, start: this.offset, complex: false, containerSeen: false,
        htmlMaybe: false, uncertain: false, verifyAfter: 0, fence: null, previousBlank: true, natives: [] };
    }

    ineligible(reason) {
      if (!this.eligible) return;
      this.eligible = false;
      this.reason = reason;
      this.page = this.group = null;
      this.references = this.aliases = this.usedIds = this.nextSuffix = this.fastText = null;
      this.missedHeadingKeys = this.headingTexts = null;
      this.noteLabels = this.noteOrdinals = this.noteDefinitions = null;
    }

    push(text) {
      if (!this.eligible || this.converged !== null) return;
      let position = 0;
      for (;;) {
        const newline = text.indexOf('\n', position);
        if (newline < 0) break;
        this._line(this._takeCarry(text.slice(position, newline)), true);
        if (!this.eligible || this.converged !== null) return;
        position = newline + 1;
      }
      if (position < text.length) {
        this.carry.push(text.slice(position));
        this.carryLength += text.length - position;
        if (this.code || this.text ? this.carryLength > this.partChars : this.carryLength > this.carryCheckAt) this._longLine();
      }
    }

    _takeCarry(rest = '') {
      if (!this.carryLength) return rest;
      const line = this.carry.join('') + rest;
      this.carry = [];
      this.carryLength = 0;
      this.carryCheckAt = this.maxPageChars;
      return line;
    }

    // A line that has not ended yet is already long: parts of code and text
    // are made as it arrives, and any other line becomes text once it is too
    // long to be a page.
    _longLine() {
      const line = this._takeCarry();
      if (!this.code && !this.text) {
        const data = dataChars(line);
        if (line.length - data <= this.maxWholeChars && line.length <= MAX_DATA_CHARS) {
          this.carry = [line];
          this.carryLength = line.length;
          this.carryCheckAt = line.length + this.maxPageChars;
          return;
        }
      }
      if (!this.code && !this.text && !this._continueOpenBlock()) {
        this._finishGroup();
        if (!this.eligible || this.converged !== null) return;
        this._emitPage(this.offset);
        const tokens = [];
        this.parser.block.parse(line.slice(0, 4096), this.parser, { references: Object.create(null) }, tokens);
        const type = tokens[0]?.type;
        const closer = type === 'html_block' ? htmlCloser(line) : null;
        this._beginText(type === 'html_block' || type === 'code_block' ? 'source' : 'inline', type === 'paragraph_open' ? 'paragraph'
          : type === 'code_block' ? 'code' : closer ? 'closer' : type === 'html_block' ? 'blank' : 'line');
        this.text.closer = closer;
      }
      if (!this.eligible || this.converged !== null) return;
      if (this.text && !this.text.midLine && !this.text.first
          && (!line.trim() ? line.length <= this.maxPageChars : this._textEnds(line, false))) {
        // Blank so far, or the start of something else.
        if (line.trim()) this._endText();
        this.carry = [line];
        this.carryLength = line.length;
        return;
      }
      // Half a surrogate pair waits for the other; so does a line that may
      // yet close the code block.
      const last = line.charCodeAt(line.length - 1);
      const take = line.length - (last >= 0xd800 && last <= 0xdbff ? 1 : 0);
      if (this.code ? this.code.fence && !this.code.midLine && line.length <= this.maxPageChars && /^ {0,3}[`~]*[ \t]*$/.test(line)
        : take === 0) {
        this.carry = [line];
        this.carryLength = line.length;
        return;
      }
      if (this.code) this._codeText(line.slice(0, take));
      else {
        this.text.midLine = true;
        const seen = this.text.tail + line.slice(0, take);
        // Closed on this line, which is the text's last.
        if (this.text.closer?.test(seen)) { this.text.closer = null; this.text.ends = 'line'; }
        this.text.tail = seen.slice(-16);
        this._addText(line.slice(0, take));
      }
      if (take < line.length) {
        this.carry = [line.slice(take)];
        this.carryLength = line.length - take;
      }
    }

    finish() {
      if (!this.eligible) return null;
      if (this.converged === null) {
        if (this.carryLength || this.offset === 0) this._line(this._takeCarry(), false);
        if (!this.eligible) return null;
        if (this.converged === null) {
          this._finishGroup();
          if (this.eligible && this.converged === null) this._emitPage(this.offset);
        }
      }
      if (!this.eligible) return null;
      const unsettled = this.facts ? null : this._unsettledFact();
      if (unsettled) {
        if (this.partial) { this.ineligible(unsettled); return null; }
        return { again: { reason: unsettled, references: this.references, notes: new Set(this.noteDefinitions.keys()),
          aliasFilter: this.aliasOverflow ? this.headingTexts : null, aliases: null } };
      }
      const footnotes = this._numberFootnotes();
      const noteAliases = this._shownNoteAliases(footnotes);
      if (!this.fixedAliases) {
        // The document's last alias for a text counts, and its notes come last.
        for (const [text, anchor] of noteAliases) {
          if (!this.headingTexts.has(hash32(text)) || this.aliases.get(text) === anchor) continue;
          this.aliases.set(text, anchor);
          this.aliasLate = true;
        }
        if (this.aliasLate) {
          return { again: { reason: 'heading aliases', references: this.references,
            notes: this.facts?.notes || new Set(this.noteDefinitions.keys()), aliasFilter: this.aliasFilter,
            aliases: this.aliases } };
        }
      } else if (this.partial && noteAliases.some(([text]) => this.headingTexts.has(hash32(text)))) {
        this.ineligible('heading aliases');
        return null;
      }
      const noteHeadings = this._numberNoteHeadings(footnotes);
      return { pages: this.pages, references: this.references, length: this.offset, footnotes, noteHeadings,
        converged: this.converged, aliases: this.aliases.size + noteAliases.length,
        // A region scan needs every alias, also those no heading has yet.
        aliasMap: this.aliasFilter ? null : this.aliases,
        noteAliases: noteAliases.length ? noteAliases.map(([text]) => hash32(text)) : null };
    }

    // Why this pass read something before the fact it depends on, or null.
    _unsettledFact() {
      if (this.missedOverflow) return 'heading references';
      for (const key of this.missedHeadingKeys) if (this.references[key] !== undefined) return 'heading references';
      if (!this.localLabels) {
        for (const label in this.references) if (LOCAL_HREF.test(this.references[label]?.href || '')) return 'local references';
      }
      for (const [label, note] of this.noteLabels) if (note.risky && !this.noteDefinitions.has(label)) return 'footnotes';
      return this.aliasOverflow ? 'heading aliases' : null;
    }

    // The headings in the notes the document shows take their IDs after every
    // heading of the body, in footer order. Returns whether there are any.
    _numberNoteHeadings(footnotes) {
      let found = false;
      for (const item of footnotes?.items || []) {
        item.headings = item.headings?.map(({ line, text, slug, shortId }) => {
          found = true;
          const { id, section } = this._allocateId(this.aliases.get(text) || slug || 'section', shortId);
          return { line, id, section };
        }) || null;
      }
      return found;
    }

    // The link aliases in the notes the document shows, in footer order.
    _shownNoteAliases(footnotes) {
      const aliases = [];
      for (const item of footnotes?.items || []) {
        for (const alias of item.aliases || []) aliases.push(alias);
        item.aliases = undefined;
      }
      return aliases;
    }

    // Numbers every ordinal whose label is defined; inline notes always
    // count. A reference to a label that is never defined is plain text, so
    // its ordinal gets -1. The first pass parses such a reference as a
    // footnote; that changes nothing else except in a heading or a link,
    // which the label's risky flag records.
    _numberFootnotes() {
      if (!this.noteOrdinals.length) return null;
      const ids = new Int32Array(this.noteOrdinals.length);
      const items = [];
      for (let ordinal = 0; ordinal < this.noteOrdinals.length; ordinal += 1) {
        const entry = this.noteOrdinals[ordinal];
        if (typeof entry === 'string') {
          const definition = this.noteDefinitions.get(entry);
          if (!definition) { ids[ordinal] = -1; continue; }
          items.push({ label: entry, count: this.noteLabels.get(entry).count,
            sourceStart: definition.sourceStart, sourceEnd: definition.sourceEnd, line: definition.line,
            refs: definition.refs, aliases: definition.aliases, headings: definition.headings });
        } else items.push({ label: null, content: entry.content, refs: entry.refs, aliases: entry.aliases });
        ids[ordinal] = items.length - 1;
      }
      return { ids, items };
    }

    _line(raw, terminated) {
      if (!this.eligible) return;
      if (this.code) { this._codeLine(raw, raw.length + (terminated ? 1 : 0)); return; }
      if (this.text && this._textLine(raw, terminated)) return;
      const lineStart = this.offset;
      const lineLength = raw.length + (terminated ? 1 : 0);
      let body = raw.charCodeAt(raw.length - 1) === 13 ? raw.slice(0, -1) : raw;
      const flags = lineFlags(body);
      if (flags & F_CR) { this.ineligible('carriage returns'); return; }
      let first = 0;
      while (first < body.length && isSpace(body.charCodeAt(first))) first += 1;
      const blank = first === body.length;
      const spacesOnly = first === 0 || /^ +$/.test(body.slice(0, first));
      const indent = spacesOnly ? first : 4;

      // Cut before this line when nothing before it can continue into it.
      // In an uncertain group (HTML blocks, fences inside list items) the
      // span tracker can be wrong, so cut only where a page cut is due and
      // markdown-it confirms that a new top-level block starts here.
      if (this.prevBlank && first === 0 && !blank && listMarkerEnd(body, 0) < 0 && this.group.lines.length) {
        // A region scan converges at an old page start where a page can be
        // cut: the rest of the document is unchanged and parses as before.
        if (this.cutAt && !this.group.uncertain && !this.span && this.cutAt(lineStart)) {
          this._finishGroup();
          // (Lines read again can converge earlier.)
          if (!this.eligible || this.converged !== null) return;
          this._emitPage(lineStart);
          if (!this.eligible) return;
          this.converged = lineStart;
          return;
        }
        const pageDue = lineStart - this.pageStart >= this.pageChars;
        let cut = !this.group.uncertain && !this.span;
        if (this.group.uncertain && pageDue && lineStart >= this.group.verifyAfter) {
          cut = this._startsRootBlock(this.group, body);
          if (!cut) this.group.verifyAfter = lineStart + 64 * 1024;
        }
        if (cut) {
          this._finishGroup();
          if (!this.eligible || this.converged !== null) return;
          if (pageDue) {
            this._emitPage(lineStart);
            if (!this.eligible) return;
          }
          this.group = this._newGroup();
          this.span = null;
        }
      }

      const group = this.group;
      const lineIndex = group.lines.length;
      group.lines.push(body);
      group.sizes.push(lineLength);
      this._classify(body, first, indent, blank, lineIndex, lineStart, flags);
      this._trackSpans(body, indent, blank);
      group.previousBlank = blank;
      this.prevBlank = blank;
      this.offset += lineLength;
      this.lineNumber += 1;
      const weight = lineLength - dataChars(body);
      group.weight += weight;
      this.page.weight += weight;
      if (this.page.weight > this.maxPageChars || this.offset - this.pageStart > MAX_DATA_CHARS) {
        // The blocks before the open group are a page of their own.
        if (group.start > this.pageStart) this._emitPage(group.start);
        if (this._tooLong(group) && this.offset >= group.drainAt) this._drain(false);
      }
    }

    _tooLong(group) {
      return group.weight > this.maxPageChars || this.offset - group.start > MAX_DATA_CHARS;
    }

    // Closes the open group, whose last block ends here.
    _finishGroup() {
      for (;;) {
        if (this.code) {
          this._emitCode(true, this.offset);
          this.code = null;
          this.group = this._newGroup();
        }
        if (this.text) this._endText();
        const { group } = this;
        if (!group?.lines.length) return;
        if (!this.block && !this._tooLong(group)) { this._closeGroup(); return; }
        if (group.start > this.pageStart) this._emitPage(group.start);
        this._drain(true);
        if (!this.eligible || this.converged !== null) return;
      }
    }

    // Makes pages of a group too long to be one page, as far as its blocks
    // are settled: the last block, or the last item of a list, can still
    // grow unless this is the group's end (final).
    _drain(final) {
      while (this.eligible && this.converged === null && this.group?.lines.length) {
        const { group, block } = this;
        if (!this._tooLong(group) && !(final && block)) return;
        const tokens = [];
        this.parser.block.parse((block?.prefix || '') + group.lines.join('\n') + '\n', this.parser,
          { references: Object.create(null) }, tokens);
        const skip = block?.prefix ? 2 : 0;
        const count = group.lines.length;
        const roots = tokens.filter((token) => token.level === 0 && token.nesting !== -1 && token.map);
        const first = roots[0];
        const firstLine = first ? Math.max(0, first.map[0] - skip) : count;
        if (firstLine > 0) {
          // Blank lines and reference definitions come before any block.
          const end = this._definitionsEnd(group, firstLine, Boolean(first) || final);
          if (!end) break;
          this._emitLines(end, null);
          this.block = null;
          continue;
        }
        // The first block ends where another starts, or a definition (which
        // makes no block).
        const ended = first.map[1] - skip;
        const resumes = first.type === 'code_block' || first.type === 'bullet_list_open' || first.type === 'ordered_list_open';
        const next = roots.length > 1 ? Math.min(ended, roots[1].map[0] - skip)
          : group.lines.slice(ended).some((line) => line.trim() || !resumes) ? ended
            : final || (first.type === 'html_block' && htmlCloser(group.lines[0])?.test(group.lines[ended - 1])) ? count : null;
        const starts = this._childStarts(tokens, first, skip, next ?? count);
        const weight = next === null ? Infinity : this._linesWeight(group, 0, next);
        if (next !== null && weight <= (starts.length ? this.maxPageChars : this.maxWholeChars)
            && this._linesSize(group, 0, next) <= MAX_DATA_CHARS) {
          if (block) {
            this._emitBlockPart(next, tokens, true);
            this.block = null;
          } else {
            // With any settled blocks after it that fit the page.
            let end = next;
            for (const root of roots.slice(1)) {
              if (this._linesWeight(group, 0, root.map[0]) > this.partChars) break;
              end = root.map[0];
            }
            this._emitLines(end, null);
          }
          continue;
        }
        if (first.type === 'fence') { this._beginCode(first); return; }
        if (starts.length) {
          if (!block) {
            // Later parts of a table get its column count and alignment from
            // an inert header; its own would repeat links and footnotes.
            const columns = tokens.filter((token) => token.type === 'th_open' && token.level === 3).length;
            this.block = { type: first.type, ordinal: first.type === 'ordered_list_open' ? Number(first.attrGet('start') ?? 1) : null,
              prefix: null, nextPrefix: first.type === 'table_open' ? '|' + 'x|'.repeat(columns) + '\n' + group.lines[1] + '\n' : null,
              first: true, loose: false };
          }
          let size = 0;
          let from = 0;
          let made = 0;
          const cuts = [];
          for (const start of starts) {
            size = this._linesWeight(group, from, start);
            if (size < this.partChars) continue;
            cuts.push(start);
            from = start;
          }
          if (!cuts.length) cuts.push(starts[starts.length - 1]);
          for (const cut of cuts) {
            this._emitBlockPart(cut - made, tokens, false, starts.filter((start) => start > made && start < cut).length + 1);
            made = cut;
            if (!this.eligible) return;
          }
          continue;
        }
        if (group.weight > this.maxWholeChars || this.offset - group.start > MAX_DATA_CHARS) {
          this._blockAsText(first, next);
          if (this.text || this.code) return;
          continue;
        }
        break;
      }
      if (this.group) this.group.drainAt = this.offset + (this.maxPageChars >> 2);
    }

    // The lines where a list's items, a quote's blocks or a table's rows
    // start, after the first one.
    _childStarts(tokens, root, skip, end) {
      const table = root.type === 'table_open';
      const quote = root.type === 'blockquote_open';
      if (!table && !quote && root.type !== 'bullet_list_open' && root.type !== 'ordered_list_open') return [];
      const starts = [];
      for (const token of tokens) {
        if (!token.map || token.nesting === -1 || token.map[0] >= root.map[1]) continue;
        if (table ? token.type !== 'tr_open' || token.level !== 2 : quote ? token.level !== 1
          : token.type !== 'list_item_open' || token.level !== 1) continue;
        const line = token.map[0] - skip;
        if (line <= (starts.length ? starts[starts.length - 1] : 0) || line >= end) continue;
        if (quote && !/^ {0,3}>/.test(this.group.lines[line])) continue;
        starts.push(line);
      }
      return starts;
    }

    _linesWeight(group, from, to) {
      let weight = 0;
      for (let index = from; index < to; index += 1) {
        weight += group.sizes[index] - (group.sizes[index] < 4096 ? 0 : dataChars(group.lines[index]));
      }
      return weight;
    }

    _linesSize(group, from, to) {
      let size = 0;
      for (let index = from; index < to; index += 1) size += group.sizes[index];
      return size;
    }

    // Where a page of reference definitions, the group's first `end` lines,
    // can end: there if they fit (and nothing more can join them), else
    // before a line that starts a definition.
    _definitionsEnd(group, end, settled) {
      let size = 0;
      let cut = 0;
      for (let index = 0; index < end; index += 1) {
        if (index && /^ {0,3}\[[^\]]+\]:/.test(group.lines[index]) && /\]:[ \t]*\S/.test(group.lines[index - 1])) {
          if (size > this.partChars && cut) return cut;
          cut = index;
        }
        size += group.sizes[index];
      }
      return settled && (size <= this.partChars || !cut) ? end : cut;
    }

    // Makes a page of the group's first `count` lines.
    _emitLines(count, part, prefix = null) {
      const { group } = this;
      const size = this._linesSize(group, 0, count);
      const weight = this._linesWeight(group, 0, count);
      const lines = { ...group, lines: group.lines.slice(0, count), sizes: group.sizes.slice(0, count), prefix, natives: [] };
      const end = group.start + size;
      // What is left is read again in full when its turn comes.
      this.group = { ...group, lines: group.lines.slice(count), sizes: group.sizes.slice(count), start: end,
        firstLine: group.firstLine + count, weight: group.weight - weight, drainAt: 0, complex: true, natives: [] };
      this.page.firstLine = lines.firstLine;
      this._parseGroup(lines);
      if (!this.eligible) return;
      this._labelPage(lines);
      this._emitPage(end, part);
    }

    _emitBlockPart(count, tokens, done, items = 0) {
      const { block } = this;
      const list = block.type === 'bullet_list_open' || block.type === 'ordered_list_open';
      // One item followed by a blank line spaces out the whole list.
      if (list) {
        const end = tokens.find((token) => token.level === 0 && token.map)?.map[1];
        block.loose ||= tokens.some((token) => token.type === 'paragraph_open' && token.level === 2 && !token.hidden && token.map[0] < end)
          || (!done && !this.group.lines[count - 1].trim());
      }
      this._emitLines(count, { kind: list ? 'list' : block.type === 'table_open' ? 'table' : 'quote', first: block.first, done,
        ...(block.ordinal === null ? {} : { ordinal: block.ordinal }), ...(block.prefix ? { prefix: block.prefix } : {}),
        ...(done && block.loose ? { loose: true } : {}) }, block.prefix);
      block.first = false;
      block.prefix = block.nextPrefix;
      if (block.ordinal !== null) block.ordinal += items;
    }

    // Where the last block so far is code or HTML that has not been closed,
    // makes it the long code or text that the next characters belong to.
    _continueOpenBlock() {
      const { group, block } = this;
      if (!group.lines.length) return false;
      const tokens = [];
      this.parser.block.parse((block?.prefix || '') + group.lines.join('\n') + '\n', this.parser,
        { references: Object.create(null) }, tokens);
      const last = tokens.filter((token) => token.level === 0 && token.nesting !== -1 && token.map).pop();
      if (last?.type !== 'fence' && last?.type !== 'html_block') return false;
      const line = last.map[0] - (block?.prefix ? 2 : 0);
      const ended = last.map[1] - (block?.prefix ? 2 : 0);
      const opener = group.lines[line];
      const closer = last.type === 'html_block' ? htmlCloser(opener) : null;
      if (ended < group.lines.length || (last.type === 'fence'
        ? ended - line > 1 && closesFence(group.lines[ended - 1], fenceOpener(opener, opener.length - opener.trimStart().length))
        : closer && group.lines.slice(line).some((text) => closer.test(text)))) return false;
      const { offset } = this;
      const lineNumber = this.lineNumber;
      const start = group.start + this._linesSize(group, 0, line);
      if (line > 0) {
        this.group = { ...group, lines: group.lines.slice(0, line), sizes: group.sizes.slice(0, line),
          weight: this._linesWeight(group, 0, line), complex: true, natives: [] };
        this.offset = start;
        this.lineNumber = group.firstLine + line;
        this._finishGroup();
        if (!this.eligible) return true;
      }
      this.block = null;
      this._emitPage(start);
      this.page = this._newPage();
      this.offset = offset;
      this.lineNumber = lineNumber;
      this.group = { ...this._newGroup(), lines: group.lines.slice(line), sizes: group.sizes.slice(line), start,
        firstLine: group.firstLine + line };
      if (last.type === 'fence') this._beginCode(last);
      else this._blockAsText(last, null);
      return Boolean(this.code || this.text);
    }

    // Goes back to the group's line `from` and reads the lines again.
    _replay(group, from) {
      this.offset = group.start + this._linesSize(group, 0, from);
      this.lineNumber = group.firstLine + from;
      this.span = null;
      this.prevBlank = true;
      if (!this.code && !this.text) {
        this.page = this._newPage();
        this.group = this._newGroup();
      }
      for (let index = from; index < group.lines.length && this.eligible && this.converged === null; index += 1) {
        const extra = group.sizes[index] - group.lines[index].length;
        this._line(extra > 1 ? group.lines[index] + '\r' : group.lines[index], extra > 0);
      }
    }

    _newCode(fence, info, bodyStart) {
      return { fence, info, bodyStart, size: 0, visible: 0, first: true, midLine: false, newline: false, cuts: [],
        lineLength: 0, long: false };
    }

    _beginCode(token) {
      const { group } = this;
      const opener = group.lines[0];
      const indent = opener.length - opener.trimStart().length;
      this.code = this._newCode({ ...fenceOpener(opener, indent), indent },
        token.info.trim().split(/\s+/, 1)[0].slice(0, 80), group.start + group.sizes[0]);
      this._replay(group, 1);
    }

    _codeLine(raw, length) {
      const { code } = this;
      // (Nor are spaces at the document's very end a line of the code.)
      if (code.fence && !code.midLine && (closesFence(raw.charCodeAt(raw.length - 1) === 13 ? raw.slice(0, -1) : raw, code.fence)
          || (length === raw.length && !raw.trim()))) {
        const end = this.offset;
        this.offset += length;
        this.lineNumber += 1;
        this._emitCode(true, end);
        this.code = null;
        this.prevBlank = true;
        this.group = this._newGroup();
        return;
      }
      this._codeText(raw, length);
      // A piece with a long line wraps (see the Reader); one with part of a
      // line cut in two has one too.
      if (code.lineLength > LONG_CODE_LINE) code.long = true;
      code.lineLength = 0;
      code.midLine = false;
      code.newline = length > raw.length;
      this.lineNumber += 1;
    }

    _codeText(text, length = text.length) {
      const { code } = this;
      code.lineLength += text.length;
      // A long line is cut inside, but not inside a character.
      for (let from = 0; text.length - from > 2 * this.partChars || from;) {
        if (code.size >= this.partChars) this._cutCode();
        if (text.length - from <= 2 * this.partChars) { length -= from; break; }
        const end = from + this.partChars - ((text.charCodeAt(from + this.partChars - 1) & 0xfc00) === 0xd800 ? 1 : 0);
        code.size = this.partChars;
        this.offset += end - from;
        code.midLine = true;
        from = end;
      }
      if (code.size >= this.partChars) this._cutCode();
      code.size += length;
      this.offset += length;
      code.midLine = true;
      code.newline = false;
    }

    // Ends a part here. A document that is all code stays one page while it
    // is short enough (its language can then be highlighted).
    _cutCode() {
      const { code } = this;
      code.cuts.push({ offset: this.offset, midLine: code.midLine, long: code.long });
      code.size = 0;
      code.long = false;
      if (!code.fence && code.first && this.offset - code.bodyStart <= this.maxPageChars) return;
      const { cuts } = code;
      code.cuts = [];
      for (const cut of cuts) this._emitCode(false, cut.offset, cut.midLine, cut.long);
    }

    _emitCode(done, bodyEnd, midLine = false, long = this.code.long) {
      const { code } = this;
      if (done && code.cuts.length && this.offset - code.bodyStart > this.maxPageChars) {
        const { cuts } = code;
        code.cuts = [];
        for (const cut of cuts) this._emitCode(false, cut.offset, cut.midLine, cut.long);
      }
      const start = this.pageStart;
      const end = done ? this.offset : bodyEnd;
      if (end <= start) return;
      const { page } = this;
      page.overflow = false;
      page.ranges = [{ start, end, kind: 'code' }];
      if (code.bodyStart > start) page.ranges.push({ start, end: code.bodyStart, kind: 'fence-open' });
      if (bodyEnd < end) page.ranges.push({ start: bodyEnd, end, kind: 'fence-close' });
      this._emitPage(end, { kind: 'code', first: code.first, done, info: code.info, indent: code.fence?.indent || 0,
        bodyOffset: code.bodyStart - start, bodyLength: bodyEnd - code.bodyStart, visibleStart: code.visible,
        ...(code.continues ? { midLine: true } : {}), ...(long || midLine || code.continues ? { longLines: true } : {}),
        ...(done ? { terminalNewline: code.newline } : {}) });
      code.continues = midLine;
      code.visible += bodyEnd - code.bodyStart;
      code.bodyStart = bodyEnd;
      code.first = false;
    }

    // Shows a block too long for one page, and without pieces of its own, as
    // running text: a paragraph keeps its inline formatting, anything else is
    // shown as it is written. next is the line where the block ends, if known.
    _blockAsText(root, next) {
      const { group } = this;
      this.block = null;
      const paragraph = root.type === 'paragraph_open';
      const closer = root.type === 'html_block' ? htmlCloser(group.lines[0]) : null;
      // A list's next item ends a long one.
      this._beginText(paragraph ? 'inline' : 'source', paragraph ? 'paragraph' : closer ? 'closer' : root.type === 'code_block' ? 'code'
        : root.type === 'bullet_list_open' || root.type === 'ordered_list_open' ? 'item' : root.type === 'html_block' ? 'blank'
          : root.type === 'blockquote_open' ? 'quote' : 'unindented');
      this.text.closer = closer;
      // A footnote's definition does not end a quoted paragraph.
      this.text.lazyNotes = !/^(?:`{3}|~{3}|<)/.test(containerRemainder(group.lines[0].slice(0, 4096), 0));
      const end = next ?? group.lines.length;
      this.offset = group.start;
      for (let index = 0; index < end; index += 1) {
        const extra = group.sizes[index] - group.lines[index].length;
        this._addText(group.lines[index] + (extra > 1 ? '\r\n' : extra > 0 ? '\n' : ''));
      }
      this.lineNumber = group.firstLine + end;
      if (next === null) return;
      this._endText();
      this._replay(group, end);
    }

    _beginText(kind, ends) {
      this.page = this._newPage();
      this.text = { kind, ends, closer: null, lazyNotes: false, tail: '', previous: null, first: true, midLine: false, buffer: '' };
    }

    // Takes a line into the running text, or returns false when the text
    // ended before it.
    _textLine(raw, terminated) {
      const { text } = this;
      const body = raw.charCodeAt(raw.length - 1) === 13 ? raw.slice(0, -1) : raw;
      const blank = !text.midLine && !body.trim();
      const { midLine, previous } = text;
      text.midLine = false;
      text.previous = midLine || blank ? null : raw;
      if (!midLine && this._textEnds(body, blank)) {
        this._endText();
        return false;
      }
      if (text.ends === 'paragraph' && previous && this._startsTable(previous, body)) {
        // The line before was the header of a table.
        const length = previous.length + 1;
        text.buffer = text.buffer.slice(0, -length);
        this.offset -= length;
        this.lineNumber -= 1;
        this._endText();
        this._line(previous, true);
        return false;
      }
      this.prevBlank = blank;
      this._addText(raw + (terminated ? '\n' : ''));
      this.lineNumber += 1;
      const tail = text.tail + body;
      text.tail = '';
      if (text.ends === 'line' || text.closer?.test(tail)) this._endText();
      return true;
    }

    _startsTable(header, body) {
      if (!/^ {0,3}[|:-][-:| \t]*$/.test(body) || header.length >= this.text.buffer.length) return false;
      const tokens = [];
      this.parser.block.parse('x\n' + header + '\n' + body + '\n', this.parser, { references: Object.create(null) }, tokens);
      return tokens.some((token) => token.type === 'table_open');
    }

    // Whether the running text ends before the line that starts like this.
    _textEnds(body, blank) {
      switch (this.text.ends) {
        case 'paragraph': return blank || this._endsParagraph(body);
        case 'blank': return blank;
        case 'code': return !blank && /^ {0,3}\S/.test(body);
        case 'item': return !blank && /^ ?\S/.test(body)
          && (this.prevBlank || listMarkerEnd(body, 0) >= 0 || this._endsParagraph(body));
        case 'quote': return !blank && /^ {0,3}\S/.test(body)
          && (this.prevBlank || (!/^ {0,3}>/.test(body) && !(this.text.lazyNotes && /^ {0,3}\[\^/.test(body)) && this._endsParagraph(body)));
        case 'unindented': return !blank && /^ {0,3}\S/.test(body) && (this.prevBlank || this._endsParagraph(body));
        default: return false;
      }
    }

    // Whether a paragraph ends before this line (a heading, a list, ...).
    _endsParagraph(body) {
      if (!/^ {0,3}[^\s\p{L}]/u.test(body)) return false;
      const tokens = [];
      this.parser.block.parse('x\n' + body.slice(0, 4096) + '\n', this.parser, { references: Object.create(null) }, tokens);
      return tokens.length !== 3 || tokens[0].type !== 'paragraph_open';
    }

    _addText(addition) {
      const { text } = this;
      text.buffer += addition;
      this.offset += addition.length;
      while (text.buffer.length >= 2 * this.partChars) {
        // At a line's end or a space near the part's end, if there is one.
        let cut = this.partChars;
        const newline = text.buffer.lastIndexOf('\n', cut - 1) + 1;
        const space = text.buffer.lastIndexOf(' ', cut - 1) + 1;
        if (newline > cut * 0.75) cut = newline;
        else if (space > cut * 0.75) cut = space;
        else if ((text.buffer.charCodeAt(cut) & 0xfc00) === 0xdc00) cut += 1;
        this._emitText(cut, false);
      }
    }

    _endText() {
      this._emitText(this.text.buffer.length, true);
      this.text = null;
      this.span = null;
      this.prevBlank = true;
      this.group = this._newGroup();
    }

    _emitText(length, done) {
      const { text, page } = this;
      const source = text.buffer.slice(0, length);
      text.buffer = text.buffer.slice(length);
      const start = this.pageStart;
      if (text.kind === 'inline') {
        const { children, notes } = this._parseInline(textPartContent(source, text.first, done));
        if (notes) this._footnoteReferences(children, notes, null, true);
        this._aliasesFrom(children);
        for (const child of children) if (child.type === 'html_inline') this._anchorsFrom(child.content);
      }
      page.ranges = [{ start, end: start + length, kind: 'unknown' }];
      page.label = plainLabel(source.slice(0, 1024));
      this._emitPage(start + length, { kind: text.kind, first: text.first, done });
      text.first = false;
    }

    _startsRootBlock(group, body) {
      const tokens = [];
      const line = group.lines.length;
      this.parser.block.parse(group.lines.join('\n') + '\n' + body + '\n', this.parser,
        { references: Object.create(null) }, tokens);
      return tokens.some((token) => token.level === 0 && token.nesting !== -1 && token.map?.[0] === line);
    }

    // Spans that can continue past a blank line. Detection may over-report
    // (inside a list item, say); that only removes cut points.
    _trackSpans(body, indent, blank) {
      if (this.span?.fence) {
        if (closesFence(body, this.span.fence)) this.span = null;
        return;
      }
      if (this.span?.html) {
        if (this.span.html.test(body)) this.span = null;
        return;
      }
      if (blank || indent > 3) return;
      const fence = fenceOpener(body, indent);
      if (fence) { this.span = { fence }; return; }
      if (body.charCodeAt(indent) !== 60) return;
      const text = body.slice(indent);
      for (const [opener, closer] of HTML_SPAN_OPENERS) {
        if (!opener.test(text)) continue;
        if (!closer.test(text)) this.span = { html: closer };
        return;
      }
    }

    _classify(body, first, indent, blank, lineIndex, lineStart, flags = lineFlags(body)) {
      const group = this.group;
      if (group.fence) {
        if (closesFence(body, group.fence)) {
          this._range(lineStart, lineStart + body.length, 'fence-close');
          this._range(group.fence.start, lineStart + body.length, 'code');
          group.fence = null;
          if (!group.uncertain) return;
        }
        // An uncertain group's fence state can be wrong; keep checking its
        // lines for document-wide facts. markdown-it supplies its headings.
        if (!group.uncertain) return;
      }
      if (blank) {
        group.htmlMaybe = false;
        return;
      }
      // Footnote references and inline notes need the inline parser.
      if ((flags & F_CARET) && hasFootnoteSyntax(body)) group.complex = true;
      const lineEnd = lineStart + body.length;
      // Inside a possible HTML block, a line's role depends on the block.
      if (this.span?.html) group.htmlMaybe = true;
      if (indent <= 3) {
        const code = body.charCodeAt(indent);
        if (code === 60) {
          group.htmlMaybe = true;
          group.uncertain = group.complex = true;
        }
        if (code === 62 || listMarkerEnd(body, indent) > 0) {
          group.containerSeen = true;
          this._range(lineStart, lineEnd, code === 62 ? 'quote' : 'list');
        }
        const fence = fenceOpener(body, indent);
        if (fence) {
          // A fence is certainly top-level only outside containers and HTML.
          if ((indent > 0 && group.containerSeen) || group.htmlMaybe) group.uncertain = group.complex = true;
          group.fence = { ...fence, start: lineStart };
          this._range(lineStart, lineEnd, 'fence-open');
          return;
        }
      }
      const remainder = containerRemainder(body, 0);
      const lead = remainder.charCodeAt(0);
      if (lead === 91 && remainder.charCodeAt(1) === 94 && remainder.indexOf(']:') > 0) {
        group.complex = true;
        this._range(lineStart, lineEnd, 'footnote-definition');
      }
      if (lead === HASH) {
        const heading = first === 0 && body.charCodeAt(0) === HASH ? atxHeading(body) : null;
        // A heading line with a pipe is a table's header row when a
        // delimiter row follows (tables come first in markdown-it).
        if (heading && !group.htmlMaybe && !(flags & F_PIPE)) group.natives.push({ line: lineIndex, heading });
        else if (heading || atxHeading(remainder)) group.complex = true;
      } else if (lead === 91) {
        if (remainder.indexOf(']:') > 0 || remainder.indexOf(']') < 0) group.complex = true;
        if (remainder.indexOf(']:') > 0) this._range(lineStart, lineEnd, 'reference-definition');
      }
      // A setext underline, on its own line or inside a container. A line of
      // only "-" and spaces after a paragraph underlines it rather than
      // starting an empty list item.
      if (!group.previousBlank && ((indent <= 3 && mayUnderline(body.charCodeAt(first))
          && SETEXT_UNDERLINE.test(body.slice(first)))
          || (mayUnderline(lead) && SETEXT_UNDERLINE.test(remainder))
          || (body.charCodeAt(first) === 62 && quotedUnderline(body, first)))) {
        group.complex = true;
      }
      if ((flags & F_CLOSE) && (flags & F_PAREN) && body.indexOf('](') !== -1 && LOCAL_LINK.test(body)) group.complex = true;
      if (this.localLabels && (flags & (F_OPEN | F_CLOSE)) && !group.complex && this._mayUseLocalLabel(body)) group.complex = true;
      if ((flags & F_EQUALS) && (flags & F_QUOTE) && body.indexOf('="') !== -1
          && /(?:\sid|data-section-anchor)="/.test(body)) group.complex = true;
      if (flags & F_TICK) this._range(lineStart, lineEnd, 'inline-code');
      else if (flags & F_LESS) this._range(lineStart, lineEnd, 'html');
      else if (flags & (F_OPEN | F_CLOSE | F_BANG)) this._range(lineStart, lineEnd, 'link');
      if (flags & F_OPEN) this._range(lineStart, lineEnd, 'potential-reference-definition');
      if (flags & F_PIPE) this._range(lineStart, lineEnd, 'table');
    }

    // Whether a line may use a reference to a place in the document. A label
    // split over two lines leaves a bracket open on the first.
    _mayUseLocalLabel(body) {
      if (body.indexOf('\\') !== -1) return true;
      const normalize = this.parser.utils.normalizeReference;
      let depth = 0;
      for (let index = 0; index < body.length; index += 1) {
        const code = body.charCodeAt(index);
        if (code === 91) depth += 1;
        else if (code === 93 && depth > 0) depth -= 1;
      }
      if (depth > 0) return true;
      for (const match of body.matchAll(BRACKETED)) if (this.localLabels.has(normalize(match[1]))) return true;
      return false;
    }

    // Whether inline content may hold a link to a place in the document.
    _mayAlias(content) {
      return content.indexOf('](') !== -1 || (this.localLabels !== null && content.indexOf('[') !== -1);
    }

    _range(start, end, kind) {
      const page = this.page;
      if (page.overflow || end <= start) return;
      const ranges = page.ranges;
      // Extend a range of the same kind that ends on the previous line.
      for (let index = ranges.length - 1; index >= 0 && index >= ranges.length - 8; index -= 1) {
        const range = ranges[index];
        if (range.kind === kind && start >= range.start && start <= range.end + 2) {
          range.end = Math.max(range.end, end);
          return;
        }
      }
      if (ranges.length >= this.maxContextRanges) {
        page.overflow = true;
        page.ranges = [];
        return;
      }
      ranges.push({ start, end, kind });
    }

    _closeGroup() {
      const group = this.group;
      if (!group || !group.lines.length) return;
      if (group.fence) this._range(group.fence.start, this.offset, 'code');
      if (group.complex) this._parseGroup(group);
      else {
        for (const { line, heading } of group.natives) {
          this._heading(group.firstLine + line, heading.level, heading.content, null);
          if (!this.eligible) return;
        }
      }
      if (this.eligible) this._labelPage(group);
    }

    _labelPage(group) {
      if (this.page.label) return;
      const text = group.lines.find((line) => line.trim());
      if (text) this.page.label = plainLabel(containerRemainder(text.slice(0, 4096), 0).replace(/^#+[ \t]*/, ''));
    }

    _parseGroup(group) {
      const parser = this.parser;
      const source = (group.prefix || '') + group.lines.join('\n') + '\n';
      const scan = this;
      const page = this.page;
      const references = new Proxy(this.references, {
        // markdown-it's reference rule looks a label up before it defines
        // it, so a lookup here counts a definition, new or repeated.
        get(target, label) {
          if (typeof label === 'string') page.referenceDefinitions += 1;
          return target[label];
        },
        set(target, label, value) {
          if (target[label] === undefined) {
            // Millions of definitions in, further ones define nothing.
            if (scan.referenceBytes > scan.maxReferenceBytes) return true;
            scan.referenceCount += 1;
            scan.referenceBytes += 96 + 2 * (String(label).length + (value?.href?.length || 0)
              + (value?.title?.length || 0));
          }
          target[label] = value;
          return true;
        },
      });
      const tokens = [];
      parser.block.parse(source, parser, { references }, tokens);
      if (group.prefix) dropTableHeader(tokens);
      // Aliases first: the full render collects every alias before it
      // assigns any heading ID.
      const inlineChildren = new Map();
      const inlineNotes = new Map();
      const children = (token, inHeading = false) => {
        if (!inlineChildren.has(token)) {
          const inline = this._parseInline(token.content, inHeading);
          inlineChildren.set(token, inline.children);
          inlineNotes.set(token, inline.notes);
        }
        return inlineChildren.get(token);
      };
      // Footnote references take ordinals in source order, inside
      // definitions too, as markdown-it parses inline content.
      let definition = null;
      let lineOffsets = null;
      // The list items, quotes and definitions open at a token.
      const containers = [];
      const definitionInlines = new Map();
      for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        if (token.type === 'list_item_open' || token.type === 'blockquote_open') containers.push(token);
        else if (token.type === 'list_item_close' || token.type === 'blockquote_close') containers.pop();
        else if (token.type === 'footnote_reference_open') {
          lineOffsets ||= this._groupLineOffsets(group);
          definition = this._footnoteDefinition(group, token, definition, lineOffsets, containers);
          if (!this.eligible) return;
          containers.push(token);
        } else if (token.type === 'footnote_reference_close') {
          definition = null;
          containers.pop();
        } else if (token.type === 'inline' && definition) definitionInlines.set(token, definition);
        if (token.type === 'inline' && hasFootnoteSyntax(token.content)) {
          const inHeading = tokens[index - 1]?.type === 'heading_open';
          const parts = children(token, inHeading);
          this._footnoteReferences(parts, inlineNotes.get(token), definition,
            inHeading || token.content.indexOf('](') !== -1);
          if (!this.eligible) return;
        }
      }
      for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        if (token.type === 'html_block') this._anchorsFrom(token.content);
        if (token.type !== 'inline') continue;
        const inHeading = tokens[index - 1]?.type === 'heading_open';
        if (this._mayAlias(token.content)) {
          if (definitionInlines.has(token)) this._noteAliases(children(token, inHeading), definitionInlines.get(token));
          else this._aliasesFrom(children(token, inHeading));
          if (!this.eligible) return;
        }
        if (token.content.indexOf('<') !== -1) {
          for (const child of children(token, inHeading)) if (child.type === 'html_inline') this._anchorsFrom(child.content);
        }
      }
      for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        if (token.type !== 'heading_open') continue;
        const inline = tokens[index + 1];
        const level = Number(token.tag.slice(1));
        const parts = HEADING_FAST_UNSAFE.test(inline.content) ? children(inline, true) : null;
        if (definitionInlines.has(inline)) this._noteHeading(definitionInlines.get(inline), token.map[0], inline.content, parts);
        else this._heading(group.firstLine + token.map[0], level, inline.content, parts);
        if (!this.eligible) return;
      }
    }

    // Inline parse with the references known so far. Labels that decide a
    // heading's text and are not found are checked against the final
    // references at the end; elsewhere a link matters only when it names a
    // place in the document (localLabels).
    _parseInline(content, inHeading = false) {
      const { references, missedHeadingKeys: missed, facts } = this;
      const hasNotes = hasFootnoteSyntax(content);
      const scan = this;
      const lookup = facts || !(inHeading || (hasNotes && content.indexOf('![') !== -1)) ? references : new Proxy(references, {
        get(target, key) {
          const value = target[key];
          if (value === undefined && typeof key === 'string') {
            if (missed.size < MAX_ALIASES) missed.add(key);
            else scan.missedOverflow = true;
          }
          return value;
        },
      });
      // Every footnote label counts as defined in the first pass; finish()
      // drops the references to labels that never are.
      const notes = hasNotes ? {
        refs: new Proxy(Object.create(null), {
          get(target, key) {
            return target[key] ?? (typeof key === 'string' && key.startsWith(':')
              && (!facts || facts.notes.has(key.slice(1))) ? -1 : undefined);
          },
        }),
        list: [],
      } : null;
      const tokens = this.parser.parseInline(content, notes ? { references: lookup, footnotes: notes }
        : { references: lookup });
      const inline = tokens[0] || { children: [] };
      return { children: inline.children || [], notes: notes?.list || null };
    }

    _groupLineOffsets(group) {
      const offsets = new Array(group.lines.length + 1);
      let offset = group.start;
      for (let index = 0; index < group.lines.length; index += 1) {
        offsets[index] = offset;
        offset += group.sizes[index];
      }
      offsets[group.lines.length] = Math.min(offset, this.offset);
      return offsets;
    }

    _footnoteDefinition(group, token, open, lineOffsets, containers) {
      const { label } = token.meta;
      const [firstLine, endLine] = token.map;
      // markdown-it shows nothing for a definition that holds another: the
      // text after the inner one returns to the document.
      if (open) {
        this.noteDefinitions.set(open.label, open.previous
          || { ...open, sourceStart: 0, sourceEnd: 0, refs: [], aliases: null, headings: null });
      }
      // The footer parses the definition's lines again. One inside a list
      // item or definition that began on an earlier line parses the same
      // only together with the lines from there on.
      let contextLine = firstLine;
      if (containers.some(({ type, map }) => type !== 'blockquote_open' && map[0] < firstLine)) {
        contextLine = containers[0].map[0];
      }
      // The last definition of a label is the one shown.
      const definition = { label, sourceStart: lineOffsets[contextLine], sourceEnd: Math.min(lineOffsets[endLine], this.offset),
        contextLine, line: firstLine - contextLine, refs: [], aliases: null, headings: null,
        previous: this.noteDefinitions.get(label) || null };
      if (definition.previous) definition.previous.previous = null;
      this.noteDefinitions.set(label, definition);
      this.page.noteKeys.push(noteKey('d' + group.lines.slice(contextLine, endLine).join('\n')));
      this._chargeFootnotes(96 + 2 * label.length);
      return definition;
    }

    // Takes the next ordinals for a block's references and inline notes, in
    // order. An inline note comes before the notes its own text refers to.
    _footnoteReferences(children, notes, owner, risky) {
      for (const child of children) {
        if (child.type !== 'footnote_ref') continue;
        const label = child.meta?.label;
        let entry;
        if (typeof label !== 'string') {
          const { content } = notes[child.meta.id];
          entry = { ordinal: this.noteOrdinals.length, subId: null, label: null };
          if (!owner) this.page.noteKeys.push(noteKey('i' + content));
          const inlineNote = { content, refs: [], aliases: null };
          this.noteOrdinals.push(inlineNote);
          // Parsed by itself: markdown-it gives a note and the first one
          // inside it the same number.
          const inline = this._parseInline(content);
          this._noteAliases(inline.children, inlineNote);
          (owner ? owner.refs : this.page.footnotes).push(entry);
          this._chargeFootnotes(128 + 2 * content.length);
          if (inline.notes) this._footnoteReferences(inline.children, inline.notes, inlineNote, risky);
          continue;
        }
        let note = this.noteLabels.get(label);
        if (!note) {
          note = { ordinal: this.noteOrdinals.length, count: 0, risky: false };
          this.noteLabels.set(label, note);
          this.noteOrdinals.push(label);
          this._chargeFootnotes(128 + 2 * label.length);
        }
        if (risky) note.risky = true;
        entry = { ordinal: note.ordinal, subId: note.count, label };
        if (!owner) this.page.noteKeys.push(noteKey('r' + label));
        note.count += 1;
        (owner ? owner.refs : this.page.footnotes).push(entry);
        this._chargeFootnotes(64 + 2 * label.length);
        if (!this.eligible) return;
      }
    }

    // A heading in a footnote definition gets its ID at the end.
    _noteHeading(definition, line, content, children) {
      const { text, hash, slug, shortId } = this._deriveHeading(content, children);
      this.headingTexts.add(hash);
      if (this.aliases.get(text) === null || this.fixedNoteAliases?.has(hash)) { this.ineligible('heading aliases'); return; }
      (definition.headings ||= []).push({ line: line - definition.contextLine, text, slug, shortId });
      this._chargeFootnotes(96 + 4 * text.length);
    }

    // The whole document collects link aliases only from the notes it shows,
    // after the body's. finish() applies them (_shownNoteAliases).
    _noteAliases(children, note) {
      for (const [text, anchor] of localLinks(children)) {
        (note.aliases ||= []).push([text, anchor]);
        this._chargeFootnotes(64 + 2 * (text.length + anchor.length));
      }
    }

    _chargeFootnotes(bytes) {
      this.noteBytes += bytes;
      if (this.noteBytes > this.maxFootnoteBytes) this.ineligible('footnote size');
    }

    _aliasesFrom(children) {
      for (const [text, anchor] of localLinks(children)) {
        const known = this.aliases.get(text);
        // A link to the ID its text gives a heading anyway changes nothing.
        if (known === undefined && anchor === headingSlug(text)) continue;
        if (!this.fixedAliases) {
          if (known !== anchor && this.headingTexts.has(hash32(text))) this.aliasLate = true;
          if (this.aliasFilter ? this.aliasFilter.has(hash32(text)) : known !== undefined || this.aliases.size < MAX_ALIASES) {
            this.aliases.set(text, anchor);
          } else if (!this.aliasFilter) this.aliasOverflow = true;
        }
        const { aliasPairs } = this.page;
        this.page.aliasSum += hash32(text + '\n' + anchor) + 1;
        if (aliasPairs.length <= MAX_PAGE_ALIAS_PAIRS) aliasPairs.push([text, anchor]);
      }
    }

    _anchorsFrom(html) {
      for (const match of html.matchAll(ANCHOR_ATTRIBUTE)) this.page.anchors.push(match[1]);
    }

    // What a heading's ID is made from. children is null when its text holds
    // no inline syntax.
    _deriveHeading(content, children) {
      // Repeated heading texts are common; their derived values are cached.
      let derived = children ? undefined : this.fastText.get(content);
      if (derived) return derived;
      const text = children ? this.headingText({ children }) : content.trim().toLowerCase();
      const label = plainLabel(children ? children.map(({ type, content: value }) => (type === 'text' || type === 'code_inline'
        ? value : ' ')).join('') || content : content);
      const section = text.match(/^(\d+)\.\s/);
      derived = { text, label, hash: hash32(text), slug: headingSlug(text), shortId: section ? 'section-' + section[1] : null };
      if (!children && this.fastText.size < 4096) this.fastText.set(content, derived);
      return derived;
    }

    _allocateId(base, shortId) {
      const used = this.usedIds;
      // Millions of headings in, further ones are numbered without a look at
      // those before: a suffix this long is never given to them.
      if (used.bytes + this.nextSuffix.size * 64 + this.headingTexts.bytes > this.maxHeadingIdBytes) {
        this.unlistedIds = (this.unlistedIds || 1e9) + 1;
        return { id: base + '-' + this.unlistedIds, section: null };
      }
      let id = base;
      if (used.has(id)) {
        let suffix = this.nextSuffix.get(base) ?? 1;
        do { id = base + '-' + suffix++; } while (used.has(id));
        this.nextSuffix.set(base, suffix);
      }
      used.add(id);
      const section = shortId && !used.has(shortId) ? shortId : null;
      if (section) used.add(section);
      return { id, section };
    }

    _heading(line, level, content, children) {
      if (!children && HEADING_FAST_UNSAFE.test(content)) ({ children } = this._parseInline(content, true));
      if (children) this._aliasesFrom(children);
      const derived = this._deriveHeading(content, children);
      const { text, label } = derived;
      this.headingTexts.add(derived.hash);
      const alias = this.aliases.get(text);
      if (alias === null || this.fixedNoteAliases?.has(derived.hash)) { this.ineligible('heading aliases'); return; }
      if (alias) this.page.aliasedHeadings.push(text);
      const base = alias || derived.slug || 'section';
      const shortId = derived.shortId;
      const { id, section: sectionAnchor } = this._allocateId(base, shortId);
      const page = this.page;
      // base and shortId let renumberHeadings() assign the IDs again after
      // an edit without the source.
      page.headings.push({ line: line - page.firstLine, id, section: sectionAnchor, base, shortId });
      page.anchors.push(id);
      if (sectionAnchor) page.anchors.push(sectionAnchor);
      page.accessibility ||= { headingTag: 'h' + level, headingId: id, label };
    }

    _emitPage(end, part = null) {
      const page = this.page;
      const start = this.pageStart;
      if (end <= start) return;
      this.onPage({
        sourceStart: start, sourceEnd: end, headingAssignments: page.headings, footnoteAssignments: page.footnotes,
        contextRanges: page.overflow ? [] : page.ranges.filter((range) => range.start < end).map((range) => ({
          start: range.start, end: Math.min(range.end, end), kind: range.kind,
        })).filter((range) => range.end > range.start && range.start >= start),
        contextOverflow: page.overflow,
        anchors: page.anchors,
        ...(part ? { part } : {}),
        accessibility: page.accessibility || { headingTag: '', headingId: '', label: page.label },
        referenceDefinitions: page.referenceDefinitions,
        ...(page.aliasSum ? { aliasSum: page.aliasSum,
          aliasPairs: page.aliasPairs.length <= MAX_PAGE_ALIAS_PAIRS ? page.aliasPairs : null } : {}),
        ...(page.aliasedHeadings.length ? { aliasedHeadings: page.aliasedHeadings } : {}),
        ...(page.noteKeys.length ? { noteKeys: page.noteKeys } : {}),
      });
      this.pages += 1;
      this.pageStart = end;
      this.page = this._newPage();
      // The lines of a group that is still open belong to the next page.
      if (this.group?.lines.length && this.group.start >= end) {
        this.page.firstLine = this.group.firstLine;
        this.page.weight = this.group.weight;
        this.page.overflow = page.overflow;
        this.page.ranges = page.ranges.filter((range) => range.end > end)
          .map((range) => ({ ...range, start: Math.max(range.start, end) }));
      }
    }
  }

  // A piece of running text: only the block's own start and end are trimmed,
  // so the space between two pieces stays.
  function textPartContent(source, first, done) {
    const content = first ? source.trimStart() : source;
    return done ? content.trimEnd() : content;
  }

  // Removes the inert header that gave a table's later rows their columns.
  function dropTableHeader(tokens) {
    const end = tokens.findIndex((token) => token.type === 'thead_close');
    if (tokens[0]?.type !== 'table_open' || end < 0) throw new Error('Invalid Markdown table continuation');
    tokens.splice(1, end);
    for (const token of tokens) if (token.map) token.map = token.map.map((line) => Math.max(0, line - 2));
  }

  // The tokens of a page's source. `part` is the page's, if it is a piece of
  // a longer block: { kind, first, done } and, for a list, quote or table,
  // what its pieces need from the whole: a table's inert header (prefix), an
  // ordered list's number (ordinal), and whether a list is spaced (loose).
  // Parts of code and running text are not parsed as blocks (renderTextPart).
  function parsePage(parser, source, env, part = null) {
    const tokens = parser.parse((part?.prefix || '') + source, env);
    if (part?.prefix) dropTableHeader(tokens);
    if (part?.ordinal !== undefined && !part.first && tokens[0]?.type === 'ordered_list_open') {
      tokens[0].attrSet('start', String(part.ordinal));
    }
    if (part?.loose) {
      let depth = 0;
      for (const token of tokens) {
        if (token.hidden && token.level === 2) token.hidden = false;
        depth += token.nesting;
        if (depth === 0) break;
      }
    }
    return tokens;
  }

  // Takes a fence's own indent off every line that starts in text.
  function withoutFenceIndent(text, indent, midLine = false) {
    if (!indent) return text;
    const line = midLine ? text.indexOf('\n') + 1 || text.length : 0;
    return text.slice(0, line) + text.slice(line).replace(new RegExp('^[ \\t]{1,' + indent + '}', 'gm'), (space) => {
      let column = 0;
      let index = 0;
      for (; index < space.length && column < indent; index += 1) column += space[index] === '\t' ? 4 - column % 4 : 1;
      return ' '.repeat(Math.max(0, column - indent)) + space.slice(index);
    });
  }

  // The HTML of a part that is code, or running text (kind 'inline' with its
  // formatting, 'source' as written). sourceStart is the page's offset.
  function renderTextPart(parser, source, part, env, sourceStart, { escapeHtml, sourceLabel = '', prepare = null }) {
    if (part.kind === 'code') {
      let text = source.slice(part.bodyOffset, part.bodyOffset + part.bodyLength);
      text = withoutFenceIndent(text, part.indent, part.midLine);
      return '<pre class="large-code-fragment" data-code-info="' + escapeHtml(part.info) + '" data-code-detected=""'
        + (part.terminalNewline ? ' data-code-terminal-newline="true"' : '') + '><code class="large-code-streamed">'
        + '<span class="large-code-segment">'
        + escapeHtml(text) + '</span></code></pre>';
    }
    const range = ' data-md-start="' + sourceStart + '" data-md-end="' + (sourceStart + source.length) + '"';
    if (part.kind === 'source') {
      return '<pre class="reader-page-source-fallback large-source-block-fragment" aria-label="' + escapeHtml(sourceLabel)
        + '"><code' + range + '>' + escapeHtml(source) + '</code></pre>';
    }
    const content = textPartContent(source, part.first, part.done);
    const tokens = parser.parseInline(content, env);
    prepare?.(tokens);
    const { children } = tokens[0];
    const literal = children.length === 1 && children[0].type === 'text' && children[0].content === content && source.startsWith(content)
      ? ' data-md-literal-start="' + sourceStart + '"' : '';
    return '<p class="large-paragraph-fragment"' + range + literal + '>'
      + parser.renderer.renderInline(children, parser.options, env) + '</p>';
  }
  // Whether a long list is spaced out is known at its last part; gives it to
  // the parts before. The last page of `pages` (with a `part`) may end one.
  function settlePart(pages, last = pages.length - 1) {
    const { part } = pages[last];
    if (!part?.done || !part.loose) return;
    for (let index = last; index >= 0 && pages[index].part; index -= 1) {
      pages[index].part.loose = true;
      if (pages[index].part.first) break;
    }
  }
  function settleParts(pages) { for (let index = 0; index < pages.length; index += 1) settlePart(pages, index); }

  const isTextPart = (part) => part?.kind === 'code' || part?.kind === 'inline' || part?.kind === 'source';

  // The edits that lead from one revision to another, in order: those made
  // since they parted taken back, then the ones that led to the other. edits
  // maps a revision to the edit that made it, { previousRevision, start,
  // removedLength, insertedLength }. Undefined when one is no longer known.
  function editsBetween(edits, from, to) {
    if (from === to) return [];
    if (!edits) return undefined;
    const back = [];
    const depths = new Map([[from, 0]]);
    for (let made = edits.get(from); made; made = edits.get(made.previousRevision)) {
      back.push({ start: made.start, removedLength: made.insertedLength, insertedLength: made.removedLength });
      depths.set(made.previousRevision, back.length);
    }
    const forward = [];
    let at = to;
    while (!depths.has(at)) {
      const made = edits.get(at);
      if (!made) return undefined;
      forward.push(made);
      at = made.previousRevision;
    }
    return [...back.slice(0, depths.get(at)), ...forward.reverse()];
  }

  // A changed span { start, end, delta } (null: nothing changed) with one
  // more edit made after it.
  function composeEditSpan(span, { start, removedLength, insertedLength }) {
    const change = insertedLength - removedLength;
    if (!span) return { start, end: start + insertedLength, delta: change };
    const mappedEnd = span.end <= start ? span.end
      : span.end >= start + removedLength ? span.end + change : start + insertedLength;
    return { start: Math.min(span.start, start), end: Math.max(mappedEnd, start + insertedLength), delta: span.delta + change };
  }

  // After an edit that replaced old source [start, end) with insertedLength
  // characters, plans the region scan over a document's page records
  // ({ sourceStart, sourceEnd } in old offsets). The scan starts one page
  // before the edit, since an edit at a page's first line can change how
  // the previous page ends (a list item continued by indented text, say),
  // and at the first part of a long block, whose parts need the whole.
  // It may stop at any old page start after the edit, in new offsets.
  function planRegionScan(pages, start, end, insertedLength) {
    if (!pages.length || !(start >= 0) || end < start || !(insertedLength >= 0)) return null;
    const delta = insertedLength - (end - start);
    let low = 0;
    let high = pages.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (pages[middle].sourceStart <= start) low = middle;
      else high = middle - 1;
    }
    const continues = (page) => page.part && !page.part.first;
    // (A list without an end was interrupted by an item shown as text.)
    const blockStart = (index) => {
      while (index > 0 && (continues(pages[index]) || pages[index - 1].part?.done === false)) index -= 1;
      return index;
    };
    const first = blockStart(Math.max(0, blockStart(low) - 1));
    const starts = new Map();
    for (let index = low + 1; index < pages.length; index += 1) {
      if (pages[index].sourceStart > end && !continues(pages[index])) starts.set(pages[index].sourceStart, index);
    }
    return {
      first, delta, regionStart: pages[first].sourceStart,
      cutAt: (offset) => starts.has(offset - delta),
      cutOffsets: () => Float64Array.from(starts.keys(), (offset) => offset + delta),
      oldIndexAt: (offset) => starts.get(offset - delta) ?? -1,
    };
  }

  // The page records after a region scan: the pages before the region, the
  // region's new pages, and the old pages from where the scan converged,
  // shifted by the edit's length change. Heading IDs still need
  // renumberHeadings(). Returns null when the region does not join up.
  function mergeRegionScan(pages, plan, regionPages, convergedAt) {
    const rest = convergedAt === null ? pages.length : plan.oldIndexAt(convergedAt);
    if (rest < 0) return null;
    const merged = pages.slice(0, plan.first);
    let cursor = plan.regionStart;
    for (const page of regionPages) {
      if (page.sourceStart !== cursor) return null;
      merged.push(page);
      cursor = page.sourceEnd;
    }
    if (convergedAt !== null && cursor !== convergedAt) return null;
    const delta = plan.delta;
    for (let index = rest; index < pages.length; index += 1) {
      const page = pages[index];
      merged.push({ ...page, sourceStart: page.sourceStart + delta, sourceEnd: page.sourceEnd + delta,
        contextRanges: (page.contextRanges || []).map((range) => ({ ...range, start: range.start + delta, end: range.end + delta })),
        headingAssignments: (page.headingAssignments || []).map((entry) => ({ ...entry })) });
    }
    return merged;
  }

  // Assigns heading IDs again across page records, in order, as the scan
  // does, from each heading's base and shortId. Updates each changed page's
  // assignments, anchors and accessibility ID, and returns the indices of
  // the pages that changed, or null when a record lacks the fold data.
  // Valid for documents without link aliases, whose bases do not depend on
  // later text.
  function renumberHeadings(pages) {
    const used = new HeadingIdSet();
    const nextSuffix = new Map();
    const changed = [];
    for (let index = 0; index < pages.length; index += 1) {
      const page = pages[index];
      const headings = page.headingAssignments || [];
      let previous = null;
      for (const heading of headings) {
        const base = heading.base;
        if (typeof base !== 'string' || !base) return null;
        let id = base;
        if (used.has(id)) {
          let suffix = nextSuffix.get(base) ?? 1;
          do { id = base + '-' + suffix++; } while (used.has(id));
          nextSuffix.set(base, suffix);
        }
        used.add(id);
        const section = heading.shortId && !used.has(heading.shortId) ? heading.shortId : null;
        if (section) used.add(section);
        if (id !== heading.id || section !== heading.section) {
          (previous ||= []).push(heading.id, heading.section);
          heading.id = id;
          heading.section = section;
        }
      }
      if (!previous) continue;
      const anchors = Array.isArray(page.anchors) ? page.anchors.slice() : [];
      for (const value of previous) {
        if (!value) continue;
        const position = anchors.indexOf(value);
        if (position >= 0) anchors.splice(position, 1);
      }
      for (const heading of headings) {
        anchors.push(heading.id);
        if (heading.section) anchors.push(heading.section);
      }
      page.anchors = anchors;
      if (page.accessibility?.headingTag && headings.length) {
        page.accessibility = { ...page.accessibility, headingId: headings[0].id };
      }
      changed.push(index);
    }
    return changed;
  }

  // Gives a region scan's pages the heading IDs of the pages they replace.
  // The scan assigned IDs as if the region began the document; the whole
  // document's IDs depend only on the order of heading bases and short IDs,
  // so when the region has the same sequence of them as before, every ID,
  // there and after, is unchanged. oldHeadings lists the replaced pages'
  // assignments in order. Returns false, changing nothing, when the
  // sequences differ (the caller then numbers or scans everything).
  function adoptHeadingIds(oldHeadings, regionPages) {
    let position = 0;
    for (const page of regionPages) {
      for (const heading of page.headingAssignments || []) {
        const old = oldHeadings[position++];
        if (!old || typeof heading.base !== 'string' || old.base !== heading.base
            || (old.shortId || null) !== (heading.shortId || null)) return false;
      }
    }
    if (position !== oldHeadings.length) return false;
    position = 0;
    for (const page of regionPages) {
      const headings = page.headingAssignments || [];
      setPageHeadingIds(page, headings.map(() => oldHeadings[position++]));
    }
    return true;
  }

  // Whether the pages of a region scan hold the same footnote references,
  // inline notes and definitions, in the same order, as the pages they
  // replace. Then every note keeps its number and the footer its text.
  function sameFootnotes(oldPages, regionPages) {
    const keys = (pages) => pages.flatMap((page) => page.noteKeys || []);
    const old = keys(oldPages);
    const fresh = keys(regionPages);
    return old.length === fresh.length && old.every((key, index) => key === fresh[index]);
  }

  // Gives the region's pages the replaced pages' footnote assignments, which
  // hold the document's numbering; the region's begin at its own start. False,
  // changing nothing, when they do not pair up.
  function adoptFootnotes(oldFootnotes, regionPages) {
    const fresh = regionPages.flatMap((page) => page.footnoteAssignments || []);
    if (fresh.length !== oldFootnotes.length
        || fresh.some((entry, index) => entry.label !== oldFootnotes[index].label)) return false;
    let position = 0;
    for (const page of regionPages) {
      page.footnoteAssignments = (page.footnoteAssignments || []).map(() => oldFootnotes[position++]);
    }
    return true;
  }

  // Gives a page's headings new IDs and sections (assigned[i] for heading
  // i), updating its anchors and accessibility ID.
  function setPageHeadingIds(page, assigned) {
    const headings = page.headingAssignments || [];
    const previous = [];
    headings.forEach((heading, index) => {
      const next = assigned[index];
      if (next.id === heading.id && (next.section || null) === (heading.section || null)) return;
      previous.push(heading.id, heading.section);
      heading.id = next.id;
      heading.section = next.section || null;
    });
    if (!previous.length) return;
    const anchors = Array.isArray(page.anchors) ? page.anchors.slice() : [];
    for (const value of previous) {
      if (!value) continue;
      const at = anchors.indexOf(value);
      if (at >= 0) anchors.splice(at, 1);
    }
    for (const heading of headings) {
      anchors.push(heading.id);
      if (heading.section) anchors.push(heading.section);
    }
    page.anchors = anchors;
    if (page.accessibility?.headingTag && headings.length) {
      page.accessibility = { ...page.accessibility, headingId: headings[0].id };
    }
  }

  // The document's headings in order as interned codes of their bases and
  // short IDs (-1 for none), and where each page's headings start: about 8
  // bytes a heading. A region scan uses it to number a region whose
  // headings changed (assignRegionHeadingIds). Tables made by replacePages
  // share the string table, which only grows.
  class HeadingTable {
    constructor(strings = null) {
      this.strings = strings || { list: [], codes: new Map() };
      this.bases = new Int32Array(256);
      this.shorts = new Int32Array(256);
      this.length = 0;
      this.pageStarts = new Uint32Array(64);
      this.pageCount = 0;
      this.valid = true;
    }

    intern(value) {
      if (typeof value !== 'string' || !value) return -1;
      let code = this.strings.codes.get(value);
      if (code === undefined) {
        code = this.strings.list.length;
        this.strings.list.push(value);
        this.strings.codes.set(value, code);
      }
      return code;
    }

    _grow(headings) {
      if (this.length + headings > this.bases.length) {
        const size = Math.max(this.length + headings, this.bases.length * 2);
        const bases = new Int32Array(size); bases.set(this.bases.subarray(0, this.length)); this.bases = bases;
        const shorts = new Int32Array(size); shorts.set(this.shorts.subarray(0, this.length)); this.shorts = shorts;
      }
      if (this.pageCount + 2 > this.pageStarts.length) {
        const starts = new Uint32Array(this.pageStarts.length * 2);
        starts.set(this.pageStarts.subarray(0, this.pageCount + 1));
        this.pageStarts = starts;
      }
    }

    appendPage(headings) {
      const list = Array.isArray(headings) ? headings : [];
      this._grow(list.length);
      for (const heading of list) {
        const base = this.intern(heading?.base);
        if (base < 0) this.valid = false;
        this.bases[this.length] = base;
        this.shorts[this.length] = this.intern(heading?.shortId);
        this.length += 1;
      }
      this.pageCount += 1;
      this.pageStarts[this.pageCount] = this.length;
    }

    // The table after pages [first, rest) were replaced by regionPages.
    replacePages(first, rest, regionPages) {
      const next = new HeadingTable(this.strings);
      const from = this.pageStarts[first];
      const to = this.pageStarts[rest];
      let added = 0;
      for (const page of regionPages) added += (page.headingAssignments || []).length;
      next.bases = new Int32Array(Math.max(1, this.length - (to - from) + added));
      next.shorts = new Int32Array(next.bases.length);
      next.pageStarts = new Uint32Array(this.pageCount - (rest - first) + regionPages.length + 2);
      next.bases.set(this.bases.subarray(0, from));
      next.shorts.set(this.shorts.subarray(0, from));
      next.pageStarts.set(this.pageStarts.subarray(0, first + 1));
      next.length = from;
      next.pageCount = first;
      next.valid = this.valid;
      for (const page of regionPages) next.appendPage(page.headingAssignments);
      const tail = this.length - to;
      next.bases.set(this.bases.subarray(to, this.length), next.length);
      next.shorts.set(this.shorts.subarray(to, this.length), next.length);
      for (let page = rest; page < this.pageCount; page += 1) {
        next.pageCount += 1;
        next.pageStarts[next.pageCount] = next.length + this.pageStarts[page + 1] - to;
      }
      next.length += tail;
      return next;
    }
  }

  // Numbers the headings of a region scan's pages, which replace the
  // table's pages [first, rest). Heading IDs interact only within a class
  // of strings: a heading's base and short ID, and strings where one is the
  // other plus "-" and more (the only way a suffixed ID meets another
  // string). A class whose headings in the region are the same sequence as
  // before keeps its IDs, taken in order from oldHeadings (the replaced
  // pages' assignments). A class whose sequence changed is numbered again
  // from the document start through the region, which is valid while no
  // heading after the region is in it. Returns false, changing nothing,
  // when the table cannot tell or a later heading is in a changed class
  // (the caller then scans everything).
  function assignRegionHeadingIds(table, first, rest, regionPages, oldHeadings = null) {
    if (!table?.valid) return false;
    const fresh = [];
    for (const page of regionPages) {
      for (const heading of page.headingAssignments || []) {
        if (typeof heading?.base !== 'string' || !heading.base) return false;
        fresh.push([table.intern(heading.base), table.intern(heading.shortId), heading]);
      }
    }
    const from = table.pageStarts[first];
    const to = table.pageStarts[rest];
    if (oldHeadings && oldHeadings.length !== to - from) oldHeadings = null;
    const strings = table.strings.list;
    const parent = new Int32Array(strings.length);
    for (let index = 0; index < parent.length; index += 1) parent[index] = index;
    const find = (code) => {
      while (parent[code] !== code) { parent[code] = parent[parent[code]]; code = parent[code]; }
      return code;
    };
    const join = (left, right) => {
      if (left < 0 || right < 0) return;
      const a = find(left);
      const b = find(right);
      if (a !== b) parent[a] = b;
    };
    for (let index = 0; index < table.length; index += 1) join(table.bases[index], table.shorts[index]);
    for (const [base, short] of fresh) join(base, short);
    strings.forEach((value, code) => {
      for (let dash = value.indexOf('-'); dash > 0; dash = value.indexOf('-', dash + 1)) {
        const prefix = table.strings.codes.get(value.slice(0, dash));
        if (prefix !== undefined) join(code, prefix);
      }
    });
    // Each class's sequence in the old and the new region.
    const sequences = new Map();
    const sequence = (root) => {
      let entry = sequences.get(root);
      if (!entry) sequences.set(root, entry = { old: [], fresh: [] });
      return entry;
    };
    for (let index = from; index < to; index += 1) {
      sequence(find(table.bases[index])).old.push(table.bases[index], table.shorts[index]);
    }
    for (const [base, short] of fresh) sequence(find(base)).fresh.push(base, short);
    const renumber = new Set();
    for (const [root, entry] of sequences) {
      const same = entry.old.length === entry.fresh.length && entry.old.every((code, index) => code === entry.fresh[index]);
      if (!same || !oldHeadings) renumber.add(root);
    }
    for (let index = to; index < table.length && renumber.size; index += 1) {
      const root = find(table.bases[index]);
      if (renumber.has(root) && !sameSequence(sequences.get(root))) return false;
    }
    // Unchanged classes take the old IDs in order.
    const kept = new Map();
    if (oldHeadings) {
      for (let index = from; index < to; index += 1) {
        const root = find(table.bases[index]);
        if (renumber.has(root)) continue;
        let list = kept.get(root);
        if (!list) kept.set(root, list = []);
        list.push(oldHeadings[index - from]);
      }
    }
    const used = new HeadingIdSet();
    const nextSuffix = new Map();
    const number = (base, shortId) => {
      let id = base;
      if (used.has(id)) {
        let suffix = nextSuffix.get(base) ?? 1;
        do { id = base + '-' + suffix++; } while (used.has(id));
        nextSuffix.set(base, suffix);
      }
      used.add(id);
      const section = shortId && !used.has(shortId) ? shortId : null;
      if (section) used.add(section);
      return { id, section };
    };
    if (renumber.size) {
      for (let index = 0; index < from; index += 1) {
        if (renumber.has(find(table.bases[index]))) {
          number(strings[table.bases[index]], table.shorts[index] < 0 ? null : strings[table.shorts[index]]);
        }
      }
    }
    const taken = new Map();
    const assigned = fresh.map(([base, , heading]) => {
      const root = find(base);
      if (renumber.has(root)) return number(heading.base, heading.shortId || null);
      const position = taken.get(root) || 0;
      taken.set(root, position + 1);
      const old = kept.get(root)[position];
      return { id: old.id, section: old.section || null };
    });
    let position = 0;
    for (const page of regionPages) {
      const count = (page.headingAssignments || []).length;
      setPageHeadingIds(page, assigned.slice(position, position + count));
      position += count;
    }
    return true;
  }

  // True when a class's headings in the region did not change: renumbered
  // only because the old IDs were not given, its later IDs stand.
  // Whether the link aliases of a region scan's pages, which replace pages
  // [first, rest), leave every heading's ID as it is. An alias gives a
  // heading with its text another ID, so a changed alias matters only when
  // the document has such a heading. Texts whose aliases changed go into
  // `aliases` as null: a later region scan that meets a heading with one
  // scans everything. On false nothing has changed.
  // noteHeadings: some headings are in footnotes, which the table omits.
  function mergeRegionAliases(aliases, pages, first, rest, regionPages, table, noteHeadings = false) {
    const sum = (list) => list.reduce((total, page) => total + (page.aliasSum || 0), 0);
    const replaced = pages.slice(first, rest);
    const changes = new Map();
    let known = true;
    const count = (list, step) => {
      for (const page of list) {
        if (page.aliasSum && !page.aliasPairs) known = false;
        for (const [text, anchor] of page.aliasPairs || []) {
          const key = text + '\n' + anchor;
          const entry = changes.get(key) || { text, count: 0 };
          entry.count += step;
          changes.set(key, entry);
        }
      }
    };
    count(replaced, -1);
    count(regionPages, 1);
    if (!known) return sum(replaced) === sum(regionPages);
    const texts = new Set([...changes.values()].filter((entry) => entry.count).map((entry) => entry.text));
    if (!texts.size) return true;
    if (noteHeadings || !table?.valid || aliases.size + texts.size > MAX_ALIASES) return false;
    const bases = new Set([...texts].map((text) => headingSlug(text) || 'section'));
    const codes = new Set([...bases].map((base) => table.strings.codes.get(base)).filter((code) => code !== undefined));
    for (let index = 0; codes.size && index < table.length; index += 1) if (codes.has(table.bases[index])) return false;
    for (const page of regionPages) {
      for (const heading of page.headingAssignments || []) if (bases.has(heading.base)) return false;
    }
    for (const list of [pages, regionPages]) {
      for (const page of list) if (page.aliasedHeadings?.some((text) => texts.has(text))) return false;
    }
    for (const text of texts) aliases.set(text, null);
    return true;
  }

  function sameSequence(entry) {
    return Boolean(entry) && entry.old.length === entry.fresh.length
      && entry.old.every((code, index) => code === entry.fresh[index]);
  }

  // Page entries carry ordinals until finish() numbers them.
  function resolveFootnoteAssignments(entries, ids) {
    if (!Array.isArray(entries) || !entries.length) return [];
    const result = [];
    for (const entry of entries) {
      if (!Number.isSafeInteger(entry?.ordinal)) { result.push(entry); continue; }
      const id = ids?.[entry.ordinal];
      if (!Number.isSafeInteger(id)) throw new Error('A footnote number is missing');
      if (id >= 0) result.push({ id, subId: entry.subId, label: entry.label });
    }
    return result;
  }

  // Runs markdown-it's core rules as parse() does, without building the
  // footnote list (or the worker's stream capture around it).
  function runCoreRules(parser, state, after = null) {
    let started = after === null;
    for (const rule of parser.core.ruler.__rules__) {
      if (!started) { started = rule.name === after; continue; }
      if (!rule.enabled || rule.name === 'footnote_tail' || rule.name.startsWith('markdown_vision_stream_footnote')) continue;
      rule.fn(state);
    }
  }

  // The HTML of one footer note's body, as the whole document renders it.
  // A labeled note parses its definition's source again; an inline note
  // parses its content. Either way the references in it take the numbers
  // the scan gave them, and the headings their IDs.
  function renderFootnoteBody(parser, item, source, ids, references, decorate = null) {
    mapFootnoteDefinitions(parser);
    const assigned = item.refs.filter((entry) => ids[entry.ordinal] >= 0);
    const env = { references: references || {}, footnotes: { refs: Object.create(null), list: [] } };
    for (const { label } of assigned) if (label !== null) env.footnotes.refs[':' + label] = -1;
    const inlineNote = item.label === null;
    const state = new parser.core.State(inlineNote ? item.content : source, parser, env);
    let body;
    if (inlineNote) {
      const children = [];
      parser.inline.parse(item.content, parser, env, children);
      const open = new state.Token('paragraph_open', 'p', 1);
      const inline = new state.Token('inline', '', 0);
      const close = new state.Token('paragraph_close', 'p', -1);
      open.block = close.block = true;
      inline.content = item.content;
      inline.children = children;
      body = state.tokens = [open, inline, close];
      runCoreRules(parser, state, 'footnote_tail');
    } else {
      // A definition with no text of its own to show.
      if (item.sourceEnd <= item.sourceStart) return { html: '', endsParagraph: false };
      runCoreRules(parser, state);
      const open = state.tokens.findIndex((token) => token.type === 'footnote_reference_open'
        && token.meta?.label === item.label && token.map?.[0] === item.line);
      const close = state.tokens.findIndex((token, index) => index > open && token.type === 'footnote_reference_close');
      if (open < 0 || close < 0) throw new Error('A footnote definition could not be read again');
      body = state.tokens.slice(open + 1, close);
    }
    let position = 0;
    for (const token of body) {
      for (const child of token.children || []) {
        if (child.type !== 'footnote_ref') continue;
        const entry = assigned[position++];
        if (!entry || entry.label !== (child.meta?.label ?? null)) throw new Error('A footnote definition could not be read again');
        child.meta = entry.label === null ? { id: ids[entry.ordinal] }
          : { id: ids[entry.ordinal], subId: entry.subId, label: entry.label };
      }
    }
    decorate?.(body, state.src.split('\n'));
    const headings = body.filter((token) => token.type === 'heading_open');
    if (position !== assigned.length || headings.length !== (item.headings?.length || 0)) {
      throw new Error('A footnote definition could not be read again');
    }
    headings.forEach((token, index) => {
      const { id, section } = item.headings[index];
      token.attrSet('id', id);
      const at = token.attrIndex('data-section-anchor');
      if (section) token.attrSet('data-section-anchor', section);
      else if (at >= 0) token.attrs.splice(at, 1);
    });
    return { html: parser.renderer.render(body, parser.options, env), endsParagraph: body.at(-1)?.type === 'paragraph_close' };
  }

  root.MarkdownVisionScanIndex = { MarkdownScanIndex, HeadingIdSet, atxHeading, listMarkerEnd, renumberHeadings, adoptHeadingIds, HeadingTable, assignRegionHeadingIds,
    editsBetween, composeEditSpan, planRegionScan, mergeRegionScan, mergeRegionAliases, sameFootnotes, adoptFootnotes,
    resolveFootnoteAssignments, renderFootnoteBody, parsePage, isTextPart, renderTextPart,
    withoutFenceIndent, MAX_PAGE_SOURCE_CHARS,
    settlePart, settleParts };
})(typeof self === 'undefined' ? globalThis : self);
