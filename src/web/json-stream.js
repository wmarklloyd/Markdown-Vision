// Checks and formats JSON read in pieces, so a document of any size can be
// checked or formatted without holding it, or its formatted copy, as one
// string. Numbers are not converted and duplicate properties are reported,
// as the editor's JSON tools always did. Offsets are counted from the start
// of the text; issues carry their line and column.
(function (root) {
  'use strict';

  // Issues are kept up to this many of each kind: a gigabyte of text that is
  // not JSON at all would otherwise hold hundreds of millions of them.
  const MAX_ISSUES = 1_000_000;
  // Strings are read by quotedEnd and firstStringError: a pattern over a
  // string of millions of characters can run out of stack.
  const TOKEN = /[ \r\n\t]+|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null|[{}\[\]:,]/y;
  const DELIMITER = /[ \r\n\t{}\[\]:,]/;

  // The offset of the first character that makes a string invalid, or the
  // text's length when none does before it ends.
  function stringError(text, opening) {
    for (let offset = opening + 1; offset < text.length; offset += 1) {
      if (text.charCodeAt(offset) < 32) return offset;
      if (text[offset] !== '\\') continue;
      offset += 1;
      if (text[offset] === 'u') {
        for (let digit = 0; digit < 4; digit += 1) {
          offset += 1;
          if (!/^[0-9a-f]$/i.test(text[offset] || '')) return offset;
        }
      } else if (!/^["\\/bfnrt]$/.test(text[offset] || '')) return offset;
    }
    return text.length;
  }

  // The end of a quoted run, past its closing quote, scanning from cursor
  // with the escape state there; { end: -1, escaped } when the text ends first.
  function quotedEnd(text, cursor, escaped = false) {
    for (; cursor < text.length; cursor += 1) {
      const character = text.charCodeAt(cursor);
      if (escaped) escaped = false;
      else if (character === 92) escaped = true;
      else if (character === 34) return { end: cursor + 1, escaped: false };
    }
    return { end: -1, escaped };
  }

  // The first character that makes the string from opening to closing (its
  // closing quote) invalid, or -1.
  function firstStringError(text, opening, closing) {
    for (let offset = opening + 1; offset < closing - 1; offset += 1) {
      const code = text.charCodeAt(offset);
      if (code < 32) return offset;
      if (code !== 92) continue;
      offset += 1;
      if (text[offset] === 'u') {
        for (let digit = 0; digit < 4; digit += 1) {
          offset += 1;
          if (offset >= closing - 1 || !/^[0-9a-f]$/i.test(text[offset])) return offset;
        }
      } else if (!/^["\\/bfnrt]$/.test(text[offset] || '')) return offset;
    }
    return -1;
  }

  class JsonAnalyzer {
    // indent: formatting unit, or '' to only check. onPiece receives the
    // formatted text in order. selection: offsets to map into the formatted
    // text.
    constructor({ indent = '', onPiece = null, selection = [] } = {}) {
      this.indent = indent;
      this.onPiece = onPiece;
      this.selection = selection;
      this.mappedSelection = [];
      this.stack = [{ next: 'value' }];
      this.syntaxIssues = [];
      this.duplicateIssues = [];
      this.carry = '';
      this.carryStart = 0;
      this.consumed = 0; // offset of carry's start in the whole text
      this.line = 1;
      this.lineStart = 0;
      this.previous = '';
      this.formattedLength = 0;
      this.trailing = -1;
      this.finished = false;
      this.stringScan = null; // where a string still open at the piece's end was read to
      this.previousLine = 1;
      this.previousLineStart = 0;
    }

    _location(offset) {
      return { line: this.line, column: offset - this.lineStart + 1 };
    }

    _countLines(text, from, to, base) {
      // Only within from..to: searching on past to made a one-line document
      // quadratic.
      for (let index = from; index < to; index += 1) {
        if (text.charCodeAt(index) !== 10) continue;
        this.previousLine = this.line;
        this.previousLineStart = this.lineStart;
        this.line += 1;
        this.lineStart = base + index + 1;
      }
    }

    _addIssue(list, start, end, kind) {
      end = Math.max(start, end);
      const last = list[list.length - 1];
      if (last && last.start === start && last.end === end) return;
      if (list.length < MAX_ISSUES) list.push({ start, end, kind, ...this._location(start) });
    }

    _emit(text) {
      this.formattedLength += text.length;
      if (this.onPiece && text) this.onPiece(text);
    }

    push(chunk) {
      if (this.finished) throw new Error('The JSON text was already finished');
      if (this.trailing >= 0) { this.consumed += chunk.length; return; }
      this._run(this.carry + chunk, false);
    }

    finish(totalLength = this.consumed + this.carry.length) {
      if (!this.finished) {
        if (this.trailing < 0) this._run(this.carry, true);
        this.finished = true;
      }
      const syntax = this.syntaxIssues;
      if (this.trailing >= 0) {
        this._addIssue(syntax, this.trailing, totalLength, 'syntax');
      } else if (this.stack.length > 1) {
        for (const frame of this.stack.slice(1)) {
          const location = frame.location;
          if (syntax.length < MAX_ISSUES) syntax.push({ start: frame.start, end: frame.start + 1, kind: 'syntax', ...location });
        }
      } else if (this.stack[0]?.next !== 'end') {
        const position = Math.max(0, totalLength - 1);
        // The location counts the line breaks before the last character only.
        if (this.lineStart > position) { this.line = this.previousLine; this.lineStart = this.previousLineStart; }
        this._addIssue(syntax, position, totalLength, 'syntax');
      }
      const issues = [...syntax, ...this.duplicateIssues].sort((left, right) => left.start - right.start || left.end - right.end);
      const error = syntax[0]?.start;
      const duplicate = this.duplicateIssues[0]?.start;
      while (this.mappedSelection.length < this.selection.length) this.mappedSelection.push(this.formattedLength);
      return { error, duplicate, issues, formattedLength: this.formattedLength, selection: this.mappedSelection,
        issueLimitReached: syntax.length >= MAX_ISSUES || this.duplicateIssues.length >= MAX_ISSUES };
    }

    // Reads the tokens in text, whose first character is at this.consumed. A
    // token that could go on in the next piece waits for it unless final.
    _run(text, final) {
      const base = this.consumed;
      let offset = 0;
      while (offset < text.length) {
        const start = offset;
        let token;
        if (text.charCodeAt(start) === 34) {
          const resume = start === 0 && this.stringScan;
          const scan = quotedEnd(text, resume ? resume.cursor : start + 1, resume ? resume.escaped : false);
          if (scan.end < 0 && !final) {
            this.stringScan = { cursor: text.length - start, escaped: scan.escaped };
            break;
          }
          this.stringScan = null;
          const bad = scan.end < 0 ? stringError(text, start) : firstStringError(text, start, scan.end);
          if (scan.end >= 0 && bad < 0) token = text.slice(start, scan.end);
          else {
            const markedStart = bad >= 0 && bad < text.length ? bad : start;
            const end = scan.end < 0 ? text.length : scan.end;
            this._countLines(text, start, markedStart, base);
            this._addIssue(this.syntaxIssues, base + markedStart, base + Math.min(text.length, markedStart + 1), 'syntax');
            this._countLines(text, markedStart, end, base);
            offset = end;
            continue;
          }
        } else {
          TOKEN.lastIndex = offset;
          token = TOKEN.exec(text)?.[0];
          if (!final && token !== undefined && !/^[{}\[\]:,]$/.test(token)) {
            // A run of spaces, a number or a word may continue in the next piece.
            let run = start + token.length;
            if (!/^[ \r\n\t]/.test(token)) while (run < text.length && !DELIMITER.test(text[run])) run += 1;
            if (run === text.length) break;
          }
        }
        if (!token) {
          let end;
          {
            end = start + 1;
            while (end < text.length && !DELIMITER.test(text[end])) end += 1;
            if (end === text.length && !final) break;
            this._addIssue(this.syntaxIssues, base + start, base + end, 'syntax');
            this._countLines(text, start, end, base);
          }
          offset = end;
          continue;
        }
        offset += token.length;
        const code = token.charCodeAt(0);
        if (code === 32 || code === 10 || code === 13 || code === 9) {
          this._countLines(text, start, offset, base);
          continue;
        }
        if (this._token(token, base + start, base + offset)) {
          this.trailing = base + start;
          this.consumed = base + text.length;
          this.carry = '';
          return;
        }
      }
      this.consumed = base + offset;
      this.carry = text.slice(offset);
    }

    // Applies one token; returns true when the text has ended and what
    // follows is not JSON.
    _token(token, start, end) {
      const stack = this.stack;
      const kind = token[0];
      const isValue = kind === '{' || kind === '[' || kind === '"'
        || token === 'true' || token === 'false' || token === 'null' || /^-?(?:0|[1-9])/.test(token);
      const closeFrame = (frame) => { if (frame.close && stack[stack.length - 1] === frame) stack.pop(); };
      let reprocess = true;
      let attempts = 0;
      while (reprocess && attempts++ < 3) {
        reprocess = false;
        const frame = stack[stack.length - 1];
        if (!frame) {
          this._addIssue(this.syntaxIssues, start, end, 'syntax');
          break;
        }
        const closes = kind === frame.close;
        const isCloser = kind === '}' || kind === ']';
        switch (frame.next) {
          case 'firstKey':
          case 'key':
            if (kind === '}' && frame.next === 'firstKey') {
              closeFrame(frame);
            } else if (kind === '"') {
              const key = JSON.parse(token);
              if (frame.keys.has(key)) this._addIssue(this.duplicateIssues, start, end, 'duplicate');
              else frame.keys.add(key);
              frame.next = 'colon';
            } else {
              this._addIssue(this.syntaxIssues, start, end, 'syntax');
              if (isCloser) closeFrame(frame);
            }
            break;
          case 'colon':
            if (kind === ':') frame.next = 'value';
            else {
              this._addIssue(this.syntaxIssues, start, end, 'syntax');
              if (isValue) {
                frame.next = 'value';
                reprocess = true;
              } else if (isCloser) closeFrame(frame);
            }
            break;
          case 'firstValue':
          case 'value':
            if (closes && frame.next === 'firstValue') {
              closeFrame(frame);
            } else if (isValue) {
              frame.next = frame.close ? 'separator' : 'end';
              if (kind === '{') stack.push({ close: '}', next: 'firstKey', keys: new Set(), start, location: this._location(start) });
              if (kind === '[') stack.push({ close: ']', next: 'firstValue', start, location: this._location(start) });
            } else {
              this._addIssue(this.syntaxIssues, start, end, 'syntax');
              if (kind === ',') frame.next = frame.keys ? 'key' : 'value';
              else if (isCloser) closeFrame(frame);
            }
            break;
          case 'separator':
            if (closes) closeFrame(frame);
            else if (kind === ',') frame.next = frame.keys ? 'key' : 'value';
            else {
              this._addIssue(this.syntaxIssues, start, end, 'syntax');
              if (isValue && (!frame.keys || kind === '"')) {
                frame.next = frame.keys ? 'key' : 'value';
                reprocess = true;
              } else if (isCloser) closeFrame(frame);
            }
            break;
          case 'end':
            return true;
          default:
            this._addIssue(this.syntaxIssues, start, end, 'syntax');
            break;
        }
      }
      if (this.indent) {
        const opens = kind === '{' || kind === '[';
        const closesToken = kind === '}' || kind === ']';
        const depth = Math.max(0, stack.length - 1 - Number(opens));
        const afterOpen = this.previous === '{' || this.previous === '[';
        let spacing = '';
        if ((closesToken && !afterOpen) || this.previous === ',' || (afterOpen && !closesToken)) {
          spacing = '\n' + this.indent.repeat(depth);
        } else if (this.previous === ':') spacing = ' ';
        const selection = this.selection;
        while (this.mappedSelection.length < selection.length && selection[this.mappedSelection.length] <= end) {
          this.mappedSelection.push(this.formattedLength + spacing.length
            + Math.max(0, selection[this.mappedSelection.length] - start));
        }
        this._emit(spacing);
        this._emit(token);
        this.previous = kind;
      }
      return false;
    }
  }

  // Checks (and with indent, formats) a whole string. The result matches the
  // editor's earlier one-string check: formatted text is returned only for
  // JSON without syntax errors.
  function analyze(text, indent = '', selection = []) {
    const pieces = [];
    const analyzer = new JsonAnalyzer({ indent, selection, onPiece: indent ? (piece) => pieces.push(piece) : null });
    analyzer.push(text);
    const result = analyzer.finish(text.length);
    const { error, duplicate, issues } = result;
    if (!indent || error !== undefined) return { error, duplicate, issues };
    return { duplicate, issues, formatted: pieces.join(''), selection: result.selection };
  }

  // How many characters of a piece's first line cannot be where they are, if it
  // starts inside a string or outside one. Only the first part is read.
  function strayCharacters(text, inString) {
    const newline = text.indexOf('\n');
    const end = Math.min(newline < 0 ? text.length : newline, 4096);
    const outside = /[\s{}\[\]:,0-9+\-.eE]+|true|false|null/y;
    let stray = 0;
    let index = 0;
    let closed = false;
    while (index < end) {
      const character = text.charCodeAt(index);
      if (inString) {
        if (character === 92) index += 1;
        else if (character === 34) { inString = false; closed = true; }
        index += 1;
        continue;
      }
      if (character === 34) { inString = true; closed = false; index += 1; continue; }
      // Only punctuation may follow a string.
      if (closed && !' \t\r,:}]'.includes(text[index])) stray += 1;
      if (character !== 32 && character !== 9) closed = false;
      outside.lastIndex = index;
      if (outside.test(text)) index = outside.lastIndex;
      else { stray += 1; index += 1; }
    }
    return stray;
  }

  // Calls emit(start, end, kind) for each colored part of the JSON between from
  // and to: 'key', 'string', 'number', 'literal' or 'comment'. It reads from the
  // start of from's line, where it cannot be inside a string. midLine says the
  // text itself is a piece that starts partway along a line, possibly inside one.
  function colorSpans(text, from, to, emit, midLine = false) {
    const number = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    const literal = /true|false|null/y;
    let index = from > 0 ? text.lastIndexOf('\n', from - 1) + 1 : 0;
    // The rest of a string the piece starts in is read as one that opens before it.
    let open = midLine && index === 0 && strayCharacters(text, true) < strayCharacters(text, false);
    while (index < to) {
      const character = open ? 34 : text.charCodeAt(index);
      let end = open ? index : index + 1;
      let kind = null;
      if (character === 34) {
        open = false;
        while (end < text.length) {
          const next = text.charCodeAt(end);
          if (next === 10) break;
          end += next === 92 ? 2 : 1;
          if (next === 34) break;
        }
        end = Math.min(end, text.length);
        let after = end;
        while (after < text.length && (text.charCodeAt(after) === 32 || text.charCodeAt(after) === 9)) after += 1;
        kind = text.charCodeAt(after) === 58 ? 'key' : 'string';
      } else if (character === 47 && text.charCodeAt(index + 1) === 47) {
        const newline = text.indexOf('\n', index);
        end = newline < 0 ? text.length : newline;
        kind = 'comment';
      } else if (character === 47 && text.charCodeAt(index + 1) === 42) {
        const close = text.indexOf('*/', index + 2);
        end = close < 0 ? text.length : close + 2;
        kind = 'comment';
      } else if (character === 45 || (character >= 48 && character <= 57)) {
        number.lastIndex = index;
        if (number.test(text)) { end = number.lastIndex; kind = 'number'; }
      } else if (character === 116 || character === 102 || character === 110) {
        literal.lastIndex = index;
        if (literal.test(text)) { end = literal.lastIndex; kind = 'literal'; }
      }
      if (kind && end > from) emit(index, end, kind);
      index = end;
    }
  }

  root.MarkdownVisionJson = { JsonAnalyzer, analyze, colorSpans, MAX_ISSUES };
})(typeof self === 'undefined' ? globalThis : self);
