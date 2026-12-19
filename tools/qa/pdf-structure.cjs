'use strict';
// Checks a PDF's structure: every cross-reference entry points to its object,
// the page tree is consistent and counts its pages, and every link to a named
// destination resolves to a page of the document. Used to check the PDFs the
// host joins; it reads what that joiner and Chromium write, not every PDF.
const fs = require('fs');

// Reads a file by position, so a PDF of several GB can be checked.
function openFile(file) {
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  const read = (at, length) => {
    const buffer = Buffer.alloc(Math.max(0, Math.min(length, size - at)));
    if (buffer.length) fs.readSync(fd, buffer, 0, buffer.length, at);
    return buffer;
  };
  return { size, read, text: (at, length) => read(at, length).toString('latin1'), close: () => fs.closeSync(fd) };
}

function lex(text, at) {
  const white = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  const delimiter = (c) => '()<>[]{}/%'.includes(String.fromCharCode(c));
  let p = at;
  const next = () => {
    while (p < text.length) {
      const c = text.charCodeAt(p);
      if (white(c)) p += 1;
      else if (c === 37) { while (p < text.length && text[p] !== '\n' && text[p] !== '\r') p += 1; }
      else break;
    }
    if (p >= text.length) return null;
    const start = p;
    const c = text[p];
    if (c === '(') {
      let depth = 0;
      while (p < text.length) {
        const ch = text[p++];
        if (ch === '\\') { p += 1; continue; }
        if (ch === '(') depth += 1;
        else if (ch === ')' && --depth === 0) break;
      }
    } else if (c === '<' || c === '>') {
      if (text[p + 1] === c) p += 2;
      else if (c === '<') { p = text.indexOf('>', p) + 1; } else p += 1;
    } else if ('[]{}'.includes(c)) p += 1;
    else {
      p += 1;
      while (p < text.length && !white(text.charCodeAt(p)) && !delimiter(text.charCodeAt(p))) p += 1;
    }
    return text.slice(start, p);
  };
  const value = () => {
    const token = next();
    if (token === null) throw Object.assign(new Error('unexpected end'), { end: true });
    if (token === '<<') {
      const dict = new Map();
      for (;;) {
        const key = next();
        if (key === '>>') return { dict };
        if (!key?.startsWith('/')) throw new Error(`bad key ${key}`);
        dict.set(key, value());
      }
    }
    if (token === '[') {
      const items = [];
      for (;;) {
        const mark = p;
        if (next() === ']') return { items };
        p = mark;
        items.push(value());
      }
    }
    if (/^\d+$/.test(token)) {
      const mark = p;
      const generation = next();
      if (generation !== null && /^\d+$/.test(generation) && next() === 'R') return { ref: Number(token) };
      p = mark;
    }
    return { token };
  };
  return { next, value, get at() { return p; } };
}

function checkPdf(file) {
  const pdf = openFile(file);
  try { return checkOpenPdf(pdf); } finally { pdf.close(); }
}

function checkOpenPdf(pdf) {
  const problems = [];
  const end = pdf.text(Math.max(0, pdf.size - 1024), 1024);
  const startxref = end.lastIndexOf('startxref');
  const xrefAt = Number(end.slice(startxref + 9).trim().split(/\s+/)[0]);
  const offsets = [];
  let trailer;
  const text = pdf.text(xrefAt, pdf.size - xrefAt);
  const data = pdf.read(xrefAt, pdf.size - xrefAt);
  const xref = lex(text, 0);
  if (text.startsWith('xref')) {
    xref.next();
    for (;;) {
      const token = xref.next();
      if (token === 'trailer') break;
      const first = Number(token);
      const count = Number(xref.next());
      for (let i = 0; i < count; i += 1) {
        const offset = Number(xref.next());
        xref.next();
        if (xref.next() === 'n') offsets[first + i] = offset;
      }
    }
    trailer = xref.value().dict;
  } else {
    xref.next(); xref.next(); xref.next();
    const dict = xref.value().dict;
    trailer = dict;
    const widths = dict.get('/W').items.map((item) => Number(item.token));
    const size = Number(dict.get('/Size').token);
    let at = text.indexOf('stream', xref.at) + 6;
    if (text[at] === '\r') at += 1;
    if (text[at] === '\n') at += 1;
    const entry = widths.reduce((sum, width) => sum + width, 0);
    for (let i = 0; i < size; i += 1) {
      let field = at + i * entry;
      const read = (width) => { let value = 0; for (let j = 0; j < width; j += 1) value = value * 256 + data[field + j]; field += width; return value; };
      const type = read(widths[0]);
      const offset = read(widths[1]);
      read(widths[2]);
      if (type === 1) offsets[i] = offset;
    }
  }
  const load = (number) => {
    const offset = offsets[number];
    if (offset === undefined) { problems.push(`missing object ${number}`); return null; }
    for (let window = 4096; ; window *= 4) {
      const lexer = lex(pdf.text(offset, window), 0);
      try {
        const header = [lexer.next(), lexer.next(), lexer.next()];
        if (Number(header[0]) !== number || header[2] !== 'obj') { problems.push(`object ${number} is not at its offset`); return null; }
        return lexer.value();
      } catch (error) {
        if (!error.end || offset + window >= pdf.size) throw error;
      }
    }
  };
  // Every entry points to its object (a sample of 200,000 in a larger file).
  let inUse = 0;
  const numbers = [];
  for (let number = 1; number < offsets.length; number += 1) if (offsets[number] !== undefined) { inUse += 1; numbers.push(number); }
  const stride = Math.max(1, Math.ceil(numbers.length / 200000));
  for (let i = 0; i < numbers.length; i += stride) {
    const number = numbers[i];
    if (!pdf.text(offsets[number], 24).startsWith(`${number} 0 obj`)) problems.push(`object ${number} is not at its offset`);
  }
  const catalog = load(trailer.get('/Root').ref)?.dict;
  const pageSet = new Set();
  const pages = [];
  const walk = (number, parent, depth) => {
    const node = load(number)?.dict;
    if (!node || depth > 64) { problems.push(`bad page tree node ${number}`); return 0; }
    if (parent !== null && node.get('/Parent')?.ref !== parent) problems.push(`node ${number} has the wrong parent`);
    if (node.get('/Type')?.token === '/Page') { pageSet.add(number); pages.push(number); return 1; }
    let count = 0;
    for (const kid of node.get('/Kids').items) count += walk(kid.ref, number, depth + 1);
    if (Number(node.get('/Count').token) !== count) problems.push(`node ${number} counts ${node.get('/Count').token}, has ${count}`);
    return count;
  };
  const pageCount = walk(catalog.get('/Pages').ref, null, 0);
  const destinations = new Map();
  const destsValue = catalog.get('/Dests');
  const dests = destsValue?.ref ? load(destsValue.ref)?.dict : destsValue?.dict;
  for (const [name, entry] of dests || []) {
    const array = entry.ref ? load(entry.ref) : entry;
    const page = array?.items?.[0]?.ref;
    if (!pageSet.has(page)) problems.push(`destination ${name} is not on a page`);
    destinations.set(name, pages.indexOf(page));
  }
  // Links: to a destination here (/Dest, or a GoTo action), to a destination
  // in another file (GoToR: counted by file and name), or out (URI).
  // names lists the first destinations linked to, and unnamed counts the
  // internal links that give their page themselves, not by a name.
  const links = { internal: 0, resolved: 0, external: 0, unnamed: 0, names: [], unresolved: [], remote: new Map() };
  const internal = (name, index) => {
    links.internal += 1;
    if (links.names.length < 100) links.names.push(name);
    if (destinations.has(name)) links.resolved += 1;
    else links.unresolved.push(`${name} on page ${index + 1}`);
  };
  const direct = (place, index) => {
    links.internal += 1;
    links.unnamed += 1;
    if (pageSet.has(place.items[0]?.ref)) links.resolved += 1;
    else links.unresolved.push(`a place on page ${index + 1}`);
  };
  const placeOf = (value) => { const place = value?.ref ? load(value.ref) : value; return place?.items ? place : null; };
  for (const [index, number] of pages.entries()) {
    const page = load(number).dict;
    if (!page.get('/MediaBox') || !page.get('/Contents')) problems.push(`page ${number} lacks a media box or contents`);
    for (const item of page.get('/Annots')?.items || []) {
      const annotation = item.ref ? load(item.ref)?.dict : item.dict;
      const dest = annotation?.get('/Dest');
      const actionValue = annotation?.get('/A');
      const action = actionValue?.ref ? load(actionValue.ref)?.dict : actionValue?.dict;
      const kind = action?.get('/S')?.token;
      const place = placeOf(dest) || (kind === '/GoTo' ? placeOf(action.get('/D')) : null);
      if (place) direct(place, index);
      else if (dest?.token) internal(dest.token, index);
      else if (kind === '/GoTo' && action.get('/D')?.token) internal(action.get('/D').token, index);
      else if (kind === '/GoToR') {
        const spec = action.get('/F');
        const fileToken = spec?.dict ? spec.dict.get('/F')?.token : spec?.token;
        const file = fileToken?.startsWith('<') ? Buffer.from(fileToken.slice(1, -1), 'hex').toString('utf8')
          : (fileToken || '').slice(1, -1);
        const key = `${file}\n${action.get('/D')?.token}`;
        links.remote.set(key, (links.remote.get(key) || 0) + 1);
      } else if (action) links.external += 1;
    }
  }
  return { pages: pageCount, objects: inUse, bytes: pdf.size, destinations: Object.fromEntries(destinations),
    links, problems };
}

// Checks the parts of one saved document together: each part on its own,
// and every link into another part names one of them and a destination it
// has. Returns the totals and each part's result.
function checkPdfParts(files) {
  const path = require('path');
  const parts = files.map((file) => checkPdf(file));
  const byName = new Map(files.map((file, index) => [path.basename(file), parts[index]]));
  const problems = [];
  const links = { internal: 0, resolved: 0, external: 0, remote: 0, remoteResolved: 0, unresolved: [] };
  parts.forEach((part, index) => {
    for (const problem of part.problems) problems.push(`${path.basename(files[index])}: ${problem}`);
    links.internal += part.links.internal;
    links.resolved += part.links.resolved;
    links.external += part.links.external;
    links.unresolved.push(...part.links.unresolved.map((item) => `${path.basename(files[index])}: ${item}`));
    for (const [key, count] of part.links.remote) {
      const [file, name] = key.split('\n');
      links.remote += count;
      const target = byName.get(file);
      if (target && target !== part && Object.prototype.hasOwnProperty.call(target.destinations, name)) links.remoteResolved += count;
      else links.unresolved.push(`${path.basename(files[index])}: ${name} in ${file}`);
    }
  });
  return { pages: parts.reduce((sum, part) => sum + part.pages, 0), bytes: parts.reduce((sum, part) => sum + part.bytes, 0),
    objects: parts.reduce((sum, part) => sum + part.objects, 0), links, problems, parts };
}

module.exports = { checkPdf, checkPdfParts };

if (require.main === module) {
  const result = checkPdfParts(process.argv.slice(2));
  for (const part of result.parts) part.links.remote = Object.fromEntries(part.links.remote);
  console.log(JSON.stringify(result, null, 1));
}
