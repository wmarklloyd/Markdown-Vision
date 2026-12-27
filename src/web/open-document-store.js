((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionOpenDocumentStore = api;
})(globalThis, () => {
  'use strict';

  const DEFAULT_PAGE_BYTES = 256 * 1024;
  const MAX_PAGE_BYTES = 1024 * 1024;
  const INSERT_SLAB_CHARS = 64 * 1024;
  const LINE_CHECKPOINT_INTERVAL = 1024;
  const LINE_DENSITY_SAMPLE_CHARS = 512;
  const DENSE_LINE_SAMPLE_THRESHOLD = 16;
  const DEFAULT_CACHE_BYTES = 8 * 1024 * 1024;
  // Characters handed out by every store (QA reads it through the Reader).
  const textReadStats = { chars: 0, reads: 0 };
  const DEFAULT_READ_LIMIT = 1024 * 1024;
  const MAX_READ_LIMIT = 4 * 1024 * 1024;
  const PAGE_READ_CHARS = 512 * 1024;

  // Charge logical UTF-16 output while it is being assembled. Limit active
  // reads separately because a tiny range can still load a full source page.
  function createTextReadBudget() {
    const capacity = 2 * MAX_READ_LIMIT;
    const waiting = new Set();
    let available = capacity;
    let active = 0;

    function admit(chars) {
      available -= chars;
      active += 1;
    }
    function drain() {
      for (const request of waiting) {
        if (active >= 8 || request.chars > available) break;
        waiting.delete(request);
        admit(request.chars);
        request.resolve();
      }
    }
    return async function withReadBudget(chars, signal, read) {
      assertOffset(chars, 'Read size');
      if (chars > capacity) throw new RangeError('Use iterateTextRanges for a large document range');
      throwIfAborted(signal);
      if (!waiting.size && active < 8 && chars <= available) admit(chars);
      else {
        let cancel;
        try {
          await new Promise((resolve, reject) => {
            const request = { chars, resolve };
            waiting.add(request);
            cancel = () => {
              if (!waiting.delete(request)) return;
              reject(signal.reason || new Error('The document read was cancelled'));
              drain();
            };
            signal?.addEventListener('abort', cancel, { once: true });
          });
        } finally { signal?.removeEventListener('abort', cancel); }
      }
      try {
        throwIfAborted(signal);
        return await read();
      } finally {
        available += chars;
        active -= 1;
        drain();
      }
    };
  }
  const withSourceReadBudget = createTextReadBudget();

  // A component may request a smaller allocation. Larger logical ranges
  // travel through iterateTextRanges with the same revision pinned throughout.
  function materializedReadLimit(requested, storeLimit = MAX_READ_LIMIT) {
    if (!Number.isSafeInteger(storeLimit) || storeLimit < 1 || storeLimit > MAX_READ_LIMIT) {
      throw new RangeError('Invalid document read budget');
    }
    return Number.isSafeInteger(requested) && requested >= 0 ? Math.min(requested, storeLimit) : storeLimit;
  }
  // The smallest native save receiver accepts 256 KiB of encoded bytes.
  // Each message is part of a byte stream and can split a UTF-8 sequence.
  const SAVE_TRANSFER_BYTES = 256 * 1024;
  // The most one host copy request covers, so the host's thread is never
  // held long by one.
  const SAVE_COPY_BYTES = 16 * 1024 * 1024;
  // Reference definitions inside block quotes and list containers still live
  // in the document-wide parser environment. Recognize their punctuation
  // prefixes too. The permissive prefix can trigger an extra context pass for
  // indented code examples, which is safer than missing a forward definition.
  const CONTEXT_EDIT_WINDOW = 4096;
  const MAX_CONTEXT_CANDIDATE_CHARS = 2048;

  // ranges yields text, or { copy } where the host can copy the bytes from
  // the open file instead (see OpenDocumentStore._iterateSaveRecipe);
  // copyBytes(copy, progress) does that.
  async function writeEncodedTextRanges(ranges, writeBytes, { revision, totalChars, bom, lineEnding,
    signal, onTextChunk, transferBytes = SAVE_TRANSFER_BYTES, copyBytes = null }) {
    let writtenChars = 0;
    let writtenBytes = 0;
    let first = true;
    const encoder = new TextEncoder();
    const emit = async text => {
      throwIfAborted(signal);
      await onTextChunk?.(text, { revision, writtenChars, totalChars });
      const encoded = encoder.encode(lineEnding === '\n' ? text : text.replace(/\n/g, lineEnding));
      let bytes = encoded;
      if (first && bom) {
        bytes = new Uint8Array(3 + encoded.length);
        bytes.set([0xef, 0xbb, 0xbf]);
        bytes.set(encoded, 3);
      }
      first = false;
      for (let at = 0; at < bytes.length; at += transferBytes) {
        throwIfAborted(signal);
        const end = Math.min(bytes.length, at + transferBytes);
        await writeBytes(bytes.subarray(at, end), { revision, writtenChars, totalChars, writtenBytes,
          chunkChars: end === bytes.length ? text.length : 0, signal });
        writtenBytes += end - at;
      }
      writtenChars += text.length;
    };
    for await (const range of ranges) {
      if (typeof range === 'string') { await emit(range); continue; }
      const copy = range?.copy;
      if (typeof copyBytes !== 'function' || !Number.isSafeInteger(copy?.byteLength) || copy.byteLength < 1
          || !Number.isSafeInteger(copy.textLength)) throw new TypeError('Invalid save range');
      if (first && bom) await emit('');
      first = false;
      throwIfAborted(signal);
      // A caller that reads the text (Save As collects image references)
      // still sees the copied text, in order; it is only not encoded here.
      if (onTextChunk && typeof copy.text === 'function') {
        let seen = 0;
        for await (const text of copy.text()) {
          throwIfAborted(signal);
          await onTextChunk(text, { revision, writtenChars: writtenChars + seen, totalChars });
          seen += text.length;
        }
        if (seen !== copy.textLength) throw new Error('A copied save range did not read as its length');
      }
      await copyBytes(copy, { revision, writtenChars, totalChars, writtenBytes, chunkChars: copy.textLength, signal });
      writtenBytes += copy.byteLength;
      writtenChars += copy.textLength;
    }
    if (first && bom) await emit('');
    return { revision, writtenChars, writtenBytes, bom, lineEnding };
  }

  class DocumentContextProbe {
    constructor() {
      this.needsDocumentContext = false;
      this.linePrefix = true;
      this.labelState = 0;
      this.labelEscape = false;
      this.labelChars = 0;
      this.anchorState = 0;
    }

    append(text) {
      if (this.needsDocumentContext || !text) return this.needsDocumentContext;
      for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        // Track local-anchor links independently of reference definitions.
        if (this.anchorState === 1 && character === '(') this.anchorState = 2;
        else if (this.anchorState === 2 && /\s/.test(character)) { /* destination whitespace */ }
        else if (this.anchorState === 2 && character === '<') this.anchorState = 3;
        else if ((this.anchorState === 2 || this.anchorState === 3) && character === '#') {
          this.needsDocumentContext = true;
          break;
        } else this.anchorState = character === ']' ? 1 : 0;

        if (this.labelState === 2) {
          if (character === ':') { this.needsDocumentContext = true; break; }
          this.labelState = 0;
          this.linePrefix = character === '\n';
          continue;
        }
        if (this.labelState === 1) {
          this.labelChars += 1;
          // Overly long or ambiguous candidates are conservatively treated as
          // needing context; no unbounded label text is retained.
          if (this.labelChars > MAX_CONTEXT_CANDIDATE_CHARS) {
            this.needsDocumentContext = true;
            break;
          }
          if (this.labelEscape) this.labelEscape = false;
          else if (character === '\\') this.labelEscape = true;
          else if (character === ']') this.labelState = 2;
          else if (character === '[') {
            // A malformed earlier candidate must not hide a later definition
            // on another line. Restart conservatively at the newer opener.
            this.labelChars = 0;
            this.labelEscape = false;
          }
          continue;
        }
        if (character === '\n') this.linePrefix = true;
        else if (this.linePrefix && /[ \t>+*.,\d)-]/.test(character)) { /* container prefix */ }
        else if (this.linePrefix && character === '[') {
          this.labelState = 1;
          this.labelChars = 0;
          this.labelEscape = false;
          this.linePrefix = false;
        } else this.linePrefix = false;
      }
      return this.needsDocumentContext;
    }
  }

  function contextMayBePresent(text) { return new DocumentContextProbe().append(text); }

  function assertOffset(value, name) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer`);
  }

  function throwIfAborted(signal) {
    if (signal?.aborted) throw new DOMException('The operation was cancelled', 'AbortError');
  }

  function countNewlines(text, start = 0, end = text.length) {
    let count = 0;
    for (let index = text.indexOf('\n', start); index >= 0 && index < end; index = text.indexOf('\n', index + 1)) count += 1;
    return count;
  }

  function indexLineStarts(text) {
    const checkpoints = [];
    let sampleNewlines = 0;
    const sampleEnd = Math.min(text.length, LINE_DENSITY_SAMPLE_CHARS);
    for (let newline = text.indexOf('\n'); newline >= 0 && newline < sampleEnd;
      newline = text.indexOf('\n', newline + 1)) sampleNewlines += 1;

    if (sampleNewlines < DENSE_LINE_SAMPLE_THRESHOLD) {
      let count = 0;
      let position = 0;
      while (position < text.length) {
        let groupCount = 0;
        while (groupCount < LINE_CHECKPOINT_INTERVAL) {
          const newline = text.indexOf('\n', position);
          if (newline < 0) break;
          position = newline + 1;
          groupCount += 1;
        }
        count += groupCount;
        if (groupCount < LINE_CHECKPOINT_INTERVAL) break;
        checkpoints.push(position);
      }
      return { count, checkpoints: Uint32Array.from(checkpoints) };
    }

    // Dense lines benefit from the regular expression's native scanning. Give
    // its fixed-size expression enough trailing newlines to succeed when the
    // final source group is partial, then reject any group that crosses the
    // original page boundary.
    const searchable = text + '\n'.repeat(LINE_CHECKPOINT_INTERVAL);
    const checkpointPattern = /(?:[^\n]*\n){1024}/g;
    let count = 0;
    let processedThrough = 0;
    let match;
    while ((match = checkpointPattern.exec(searchable)) !== null) {
      const end = checkpointPattern.lastIndex;
      if (match.index >= text.length || end > text.length) break;
      count += LINE_CHECKPOINT_INTERVAL;
      checkpoints.push(end);
      processedThrough = end;
    }
    let newline = text.indexOf('\n', processedThrough);
    while (newline >= 0) {
      count += 1;
      if (count % LINE_CHECKPOINT_INTERVAL === 0) checkpoints.push(newline + 1);
      newline = text.indexOf('\n', newline + 1);
    }
    return { count, checkpoints: Uint32Array.from(checkpoints) };
  }

  function expectedUtf8Length(byte) {
    if (byte >= 0xc2 && byte <= 0xdf) return 2;
    if (byte >= 0xe0 && byte <= 0xef) return 3;
    if (byte >= 0xf0 && byte <= 0xf4) return 4;
    return 0;
  }

  // TextDecoder holds at most one incomplete, valid UTF-8 sequence at the end
  // of a streamed chunk. Save just that suffix so an evicted page can be
  // decoded independently without retaining the preceding file bytes.
  function pendingUtf8Suffix(bytes, prefix = new Uint8Array(0)) {
    const length = prefix.length + bytes.length;
    const byteAt = (index) => index < prefix.length ? prefix[index] : bytes[index - prefix.length];
    const start = Math.max(0, length - 3);
    for (let lead = length - 1; lead >= start; lead -= 1) {
      const leadByte = byteAt(lead);
      const needed = expectedUtf8Length(leadByte);
      if (!needed || lead + needed <= length) continue;
      let valid = true;
      for (let index = lead + 1; index < length; index += 1) {
        if ((byteAt(index) & 0xc0) !== 0x80) { valid = false; break; }
      }
      const firstContinuation = byteAt(lead + 1);
      if ((leadByte === 0xe0 && firstContinuation < 0xa0)
          || (leadByte === 0xed && firstContinuation >= 0xa0)
          || (leadByte === 0xf0 && firstContinuation < 0x90)
          || (leadByte === 0xf4 && firstContinuation > 0x8f)) valid = false;
      if (valid) {
        const suffix = new Uint8Array(length - lead);
        for (let index = lead; index < length; index += 1) suffix[index - lead] = byteAt(index);
        return suffix;
      }
    }
    return new Uint8Array(0);
  }

  // Files are UTF-8, UTF-16 (marked, or plain to see), or else Windows-1252: what
  // Western-language Windows programs write and what the web assumes for
  // unlabelled text. Bytes 0x80-0x9F are listed; every other byte is the code
  // point of its own number. The five it leaves unassigned keep their number
  // too, so all 256 bytes are different characters and saving loses none.
  const WINDOWS_1252 = Uint16Array.from({ length: 256 }, (_, byte) => byte);
  WINDOWS_1252.set([0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039,
    0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161,
    0x203a, 0x153, 0x9d, 0x17e, 0x178], 0x80);
  const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const utf16Decoder = new TextDecoder('utf-16le', { ignoreBOM: true });

  // Windows keeps an "ANSI" set for programs with windows and an "OEM" set for
  // the command prompt. Which two depends on the PC's language.
  const CODE_PAGES = Object.freeze({ 437: 'cp437', 850: 'cp850', 852: 'cp852', 866: 'cp866', 874: 'windows-874',
    932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251',
    1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256',
    1257: 'windows-1257', 1258: 'windows-1258' });
  const OEM_HIGH = {
    cp437: '00c700fc00e900e200e400e000e500e700ea00eb00e800ef00ee00ec00c400c500c900e600c600f400f600f200fb00f900ff00d600dc00a200a300a520a7019200e100ed00f300fa00f100d100aa00ba00bf231000ac00bd00bc00a100ab00bb259125922593250225242561256225562555256325512557255d255c255b251025142534252c251c2500253c255e255f255a25542569256625602550256c25672568256425652559255825522553256b256a2518250c25882584258c2590258003b100df039303c003a303c300b503c403a6039803a903b4221e03c603b52229226100b1226522642320232100f7224800b0221900b7221a207f00b225a000a0',
    cp850: '00c700fc00e900e200e400e000e500e700ea00eb00e800ef00ee00ec00c400c500c900e600c600f400f600f200fb00f900ff00d600dc00f800a300d800d7019200e100ed00f300fa00f100d100aa00ba00bf00ae00ac00bd00bc00a100ab00bb2591259225932502252400c100c200c000a9256325512557255d00a200a5251025142534252c251c2500253c00e300c3255a25542569256625602550256c00a400f000d000ca00cb00c8013100cd00ce00cf2518250c2588258400a600cc258000d300df00d400d200f500d500b500fe00de00da00db00d900fd00dd00af00b400ad00b1201700be00b600a700f700b800b000a800b700b900b300b225a000a0',
    cp852: '00c700fc00e900e200e4016f010700e7014200eb0150015100ee017900c4010600c90139013a00f400f6013d013e015a015b00d600dc01640165014100d7010d00e100ed00f300fa01040105017d017e0118011900ac017a010c015f00ab00bb2591259225932502252400c100c2011a015e256325512557255d017b017c251025142534252c251c2500253c01020103255a25542569256625602550256c00a401110110010e00cb010f014700cd00ce011b2518250c258825840162016e258000d300df00d401430144014801600161015400da0155017000fd00dd016300b400ad02dd02db02c702d800a700f700b800b000a802d901710158015925a000a0',
  };
  const DOUBLE_BYTE = new Set(['shift_jis', 'gbk', 'big5', 'euc-kr']);
  const CHARSETS = Object.freeze(['utf-8', ...Object.values(CODE_PAGES)]);
  const singleByteTables = new Map([['windows-1252', WINDOWS_1252]]);

  // The character of each byte in a one-byte set.
  function singleByteTable(charset) {
    let table = singleByteTables.get(charset);
    if (table) return table;
    table = Uint16Array.from({ length: 256 }, (_, byte) => byte);
    const high = OEM_HIGH[charset]
      ? String.fromCharCode(...OEM_HIGH[charset].match(/.{4}/g).map((code) => Number.parseInt(code, 16)))
      : new TextDecoder(charset === 'cp866' ? 'ibm866' : charset).decode(Uint8Array.from({ length: 128 }, (_, at) => at + 128));
    for (let at = 0; at < 128; at += 1) table[128 + at] = high.charCodeAt(at);
    singleByteTables.set(charset, table);
    return table;
  }

  function decodeSingleByte(charset, bytes) {
    const table = singleByteTable(charset);
    const units = new Uint16Array(bytes.length);
    for (let at = 0; at < bytes.length; at += 1) units[at] = table[bytes[at]];
    return utf16Decoder.decode(units);
  }

  // A double-byte character may begin in one run and end in the next. A run
  // begins on a character, so its characters are counted from there.
  function pendingDoubleByte(charset, bytes) {
    for (let at = 0; at < bytes.length;) {
      const lead = bytes[at];
      const single = lead < 0x81 || lead === 0xff
        || (charset === 'shift_jis' && ((lead >= 0xa0 && lead <= 0xdf) || lead >= 0xfd));
      let length = single ? 1 : 2;
      // gbk has four-byte characters too, told by a digit in second place.
      if (!single && charset === 'gbk' && bytes[at + 1] >= 0x30 && bytes[at + 1] <= 0x39) length = 4;
      if (at + length > bytes.length) return bytes.slice(at);
      at += length;
    }
    return new Uint8Array(0);
  }

  // Windows PowerShell saving the output of tree reads tree's bytes, written in
  // the ANSI set, as the OEM set. The upright bars then arrive as another
  // letter, or names hold characters tree could not have written. Gives what
  // puts each character back, or null for text that was not misread.
  function misreadTree(text, { ansi, oem }) {
    if (!OEM_HIGH[oem] && oem !== 'cp866') return null;
    if (DOUBLE_BYTE.has(ansi) || !/^Folder PATH listing\b/.test(text) || !/\+---|\\---/.test(text)) return null;
    const written = singleByteTable(ansi);
    const read = singleByteTable(oem);
    const back = new Map();
    for (let byte = 128; byte < 256; byte += 1) {
      back.set(String.fromCharCode(read[byte]), String.fromCharCode(written[byte]));
    }
    const possible = new Set(Array.from(written.subarray(128), (code) => String.fromCharCode(code)));
    const bar = String.fromCharCode(read[0xa6]);
    const wrong = text.includes(`\n${bar}   `)
      || (text.match(/[^\x00-\x7f]/g) || []).some((character) => back.has(character) && !possible.has(character));
    return wrong ? back : null;
  }

  const putBack = (text, back) => text.replace(/[^\x00-\x7f]/g, (character) => back.get(character) ?? character);

  // A listing by the command prompt's dir is written in its own set.
  const DIR_LISTING = /^ (?:Volume in drive [A-Z] |Directory of [A-Z]:\\)/m;

  // UTF-8 in which a byte outside any valid sequence is its Windows-1252
  // character. Counts those bytes and the valid multi-byte sequences.
  function decodeDamagedUtf8(bytes) {
    const units = new Uint16Array(bytes.length);
    let length = 0;
    let sequences = 0;
    let strays = 0;
    for (let at = 0; at < bytes.length;) {
      const lead = bytes[at];
      if (lead < 0x80) { units[length++] = lead; at += 1; continue; }
      const needed = expectedUtf8Length(lead);
      let valid = needed > 0 && at + needed <= bytes.length
        && bytes[at + 1] >= (lead === 0xe0 ? 0xa0 : lead === 0xf0 ? 0x90 : 0x80)
        && bytes[at + 1] <= (lead === 0xed ? 0x9f : lead === 0xf4 ? 0x8f : 0xbf);
      for (let next = 2; valid && next < needed; next += 1) valid = (bytes[at + next] & 0xc0) === 0x80;
      if (!valid) { units[length++] = WINDOWS_1252[lead]; strays += 1; at += 1; continue; }
      let code = lead & (0x7f >> needed);
      for (let next = 1; next < needed; next += 1) code = (code << 6) | (bytes[at + next] & 0x3f);
      if (code > 0xffff) {
        units[length++] = 0xd800 | ((code - 0x10000) >> 10);
        units[length++] = 0xdc00 | (code & 0x3ff);
      } else units[length++] = code;
      sequences += 1;
      at += needed;
    }
    return { text: utf16Decoder.decode(units.subarray(0, length)), sequences, strays };
  }

  // The text of bytes that end on a character boundary. A charset not yet
  // known is read as UTF-8, which damaged bytes show by a count of strays.
  function decodeText(charset, bytes) {
    if (charset === 'utf-16le') return { text: utf16Decoder.decode(bytes) };
    if (charset === 'utf-16be') {
      const swapped = bytes.slice();
      for (let at = 0; at + 1 < swapped.length; at += 2) {
        swapped[at] = bytes[at + 1];
        swapped[at + 1] = bytes[at];
      }
      return { text: utf16Decoder.decode(swapped) };
    }
    if (DOUBLE_BYTE.has(charset)) return { text: new TextDecoder(charset).decode(bytes) };
    if (charset && charset !== 'utf-8') return { text: decodeSingleByte(charset, bytes) };
    try { return { text: strictUtf8Decoder.decode(bytes) }; }
    catch { return decodeDamagedUtf8(bytes); }
  }

  // The charset a byte order mark names, or null.
  function markedCharset([first, second, third]) {
    if (first === 0xff && second === 0xfe) return 'utf-16le';
    if (first === 0xfe && second === 0xff) return 'utf-16be';
    return first === 0xef && second === 0xbb && third === 0xbf ? 'utf-8' : null;
  }

  // UTF-16 written without a mark, as cmd /u writes it. Its ASCII characters,
  // line breaks among them, have a zero byte on one side only.
  const UTF16_SAMPLE_BYTES = 4096;
  function unmarkedUtf16(bytes) {
    const pairs = Math.min(bytes.length, UTF16_SAMPLE_BYTES) >> 1;
    if (pairs < 2) return null;
    let even = 0;
    let odd = 0;
    for (let at = 0; at < pairs * 2; at += 2) {
      if (bytes[at] === 0) even += 1;
      if (bytes[at + 1] === 0) odd += 1;
    }
    const zeroSide = (side, other) => side >= 2 && side * 5 >= pairs && other * 10 <= side;
    return zeroSide(odd, even) ? 'utf-16le' : zeroSide(even, odd) ? 'utf-16be' : null;
  }

  // The bytes at the end of a run that belong to a character the next run
  // completes: at most three.
  function heldBytes(charset, bytes) {
    if (DOUBLE_BYTE.has(charset)) return pendingDoubleByte(charset, bytes);
    if (charset && charset !== 'utf-8' && charset !== 'utf-16le' && charset !== 'utf-16be') return new Uint8Array(0);
    if (charset !== 'utf-16le' && charset !== 'utf-16be') return pendingUtf8Suffix(bytes);
    let end = bytes.length - (bytes.length % 2);
    // The first half of a surrogate pair waits for the second.
    if (end >= 2 && (bytes[charset === 'utf-16le' ? end - 1 : end - 2] & 0xfc) === 0xd8) end -= 2;
    return bytes.slice(end);
  }

  function joinBytes(first, second) {
    if (!first.length) return second;
    const joined = new Uint8Array(first.length + second.length);
    joined.set(first);
    joined.set(second, first.length);
    return joined;
  }

  // Build the same bounded byte-to-text index while the exact encoded bytes
  // are being written. The result is usable only when the host proves its
  // reopened session refers to those committed bytes.
  class SavedDocumentIndexBuilder {
    constructor(pageBytes, encoding) {
      if (!Number.isSafeInteger(pageBytes) || pageBytes < 1 || pageBytes > MAX_PAGE_BYTES
          || typeof encoding?.bom !== 'boolean' || !['\n', '\r\n', '\r'].includes(encoding.lineEnding)) {
        throw new TypeError('Invalid saved document index settings');
      }
      this.pageBytes = pageBytes;
      this.encoding = { charset: 'utf-8', bom: encoding.bom, lineEnding: encoding.lineEnding, validUtf8: true,
        mixedLineEndings: false };
      this.buffer = new Uint8Array(pageBytes);
      this.used = 0;
      this.byteLength = 0;
      this.textLength = 0;
      this.totalLines = 0;
      this.pages = [];
      this.linePrefix = [0];
      this.decoder = new TextDecoder('utf-8', { ignoreBOM: true });
      this.seed = new Uint8Array(0);
      this.carryCr = false;
      this.sawCrLf = false;
      this.sawCr = false;
      this.sawLf = false;
      this.firstText = true;
      this.contextProbe = new DocumentContextProbe();
      this.initialBytes = [];
      this.finished = false;
    }

    append(bytes) {
      if (this.finished || !(bytes instanceof Uint8Array)) throw new TypeError('Invalid saved document bytes');
      if (this.initialBytes.length < 3) this.initialBytes.push(...bytes.subarray(0, 3 - this.initialBytes.length));
      let offset = 0;
      while (offset < bytes.length) {
        if (this.used === this.pageBytes) this._emit(false);
        const count = Math.min(this.pageBytes - this.used, bytes.length - offset);
        this.buffer.set(bytes.subarray(offset, offset + count), this.used);
        this.used += count;
        offset += count;
      }
    }

    _emit(final) {
      const bytes = this.buffer.subarray(0, this.used);
      const seedBytes = this.seed;
      const carryCrBefore = this.carryCr;
      let decoded = this.decoder.decode(bytes, { stream: !final });
      if (final) decoded += this.decoder.decode();
      let text = (carryCrBefore ? '\r' : '') + decoded;
      this.carryCr = false;
      let lineEndingProbe = text;
      if (!final && lineEndingProbe.endsWith('\r')) lineEndingProbe = lineEndingProbe.slice(0, -1);
      if (lineEndingProbe.includes('\r')) {
        const withoutCrLf = lineEndingProbe.replace(/\r\n/g, '');
        if (withoutCrLf.length !== lineEndingProbe.length) this.sawCrLf = true;
        if (withoutCrLf.includes('\r')) this.sawCr = true;
        if (withoutCrLf.includes('\n')) this.sawLf = true;
      } else if (lineEndingProbe.includes('\n')) this.sawLf = true;
      if (this.firstText && text.length) {
        this.firstText = false;
        text = text.replace(/^\uFEFF/, '');
      }
      if (!final && text.endsWith('\r')) {
        this.carryCr = true;
        text = text.slice(0, -1);
      }
      text = text.replace(/\r\n?/g, '\n');
      this.contextProbe.append(text);
      const lines = indexLineStarts(text);
      this.pages.push({ byteStart: this.byteLength, byteLength: bytes.length,
        textStart: this.textLength, textLength: text.length, lineStart: this.totalLines,
        lineCount: lines.count, lineCheckpoints: lines.checkpoints, seedBytes,
        carryCrBefore, carryCrAfter: this.carryCr, final });
      this.byteLength += bytes.length;
      this.textLength += text.length;
      this.totalLines += lines.count;
      if (![this.byteLength, this.textLength, this.totalLines].every(Number.isSafeInteger)) {
        throw new RangeError('Saved document index exceeds exact integer offsets');
      }
      this.linePrefix.push(this.totalLines);
      this.seed = pendingUtf8Suffix(bytes, seedBytes);
      this.used = 0;
    }

    // Adds pages copied byte for byte from the open file's index. The bytes
    // before must end cleanly (no carried CR or partial character); the
    // copied run starts and ends the same way (_iterateSaveRecipe). Their
    // text is not probed: needsContext is the store's knowledge of it.
    appendCopiedPages(pages, lineEnding, needsContext) {
      if (this.finished || !Array.isArray(pages) || !pages.length) throw new TypeError('Invalid copied pages');
      if (this.used) this._emit(false);
      if (this.carryCr || this.seed.length || pages[0].carryCrBefore || pages[0].seedBytes.length
          || pages.at(-1).carryCrAfter) throw new Error('Copied pages do not start or end cleanly');
      if (this.initialBytes.length < 3) this.initialBytes = [0, 0, 0];
      this.firstText = false;
      for (const page of pages) {
        this.pages.push({ ...page, byteStart: this.byteLength, textStart: this.textLength, lineStart: this.totalLines,
          final: false });
        this.byteLength += page.byteLength;
        this.textLength += page.textLength;
        this.totalLines += page.lineCount;
        if (page.lineCount) {
          if (lineEnding === '\r\n') this.sawCrLf = true;
          else if (lineEnding === '\r') this.sawCr = true;
          else this.sawLf = true;
        }
        if (![this.byteLength, this.textLength, this.totalLines].every(Number.isSafeInteger)) {
          throw new RangeError('Saved document index exceeds exact integer offsets');
        }
        this.linePrefix.push(this.totalLines);
      }
      if (needsContext) this.contextProbe.needsDocumentContext = true;
    }

    finish() {
      if (this.finished) throw new Error('Saved document index is already finished');
      this.finished = true;
      if (this.used) this._emit(true);
      else if (this.pages.length) this.pages[this.pages.length - 1] = { ...this.pages.at(-1), final: true };
      this.buffer = null;
      this.encoding.bom = this.initialBytes.length === 3 && this.initialBytes[0] === 0xef
        && this.initialBytes[1] === 0xbb && this.initialBytes[2] === 0xbf;
      this.encoding.lineEnding = this.sawCrLf ? '\r\n' : this.sawCr ? '\r' : '\n';
      this.encoding.mixedLineEndings = (this.sawCrLf && (this.sawCr || this.sawLf)) || (this.sawCr && this.sawLf);
      return { byteLength: this.byteLength, totalTextLength: this.textLength, totalLines: this.totalLines,
        pages: this.pages, linePrefix: this.linePrefix, encoding: this.encoding,
        needsDocumentContext: this.contextProbe.needsDocumentContext };
    }
  }

  function makeNode(piece, left, right, priority) {
    if (!piece) return null;
    return {
      piece,
      left: left || null,
      right: right || null,
      priority,
      length: (left?.length || 0) + piece.length + (right?.length || 0),
      newlines: (left?.newlines || 0) + piece.newlines + (right?.newlines || 0),
    };
  }

  function nodeWith(node, left = node.left, right = node.right) {
    return makeNode(node.piece, left, right, node.priority);
  }

  function merge(left, right) {
    if (!left) return right;
    if (!right) return left;
    if (left.priority <= right.priority) return nodeWith(left, left.left, merge(left.right, right));
    return nodeWith(right, merge(left, right.left), right.right);
  }

  class InsertTextBuffer {
    constructor() {
      this.currentSlab = null;
      this.length = 0;
      this.disposed = false;
    }

    dispose() {
      this.disposed = true;
      this.currentSlab = null;
      this.length = 0;
    }

    async prepare(text, signal) {
      if (this.disposed) throw new DOMException('The document store is disposed', 'AbortError');
      const oldCurrentSlab = this.currentSlab;
      const oldCurrentUsed = oldCurrentSlab?.used || 0;
      const oldCurrentNewlines = oldCurrentSlab?.newlines || 0;
      const oldLength = this.length;
      const pieces = [];
      const restore = () => {
        if (this.disposed) {
          this.currentSlab = null;
          this.length = 0;
          return;
        }
        this.currentSlab = oldCurrentSlab;
        if (oldCurrentSlab) {
          oldCurrentSlab.used = oldCurrentUsed;
          oldCurrentSlab.newlines = oldCurrentNewlines;
        }
        this.length = oldLength;
      };
      try {
        if (!Number.isSafeInteger(oldLength + text.length)) throw new RangeError('Inserted text is too large');
        let copied = 0;
        let allocatedSlabs = 0;
        while (copied < text.length) {
          if (this.disposed) throw new DOMException('The document store is disposed', 'AbortError');
          throwIfAborted(signal);
          let slab = this.currentSlab;
          if (!slab || slab.used === INSERT_SLAB_CHARS) {
            slab = { data: new Uint16Array(INSERT_SLAB_CHARS), used: 0, newlines: 0 };
            this.currentSlab = slab;
            allocatedSlabs += 1;
            if (allocatedSlabs % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
          }
          const start = slab.used;
          const length = Math.min(text.length - copied, INSERT_SLAB_CHARS - start);
          let newlines = 0;
          for (let index = 0; index < length; index += 1) {
            if (index % 16_384 === 0) {
              if (this.disposed) throw new DOMException('The document store is disposed', 'AbortError');
              throwIfAborted(signal);
            }
            const code = text.charCodeAt(copied + index);
            slab.data[start + index] = code;
            if (code === 10) newlines += 1;
            if (copied + index > 0 && (copied + index) % (256 * 1024) === 0) {
              await new Promise((resolve) => setTimeout(resolve, 0));
              if (this.disposed) throw new DOMException('The document store is disposed', 'AbortError');
              throwIfAborted(signal);
            }
          }
          slab.used += length;
          slab.newlines += newlines;
          this.length += length;
          pieces.push({ kind: 'inserted', buffer: slab, start, length, newlines });
          copied += length;
        }
        let committed = false;
        return {
          pieces,
          commit: () => {
            if (committed) return;
            committed = true;
          },
          rollback: () => {
            if (committed) return;
            restore();
            committed = true;
          },
        };
      } catch (error) {
        restore();
        throw error;
      }
    }

    read(slab, start, end) {
      if (!slab || start < 0 || end < start || end > slab.used) throw new RangeError('Inserted text range is invalid');
      const parts = [];
      for (let offset = start; offset < end;) {
        const count = Math.min(end - offset, INSERT_SLAB_CHARS - (offset % INSERT_SLAB_CHARS));
        for (let base = offset; base < offset + count; base += 8192) {
          const view = slab.data.subarray(base, Math.min(offset + count, base + 8192));
          parts.push(String.fromCharCode(...view));
        }
        offset += count;
      }
      return parts.join('');
    }

    countNewlines(slab, start, end) {
      if (!slab || start < 0 || end < start || end > slab.used) throw new RangeError('Inserted text range is invalid');
      if (start === end) return 0;
      let count = 0;
      for (let offset = start; offset < end; offset += 1) {
        if (slab.data[offset] === 10) count += 1;
      }
      return count;
    }

    findNthNewline(slab, start, length, ordinal) {
      if (!slab || start < 0 || length < 0 || start + length > slab.used) throw new RangeError('Inserted text range is invalid');
      const end = start + length;
      for (let offset = start; offset < end; offset += 1) {
        if (slab.data[offset] !== 10) continue;
        if (ordinal === 0) return offset - start;
        ordinal -= 1;
      }
      return -1;
    }
  }

  function popMaximum(root) {
    if (!root.right) return [root.left, root.piece];
    const [right, piece] = popMaximum(root.right);
    return [nodeWith(root, root.left, right), piece];
  }

  function popMinimum(root) {
    if (!root.left) return [root.right, root.piece];
    const [left, piece] = popMinimum(root.left);
    return [nodeWith(root, left, root.right), piece];
  }

  // What indexing carries from one page of bytes to the next.
  function createPageIndexer() {
    return {
      contextProbe: new DocumentContextProbe(),
      initial: [],
      seed: new Uint8Array(0),
      // Unknown while the file is all ASCII, which UTF-8 and Windows-1252 read
      // alike.
      charset: null,
      // What a file that is not UTF-8 is read as, and what puts a misread
      // tree listing back.
      fallback: 'windows-1252',
      repair: null,
      forced: false,
      strayBytes: false,
      carryCr: false,
      firstText: true,
      sawCrLf: false,
      sawCr: false,
      sawLf: false,
    };
  }

  function indexedEncoding({ initial, charset, forced, repair, strayBytes, sawCrLf, sawCr, sawLf }) {
    return {
      charset: charset || 'utf-8',
      bom: markedCharset(initial) !== null,
      lineEnding: sawCrLf ? '\r\n' : sawCr ? '\r' : '\n',
      validUtf8: !strayBytes && !repair && (charset || 'utf-8') === 'utf-8',
      // Named only when the reader of the file chose the set, or when text
      // misread before it was saved has been put back.
      ...(forced ? { chosen: true } : {}),
      ...(repair ? { repaired: true } : {}),
      mixedLineEndings: (sawCrLf && (sawCr || sawLf)) || (sawCr && sawLf),
    };
  }

  class OpenDocumentStore {
    constructor(session, options = {}) {
      if (!session || !Number.isSafeInteger(session.byteLength) || session.byteLength < 0
          || !Number.isSafeInteger(session.chunkBytes) || session.chunkBytes < 1
          || session.chunkBytes > MAX_PAGE_BYTES
          || typeof session.readRange !== 'function') {
        if (typeof session?.closeSession === 'function') void Promise.resolve().then(() => session.closeSession()).catch(() => {});
        throw new TypeError('A valid byte session with readRange is required');
      }
      this.byteLength = session.byteLength;
      this.chunkBytes = session.chunkBytes;
      this.readRange = session.readRange;
      this.closeSession = session.closeSession;
      // Each read is a buffer nothing else uses, so the store may free it.
      this.ownedReads = session.ownedReads === true;
      // The host's name for the open file, when the host can copy ranges of
      // it into a save (copySaveRange).
      this.hostSessionId = typeof session.hostSessionId === 'string' && session.hostSessionId ? session.hostSessionId : null;
      this.setDocumentEncoding = session.setDocumentEncoding;
      this.contentHashAlgorithm = session.contentHashAlgorithm;
      this._contractError = this.contentHashAlgorithm && this.contentHashAlgorithm !== 'sha256-chain-v1'
        ? new TypeError('The file session uses an unsupported content hash')
        : this.contentHashAlgorithm === 'sha256-chain-v1' && this.chunkBytes !== 256 * 1024
          ? new TypeError('The file session uses an unsupported content hash chunk size')
          : this.contentHashAlgorithm && typeof this.setDocumentEncoding !== 'function'
            ? new TypeError('The file session cannot verify its content hash') : null;
      this.onPage = options.onPage;
      this.onProgress = options.onProgress;
      // The PC's own two sets, and a set chosen for this file.
      this.codePages = { ansi: CODE_PAGES[options.codePages?.ansi] || 'windows-1252',
        oem: CODE_PAGES[options.codePages?.oem] || 'cp437' };
      this.forcedCharset = CHARSETS.includes(options.charset) ? options.charset : null;
      this._repair = null;
      this.cacheLimitBytes = Math.max(0, Number.isSafeInteger(options.cacheBytes) ? options.cacheBytes : DEFAULT_CACHE_BYTES);
      this.maxMaterializedChars = Math.max(1, Math.min(MAX_READ_LIMIT, Number.isSafeInteger(options.maxMaterializedChars)
        ? options.maxMaterializedChars : DEFAULT_READ_LIMIT));
      this.maxRetainedRevisions = Math.max(2, Number.isSafeInteger(options.maxRetainedRevisions)
        ? options.maxRetainedRevisions : 10_100);
      this.pageBytes = Math.max(1, Math.min(MAX_PAGE_BYTES, Number.isSafeInteger(options.pageBytes)
        ? options.pageBytes : Math.max(DEFAULT_PAGE_BYTES, this.chunkBytes)));
      // Native hash verification chains each host range in order. Keep the
      // index reads aligned with those ranges whenever the host advertises it.
      if (this.contentHashAlgorithm) this.pageBytes = this.chunkBytes;
      this.pages = [];
      this.linePrefix = [0];
      this.pageCache = new Map();
      this.cacheBytes = 0;
      this.totalTextLength = 0;
      this.totalLines = 0;
      this.needsDocumentContext = false;
      this.revision = 0;
      this._revisionSequence = 0;
      this.roots = new Map();
      this.pinnedRevisions = new Map();
      this.addText = options.insertTextBuffer || new InsertTextBuffer();
      for (const method of ['prepare', 'read', 'countNewlines', 'findNthNewline', 'dispose']) {
        if (typeof this.addText[method] !== 'function') throw new TypeError('Invalid inserted-text storage');
      }
      this._editQueue = Promise.resolve();
      this._rangeReadQueue = Promise.resolve();
      this._priority = 0x6d2b79f5;
      this._abort = new AbortController();
      this._disposed = false;
      this._closed = false;
      this._closePromise = null;
      this._state = 'indexing';
      this._encoding = {
        charset: 'utf-8',
        bom: false,
        lineEnding: '\n',
        validUtf8: true,
        mixedLineEndings: false,
      };
      // A hashed session takes a saved index only with the hash of the file
      // it describes, which the host computed when it committed the save.
      this._savedContentHash = typeof options.savedContentHash === 'string'
        && /^[\da-f]{64}$/.test(options.savedContentHash) ? options.savedContentHash : null;
      // The base file's SHA-256 chain hash (hex) once known, which identifies
      // it to the edit journal.
      this.contentHash = null;
      if (options.savedIndex && this._savedContentHash) this.contentHash = this._savedContentHash;
      this.ready = options.savedIndex && (!this.contentHashAlgorithm || this._savedContentHash)
        ? this._initializeSavedIndex(options.savedIndex)
        : session.residentBytes instanceof Uint8Array && session.residentBytes.length === this.byteLength
          && !this.contentHashAlgorithm && !this.onPage
          ? this._initializeResident(session.residentBytes) : this._initialize();
    }

    get state() { return this._state; }
    get length() {
      if (this._state !== 'ready') throw new Error('The document index is not ready');
      return this.roots.get(this.revision)?.length || 0;
    }
    get encoding() { return { ...this._encoding }; }
    get canEdit() { return this._state === 'ready'; }
    // A file that is not valid UTF-8 (UTF-16 and Windows-1252 included), or
    // that mixes line endings, is edited like any other, but its own bytes
    // cannot be reproduced: Save As writes a UTF-8 copy with one line ending,
    // the file's own unless it mixes them.
    get savesInPlace() { return this._encoding.validUtf8 && !this._encoding.mixedLineEndings; }
    get cachedPageBytes() { return this.cacheBytes; }
    get pageCount() { return this.pages.length; }
    get nextRevision() {
      const next = this._revisionSequence + 1;
      if (!Number.isSafeInteger(next)) throw new RangeError('Document revisions cannot be represented exactly');
      return next;
    }

    lengthAtRevision(revision = this.revision) {
      return this._root(revision)?.length || 0;
    }

    retainRevision(revision = this.revision) {
      this._root(revision);
      this.pinnedRevisions.set(revision, (this.pinnedRevisions.get(revision) || 0) + 1);
      let released = false;
      return () => {
        if (released) return false;
        released = true;
        const count = this.pinnedRevisions.get(revision) || 0;
        if (count <= 1) {
          this.pinnedRevisions.delete(revision);
          this._trimRevisions();
        } else this.pinnedRevisions.set(revision, count - 1);
        return true;
      };
    }
    get byteProgress() { return this._indexedBytes; }

    checkoutRevision(revision) {
      const operation = this._editQueue.then(() => this._checkoutRevision(revision));
      this._editQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    async _checkoutRevision(revision) {
      await this.ready;
      this._assertReady();
      if (!Number.isSafeInteger(revision) || revision < 0 || !this.roots.has(revision)) {
        throw new RangeError('The requested document revision is no longer available');
      }
      // The move is journaled before it is published.
      if (this.revision !== revision) await this._journal(() => ({ r: revision, c: 1 }));
      this.revision = revision;
      const root = this.roots.get(revision);
      return { revision, length: root?.length || 0 };
    }

    // Records a published revision in the inserted-text storage's journal
    // before the edit resolves, when the storage keeps one. A journal that
    // fails stops recording; the edit itself stands.
    async _journal(makeRecord) {
      if (this._journalFailed || typeof this.addText.appendJournal !== 'function') return;
      try { await this.addText.appendJournal(makeRecord()); }
      catch { this._journalFailed = true; }
    }

    _journalPieces(prepared) {
      const pieces = [];
      for (const piece of prepared?.pieces || []) {
        pieces.push([this.addText.getSlabId(piece.buffer), piece.length, piece.newlines]);
      }
      return pieces;
    }

    // Applies a journal from an earlier session of this file (records from
    // the inserted-text storage it adopted) to the freshly opened revision 0.
    // Revision numbers continue from the journal. Fails without changing
    // anything when a record does not fit.
    replayJournal(records) {
      const operation = this._editQueue.then(() => this._replayJournal(records));
      this._editQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    async _replayJournal(records) {
      await this.ready;
      this._assertReady();
      if (!Array.isArray(records) || this.revision !== 0 || this._revisionSequence !== 0 || this.roots.size !== 1) {
        throw new Error('A journal can be replayed only onto a freshly opened document');
      }
      const invalid = () => new Error('The recovery journal does not match this file');
      const slabs = new Set();
      for (const record of records) {
        if (record?.c === 1) continue;
        for (const edit of Array.isArray(record?.e) ? record.e : []) {
          for (const piece of Array.isArray(edit?.[2]) ? edit[2] : []) slabs.add(piece?.[0]);
        }
      }
      if (typeof this.addText.hasSlabs === 'function' && !(await this.addText.hasSlabs(slabs))) throw invalid();
      const roots = new Map([[0, this.roots.get(0)]]);
      let current = 0;
      let highest = 0;
      let needsContext = false;
      for (const record of records) {
        this._assertReady();
        if (!record || !Number.isSafeInteger(record.r) || record.r < 0) throw invalid();
        if (record.c === 1) {
          if (!roots.has(record.r)) throw invalid();
          current = record.r;
          continue;
        }
        if (!roots.has(record.b) || roots.has(record.r) || !Array.isArray(record.e) || !record.e.length) throw invalid();
        let root = roots.get(record.b);
        let previousEnd = -1;
        for (const edit of record.e) {
          if (!Array.isArray(edit) || !Number.isSafeInteger(edit[0]) || !Number.isSafeInteger(edit[1])
              || edit[0] < previousEnd || edit[0] > edit[1] || edit[1] > (root?.length || 0) || !Array.isArray(edit[2])) {
            throw invalid();
          }
          previousEnd = edit[1];
        }
        for (let index = record.e.length - 1; index >= 0; index -= 1) {
          const [start, end, pieces] = record.e[index];
          const [before, tail] = await this._split(root, start);
          const [, after] = await this._split(tail, end - start);
          let inserted = null;
          for (const piece of pieces) {
            const [id, length, newlines] = Array.isArray(piece) ? piece : [];
            if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(length) || length < 1
                || !Number.isSafeInteger(newlines) || newlines < 0 || newlines > length) throw invalid();
            inserted = merge(inserted, makeNode({ kind: 'inserted', buffer: { id, length }, start: 0, length, newlines },
              null, null, this._nextPriority()));
          }
          root = this._concatRoots(this._concatRoots(before, inserted), after);
        }
        if ((root?.length || 0) !== record.l) throw invalid();
        roots.set(record.r, root);
        current = record.r;
        highest = Math.max(highest, record.r);
        if (record.x) needsContext = true;
      }
      this._assertReady();
      const root = roots.get(current);
      this.roots.clear();
      this.roots.set(current, root);
      this.revision = current;
      this._revisionSequence = Math.max(highest, current);
      if (needsContext) this.needsDocumentContext = true;
      return { revision: current, length: root?.length || 0 };
    }

    releaseRevision(revision) {
      if (!Number.isSafeInteger(revision) || revision < 0 || revision === this.revision
          || this.pinnedRevisions.has(revision)) return false;
      return this.roots.delete(revision);
    }

    static open(session, options) { return new OpenDocumentStore(session, options); }

    async _closeSession() {
      if (!this._closePromise) {
        this._closed = true;
        this._closePromise = (async () => {
          try { await this.closeSession?.(); } catch {}
        })();
      }
      await this._closePromise;
    }

    // Gives up the file without closing it, for a store that reads it again.
    releaseSession() { this.closeSession = null; }

    async dispose() {
      if (this._disposed) {
        await this._closeSession();
        return;
      }
      this._disposed = true;
      this._state = 'disposed';
      this._abort.abort();
      this.pageCache.clear();
      this.cacheBytes = 0;
      this.pages.length = 0;
      this.linePrefix.length = 0;
      this.roots.clear();
      this.pinnedRevisions.clear();
      try { await this.addText.dispose(); }
      finally { await this._closeSession(); }
    }

    _throwIfAborted() {
      if (this._disposed || this._abort.signal.aborted) throw new DOMException('The document read was cancelled', 'AbortError');
    }

    _readHostRange(offset, signal) {
      // Native hosts allow only one active read per file session. All store
      // consumers share this queue, including indexing, Find and Reader
      // restoration, so independent operations cannot collide at the host.
      const operation = this._rangeReadQueue.then(() => {
        this._throwIfAborted();
        throwIfAborted(signal);
        return this.readRange(offset);
      });
      this._rangeReadQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    async _readBytes(start, length, onProgress = null, signal = null) {
      const end = start + length;
      const parts = [];
      const reads = [];
      let offset = start;
      let total = 0;
      while (offset < end) {
        this._throwIfAborted();
        throwIfAborted(signal);
        const bytes = await this._readHostRange(offset, signal);
        this._throwIfAborted();
        throwIfAborted(signal);
        if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > this.chunkBytes
            || bytes.length > this.byteLength - offset) {
          throw new Error('The file session returned an invalid byte range');
        }
        if (this.contentHashAlgorithm && bytes.length !== Math.min(this.chunkBytes, this.byteLength - offset)) {
          throw new Error('The file changed while it was being read');
        }
        const consumed = Math.min(bytes.length, end - offset);
        parts.push(bytes.subarray(0, consumed));
        reads.push(bytes);
        total += consumed;
        offset += consumed;
        onProgress?.(offset);
      }
      if (parts.length === 1) return parts[0];
      const result = new Uint8Array(total);
      let cursor = 0;
      for (const part of parts) { result.set(part, cursor); cursor += part.length; }
      for (const bytes of reads) this._freeRead(bytes);
      return result;
    }

    // Frees bytes read from the file now rather than at the next garbage
    // collection: opening 1 GB left up to 370 MiB of them behind.
    _freeRead(bytes) {
      if (this.ownedReads && typeof bytes.buffer.transfer === 'function'
          && bytes.byteLength === bytes.buffer.byteLength) bytes.buffer.transfer(0);
    }

    async _readPageBytes(page, signal) {
      return this._readBytes(page.byteStart, page.byteLength, null, signal);
    }

    _nextPriority() {
      // xorshift32 gives the implicit treap balanced priorities without
      // allocating/rebalancing a separate index for every edit.
      let value = this._priority;
      value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
      this._priority = value >>> 0;
      return this._priority;
    }

    async _initializeSavedIndex(index) {
      try {
        if (!index || index.byteLength !== this.byteLength || !Array.isArray(index.pages)
            || !Array.isArray(index.linePrefix) || index.linePrefix.length !== index.pages.length + 1
            || index.linePrefix[0] !== 0 || !Number.isSafeInteger(index.totalTextLength)
            || !Number.isSafeInteger(index.totalLines) || typeof index.needsDocumentContext !== 'boolean'
            || typeof index.encoding?.bom !== 'boolean' || index.encoding.validUtf8 !== true
            || typeof index.encoding.mixedLineEndings !== 'boolean'
            || !['\n', '\r\n', '\r'].includes(index.encoding.lineEnding)) throw new Error('Invalid saved index');
        let bytes = 0, text = 0, lines = 0;
        for (let position = 0; position < index.pages.length; position += 1) {
          const page = index.pages[position];
          if (!page || page.byteStart !== bytes || page.textStart !== text || page.lineStart !== lines
              || !Number.isSafeInteger(page.byteLength) || page.byteLength < 1 || page.byteLength > MAX_PAGE_BYTES
              || !Number.isSafeInteger(page.textLength) || page.textLength < 0
              || !Number.isSafeInteger(page.lineCount) || page.lineCount < 0
              || !(page.lineCheckpoints instanceof Uint32Array) || !(page.seedBytes instanceof Uint8Array)
              || page.seedBytes.length > 3 || typeof page.carryCrBefore !== 'boolean'
              || typeof page.carryCrAfter !== 'boolean' || page.final !== (position === index.pages.length - 1)
              || page.carryCrBefore !== (position > 0 && index.pages[position - 1].carryCrAfter)
              || (page.final && page.carryCrAfter) || (position === 0 && page.seedBytes.length !== 0)
              || page.lineCheckpoints.length !== Math.floor(page.lineCount / LINE_CHECKPOINT_INTERVAL)) {
            throw new Error('Invalid saved index page');
          }
          let checkpoint = 0;
          for (const next of page.lineCheckpoints) {
            if (next <= checkpoint || next > page.textLength) throw new Error('Invalid saved line checkpoint');
            checkpoint = next;
          }
          bytes += page.byteLength;
          text += page.textLength;
          lines += page.lineCount;
          if (![bytes, text, lines].every(Number.isSafeInteger) || index.linePrefix[position + 1] !== lines) {
            throw new Error('Invalid saved index totals');
          }
        }
        if (bytes !== this.byteLength || text !== index.totalTextLength || lines !== index.totalLines) {
          throw new Error('Saved index length mismatch');
        }
        this._throwIfAborted();
        if (this.contentHashAlgorithm && typeof this.setDocumentEncoding === 'function') {
          const accepted = await this.setDocumentEncoding({ ...index.encoding, contentHash: this._savedContentHash });
          if (accepted === false) throw new Error('The saved file could not be confirmed');
        }
        this.pages = index.pages;
        this.linePrefix = index.linePrefix;
        this.totalTextLength = text;
        this.totalLines = lines;
        this.needsDocumentContext = index.needsDocumentContext;
        this._encoding = { ...index.encoding };
        const original = text ? { kind: 'original', start: 0, length: text, newlines: lines } : null;
        this.roots.set(0, original ? makeNode(original, null, null, this._nextPriority()) : null);
        this._indexedBytes = this.byteLength;
        this._state = 'ready';
        this.onProgress?.({ loadedBytes: this.byteLength, totalBytes: this.byteLength });
        return this;
      } catch (error) {
        if (this._disposed || error?.name === 'AbortError') throw error;
        // Invalid or unavailable metadata never prevents reopening the file.
        this.pages = [];
        this.linePrefix = [0];
        this.totalTextLength = 0;
        this.totalLines = 0;
        this.needsDocumentContext = false;
        this.roots.clear();
        this._state = 'indexing';
        return this._initialize();
      }
    }

    // Adds the next run of file bytes to the page index. Host files and
    // in-memory text are indexed by the same step.
    _indexPage(indexer, bytes, isLast) {
      const byteStart = this._indexedBytes;
      if (indexer.initial.length < 3) indexer.initial.push(...bytes.subarray(0, 3 - indexer.initial.length));
      indexer.charset ??= markedCharset(indexer.initial);
      const seedBytes = indexer.seed;
      const input = joinBytes(seedBytes, bytes);
      if (byteStart === 0) {
        if (this.forcedCharset) {
          indexer.charset = this.forcedCharset;
          indexer.forced = true;
        }
        const start = String.fromCharCode(...bytes.subarray(0, 4096));
        indexer.fallback = this.codePages[DIR_LISTING.test(start) ? 'oem' : 'ansi'];
        // Without a mark, the first page may still show UTF-16.
        if (this.byteLength % 2 === 0) indexer.charset ??= unmarkedUtf16(bytes);
      }
      // A first byte that may begin a UTF-16 mark waits for the second.
      const awaitsMark = !indexer.charset && indexer.initial.length === 1 && indexer.initial[0] >= 0xfe;
      let held = isLast ? new Uint8Array(0) : awaitsMark ? input.slice() : heldBytes(indexer.charset, input);
      let complete = input.subarray(0, input.length - held.length);
      let { text: decoded, sequences = 0, strays = 0 } = decodeText(indexer.charset, complete);
      // The first bytes that are not ASCII decide between UTF-8 and the PC's
      // own set. All text before them reads the same in both.
      if (!indexer.charset && (strays || decoded.length !== complete.length)) {
        indexer.charset = strays && strays >= sequences ? indexer.fallback : 'utf-8';
        if (indexer.charset !== 'utf-8') {
          held = isLast ? new Uint8Array(0) : heldBytes(indexer.charset, input);
          complete = input.subarray(0, input.length - held.length);
          decoded = decodeText(indexer.charset, complete).text;
        }
      }
      if (strays) indexer.strayBytes = true;
      if (byteStart === 0 && !indexer.forced) indexer.repair = misreadTree(decoded.replace(/^\uFEFF/, ''), this.codePages);
      this._repair = indexer.repair;
      if (indexer.repair) decoded = putBack(decoded, indexer.repair);
      indexer.seed = held;
      let pageText = (indexer.carryCr ? '\r' : '') + decoded;
      indexer.carryCr = false;
      let lineEndingProbe = pageText;
      if (!isLast && lineEndingProbe.endsWith('\r')) lineEndingProbe = lineEndingProbe.slice(0, -1);
      if (lineEndingProbe.includes('\r')) {
        const withoutCrLf = lineEndingProbe.replace(/\r\n/g, '');
        if (withoutCrLf.length !== lineEndingProbe.length) indexer.sawCrLf = true;
        if (withoutCrLf.includes('\r')) indexer.sawCr = true;
        if (withoutCrLf.includes('\n')) indexer.sawLf = true;
      } else if (lineEndingProbe.includes('\n')) {
        indexer.sawLf = true;
      }
      if (indexer.firstText && pageText.length) {
        indexer.firstText = false;
        pageText = pageText.replace(/^\uFEFF/, '');
      }
      if (!isLast && pageText.endsWith('\r')) {
        indexer.carryCr = true;
        pageText = pageText.slice(0, -1);
      }
      pageText = pageText.replace(/\r\n?/g, '\n');
      this.needsDocumentContext = indexer.contextProbe.append(pageText);
      const lineIndex = indexLineStarts(pageText);
      const page = {
        byteStart,
        byteLength: bytes.length,
        textStart: this.totalTextLength,
        textLength: pageText.length,
        lineStart: this.totalLines,
        lineCount: lineIndex.count,
        lineCheckpoints: lineIndex.checkpoints,
        seedBytes,
        carryCrBefore: byteStart > 0 && this.pages.at(-1)?.carryCrAfter === true,
        final: isLast,
      };
      page.carryCrAfter = indexer.carryCr;
      this.pages.push(page);
      this.totalTextLength += page.textLength;
      this.totalLines += page.lineCount;
      this.linePrefix.push(this.totalLines);
      this._cachePage(this.pages.length - 1, pageText);
      this._indexedBytes += bytes.length;
      return { page, pageText };
    }

    _publishIndex() {
      const original = this.totalTextLength
        ? { kind: 'original', start: 0, length: this.totalTextLength, newlines: this.totalLines }
        : null;
      this.roots.set(0, original ? makeNode(original, null, null, this._nextPriority()) : null);
      this.revision = 0;
      this._state = 'ready';
    }

    // An in-memory session hands over its bytes, so the document is ready as
    // soon as it is created: a new file has nothing to wait for.
    _initializeResident(bytes) {
      const indexer = createPageIndexer();
      this._indexedBytes = 0;
      while (this._indexedBytes < this.byteLength) {
        const start = this._indexedBytes;
        const end = Math.min(this.byteLength, start + this.pageBytes);
        this._indexPage(indexer, bytes.subarray(start, end), end === this.byteLength);
      }
      this._encoding = indexedEncoding(indexer);
      this._publishIndex();
      return Promise.resolve(this);
    }

    async _initialize() {
      try {
        if (this._contractError) throw this._contractError;
        const indexer = createPageIndexer();
        let contentHash = this.contentHashAlgorithm ? new Uint8Array(32) : null;
        const crypto = globalThis.crypto?.subtle;
        if (contentHash && typeof crypto?.digest !== 'function') {
          throw new Error('This environment cannot verify the file contents');
        }
        const hashInput = contentHash ? new Uint8Array(contentHash.length + this.pageBytes) : null;
        this._indexedBytes = 0;
        let lastProgressAt = 0;
        let lastProgressBytes = 0;
        const reportProgress = (loadedBytes, force = false) => {
          if (loadedBytes === lastProgressBytes) return;
          const now = Date.now();
          if (!force && loadedBytes < this.byteLength && now - lastProgressAt < 80) return;
          this.onProgress?.({ loadedBytes, totalBytes: this.byteLength });
          lastProgressAt = now;
          lastProgressBytes = loadedBytes;
        };

        while (this._indexedBytes < this.byteLength) {
          this._throwIfAborted();
          const byteStart = this._indexedBytes;
          const byteCount = Math.min(this.pageBytes, this.byteLength - byteStart);
          const bytes = await this._readBytes(byteStart, byteCount, (loadedBytes) => reportProgress(loadedBytes));
          const isLast = byteStart + bytes.length === this.byteLength;
          if (contentHash) {
            hashInput.set(contentHash);
            hashInput.set(bytes, contentHash.length);
            contentHash = new Uint8Array(await crypto.digest('SHA-256',
              hashInput.subarray(0, contentHash.length + bytes.length)));
          }
          const byteEnd = byteStart + bytes.length;
          const { page, pageText } = this._indexPage(indexer, bytes, isLast);
          this._freeRead(bytes);
          reportProgress(this._indexedBytes, isLast);
          const pageConsumer = this.onPage?.({
            text: pageText,
            textStart: page.textStart,
            textEnd: page.textStart + page.textLength,
            byteStart,
            byteEnd,
            progress: this.byteLength ? this._indexedBytes / this.byteLength : 1,
          });
          if (pageConsumer && typeof pageConsumer.then === 'function') await pageConsumer;
        }
        if (contentHash && this.byteLength === 0) {
          contentHash = new Uint8Array(await crypto.digest('SHA-256', contentHash));
        }
        this._encoding = indexedEncoding(indexer);
        if (this.byteLength === 0) this.onProgress?.({ loadedBytes: 0, totalBytes: 0 });
        if (typeof this.setDocumentEncoding === 'function') {
          const contentHashHex = contentHash
            ? [...contentHash].map((byte) => byte.toString(16).padStart(2, '0')).join('')
            : undefined;
          const accepted = await this.setDocumentEncoding({
            ...this._encoding,
            ...(contentHashHex ? { contentHash: contentHashHex } : {}),
          });
          if (accepted === false) throw new Error('The file changed while it was being read');
        }
        if (contentHash) {
          this.contentHash = [...contentHash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        }
        this._publishIndex();
        return this;
      } catch (error) {
        if (this._disposed || error?.name === 'AbortError') {
          this._state = 'disposed';
        } else {
          this._state = 'failed';
          this.pageCache.clear();
          this.cacheBytes = 0;
          this.pages.length = 0;
          this.linePrefix.length = 0;
          this.roots.clear();
          try { await this.addText.dispose(); } catch { /* Preserve the indexing failure. */ }
        }
        await this._closeSession();
        throw error;
      }
    }

    _cachePage(index, text) {
      const bytes = text.length * 2;
      if (!this.cacheLimitBytes || bytes > this.cacheLimitBytes) return;
      try {
        const previous = this.pageCache.get(index);
        if (previous) this.cacheBytes -= previous.bytes;
        this.pageCache.delete(index);
        this.pageCache.set(index, { text, bytes });
        this.cacheBytes += bytes;
        while (this.cacheBytes > this.cacheLimitBytes && this.pageCache.size) {
          const oldest = this.pageCache.keys().next().value;
          const removed = this.pageCache.get(oldest);
          this.pageCache.delete(oldest);
          this.cacheBytes -= removed.bytes;
        }
      } catch {
        // Decoded pages are rebuildable. If retaining one fails under memory
        // pressure, discard the cache and use the page currently in hand.
        this.pageCache.clear();
        this.cacheBytes = 0;
      }
    }

    _touchCachedPage(index, cached) {
      try {
        this.pageCache.delete(index);
        this.pageCache.set(index, cached);
      } catch {
        this.pageCache.clear();
        this.cacheBytes = 0;
      }
    }

    async _loadPage(index, signal) {
      this._throwIfAborted();
      throwIfAborted(signal);
      const cached = this.pageCache.get(index);
      if (cached) {
        this._touchCachedPage(index, cached);
        return cached.text;
      }
      const page = this.pages[index];
      if (!page) return '';
      const bytes = await this._readPageBytes(page, signal);
      this._throwIfAborted();
      throwIfAborted(signal);
      // The next page's seed is what this one held back.
      const held = page.final ? 0 : this.pages[index + 1]?.seedBytes.length || 0;
      const input = joinBytes(page.seedBytes, bytes);
      const { charset, bom } = this._encoding;
      let decoded = decodeText(charset, input.subarray(0, input.length - held)).text;
      if (this._repair) decoded = putBack(decoded, this._repair);
      this._freeRead(bytes);
      let text = (page.carryCrBefore ? '\r' : '') + decoded;
      const markLength = charset === 'utf-16le' || charset === 'utf-16be' ? 2 : 3;
      if (bom && page.byteStart < markLength && page.byteStart + page.byteLength >= markLength) {
        text = text.replace(/^\uFEFF/, '');
      }
      if (!page.final && text.endsWith('\r')) text = text.slice(0, -1);
      text = text.replace(/\r\n?/g, '\n');
      if (text.length !== page.textLength) throw new Error('The document changed while it was being read');
      this._cachePage(index, text);
      return text;
    }

    _assertReady() {
      if (this._state !== 'ready') throw new Error(`The document store is ${this._state}`);
    }

    _root(revision = this.revision) {
      if (!this.roots.has(revision)) throw new RangeError('The requested document revision is no longer available');
      return this.roots.get(revision);
    }

    _pageAtTextOffset(offset, preferNext = false) {
      let low = 0, high = this.pages.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        const page = this.pages[middle];
        const end = page.textStart + page.textLength;
        if (end < offset || (preferNext && end === offset)) low = middle + 1;
        else high = middle;
      }
      return Math.min(low, this.pages.length - 1);
    }

    async _readOriginalRange(start, end, signal) {
      if (start === end || !this.pages.length) return '';
      const pieces = [];
      let index = this._pageAtTextOffset(start, true);
      while (index < this.pages.length) {
        this._throwIfAborted();
        throwIfAborted(signal);
        const page = this.pages[index];
        const pageStart = page.textStart;
        const pageEnd = pageStart + page.textLength;
        if (pageStart >= end) break;
        if (pageEnd > start) {
          const text = await this._loadPage(index, signal);
          pieces.push(text.slice(Math.max(0, start - pageStart), Math.min(text.length, end - pageStart)));
        }
        index += 1;
      }
      return pieces.join('');
    }

    async _pieceText(piece, start, end, signal) {
      if (start >= end) return '';
      throwIfAborted(signal);
      if (piece.kind === 'inserted') {
        return this.addText.read(piece.buffer, piece.start + start, piece.start + end);
      }
      return this._readOriginalRange(piece.start + start, piece.start + end, signal);
    }

    async _pieceNewlines(piece, start, end) {
      if (start >= end) return 0;
      if (piece.kind === 'inserted') {
        return this.addText.countNewlines(piece.buffer, piece.start + start, piece.start + end);
      }
      return this._countOriginalNewlines(piece.start + start, piece.start + end);
    }

    async _split(root, offset) {
      if (!root) return [null, null];
      const leftLength = root.left?.length || 0;
      const pieceEnd = leftLength + root.piece.length;
      if (offset < leftLength) {
        const [left, remainder] = await this._split(root.left, offset);
        return [left, nodeWith(root, remainder, root.right)];
      }
      if (offset > pieceEnd) {
        const [remainder, right] = await this._split(root.right, offset - pieceEnd);
        return [nodeWith(root, root.left, remainder), right];
      }
      if (offset === leftLength) return [root.left, nodeWith(root, null, root.right)];
      if (offset === pieceEnd) return [nodeWith(root, root.left, null), root.right];

      const pieceOffset = offset - leftLength;
      const leftPieceLength = pieceOffset;
      const rightPieceLength = root.piece.length - pieceOffset;
      const leftPiece = { ...root.piece, length: leftPieceLength,
        newlines: await this._pieceNewlines(root.piece, 0, leftPieceLength) };
      const rightPiece = { ...root.piece, start: root.piece.start + pieceOffset, length: rightPieceLength,
        newlines: await this._pieceNewlines(root.piece, pieceOffset, root.piece.length) };
      const leftNode = makeNode(leftPiece, null, null, this._nextPriority());
      const rightNode = makeNode(rightPiece, null, null, this._nextPriority());
      return [merge(root.left, leftNode), merge(rightNode, root.right)];
    }

    _rememberRevision(revision, root) {
      this.roots.set(revision, root);
      this._trimRevisions(revision);
    }

    _trimRevisions(pendingRevision = this.revision) {
      while (this.roots.size > this.maxRetainedRevisions) {
        const oldest = this.roots.keys().next().value;
        if (oldest !== this.revision && oldest !== pendingRevision && !this.pinnedRevisions.has(oldest)) {
          this.roots.delete(oldest);
          continue;
        }
        let nextOldest;
        for (const candidate of this.roots.keys()) {
          if (candidate !== this.revision && candidate !== pendingRevision && !this.pinnedRevisions.has(candidate)) {
            nextOldest = candidate;
            break;
          }
        }
        if (nextOldest === undefined) break;
        this.roots.delete(nextOldest);
      }
    }

    _concatRoots(left, right) {
      if (!left || !right) return left || right;
      let lastPiece = left;
      while (lastPiece.right) lastPiece = lastPiece.right;
      let firstPiece = right;
      while (firstPiece.left) firstPiece = firstPiece.left;
      if (lastPiece.piece.kind !== 'inserted' || firstPiece.piece.kind !== 'inserted'
          || lastPiece.piece.buffer !== firstPiece.piece.buffer
          || lastPiece.piece.start + lastPiece.piece.length !== firstPiece.piece.start) {
        return merge(left, right);
      }
      const [leftRest, leftBoundary] = popMaximum(left);
      const [rightRest, rightBoundary] = popMinimum(right);
      const piece = {
        kind: 'inserted',
        buffer: leftBoundary.buffer,
        start: leftBoundary.start,
        length: leftBoundary.length + rightBoundary.length,
        newlines: leftBoundary.newlines + rightBoundary.newlines,
      };
      return merge(merge(leftRest, makeNode(piece, null, null, this._nextPriority())), rightRest);
    }

    async replaceRange(start, end, text, options = {}) {
      if (typeof text !== 'string') throw new TypeError('Replacement text must be a string');
      const operation = this._editQueue.then(() => this._replaceRange(start, end, text, options));
      this._editQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    // Applies a single revision from bounded chunks. The backend must stage
    // all chunks before publication, so a failed stream leaves the old root
    // unchanged. Lengths and document offsets are normalized UTF-16 units.
    async replaceRangeFromChunks(start, end, chunks, textLength, options = {}) {
      assertOffset(textLength, 'replacement length');
      if (!chunks || typeof chunks[Symbol.asyncIterator] !== 'function') {
        throw new TypeError('Replacement chunks must be an async iterable');
      }
      if (typeof this.addText.prepareStream !== 'function') {
        throw new Error('The inserted-text storage does not support streamed edits');
      }
      const operation = this._editQueue.then(() => this._replaceRange(start, end, { chunks, textLength }, options));
      this._editQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    // Apply non-overlapping source-coordinate edits as one revision. This can
    // wrap or unwrap an arbitrarily large selection without reading or copying
    // the selected text into an editor window.
    async applyEdits(edits, options = {}) {
      if (!Array.isArray(edits)) throw new TypeError('Document edits must be an array');
      const captured = edits.map(edit => ({ start: edit?.start, end: edit?.end, text: edit?.text }));
      const transactionOptions = { baseRevision: options.baseRevision, signal: options.signal };
      const operation = this._editQueue.then(() => this._applyEdits(captured, transactionOptions));
      this._editQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    // Each replacement is read in bounded chunks. All replacements are
    // staged before publishing the single resulting revision.
    async applyEditsFromChunks(edits, options = {}) {
      if (!Array.isArray(edits)) throw new TypeError('Document edits must be an array');
      if (typeof this.addText.prepareStream !== 'function') throw new Error('The inserted-text storage does not support streamed edits');
      const captured = edits.map(edit => ({ start: edit?.start, end: edit?.end,
        textLength: edit?.textLength, chunks: edit?.chunks }));
      const operation = this._editQueue.then(() => this._applyEdits(captured, {
        baseRevision: options.baseRevision, signal: options.signal,
      }));
      this._editQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    // Snapshot all retained roots while edits are serialized, then traverse
    // outside the edit queue. Later insertions get IDs above the captured
    // watermark, so the backend cannot collect text from a concurrent edit.
    async collectUnusedInsertText({ signal, maxNodes = 500_000 } = {}) {
      if (!Number.isSafeInteger(maxNodes) || maxNodes < 1) throw new RangeError('Invalid insertion collection budget');
      if (typeof this.addText.collectGarbage !== 'function' || typeof this.addText.getSlabId !== 'function') {
        return { supported: false, complete: false, removed: 0 };
      }
      const capture = this._editQueue.then(async () => {
        await this.ready;
        this._assertReady();
        throwIfAborted(signal);
        return { roots: [...this.roots.values()].filter(Boolean), through: this.addText.nextId };
      });
      this._editQueue = capture.then(() => undefined, () => undefined);
      const { roots, through } = await capture;
      if (!Number.isSafeInteger(through) || through < 0) throw new Error('Insertion storage has an invalid watermark');
      const seen = new WeakSet();
      const liveIds = new Set();
      const pending = roots;
      let visited = 0;
      while (pending.length) {
        this._assertReady();
        throwIfAborted(signal);
        const node = pending.pop();
        if (seen.has(node)) continue;
        seen.add(node);
        if (++visited > maxNodes) return { supported: true, complete: false, removed: 0 };
        if (node.piece.kind === 'inserted') liveIds.add(this.addText.getSlabId(node.piece.buffer));
        if (node.left) pending.push(node.left);
        if (node.right) pending.push(node.right);
        if (visited % 2048 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      this._assertReady();
      throwIfAborted(signal);
      const result = await this.addText.collectGarbage(liveIds, through, { signal });
      return { supported: true, complete: true, removed: result.removed, visited };
    }

    async _applyEdits(edits, options = {}) {
      await this.ready;
      this._assertReady();
      if (!Array.isArray(edits)) throw new TypeError('Document edits must be an array');
      if (options.baseRevision !== undefined && options.baseRevision !== this.revision) {
        throw new Error('The document changed before this edit could be applied');
      }
      let finalLength = this.length;
      let previous = null;
      const effective = [];
      for (const edit of edits) {
        assertOffset(edit?.start, 'edit start');
        assertOffset(edit?.end, 'edit end');
        const streamed = edit.chunks !== undefined;
        if (streamed) {
          assertOffset(edit.textLength, 'replacement length');
          if (!edit.chunks || typeof edit.chunks[Symbol.asyncIterator] !== 'function') {
            throw new TypeError('Replacement chunks must be an async iterable');
          }
        } else if (typeof edit.text !== 'string') throw new TypeError('Replacement text must be a string');
        const textLength = streamed ? edit.textLength : edit.text.length;
        if (edit.start > edit.end || edit.end > this.length
            || (previous && (edit.start < previous.end || edit.start === previous.start))) {
          throw new RangeError('Document edits must be ordered and non-overlapping');
        }
        finalLength += textLength - (edit.end - edit.start);
        if (!Number.isSafeInteger(finalLength) || finalLength < 0) throw new RangeError('The edited document is too large for exact offsets');
        previous = edit;
        if (edit.start !== edit.end || textLength) effective.push(edit);
      }
      if (!effective.length) return { revision: this.revision, length: this.length };
      const baseRevision = this.revision;
      let root = this._root();
      const staged = [];
      try {
        for (let index = effective.length - 1; index >= 0; index -= 1) {
          this._assertReady();
          throwIfAborted(options.signal);
          const edit = effective[index];
          const [before, tail] = await this._split(root, edit.start);
          const [, after] = await this._split(tail, edit.end - edit.start);
          let inserted = null;
          edit.prepared = null;
          if (edit.chunks !== undefined || edit.text.length) {
            let seen = 0;
            async function* checkedChunks() {
              for await (const chunk of edit.chunks) {
                if (typeof chunk !== 'string') throw new TypeError('Replacement chunks must be strings');
                seen += chunk.length;
                if (!Number.isSafeInteger(seen) || seen > edit.textLength) throw new RangeError('Replacement stream exceeded its declared length');
                yield chunk;
              }
              if (seen !== edit.textLength) throw new RangeError('Replacement stream ended before its declared length');
            }
            const prepared = edit.chunks !== undefined
              ? await this.addText.prepareStream(checkedChunks(), options.signal || this._abort.signal)
              : await this.addText.prepare(edit.text, options.signal || this._abort.signal);
            staged.push(prepared);
            edit.prepared = prepared;
            for (const piece of prepared.pieces) inserted = merge(inserted, makeNode(piece, null, null, this._nextPriority()));
          }
          root = this._concatRoots(this._concatRoots(before, inserted), after);
        }
        this._assertReady();
        throwIfAborted(options.signal);
        const revision = this.nextRevision;
        this._rememberRevision(revision, root);
        for (const prepared of staged) prepared.commit();
        // The revision is journaled before it is published.
        await this._journal(() => ({ r: revision, b: baseRevision, l: root?.length || 0, x: 1,
          e: effective.map((edit) => [edit.start, edit.end, this._journalPieces(edit.prepared)]) }));
        this.revision = revision;
        this._revisionSequence = revision;
        // Multi-range edits can join or split syntax at either boundary. Until
        // the dependency engine proves otherwise, require document context.
        this.needsDocumentContext = true;
        return { revision, length: root?.length || 0 };
      } catch (error) {
        for (let index = staged.length - 1; index >= 0; index -= 1) staged[index].rollback();
        throw error;
      }
    }

    async _replaceRange(start, end, text, options = {}) {
      await this.ready;
      this._assertReady();
      throwIfAborted(options.signal);
      assertOffset(start, 'start'); assertOffset(end, 'end');
      const streaming = typeof text !== 'string';
      const textLength = streaming ? text.textLength : text.length;
      if (start > end || end > this.length) throw new RangeError('The replacement range is outside the document');
      if (!Number.isSafeInteger(this.length - (end - start) + textLength)) {
        throw new RangeError('The edited document is too large for exact offsets');
      }
      if (options.baseRevision !== undefined && options.baseRevision !== this.revision) {
        throw new Error('The document changed before this edit could be applied');
      }
      if (start === end && textLength === 0 && !streaming) return { revision: this.revision, length: this.length };
      const baseRevision = this.revision;
      const currentRoot = this._root();
      const [before, tail] = await this._split(currentRoot, start);
      const [, after] = await this._split(tail, end - start);
      let inserted = null;
      let appended = null;
      try {
        const probe = new DocumentContextProbe();
        let contextMayBeNeeded = this.needsDocumentContext || (!streaming && probe.append(text));
        if (streaming) {
          let count = 0;
          let complete = false;
          const signal = this._abort.signal;
          async function* checkedChunks() {
            for await (const chunk of text.chunks) {
              throwIfAborted(signal);
              throwIfAborted(options.signal);
              if (typeof chunk !== 'string') throw new TypeError('Replacement chunks must be strings');
              count += chunk.length;
              if (!Number.isSafeInteger(count) || count > textLength) throw new RangeError('Replacement stream exceeded its declared length');
              if (!contextMayBeNeeded) contextMayBeNeeded = probe.append(chunk);
              yield chunk;
            }
            if (count !== textLength) throw new RangeError('Replacement stream ended before its declared length');
            complete = true;
          }
          appended = await this.addText.prepareStream(checkedChunks(), options.signal || this._abort.signal);
          if (!complete) throw new Error('Inserted-text storage did not consume the replacement stream');
        } else if (textLength) appended = await this.addText.prepare(text, options.signal || this._abort.signal);
        if (appended) {
          for (const piece of appended.pieces) {
            inserted = merge(inserted, makeNode(piece, null, null, this._nextPriority()));
          }
        }
        if (start === end && textLength === 0) {
          appended?.rollback();
          return { revision: this.revision, length: this.length };
        }
        const nextRoot = this._concatRoots(this._concatRoots(before, inserted), after);
        if (!contextMayBeNeeded) {
          const nextLength = nextRoot?.length || 0;
          const windows = textLength <= CONTEXT_EDIT_WINDOW * 2
            ? [[Math.max(0, start - CONTEXT_EDIT_WINDOW), Math.min(nextLength, start + textLength + CONTEXT_EDIT_WINDOW)]]
            : [
              [Math.max(0, start - CONTEXT_EDIT_WINDOW), Math.min(nextLength, start + CONTEXT_EDIT_WINDOW)],
              [Math.max(0, start + textLength - CONTEXT_EDIT_WINDOW), Math.min(nextLength, start + textLength + CONTEXT_EDIT_WINDOW)],
            ];
          for (const [windowStart, windowEnd] of windows) {
            const sample = await this._readTextFromRoot(windowStart, windowEnd, nextRoot, CONTEXT_EDIT_WINDOW * 4);
            if (contextMayBePresent(sample)) { contextMayBeNeeded = true; break; }
          }
        }
        this._assertReady();
        throwIfAborted(options.signal);
        const nextRevision = this.nextRevision;
        this._rememberRevision(nextRevision, nextRoot);
        appended?.commit();
        // The revision is journaled before it is published.
        await this._journal(() => ({ r: nextRevision, b: baseRevision, l: nextRoot?.length || 0,
          ...(contextMayBeNeeded ? { x: 1 } : {}), e: [[start, end, this._journalPieces(appended)]] }));
        this.revision = nextRevision;
        this._revisionSequence = nextRevision;
        if (contextMayBeNeeded) this.needsDocumentContext = true;
        return { revision: nextRevision, length: nextRoot?.length || 0 };
      } catch (error) {
        appended?.rollback();
        throw error;
      }
    }

    async readTextRange(start, end, options = {}) {
      await this.ready;
      this._assertReady();
      const revision = options.revision ?? this.revision;
      const root = this._root(revision);
      const release = this.retainRevision(revision);
      try {
        const limit = materializedReadLimit(options.maxChars, this.maxMaterializedChars);
        return await this._readTextFromRoot(start, end, root, limit, options.signal);
      }
      finally { release(); }
    }

    // Compare immutable backing ranges, without reading text. A false result
    // means that identity could not be proved within this work budget.
    sameSourceRange(leftRevision, leftStart, rightRevision, rightStart, length) {
      this._assertReady();
      assertOffset(leftRevision, 'left revision');
      assertOffset(rightRevision, 'right revision');
      assertOffset(leftStart, 'left start');
      assertOffset(rightStart, 'right start');
      assertOffset(length, 'comparison length');
      const leftRoot = this._root(leftRevision);
      const rightRoot = this._root(rightRevision);
      if (length > (leftRoot?.length || 0) - leftStart || length > (rightRoot?.length || 0) - rightStart) {
        throw new RangeError('The source comparison is outside the document');
      }
      if (!length || (leftRoot === rightRoot && leftStart === rightStart)) return true;
      const budget = { remaining: 8192 };
      function* spans(node, base, start, end) {
        if (!node || budget.remaining <= 0) return;
        budget.remaining -= 1;
        const at = base + (node.left?.length || 0);
        const after = at + node.piece.length;
        if (start < at) yield* spans(node.left, base, start, end);
        if (start < after && end > at) {
          const from = Math.max(at, start);
          yield { piece: node.piece, offset: node.piece.start + from - at, length: Math.min(after, end) - from };
        }
        if (end > after) yield* spans(node.right, after, start, end);
      }
      const left = spans(leftRoot, 0, leftStart, leftStart + length);
      const right = spans(rightRoot, 0, rightStart, rightStart + length);
      let a = left.next().value;
      let b = right.next().value;
      while (length && a && b) {
        if (a.piece.kind !== b.piece.kind || a.piece.buffer !== b.piece.buffer || a.offset !== b.offset) return false;
        const n = Math.min(a.length, b.length);
        length -= n;
        a.length -= n;
        b.length -= n;
        a.offset += n;
        b.offset += n;
        if (length && !a.length) a = left.next().value;
        if (length && !b.length) b = right.next().value;
      }
      return length === 0;
    }

    async _readTextFromRoot(start, end, root, maxChars, signal) {
      throwIfAborted(signal);
      assertOffset(start, 'start'); assertOffset(end, 'end');
      const length = root?.length || 0;
      if (start > end || end > length) throw new RangeError('The read range is outside the document');
      if (end - start > maxChars) throw new RangeError('Use iterateTextRanges for a large document range');
      textReadStats.chars += end - start;
      textReadStats.reads += 1;
      return withSourceReadBudget(end - start, signal, () => this._collectRootText(start, end, root, signal));
    }

    async _collectRootText(start, end, root, signal) {
      const output = [];
      const visit = async (node, base) => {
        throwIfAborted(signal);
        if (!node) return;
        const leftLength = node.left?.length || 0;
        const pieceStart = base + leftLength;
        const pieceEnd = pieceStart + node.piece.length;
        if (start < pieceStart) await visit(node.left, base);
        if (start < pieceEnd && end > pieceStart) {
          const localStart = Math.max(0, start - pieceStart);
          const localEnd = Math.min(node.piece.length, end - pieceStart);
          output.push(await this._pieceText(node.piece, localStart, localEnd, signal));
        }
        if (end > pieceEnd) await visit(node.right, pieceEnd);
      };
      await visit(root, 0);
      throwIfAborted(signal);
      return output.join('');
    }

    async *iterateTextRanges(options = {}) {
      await this.ready;
      this._assertReady();
      const revision = options.revision ?? this.revision;
      const root = this._root(revision);
      const release = this.retainRevision(revision);
      try {
        for await (const chunk of this._iterateTextRangesFromRoot(root, options)) {
          textReadStats.chars += typeof chunk === 'string' ? chunk.length : chunk?.text?.length || 0;
          yield chunk;
        }
      } finally { release(); }
    }

    // True when Save can copy unchanged pages from the open file byte for
    // byte: the output encoding reproduces the file's own bytes.
    _canCopyOriginalBytes(bom, lineEnding) {
      const encoding = this._encoding;
      return Boolean(encoding?.validUtf8 && !encoding.mixedLineEndings && encoding.lineEnding === lineEnding
        && lineEnding !== '\r' && bom === encoding.bom && this.pages.length
        && this.pages.at(-1).byteStart + this.pages.at(-1).byteLength === this.byteLength);
    }

    // The revision as save ranges: text to encode, and { copy } for runs of
    // whole pages of the open file that the revision still holds unchanged.
    // A run starts and ends where no character or CR LF pair crosses the
    // page boundary, leaves out the page holding a BOM, and stays within
    // maxCopyBytes. Text between runs comes in windows of chunkChars.
    async *_iterateSaveRecipe(root, { chunkChars, signal, maxCopyBytes }) {
      const pages = this.pages;
      const bom = this._encoding.bom;
      const canStart = (index) => !pages[index].carryCrBefore && pages[index].seedBytes.length === 0
        && !(bom && pages[index].byteStart === 0);
      const canEnd = (index) => !pages[index].carryCrAfter
        && (index + 1 >= pages.length || pages[index + 1].seedBytes.length === 0);
      const firstPageFrom = (textOffset) => {
        let low = 0;
        let high = pages.length;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (pages[middle].textStart < textOffset) low = middle + 1;
          else high = middle;
        }
        return low;
      };
      const encoded = (start, end) => readRevisionWindows(root?.length || 0, this.maxMaterializedChars, (from, to) => {
        this._throwIfAborted();
        return this._readTextFromRoot(from, to, root, to - from, signal);
      }, { start, end, chunkChars, signal });
      let pending = 0;
      let documentOffset = 0;
      const stack = [];
      for (let node = root; node || stack.length;) {
        if (node) { stack.push(node); node = node.left; continue; }
        node = stack.pop();
        const piece = node.piece;
        if (piece.kind !== 'inserted') {
          const pieceEnd = piece.start + piece.length;
          for (let index = firstPageFrom(piece.start); index < pages.length;) {
            if (pages[index].textStart + pages[index].textLength > pieceEnd) break;
            if (!canStart(index)) { index += 1; continue; }
            let last = -1;
            let bytes = 0;
            for (let next = index; next < pages.length; next += 1) {
              const page = pages[next];
              if (page.textStart + page.textLength > pieceEnd || bytes + page.byteLength > maxCopyBytes) break;
              bytes += page.byteLength;
              if (canEnd(next)) last = next;
            }
            if (last < 0) { index += 1; continue; }
            const run = pages.slice(index, last + 1);
            const textStart = documentOffset + run[0].textStart - piece.start;
            const textEnd = documentOffset + run.at(-1).textStart + run.at(-1).textLength - piece.start;
            if (textStart > pending) yield* encoded(pending, textStart);
            let byteLength = 0;
            for (const page of run) byteLength += page.byteLength;
            yield { copy: { byteStart: run[0].byteStart, byteLength, textLength: textEnd - textStart, pages: run,
              text: () => encoded(textStart, textEnd) } };
            pending = textEnd;
            index = last + 1;
          }
        }
        documentOffset += piece.length;
        node = node.right;
      }
      if (documentOffset > pending) yield* encoded(pending, documentOffset);
    }

    _iterateTextRangesFromRoot(root, options = {}) {
      return readRevisionWindows(root?.length || 0, this.maxMaterializedChars, (start, end) => {
        this._throwIfAborted();
        return this._readTextFromRoot(start, end, root, end - start, options.signal);
      }, options);
    }

    async writeRevision(writeChunk, options = {}) {
      if (typeof writeChunk !== 'function') throw new TypeError('writeChunk must be a function');
      await this.ready;
      const revision = options.revision ?? this.revision;
      this._assertReady();
      const root = this._root(revision);
      const totalChars = root?.length || 0;
      let writtenChars = 0;
      const release = this.retainRevision(revision);
      try {
        for await (const text of this._iterateTextRangesFromRoot(root, { chunkChars: options.chunkChars, signal: options.signal })) {
          throwIfAborted(options.signal);
          await writeChunk(text, { revision, writtenChars, totalChars, signal: options.signal });
          writtenChars += text.length;
        }
        return { revision, writtenChars };
      } finally { release(); }
    }

    async writeEncodedRevision(writeBytes, options = {}) {
      if (typeof writeBytes !== 'function') throw new TypeError('writeBytes must be a function');
      await this.ready;
      const revision = options.revision ?? this.revision;
      this._assertReady();
      const root = this._root(revision);
      const release = this.retainRevision(revision);
      try { return await this._writeEncodedRoot(root, revision, writeBytes, options); }
      finally { release(); }
    }

    async _writeEncodedRoot(root, revision, writeBytes, options = {}) {
      const canPreserve = this.savesInPlace;
      const bom = options.bom === undefined ? (canPreserve && this._encoding.bom) : options.bom;
      if (typeof bom !== 'boolean') throw new TypeError('bom must be a boolean');
      const lineEnding = options.lineEnding ?? (this._encoding.mixedLineEndings ? '\n' : this._encoding.lineEnding);
      if (!['\n', '\r\n', '\r'].includes(lineEnding)) throw new TypeError('lineEnding must be LF, CRLF, or CR');
      const totalChars = root?.length || 0;
      // A host that takes larger chunks gets text ranges that encode to at
      // most that many bytes (three per UTF-16 unit, at worst).
      const transferBytes = Number.isSafeInteger(options.transferBytes)
        ? Math.max(SAVE_TRANSFER_BYTES, Math.min(MAX_READ_LIMIT, options.transferBytes)) : SAVE_TRANSFER_BYTES;
      const chunkChars = Math.max(1, Math.min(this.maxMaterializedChars,
        Number.isSafeInteger(options.chunkChars) ? options.chunkChars
          : transferBytes > SAVE_TRANSFER_BYTES ? Math.floor((transferBytes - 3) / 3) : 64 * 1024));
      // Text a caller reads (onTextChunk) still passes through it in order;
      // copied ranges are read for it but not encoded.
      const copyBytes = typeof options.copyBytes === 'function'
        && this._canCopyOriginalBytes(bom, lineEnding) ? options.copyBytes : null;
      const ranges = copyBytes
        ? this._iterateSaveRecipe(root, { chunkChars, signal: options.signal, maxCopyBytes: SAVE_COPY_BYTES })
        : this._iterateTextRangesFromRoot(root, { chunkChars, signal: options.signal });
      return writeEncodedTextRanges(ranges, writeBytes, { revision, totalChars, bom, lineEnding, signal: options.signal,
        onTextChunk: options.onTextChunk, transferBytes, copyBytes });
    }

    async saveRevision(host, options = {}) {
      await this.ready;
      this._assertReady();
      const revision = options.revision ?? this.revision;
      const release = this.retainRevision(revision);
      try { return await this._saveRevision(host, { ...options, revision }); }
      finally { release(); }
    }

    async _saveRevision(host, options = {}) {
      const beginSave = options.saveAs ? host?.beginSaveAs : host?.beginSave;
      if (!host || typeof beginSave !== 'function' || typeof host.writeSaveChunk !== 'function'
          || typeof host.commitSave !== 'function' || typeof host.cancelSave !== 'function') {
        throw new TypeError(options.saveAs
          ? 'The save host must provide beginSaveAs, writeSaveChunk, commitSave, and cancelSave'
          : 'The save host must provide beginSave, writeSaveChunk, commitSave, and cancelSave');
      }
      await this.ready;
      this._assertReady();
      const revision = options.revision ?? this.revision;
      const root = this._root(revision);
      const canPreserve = this.savesInPlace;
      const bom = options.bom === undefined ? (canPreserve && this._encoding.bom) : options.bom;
      if (typeof bom !== 'boolean') throw new TypeError('bom must be a boolean');
      const lineEnding = options.lineEnding ?? (this._encoding.mixedLineEndings ? '\n' : this._encoding.lineEnding);
      if (!['\n', '\r\n', '\r'].includes(lineEnding)) throw new TypeError('lineEnding must be LF, CRLF, or CR');
      throwIfAborted(options.signal);
      const started = options.startedSave ?? await beginSave.call(host, {
        documentId: options.documentId ?? null,
        revision,
        bom,
        lineEnding,
        ...(options.beginMetadata || {}),
      });
      if (started?.status === 'canceled' || started?.status === 'cancelled') {
        return { revision, writtenChars: 0, writtenBytes: 0, chunkCount: 0, result: started };
      }
      const saveId = typeof started === 'string' ? started : started?.saveId;
      if (started?.status && started.status !== 'ready') {
        throw new Error(started.message || `The host could not begin saving (${started.status})`);
      }
      if (typeof saveId !== 'string' || !saveId) throw new Error('The host did not return a save session identifier');
      let sequence = 0;
      let commitStarted = false;
      let savedIndexBuilder = null;
      if (options.buildSavedIndex === true) {
        try { savedIndexBuilder = new SavedDocumentIndexBuilder(this.pageBytes, { bom, lineEnding }); }
        catch { savedIndexBuilder = null; }
      }
      try {
        const transferBytes = Number.isSafeInteger(host.saveChunkBytes) ? host.saveChunkBytes : undefined;
        // A host that can copy from the open file gets unchanged pages as
        // copy requests instead of their bytes.
        const copyBytes = typeof host.copySaveRange === 'function' && this.hostSessionId
          ? async (copy, progress) => {
            throwIfAborted(options.signal);
            const accepted = await host.copySaveRange(saveId, sequence, this.hostSessionId, copy.byteStart, copy.byteLength);
            if (accepted !== true) throw new Error(accepted?.message || 'The host could not copy a saved range');
            if (savedIndexBuilder) {
              try { savedIndexBuilder.appendCopiedPages(copy.pages, lineEnding, this.needsDocumentContext); }
              catch { savedIndexBuilder = null; }
            }
            sequence += 1;
            options.onProgress?.({ ...progress,
              writtenChars: progress.writtenChars + progress.chunkChars,
              writtenBytes: progress.writtenBytes + copy.byteLength,
              sequence,
              chunkBytes: copy.byteLength,
            });
          } : null;
        const written = await this._writeEncodedRoot(root, revision, async (bytes, progress) => {
          throwIfAborted(options.signal);
          const accepted = await host.writeSaveChunk(saveId, sequence, bytes, progress);
          if (accepted === false || accepted?.status === 'error') {
            throw new Error(accepted?.message || 'The host rejected a save chunk');
          }
          if (savedIndexBuilder) {
            try { savedIndexBuilder.append(bytes); } catch { savedIndexBuilder = null; }
          }
          sequence += 1;
          options.onProgress?.({ ...progress,
            writtenChars: progress.writtenChars + progress.chunkChars,
            writtenBytes: progress.writtenBytes + bytes.byteLength,
            sequence,
            chunkBytes: bytes.byteLength,
          });
        }, { ...options, transferBytes, copyBytes });
        let savedIndex = null;
        if (savedIndexBuilder) {
          try {
            const candidate = savedIndexBuilder.finish();
            if (candidate.byteLength === written.writtenBytes && candidate.totalTextLength === written.writtenChars) {
              savedIndex = candidate;
            }
          } catch { savedIndex = null; }
        }
        throwIfAborted(options.signal);
        const commitMetadata = typeof options.commitMetadata === 'function'
          ? await options.commitMetadata({ revision, written, chunkCount: sequence })
          : options.commitMetadata || {};
        throwIfAborted(options.signal);
        options.onCommit?.({ revision, written, chunkCount: sequence });
        throwIfAborted(options.signal);
        commitStarted = true;
        const committed = await host.commitSave(saveId, {
          revision,
          chunkCount: sequence,
          writtenBytes: written.writtenBytes,
          ...commitMetadata,
        });
        if (committed === false || committed?.status === 'error') {
          throw new Error(committed?.message || 'The host could not commit the saved file');
        }
        return { ...written, chunkCount: sequence, result: committed, ...(savedIndex ? { savedIndex } : {}) };
      } catch (error) {
        if (!commitStarted) {
          try { await host.cancelSave(saveId, { signal: options.signal }); } catch {}
        }
        throw error;
      }
    }

    async _countOriginalNewlines(start, end) {
      if (start >= end) return 0;
      let first = this._pageAtTextOffset(start, true);
      let last = this._pageAtTextOffset(end, true);
      if (first < 0 || last < 0) return 0;
      if (first === last) {
        const text = await this._loadPage(first);
        return countNewlines(text, Math.max(0, start - this.pages[first].textStart), Math.min(text.length, end - this.pages[first].textStart));
      }
      const firstPage = this.pages[first];
      const firstText = await this._loadPage(first);
      let count = countNewlines(firstText, Math.max(0, start - firstPage.textStart));
      const fullStart = first + 1;
      const fullEnd = Math.min(last, this.pages.length);
      if (fullEnd > fullStart) count += this.linePrefix[fullEnd] - this.linePrefix[fullStart];
      if (last < this.pages.length) {
        const lastPage = this.pages[last];
        const lastText = await this._loadPage(last);
        count += countNewlines(lastText, 0, Math.max(0, Math.min(lastText.length, end - lastPage.textStart)));
      }
      return count;
    }

    async _pieceNewlinesBefore(root, offset) {
      if (!root || offset <= 0) return 0;
      const leftLength = root.left?.length || 0;
      if (offset <= leftLength) return this._pieceNewlinesBefore(root.left, offset);
      let count = root.left?.newlines || 0;
      const inPiece = Math.min(root.piece.length, offset - leftLength);
      count += await this._pieceNewlines(root.piece, 0, inPiece);
      if (offset > leftLength + root.piece.length) {
        count += await this._pieceNewlinesBefore(root.right, offset - leftLength - root.piece.length);
      }
      return count;
    }

    async _findNthOriginalNewline(start, length, ordinal) {
      const before = await this._countOriginalNewlines(0, start);
      return (await this._lineStartOriginal(before + ordinal + 1)) - 1;
    }

    async _lineStartOriginal(line) {
      if (line <= 0) return 0;
      if (line > this.totalLines) return this.totalTextLength;
      let low = 0, high = this.pages.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (this.pages[middle].lineStart + this.pages[middle].lineCount < line) low = middle + 1;
        else high = middle;
      }
      const pageIndex = Math.min(low, this.pages.length - 1);
      const page = this.pages[pageIndex];
      const relativeLine = line - page.lineStart;
      if (relativeLine <= 0) return page.textStart;
      const checkpointIndex = Math.floor(relativeLine / LINE_CHECKPOINT_INTERVAL) - 1;
      const checkpointLine = checkpointIndex >= 0 ? (checkpointIndex + 1) * LINE_CHECKPOINT_INTERVAL : 0;
      let position = checkpointIndex >= 0 ? page.lineCheckpoints[checkpointIndex] : 0;
      const remaining = relativeLine - checkpointLine;
      if (remaining > 0) {
        const text = await this._loadPage(pageIndex);
        for (let count = 0; count < remaining; count += 1) {
          const newline = text.indexOf('\n', position);
          if (newline < 0) return this.totalTextLength;
          position = newline + 1;
        }
      }
      return page.textStart + position;
    }

    async _findNthNewline(root, ordinal, base = 0) {
      if (!root) return -1;
      const leftLines = root.left?.newlines || 0;
      const leftLength = root.left?.length || 0;
      if (ordinal < leftLines) return this._findNthNewline(root.left, ordinal, base);
      const pieceOrdinal = ordinal - leftLines;
      if (pieceOrdinal < root.piece.newlines) {
        let offset;
        if (root.piece.kind === 'inserted') {
          offset = await this.addText.findNthNewline(root.piece.buffer, root.piece.start, root.piece.length, pieceOrdinal);
        } else {
          offset = await this._findNthOriginalNewline(root.piece.start, root.piece.length, pieceOrdinal) - root.piece.start;
        }
        return base + leftLength + offset;
      }
      return this._findNthNewline(root.right, pieceOrdinal - root.piece.newlines,
        base + leftLength + root.piece.length);
    }

    async lineToOffset(line, options = {}) {
      await this.ready;
      this._assertReady();
      assertOffset(line, 'line');
      const root = this._root(options.revision);
      return this._lineToOffsetInRoot(line, root);
    }

    async _lineToOffsetInRoot(line, root) {
      if (line === 0) return 0;
      if (line > (root?.newlines || 0)) return root?.length || 0;
      const newlinePosition = await this._findNthNewline(root, line - 1);
      return newlinePosition < 0 ? root?.length || 0 : newlinePosition + 1;
    }

    async offsetToLineColumn(offset, options = {}) {
      await this.ready;
      this._assertReady();
      assertOffset(offset, 'offset');
      const root = this._root(options.revision);
      if (offset > (root?.length || 0)) throw new RangeError('The cursor offset is outside the document');
      const line = await this._pieceNewlinesBefore(root, offset);
      const start = await this._lineToOffsetInRoot(line, root);
      return { line, column: offset - start };
    }

    async *originalTextPages() {
      await this.ready;
      this._assertReady();
      for (let index = 0; index < this.pages.length; index += 1) {
        this._throwIfAborted();
        const page = this.pages[index];
        yield { text: await this._loadPage(index), textStart: page.textStart,
          byteStart: page.byteStart, byteEnd: page.byteStart + page.byteLength };
      }
    }
  }

  // The caller pins the revision until the iterator is closed. A read window
  // includes one code unit of lookahead to keep surrogate pairs together.
  // The text of one page of a document, whatever its length. A page is one
  // block at most, but that block can be a long paragraph or hold pictures, so
  // it can exceed what a store hands out at once; it is then read in parts.
  async function readPageText(store, start, end, { revision = store.revision, signal } = {}) {
    const options = { revision, ...(signal ? { signal } : {}) };
    if (end - start <= PAGE_READ_CHARS) return store.readTextRange(start, end, { ...options, maxChars: end - start });
    const release = await store.retainRevision?.(revision);
    try {
      const parts = [];
      for (let from = start; from < end; from += PAGE_READ_CHARS) {
        throwIfAborted(signal);
        const to = Math.min(end, from + PAGE_READ_CHARS);
        const text = await store.readTextRange(from, to, { ...options, maxChars: to - from });
        if (typeof text !== 'string' || text.length !== to - from) throw new Error('Incomplete document range');
        parts.push(text);
      }
      return parts.join('');
    } finally { if (typeof release === 'function') await release(); }
  }

  async function* readRevisionWindows(length, maxChunkChars, read, options) {
    const start = options.start ?? 0;
    const end = options.end ?? length;
    assertOffset(start, 'start'); assertOffset(end, 'end');
    if (start > end || end > length) throw new RangeError('The iterator range is outside the document');
    const chunkChars = Math.max(1, Math.min(maxChunkChars,
      Number.isSafeInteger(options.chunkChars) ? options.chunkChars : 64 * 1024));
    for (let offset = start; offset < end;) {
      throwIfAborted(options.signal);
      const nominal = Math.min(chunkChars, end - offset);
      const count = nominal + (nominal < end - offset ? 1 : 0);
      const text = await read(offset, offset + count);
      throwIfAborted(options.signal);
      if (typeof text !== 'string' || text.length !== count) throw new Error('Incomplete document range');
      const before = text.charCodeAt(nominal - 1);
      const after = text.charCodeAt(nominal);
      const used = nominal + (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff ? 1 : 0);
      yield used === count ? text : text.slice(0, used);
      offset += used;
    }
  }

  return { OpenDocumentStore, DocumentContextProbe, SavedDocumentIndexBuilder, writeEncodedTextRanges, readRevisionWindows, readPageText,
    materializedReadLimit, createTextReadBudget, DEFAULT_PAGE_BYTES, MAX_PAGE_BYTES, CHARSETS, textReadStats };
});
