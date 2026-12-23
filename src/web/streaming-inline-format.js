((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionStreamingInlineFormat = api;
})(globalThis, () => {
  'use strict';

  const CHUNK = 64 * 1024;
  const patterns = {
    bold: [{ char: '*', width: 2 }, { char: '_', width: 2 }],
    italic: [{ char: '*', width: 1 }],
    strike: [{ char: '~', width: 2 }],
    code: [{ char: '`', width: 1 }],
  };

  async function* matches(store, revision, start, end, pattern, signal) {
    let offset = start;
    let previous = '';
    let runStart = 0, runLength = 0, runPrevious = '';
    let open = null;
    const finishRun = () => {
      if (!runLength) return null;
      let match = null;
      if (open !== null) {
        if (runLength === pattern.width && runStart > open + pattern.width) {
          match = { start: open, end: runStart + runLength };
        }
        open = null;
      } else if (runLength === pattern.width && runPrevious !== '\\') {
        open = runStart;
      }
      runLength = 0;
      return match;
    };
    for await (const text of store.iterateTextRanges({ start, end, revision, chunkChars: CHUNK, signal })) {
      for (let index = 0; index < text.length; index++, offset++) {
        const character = text[index];
        if (character === pattern.char) {
          if (!runLength) { runStart = offset; runPrevious = previous; }
          runLength++;
        } else {
          const match = finishRun();
          if (match) yield match;
          if (character === '\n') open = null;
        }
        previous = character;
      }
    }
    const match = finishRun();
    if (match) yield match;
  }

  async function* mergedMatches(store, revision, start, end, command, signal) {
    const readers = patterns[command].map(pattern =>
      matches(store, revision, start, end, pattern, signal)[Symbol.asyncIterator]());
    const heads = await Promise.all(readers.map(reader => reader.next()));
    let previousEnd = start;
    try {
      while (true) {
        let selected = -1;
        for (let index = 0; index < heads.length; index++) {
          while (!heads[index].done && heads[index].value.start < previousEnd) {
            heads[index] = await readers[index].next();
          }
          if (!heads[index].done && (selected < 0 || heads[index].value.start < heads[selected].value.start)) {
            selected = index;
          }
        }
        if (selected < 0) return;
        const match = heads[selected].value;
        previousEnd = match.end;
        heads[selected] = await readers[selected].next();
        yield match;
      }
    } finally {
      await Promise.all(readers.map(reader => reader.return?.()));
    }
  }

  async function lineBounds(store, revision, from, to, length, signal) {
    let first = from, last = to;
    while (first > 0) {
      const start = Math.max(0, first - CHUNK);
      const text = await store.readTextRange(start, first, { revision, maxChars: CHUNK, signal });
      const newline = text.lastIndexOf('\n');
      if (newline >= 0) { first = start + newline + 1; break; }
      first = start;
    }
    while (last < length) {
      const end = Math.min(length, last + CHUNK);
      const text = await store.readTextRange(last, end, { revision, maxChars: CHUNK, signal });
      const newline = text.indexOf('\n');
      if (newline >= 0) { last += newline; break; }
      last = end;
    }
    return { first, last };
  }

  async function* baseChunks(plan) {
    const { store, revision, from, to, first, last, start, end, width, command, signal } = plan;
    async function* skipped() {
      for await (const match of mergedMatches(store, revision, first, last, command, signal)) {
        if (match.start >= to || match.end <= from) continue;
        yield { start: match.start, end: match.start + width };
        yield { start: match.end - width, end: match.end };
      }
    }
    const skips = skipped()[Symbol.asyncIterator]();
    let next = await skips.next();
    let offset = start;
    try {
      for await (const text of store.iterateTextRanges({ start, end, revision, chunkChars: CHUNK, signal })) {
        const limit = offset + text.length;
        const parts = [];
        let cursor = offset;
        while (!next.done && next.value.start < limit) {
          const skip = next.value;
          if (skip.start > cursor) parts.push(text.slice(cursor - offset, skip.start - offset));
          cursor = Math.max(cursor, Math.min(limit, skip.end));
          if (skip.end > limit) break;
          next = await skips.next();
        }
        if (cursor < limit) parts.push(text.slice(cursor - offset));
        if (parts.length) yield parts.join('');
        offset = limit;
      }
    } finally {
      await skips.return?.();
    }
  }

  async function* lines(plan) {
    let position = 0, start = 0, contentStart = null, contentEnd = 0;
    let first = '', last = '', run = 0, longest = 0;
    const line = newline => ({ start, contentStart: contentStart ?? position,
      contentEnd: contentStart === null ? position : contentEnd, end: position + (newline ? 1 : 0),
      nonblank: contentStart !== null, first, last, longest });
    for await (const text of baseChunks(plan)) {
      for (let index = 0; index < text.length; index++, position++) {
        const character = text[index];
        if (character === '\n') {
          yield line(true);
          start = position + 1;
          contentStart = null;
          contentEnd = 0;
          first = last = '';
          run = longest = 0;
        } else {
          if (!/\s/u.test(character)) {
            if (contentStart === null) { contentStart = position; first = character; }
            contentEnd = position + 1;
            last = character;
          }
          if (character === '`') { run++; longest = Math.max(longest, run); }
          else run = 0;
        }
      }
    }
    yield line(false);
  }

  async function* repeat(character, length) {
    while (length > 0) {
      const count = Math.min(CHUNK, length);
      yield character.repeat(count);
      length -= count;
    }
  }

  async function* formattedChunks(plan) {
    if (plan.remove) { yield* baseChunks(plan); return; }
    const reader = baseChunks(plan)[Symbol.asyncIterator]();
    let chunk = '', used = 0, position = 0, done = false;
    async function* take(end) {
      while (position < end) {
        if (used === chunk.length) {
          const next = await reader.next();
          if (next.done) { done = true; throw new Error('Incomplete formatting source'); }
          chunk = next.value;
          used = 0;
        }
        const length = Math.min(end - position, chunk.length - used);
        yield chunk.slice(used, used + length);
        used += length;
        position += length;
      }
    }
    try {
      for await (const line of lines(plan)) {
        yield* take(line.contentStart);
        if (line.nonblank) {
          const width = plan.command === 'code' ? Math.max(1, line.longest + 1) : plan.marker.length;
          const padding = plan.command === 'code' && (line.first === '`' || line.last === '`');
          yield* repeat(plan.marker[0], width);
          if (padding) yield ' ';
          yield* take(line.contentEnd);
          if (padding) yield ' ';
          yield* repeat(plan.marker[0], width);
        }
        yield* take(line.end);
      }
    } finally {
      if (!done) await reader.return?.();
    }
  }

  async function plan(store, { revision, start: from, end: to, command, signal }) {
    if (!patterns[command] || !Number.isSafeInteger(from) || !Number.isSafeInteger(to)
        || from < 0 || from >= to || to > store.lengthAtRevision(revision)) {
      throw new RangeError('Invalid formatting selection');
    }
    const length = store.lengthAtRevision(revision);
    const { first, last } = await lineBounds(store, revision, from, to, length, signal);
    const marker = command === 'bold' ? '**' : command === 'italic' ? '*' : command === 'strike' ? '~~' : '`';
    const width = marker.length;
    let count = 0, preceding = from, start = from, end = to, gap = false;
    const cursor = store.iterateTextRanges({ start: from, end: last, revision, chunkChars: CHUNK, signal })[Symbol.asyncIterator]();
    let offset = from, chunk = '', used = 0;
    async function advance(target, check) {
      let isBlank = true;
      while (offset < target) {
        if (used === chunk.length) {
          const next = await cursor.next();
          if (next.done) throw new Error('Incomplete formatting source');
          chunk = next.value;
          used = 0;
        }
        const count = Math.min(target - offset, chunk.length - used);
        if (check && /\S/u.test(chunk.slice(used, used + count))) isBlank = false;
        used += count;
        offset += count;
      }
      return isBlank;
    }
    try {
      for await (const match of mergedMatches(store, revision, first, last, command, signal)) {
        if (match.start >= to || match.end <= from) continue;
        if (!await advance(match.start, true)) gap = true;
        if (!count) start = Math.min(from, match.start);
        count++;
        await advance(match.end, false);
        preceding = match.end;
        end = Math.max(to, match.end);
      }
      if (count && preceding < end && !await advance(end, true)) gap = true;
    } finally {
      await cursor.return?.();
    }
    const result = { store, revision, from, to, first, last, start, end, width, command, marker, signal,
      remove: count > 0 && !gap, length: end - start - count * width * 2 };
    if (!result.remove) {
      for await (const line of lines(result)) {
        if (!line.nonblank) continue;
        const markerWidth = command === 'code' ? Math.max(1, line.longest + 1) : width;
        result.length += markerWidth * 2;
        if (command === 'code' && (line.first === '`' || line.last === '`')) result.length += 2;
        if (!Number.isSafeInteger(result.length)) throw new RangeError('Formatted text exceeds exact offsets');
      }
    }
    return { start, end, length: result.length, chunks: () => formattedChunks(result) };
  }

  // Formats that work line by line. Each rule is written once here and serves
  // both a selection in the text box and one larger than it: analyse() sees
  // every line of the range, then emit() returns what takes each line's place.
  const blockPatterns = {
    heading: /^(#{1,6})[ \t]+/,
    list: /^([ \t]*)[-+*][ \t]+(?!\[[ xX]\][ \t])/,
    ordered: /^([ \t]*)\d+[.)][ \t]+/,
    task: /^([ \t]*)[-+*][ \t]+\[[ xX]\][ \t]+/,
    quote: /^>[ \t]?/
  };
  const listPrefix = /^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
  const htmlMarks = {
    superscript: ['<sup>', '</sup>'], subscript: ['<sub>', '</sub>'], underline: ['<ins>', '</ins>'],
    highlight: ['<mark>', '</mark>'], spoiler: ['<span class="markdown-spoiler">', '</span>']
  };

  const storedInline = new Set(Object.keys(patterns));

  function headingProgram() {
    const pattern = blockPatterns.heading;
    let count = 0, first = null, uniform = true, nonblank = false, prefix = '';
    return {
      analyse(line) {
        count += 1;
        if (!line.trim()) return;
        nonblank = true;
        const level = line.match(pattern)?.[1].length || 0;
        if (first === null) first = level;
        else if (level !== first) uniform = false;
      },
      ready() {
        const level = uniform ? ((nonblank ? first : 0) + 1) % 7 : 1;
        prefix = level ? '#'.repeat(level) + ' ' : '';
      },
      emit: (line) => [line.trim() || count === 1 ? prefix + line.replace(pattern, '') : line],
    };
  }

  function prefixProgram(command) {
    const pattern = blockPatterns[command];
    let count = 0, nonblank = false, all = true, remove = false, number = 0;
    return {
      analyse(line) {
        count += 1;
        if (!line.trim()) return;
        nonblank = true;
        if (!pattern.test(line)) all = false;
      },
      ready() { remove = nonblank && all; number = 0; },
      emit(line) {
        if (!line.trim() && count > 1) return [line];
        if (remove) return [line.replace(pattern, command === 'quote' ? '' : '$1')];
        if (pattern.test(line) && command !== 'ordered') return [line];
        if (command === 'quote') return ['> ' + line];
        let indentEnd = 0;
        while (line.charCodeAt(indentEnd) === 32 || line.charCodeAt(indentEnd) === 9) indentEnd += 1;
        const prefix = command === 'ordered' ? (++number) + '. ' : command === 'task' ? '- [ ] ' : '- ';
        const existing = line.match(listPrefix);
        return [line.slice(0, indentEnd) + prefix + line.slice(existing ? existing[0].length : indentEnd)];
      },
    };
  }

  function htmlProgram(command) {
    const [open, close] = htmlMarks[command];
    let count = 0, text = false, all = true, firstLine = '', lastLine = '', remove = false, whole = false, index = 0;
    return {
      analyse(line) {
        if (!count) firstLine = line;
        lastLine = line;
        count += 1;
        if (!line) return;
        text = true;
        if (!line.startsWith(open) || !line.endsWith(close)) all = false;
      },
      ready() {
        remove = text && all;
        whole = !remove && firstLine.startsWith(open) && lastLine.endsWith(close);
        index = 0;
      },
      emit(line) {
        const at = index++;
        if (whole) {
          let next = line;
          if (at === 0) next = next.slice(open.length);
          if (at === count - 1) next = next.slice(0, -close.length);
          return [next];
        }
        if (!line) return [line];
        if (remove) return [line.slice(open.length, -close.length)];
        return [line.startsWith(open) && line.endsWith(close) ? line : open + line + close];
      },
    };
  }

  // `before` and `after`: the line breaks that keep the alert its own block.
  function alertProgram({ type, before = '', after = '' }) {
    let count = 0, nonblank = false, quoted = true, index = 0, written = false, strip = false;
    const quote = /^ {0,3}>[ \t]?/;
    return {
      analyse(line) {
        count += 1;
        if (!line.trim()) return;
        nonblank = true;
        if (!quote.test(line)) quoted = false;
      },
      ready() { strip = nonblank && quoted; index = 0; written = false; },
      emit(source) {
        const at = index++;
        const line = strip ? source.replace(quote, '') : source;
        const out = at ? [] : [before + '> [!' + type + ']'];
        if (at || !/^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/.test(line)) {
          out.push(line ? '> ' + line : '> ');
          written = true;
        }
        if (at === count - 1) {
          if (!written) out.push('> ');
          out[out.length - 1] += after;
        }
        return out;
      },
    };
  }

  // A code fence: taken off when the range is code blocks and blank lines,
  // otherwise put around the text between the blocks already there.
  // `followed`: a line break follows the range. A blank line gets an empty fence
  // only then.
  function fenceProgram({ readFence, followed = true }) {
    const fenceAt = (line, opening) => {
      const marker = line.charCodeAt(0);
      if (marker !== 96 && marker !== 126) return null;
      let run = 1;
      while (line.charCodeAt(run) === marker) run += 1;
      return run < 3 ? null : readFence(line, opening);
    };
    const groups = [];
    let count = 0, opening = '', hasFence = false, codeOnly = true, group = null, remove = false, blank = false;
    let index = 0, current = 0;
    const longestRun = (line) => {
      let longest = 0;
      for (const match of line.matchAll(/\x60+/g)) longest = Math.max(longest, match[0].length);
      return longest;
    };
    return {
      analyse(line) {
        const at = count++;
        const inside = Boolean(opening);
        const fence = fenceAt(line, opening);
        if (fence) { hasFence = true; opening = inside ? '' : fence[1]; }
        const isBlank = !/\S/u.test(line);
        if (inside || fence) { group = null; return; }
        if (isBlank) return;
        codeOnly = false;
        if (!group) groups.push(group = { start: at, end: at, longest: 0, pending: 0 });
        group.end = at;
        group.longest = Math.max(group.longest, longestRun(line));
      },
      ready() {
        remove = hasFence && codeOnly;
        blank = followed && !hasFence && count === 1 && !groups.length;
        opening = ''; index = 0; current = 0;
      },
      get removes() { return remove; },
      emit(line) {
        const at = index++;
        if (remove) {
          const fence = fenceAt(line, opening);
          if (!fence) return [line];
          opening = opening ? '' : fence[1];
          return [];
        }
        if (blank) return ['\x60\x60\x60', line, '\x60\x60\x60'];
        while (current < groups.length && groups[current].end < at) current += 1;
        const active = groups[current];
        if (!active || at < active.start) return [line];
        const delimiter = '\x60'.repeat(Math.max(3, active.longest + 1));
        const out = [line];
        if (at === active.start) out.unshift(delimiter);
        if (at === active.end) out.push(delimiter);
        return out;
      },
    };
  }

  // A selection made in Visual view is of what is shown, not of the Markdown:
  // code, HTML and rules stay as they are, and what marks a heading, a list
  // item, a quote or a table cell stays outside the format.
  const linePrefix = /^(?:(?: {0,3}>[ \t]?)+)?(?:[ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|#{1,6}[ \t]+|\[\^[^\]\s]+\]:[ \t]*))?[ \t]*/;
  const rowDelimiter = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
  const htmlBlock = /^ {0,3}<(?:!--|\/?(?:address|article|aside|blockquote|body|center|details|dialog|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|iframe|li|main|nav|ol|p|pre|script|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|tr|ul|video)(?=[\s/>]|$))/i;

  // Tells each line's part from the lines before it, and from the line after,
  // which makes one a table's header or a heading: heads is 'table' or 'underline'.
  function lineReader() {
    let fence = null, html = null, math = false, table = false, listed = false, blank = true, titled = false, depth = 0, defined = '';
    return (line, heads) => {
      const skip = (kind) => { blank = false; return { kind }; };
      const text = line.replace(/^(?: {0,3}>[ \t]?)+/, '').trim();
      if (fence) {
        if (text[0] === fence[0] && text.length >= fence.length && !text.replaceAll(fence[0], '')) fence = null;
        return skip('code');
      }
      if (math) { if (text.endsWith('$$')) math = false; return skip('code'); }
      if (html) { if (html === 'blank' ? !text : line.includes(html)) html = null; return skip(text ? 'html' : 'blank'); }
      if (!text) { table = false; blank = true; defined = ''; return { kind: 'blank' }; }
      if (!listed && blank && /^(?: {4}| {0,3}\t)/.test(line)) return { kind: 'code' };
      const item = /^(?: {0,3}>[ \t]?)*[ \t]*(?:[-+*]|\d+[.)])[ \t]+/.test(line);
      if (item) listed = true;
      else if (blank && !/^[ \t]/.test(line)) listed = false;
      const prefix = linePrefix.exec(line)[0];
      const content = line.slice(prefix.length);
      const mark = /^(\x60{3,}|~{3,})/.exec(content);
      if (mark && !(mark[0][0] === '\x60' && content.slice(mark[0].length).includes('\x60'))) { fence = mark[0]; return skip('code'); }
      if (/^\$\$/.test(content)) { math = !/^\$\$.*\$\$\s*$/.test(content); return skip('code'); }
      if (htmlBlock.test(content)) {
        const raw = /^ {0,3}<(?:!--|(pre|script|style|textarea))/i.exec(content);
        const end = raw ? raw[1] ? '</' + raw[1].toLowerCase() + '>' : '-->' : 'blank';
        if (end === 'blank' || !content.includes(end)) html = end;
        return skip('html');
      }
      const label = /^\[(?!\^)((?:\\.|[^\]\\])+)\]:/.exec(content);
      // A definition's address or title may be on the next line.
      if (defined === 'address' || defined === 'title' && /^(?:"[^"]*"|'[^']*'|\([^()]*\))$/.test(text)) {
        defined = defined === 'address' && !/\s/.test(text) ? 'title' : '';
        return skip('rule');
      }
      defined = '';
      if (label) {
        const rest = content.slice(label[0].length).trim();
        defined = !rest ? 'address' : /^(?:<[^<>]*>|\S+)$/.test(rest) ? 'title' : '';
        return { ...skip('rule'), label: label[1] };
      }
      if (/>/.test(prefix) && /^\[!\w+\][ \t]*$/.test(content) || /^(?:=+|-+)$/.test(text) || /^(?:([-*_])[ \t]*)(?:\1[ \t]*){2,}$/.test(text)) return skip('rule');
      if (heads === 'table') table = true;
      if (table && rowDelimiter.test(line)) return skip('rule');
      if (table && !content.includes('|')) table = false;
      const heading = /#[ \t]+$/.test(prefix), closing = heading ? /[ \t]+#+[ \t]*$/.exec(content)?.[0] || '' : '';
      const quoted = prefix.replace(/[^>]/g, '').length;
      const follows = !blank && quoted === depth && !item && !heading && !titled && !/\]:/.test(prefix);
      blank = false; titled = heading; depth = quoted;
      return { kind: table ? 'row' : 'text', prefix, content: content.slice(0, content.length - closing.length), closing, item, heading, follows,
        plain: !item && heads !== 'underline' && !/[>\]]/.test(prefix) };
    };
  }

  // Splits inline Markdown into text and what marks it: emphasis runs, links
  // around their labels, images, HTML tags, code spans, entities.
  const destination = String.raw`\((?:\\.|"(?:\\.|[^"\\])*"|[^()\\"]|\((?:\\.|[^()\\]|\((?:\\.|[^()\\])*\))*\))*\)`;
  const inlinePattern = new RegExp([
    String.raw`(?<code>(\x60+)(?!\x60)[^]*?[^\x60]\2(?!\x60)|\x60+)`,
    String.raw`(?<image>!\[(?:\\.|[^\]\\]){0,2000}\](?:${destination}|\[[^\]]*\]))`,
    String.raw`(?<auto><(?:[a-z][a-z0-9+.-]+:[^<>\s]*|[^<>\s@]+@[^<>\s]+)>)`,
    String.raw`(?<tag><\/?[a-z](?:"[^"]*"|'[^']*'|[^<>"'])*>|<!--(?:(?!<!--)[^])*?-->)`,
    String.raw`(?<entity>&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,31});)`,
    String.raw`(?<note>\[\^[^\]\s]+\])`,
    String.raw`(?<open>\^?\[)`,
    String.raw`(?<close>\](?:${destination}|\[[^\]]*\])?)`,
    String.raw`(?<run>\*+|_+|~+)`,
    String.raw`(?<lineBreak>(?:\\| {2,})\n)`,
    String.raw`(?<text>(?:\\[^\n]|[^\\\x60!<&\[\]^*_~ ]|[^])[^\\\x60!<&\[\]^*_~ ]*)`,
  ].join('|'), 'gi');
  const textOnly = /^\s*\\?\s*$/;
  const labelOf = (label) => label.trim().replace(/\s+/g, ' ').toLowerCase();

  // The pattern's slowest inputs, such as repeated "![", take about 2 seconds
  // at this length. An unclosed "<!--" stops at the next one: scanning each to
  // the end took 38 seconds.
  const MAX_INLINE_CHARS = 1024 * 1024;

  function inlineParts(content, labels) {
    if (content.length > MAX_INLINE_CHARS) return [{ kind: 'text', value: content }];
    const parts = [], opened = [];
    for (const match of content.matchAll(inlinePattern)) {
      const found = match.groups, value = match[0];
      let kind = Object.keys(found).find((name) => found[name] !== undefined);
      if (kind === 'code' && !/[^\x60]/.test(value)) kind = 'text';
      if (kind === 'run' && value[0] === '~' && value.length !== 2) kind = 'text';
      const part = { kind, value };
      if (kind === 'open') { part.at = match.index + value.length; part.kind = 'text'; opened.push(part); }
      if (kind === 'close') {
        const open = opened.pop();
        const label = open && content.slice(open.at, match.index);
        const named = value[1] === '[' && value.length > 3 ? value.slice(2, -1) : label;
        const link = open && (value[1] === '(' || open.value === '^[' || labels?.has(labelOf(named)));
        if (link) {
          open.kind = 'open';
          // The label is also the link's name: it is written out once the
          // label no longer reads as it did.
          if (open.value !== '^[' && value[1] !== '(' && value.length <= 3) part.label = label;
        }
        else part.kind = 'text';
      }
      if (kind === 'run') {
        const before = match.index ? content[match.index - 1] : ' ', after = content[match.index + value.length] ?? ' ';
        const space = /\s/, mark = /[\p{P}\p{S}]/u;
        const left = !space.test(after) && (!mark.test(after) || space.test(before) || mark.test(before));
        const right = !space.test(before) && (!mark.test(before) || space.test(after) || mark.test(after));
        const word = value[0] === '_';
        Object.assign(part, { left: value.length, opens: left && (!word || !right || mark.test(before)),
          closes: right && (!word || !left || mark.test(after)), taken: [], length: value.length });
      }
      parts.push(part);
    }
    return parts;
  }

  // Pairs the emphasis runs as Markdown does: each closing one with the
  // nearest opening one of its character. Returns [{ from, to, width }], the
  // parts' indexes; a run's marks taken from it are listed in it.
  function emphasisPairs(parts) {
    const pairs = [], openers = [];
    parts.forEach((part, index) => {
      if (part.kind !== 'run') return;
      while (part.closes && part.left) {
        let at = openers.length - 1;
        while (at >= 0) {
          const opener = parts[openers[at]];
          if (opener.left && opener.value[0] === part.value[0]
              && !((opener.closes || part.opens) && (opener.length + part.length) % 3 === 0
                && (opener.length % 3 || part.length % 3))) break;
          at -= 1;
        }
        if (at < 0) break;
        const opener = parts[openers[at]];
        const width = opener.left >= 2 && part.left >= 2 ? 2 : 1;
        openers.length = at + 1;
        opener.left -= width; part.left -= width;
        const pair = { from: openers[at], to: index, width, char: part.value[0] };
        opener.taken.push(pair); part.taken.push(pair);
        pairs.push(pair);
        if (!opener.left) openers.pop();
      }
      if (part.opens && part.left) openers.push(index);
    });
    return pairs;
  }

  function visualInline(command, labels) {
    const html = htmlMarks[command];
    const own = (pair) => command === 'strike' ? pair.char === '~' : pair.char !== '~' && pair.width === (command === 'bold' ? 2 : 1);
    const words = (part) => ['text', 'code', 'auto'].includes(part.kind) && !textOnly.test(part.value);
    // The marks of this format, and whether all text has it.
    const read = (content) => {
      const parts = inlineParts(content, labels), marks = new Set(), inside = new Array(parts.length + 1).fill(0);
      const pairs = command === 'code' || html ? [] : emphasisPairs(parts).filter(own);
      if (html) {
        const name = /^<(\w+)/.exec(html[0])[1], open = [];
        parts.forEach(({ kind, value }, index) => {
          if (kind !== 'tag' || !new RegExp('^</?' + name + '\\b', 'i').test(value) || /\/>$/.test(value)) return;
          if (value[1] !== '/') { open.push(index); return; }
          const from = open.pop();
          if (from !== undefined && parts[from].value === html[0]) { pairs.push({ from, to: index }); marks.add(from); marks.add(index); }
        });
      }
      for (const { from, to } of pairs) { inside[from] += 1; inside[to] -= 1; }
      let depth = 0, any = false, covered = true;
      parts.forEach((part, index) => {
        depth += inside[index];
        if (!words(part)) return;
        any = true;
        if (command === 'code' ? part.kind !== 'code' : !depth) covered = false;
      });
      return { parts, marks, own: new Set(pairs), covered: any && covered, any };
    };
    const codeText = (value) => {
      const inner = value.replace(/^\x60+|\x60+$/g, '');
      return inner.length > 2 && inner[0] === ' ' && inner.at(-1) === ' ' && inner.trim() ? inner.slice(1, -1) : inner;
    };
    // Joins the parts as written gives them, with the names of links whose
    // label has changed.
    const assemble = (parts, written) => {
      let out = '';
      const starts = [];
      parts.forEach((part, index) => {
        if (part.kind === 'open') { out += written(part, index); starts.push(out.length); return; }
        const text = written(part, index);
        if (part.kind === 'close') {
          const label = out.slice(starts.pop());
          out += part.label !== undefined && labelOf(label) !== labelOf(part.label) ? '][' + part.label + ']' : text;
        } else out += text;
      });
      return out;
    };
    const markChar = command === 'strike' ? '~' : '*';
    const without = ({ parts, marks, own: pairs }, wrapped = false) => assemble(parts, (part, index) => {
      if (command === 'code') return part.kind === 'code' ? codeText(part.value) : part.value;
      if (html) return marks.has(index) ? '' : part.value;
      if (part.kind !== 'run') return part.value;
      const gone = part.taken.reduce((sum, pair) => sum + (pairs.has(pair) ? pair.width : 0), 0);
      const kept = part.value.slice(gone);
      // One that is only text would pair with the marks put around it.
      return wrapped && kept && part.value[0] === markChar && part.left
          && (part.opens || part.closes || index === 0 || index === parts.length - 1)
        ? kept.slice(part.left) + ('\\' + markChar).repeat(part.left) : kept;
    });
    // The text without the spaces around it, or the backslash that breaks the
    // line; after an even number of them it stands for itself.
    const trimmed = (value) => {
      const [, lead, text, trail] = /^(\s*)([^]*?)(\s*)$/.exec(value);
      const slashes = /\\*$/.exec(text)[0].length;
      return slashes % 2 ? { lead, text: text.slice(0, -1), trail: '\\' + trail } : { lead, text, trail };
    };
    // Text and code next to each other become one code span.
    const asCode = (parts, row) => {
      let run = [];
      const merged = [];
      const flush = () => {
        if (!run.length) return;
        let out = '';
        const joined = run.map(({ kind, value }) => kind === 'code' ? { shown: codeText(value) }
          : { shown: value.replace(/\\([!-\/:-@\[-\x60{-~])/g, (found, character) => row && character === '|' ? found : character), plain: true });
        const shown = joined.map((piece) => piece.shown).join('');
        const { lead, text, trail } = trimmed(shown);
        const slash = trail[0] === '\\' && run.at(-1).kind === 'code';
        const inner = slash ? text + '\\' : text, rest = slash ? trail.slice(1) : trail;
        if (!inner.trim()) out += run.map(({ value }) => value).join('');
        else if (run.length === 1 && run[0].kind === 'code') out += run[0].value;
        else {
          let ticks = '\x60';
          while (new RegExp('(?:^|[^\x60])' + ticks + '(?:[^\x60]|$)').test(inner)) ticks += '\x60';
          const space = inner[0] === '\x60' || inner.at(-1) === '\x60' ? ' ' : '';
          out += lead + ticks + space + inner + space + ticks + rest;
        }
        run = [];
        merged.push({ kind: 'code', value: out });
      };
      for (const part of parts) {
        if (['text', 'code'].includes(part.kind) || part.kind === 'run' && !part.taken.length) run.push(part.kind === 'run' ? { kind: 'text', value: part.value } : part);
        else { flush(); merged.push(part); }
      }
      flush();
      return assemble(merged, (part) => part.value);
    };
    const apply = (content, remove, row = false) => {
      const state = read(content);
      if (remove) return without(state);
      if (!state.any || state.covered) return content;
      if (command === 'code') { emphasisPairs(state.parts); return asCode(state.parts, row); }
      const { lead, text, trail } = trimmed(without(state, true));
      const mark = html || [command === 'bold' ? '**' : command === 'italic' ? '*' : '~~'];
      return lead + mark[0] + text + (mark[1] || mark[0]) + trail;
    };
    return { read, apply };
  }

  // A table's row is cut at every pipe not right after a backslash, in code too.
  function rowCells(content) {
    const cells = [];
    let start = 0;
    for (let index = 0; index <= content.length; index += 1) {
      if (index === content.length || content[index] === '|' && content[index - 1] !== '\\') {
        cells.push(content.slice(start, index));
        start = index + 1;
      }
    }
    return cells;
  }

  function visualProgram(command, options) {
    const labels = new Set();
    const inline = storedInline.has(command) || htmlMarks[command] ? visualInline(command, labels) : null;
    const lines = inline ? null : lineProgram(command, { ...options, visual: false });
    const heads = []; // the lines the one after makes a table's header or a heading
    let reader = lineReader(), held = null, count = 0, all = true, any = false, remove = false, index = 0, nextHead = 0;
    let paragraph = [], size = 0;
    const headKind = (line, next) => next === null || !line.trim() ? ''
      : line.includes('|') && next.includes('-') && next.includes('|') && rowDelimiter.test(next) ? 'table'
        : /^ {0,3}(?:=+|-+)[ \t]*$/.test(next) ? 'underline' : '';
    const eligible = (part) => part.kind === 'text' && (part.plain && (command === 'heading' || !part.heading)
      || part.item && command !== 'heading' && !/>/.test(part.prefix));
    // Marks reach across the lines of a paragraph. The lines of one so far, and
    // whether the next goes on with it.
    const continues = (part) => paragraph.length && part.kind === 'text' && part.follows && size < CHUNK;
    // A plain paragraph's next line, which the format on its first covers.
    // `apart`: the same after a line that the format leaves as it is.
    let wrapping = false, apart = false;
    const goesOn = (part) => wrapping && part.kind === 'text' && part.follows && part.plain && (command !== 'heading' || size < CHUNK);
    const applies = (part) => eligible(part) && !(apart && part.follows);
    const pass = (part, applied) => {
      const text = part.kind === 'text';
      apart = text && !applied;
      wrapping = text && applied;
    };
    const take = () => { const taken = paragraph; paragraph = []; size = 0; return taken; };
    const hold = (part) => { paragraph.push(part); size += part.content.length; };
    const textOf = (parts) => parts.map(({ content }) => content).join('\n');
    const note = (content) => {
      const state = inline.read(content);
      if (state.any) { any = true; if (!state.covered) all = false; }
    };
    const formatted = (parts) => {
      if (!parts.length) return [];
      const text = inline.apply(textOf(parts), remove).split('\n');
      return parts.map(({ prefix, closing }, at) => prefix + text[at] + closing);
    };
    const examine = (line, next) => {
      const head = headKind(line, next);
      if (head) heads.push(head === 'table' ? count : -1 - count);
      count += 1;
      const part = reader(line, head);
      if (part.label) labels.add(labelOf(part.label));
      if (!inline) {
        if (command === 'quote' ? part.kind !== 'blank' : applies(part) && !goesOn(part)) lines.analyse(line);
        pass(part, applies(part) || goesOn(part));
        return;
      }
      if (!continues(part)) { const parts = take(); if (parts.length) note(textOf(parts)); }
      if (part.kind === 'text') hold(part);
      else if (part.kind === 'row') rowCells(part.content).forEach(note);
    };
    return {
      analyse(line) { if (held !== null) examine(held, line); held = line; },
      ready() {
        if (held !== null) examine(held, null);
        const parts = take();
        if (parts.length && inline) note(textOf(parts));
        held = null; wrapping = false; apart = false;
        reader = lineReader(); index = 0; nextHead = 0;
        remove = any && all;
        lines?.ready?.();
      },
      emit(line) {
        const at = index++;
        const head = heads[nextHead] === at ? 'table' : heads[nextHead] === -1 - at ? 'underline' : '';
        if (head) nextHead += 1;
        const part = reader(line, head);
        if (!inline) {
          if (command === 'quote') return part.kind === 'code' && !line.trim() ? ['>'] : lines.emit(line);
          const more = goesOn(part);
          const applied = applies(part);
          pass(part, applied || more);
          if (command !== 'heading') return !more && (applied || part.kind === 'blank') ? lines.emit(line) : [line];
          // A heading is one line: the lines of a wrapped paragraph become one.
          if (more) { hold({ content: line.trim() }); return []; }
          const out = take().map(({ content }) => content);
          const before = out.length ? [out.join(' ')] : [];
          if (!applied) return [...before, ...(part.kind === 'blank' ? lines.emit(line) : [line])];
          hold({ content: lines.emit(line)[0].trimEnd() });
          return before;
        }
        const out = continues(part) ? [] : formatted(take());
        if (part.kind === 'text') hold(part);
        else if (part.kind === 'row') out.push(part.prefix + rowCells(part.content).map((cell) => inline.apply(cell, remove, true)).join('|'));
        else out.push(line);
        return out;
      },
      finish() {
        const parts = take();
        return inline ? formatted(parts) : parts.length ? [parts.map(({ content }) => content).join(' ')] : [];
      },
    };
  }

  function lineProgram(command, options = {}) {
    if (options.visual && command !== 'codeblock' && command !== 'alert') return visualProgram(command, options);
    if (command === 'heading') return headingProgram();
    if (command === 'codeblock') return fenceProgram(options);
    if (command === 'alert') return alertProgram(options);
    if (htmlMarks[command]) return htmlProgram(command);
    if (blockPatterns[command]) return prefixProgram(command);
    throw new RangeError('Invalid formatting command');
  }

  // For text held whole. A line at a time, and the result in pieces, so that no
  // list of the lines is built.
  function applyLines(program, text) {
    const each = (callback) => {
      for (let start = 0; ;) {
        const newline = text.indexOf('\n', start);
        callback(newline < 0 ? text.slice(start) : text.slice(start, newline));
        if (newline < 0) return;
        start = newline + 1;
      }
    };
    each((line) => program.analyse(line));
    program.ready?.();
    const chunks = [];
    let parts = [], held = 0, separator = '';
    each((line) => {
      for (const next of program.emit(line)) {
        parts.push(separator, next);
        held += next.length + 1;
        separator = '\n';
        if (held >= CHUNK || parts.length >= 4096) {
          chunks.push(parts.join(''));
          parts = [];
          held = 0;
        }
      }
    });
    for (const next of program.finish?.() || []) { parts.push(separator, next); separator = '\n'; }
    chunks.push(parts.join(''));
    return chunks.join('');
  }

  // For a range of the store, a line at a time.
  async function* storeLines(store, revision, start, end, signal) {
    let parts = [], offset = start;
    for await (const chunk of store.iterateTextRanges({ start, end, revision, chunkChars: CHUNK, signal })) {
      let from = 0;
      for (let newline = chunk.indexOf('\n'); newline >= 0; newline = chunk.indexOf('\n', from)) {
        parts.push(chunk.slice(from, newline));
        const line = parts.join('');
        parts = [];
        yield { line, start: offset };
        offset += line.length + 1;
        from = newline + 1;
      }
      if (from < chunk.length) parts.push(chunk.slice(from));
    }
    yield { line: parts.join(''), start: offset };
  }

  // Widens a range to the whole of any code block it touches.
  async function fencedRange(store, revision, first, last, length, readFence, signal) {
    let open = null, from = first, to = last;
    for await (const { line, start } of storeLines(store, revision, 0, length, signal)) {
      if (!open && start > to) break;
      const marker = line.charCodeAt(0);
      if ((marker !== 96 && marker !== 126) || !/^(\x60{3}|~{3})/.test(line)) continue;
      const fence = readFence(line, open?.delimiter || '');
      if (!fence) continue;
      if (!open) open = { start, delimiter: fence[1] };
      else {
        const closeEnd = start + line.length;
        if (closeEnd >= from) { from = Math.min(from, open.start); to = Math.max(to, closeEnd); }
        open = null;
      }
    }
    if (open && open.start <= to) { from = Math.min(from, open.start); to = length; }
    return { first: from, last: to };
  }

  // [the selection](url), with the label's table pipes escaped as the text
  // box's link command does.
  async function planLink(store, { revision, start, end, url, signal }) {
    const tail = '](' + url.replace(/\|/g, '%7C') + ')';
    async function* label() {
      let slashes = 0;
      for await (const text of store.iterateTextRanges({ start, end, revision, chunkChars: CHUNK, signal })) {
        if (text.includes(']')) throw new RangeError('A link label cannot hold a closing bracket');
        let out = '';
        for (const character of text) {
          if (character === '|' && slashes % 2 === 0) out += '\\';
          slashes = character === '\\' ? slashes + 1 : 0;
          out += character;
        }
        yield out;
      }
    }
    let size = 1 + tail.length;
    for await (const text of label()) size += text.length;
    async function* chunks() { yield '['; yield* label(); yield tail; }
    return { start, end, length: size, chunks };
  }

  // Like plan(), for the formats above. `options` goes to lineProgram().
  async function planLines(store, { revision, start: from, end: to, command, signal, ...options }) {
    const length = store.lengthAtRevision(revision);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from > to || to > length) {
      throw new RangeError('Invalid formatting selection');
    }
    if (command === 'link') return planLink(store, { revision, start: from, end: to, url: options.url, signal });
    let first = from, last = to;
    if (!htmlMarks[command]) {
      if (to > from && await store.readTextRange(to - 1, to, { revision, maxChars: 1, signal }) === '\n') last = to - 1;
      ({ first, last } = await lineBounds(store, revision, from, last, length, signal));
      if (command === 'codeblock') {
        ({ first, last } = await fencedRange(store, revision, first, last, length, options.readFence, signal));
      }
    }
    if (command === 'alert') {
      // A blank line keeps the alert its own block, as in the text box.
      const before = await store.readTextRange(Math.max(0, first - CHUNK), first, { revision, maxChars: CHUNK, signal });
      const after = await store.readTextRange(last, Math.min(length, last + CHUNK), { revision, maxChars: CHUNK, signal });
      options.before = first && !/(^|\n)[ \t]*\n$/.test(before) ? '\n' : '';
      options.after = last < length && !/^\n[ \t]*(\n|$)/.test(after) ? '\n' : '';
    }
    if (command === 'codeblock') options.followed = last < length;
    const program = lineProgram(command, options);
    for await (const { line } of storeLines(store, revision, first, last, signal)) program.analyse(line);
    async function* emitted() {
      program.ready?.();
      let separator = '';
      for await (const { line } of storeLines(store, revision, first, last, signal)) {
        for (const next of program.emit(line)) {
          yield separator + next;
          separator = '\n';
        }
      }
      for (const next of program.finish?.() || []) { yield separator + next; separator = '\n'; }
    }
    let size = 0;
    for await (const text of emitted()) size += text.length;
    if (!Number.isSafeInteger(size)) throw new RangeError('Formatted text exceeds exact offsets');
    async function* chunks() {
      let parts = [], held = 0;
      for await (const text of emitted()) {
        for (let at = 0; at < text.length;) {
          const end = Math.min(text.length, at + CHUNK - held);
          parts.push(text.slice(at, end));
          held += end - at;
          at = end;
          if (held >= CHUNK) { yield parts.join(''); parts = []; held = 0; }
        }
      }
      if (parts.length) yield parts.join('');
    }
    return { start: first, end: last, length: size, chunks };
  }

  return { plan, planLines, lineProgram, applyLines, htmlMarks };
});
