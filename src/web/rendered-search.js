((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionRenderedSearch = api;
})(globalThis, () => {
  'use strict';

  // Find in rendered text. The Reader's search text for a page is the text of
  // its sanitized DOM: text nodes in document order, without the subtrees of
  // excluded elements, with "\n" put between two text nodes that a block
  // element starts or ends between (unless the text already ends with "\n").
  // Workers derive the same text from a page's rendered HTML, count its
  // matches, and the page joins pages and settles matches near page joins.

  function searchFold(text, locale) {
    // Fold Greek sigma variants and German sharp s while preserving offsets
    // through the segment mapping in caseInsensitivePositions.
    return text.toLocaleLowerCase(locale).normalize('NFD').replace(/ς/g, 'σ').replace(/ß/g, 'ss');
  }

  // The folded length of a segment, remembered: a page repeats few different
  // ones, and folding each alone costs more than folding the page.
  const MAX_FOLDED_LENGTHS = 8192;
  let foldedLengths = new Map();
  let foldedLengthsLocale = null;
  function foldedLength(segment, locale) {
    if (foldedLengthsLocale !== locale || foldedLengths.size >= MAX_FOLDED_LENGTHS) {
      foldedLengths = new Map();
      foldedLengthsLocale = locale;
    }
    let length = foldedLengths.get(segment);
    if (length === undefined) foldedLengths.set(segment, length = searchFold(segment, locale).length);
    return length;
  }

  let searchSegmenterConstructor = null;
  let searchSegmenter = null;
  // Where each folded character came from, reused: new arrays for every piece
  // of a 1 GB document came to 7 GB, which WebKit let build up.
  const MAX_KEPT_OFFSETS = 1 << 20;
  let keptStarts = new Int32Array(0);
  let keptEnds = new Int32Array(0);
  function offsetArrays(length) {
    if (length > MAX_KEPT_OFFSETS) return [new Int32Array(length), new Int32Array(length)];
    if (keptStarts.length < length) {
      const size = Math.min(MAX_KEPT_OFFSETS, Math.max(length, 4096, keptStarts.length * 2));
      keptStarts = new Int32Array(size);
      keptEnds = new Int32Array(size);
    }
    return [keptStarts, keptEnds];
  }

  // Turkish, Azeri and Lithuanian fold ASCII letters, or letters by what
  // follows them, in their own way.
  let plainFoldingLocale = null;
  let plainFolding = false;
  function foldsPlainly(locale) {
    if (plainFoldingLocale !== (locale ?? '')) {
      plainFoldingLocale = locale ?? '';
      plainFolding = 'I'.toLocaleLowerCase(locale) === 'i' && 'I\u0300'.toLocaleLowerCase(locale).length === 2;
    }
    return plainFolding;
  }

  // Non-overlapping matches, left to right, as offsets into the text. Lines of
  // ASCII are searched as they are; only the others are folded and mapped.
  function caseInsensitivePositions(text, query, locale) {
    if (!query) return [];
    const lowerQuery = searchFold(query, locale);
    if (!foldsPlainly(locale) || lowerQuery.includes('\n')) {
      return foldedPositions(text, query, lowerQuery, locale, /\p{M}/u.test(text));
    }
    const positions = [];
    const pattern = /^[\x00-\x7f]*$/.test(lowerQuery)
      ? new RegExp(lowerQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null;
    const searchAscii = (from, to) => {
      if (!pattern || to - from < lowerQuery.length) return;
      const part = from === 0 && to === text.length ? text : text.slice(from, to);
      pattern.lastIndex = 0;
      while (pattern.test(part)) {
        const end = from + pattern.lastIndex;
        positions.push({ start: end - lowerQuery.length, end });
      }
    };
    const other = /[^\x00-\x7f]/g;
    let marks = null;
    let searched = 0;
    while (searched < text.length) {
      other.lastIndex = searched;
      if (!other.test(text)) break;
      const at = other.lastIndex - 1;
      const lineStart = at === 0 ? 0 : Math.max(searched, text.lastIndexOf('\n', at - 1) + 1);
      const newline = text.indexOf('\n', at);
      const lineEnd = newline < 0 ? text.length : newline + 1;
      searchAscii(searched, lineStart);
      const line = lineStart === 0 && lineEnd === text.length ? text : text.slice(lineStart, lineEnd);
      marks ??= /\p{M}/u.test(text);
      for (const match of foldedPositions(line, query, lowerQuery, locale, marks, true)) {
        match.start += lineStart;
        match.end += lineStart;
        positions.push(match);
      }
      searched = lineEnd;
    }
    searchAscii(searched, text.length);
    return positions;
  }

  // `marks`: the text this is from has combining marks.
  function foldedPositions(text, query, lowerQuery, locale, marks, plain = false) {
    const lowerText = searchFold(text, locale);
    if (plain && !lowerText.includes(lowerQuery)) return [];
    const directOffsets = /^[\x00-\x7f]*$/.test(text) || (text === lowerText && !marks);
    const [starts, ends] = directOffsets ? [] : offsetArrays(lowerText.length);
    let mapped = 0;
    let offset = 0;
    if (!directOffsets) {
      // Keep combining marks with their base so canonical reordering does not
      // detach a highlight from the text the user sees.
      let segments = text;
      if (marks) {
        if (typeof Intl.Segmenter === 'function') {
          if (searchSegmenterConstructor !== Intl.Segmenter) {
            searchSegmenterConstructor = Intl.Segmenter;
            searchSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
          }
          segments = searchSegmenter.segment(text);
        } else {
          segments = text.match(/\P{M}\p{M}*|\p{M}+/gu) || [];
        }
      }
      for (const part of segments) {
        const segment = typeof part === 'string' ? part : part.segment;
        const end = offset + segment.length;
        // An ASCII character folds to one character in every locale.
        const length = segment.length === 1 && segment.charCodeAt(0) < 128 ? 1 : foldedLength(segment, locale);
        for (let i = 0; i < length; i += 1) {
          starts[mapped] = offset;
          ends[mapped] = end;
          mapped += 1;
        }
        offset = end;
      }
    }
    // Context-sensitive casing can change expansion lengths in some locales.
    // In that case, use Unicode case-insensitive matching with native offsets.
    if (!directOffsets && mapped !== lowerText.length) {
      const pattern = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return [...text.matchAll(new RegExp(pattern, 'giu'))]
        .map(match => ({ start: match.index, end: match.index + match[0].length }));
    }
    const positions = [];
    let cursor = 0;
    let index = lowerText.indexOf(lowerQuery);
    while (index !== -1) {
      const start = directOffsets ? index : starts[index];
      const end = directOffsets ? index + lowerQuery.length : ends[index + lowerQuery.length - 1];
      if (start < cursor) { index = lowerText.indexOf(lowerQuery, index + 1); continue; }
      positions.push({ start, end });
      cursor = end;
      index = lowerText.indexOf(lowerQuery, index + lowerQuery.length);
    }
    return positions;
  }

  // How far a match can reach, in source characters: a match is never found
  // from less text than this. Reader Find has used this bound since it
  // searched windows of the rendered text.
  function matchReach(query) {
    return query.length * 4 + 8;
  }

  const SEARCH_BLOCK_TAGS = new Set(['br', 'p', 'div', 'li', 'ul', 'ol', 'blockquote', 'pre', 'table', 'tr', 'th', 'td',
    'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary', 'figure', 'figcaption']);
  const SEARCH_EXCLUDED_TAGS = new Set(['button', 'input', 'select', 'textarea', 'script', 'style']);
  const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source',
    'track', 'wbr']);
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

  function decodeText(text) {
    if (text.indexOf('&') < 0) return text;
    let failed = false;
    const decoded = text.replace(/&(?:#[xX]([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([a-zA-Z]+));|&/g, (whole, hex, decimal, name) => {
      if (hex || decimal) {
        const code = hex ? parseInt(hex, 16) : Number(decimal);
        if (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) return String.fromCodePoint(code);
      } else if (name && Object.hasOwn(ENTITIES, name)) {
        return ENTITIES[name];
      }
      failed = true;
      return whole;
    });
    return failed ? null : decoded;
  }

  function attributesOf(text) {
    const attributes = new Map();
    const pattern = /\s([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let match;
    while ((match = pattern.exec(text))) {
      const name = match[1].toLowerCase();
      if (!attributes.has(name)) attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '');
    }
    return attributes;
  }

  // The search text of rendered HTML whose tags the renderer wrote (no raw
  // HTML from the document). Returns null where it cannot be sure the
  // sanitized DOM gives the same text: an unknown entity, a comment, a tag
  // the sanitizer replaces, or unbalanced markup.
  function htmlSearchText(html, { allowedTags = null } = {}) {
    const fail = (why) => { htmlSearchText.lastFailure = why; return null; };
    const stack = [];
    let excludedDepth = 0;
    // Pieces joined at the end; endsWith on a growing string would flatten
    // it on every text node.
    const parts = [];
    let length = 0;
    let last = '';
    let boundary = false;
    let leading = false;
    let seenText = false;
    let position = 0;
    const addText = (raw) => {
      if (excludedDepth || !raw) return true;
      const value = decodeText(raw);
      if (value === null) return false;
      if (!value) return true;
      if (boundary && length && last !== '\n') {
        parts.push('\n');
        length += 1;
      }
      boundary = false;
      seenText = true;
      parts.push(value);
      length += value.length;
      last = value[value.length - 1];
      return true;
    };
    const addBoundary = () => {
      boundary = true;
      if (!seenText) leading = true;
    };
    // The renderer escapes ">" in attribute values, so a tag ends at the
    // first ">".
    const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/y;
    // The sanitizer trims whitespace (not nonbreaking spaces) from the text
    // at the start and end of a rendered fragment.
    const edgeTrim = (raw, start, end) => {
      let value = raw;
      if (start) value = value.replace(/^[^\S\u00a0]+/, '');
      if (end && !stack.length) value = value.replace(/[^\S\u00a0]+$/, '');
      return value;
    };
    for (;;) {
      const next = html.indexOf('<', position);
      if (next === -1) {
        const raw = edgeTrim(html.slice(position), position === 0, true);
        if (!addText(raw)) return fail(`entity near ${JSON.stringify(raw.slice(0, 40))}`);
        break;
      }
      const raw = edgeTrim(html.slice(position, next), position === 0, false);
      if (!addText(raw)) return fail(`entity near ${JSON.stringify(raw.slice(0, 40))}`);
      tag.lastIndex = next;
      const match = tag.exec(html);
      if (!match) return fail(`markup ${JSON.stringify(html.slice(next, next + 40))}`);
      position = tag.lastIndex;
      const closing = match[1] === '/';
      const name = match[2].toLowerCase();
      if (allowedTags && !allowedTags.has(name)) return fail(`tag ${name}`);
      if (closing) {
        const open = stack.pop();
        if (!open || open.name !== name) return fail(`</${name}> closes <${open?.name}>`);
        if (open.excluded) excludedDepth -= 1;
        else if (open.block && !excludedDepth) addBoundary();
        continue;
      }
      const rest = match[3];
      let excluded = SEARCH_EXCLUDED_TAGS.has(name);
      let block = SEARCH_BLOCK_TAGS.has(name);
      // Only these attributes change the search text; parse the tag's
      // attributes only when one of them may be there.
      if (rest.length > 1 && (rest.includes('hidden') || rest.includes('status') || rest.includes('code-block-controls')
          || rest.includes('large-paragraph-fragment') || rest.includes('large-code-fragment')
          || rest.includes('large-source-block-fragment'))) {
        const attributes = attributesOf(rest);
        const classes = ` ${attributes.get('class') || ''} `.replace(/\s+/g, ' ');
        excluded = excluded || attributes.has('hidden') || attributes.get('role') === 'status'
          || classes.includes(' code-block-controls ');
        block = block && !classes.includes(' large-paragraph-fragment ')
          && !(name === 'pre' && / large-(?:code|source-block)-fragment /.test(classes));
      }
      if (!excludedDepth && !excluded && block) addBoundary();
      if (VOID_TAGS.has(name) || rest.endsWith('/')) continue;
      stack.push({ name, excluded, block });
      if (excluded) excludedDepth += 1;
    }
    if (stack.length) return fail(`<${stack.at(-1).name}> is not closed`);
    return { text: parts.join(''), leading: seenText ? leading : boundary, trailing: boundary };
  }

  // Page by page, in order: settles the matches of the joined text exactly as
  // one left-to-right scan of it would. A page comes either as its text, or
  // as a worker's result: the matches it counted (those that start where the
  // page text alone decides them), the page's head and its tail.
  class RenderedFindMerger {
    constructor(query, locale) {
      this.query = query;
      this.locale = locale;
      this.reach = matchReach(query);
      this.count = 0;
      // Absolute offsets into the joined text.
      this.cursor = 0;
      this.end = 0;
      this.bufferStart = 0;
      this.buffer = '';
      this.pending = false;
      this.empty = true;
      this.lastChar = '';
      // Pages whose text is (partly) in the buffer: { pageIndex, start, length }.
      this.spans = [];
      // In result order: { firstResult, count, pageIndex, from } for a
      // worker's matches, { firstResult, count: 1, start, end } for one
      // settled here, with start and end as { pageIndex, offset }.
      this.checkpoints = [];
      this.firstMatch = null;
    }

    _separator(text, leading) {
      if (!text.length) {
        this.pending = this.pending || leading;
        return 0;
      }
      const separate = (this.pending || leading) && !this.empty
        && !(this.buffer.length ? this.buffer.endsWith('\n') : this.lastChar === '\n');
      if (separate) {
        this._append('\n', null);
      }
      return separate ? 1 : 0;
    }

    _append(text, pageIndex) {
      if (!text.length) return;
      if (pageIndex !== null) {
        const last = this.spans.at(-1);
        if (last && last.pageIndex === pageIndex && last.start + last.length === this.end) last.length += text.length;
        else this.spans.push({ pageIndex, start: this.end, length: text.length });
      }
      this.buffer += text;
      this.end += text.length;
      this.lastChar = text[text.length - 1];
      this.empty = false;
    }

    _position(offset) {
      for (const span of this.spans) {
        if (offset >= span.start && offset <= span.start + span.length) {
          return { pageIndex: span.pageIndex, offset: offset - span.start };
        }
      }
      return null;
    }

    _record(checkpoint) {
      this.checkpoints.push(checkpoint);
      if (!this.firstMatch) this.firstMatch = checkpoint;
    }

    // Settles the buffered matches that start before limit (absolute), and
    // those that the buffer shows completely when final is true.
    _settle(limit, final = false) {
      const from = Math.max(this.cursor, this.bufferStart);
      const text = this.buffer.slice(from - this.bufferStart);
      for (const match of caseInsensitivePositions(text, this.query, this.locale)) {
        const start = from + match.start;
        const end = from + match.end;
        if (start >= limit && !(final && end <= this.end)) break;
        const startAt = this._position(start);
        const endAt = this._position(end);
        // A match never covers an inserted "\n" between pages in practice
        // (queries are one line); count it, but it has no node to show.
        this._record({ firstResult: this.count, count: 1, start: startAt, end: endAt });
        this.count += 1;
        this.cursor = end;
      }
    }

    _trim() {
      const keep = Math.max(this.cursor, this.end - this.reach);
      if (keep > this.bufferStart) {
        this.buffer = this.buffer.slice(keep - this.bufferStart);
        this.bufferStart = keep;
      }
      while (this.spans.length && this.spans[0].start + this.spans[0].length < this.bufferStart) this.spans.shift();
    }

    // A page given as its whole text.
    addText(pageIndex, { text, leading, trailing }) {
      this._separator(text, leading);
      if (text.length) {
        this._append(text, pageIndex);
        this._settle(this.end - this.reach);
        this._trim();
        this.pending = trailing;
      } else {
        this.pending = this.pending || trailing;
      }
    }

    // A worker's result for a page. Returns { rescanFrom } when the worker
    // counted from an offset that the matches before the page make wrong;
    // call again with a result counted from there.
    addCounted(pageIndex, result) {
      const { length, leading, trailing, head, tail, tailStart, from, count, firstStart, lastEnd } = result;
      if (length <= 2 * this.reach) throw new RangeError('A short page is added as text');
      const saved = { count: this.count, cursor: this.cursor, end: this.end, bufferStart: this.bufferStart,
        buffer: this.buffer, pending: this.pending, empty: this.empty, lastChar: this.lastChar,
        spans: this.spans.map((span) => ({ ...span })), checkpoints: this.checkpoints.length, firstMatch: this.firstMatch };
      this._separator('x', leading);
      const start = this.end;
      // Settle the matches that start before the page, with its head in view.
      this._append(head, pageIndex);
      this._settle(start);
      const into = Math.max(0, this.cursor - start);
      // The worker's matches are the scan's when no match before the page
      // reaches past where the worker's first one starts.
      if (into < from || (into > from && count > 0 && firstStart < into)) {
        Object.assign(this, saved, { checkpoints: this.checkpoints.slice(0, saved.checkpoints) });
        return { rescanFrom: into };
      }
      if (count > 0) {
        this._record({ firstResult: this.count, count, pageIndex, from, length });
        this.count += count;
        this.cursor = start + lastEnd;
      }
      // The page's middle is not kept; continue from its tail.
      const keep = Math.max(this.cursor, start + tailStart);
      this.buffer = tail;
      this.bufferStart = start + tailStart;
      this.end = start + length;
      this.lastChar = tail.length ? tail[tail.length - 1] : this.lastChar;
      this.spans = [{ pageIndex, start, length }];
      if (keep > this.bufferStart) {
        this.buffer = this.buffer.slice(keep - this.bufferStart);
        this.bufferStart = keep;
      }
      this.pending = trailing;
      return null;
    }

    finish() {
      this._settle(this.end, true);
      this.buffer = '';
      this.bufferStart = this.end;
    }

    // Where result index is: a worker's match by its ordinal within the page,
    // or the start and end of a match settled here.
    locate(index) {
      let low = 0;
      let high = this.checkpoints.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        const checkpoint = this.checkpoints[middle];
        if (checkpoint.firstResult + checkpoint.count <= index) low = middle + 1;
        else high = middle;
      }
      const checkpoint = this.checkpoints[low];
      if (!checkpoint || index < checkpoint.firstResult) return null;
      if (checkpoint.pageIndex !== undefined) {
        return { pageIndex: checkpoint.pageIndex, from: checkpoint.from, length: checkpoint.length,
          ordinal: index - checkpoint.firstResult };
      }
      return { start: checkpoint.start, end: checkpoint.end };
    }
  }

  // What a worker reports for a page's text: the matches that the page text
  // alone decides, counted from offset from, and the head and tail the
  // merger needs at the page's joins.
  function countPageMatches(text, query, locale, from = 0) {
    const reach = matchReach(query);
    const limit = text.length - reach;
    let count = 0;
    let firstStart = -1;
    let lastEnd = from;
    for (const match of caseInsensitivePositions(text.slice(from), query, locale)) {
      const start = from + match.start;
      if (start >= limit) break;
      if (firstStart < 0) firstStart = start;
      count += 1;
      lastEnd = from + match.end;
    }
    const tailStart = Math.max(lastEnd, limit);
    return { length: text.length, from, count, firstStart, lastEnd, head: text.slice(0, reach), tail: text.slice(tailStart), tailStart };
  }

  // Whether an ordinary page's rendered text can contain query, decided from
  // its Markdown source without rendering it. False only when it cannot:
  // the page is then left out of Find. (Such a page begins and ends at a
  // block, so its text sits between "\n"s, which a query never spans.)
  //
  // Rendered text is the source's own characters, in order, except where
  // the renderer removes markup (emphasis and strikethrough delimiters,
  // backticks, link and image brackets and destinations, escapes), decodes
  // text (entities, %-escapes and punycode in links), writes text of its own
  // (footnote numbers, alert titles), or takes HTML from the document. A
  // page with any of the latter is searched. Otherwise a match is either in
  // the folded source as it stands, or it starts as a piece of the query
  // that ends just before removed markup and goes on just after it. Both are
  // looked for, the second by where each kind of markup can end.
  const PAGE_GENERATES_TEXT = /<[^\s<>]|&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});|%[0-9A-Fa-f]{2}|xn--|\[\^|\^\[|\[!/i;
  const MARK_AFTER_PUNCTUATION = /[!-/:-@[-`{-~]\p{M}/u;
  // Characters that may begin markup the renderer removes.
  const REMOVABLE = new Set(['*', '_', '~', '`', '[', ']', '!', '\\', '^']);
  let pageFilterKey = null;
  let pageFilter = null;

  function pageFilterFor(query, locale) {
    const key = `${locale}\u0000${query}`;
    if (pageFilterKey === key) return pageFilter;
    pageFilterKey = key;
    const folded = searchFold(query, locale);
    // Folding that depends on neighbors, marks at the query's ends, and
    // replaced NULs are not decided from the source.
    if (!folded || !foldsPlainly(locale) || /^\p{M}|\p{M}$|[\n\r\ufffd]/u.test(folded)) return pageFilter = null;
    // Knuth-Morris-Pratt: border[k] is the longest proper prefix of the
    // query's first k characters that also ends them.
    const border = new Int32Array(folded.length + 1);
    border[0] = -1;
    for (let k = 1, b = 0; k < folded.length; k += 1) {
      while (b > 0 && folded[k] !== folded[b]) b = border[b];
      if (folded[k] === folded[b]) b += 1;
      border[k + 1] = b;
    }
    // After markup that follows k matched characters, the characters a
    // match can go on with: the next one after k or after any of its borders.
    const next = new Array(folded.length);
    for (let k = 1; k < folded.length; k += 1) {
      next[k] = new Set([folded[k]]);
      for (let b = border[k]; b > 0; b = border[b]) next[k].add(folded[b]);
    }
    // An ASCII query written plainly in the page: the page is searched
    // without folding it. (Without the u flag, i matches ASCII letters only
    // with ASCII letters.)
    const plain = /^[\x00-\x7f]*$/.test(folded) ? new RegExp(folded.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
    return pageFilter = { folded, border, next, plain, spaces: /\s/.test(folded) };
  }

  function pageMayMatch(source, query, locale) {
    const filter = pageFilterFor(query, locale);
    if (!filter || filter.plain?.test(source) || PAGE_GENERATES_TEXT.test(source)) return true;
    // ASCII folds by case alone.
    const text = /[^\x00-\x7f]/.test(source) ? searchFold(source, locale) : source.toLowerCase();
    // A code span's line ends become spaces.
    if ((filter.spaces && text.includes('`')) || MARK_AFTER_PUNCTUATION.test(text)) return true;
    const { folded, border, next } = filter;
    const goesOn = (matched, at) => at < text.length
      && (next[matched].has(text[at]) || REMOVABLE.has(text[at]) || text[at] === '&' || text[at] === '<');
    // Whether a match that has its first matched characters just before
    // the markup at index can go on after it.
    const resumes = (matched, index) => {
      const character = text[index];
      let after = index + 1;
      if (character === '*' || character === '_' || character === '~') {
        // Some of a run of delimiters can stay as text.
        while (after < text.length && (text[after] === '*' || text[after] === '_' || text[after] === '~')) {
          if (next[matched].has(text[after])) return true;
          after += 1;
        }
        return goesOn(matched, after);
      }
      if (character === '`') {
        while (after < text.length && text[after] === '`') after += 1;
        // One space inside each end of a code span is removed.
        return goesOn(matched, after) || (text[after] === ' ' && goesOn(matched, after + 1));
      }
      // A destination or label follows: where it ends is not looked for.
      if (character === ']') return text[after] === '(' || text[after] === '[' || goesOn(matched, after);
      if (character === '!') return text[after] === '[';
      return character !== '^' && goesOn(matched, after);
    };
    let matched = 0;
    // The characters matched before the previous one, which was a space.
    let beforeSpace = 0;
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (REMOVABLE.has(character)) {
        if (matched > 0 && resumes(matched, index)) return true;
        // The space before a code span's closing backticks is removed too.
        if (character === '`' && beforeSpace > 0 && resumes(beforeSpace, index)) return true;
      }
      beforeSpace = character === ' ' ? matched : 0;
      // The character as itself.
      while (matched > 0 && character !== folded[matched]) matched = border[matched];
      if (character === folded[matched]) matched += 1;
      if (matched === folded.length) return true;
    }
    return false;
  }

  // The match at ordinal within a page's text, counted from offset from, as
  // countPageMatches counted it.
  function pageMatchAt(text, query, locale, from, ordinal) {
    const limit = text.length - matchReach(query);
    let seen = 0;
    for (const match of caseInsensitivePositions(text.slice(from), query, locale)) {
      const start = from + match.start;
      if (start >= limit) return null;
      if (seen === ordinal) return { start, end: from + match.end };
      seen += 1;
    }
    return null;
  }

  return { searchFold, caseInsensitivePositions, matchReach, htmlSearchText, RenderedFindMerger, countPageMatches, pageMayMatch,
    pageMatchAt, SEARCH_BLOCK_TAGS, SEARCH_EXCLUDED_TAGS };
});
