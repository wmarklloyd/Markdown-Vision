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

  function lineProgram(command, options = {}) {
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
