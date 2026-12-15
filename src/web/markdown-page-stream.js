((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionMarkdownPageStream = api;
})(globalThis, () => {
  'use strict';

  const MAX_PAGE_CHARS = 256 * 1024;
  const MAX_CARRY_CHARS = 1024 * 1024;
  const MAX_CONTEXT_ENTRIES = 250_000;
  const MAX_CONTEXT_CHARACTERS = 32 * 1024 * 1024;

  class MarkdownContextBudgetExceededError extends Error {
    constructor() {
      super('Document cross-reference metadata exceeds the safe memory budget');
      this.name = 'MarkdownContextBudgetExceededError';
      this.code = 'MARKDOWN_CONTEXT_LIMIT';
    }
  }

  class MarkdownContextBudget {
    constructor({ maxEntries = MAX_CONTEXT_ENTRIES, maxCharacters = MAX_CONTEXT_CHARACTERS } = {}) {
      if (!Number.isSafeInteger(maxEntries) || maxEntries < 0
          || !Number.isSafeInteger(maxCharacters) || maxCharacters < 0) {
        throw new RangeError('Invalid Markdown context budget');
      }
      this.maxEntries = maxEntries;
      this.maxCharacters = maxCharacters;
      this.entries = 0;
      this.characters = 0;
    }

    _entryCharacters(key, value) {
      let characters = key.length;
      if (typeof value === 'string') return characters + value.length;
      if (value && typeof value === 'object') {
        for (const [name, part] of Object.entries(value)) {
          characters += name.length;
          if (typeof part === 'string') characters += part.length;
        }
      }
      return characters;
    }

    wrap(record = Object.create(null)) {
      for (const key of Reflect.ownKeys(record)) {
        if (typeof key !== 'string') continue;
        this.entries += 1;
        this.characters += this._entryCharacters(key, record[key]);
      }
      if (this.entries > this.maxEntries || this.characters > this.maxCharacters) {
        throw new MarkdownContextBudgetExceededError();
      }
      return new Proxy(record, {
        set: (target, key, value) => {
          if (typeof key !== 'string') return Reflect.set(target, key, value, target);
          const exists = Object.prototype.hasOwnProperty.call(target, key);
          const previousCharacters = exists ? this._entryCharacters(key, target[key]) : 0;
          const nextEntries = this.entries + (exists ? 0 : 1);
          const nextCharacters = this.characters - previousCharacters + this._entryCharacters(key, value);
          if (nextEntries > this.maxEntries || nextCharacters > this.maxCharacters) {
            throw new MarkdownContextBudgetExceededError();
          }
          if (!exists) this.entries = nextEntries;
          this.characters = nextCharacters;
          return Reflect.set(target, key, value, target);
        },
        deleteProperty: (target, key) => {
          if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(target, key)) {
            this.entries -= 1;
            this.characters -= this._entryCharacters(key, target[key]);
          }
          return Reflect.deleteProperty(target, key);
        },
      });
    }
  }

  class OversizedMarkdownBlockError extends Error {
    constructor(limit) {
      super(`A Markdown block exceeds the ${limit}-character page limit`);
      this.name = 'OversizedMarkdownBlockError';
      this.code = 'MARKDOWN_BLOCK_TOO_LARGE';
    }
  }

  class MarkdownPageStream {
    constructor({ parser, pageChars = 256 * 1024, maxCarryChars = 1024 * 1024 } = {}) {
      if (!parser || typeof parser.parse !== 'function') throw new TypeError('A Markdown parser is required');
      if (!Number.isSafeInteger(pageChars) || pageChars < 1
          || !Number.isSafeInteger(maxCarryChars) || maxCarryChars < pageChars) {
        throw new RangeError('Invalid Markdown page limits');
      }
      if (pageChars > MAX_PAGE_CHARS || maxCarryChars > MAX_CARRY_CHARS) {
        throw new RangeError('Markdown page limits exceed the configured memory bounds');
      }
      this.parser = parser;
      this.pageChars = pageChars;
      this.maxCarryChars = maxCarryChars;
      this.buffer = '';
      this.sourceOffset = 0;
      this.closed = false;
      this.fence = null;
    }

    append(text, { final = false } = {}) {
      if (this.closed) throw new Error('The Markdown page stream is closed');
      if (typeof text !== 'string') throw new TypeError('Markdown source must be text');
      if (text.includes('\r')) throw new Error('Markdown page input must use normalized LF line endings');
      if (text.length > this.maxCarryChars) throw new OversizedMarkdownBlockError(this.maxCarryChars);
      const pages = [];
      let pending = text;
      while (true) {
        if (this.fence) {
          const result = this._appendFence(pending, final);
          pages.push(...result.pages);
          if (!result.closed) return pages;
          pending = result.remainder;
          this.fence = null;
        }

        this.buffer += pending;
        pending = '';
        this._drainPages(pages, final);
        if (this.fence) return pages;
        if (this.buffer.length > this.maxCarryChars) {
          if (!this._beginOversizedFence()) throw new OversizedMarkdownBlockError(this.maxCarryChars);
          pending = this.fence.body;
          this.fence.body = '';
          continue;
        }
        if (final) {
          if (this.buffer.length > this.pageChars) throw new OversizedMarkdownBlockError(this.pageChars);
          if (this.buffer.length) pages.push(this._take(this.buffer.length));
          this.closed = true;
        }
        return pages;
      }
    }

    _drainPages(pages, final = false) {
      while (true) {
        if (this.buffer.length > this.pageChars && this._needsFenceStreaming()) {
          if (!this._beginOversizedFence()) throw new OversizedMarkdownBlockError(this.maxCarryChars);
          const body = this.fence.body;
          this.fence.body = '';
          const result = this._appendFence(body, final);
          pages.push(...result.pages);
          if (!result.closed) return;
          this.fence = null;
          this.buffer = result.remainder + this.buffer;
          continue;
        }
        const cut = this._findCut();
        if (cut === null) return;
        pages.push(this._take(cut));
      }
    }

    _beginOversizedFence() {
      // Keep normal fences on the regular parser path (including syntax
      // highlighting). Only switch once an otherwise unbreakable top-level
      // fence cannot fit in one rendered page.
      const match = /^(?:[ \t]*\n)* {0,3}(`{3,}|~{3,})([^\n]*)\n/.exec(this.buffer);
      if (!match || (match[1][0] === '`' && match[2].includes('`'))) return false;
      const header = match[0];
      const info = match[2].trim().split(/\s+/, 1)[0].slice(0, 80);
      this.fence = {
        marker: match[1][0],
        markerLength: match[1].length,
        indent: /^ */.exec(header.slice(header.lastIndexOf('\n', header.length - 2) + 1))[0].length,
        info,
        prefix: header,
        body: this.buffer.slice(header.length),
        code: '',
        lineCandidate: '',
        atLineStart: true,
        first: true,
        endsWithNewline: false,
      };
      this.buffer = '';
      return true;
    }

    _needsFenceStreaming() {
      const match = /^(?:[ \t]*\n)* {0,3}(`{3,}|~{3,})([^\n]*)\n/.exec(this.buffer);
      if (!match || (match[1][0] === '`' && match[2].includes('`'))) return false;
      const marker = match[1][0];
      const markerLength = match[1].length;
      const header = match[0];
      const openingIndent = /^ */.exec(header.slice(header.lastIndexOf('\n', header.length - 2) + 1))[0].length;
      let lineStart = match[0].length;
      while (lineStart < this.buffer.length) {
        const newline = this.buffer.indexOf('\n', lineStart);
        const lineEnd = newline < 0 ? this.buffer.length : newline;
        const line = this.buffer.slice(lineStart, lineEnd);
        const closingIndent = /^ */.exec(line)[0].length;
        if (closingIndent <= openingIndent) {
          let markerEnd = closingIndent;
          while (line[markerEnd] === marker) markerEnd += 1;
          if (markerEnd - closingIndent >= markerLength
              && /^[ \t]*$/.test(line.slice(markerEnd))) {
            return (newline < 0 ? this.buffer.length : newline + 1) > this.pageChars;
          }
        }
        if (newline < 0) return true;
        lineStart = newline + 1;
      }
      return true;
    }

    _canBeFenceCloserPrefix(line) {
      let index = 0;
      while (line[index] === ' ' && index < 4) index += 1;
      if (index > this.fence.indent) return false;
      let markers = 0;
      while (line[index + markers] === this.fence.marker) markers += 1;
      const markerEnd = index + markers;
      if (markers < this.fence.markerLength) return markerEnd === line.length;
      for (let cursor = markerEnd; cursor < line.length; cursor += 1) {
        if (line[cursor] !== ' ' && line[cursor] !== '\t') return false;
      }
      return true;
    }

    _isFenceCloser(line) {
      let index = 0;
      while (line[index] === ' ' && index < 4) index += 1;
      if (index > this.fence.indent) return false;
      const start = index;
      while (line[index] === this.fence.marker) index += 1;
      if (index - start < this.fence.markerLength) return false;
      while (index < line.length && (line[index] === ' ' || line[index] === '\t')) index += 1;
      return index === line.length;
    }

    _safeCodeCut(text, limit) {
      let cut = Math.min(text.length, limit);
      if (cut < text.length) {
        const lastLineBreak = text.lastIndexOf('\n', cut - 1);
        if (lastLineBreak >= Math.floor(cut * 0.75)) cut = lastLineBreak + 1;
      }
      if (cut < text.length && cut > 0) {
        const before = text.charCodeAt(cut - 1);
        const after = text.charCodeAt(cut);
        if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) cut -= 1;
      }
      return cut;
    }

    _emitFenceChunk(text, { done = false, closingLength = 0 } = {}) {
      const fence = this.fence;
      const start = this.sourceOffset;
      const end = start + fence.prefix.length + text.length + closingLength;
      const page = {
        type: 'fence-code', start, end,
        code: {
          text,
          sourceStart: start + fence.prefix.length,
          sourceEnd: start + fence.prefix.length + text.length,
          info: fence.info, first: fence.first, done,
          ...(done ? { terminalNewline: fence.endsWithNewline } : {}),
        },
      };
      this.sourceOffset = end;
      fence.prefix = '';
      fence.first = false;
      return page;
    }

    _appendFenceCode(text, pages) {
      if (!text) return;
      this.fence.code += text;
      this.fence.endsWithNewline = text.endsWith('\n');
      while (this.fence.code.length >= this.pageChars) {
        const cut = this._safeCodeCut(this.fence.code, this.pageChars);
        if (!cut) return;
        pages.push(this._emitFenceChunk(this.fence.code.slice(0, cut)));
        this.fence.code = this.fence.code.slice(cut);
      }
    }

    _appendFence(text, final) {
      const pages = [];
      const input = this.fence.lineCandidate + this.fence.body + text;
      this.fence.body = '';
      this.fence.lineCandidate = '';
      let cursor = 0;

      while (cursor < input.length) {
        if (this.fence.atLineStart) {
          const newline = input.indexOf('\n', cursor);
          const lineEnd = newline < 0 ? input.length : newline;
          const candidate = input.slice(cursor, lineEnd);
          const possibleCloser = this._canBeFenceCloserPrefix(candidate);
          if (possibleCloser && newline < 0 && !final) {
            this.fence.lineCandidate = candidate;
            cursor = input.length;
            break;
          }
          if (possibleCloser && this._isFenceCloser(candidate)) {
            const closingLength = candidate.length + (newline < 0 ? 0 : 1);
            pages.push(this._emitFenceChunk(this.fence.code, { done: true, closingLength }));
            this.fence.code = '';
            return { pages, closed: true, remainder: newline < 0 ? '' : input.slice(newline + 1) };
          }
          this.fence.atLineStart = false;
          this._appendFenceCode(candidate + (newline < 0 ? '' : '\n'), pages);
          if (newline < 0) {
            cursor = input.length;
            break;
          }
          this.fence.atLineStart = true;
          cursor = newline + 1;
          continue;
        }

        const newline = input.indexOf('\n', cursor);
        const lineEnd = newline < 0 ? input.length : newline + 1;
        this._appendFenceCode(input.slice(cursor, lineEnd), pages);
        if (newline < 0) {
          cursor = input.length;
          break;
        }
        this.fence.atLineStart = true;
        cursor = lineEnd;
      }

      if (final) {
        if (this.fence.lineCandidate) {
          if (this._isFenceCloser(this.fence.lineCandidate)) {
            pages.push(this._emitFenceChunk(this.fence.code, {
              done: true, closingLength: this.fence.lineCandidate.length,
            }));
            this.fence.code = '';
            return { pages, closed: true, remainder: '' };
          }
          this.fence.endsWithNewline = false;
          this._appendFenceCode(this.fence.lineCandidate, pages);
          this.fence.lineCandidate = '';
        }
        pages.push(this._emitFenceChunk(this.fence.code, { done: true }));
        this.fence.code = '';
        return { pages, closed: true, remainder: '' };
      }
      return { pages, closed: false, remainder: '' };
    }

    _findCut() {
      if (this.buffer.length <= this.pageChars) return null;
      // Boundary detection only needs block maps. Running the full parse here
      // would tokenize every inline span, only for the worker to parse each
      // emitted page again with its document-wide reference context.
      const tokens = [];
      if (typeof this.parser.block?.parse === 'function') {
        this.parser.block.parse(this.buffer, this.parser, {}, tokens);
      } else {
        tokens.push(...this.parser.parse(this.buffer, {}));
      }
      const roots = [];
      for (const token of tokens) {
        if (token.level !== 0 || !token.map || (token.nesting !== 1 && token.nesting !== 0)) continue;
        const [line] = token.map;
        if (Number.isInteger(line) && line >= 0 && roots.at(-1) !== line) roots.push(line);
      }
      if (roots.length < 2) return null;
      let cut = null;
      let line = 0;
      let scan = 0;
      for (let index = 0; index < this.buffer.length; index += 1) {
        if (this.buffer.charCodeAt(index) !== 10) continue;
        line += 1;
        while (scan < roots.length && roots[scan] <= line) {
          const start = index + 1;
          if (scan > 0 && start <= this.pageChars) cut = start;
          scan += 1;
        }
      }
      if (cut !== null) return cut;
      const firstNextLine = roots[1];
      const start = this._lineOffset(firstNextLine);
      if (start > this.pageChars) throw new OversizedMarkdownBlockError(this.pageChars);
      return start;
    }

    _lineOffset(line) {
      if (line <= 0) return 0;
      let offset = 0;
      for (let current = 0; current < line; current += 1) {
        const newline = this.buffer.indexOf('\n', offset);
        if (newline < 0) return this.buffer.length;
        offset = newline + 1;
      }
      return offset;
    }

    _take(length) {
      const source = this.buffer.slice(0, length);
      const start = this.sourceOffset;
      this.buffer = this.buffer.slice(length);
      this.sourceOffset += length;
      return { source, start, end: this.sourceOffset };
    }
  }

  return {
    MarkdownPageStream,
    OversizedMarkdownBlockError,
    MarkdownContextBudget,
    MarkdownContextBudgetExceededError,
    MAX_CONTEXT_ENTRIES,
    MAX_CONTEXT_CHARACTERS,
  };
});
