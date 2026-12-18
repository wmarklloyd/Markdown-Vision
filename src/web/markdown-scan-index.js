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
// exactly. A document the scanner cannot index exactly is reported as
// ineligible, and the caller falls back to the full context pass.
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
  const MAX_CONTEXT_RANGES_PER_PAGE = 2048;
  const MAX_ALIASES = 65536;

  const isSpace = (code) => code === SPACE || code === TAB;
  const plainLabel = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 160);

  function hash32(text) {
    let value = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 0x01000193);
    }
    return (value >>> 0) || 1;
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
    constructor({ parser, headingText, pageChars, maxPageChars, maxReferenceBytes = 64 * 1024 * 1024,
      maxHeadingIdBytes = 256 * 1024 * 1024, onPage }) {
      this.parser = parser;
      this.headingText = headingText;
      this.pageChars = pageChars;
      this.maxPageChars = maxPageChars;
      this.maxReferenceBytes = maxReferenceBytes;
      this.maxHeadingIdBytes = maxHeadingIdBytes;
      this.onPage = onPage;
      this.eligible = true;
      this.reason = '';
      this.references = Object.create(null);
      this.referenceCount = 0;
      this.referenceBytes = 0;
      this.aliases = new Map();
      this.headingTexts = new HashSet32();
      this.usedIds = new HeadingIdSet();
      this.nextSuffix = new Map();
      this.missedHeadingKeys = new Set();
      this.fastText = new Map();
      this.carry = '';
      this.offset = 0;
      this.pages = 0;
      this.pageStart = 0;
      this.lineNumber = 0;
      this.page = this._newPage();
      this.group = this._newGroup();
      this.prevBlank = true;
      this.span = null;
    }

    _newPage() {
      return { firstLine: this.lineNumber, headings: [], anchors: [], ranges: [], overflow: false,
        accessibility: null, label: '' };
    }

    _newGroup() {
      return { lines: [], firstLine: this.lineNumber, complex: false, containerSeen: false,
        htmlMaybe: false, uncertain: false, verifyAfter: 0, fence: null, previousBlank: true, natives: [] };
    }

    ineligible(reason) {
      if (!this.eligible) return;
      this.eligible = false;
      this.reason = reason;
      this.page = this.group = null;
      this.references = this.aliases = this.usedIds = this.nextSuffix = this.fastText = null;
      this.missedHeadingKeys = this.headingTexts = null;
    }

    push(text) {
      if (!this.eligible) return;
      let source = this.carry + text;
      let position = 0;
      for (;;) {
        const newline = source.indexOf('\n', position);
        if (newline < 0) break;
        this._line(source.slice(position, newline), true);
        if (!this.eligible) return;
        position = newline + 1;
      }
      this.carry = source.slice(position);
      source = null;
      if (this.carry.length > this.maxPageChars) this.ineligible('oversized block');
    }

    finish() {
      if (!this.eligible) return null;
      if (this.carry || this.offset === 0) this._line(this.carry, false);
      this.carry = '';
      if (!this.eligible) return null;
      this._closeGroup();
      if (this.eligible) this._emitPage(this.offset);
      if (!this.eligible) return null;
      for (const key of this.missedHeadingKeys) {
        if (this.references[key] !== undefined) {
          this.ineligible('heading references');
          return null;
        }
      }
      for (const label in this.references) {
        if (/^#[\w-]+$/.test(this.references[label]?.href || '')) {
          this.ineligible('local references');
          return null;
        }
      }
      return { pages: this.pages, references: this.references, length: this.offset };
    }

    _line(raw, terminated) {
      if (!this.eligible) return;
      const lineStart = this.offset;
      const lineLength = raw.length + (terminated ? 1 : 0);
      let body = raw.charCodeAt(raw.length - 1) === 13 ? raw.slice(0, -1) : raw;
      if (body.indexOf('\r') !== -1) { this.ineligible('carriage returns'); return; }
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
        const pageDue = lineStart - this.pageStart >= this.pageChars;
        let cut = !this.group.uncertain && !this.span;
        if (this.group.uncertain && pageDue && lineStart >= this.group.verifyAfter) {
          cut = this._startsRootBlock(this.group, body);
          if (!cut) this.group.verifyAfter = lineStart + 64 * 1024;
        }
        if (cut) {
          this._closeGroup();
          if (!this.eligible) return;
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
      this._classify(body, first, indent, blank, lineIndex, lineStart);
      this._trackSpans(body, indent, blank);
      group.previousBlank = blank;
      this.prevBlank = blank;
      this.offset += lineLength;
      this.lineNumber += 1;
      if (this.offset - this.pageStart > this.maxPageChars) this.ineligible('oversized block');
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

    _classify(body, first, indent, blank, lineIndex, lineStart) {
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
      if (body.indexOf('^[') !== -1) { this.ineligible('footnotes'); return; }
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
        this.ineligible('footnotes');
        return;
      }
      if (lead === HASH) {
        const heading = first === 0 && body.charCodeAt(0) === HASH ? atxHeading(body) : null;
        if (heading && !group.htmlMaybe) group.natives.push({ line: lineIndex, heading });
        else if (heading || atxHeading(remainder)) group.complex = true;
      } else if (lead === 91) {
        if (remainder.indexOf(']:') > 0 || remainder.indexOf(']') < 0) group.complex = true;
        if (remainder.indexOf(']:') > 0) this._range(lineStart, lineEnd, 'reference-definition');
      }
      // A setext underline, on its own line or inside a container. A line of
      // only "-" and spaces after a paragraph underlines it rather than
      // starting an empty list item.
      if (!group.previousBlank && ((indent <= 3 && /^(?:=+|-+)[ \t]*$/.test(body.slice(first)))
          || /^(?:=+|-+)[ \t]*$/.test(remainder))) {
        group.complex = true;
      }
      if (body.indexOf('](') !== -1 && LOCAL_LINK.test(body)) group.complex = true;
      if (body.indexOf('="') !== -1 && /(?:\sid|data-section-anchor)="/.test(body)) group.complex = true;
      if (body.indexOf('`') !== -1) this._range(lineStart, lineEnd, 'inline-code');
      else if (body.indexOf('<') !== -1) this._range(lineStart, lineEnd, 'html');
      else if (body.indexOf('[') !== -1 || body.indexOf(']') !== -1 || body.indexOf('!') !== -1) {
        this._range(lineStart, lineEnd, 'link');
      }
      if (body.indexOf('[') !== -1) this._range(lineStart, lineEnd, 'potential-reference-definition');
      if (body.indexOf('|') !== -1) this._range(lineStart, lineEnd, 'table');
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
      if (ranges.length >= MAX_CONTEXT_RANGES_PER_PAGE) {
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
      if (this.eligible && !this.page.label) {
        const text = group.lines.find((line) => line.trim());
        if (text) this.page.label = plainLabel(containerRemainder(text, 0).replace(/^#+[ \t]*/, ''));
      }
    }

    _parseGroup(group) {
      const parser = this.parser;
      const source = group.lines.join('\n') + '\n';
      const scan = this;
      const references = new Proxy(this.references, {
        set(target, label, value) {
          if (target[label] === undefined) {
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
      if (tokens.some((token) => token.type.startsWith('footnote'))) { this.ineligible('footnotes'); return; }
      if (this.referenceBytes > this.maxReferenceBytes) { this.ineligible('reference definitions'); return; }
      // Aliases first: the full render collects every alias before it
      // assigns any heading ID.
      const inlineChildren = new Map();
      const children = (token) => {
        if (!inlineChildren.has(token)) {
          inlineChildren.set(token, this._parseInline(token.content).children);
        }
        return inlineChildren.get(token);
      };
      for (const token of tokens) {
        if (token.type === 'html_block') this._anchorsFrom(token.content);
        if (token.type !== 'inline') continue;
        if (token.content.indexOf('](') !== -1) {
          this._aliasesFrom(children(token));
          if (!this.eligible) return;
        }
        if (token.content.indexOf('<') !== -1) {
          for (const child of children(token)) if (child.type === 'html_inline') this._anchorsFrom(child.content);
        }
      }
      for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        if (token.type !== 'heading_open') continue;
        const inline = tokens[index + 1];
        const level = Number(token.tag.slice(1));
        this._heading(group.firstLine + token.map[0], level, inline.content,
          HEADING_FAST_UNSAFE.test(inline.content) ? children(inline) : null);
        if (!this.eligible) return;
      }
    }

    // Inline parse with the references known so far. Labels it looks up and
    // does not find are checked against the final references at the end.
    _parseInline(content) {
      const references = this.references;
      const missed = this.missedHeadingKeys;
      const lookup = new Proxy(references, {
        get(target, key) {
          const value = target[key];
          if (value === undefined && typeof key === 'string') missed.add(key);
          return value;
        },
      });
      const tokens = this.parser.parseInline(content, { references: lookup });
      if (missed.size > MAX_ALIASES) this.ineligible('heading references');
      return tokens[0] || { children: [] };
    }

    _aliasesFrom(children) {
      for (let index = 0; index < children.length - 2; index += 1) {
        const link = children[index];
        const label = children[index + 1];
        const href = link.type === 'link_open' && link.attrGet('href');
        if (!href || !/^#[\w-]+$/.test(href) || label.type !== 'text' || children[index + 2].type !== 'link_close') continue;
        const text = label.content.toLowerCase();
        const anchor = href.slice(1);
        if (this.aliases.get(text) !== anchor && this.headingTexts.has(hash32(text))) {
          this.ineligible('heading aliases');
          return;
        }
        this.aliases.set(text, anchor);
        if (this.aliases.size > MAX_ALIASES) { this.ineligible('heading aliases'); return; }
      }
    }

    _anchorsFrom(html) {
      for (const match of html.matchAll(ANCHOR_ATTRIBUTE)) this.page.anchors.push(match[1]);
    }

    _heading(line, level, content, children) {
      let text;
      let label;
      if (children) {
        this._aliasesFrom(children);
        if (!this.eligible) return;
        text = this.headingText({ children });
        label = plainLabel(children.map(({ type, content: value }) => (type === 'text' || type === 'code_inline'
          ? value : ' ')).join('') || content);
      } else if (HEADING_FAST_UNSAFE.test(content)) {
        const inline = this._parseInline(content);
        return this._heading(line, level, content, inline.children);
      }
      // Repeated heading texts are common; their derived values are cached.
      const cacheKey = children ? null : content;
      let derived = cacheKey === null ? undefined : this.fastText.get(cacheKey);
      if (derived === undefined) {
        if (!children) text = content.trim().toLowerCase();
        const section = text.match(/^(\d+)\.\s/);
        derived = { text, label: children ? label : plainLabel(content), hash: hash32(text),
          slug: text.replace(/[^\p{L}\p{N}_ -]/gu, '').replace(/\s+/g, '-'),
          shortId: section ? 'section-' + section[1] : null };
        if (cacheKey !== null && this.fastText.size < 4096) this.fastText.set(cacheKey, derived);
      }
      ({ text, label } = derived);
      this.headingTexts.add(derived.hash);
      const base = this.aliases.get(text) || derived.slug || 'section';
      const shortId = derived.shortId;
      const used = this.usedIds;
      let id = base;
      if (used.has(id)) {
        let suffix = this.nextSuffix.get(base) ?? 1;
        do { id = base + '-' + suffix++; } while (used.has(id));
        this.nextSuffix.set(base, suffix);
      }
      used.add(id);
      const sectionAnchor = shortId && !used.has(shortId) ? shortId : null;
      if (sectionAnchor) used.add(sectionAnchor);
      if (used.bytes + this.nextSuffix.size * 64 + this.headingTexts.bytes > this.maxHeadingIdBytes) {
        this.ineligible('heading ids');
        return;
      }
      const page = this.page;
      page.headings.push({ line: line - page.firstLine, id, section: sectionAnchor });
      page.anchors.push(id);
      if (sectionAnchor) page.anchors.push(sectionAnchor);
      page.accessibility ||= { headingTag: 'h' + level, headingId: id, label };
    }

    _emitPage(end) {
      const page = this.page;
      const start = this.pageStart;
      if (end <= start) return;
      this.onPage({
        sourceStart: start, sourceEnd: end, headingAssignments: page.headings, footnoteAssignments: [],
        contextRanges: page.overflow ? [] : page.ranges.map((range) => ({
          start: range.start, end: Math.min(range.end, end), kind: range.kind,
        })).filter((range) => range.end > range.start && range.start >= start),
        contextOverflow: page.overflow,
        anchors: page.anchors,
        accessibility: page.accessibility || { headingTag: '', headingId: '', label: page.label },
      });
      this.pages += 1;
      this.pageStart = end;
      this.page = this._newPage();
    }
  }

  root.MarkdownVisionScanIndex = { MarkdownScanIndex, HeadingIdSet, atxHeading, listMarkerEnd };
})(typeof self === 'undefined' ? globalThis : self);
