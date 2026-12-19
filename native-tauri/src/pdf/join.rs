//! Joins the PDF files WebKit prints for successive parts of a document into
//! one, streaming each to disk as it arrives, so that what is in memory does
//! not grow with the document beyond a few numbers a page.
//!
//! The pages of each file and whatever they use are copied with new object
//! numbers. Destinations are gathered under one dictionary. A file names the
//! placeholder targets it holds for links leaving it: those are dropped, and
//! the links go through an action that `finish` writes once every target is
//! known.
//!
//! Output past `PART_LIMIT` continues in a new file, since common readers
//! cannot open files of 4 GiB: the parts are named from the chosen file
//! ("Notes (part 2 of 6).pdf"), and a link to a target in another part opens
//! that part there.

use std::{
    cell::RefCell,
    collections::{HashMap, HashSet, VecDeque},
    ffi::{OsStr, OsString},
    fs::{self, File},
    io::{self, BufReader, BufWriter, Read, Write},
    path::{Path, PathBuf},
    rc::Rc,
};

type Result<T> = std::result::Result<T, String>;

pub const PART_LIMIT: u64 = 2_000_000_000;
/// The most objects a PDF reader has to accept.
const MAXIMUM_OBJECTS: usize = 8_388_607;
const TREE_KIDS: usize = 32;

#[derive(Clone, Debug, PartialEq)]
enum Value {
    Null,
    /// A number or keyword, as written.
    Token(Vec<u8>),
    /// A string with its delimiters, as written.
    Text(Vec<u8>),
    /// A name's bytes, without the slash and with its escapes decoded.
    Name(Vec<u8>),
    Array(Vec<Value>),
    Dict(Dict),
    /// An object of the file being read.
    Ref(u32),
    /// An object of the file being written.
    New(u32),
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Dict(Vec<(Vec<u8>, Value)>);

impl Dict {
    fn get(&self, key: &str) -> Option<&Value> {
        self.0.iter().find(|(name, _)| name.as_slice() == key.as_bytes()).map(|(_, value)| value)
    }
    fn take(&mut self, key: &str) -> Option<Value> {
        let at = self.0.iter().position(|(name, _)| name.as_slice() == key.as_bytes())?;
        Some(self.0.remove(at).1)
    }
    fn set(&mut self, key: &str, value: Value) {
        self.take(key);
        self.0.push((key.as_bytes().to_vec(), value));
    }
    fn number(&self, key: &str) -> Option<u64> { self.get(key).and_then(Value::number) }
}

impl Value {
    fn name(text: &str) -> Value { Value::Name(text.as_bytes().to_vec()) }
    fn token(text: &str) -> Value { Value::Token(text.as_bytes().to_vec()) }
    fn number(&self) -> Option<u64> {
        match self { Value::Token(text) => parse_number(text), _ => None }
    }
    fn is_name(&self, text: &str) -> bool { matches!(self, Value::Name(name) if name.as_slice() == text.as_bytes()) }
}

/// A destination's name as it is compared: fragments may be escaped.
fn plain(name: &[u8]) -> Vec<u8> { percent_encoding::percent_decode(name).collect() }

fn parse_number(text: &[u8]) -> Option<u64> { std::str::from_utf8(text).ok()?.parse().ok() }

// ---- Reading ----------------------------------------------------------------

struct Lexer<'a> { data: &'a [u8], at: usize }

fn is_space(byte: u8) -> bool { matches!(byte, 0 | 9 | 10 | 12 | 13 | 32) }
fn is_delimiter(byte: u8) -> bool { b"()<>[]{}/%".contains(&byte) }

impl<'a> Lexer<'a> {
    fn new(data: &'a [u8], at: usize) -> Self { Lexer { data, at } }

    /// The next token; empty at the end.
    fn token(&mut self) -> &'a [u8] {
        let data = self.data;
        while self.at < data.len() {
            if is_space(data[self.at]) { self.at += 1; }
            else if data[self.at] == b'%' {
                while self.at < data.len() && !matches!(data[self.at], b'\n' | b'\r') { self.at += 1; }
            } else { break; }
        }
        let start = self.at;
        let Some(&first) = data.get(start) else { return &[] };
        self.at += 1;
        match first {
            b'(' => {
                let mut depth = 1;
                while depth > 0 {
                    match data.get(self.at) {
                        None => { self.at = data.len(); return &[]; }
                        Some(b'\\') => self.at += 1,
                        Some(b'(') => depth += 1,
                        Some(b')') => depth -= 1,
                        _ => {}
                    }
                    self.at += 1;
                }
                self.at = self.at.min(data.len());
            }
            b'<' | b'>' if data.get(self.at) == Some(&first) => self.at += 1,
            b'<' => {
                while self.at < data.len() && data[self.at] != b'>' { self.at += 1; }
                self.at = (self.at + 1).min(data.len());
            }
            b'>' | b'[' | b']' | b'{' | b'}' | b')' => {}
            _ => while self.at < data.len() && !is_space(data[self.at]) && !is_delimiter(data[self.at]) { self.at += 1; },
        }
        &data[start..self.at]
    }

    fn expect(&mut self, token: &str) -> Result<()> {
        let found = self.token();
        if found == token.as_bytes() { return Ok(()); }
        Err(format!("expected {token} before byte {}, found {}", self.at, String::from_utf8_lossy(&found[..found.len().min(40)])))
    }

    fn number(&mut self) -> Result<u64> {
        let token = self.token();
        parse_number(token).ok_or_else(|| format!("expected a number before byte {}", self.at))
    }

    fn value(&mut self, depth: usize) -> Result<Value> {
        if depth > 64 { return Err("values nested too deeply".into()); }
        let token = self.token();
        if matches!(token, b"" | b">>" | b"]" | b"{" | b"}" | b")" | b">") {
            return Err(format!("expected a value before byte {}", self.at));
        }
        if token == b"<<" {
            let mut dict = Dict::default();
            loop {
                let key = self.token();
                if key == b">>" { return Ok(Value::Dict(dict)); }
                if key.first() != Some(&b'/') { return Err(format!("expected a key before byte {}", self.at)); }
                let value = self.value(depth + 1)?;
                dict.0.push((decode_name(key), value));
            }
        }
        if token == b"[" {
            let mut items = Vec::new();
            loop {
                let mark = self.at;
                if self.token() == b"]" { return Ok(Value::Array(items)); }
                self.at = mark;
                items.push(self.value(depth + 1)?);
            }
        }
        if token == b"null" { return Ok(Value::Null); }
        match token[0] {
            b'/' => return Ok(Value::Name(decode_name(token))),
            b'(' | b'<' => return Ok(Value::Text(token.to_vec())),
            _ => {}
        }
        // "12 0 R" is a reference.
        if let Some(number) = parse_number(token).and_then(|number| u32::try_from(number).ok()) {
            let mark = self.at;
            if parse_number(self.token()).is_some() && self.token() == b"R" { return Ok(Value::Ref(number)); }
            self.at = mark;
        }
        Ok(Value::Token(token.to_vec()))
    }
}

fn decode_name(token: &[u8]) -> Vec<u8> {
    let mut name = Vec::with_capacity(token.len());
    let mut at = 1;
    while at < token.len() {
        let escaped = if token[at] == b'#' {
            token.get(at + 1..at + 3).and_then(|digits| std::str::from_utf8(digits).ok())
                .and_then(|digits| u8::from_str_radix(digits, 16).ok())
        } else { None };
        name.push(escaped.unwrap_or(token[at]));
        at += if escaped.is_some() { 3 } else { 1 };
    }
    name
}

/// The bytes of a string token; UTF-16 text becomes UTF-8.
fn decode_text(token: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    let inside = &token[1..token.len().max(2) - 1];
    if token.first() == Some(&b'<') {
        let digits: Vec<u8> = inside.iter().filter_map(|byte| (*byte as char).to_digit(16)).map(|digit| digit as u8).collect();
        bytes.extend(digits.chunks(2).map(|pair| pair[0] * 16 + pair.get(1).copied().unwrap_or(0)));
    } else {
        let mut at = 0;
        while at < inside.len() {
            let byte = inside[at];
            at += 1;
            if byte != b'\\' { bytes.push(byte); continue; }
            let Some(&escaped) = inside.get(at) else { break };
            at += 1;
            match escaped {
                b'n' => bytes.push(b'\n'),
                b'r' => bytes.push(b'\r'),
                b't' => bytes.push(b'\t'),
                b'b' => bytes.push(8),
                b'f' => bytes.push(12),
                b'\n' => {}
                b'\r' => { if inside.get(at) == Some(&b'\n') { at += 1; } }
                b'0'..=b'7' => {
                    let mut code = u32::from(escaped - b'0');
                    for _ in 0..2 {
                        match inside.get(at).copied() {
                            Some(digit) if (b'0'..=b'7').contains(&digit) => code = code * 8 + u32::from(digit - b'0'),
                            _ => break,
                        }
                        at += 1;
                    }
                    bytes.push(code as u8);
                }
                other => bytes.push(other),
            }
        }
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = bytes[2..].chunks_exact(2).map(|pair| u16::from_be_bytes([pair[0], pair[1]])).collect();
        return String::from_utf16_lossy(&units).into_bytes();
    }
    bytes
}

/// The contents of a stream that is not compressed, or compressed as streams
/// of objects and of cross-references are.
fn decode_stream(dict: &Dict, raw: &[u8]) -> Result<Vec<u8>> {
    fn only(value: Option<&Value>) -> Option<&Value> {
        match value { Some(Value::Array(items)) => items.first(), other => other }
    }
    match only(dict.get("Filter")) {
        None => return Ok(raw.to_vec()),
        Some(filter) if filter.is_name("FlateDecode") => {}
        Some(_) => return Err("unsupported stream filter".into()),
    }
    let mut bytes = Vec::new();
    flate2::read::ZlibDecoder::new(raw).read_to_end(&mut bytes).map_err(|error| format!("damaged stream: {error}"))?;
    let Some(Value::Dict(parameters)) = only(dict.get("DecodeParms")) else { return Ok(bytes) };
    match parameters.number("Predictor") {
        None | Some(1) => return Ok(bytes),
        Some(10..=15) => {}
        Some(_) => return Err("unsupported stream predictor".into()),
    }
    // PNG rows of one-byte samples: a filter type, then the row.
    let columns = parameters.number("Columns").unwrap_or(1) as usize;
    let mut rows = Vec::with_capacity(bytes.len());
    let mut above = vec![0u8; columns];
    for row in bytes.chunks_exact(columns + 1) {
        let mut current = vec![0u8; columns];
        for at in 0..columns {
            let (left, corner) = if at > 0 { (current[at - 1], above[at - 1]) } else { (0, 0) };
            let up = above[at];
            let predicted = match row[0] {
                0 => 0,
                1 => left,
                2 => up,
                3 => ((u16::from(left) + u16::from(up)) / 2) as u8,
                4 => {
                    let estimate = i16::from(left) + i16::from(up) - i16::from(corner);
                    let distance = |value: u8| (estimate - i16::from(value)).abs();
                    if distance(left) <= distance(up) && distance(left) <= distance(corner) { left }
                    else if distance(up) <= distance(corner) { up } else { corner }
                }
                _ => return Err("unsupported predictor row".into()),
            };
            current[at] = row[at + 1].wrapping_add(predicted);
        }
        rows.extend_from_slice(&current);
        above = current;
    }
    Ok(rows)
}

#[derive(Clone, Copy)]
enum Place { Free, At(usize), In { stream: u32, index: usize } }

/// An object stream's contents, and where each object starts.
struct Packed { bytes: Vec<u8>, starts: Vec<(u32, usize)> }

/// One printed PDF file.
struct Batch<'a> {
    data: &'a [u8],
    places: Vec<Option<Place>>,
    trailer: Dict,
    packed: RefCell<HashMap<u32, Rc<Packed>>>,
}

impl<'a> Batch<'a> {
    fn open(data: &'a [u8]) -> Result<Self> {
        let marker = data.windows(9).rposition(|window| window == b"startxref").ok_or("no startxref")?;
        let mut batch = Batch { data, places: Vec::new(), trailer: Dict::default(), packed: RefCell::default() };
        let mut next = Some(Lexer::new(data, marker + 9).number()?);
        let mut seen = HashSet::new();
        while let Some(at) = next {
            if !seen.insert(at) { return Err("cross-references form a loop".into()); }
            let at = usize::try_from(at).ok().filter(|at| *at < data.len()).ok_or("bad startxref")?;
            let mut lexer = Lexer::new(data, at);
            let trailer = if lexer.token() == b"xref" { batch.read_table(lexer)? } else { batch.read_reference_stream(at)? };
            if let Some(hybrid) = trailer.number("XRefStm") { batch.read_reference_stream(hybrid as usize)?; }
            next = trailer.number("Prev");
            if batch.trailer.0.is_empty() { batch.trailer = trailer; }
        }
        if batch.trailer.get("Encrypt").is_some() { return Err("encrypted PDF".into()); }
        Ok(batch)
    }

    /// The newest entry for an object comes first.
    fn place(&mut self, number: u64, place: Place) -> Result<()> {
        let number = usize::try_from(number).ok().filter(|number| *number < 50_000_000).ok_or("bad object number")?;
        if self.places.len() <= number { self.places.resize(number + 1, None); }
        if self.places[number].is_none() { self.places[number] = Some(place); }
        Ok(())
    }

    fn read_table(&mut self, mut lexer: Lexer<'a>) -> Result<Dict> {
        loop {
            let token = lexer.token();
            if token == b"trailer" { break; }
            let first = parse_number(token).ok_or("bad cross-reference table")?;
            let count = lexer.number()?;
            for number in first..first.saturating_add(count) {
                let offset = lexer.number()?;
                lexer.number()?;
                let kind = lexer.token();
                if kind == b"n" { self.place(number, Place::At(offset as usize))?; }
                else if kind == b"f" { self.place(number, Place::Free)?; }
                else { return Err("bad cross-reference entry".into()); }
            }
        }
        match lexer.value(0)? { Value::Dict(trailer) => Ok(trailer), _ => Err("bad trailer".into()) }
    }

    fn read_reference_stream(&mut self, at: usize) -> Result<Dict> {
        let (Value::Dict(dict), Some(raw)) = self.object_at(at, None)? else { return Err("bad cross-reference stream".into()) };
        let bytes = decode_stream(&dict, raw)?;
        let widths: Vec<usize> = match dict.get("W") {
            Some(Value::Array(widths)) => widths.iter().filter_map(Value::number).map(|width| width as usize).collect(),
            _ => Vec::new(),
        };
        let row_length: usize = widths.iter().sum();
        if widths.len() != 3 || widths.iter().any(|width| *width > 8) || row_length == 0 {
            return Err("bad cross-reference widths".into());
        }
        let ranges: Vec<u64> = match dict.get("Index") {
            Some(Value::Array(items)) => items.iter().filter_map(Value::number).collect(),
            _ => vec![0, dict.number("Size").ok_or("no cross-reference size")?],
        };
        let mut rows = bytes.chunks_exact(row_length);
        for range in ranges.chunks_exact(2) {
            for number in range[0]..range[0].saturating_add(range[1]) {
                let row = rows.next().ok_or("short cross-reference stream")?;
                let mut fields = [0u64; 3];
                let mut column = 0;
                for (field, width) in fields.iter_mut().zip(&widths) {
                    for byte in &row[column..column + width] { *field = (*field << 8) | u64::from(*byte); }
                    column += width;
                }
                // Without a type column, every entry is in the file.
                let kind = if widths[0] == 0 { 1 } else { fields[0] };
                let place = match kind {
                    1 => Place::At(fields[1] as usize),
                    2 => Place::In { stream: fields[1] as u32, index: fields[2] as usize },
                    _ => Place::Free,
                };
                self.place(number, place)?;
            }
        }
        Ok(dict)
    }

    /// The object written at an offset, with its stream as stored.
    fn object_at(&self, at: usize, number: Option<u32>) -> Result<(Value, Option<&'a [u8]>)> {
        let data: &'a [u8] = self.data;
        let mut lexer = Lexer::new(data, at);
        let found = lexer.number()?;
        if number.is_some_and(|number| u64::from(number) != found) { return Err(format!("object {found} found for another")); }
        lexer.number()?;
        lexer.expect("obj")?;
        let value = lexer.value(0)?;
        let end = lexer.token();
        if end == b"endobj" { return Ok((value, None)); }
        let length = match &value {
            Value::Dict(dict) if end == b"stream" => match dict.get("Length") {
                Some(Value::Ref(length)) => self.load(*length)?.0.number(),
                length => length.and_then(Value::number),
            },
            _ => return Err(format!("object {found} does not end")),
        }.ok_or("bad stream length")? as usize;
        let mut start = lexer.at;
        if data.get(start) == Some(&b'\r') { start += 1; }
        if data.get(start) == Some(&b'\n') { start += 1; }
        let stop = start.checked_add(length).filter(|stop| *stop <= data.len()).ok_or("stream past the end")?;
        Lexer::new(data, stop).expect("endstream")?;
        Ok((value, Some(&data[start..stop])))
    }

    /// An object and its stream. One that is missing or free is null.
    fn load(&self, number: u32) -> Result<(Value, Option<&'a [u8]>)> {
        match self.places.get(number as usize).copied().flatten() {
            None | Some(Place::Free) => Ok((Value::Null, None)),
            Some(Place::At(at)) => self.object_at(at, Some(number)),
            Some(Place::In { stream, index }) => {
                let packed = self.unpack(stream)?;
                let start = packed.starts.get(index).filter(|entry| entry.0 == number)
                    .or_else(|| packed.starts.iter().find(|entry| entry.0 == number))
                    .ok_or("object missing from its stream")?.1;
                let value = Lexer::new(&packed.bytes, start).value(0)?;
                Ok((value, None))
            }
        }
    }

    fn unpack(&self, number: u32) -> Result<Rc<Packed>> {
        if let Some(packed) = self.packed.borrow().get(&number) { return Ok(packed.clone()); }
        let Some(Place::At(at)) = self.places.get(number as usize).copied().flatten() else { return Err("bad object stream".into()) };
        let (Value::Dict(dict), Some(raw)) = self.object_at(at, Some(number))? else { return Err("bad object stream".into()) };
        let bytes = decode_stream(&dict, raw)?;
        let first = dict.number("First").ok_or("bad object stream")? as usize;
        let count = dict.number("N").ok_or("bad object stream")?;
        let mut starts = Vec::new();
        let mut lexer = Lexer::new(&bytes, 0);
        for _ in 0..count {
            let object = lexer.number()? as u32;
            starts.push((object, first + lexer.number()? as usize));
        }
        let packed = Rc::new(Packed { bytes, starts });
        self.packed.borrow_mut().insert(number, packed.clone());
        Ok(packed)
    }

    fn resolve(&self, value: Value) -> Result<Value> {
        match value { Value::Ref(number) => Ok(self.load(number)?.0), value => Ok(value) }
    }

    fn dict(&self, value: Option<&Value>, what: &str) -> Result<Dict> {
        match self.resolve(value.cloned().unwrap_or(Value::Null))? {
            Value::Dict(dict) => Ok(dict),
            _ => Err(format!("no {what}")),
        }
    }

    /// An entry's array; empty when there is none.
    fn take_array(&self, dict: &mut Dict, key: &str) -> Result<Vec<Value>> {
        match self.resolve(dict.take(key).unwrap_or(Value::Null))? {
            Value::Array(items) => Ok(items),
            Value::Null => Ok(Vec::new()),
            _ => Err(format!("bad {key}")),
        }
    }

    /// The pages in order, each with what it inherits from the page tree.
    fn pages(&self, catalog: &Dict) -> Result<Vec<(u32, Dict)>> {
        let Some(Value::Ref(root)) = catalog.get("Pages") else { return Err("no page tree".into()) };
        let mut pages = Vec::new();
        let mut seen = HashSet::new();
        let mut stack = vec![(*root, Dict::default())];
        while let Some((number, inherited)) = stack.pop() {
            if !seen.insert(number) { return Err("the page tree forms a loop".into()); }
            let mut node = self.dict(Some(&Value::Ref(number)), "page tree node")?;
            for key in ["Resources", "MediaBox", "CropBox", "Rotate"] {
                if node.get(key).is_some() { continue; }
                if let Some(value) = inherited.get(key) { node.set(key, value.clone()); }
            }
            if node.get("Kids").is_none() { pages.push((number, node)); continue; }
            for kid in self.take_array(&mut node, "Kids")?.into_iter().rev() {
                let Value::Ref(kid) = kid else { return Err("bad page tree kid".into()) };
                stack.push((kid, node.clone()));
            }
        }
        if pages.is_empty() { return Err("no pages".into()); }
        Ok(pages)
    }

    fn destination(&self, value: Value) -> Result<Value> {
        match self.resolve(value)? {
            Value::Dict(mut dict) => self.resolve(dict.take("D").unwrap_or(Value::Null)),
            value => Ok(value),
        }
    }

    /// The named destinations: a dictionary of names, or a tree of strings.
    fn destinations(&self, catalog: &Dict) -> Result<Vec<(Vec<u8>, Value)>> {
        let mut found = Vec::new();
        if let Some(dests) = catalog.get("Dests") {
            for (name, value) in self.dict(Some(dests), "destinations")?.0 { found.push((name, self.destination(value)?)); }
        }
        if catalog.get("Names").is_some() {
            let mut names = self.dict(catalog.get("Names"), "names")?;
            let mut stack: Vec<Value> = names.take("Dests").into_iter().collect();
            let mut nodes = 0;
            while let Some(node) = stack.pop() {
                nodes += 1;
                if nodes > 1_000_000 { return Err("bad destinations".into()); }
                let mut node = self.dict(Some(&node), "destinations")?;
                stack.extend(self.take_array(&mut node, "Kids")?);
                let mut items = self.take_array(&mut node, "Names")?.into_iter();
                while let (Some(name), Some(value)) = (items.next(), items.next()) {
                    if let Value::Text(name) = self.resolve(name)? { found.push((decode_text(&name), self.destination(value)?)); }
                }
            }
        }
        Ok(found)
    }

    /// Takes the name of the destination a link goes to, when it has one.
    fn take_link_name(&self, link: &mut Dict) -> Result<Option<Vec<u8>>> {
        fn name(value: Value) -> Option<Vec<u8>> {
            match value {
                Value::Name(name) => Some(name),
                Value::Text(text) => Some(decode_text(&text)),
                _ => None,
            }
        }
        if let Some(target) = link.get("Dest").cloned() {
            let found = name(self.resolve(target)?);
            if found.is_some() { link.take("Dest"); }
            return Ok(found);
        }
        let Some(action) = link.get("A").cloned() else { return Ok(None) };
        let Value::Dict(mut action) = self.resolve(action)? else { return Ok(None) };
        if !action.get("S").is_some_and(|kind| kind.is_name("GoTo")) { return Ok(None); }
        let found = name(self.resolve(action.take("D").unwrap_or(Value::Null))?);
        if found.is_some() { link.take("A"); }
        Ok(found)
    }

    /// The place a link inside the file goes to: a name, or a page and a
    /// position on it. Null for other links.
    fn link_place(&self, link: &Dict) -> Result<Value> {
        if let Some(target) = link.get("Dest") { return self.resolve(target.clone()); }
        let Some(Value::Dict(action)) = link.get("A").cloned().map(|action| self.resolve(action)).transpose()? else { return Ok(Value::Null) };
        if !action.get("S").is_some_and(|kind| kind.is_name("GoTo")) { return Ok(Value::Null); }
        self.resolve(action.get("D").cloned().unwrap_or(Value::Null))
    }

    /// Takes the list of `count` links off the end of the file. It is on
    /// pages of its own, one link to a line. Returns the links' places.
    fn take_link_list(&self, pages: &mut Vec<(u32, Dict)>, count: usize) -> Result<Vec<Value>> {
        let mut taken = Vec::new();
        let mut found = 0;
        while found < count {
            let Some((_, mut page)) = pages.pop() else { break };
            let mut links = Vec::new();
            for annotation in self.take_array(&mut page, "Annots")? {
                let Value::Dict(mut link) = self.resolve(annotation)? else { continue };
                let place = self.link_place(&link)?;
                let mut top = f64::MIN;
                for edge in self.take_array(&mut link, "Rect")?.into_iter().skip(1).step_by(2) {
                    let mut text = Vec::new();
                    write_value(&self.resolve(edge)?, &mut text);
                    let edge = std::str::from_utf8(&text).ok().and_then(|text| text.trim().parse::<f64>().ok()).ok_or("a bad link")?;
                    top = top.max(edge);
                }
                links.push((top, place));
            }
            links.sort_by(|one, other| other.0.total_cmp(&one.0));
            found += links.len();
            taken.push(links);
        }
        if found != count || pages.is_empty() { return Err(format!("{found} of {count} listed links")); }
        Ok(taken.into_iter().rev().flatten().map(|(_, place)| place).collect())
    }
}

/// A place to compare: the page's number and the position as written.
fn place_key(place: &Value) -> String { format!("{place:?}") }

// ---- Writing ----------------------------------------------------------------

fn write_name(name: &[u8], out: &mut Vec<u8>) {
    out.push(b'/');
    for &byte in name {
        if byte > 32 && byte < 127 && byte != b'#' && !is_delimiter(byte) { out.push(byte); }
        else { out.extend_from_slice(format!("#{byte:02X}").as_bytes()); }
    }
}

fn write_value(value: &Value, out: &mut Vec<u8>) {
    match value {
        Value::Null | Value::Ref(_) => out.extend_from_slice(b"null"),
        Value::Token(text) | Value::Text(text) => out.extend_from_slice(text),
        Value::Name(name) => write_name(name, out),
        Value::New(number) => out.extend_from_slice(format!("{number} 0 R").as_bytes()),
        Value::Array(items) => {
            out.push(b'[');
            for (at, item) in items.iter().enumerate() {
                if at > 0 { out.push(b' '); }
                write_value(item, out);
            }
            out.push(b']');
        }
        Value::Dict(dict) => {
            out.extend_from_slice(b"<<");
            for (key, value) in &dict.0 {
                write_name(key, out);
                out.push(b' ');
                write_value(value, out);
                out.push(b'\n');
            }
            out.extend_from_slice(b">>");
        }
    }
}

/// A node of the page tree: its number, its pages, and its kids' numbers.
type Node = (u32, u64, Vec<u32>);

/// One output file while it is written.
struct Part {
    path: PathBuf,
    names_path: PathBuf,
    file: BufWriter<File>,
    /// The destinations, as they go into their dictionary.
    names: BufWriter<File>,
    position: u64,
    offsets: Vec<u64>,
    /// One a batch.
    nodes: Vec<Node>,
    has_names: bool,
    /// Actions for links that leave their batch, by destination.
    actions: HashMap<Vec<u8>, u32>,
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path);
    name.push(suffix);
    name.into()
}

impl Part {
    fn create(path: PathBuf) -> io::Result<Self> {
        let names_path = with_suffix(&path, ".dests");
        let file = BufWriter::with_capacity(1 << 20, File::create(&path)?);
        let names = BufWriter::new(File::create(&names_path)?);
        let mut part = Part {
            path, names_path, file, names, position: 0, offsets: vec![0], nodes: Vec::new(), has_names: false, actions: HashMap::new(),
        };
        part.write(b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")?;
        Ok(part)
    }
    fn allocate(&mut self) -> u32 {
        self.offsets.push(0);
        (self.offsets.len() - 1) as u32
    }
    fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.position += bytes.len() as u64;
        self.file.write_all(bytes)
    }
    fn object(&mut self, number: u32, value: &Value, stream: Option<&[u8]>) -> io::Result<()> {
        self.offsets[number as usize] = self.position;
        let mut text = format!("{number} 0 obj\n").into_bytes();
        write_value(value, &mut text);
        self.write(&text)?;
        if let Some(stream) = stream {
            self.write(b"\nstream\n")?;
            self.write(stream)?;
            self.write(b"\nendstream")?;
        }
        self.write(b"\nendobj\n")
    }
    /// The action object for links to a destination outside their batch.
    fn action(&mut self, name: Vec<u8>) -> u32 {
        if let Some(action) = self.actions.get(&name).copied() { return action; }
        let action = self.allocate();
        self.actions.insert(name, action);
        action
    }
}

/// Gives the objects a value refers to their numbers in the new file.
fn renumber(value: &mut Value, map: &mut HashMap<u32, u32>, queue: &mut VecDeque<u32>, part: &mut Part) {
    match value {
        Value::Ref(number) => {
            let old = *number;
            let new = match map.get(&old).copied() {
                Some(new) => new,
                None => {
                    let new = part.allocate();
                    map.insert(old, new);
                    queue.push_back(old);
                    new
                }
            };
            *value = Value::New(new);
        }
        Value::Array(items) => for item in items { renumber(item, map, queue, part); },
        Value::Dict(dict) => for (_, item) in &mut dict.0 { renumber(item, map, queue, part); },
        _ => {}
    }
}

pub struct Joiner {
    target: PathBuf,
    parts: Vec<Part>,
    part_limit: u64,
    /// The part that has each destination.
    defined_in: HashMap<Vec<u8>, usize>,
    pages: u64,
}

fn failed(error: io::Error) -> String { format!("could not write the PDF file: {error}") }

impl Joiner {
    /// Starts writing beside `target`; `finish` moves the result there.
    pub fn begin(target: &Path, part_limit: u64) -> Result<Self> {
        let mut joiner = Joiner { target: target.into(), parts: Vec::new(), part_limit, defined_in: HashMap::new(), pages: 0 };
        joiner.start_part()?;
        Ok(joiner)
    }

    pub fn pages(&self) -> u64 { self.pages }

    fn start_part(&mut self) -> Result<()> {
        let suffix = if self.parts.is_empty() { ".partial".to_string() } else { format!(".part{}.partial", self.parts.len() + 1) };
        self.parts.push(Part::create(with_suffix(&self.target, &suffix)).map_err(failed)?);
        Ok(())
    }

    /// Appends a file's pages and returns how many. Destinations named in
    /// `placeholders` are dropped from it. `listed` names the links of the
    /// list at its end (see take_link_list), which is dropped too: where
    /// WebKit writes a link's place without its name, the list tells it.
    pub fn add(&mut self, data: &[u8], placeholders: &HashSet<Vec<u8>>, listed: &[Vec<u8>]) -> Result<u64> {
        let batch = Batch::open(data)?;
        let catalog = batch.dict(batch.trailer.get("Root"), "catalog")?;
        let mut pages = batch.pages(&catalog)?;
        let mut destinations = batch.destinations(&catalog)?;
        let placeholders: HashSet<Vec<u8>> = placeholders.iter().map(|name| plain(name)).collect();
        let mut leaving: HashMap<String, Vec<u8>> = HashMap::new();
        let places = batch.take_link_list(&mut pages, listed.len())?;
        for (name, place) in listed.iter().map(|name| plain(name)).zip(places) {
            if !matches!(place, Value::Array(_)) { continue; }
            if placeholders.contains(&name) { leaving.insert(place_key(&place), name); }
            else { destinations.push((name, place)); }
        }
        let full = self.parts.last()
            .is_some_and(|part| !part.nodes.is_empty() && part.position + data.len() as u64 > self.part_limit);
        if full { self.start_part()?; }
        let index = self.parts.len() - 1;
        let part = &mut self.parts[index];

        let node = part.allocate();
        let mut map: HashMap<u32, u32> = HashMap::new();
        let mut queue = VecDeque::new();
        let mut kids = Vec::with_capacity(pages.len());
        for (number, _) in &pages {
            let new = part.allocate();
            map.insert(*number, new);
            kids.push(new);
        }
        let count = pages.len() as u64;
        part.nodes.push((node, count, kids));
        for (number, mut page) in pages {
            // The tagged structure is not kept.
            for key in ["Parent", "StructParents", "Tabs"] { page.take(key); }
            page.set("Parent", Value::New(node));
            // Annotations go inside their page, to spare objects.
            let mut annotations = Vec::new();
            for annotation in batch.take_array(&mut page, "Annots")? {
                let Value::Dict(mut annotation) = batch.resolve(annotation)? else { continue };
                for key in ["P", "StructParent", "Popup", "Parent"] { annotation.take(key); }
                if let Some(name) = batch.take_link_name(&mut annotation)?.map(|name| plain(&name)) {
                    if placeholders.contains(&name) { annotation.set("A", Value::New(part.action(name))); }
                    else { annotation.set("Dest", Value::Name(name)); }
                } else if !leaving.is_empty() {
                    if let Some(name) = leaving.get(&place_key(&batch.link_place(&annotation)?)).cloned() {
                        annotation.take("Dest");
                        annotation.set("A", Value::New(part.action(name)));
                    }
                }
                annotations.push(Value::Dict(annotation));
            }
            if !annotations.is_empty() { page.set("Annots", Value::Array(annotations)); }
            let mut page = Value::Dict(page);
            renumber(&mut page, &mut map, &mut queue, part);
            part.object(map[&number], &page, None).map_err(failed)?;
        }
        for (name, mut place) in destinations {
            let name = plain(&name);
            if placeholders.contains(&name) || !matches!(place, Value::Array(_)) || self.defined_in.get(&name) == Some(&index) { continue; }
            renumber(&mut place, &mut map, &mut queue, part);
            let mut line = Vec::new();
            write_name(&name, &mut line);
            line.push(b' ');
            write_value(&place, &mut line);
            line.push(b'\n');
            part.names.write_all(&line).map_err(failed)?;
            part.has_names = true;
            self.defined_in.entry(name).or_insert(index);
        }
        while let Some(number) = queue.pop_front() {
            let (mut value, stream) = batch.load(number)?;
            renumber(&mut value, &mut map, &mut queue, part);
            part.object(map[&number], &value, stream).map_err(failed)?;
        }
        if part.offsets.len() > MAXIMUM_OBJECTS { return Err("too many objects for one PDF".into()); }
        self.pages += count;
        Ok(count)
    }

    /// Completes the parts and moves them into place. With more than one,
    /// each file and title is `pattern` with {name}, {part} and {count}
    /// filled in. Returns the files.
    pub fn finish(mut self, title: &str, pattern: &str) -> Result<Vec<PathBuf>> {
        if self.pages == 0 { return Err("no pages".into()); }
        let pattern = if pattern.contains("{part}") { pattern } else { "{name} (part {part} of {count})" };
        let count = self.parts.len();
        let fill = |name: &str, part: usize| pattern.replace("{part}", &(part + 1).to_string())
            .replace("{count}", &count.to_string()).replace("{name}", name);
        let text = |part: Option<&OsStr>| part.unwrap_or_default().to_string_lossy().into_owned();
        let names: Vec<String> = if count == 1 { vec![text(self.target.file_name())] } else {
            let stem = text(self.target.file_stem());
            let extension = self.target.extension().map(|extension| format!(".{}", extension.to_string_lossy())).unwrap_or_default();
            (0..count).map(|part| {
                let mut name = fill(&stem, part);
                name.retain(|letter| !letter.is_control() && !"<>:\"/\\|?*".contains(letter));
                name + &extension
            }).collect()
        };
        for index in 0..count {
            let title = if count == 1 { title.to_string() } else { fill(title, index) };
            self.finish_part(index, &title, &names)?;
        }
        let files: Vec<PathBuf> = if count == 1 { vec![self.target.clone()] } else {
            names.iter().map(|name| self.target.with_file_name(name)).collect()
        };
        for (at, (part, file)) in self.parts.iter().zip(&files).enumerate() {
            if let Err(error) = fs::rename(&part.path, file) {
                for moved in &files[..at] { let _ = fs::remove_file(moved); }
                return Err(failed(error));
            }
        }
        Ok(files)
    }

    fn finish_part(&mut self, index: usize, title: &str, names: &[String]) -> Result<()> {
        let part = &mut self.parts[index];
        // The batches' nodes under a tree of 32-kid nodes.
        let mut level: Vec<Node> = std::mem::take(&mut part.nodes);
        let root = loop {
            let last = level.len() == 1;
            let mut upper: Vec<Node> = Vec::new();
            for group in level.chunks(TREE_KIDS) {
                let parent = if last { None } else { Some(part.allocate()) };
                for (number, pages, kids) in group {
                    let mut node = Dict::default();
                    node.set("Type", Value::name("Pages"));
                    node.set("Count", Value::token(&pages.to_string()));
                    node.set("Kids", Value::Array(kids.iter().map(|kid| Value::New(*kid)).collect()));
                    if let Some(parent) = parent { node.set("Parent", Value::New(parent)); }
                    part.object(*number, &Value::Dict(node), None).map_err(failed)?;
                }
                if let Some(parent) = parent {
                    upper.push((parent, group.iter().map(|node| node.1).sum(), group.iter().map(|node| node.0).collect()));
                }
            }
            if last { break level[0].0; }
            level = upper;
        };
        for (name, number) in std::mem::take(&mut part.actions) {
            let mut action = Dict::default();
            match self.defined_in.get(&name).copied().filter(|defined| *defined != index) {
                Some(other) => {
                    let mut file = Dict::default();
                    file.set("Type", Value::name("Filespec"));
                    file.set("F", Value::Text(hex(names[other].as_bytes())));
                    file.set("UF", Value::Text(utf16(&names[other])));
                    action.set("S", Value::name("GoToR"));
                    action.set("F", Value::Dict(file));
                    action.set("NewWindow", Value::token("false"));
                }
                None => action.set("S", Value::name("GoTo")),
            }
            action.set("D", Value::Name(name));
            part.object(number, &Value::Dict(action), None).map_err(failed)?;
        }
        let mut catalog = Dict::default();
        catalog.set("Type", Value::name("Catalog"));
        catalog.set("Pages", Value::New(root));
        part.names.flush().map_err(failed)?;
        if part.has_names {
            let number = part.allocate();
            part.offsets[number as usize] = part.position;
            part.write(format!("{number} 0 obj\n<<\n").as_bytes()).map_err(failed)?;
            let mut names = BufReader::new(File::open(&part.names_path).map_err(failed)?);
            let copied = io::copy(&mut names, &mut part.file).map_err(failed)?;
            part.position += copied;
            part.write(b">>\nendobj\n").map_err(failed)?;
            catalog.set("Dests", Value::New(number));
        }
        let mut information = Dict::default();
        information.set("Producer", Value::Text(b"(Markdown Vision)".to_vec()));
        information.set("Title", Value::Text(utf16(title)));
        let information_number = part.allocate();
        part.object(information_number, &Value::Dict(information), None).map_err(failed)?;
        let mut preferences = Dict::default();
        preferences.set("DisplayDocTitle", Value::token("true"));
        catalog.set("ViewerPreferences", Value::Dict(preferences));
        let root = part.allocate();
        part.object(root, &Value::Dict(catalog), None).map_err(failed)?;
        let at = part.position;
        let offsets = std::mem::take(&mut part.offsets);
        let size = offsets.len();
        part.write(format!("xref\n0 {size}\n0000000000 65535 f\r\n").as_bytes()).map_err(failed)?;
        for offset in &offsets[1..] { part.write(format!("{offset:010} 00000 n\r\n").as_bytes()).map_err(failed)?; }
        part.write(format!("trailer\n<</Size {size}\n/Root {root} 0 R\n/Info {information_number} 0 R>>\nstartxref\n{at}\n%%EOF\n").as_bytes())
            .map_err(failed)?;
        part.file.flush().map_err(failed)?;
        let _ = fs::remove_file(&part.names_path);
        Ok(())
    }
}

impl Drop for Joiner {
    /// Deletes what was written and not moved into place.
    fn drop(&mut self) {
        for part in &self.parts {
            let _ = fs::remove_file(&part.path);
            let _ = fs::remove_file(&part.names_path);
        }
    }
}

fn hex(bytes: &[u8]) -> Vec<u8> {
    let mut text = vec![b'<'];
    for byte in bytes { text.extend_from_slice(format!("{byte:02X}").as_bytes()); }
    text.push(b'>');
    text
}

fn utf16(text: &str) -> Vec<u8> {
    let mut bytes = vec![0xFE, 0xFF];
    for unit in text.encode_utf16() { bytes.extend_from_slice(&unit.to_be_bytes()); }
    hex(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(contents: u32, annotations: &str) -> String {
        format!("<</Type /Page /Parent 2 0 R /StructParents 0 /Contents {contents} 0 R /Annots [{annotations}]>>")
    }

    /// A file of one page with a target and two links: classic
    /// cross-references, destinations in a dictionary, links by name.
    fn classic(text: &str, target: &str, links: [&str; 2]) -> Vec<u8> {
        let stream = format!("<</Length {}>>\nstream\n{text}\nendstream", text.len());
        let link = |name: &str| format!("<</Type /Annot /Subtype /Link /P 3 0 R /Rect [0 0 9 9] /Dest /{name}>>");
        let objects = [
            "<</Type /Catalog /Pages 2 0 R /Dests 7 0 R /StructTreeRoot 8 0 R>>".to_string(),
            "<</Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 800] /Resources <</Font <</F 9 0 R>>>>>>".to_string(),
            page(4, "5 0 R 6 0 R"), stream, link(links[0]), link(links[1]),
            format!("<</{target} [3 0 R /XYZ 0 700 0] /gone [3 0 R /XYZ 0 0 0]>>"),
            "<</Type /StructTreeRoot>>".to_string(),
            "<</Type /Font /BaseFont /Test>>".to_string(),
        ];
        let mut file = b"%PDF-1.4\n".to_vec();
        let mut table = String::from("0000000000 65535 f\r\n");
        for (at, object) in objects.iter().enumerate() {
            table += &format!("{:010} 00000 n\r\n", file.len());
            file.extend_from_slice(format!("{} 0 obj\n{object}\nendobj\n", at + 1).as_bytes());
        }
        let at = file.len();
        file.extend_from_slice(format!("xref\n0 10\n{table}trailer\n<</Size 10 /Root 1 0 R>>\nstartxref\n{at}\n%%EOF\n").as_bytes());
        file
    }

    fn compressed(bytes: &[u8]) -> Vec<u8> {
        let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(bytes).unwrap();
        encoder.finish().unwrap()
    }

    /// The same page as newer writers store it: objects in a compressed
    /// stream, a cross-reference stream with predicted rows, destinations in
    /// a tree of strings, and links through actions.
    fn packed(text: &str, target: &str, link: &str) -> Vec<u8> {
        let objects = [
            (1, "<</Type /Catalog /Pages 2 0 R /Names <</Dests 6 0 R>>>>".to_string()),
            (2, "<</Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 800]>>".to_string()),
            (3, page(4, "5 0 R")),
            (5, format!("<</Type /Annot /Subtype /Link /A <</S /GoTo /D ({link})>>>>")),
            (6, format!("<</Names [({target}) <</D [3 0 R /XYZ 0 700 0]>>]>>")),
        ];
        let (mut index, mut body) = (String::new(), String::new());
        for (number, object) in &objects {
            index += &format!("{number} {} ", body.len());
            body += object;
            body.push(' ');
        }
        let mut file = b"%PDF-1.7\n".to_vec();
        let contents_at = file.len();
        file.extend_from_slice(format!("4 0 obj\n<</Length {}>>\nstream\n{text}\nendstream\nendobj\n", text.len()).as_bytes());
        let stream_at = file.len();
        let stream = compressed(format!("{index}{body}").as_bytes());
        file.extend_from_slice(format!("7 0 obj\n<</Type /ObjStm /N 5 /First {} /Filter /FlateDecode /Length {}>>\nstream\n",
            index.len(), stream.len()).as_bytes());
        file.extend_from_slice(&stream);
        file.extend_from_slice(b"\nendstream\nendobj\n");
        let at = file.len();
        let row = |kind: u8, value: usize, index: u8| [kind, (value >> 8) as u8, value as u8, index];
        let rows = [row(0, 0, 0), row(2, 7, 0), row(2, 7, 1), row(2, 7, 2), row(1, contents_at, 0), row(2, 7, 3), row(2, 7, 4),
            row(1, stream_at, 0), row(1, at, 0)];
        let mut above = [0u8; 4];
        let mut predicted = Vec::new();
        for row in rows {
            predicted.push(2);
            for (byte, up) in row.iter().zip(above) { predicted.push(byte.wrapping_sub(up)); }
            above = row;
        }
        let references = compressed(&predicted);
        file.extend_from_slice(format!("8 0 obj\n<</Type /XRef /Size 9 /Root 1 0 R /W [1 2 1] /Filter /FlateDecode \
            /DecodeParms <</Predictor 12 /Columns 4>> /Length {}>>\nstream\n", references.len()).as_bytes());
        file.extend_from_slice(&references);
        file.extend_from_slice(format!("\nendstream\nendobj\nstartxref\n{at}\n%%EOF\n").as_bytes());
        file
    }

    fn placeholders(names: &[&str]) -> HashSet<Vec<u8>> { names.iter().map(|name| name.as_bytes().to_vec()).collect() }

    /// Each page's text, and where each of its links goes: "page 1", or the
    /// file it opens.
    fn read(file: &Path) -> Vec<(String, Vec<String>)> {
        let data = fs::read(file).unwrap();
        let batch = Batch::open(&data).unwrap();
        let catalog = batch.dict(batch.trailer.get("Root"), "catalog").unwrap();
        let pages = batch.pages(&catalog).unwrap();
        let destinations: HashMap<_, _> = batch.destinations(&catalog).unwrap().into_iter().collect();
        assert!(!destinations.contains_key(&b"gone"[..]), "placeholders are dropped");
        let numbers: Vec<u32> = pages.iter().map(|page| page.0).collect();
        pages.into_iter().map(|(_, mut page)| {
            assert!(page.get("MediaBox").is_some(), "inherited entries are kept");
            let Some(Value::Ref(contents)) = page.get("Contents") else { panic!("no contents") };
            let text = String::from_utf8(batch.load(*contents).unwrap().1.unwrap().to_vec()).unwrap();
            let links = batch.take_array(&mut page, "Annots").unwrap().into_iter().map(|link| {
                let Value::Dict(mut link) = link else { panic!("bad link") };
                if let Some(action) = link.get("A") {
                    let action = batch.dict(Some(action), "action").unwrap();
                    if let Some(Value::Dict(file)) = action.get("F") {
                        let Some(Value::Text(name)) = file.get("UF") else { panic!("no file") };
                        return String::from_utf8(decode_text(name)).unwrap();
                    }
                }
                let name = batch.take_link_name(&mut link).unwrap().expect("a named link");
                match destinations.get(&name) {
                    Some(Value::Array(place)) => match place[0] {
                        Value::Ref(number) => format!("page {}", numbers.iter().position(|page| *page == number).unwrap() + 1),
                        _ => panic!("bad destination"),
                    },
                    _ => "nowhere".into(),
                }
            }).collect();
            (text, links)
        }).collect()
    }

    #[test]
    fn joins_batches_and_links_across_them() {
        let folder = tempfile::tempdir().unwrap();
        let target = folder.path().join("Notes.pdf");
        let mut joiner = Joiner::begin(&target, PART_LIMIT).unwrap();
        assert_eq!(joiner.add(&classic("one", "a", ["a", "gone"]), &placeholders(&["gone"]), &[]), Ok(1));
        // The second batch links back to "a" in the first.
        assert_eq!(joiner.add(&packed("two", "b#c", "a"), &placeholders(&["a"]), &[]), Ok(1));
        assert_eq!(joiner.add(&classic("three", "c", ["b#2523c", "c"]), &placeholders(&["b%23c", "gone"]), &[]), Ok(1));
        assert_eq!(joiner.finish("Notes", ""), Ok(vec![target.clone()]));
        assert_eq!(read(&target), vec![
            ("one".into(), vec!["page 1".into(), "nowhere".into()]),
            ("two".into(), vec!["page 1".into()]),
            ("three".into(), vec!["page 2".into(), "page 3".into()]),
        ]);
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1, "nothing is left beside the file");
    }

    /// Two pages as macOS writes them: links have places and no names. The
    /// second page is the list of links, given out of order.
    fn placed(text: &str, links: [&str; 2], listed: [&str; 2]) -> Vec<u8> {
        let place = |name: &str| if name == "here" { "[3 0 R /XYZ 0 700 0]".to_string() } else { "[5 0 R /XYZ 0 790 0]".to_string() };
        let link = |name: &str, y: u32| format!("<</Type /Annot /Subtype /Link /Rect [0 {y} 9 {}.5] /Dest {}>>", y + 9, place(name));
        let objects = [
            "<</Type /Catalog /Pages 2 0 R>>".to_string(),
            "<</Type /Pages /Count 2 /Kids [3 0 R 5 0 R] /MediaBox [0 0 600 800]>>".to_string(),
            page(4, &format!("{} {}", link(links[0], 500), link(links[1], 400))),
            format!("<</Length {}>>\nstream\n{text}\nendstream", text.len()),
            page(4, &format!("{} {}", link(listed[1], 700), link(listed[0], 780))),
        ];
        let mut file = b"%PDF-1.3\n".to_vec();
        let mut table = String::from("0000000000 65535 f\r\n");
        for (at, object) in objects.iter().enumerate() {
            table += &format!("{:010} 00000 n\r\n", file.len());
            file.extend_from_slice(format!("{} 0 obj\n{object}\nendobj\n", at + 1).as_bytes());
        }
        let at = file.len();
        file.extend_from_slice(format!("xref\n0 6\n{table}trailer\n<</Size 6 /Root 1 0 R>>\nstartxref\n{at}\n%%EOF\n").as_bytes());
        file
    }

    #[test]
    fn links_batches_whose_links_have_no_names() {
        let folder = tempfile::tempdir().unwrap();
        let target = folder.path().join("Notes.pdf");
        let mut joiner = Joiner::begin(&target, PART_LIMIT).unwrap();
        let names = |names: [&str; 2]| names.map(|name| name.as_bytes().to_vec());
        // The first batch has "a" and links on to "b"; the second the reverse.
        assert_eq!(joiner.add(&placed("one", ["there", "here"], ["here", "there"]), &placeholders(&["b"]), &names(["a", "b"])), Ok(1));
        assert_eq!(joiner.add(&placed("two", ["there", "here"], ["there", "here"]), &placeholders(&["a"]), &names(["a", "b"])), Ok(1));
        assert!(joiner.add(&placed("bad", ["there", "here"], ["here", "there"]), &placeholders(&[]), &[vec![b'a']]).is_err());
        joiner.finish("Notes", "").unwrap();
        let data = fs::read(&target).unwrap();
        let batch = Batch::open(&data).unwrap();
        let catalog = batch.dict(batch.trailer.get("Root"), "catalog").unwrap();
        let destinations: HashMap<_, _> = batch.destinations(&catalog).unwrap().into_iter().collect();
        let pages = batch.pages(&catalog).unwrap();
        let numbers: Vec<u32> = pages.iter().map(|page| page.0).collect();
        let links: Vec<Vec<usize>> = pages.into_iter().map(|(_, mut page)| batch.take_array(&mut page, "Annots").unwrap().into_iter().map(|link| {
            let Value::Dict(link) = link else { panic!("bad link") };
            let place = match batch.link_place(&link).unwrap() {
                Value::Name(name) => destinations[&name].clone(),
                Value::Text(text) => destinations[&decode_text(&text)].clone(),
                place => place,
            };
            let Value::Array(place) = place else { panic!("no place") };
            let Value::Ref(number) = place[0] else { panic!("no page") };
            numbers.iter().position(|page| *page == number).unwrap() + 1
        }).collect()).collect();
        assert_eq!(links, [[2, 1], [1, 2]]);
    }

    #[test]
    fn continues_in_parts_past_the_limit() {
        let folder = tempfile::tempdir().unwrap();
        let mut joiner = Joiner::begin(&folder.path().join("Nötes.pdf"), 10).unwrap();
        joiner.add(&classic("one", "a", ["a", "b"]), &placeholders(&["b", "gone"]), &[]).unwrap();
        joiner.add(&classic("two", "b", ["a", "b"]), &placeholders(&["a", "gone"]), &[]).unwrap();
        let files = joiner.finish("Nötes", "{name} ({part}/{count})").unwrap();
        let names: Vec<_> = files.iter().map(|file| file.file_name().unwrap().to_str().unwrap()).collect();
        assert_eq!(names, ["Nötes (12).pdf", "Nötes (22).pdf"]);
        assert_eq!(read(&files[0]), vec![("one".into(), vec!["page 1".into(), "Nötes (22).pdf".into()])]);
        assert_eq!(read(&files[1]), vec![("two".into(), vec!["Nötes (12).pdf".into(), "page 1".into()])]);
    }

    #[test]
    fn makes_a_balanced_tree_of_many_batches() {
        let folder = tempfile::tempdir().unwrap();
        let target = folder.path().join("long.pdf");
        let mut joiner = Joiner::begin(&target, PART_LIMIT).unwrap();
        for number in 0..70 {
            joiner.add(&classic(&number.to_string(), &format!("t{number}"), ["t0", "gone"]), &placeholders(&["t0", "gone"]), &[]).unwrap();
        }
        assert_eq!(joiner.pages(), 70);
        joiner.finish("", "").unwrap();
        let pages = read(&target);
        assert_eq!(pages.len(), 70);
        for (number, (text, _)) in pages.iter().enumerate() { assert_eq!(*text, number.to_string()); }
    }

    #[test]
    fn an_abandoned_export_leaves_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let mut joiner = Joiner::begin(&folder.path().join("x.pdf"), PART_LIMIT).unwrap();
        assert!(joiner.add(b"not a PDF", &HashSet::new(), &[]).is_err());
        drop(joiner);
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 0);
    }
}
