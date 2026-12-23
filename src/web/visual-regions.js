'use strict';
// Editable text in Visual view.
//
// The parser says which characters of the source each piece of rendered text
// came from. A run of text with its formatting (a paragraph, a list item's
// text, a cell, text between HTML tags) is a region: an element with
// data-mv-text, in which an element that has source of its own carries
// data-mv-src. serialize() writes an edited region back. What was not edited
// keeps the source it had, so nothing in a document needs to be plain enough
// to be rewritten before it can be edited.
(function (root) {
  const REGION = 'data-mv-text';
  const SOURCE = 'data-mv-src';
  const OWN_ATTRIBUTES = /\sdata-mv-[a-z]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*))?/gi;

  // ---- What the parser read ----

  // Has the parser keep the source of each inline token as token.raw, and the
  // tokens of each text, before later steps merge or change them, as
  // token.meta.pieces. Use a parser of its own: this is for Visual view only.
  function track(parser) {
    const textBefore = (state, count) =>
      state.tokens.length > count && state.tokens[count].type === 'text' ? state.tokens[count].content.length : 0;
    const wrap = (name, note) => {
      const rule = parser.inline.ruler.__rules__.find((entry) => entry.name === name);
      if (!rule) return;
      const original = rule.fn;
      parser.inline.ruler.at(name, (state, silent) => {
        const start = state.pos;
        const count = state.tokens.length;
        const pending = state.pending.length;
        if (!original(state, silent)) return false;
        if (!silent && state.tokens.length > count) note(state, start, state.pos, count, pending);
        return true;
      });
    };
    const whole = (state, start, end) => { state.tokens.at(-1).raw = state.src.slice(start, end); };
    for (const name of ['escape', 'entity', 'html_inline', 'backticks', 'image', 'footnote_inline', 'footnote_ref']) wrap(name, whole);
    wrap('newline', (state, start, end, count, pending) => {
      const trimmed = pending - (state.tokens.length - count > 1 ? textBefore(state, count) : 0);
      state.tokens.at(-1).raw = state.src.slice(start - trimmed, end);
    });
    wrap('autolink', (state, start, end) => {
      const [open, text, close] = state.tokens.slice(-3);
      open.raw = '<';
      text.raw = state.src.slice(start + 1, end - 1);
      close.raw = '>';
    });
    wrap('linkify', (state, start, end, count, pending) => {
      const [open, text, close] = state.tokens.slice(-3);
      const scheme = pending - (state.tokens.length - count > 3 ? textBefore(state, count) : 0);
      open.raw = close.raw = '';
      text.raw = state.src.slice(start - scheme, end);
    });
    wrap('link', (state, start, end, count, pending) => {
      const at = state.pos;
      const label = parser.helpers.parseLinkLabel(state, start, true);
      state.pos = at;
      state.tokens[count + (pending ? 1 : 0)].raw = '[';
      state.tokens.at(-1).raw = state.src.slice(label, end);
    });
    // A bare address is shown as it is typed, not decoded, so that its text
    // is its source.
    parser.normalizeLinkText = (url) => url;
    parser.core.ruler.after('inline', 'visual_pieces', (state) => {
      for (const token of state.tokens) {
        if (token.type === 'html_block') token.meta = { ...token.meta, html: token.content };
        if (token.type !== 'inline') continue;
        const pieces = token.children.map((child) => {
          let raw = child.raw;
          if (raw === undefined) {
            raw = child.type === 'text' ? child.content
              : /^(?:em|strong|s)_(?:open|close)$/.test(child.type) ? child.markup : null;
          }
          return { token: child, type: child.type, raw,
            text: child.type === 'softbreak' ? '\n' : ['text', 'text_special'].includes(child.type) ? child.content : '' };
        });
        if (pieces.every((piece) => piece.raw !== null)
            && pieces.map((piece) => piece.raw).join('') === token.content) token.meta = { ...token.meta, pieces };
      }
    });
  }

  // ---- Where it is in the document ----

  const tagName = (tag) => /^<\/?([a-z][\w:-]*)/i.exec(tag)?.[1].toLowerCase() || '';
  const VOID = new Set(['br', 'img', 'hr', 'input', 'source', 'col', 'wbr']);
  const SHOWN_INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'del', 'em', 'i', 'img', 'ins', 'kbd', 'mark',
    's', 'small', 'span', 'strong', 'sub', 'sup', 'u']);
  const PHRASING = new Set([...SHOWN_INLINE, 'font', 'strike', 'tt', 'var', 'samp', 'q', 'time', 'dfn', 'big', 'wbr']);
  const OPAQUE = new Set(['script', 'style', 'title', 'textarea', 'select', 'svg', 'math', 'iframe', 'video', 'audio', 'picture', 'object',
    'noscript', 'template', 'xmp', 'noembed', 'noframes', 'plaintext']);

  // The prefix of a line that continues what the first line began: quote marks
  // stay, a list marker or a note's label becomes spaces.
  function continuation(prefix) {
    return prefix.replace(/\[[ xX]\][ \t]*$/, '').replace(/\[\^[^\]]*\]:[ \t]*$/, '    ')
      .replace(/(^|[ \t>])([-+*]|\d+[.)])(?=[ \t]|$)/g, (_match, before, marker) => before + ' '.repeat(marker.length));
  }

  // Lines of a token's content, each with where its text begins in the source.
  function linesOf(content, firstLine, lines, offsets, heading = false) {
    const result = [];
    let at = 0;
    for (const [index, text] of content.split('\n').entries()) {
      const line = lines[firstLine + index];
      if (line === undefined) return null;
      const trimmed = text.trim();
      let column;
      if (heading) {
        const marker = /#{1,6}(?=[ \t]|$)/.exec(line);
        column = marker ? line.indexOf(trimmed, marker.index + marker[0].length) : -1;
        if (marker && !trimmed) column = line.trimEnd().length;
      } else column = line.trimEnd().endsWith(trimmed) ? line.trimEnd().length - trimmed.length : -1;
      if (column < 0) return null;
      const prefix = line.slice(0, column);
      result.push({ at, text, lead: trimmed ? text.length - text.trimStart().length : 0, prefix,
        source: prefix + text.trimStart(), start: offsets[firstLine + index] });
      at += text.length + 1;
    }
    return result;
  }

  function sourceOffset(map, offset) {
    let line = map[0];
    for (const entry of map) if (entry.at <= offset) line = entry;
    return line.start + line.prefix.length + Math.max(0, offset - line.at - line.lead);
  }

  // Marks the tokens of a document's editable text and returns its regions.
  // Call it after the tokens were decorated for display.
  function mark(tokens, lines, offsets, { tableCellRanges }) {
    const regions = [];
    const Token = tokens[0]?.constructor;
    const insert = (content) => Object.assign(new Token('html_inline', '', 0), { content });
    const items = [];
    const lists = [];
    const notes = [];
    const inlineNotes = new Map();
    let row = null;
    let table = null;
    let column = 0;
    let quoted = 0;
    const add = (region) => {
      region.id = String(regions.length);
      region.item = items.at(-1) || null;
      region.quoted = quoted;
      regions.push(region);
      return region;
    };

    const markInline = (token, opening) => {
      const pieces = token.meta?.pieces;
      const cell = opening?.type === 'th_open' || opening?.type === 'td_open';
      if (!pieces) return;
      const heading = opening?.type === 'heading_open';
      let map = null;
      let range = null;
      if (cell) {
        range = row?.cells[column];
        if (!range || row.text.slice(range.start, range.end).replace(/\\\|/g, '|') !== token.content) return;
      } else {
        map = token.map && linesOf(token.content, token.map[0], lines, offsets, heading && opening.markup[0] === '#');
        if (!map) return;
      }
      // The display leaves out a task's box and an alert's kind, and adds its own.
      const { children } = token;
      let shown = pieces;
      let skipped = 0;
      let from = 0;
      let lead = '';
      if (children[0]?.type === 'html_inline' && children[0].raw === undefined) {
        const box = /^\[[ xX]\][ \t]*/.exec(token.content)?.[0];
        if (!box || pieces[0].type !== 'text' || !pieces[0].text.startsWith(box)) return;
        skipped = box.length;
        from = 1;
        shown = [{ ...pieces[0], text: pieces[0].text.slice(skipped), raw: pieces[0].raw.slice(skipped) }, ...pieces.slice(1)];
        if (skipped === 3) lead = ' ';
      } else if (children[0]?.type === 'strong_open' && children[0].attrGet('class') === 'markdown-alert-title') {
        const ended = pieces.length < 2;
        skipped = pieces[0].raw.length + (ended ? 0 : pieces[1].raw.length);
        from = ended ? 3 : 4;
        shown = pieces.slice(2);
        if (ended) {
          const following = token.map[1];
          const line = lines[following];
          children.push(insert(' '));
          from += 1;
          if (line !== undefined && /^ {0,3}>[ \t]*$/.test(line)) {
            const prefix = /[ \t]$/.test(line) ? line : line + ' ';
            const region = add({ kind: 'text', content: '', pieces: [], nodes: new Map(), prefix, next: prefix,
              lead: prefix.slice(line.length), lineEnd: offsets[following] + line.length, start: offsets[following] + line.length, end: offsets[following] + line.length, lines: [] });
            children.push(insert(`<span ${REGION}="${region.id}"></span>`));
            return;
          }
          lead = '\n' + continuation(map[0].prefix);
        }
      }
      const nodes = new Map();
      const built = describe(shown, nodes);
      if (!built) return;
      const item = items.at(-1);
      const first = Boolean(item?.fresh && !cell && token.map[0] === item.first);
      if (item && !cell) item.fresh = false;
      const region = add({ kind: cell ? 'cell' : heading ? 'heading' : 'text', content: token.content.slice(skipped), pieces: built, nodes,
        first, loose: Boolean(item && opening?.type === 'paragraph_open' && !opening.hidden),
        level: heading ? Number(opening.tag[1]) : 0, setext: heading && opening.markup[0] !== '#', lead,
        prefix: cell ? '' : map[0].prefix + token.content.slice(0, skipped),
        next: cell ? '' : map.length > 1 ? map[1].prefix : continuation(map[0].prefix),
        start: cell ? row.start + range.start : sourceOffset(map, skipped),
        end: cell ? row.start + range.end : skipped === 3 && token.content.length === 3
          ? map[0].start + lines[token.map[0]].length : sourceOffset(map, token.content.length),
        lineEnd: cell ? undefined : offsets[token.map[0] + map.length - 1 + (heading && opening.markup[0] !== '#' ? 1 : 0)]
          + lines[token.map[0] + map.length - 1 + (heading && opening.markup[0] !== '#' ? 1 : 0)].length,
        lines: cell ? [] : map.slice(token.content.slice(0, skipped).split('\n').length - 1) });
      // Where each note written in the text itself begins.
      let at = skipped;
      for (const piece of shown) {
        if (piece.type === 'footnote_ref' && piece.raw.startsWith('^[')) {
          inlineNotes.set(piece.token.meta.id, map && !piece.raw.includes('\n')
            ? { index: piece.token.meta.id, start: sourceOffset(map, at) + 2, text: piece.raw.slice(2, -1) } : null);
        }
        at += piece.raw.length;
      }
      children.splice(from, 0, insert(`<span ${REGION}="${region.id}">`));
      children.push(insert('</span>'));
    };

    const markHtml = (token) => {
      const html = token.meta?.html;
      if (!html || token.content !== html || !token.map) return;
      const map = linesOf(html.replace(/\n$/, ''), token.map[0], lines, offsets);
      if (!map) return;
      const parts = html.match(/<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?(?:\?>|$)|<![\s\S]*?(?:>|$)|<\/?[a-z][^\s>/]*(?:"[^"]*"|'[^']*'|[^'">])*>|<|[^<]+/gi) || [];
      const runs = [];
      let run = null;
      let at = 0;
      let opaque = null;
      let preformatted = 0;
      const close = () => {
        if (run) runs.push(run);
        run = null;
      };
      for (const raw of parts) {
        const name = raw.endsWith('>') ? tagName(raw) : '';
        const part = { raw, at, name, isTag: Boolean(name), closing: raw.startsWith('</') };
        at += raw.length;
        if (opaque) {
          if (part.isTag && part.closing && name === opaque) opaque = null;
          continue;
        }
        if (name === 'pre') preformatted += part.closing ? -1 : 1;
        if (part.isTag && !part.closing && OPAQUE.has(name) && !raw.endsWith('/>')) { close(); opaque = name; continue; }
        if (part.isTag && !PHRASING.has(name)) { close(); continue; }
        run ||= { parts: [], preformatted: preformatted > 0 };
        run.parts.push(part);
      }
      close();
      const marked = [];
      const blank = (part) => !part.isTag && !part.raw.trim();
      for (const { parts: all, preformatted: pre } of runs) {
        for (const group of balanced(all)) {
          while (group.length && blank(group[0])) group.shift();
          while (group.length && blank(group.at(-1))) group.pop();
          if (!group.some((part) => !part.isTag && !/^<[!?]/.test(part.raw) && part.raw.trim())) continue;
          const [firstPart] = group;
          const lastPart = group.at(-1);
          const before = firstPart.isTag || pre ? 0 : firstPart.raw.length - firstPart.raw.trimStart().length;
          const after = lastPart.isTag || pre ? 0 : lastPart.raw.length - lastPart.raw.trimEnd().length;
          const start = firstPart.at + before;
          const end = Math.min(lastPart.at + lastPart.raw.length - after, html.replace(/\n$/, '').length);
          const pieces = [];
          for (const part of group) {
            const raw = html.slice(Math.max(part.at, start), Math.min(part.at + part.raw.length, end));
            if (part.isTag || /^<[!?]/.test(part.raw)) {
              pieces.push({ type: 'html_inline', raw, text: '', token: { content: raw } });
              continue;
            }
            for (const text of raw.match(/&(?:#x?[\da-f]+|[a-z][a-z\d]*);?|[^&]+|&/gi) || []) {
              const decoded = text[0] === '&' ? decodeEntity(text) : text;
              pieces.push({ type: decoded === text ? 'text' : 'text_special', raw: text, text: decoded, token: { content: text } });
            }
          }
          const nodes = new Map();
          const built = describe(pieces, nodes);
          if (!built) continue;
          const line = map.findLastIndex((entry) => entry.at <= start);
          const region = add({ kind: 'html', content: html.slice(start, end), pieces: built, nodes, preformatted: pre, lead: '',
            prefix: '', next: continuation(map[0].prefix), start: sourceOffset(map, start), end: sourceOffset(map, end), lines: map.slice(line) });
          marked.push({ start, end, html: `<span ${REGION}="${region.id}">`
            + pieces.map((piece) => piece.token.content).join('') + '</span>' });
        }
      }
      let result = '';
      let previous = 0;
      for (const part of marked) {
        result += html.slice(previous, part.start) + part.html;
        previous = part.end;
      }
      token.content = result + html.slice(previous);
    };

    const markCode = (token) => {
      const fenced = token.type === 'fence';
      const body = token.content.replace(/\n$/, '');
      const firstLine = token.map[0] + (fenced ? 1 : 0);
      const opener = lines[token.map[0]];
      const fence = fenced ? /`{3,}|~{3,}/.exec(opener) : null;
      const map = body ? linesOf(body, firstLine, lines, offsets) : [];
      if (!map || (fenced && !fence)) return;
      const first = map[0];
      // A line's own indentation is part of the code.
      const next = fenced ? continuation(opener.slice(0, fence.index))
        : continuation(first.prefix.slice(0, first.prefix.length - first.lead));
      for (const entry of map) {
        entry.source = lines[firstLine + map.indexOf(entry)];
        if (entry.text.trim()) entry.prefix = entry.prefix.slice(0, entry.prefix.length - entry.lead);
      }
      const last = map.at(-1);
      const start = first ? first.start + first.prefix.length : offsets[token.map[0]] + opener.length;
      const region = add({ kind: 'code', content: body, pieces: [], nodes: new Map(), next, lead: first ? '' : '\n' + next,
        start, end: first ? last.start + last.source.length : start, lines: map });
      token.meta = { ...token.meta, region: region.id };
    };

    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      const { type } = token;
      if (type === 'blockquote_open') quoted += 1;
      else if (type === 'blockquote_close') quoted -= 1;
      else if (type === 'footnote_open') notes.push(token.meta.id);
      else if (type === 'footnote_close') notes.pop();
      else if (type === 'bullet_list_open' || type === 'ordered_list_open') lists.push({ items: [] });
      else if (type === 'bullet_list_close' || type === 'ordered_list_close') lists.pop();
      else if (type === 'list_item_open' && token.map) {
        const list = lists.at(-1);
        const item = { first: token.map[0], last: token.map[1], list, parent: items.at(-1) || null, fresh: true };
        while (item.last > item.first + 1 && !lines[item.last - 1].replace(/[>\s]/g, '')) item.last -= 1;
        {
          const line = lines[item.first];
          const at = item.parent?.prefix && item.parent.first === item.first ? item.parent.prefix.length
            : /^(?:[ \t]*>)*[ \t]*/.exec(line)[0].length;
          const marker = /^(?:[-+*]|\d+[.)])(?:[ \t]+|$)/.exec(line.slice(at))?.[0];
          item.markerStart = at;
          item.prefix = marker ? line.slice(0, at) + marker.trimEnd() + (marker.trimEnd() === marker ? ' ' : marker.slice(marker.trimEnd().length)) : null;
          item.task = item.prefix && /^\[[ xX]\](?:[ \t]+|$)/.exec(line.slice(item.prefix.length))?.[0] || '';
          item.start = offsets[item.first];
          item.end = offsets[item.last - 1] + lines[item.last - 1].length;
        }
        list.items.push(item);
        items.push(item);
        const inside = tokens[index + 1];
        if (inside?.type === 'list_item_close' || (/_list_open$/.test(inside?.type) && inside.map[0] > item.first)) {
          const line = lines[item.first];
          const end = line.trimEnd().length;
          const spaced = line.length > end;
          const start = offsets[item.first] + end + (spaced ? 1 : 0);
          const region = add({ kind: 'text', content: '', pieces: [], nodes: new Map(), first: true, lead: spaced ? '' : ' ',
            prefix: line.slice(0, end) + ' ', next: continuation(line.slice(0, end) + ' '), start, end: offsets[item.first] + line.length,
            lineEnd: offsets[item.first] + line.length, lines: [] });
          const inline = new Token('inline', '', 0);
          inline.children = [insert(`<span ${REGION}="${region.id}"></span>`)];
          tokens.splice(index + 1, 0, inline);
          index += 1;
        }
      } else if (type === 'list_item_close') items.pop();
      else if (type === 'table_open') table = token;
      else if (type === 'table_close') table = null;
      else if (type === 'tr_open') {
        column = 0;
        row = null;
        if (token.map && table) {
          const line = lines[token.map[0]];
          let at = /^(?:[ \t]*>)*[ \t]*/.exec(line)[0].length;
          if (items.at(-1)?.first === token.map[0]) at += /^(?:(?:[-+*]|\d+[.)])[ \t]+)+/.exec(line.slice(at))?.[0].length || 0;
          row = { start: offsets[token.map[0]] + at, cells: tableCellRanges(line.slice(at)), text: line.slice(at) };
        }
      } else if (type === 'th_close' || type === 'td_close') column += 1;
      else if (type === 'html_block') markHtml(token);
      else if ((type === 'fence' || type === 'code_block') && token.level > 0 && token.map) markCode(token);
      else if (type === 'inline' && !inlineNotes.has(notes.at(-1))) markInline(token, tokens[index - 1]);
    }
    return { regions, inlineNotes: [...inlineNotes.values()].filter(Boolean) };
  }

  // Parts of a run of HTML that each close the tags they open.
  function balanced(parts) {
    const pairs = (part) => part.isTag && !VOID.has(part.name) && !part.raw.endsWith('/>');
    const open = [];
    const cut = new Set();
    for (const [index, part] of parts.entries()) {
      if (!pairs(part)) continue;
      if (!part.closing) open.push(index);
      else if (open.length && parts[open.at(-1)].name === part.name) open.pop();
      else cut.add(index);
    }
    for (const index of open) cut.add(index);
    const groups = [[]];
    for (const [index, part] of parts.entries()) {
      if (cut.has(index)) groups.push([]);
      else groups.at(-1).push(part);
    }
    // A tag whose pair was cut off would be alone in its group.
    return groups.flatMap((group) => {
      const depth = group.reduce((sum, part) => sum + (pairs(part) ? part.closing ? -1 : 1 : 0), 0);
      return depth ? group.filter((part) => !part.isTag).map((part) => [part]) : [group];
    });
  }

  let entityField = null;
  function decodeEntity(text) {
    if (typeof document === 'undefined') return text;
    entityField ||= document.createElement('textarea');
    entityField.innerHTML = text;
    return entityField.value;
  }

  // Gives each element its source, and returns the region's plain text as
  // pieces. Tokens get the attribute that names their element.
  function describe(pieces, nodes) {
    const text = [];
    const open = [];
    const whole = pieces.map((piece) => piece.raw).join('');
    const name = (entry) => {
      const id = String(nodes.size);
      nodes.set(id, entry);
      return id;
    };
    const pairs = new Set();
    const tags = [];
    for (const [index, { type, raw }] of pieces.entries()) {
      const tag = type === 'html_inline' && raw.endsWith('>') ? tagName(raw) : '';
      if (!tag || VOID.has(tag) || raw.endsWith('/>')) continue;
      if (!raw.startsWith('</')) tags.push({ tag, index });
      else {
        const at = tags.findLastIndex((entry) => entry.tag === tag);
        if (at < 0) continue;
        pairs.add(tags[at].index).add(index);
        tags.length = at;
      }
    }
    let at = 0;
    for (const [index, { type, token, raw, text: plain }] of pieces.entries()) {
      const start = at;
      at += raw.length;
      const begin = (entry) => {
        entry.inner = at;
        open.push(entry);
        return name(entry);
      };
      const finish = () => {
        const entry = open.pop();
        if (!entry) return false;
        entry.close = raw;
        entry.inner = whole.slice(entry.inner, start);
        return true;
      };
      if (type === 'text' || type === 'text_special' || type === 'softbreak') text.push({ text: plain, raw });
      else if (type === 'hardbreak' || type === 'footnote_ref') token.meta = { ...token.meta, source: name({ kind: 'atom', raw }) };
      else if (type === 'code_inline') token.attrSet(SOURCE, name({ kind: 'code', raw, text: token.content }));
      else if (type === 'image') token.attrSet(SOURCE, name({ kind: 'image', raw }));
      else if (type === 'link_open') token.attrSet(SOURCE, begin({ kind: 'link', open: raw, href: token.attrGet('href') }));
      else if (/^(?:em|strong|s)_open$/.test(type)) token.attrSet(SOURCE, begin({ kind: 'mark', open: raw }));
      else if (/_close$/.test(type)) {
        if (!finish()) return null;
      } else if (type === 'html_inline') {
        const tag = tagName(raw);
        const named = (id) => raw.replace(OWN_ATTRIBUTES, '').replace(/^<([a-z][\w:-]*)/i, `<$1 ${SOURCE}="${id}"`);
        const shown = SHOWN_INLINE.has(tag);
        if (pairs.has(index) && raw.startsWith('</')) {
          if (!finish()) return null;
          if (!shown) token.content = '</span>';
        } else if (pairs.has(index)) {
          const id = begin({ kind: 'html', open: raw });
          token.content = shown ? named(id) : `<span ${SOURCE}="${id}">`;
        } else if (VOID.has(tag) && shown && !raw.startsWith('</')) {
          token.content = named(name({ kind: tag === 'img' ? 'image' : 'atom', raw, html: true }));
        } else token.content = `<span ${SOURCE}="${name({ kind: 'atom', raw })}" hidden></span>`;
      } else return null;
    }
    return open.length ? null : text;
  }

  // ---- What was edited ----

  const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escapeAttribute = (text) => escapeHtml(text).replace(/"/g, '&quot;');
  const plainSpaces = (text) => text.replace(/\u00a0/g, ' ');

  function codeMarkdown(text, kind) {
    if (kind === 'html') return '<code>' + escapeHtml(text) + '</code>';
    const runs = new Set([...text.matchAll(/`+/g)].map(([run]) => run.length));
    let length = 1;
    while (runs.has(length)) length += 1;
    const ticks = '`'.repeat(length);
    const padded = /^`|`$/.test(text) || (/^ .* $/s.test(text) && /[^ ]/.test(text));
    return ticks + (padded ? ' ' + text + ' ' : text) + ticks;
  }

  // For each character of the new text, which one of the old it is, or -1.
  // The browser may turn a wrap or a space into another kind of space.
  function align(before, after) {
    const wraps = (text) => text.split('\n').length;
    const kept = new Int32Array(after.length).fill(-1);
    // It loses a wrap when a space is typed before it, so the text typed there
    // is looked for from the end.
    const wrapLost = wraps(before) !== wraps(after);
    const spaces = wrapLost ? /[\n\u00a0]/g : /\u00a0/g;
    before = before.replace(spaces, ' ');
    after = after.replace(spaces, ' ');
    let start = 0;
    let end = 0;
    const matchStart = () => {
      while (start < before.length - end && start < after.length - end && before[start] === after[start]) { kept[start] = start; start += 1; }
    };
    if (!wrapLost) matchStart();
    while (end < before.length - start && end < after.length - start
        && before[before.length - end - 1] === after[after.length - end - 1]) {
      kept[after.length - end - 1] = before.length - end - 1;
      end += 1;
    }
    if (wrapLost) matchStart();
    const words = (text) => [...text.slice(start, text.length - end).matchAll(/[\p{L}\p{N}]+|\s+|[^]/gu)]
      .map((match) => ({ text: match[0], at: start + match.index }));
    const left = words(before);
    const right = words(after);
    if (!left.length || !right.length || left.length * right.length > 16_000_000) return kept;
    const width = right.length + 1;
    const table = new Uint32Array((left.length + 1) * width);
    for (let i = left.length - 1; i >= 0; i -= 1) {
      for (let j = right.length - 1; j >= 0; j -= 1) {
        table[i * width + j] = left[i].text === right[j].text ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    for (let i = 0, j = 0; i < left.length && j < right.length;) {
      if (left[i].text === right[j].text) {
        for (let at = 0; at < left[i].text.length; at += 1) kept[right[j].at + at] = left[i].at + at;
        i += 1;
        j += 1;
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i += 1;
      else j += 1;
    }
    return kept;
  }

  const MARKS = { B: ['**', 'strong'], STRONG: ['**', 'strong'], I: ['*', 'em'], EM: ['*', 'em'],
    DEL: ['~~', 'del'], S: ['~~', 'del'], STRIKE: ['~~', 'del'] };
  const TAGS = { SUP: 'sup', SUB: 'sub', INS: 'ins', U: 'ins', MARK: 'mark' };
  const WITHOUT_TEXT = new Set(['BR', 'IMG', 'CODE', 'VIDEO', 'IFRAME', 'BUTTON']);

  // The text of a region without its code and its elements that are no text.
  function plainText(element, region) {
    let text = '';
    for (const node of element.childNodes) {
      if (node.nodeType === 3) text += node.data;
      else if (node.nodeType === 1 && region.nodes.get(node.getAttribute(SOURCE))?.kind !== 'atom'
          && (!WITHOUT_TEXT.has(node.tagName) || region.nodes.get(node.getAttribute(SOURCE))?.kind === 'html')) text += plainText(node, region);
    }
    return text;
  }

  function write(element, region, { strict = false, tags = false } = {}) {
    const html = region.kind === 'html';
    const before = region.pieces.map((piece) => piece.text).join('');
    const kept = align(before, plainText(element, region));
    // Text whose source is not the text itself: an entity, an escape, a wrap.
    const special = new Map();
    const inSpecial = new Set();
    let at = 0;
    for (const piece of region.pieces) {
      if (piece.text !== piece.raw) {
        special.set(at, piece);
        for (let i = 0; i < piece.text.length; i += 1) inSpecial.add(at + i);
      }
      at += piece.text.length;
    }
    const escape = (text) => html ? escapeHtml(text)
      : text.replace(/[\\<>`*_[\]~]/g, '\\$&').replace(/&(?=#?\w+;)/g, '\\&');
    const lineBreak = ['heading', 'cell', 'html'].includes(region.kind) ? '<br>' : '  \n';
    let offset = 0;
    const writeText = (data) => {
      let result = '';
      let typed = '';
      const flush = () => {
        result += escape(plainSpaces(typed)).replace(/\r?\n/g, region.preformatted ? '\n' : lineBreak);
        typed = '';
      };
      for (let index = 0; index < data.length;) {
        const old = kept[offset + index];
        const piece = old >= 0 ? special.get(old) : null;
        if (piece) {
          const { length } = piece.text;
          let whole = length > 0 && index + length <= data.length;
          for (let i = 1; whole && i < length; i += 1) whole = kept[offset + index + i] === old + i;
          if (whole) {
            flush();
            result += piece.raw;
            index += length;
            continue;
          }
        }
        if (old < 0 || inSpecial.has(old) || (strict && !html)) typed += data[index];
        else {
          flush();
          result += before[old];
        }
        index += 1;
      }
      flush();
      offset += data.length;
      return result;
    };
    const marked = (value, open, close) => value.replace(/^(\s*)(.*?)(\s*)$/s, (_match, lead, text, trail) =>
      text ? lead + open + text + close + trail : value);
    const writeNode = (node) => {
      if (node.nodeType === 3) return writeText(node.data);
      if (node.nodeType !== 1) return '';
      const entry = region.nodes.get(node.getAttribute(SOURCE));
      const tag = node.tagName;
      if (entry?.kind === 'atom') return entry.raw;
      if (tag === 'CODE' && entry?.kind !== 'html') {
        if (entry && node.textContent === entry.text) return entry.raw;
        const text = plainSpaces(node.textContent).replace(/\n/g, ' ');
        return text ? codeMarkdown(text, region.kind) : '';
      }
      if (tag === 'BR') return lineBreak;
      if (tag === 'IMG') {
        if (entry && !node.hasAttribute('data-mv-changed')) return entry.raw;
        const url = root.markdownVisionReader?.imageMarkdownUrl(node.getAttribute('src')) ?? node.getAttribute('src');
        return html || entry?.html ? `<img alt="${escapeAttribute(node.alt)}" src="${escapeAttribute(url)}">` : `![${escape(node.alt)}](${url})`;
      }
      if (tag === 'VIDEO') return `<video controls src="${escapeAttribute(node.getAttribute('src') || '')}"></video>`;
      if (tag === 'IFRAME') return node.classList.contains('youtube-embed')
        ? `<span><iframe src="${escapeAttribute(node.getAttribute('src') || '')}"></iframe></span>` : '';
      if (tag === 'BUTTON') return '';
      const value = Array.from(node.childNodes, writeNode).join('');
      if (entry?.kind === 'html' && !(tag === 'A' && node.hasAttribute('data-mv-link'))) {
        return value || !entry.inner ? entry.open + value + entry.close : '';
      }
      if (entry?.kind === 'mark') {
        const name = MARKS[tag]?.[1];
        return tags && name ? marked(value, `<${name}>`, `</${name}>`) : marked(value, entry.open, entry.close);
      }
      if (tag === 'A') {
        const href = node.getAttribute('href') || '';
        if (!value) return '';
        if (entry?.kind === 'link' && href === entry.href) {
          if (value === entry.inner) return entry.open + value + entry.close;
          // The text that named the link's address no longer does.
          if (entry.close === ']' || entry.close === '][]') return '[' + value + '][' + entry.inner + ']';
          if (entry.open === '[') return entry.open + value + entry.close;
          return entry.open ? '[' + value + '](' + href + ')' : value;
        }
        // A link the parser made of plain text is plain text.
        if (!entry && !node.hasAttribute('data-mv-link')) return value;
        return html ? `<a href="${escapeAttribute(href)}">${value}</a>`
          : '[' + value + '](' + (/[\s()<>]/.test(href) ? '<' + href.replace(/[<>]/g, encodeURIComponent) + '>' : href) + ')';
      }
      if (MARKS[tag]) {
        const [delimiter, name] = MARKS[tag];
        return html || tags ? marked(value, `<${name}>`, `</${name}>`) : marked(value, delimiter, delimiter);
      }
      if (TAGS[tag]) return value ? `<${TAGS[tag]}>${value}</${TAGS[tag]}>` : '';
      if (tag === 'SPAN' && node.classList.contains('markdown-spoiler')) {
        return value ? `<span class="markdown-spoiler">${value}</span>` : '';
      }
      return (tag === 'DIV' || tag === 'P') && node.previousSibling ? lineBreak + value : value;
    };
    const result = Array.from(element.childNodes, writeNode).join('');
    if (html || region.kind === 'cell') return result;
    // A line left empty would end the paragraph.
    return result.replace(/(?:[ \t]*\n)+[ \t]*(?=\n)/g, '').replace(/^(?:[ \t]*\n)+|\s+$/g, '');
  }

  // What an inline text looks like: its characters and how each is formatted.
  function appearance(element) {
    const names = { B: 'strong', I: 'em', S: 'del', STRIKE: 'del', U: 'ins' };
    const result = [];
    const walk = (node, marks) => {
      if (node.nodeType === 3) {
        for (const char of node.data.replace(/[\s\u00a0]+/g, ' ')) {
          if (char !== ' ') result.push(marks + char);
          else if (result.length && !/[ \n]$/.test(result.at(-1))) result.push(' ');
        }
        return;
      }
      if (node.nodeType !== 1 || node.hidden) return;
      const tag = node.tagName;
      if (tag === 'BR') { while (result.at(-1) === ' ') result.pop(); result.push('\n'); return; }
      if (tag === 'IMG') { result.push(marks + '\u0001'); return; }
      if (node.classList.contains('footnote-ref')) { result.push('\u0002'); return; }
      let name = names[tag] || tag.toLowerCase();
      if (tag === 'SPAN') name = node.classList.contains('markdown-spoiler') ? 'spoiler' : '';
      if (tag === 'A') {
        const href = node.getAttribute('href') || '';
        name = node.hasAttribute(SOURCE) || node.hasAttribute('data-mv-link') ? 'a ' + href : '';
      }
      const next = name && !marks.includes('<' + name + '>')
        ? [...marks.split(/(?<=>)/).filter(Boolean), '<' + name + '>'].sort().join('') : marks;
      for (const child of node.childNodes) walk(child, next);
    };
    for (const node of element.childNodes) walk(node, '');
    return result.join('').trim();
  }

  // The new content of a region. render(markdown) shows a text as the document
  // would, to see that it reads as it was edited.
  function serialize(element, region, render) {
    if (region.kind === 'code') return element.textContent.replace(/\n$/, '');
    const first = write(element, region);
    if (first === region.content || region.kind === 'html' || !render || first.length > 20000) return first;
    const wanted = appearance(element);
    for (const options of [null, { strict: true }, { tags: true }, { strict: true, tags: true }]) {
      const value = options ? write(element, region, options) : first;
      if (appearance(render(value)) === wanted) return value;
    }
    return write(element, region, { strict: true });
  }

  // Text that would begin a list, heading or rule at the start of a line.
  const protectLine = (text) => text.replace(/^([ \t]*)([#+-])(?=[ \t]|$|[#-])/, '$1\\$2')
    .replace(/^([ \t]*\d{1,9})([.)])(?=[ \t]|$)/, '$1\\$2').replace(/^([ \t]*)(=+[ \t]*)$/, '$1\\$2');

  // The source of a region's content: its lines with what precedes them.
  function toSource(content, region) {
    if (region.kind === 'cell') return content.replace(/\|/g, '\\|');
    const lines = content.split('\n');
    const original = region.content.split('\n');
    let same = 0;
    while (same < lines.length && same < original.length && lines[same] === original[same]) same += 1;
    let after = 0;
    while (after < lines.length - same && after < original.length - same
        && lines[lines.length - after - 1] === original[original.length - after - 1]) after += 1;
    const plain = ['code', 'html', 'heading'].includes(region.kind);
    const result = lines.map((line, index) => {
      const old = index < same ? index : index >= lines.length - after ? original.length - (lines.length - index) : -1;
      if (!index) return old === 0 || plain ? line : protectLine(line);
      if (old > 0) {
        const { source, text } = region.lines[old];
        if (old < original.length - 1) return source;
        // What follows the region on its last line is not part of it.
        const textStart = source.length - text.length;
        const from = line ? source.indexOf(line, textStart) : textStart;
        return source.slice(0, (from < 0 ? textStart : from) + line.length);
      }
      const prefix = region.lines[index]?.text.trim() ? region.lines[index].prefix : region.next;
      if (region.kind === 'code') return line ? region.next + line : region.next.trimEnd();
      return prefix + (plain ? line : protectLine(line)).trimStart();
    });
    return (content ? region.lead : '') + result.join('\n');
  }

  // Where a place in a region's source is in its text.
  function textOffsetAt(region, position) {
    const contentAt = (place) => {
      let line = null;
      for (const entry of region.lines) if (entry.start <= place) line = entry;
      return line ? line.at + line.lead + Math.max(0, place - line.start - line.prefix.length) : place;
    };
    let left = contentAt(Math.min(position, region.end)) - contentAt(region.start);
    let text = 0;
    for (const piece of region.pieces) {
      if (left <= 0) break;
      text += piece.raw === piece.text ? Math.min(left, piece.text.length) : left >= piece.raw.length ? piece.text.length : 0;
      left -= piece.raw.length;
    }
    return text;
  }

  // Where a point in an edited region is in the source that it now has.
  function sourceOffsetAt(element, region, setEnd) {
    const mark = '\ue124';
    const copy = element.cloneNode(false);
    const range = element.ownerDocument.createRange();
    for (const after of [false, true]) {
      range.selectNodeContents(element);
      setEnd(range, after);
      if (after) copy.append(mark);
      copy.append(range.cloneContents());
    }
    const content = region.kind === 'code' ? copy.textContent : write(copy, region);
    return toSource(content, region).indexOf(mark);
  }

  root.MarkdownVisionVisualRegions = { REGION, SOURCE, track, mark, write, serialize, toSource, textOffsetAt, sourceOffsetAt,
    protectLine, continuation };
  if (typeof module === 'object' && module.exports) module.exports = root.MarkdownVisionVisualRegions;
})(typeof window === 'undefined' ? globalThis : window);
