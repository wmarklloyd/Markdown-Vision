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

  return { plan };
});
