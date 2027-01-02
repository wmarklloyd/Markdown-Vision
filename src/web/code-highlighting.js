(function (root) {
  'use strict';
  const languages = [
    ['python', 'Python'], ['javascript', 'JavaScript'], ['typescript', 'TypeScript'],
    ['java', 'Java'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'],
    ['go', 'Go'], ['rust', 'Rust'], ['ruby', 'Ruby'], ['json', 'JSON'],
    ['bash', 'Bash'], ['powershell', 'PowerShell'], ['shell', 'Shell session'],
    ['xml', 'HTML / XML'], ['css', 'CSS'], ['scss', 'SCSS'], ['less', 'Less'],
    ['sql', 'SQL'], ['yaml', 'YAML'], ['ini', 'INI / TOML'], ['markdown', 'Markdown'],
    ['diff', 'Diff / patch'], ['graphql', 'GraphQL'], ['makefile', 'Makefile'],
    ['php', 'PHP'], ['php-template', 'PHP template'], ['swift', 'Swift'], ['kotlin', 'Kotlin'],
    ['lua', 'Lua'], ['perl', 'Perl'], ['r', 'R'], ['objectivec', 'Objective-C'],
    ['vbnet', 'Visual Basic .NET'], ['wasm', 'WebAssembly'], ['python-repl', 'Python console'],
    ['asm', 'Assembly'], ['tree', 'Directory tree']
  ];
  const aliases = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
    py: 'python', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', rs: 'rust', rb: 'ruby',
    text: 'plaintext', txt: 'plaintext', plain: 'plaintext', none: 'plaintext', auto: '',
    assembly: 'asm', assembler: 'asm', nasm: 'asm', masm: 'asm', gas: 'asm', x86asm: 'asm', armasm: 'asm',
    'directory-tree': 'tree', 'file-tree': 'tree', filetree: 'tree', dirtree: 'tree' };
  function normalize(info) {
    const name = String(info || '').trim().split(/\s+/, 1)[0].toLowerCase();
    if (Object.hasOwn(aliases, name)) return aliases[name];
    const grammar = root.hljs?.getLanguage(name);
    return languages.find(([canonical]) => grammar && root.hljs.getLanguage(canonical) === grammar)?.[0] || name;
  }
  const count = (pattern, text) => (text.match(pattern) || []).length;
  function parsesAsJson(text) {
    try { const value = JSON.parse(text); return value !== null && typeof value === 'object'; } catch { return false; }
  }
  function relaxedJson(text) {
    // JSON with comments and trailing commas (JSONC), outside strings only.
    let out = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') { const m = /^"(?:[^"\\\n]|\\.)*"/.exec(text.slice(i)); if (!m) return null; out += m[0]; i += m[0].length - 1; }
      else if (ch === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; }
      else if (ch === '/' && text[i + 1] === '*') { const close = text.indexOf('*/', i + 2); if (close < 0) return null; i = close + 1; }
      else out += ch;
    }
    return out.replace(/,(\s*[\]}])/g, '$1');
  }
  // The Reader keeps a code block of up to this size in one piece; a longer one
  // is shown in pieces, without colors.
  const MAX_HIGHLIGHTED_CHARS = 1024 * 1024;
  // Several grammars take time that grows with the square of a run of words
  // with no punctuation in it: 128,000 such characters took 42 seconds, and
  // 1 MiB of 1,000-character runs about 2. Code breaks its runs often. A block
  // over SHORT_BLOCK_CHARS with a longer run stays plain; JSON's grammar does
  // not have this.
  const MAX_UNBROKEN_RUN = 1000;
  const SHORT_BLOCK_CHARS = 16000;
  // Whether more than limit characters in a row pass the test. A regular
  // expression for this takes seconds on long text.
  function hasRunOver(text, limit, inRun) {
    let run = 0;
    for (let index = 0; index < text.length; index += 1) {
      run = inRun(text.charCodeAt(index)) ? run + 1 : 0;
      if (run > limit) return true;
    }
    return false;
  }
  // Not ASCII punctuation; the underscore is part of a word.
  const inWordRun = (code) => code === 95 || !(code >= 33 && code <= 47 || code >= 58 && code <= 64
    || code >= 91 && code <= 96 || code >= 123 && code <= 126);
  const inLine = (code) => code !== 10 && code !== 13;
  function detectJson(text) {
    if (text.length > MAX_HIGHLIGHTED_CHARS || !/^\s*[\[{]/.test(text)) return false;
    if (parsesAsJson(text)) return true;
    const relaxed = relaxedJson(text);
    if (relaxed && relaxed !== text && parsesAsJson(relaxed)) return true;
    const lines = text.split(/\r?\n/).filter((line) => line.trim());
    return lines.length >= 2 && lines.every((line) => /^\s*[\[{]/.test(line) && parsesAsJson(line));
  }
  const CSS_PROPERTY = /(?:^|[{;\s])(?:color|display|margin|padding|font(?:-[a-z]+)?|background(?:-[a-z]+)?|border(?:-[a-z]+)*|width|height|max-width|min-height|gap|opacity|position|flex(?:-[a-z]+)?|grid(?:-[a-z]+)*|align-items|justify-content|text-[a-z]+|line-height|z-index|transition|transform|top|left|right|bottom|overflow|cursor|box-shadow|content|outline)\s*:\s*[^;{}\n]+(?:;|\s*\})/m;
  function detectStylesheet(sample) {
    if (!CSS_PROPERTY.test(sample) || !/^[ \t]*[.#&@:*\[\w-][^\n{};=]*\{/m.test(sample)) return '';
    if (/\b(?:function|return|const|let|var|def|class\s+\w+\s*[:(]|=>)\b/.test(sample)) return '';
    if (/^\s*\$[\w-]+\s*:|@(?:mixin|include|extend|use|forward)\b|#\{/m.test(sample)) return 'scss';
    if (/^\s*@[\w-]+\s*:|\.[\w-]+\(\s*\)\s*;|@\{[\w-]+\}/m.test(sample)) return 'less';
    if (/\{[^{}]*\{/.test(sample) && /&/.test(sample)) return 'scss';
    return 'css';
  }
  function detectYaml(sample) {
    const lines = sample.split(/\r?\n/).filter((line) => line.trim() && !/^\s*#/.test(line));
    if (lines.filter((line) => /[.!?]\s*$/.test(line)).length > 1 || lines.some((line) => line.length > 160)) return false;
    if (lines.length < 2 || lines.some((line) => /[;{]\s*$|^\s*[)}\]]|\bdef\s|\bfunction\b|=>|^\s*(?:if|else|elif|for|while|try|except|return)\b/.test(line))) return false;
    const keyed = lines.filter((line) => /^\s*(?:-\s+)?["']?[\w.\/-]+["']?:(?:\s+\S.*)?$/.test(line)).length;
    const listed = lines.filter((line) => /^\s*-\s+\S/.test(line)).length;
    const nested = lines.some((line) => /^\s+\S/.test(line));
    return keyed >= 2 && keyed + listed >= lines.length * 0.8 && (nested || /^\s*-\s/m.test(sample)) && /^---\s*$|^\S[^:\n]*:\s*$|^\s*-\s+\S+:\s/m.test(sample) || (keyed >= 3 && keyed === lines.length && nested);
  }
  // Directory trees, drawn with box characters or in ASCII. A folder takes the
  // color of what it holds. Where the tree does not say, the color is marked as
  // a guess (from a note or a familiar name) or left out.
  const TREE_BRANCH = /├──|└──|\|-- |`-- |\+-- /;
  const TREE_EXTENSIONS = new Map();
  for (const [role, list] of [
    ['code', 'py js mjs cjs ts tsx jsx rs go java kt c h cpp hpp cs swift rb php sh ps1 bat nsi nsh sql html css scss less vue svelte lua r xaml'],
    ['doc', 'md mdx rst txt adoc pdf docx'],
    ['data', 'json yaml yml toml ini cfg conf xml csv tsv parquet env properties manifest plist csproj rc desktop'],
    ['font', 'ttf otf woff woff2'],
    ['img', 'png jpg jpeg gif svg webp ico icns bmp mp3 mp4 wav'],
    ['gen', 'o obj pyc class exe dll so dylib map lock']
  ]) for (const extension of list.split(' ')) TREE_EXTENSIONS.set(extension, role);
  const TREE_FILES = new Map([['makefile', 'data'], ['dockerfile', 'data'], ['requirements.txt', 'data'],
    ['.gitignore', 'data'], ['.env', 'data'], ['readme', 'doc'], ['license', 'doc'], ['licence', 'doc'],
    ['changelog', 'doc'], ['package-lock.json', 'gen']]);
  // Files that any folder may hold say nothing about what the folder is for.
  const TREE_FURNITURE = /^(?:readme|licen[cs]e|changelog|\.gitignore|\.gitkeep)(?:\.\w+)?$/i;
  const TREE_TOOL_FOLDERS = new Set(['node_modules', '.git', '__pycache__', '.venv', '.next', '.pytest_cache', '.gradle']);
  const TREE_FOLDER_NAMES = new Map();
  for (const [role, list] of [
    ['code', 'src source sources lib cmd internal pkg include test tests spec scripts'],
    ['doc', 'docs doc documentation'],
    ['data', 'data config configs settings'],
    ['font', 'fonts'],
    ['img', 'images img icons screenshots media'],
    ['gen', 'dist build out target coverage venv']
  ]) for (const name of list.split(' ')) TREE_FOLDER_NAMES.set(name, role);
  const TREE_NOTES = [['code', /\b(?:source|code|python|rust|typescript|javascript|scripts?)\b/i],
    ['doc', /\b(?:docs?|documentation|guides?)\b/i], ['data', /\b(?:data|datasets?|config|settings)\b/i],
    ['font', /\bfonts?\b/i], ['img', /\b(?:images?|icons?|screenshots?|photos?)\b/i]];
  const TREE_GENERATED_NOTE = /\b(?:generated|git-ignored|do not edit|build output|compiled)\b/i;

  function treeFileRole(name) {
    const lower = name.toLowerCase();
    const known = TREE_FILES.get(lower) || TREE_FILES.get(lower.replace(/\.(?:md|txt)$/, ''));
    if (known) return known;
    const dot = lower.lastIndexOf('.');
    return dot >= 0 && TREE_EXTENSIONS.get(lower.slice(dot + 1)) || 'unknown';
  }
  const treeFolderName = (name) => name.replace(/\/+$/, '').split('/').pop().toLowerCase();

  // [role, whether it is a guess]. The first rule that applies wins.
  function treeFolderRole(node) {
    const key = treeFolderName(node.name);
    if (TREE_TOOL_FOLDERS.has(key) || TREE_GENERATED_NOTE.test(node.tail)) return ['gen', false];
    const ranked = [...node.roles || []].filter(([role]) => role !== 'unknown').sort((a, b) => b[1] - a[1]);
    if (ranked.length && ranked[0][1] > node.files / 2) return [ranked[0][0], node.files < 2 || node.cut];
    if (ranked.length > 1) return ['mixed', false];
    const noted = TREE_NOTES.filter(([, pattern]) => pattern.test(node.tail));
    if (noted.length === 1) return [noted[0][0], true];
    if (TREE_FOLDER_NAMES.has(key)) return [TREE_FOLDER_NAMES.get(key), true];
    return ['unknown', false];
  }

  // The output of the Windows tree command is the other form: each branch is a
  // folder, and the files, when listed, are indented lines without a branch.
  // Its upright bar may arrive as |, │ or ¦, as ª where PowerShell has saved
  // the output, or as the mark for a byte that is not UTF-8.
  const TREE_WINDOWS_BRANCH = /^((?:[|│¦ª\uFFFD] {3}| {4})*)(?:\+---|\\---|├───|└───)/;
  const TREE_WINDOWS_FILE = /^((?:[|│¦ª\uFFFD] {3}| {4})+)(?=[^|│¦ª\uFFFD\s])/;
  // The lines above the root: the second ends with the volume's serial number.
  const TREE_WINDOWS_HEADER = /^(?:Folder PATH listing\b.*|.*\s[0-9A-F]{4}-[0-9A-F]{4})\s*$/;

  // One line of a tree: where its name starts, the name, and how deep it is.
  // null for a line that names nothing. The first line without a branch is the
  // root. windows: the lines above were in the form of Windows tree.
  function treeLine(line, mayBeRoot, windows) {
    const branched = TREE_WINDOWS_BRANCH.exec(line);
    const listed = branched || windows && !mayBeRoot && TREE_WINDOWS_FILE.exec(line);
    if (listed) {
      const start = branched ? listed[0].length : listed[1].length;
      // A # in such a name is part of it: these listings have no notes.
      return { start, name: line.slice(start).trimEnd(), depth: listed[1].length / 4 + (branched ? 1 : 0),
        ellipsis: false, listedFolder: Boolean(branched), windows: true };
    }
    if (mayBeRoot && TREE_WINDOWS_HEADER.test(line)) return null;
    const branch = line.search(TREE_BRANCH);
    let depth = 0;
    let start = 0;
    if (branch >= 0) {
      depth = Math.floor(branch / 4) + 1;
      start = branch + 3;
    } else if (!mayBeRoot || !line.trim() || /^\s*[│|]/.test(line)) {
      return null;
    }
    while (line[start] === ' ') start += 1;
    const rest = line.slice(start);
    const note = rest.search(/[ \t](?:←|<-|#|\/\/)/);
    const name = (note < 0 ? rest : rest.slice(0, note)).trimEnd();
    return { start, name, depth, ellipsis: name === '...' || name === '…', windows: name === 'C:.' || /^[A-Z]:\.$/.test(name) };
  }

  // Works a tree out a line at a time. A folder's color comes from the lines
  // below it, so it is settled when they have all been read, and only the
  // folders still open are held. opened and closed are told of each folder.
  function treeScanner({ opened = () => {}, closed = () => {} } = {}) {
    const open = [];
    let number = -1;
    let rootLine = -1;
    let started = false;
    let windows = false;
    const add = (parent, role, count) => (parent.roles ||= new Map()).set(role, (parent.roles.get(role) || 0) + count);
    const markFolder = (node) => { node.folder = true; opened(node); };
    function close() {
      const node = open.pop();
      if (node.ellipsis) return;
      // Everything below a folder of generated files is generated too.
      [node.role, node.guess] = node.depth === 0 ? ['root', false] : node.parent?.generated ? ['gen', false]
        : node.folder ? treeFolderRole(node) : [treeFileRole(node.name), false];
      const { parent } = node;
      if (parent) {
        if (!node.folder) {
          if (!TREE_FURNITURE.test(node.name)) {
            parent.files += 1;
            add(parent, node.role, 1);
          }
        } else if (node.role !== 'gen') {
          parent.files += node.files;
          for (const [role, count] of node.roles || []) add(parent, role, count);
        }
      }
      if (node.folder) closed(node, number);
    }
    function line(text) {
      const found = treeLine(text, !started, windows);
      if (!found) {
        if (!started && TREE_WINDOWS_HEADER.test(text)) windows = true;
        number += 1;
        return null;
      }
      windows ||= found.windows;
      if (found.depth === 0) rootLine = number + 1;
      started = true;
      while (open.length && open[open.length - 1].depth >= found.depth) close();
      number += 1;
      const parent = open[open.length - 1];
      const node = { ...found, line: number, tail: text.slice(found.start + found.name.length), parent,
        folder: false, generated: false, cut: false, files: 0, roles: null };
      if (node.ellipsis) {
        if (parent) parent.cut = true;
      } else {
        if (parent && !parent.folder) markFolder(parent);
        const key = treeFolderName(node.name);
        node.generated = Boolean(parent?.generated)
          || node.depth > 0 && (TREE_TOOL_FOLDERS.has(key) || TREE_GENERATED_NOTE.test(node.tail));
        if (node.depth === 0 || node.listedFolder || node.name.endsWith('/') || TREE_TOOL_FOLDERS.has(key)
            || !node.name.includes('.') && TREE_FOLDER_NAMES.has(key)) markFolder(node);
      }
      open.push(node);
      return node;
    }
    function end() { while (open.length) close(); }
    return { line, end, get rootLine() { return rootLine; }, get windows() { return windows; } };
  }

  // Each line with what it names, once every folder has its color.
  function classifyTree(text) {
    const scanner = treeScanner();
    const lines = text.split('\n').map((whole) => ({ whole,
      node: scanner.line(whole.endsWith('\r') ? whole.slice(0, -1) : whole) }));
    scanner.end();
    return lines;
  }

  const escapeTree = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const treeSpan = (classes, text) => text ? `<span class="${classes}">${escapeTree(text)}</span>` : '';
  function highlightTree(text) {
    return classifyTree(text).map(({ whole, node }) => {
      if (!node) return treeSpan('tree-branch', whole);
      const classes = node.ellipsis ? 'tree-note'
        : `tree-${node.role}${node.folder ? ' tree-folder' : ''}${node.guess ? ' tree-guess' : ''}`;
      const end = node.start + node.name.length;
      return treeSpan('tree-branch', whole.slice(0, node.start)) + treeSpan(classes, node.name)
        + treeSpan('tree-note', whole.slice(end));
    }).join('\n');
  }

  // A tree too large to mark up (see isLargeTree) is styled where it shows.
  // treeIndex reads the whole tree, a piece at a time, keeping a few bytes for
  // each folder. What it returns at the end styles any lines of the tree.
  const TREE_KINDS = ['unknown', 'root', 'mixed', 'code', 'doc', 'data', 'font', 'img', 'gen'];
  const TREE_GUESS_BIT = 128;
  // The longest tree marked up as a whole. A part of a long document, as the
  // editor shows it, is shorter than this.
  const TREE_MARKUP_CHARS = 128 * 1024;
  // A list of numbers that can run to millions.
  function numberList(Type) {
    let items = new Type(1024);
    const list = { length: 0, at: (index) => items[index], set(index, value) { items[index] = value; },
      push(value) {
        if (list.length === items.length) {
          const larger = new Type(items.length * 2);
          larger.set(items);
          items = larger;
        }
        items[list.length] = value;
        list.length += 1;
      } };
    return list;
  }

  function treeIndex() {
    // For each folder, in the order of their lines: the line, and its color.
    const folderLines = numberList(Uint32Array);
    const folderKinds = numberList(Uint8Array);
    // The first and last line of each folder of generated files.
    const generatedFirst = numberList(Uint32Array);
    const generatedLast = numberList(Uint32Array);
    const scanner = treeScanner({
      opened(node) {
        node.slot = folderLines.length;
        folderLines.push(node.line);
        folderKinds.push(0);
      },
      closed(node, last) {
        folderKinds.set(node.slot, TREE_KINDS.indexOf(node.role) | (node.guess ? TREE_GUESS_BIT : 0));
        // Only the outermost are kept, so these too are in the order of lines.
        if (node.generated && !node.parent?.generated) {
          generatedFirst.push(node.line);
          generatedLast.push(last);
        }
      },
    });
    let rest = '';
    const read = (line) => scanner.line(line.endsWith('\r') ? line.slice(0, -1) : line);

    // The number of entries in lines before the first that is past line.
    const upTo = (lines, line) => {
      let low = 0;
      let high = lines.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (lines.at(middle) > line) high = middle;
        else low = middle + 1;
      }
      return low;
    };
    function colorLine(line, number, offset, emit) {
      const run = (start, end, classes) => { if (start < end) emit(offset + start, offset + end, classes); };
      const found = treeLine(line, number === scanner.rootLine, scanner.windows);
      if (!found) { run(0, line.length, 'tree-branch'); return; }
      const end = found.start + found.name.length;
      let classes = 'tree-note';
      if (!found.ellipsis) {
        let kind;
        let marks = '';
        const slot = upTo(folderLines, number) - 1;
        const range = upTo(generatedFirst, number) - 1;
        if (slot >= 0 && folderLines.at(slot) === number) {
          kind = TREE_KINDS[folderKinds.at(slot) & ~TREE_GUESS_BIT];
          marks = ` tree-folder${folderKinds.at(slot) & TREE_GUESS_BIT ? ' tree-guess' : ''}`;
        } else {
          kind = range >= 0 && generatedLast.at(range) >= number ? 'gen' : treeFileRole(found.name);
        }
        classes = `tree-${kind}${marks}`;
      }
      run(0, found.start, 'tree-branch');
      run(found.start, end, classes);
      run(end, line.length, 'tree-note');
    }
    // Calls emit(start, end, classes) for each run of text to style, lines of
    // the tree starting with line number first. midLine: text starts inside that
    // line, which stays plain.
    function runs(text, first, midLine, emit) {
      let start = 0;
      for (let number = first; start < text.length; number += 1) {
        let end = text.indexOf('\n', start);
        if (end < 0) end = text.length;
        if (!midLine || number !== first) {
          colorLine(text.slice(start, text.charCodeAt(end - 1) === 13 ? end - 1 : end), number, start, emit);
        }
        start = end + 1;
      }
    }
    return {
      add(text) {
        const parts = (rest + text).split('\n');
        rest = parts.pop();
        parts.forEach(read);
      },
      end() {
        if (rest) read(rest);
        rest = '';
        scanner.end();
        return { runs, folders: folderLines.length };
      },
    };
  }

  // Most of the lines must be branches: a document that quotes a tree is not one.
  function detectTree(sample) {
    if (/^\s*\$ /.test(sample)) return false;
    const lines = sample.split('\n').filter((line) => line.trim());
    if (lines.length && FRAME_TOP.test(lines[0])) return false;
    const branches = lines.filter((line) => /^[│| \t]*(?:├── |└── |\|-- |`-- )/.test(line)).length;
    if (branches >= 2 && branches * 2 >= lines.length) return true;
    // Windows tree: its heading and root, or branches among indented files.
    if (/^Folder PATH listing\b/.test(lines[0]) && lines.some((line) => /^[A-Z]:[.\\]/.test(line))) return true;
    const folders = lines.filter((line) => TREE_WINDOWS_BRANCH.test(line)).length;
    const files = lines.filter((line) => TREE_WINDOWS_FILE.test(line)).length;
    return folders >= 2 && (folders + files) * 2 >= lines.length;
  }

  // Assembly for x86, ARM and RISC-V, in Intel or AT&T syntax. The bundled
  // highlighter has no grammar for it. An instruction is known by its place, the
  // first word of a line or the first after a label, so no list of them is needed.
  const ASM_REGISTER = '(?:[re]?[abcd]x|[abcd][lh]|[re]?(?:si|di|bp|sp)|(?:si|di|bp|sp)l|[re]ip|r(?:1[0-5]|\\d)[dwb]?'
    + '|[xyz]mm\\d{1,2}|mm[0-7]|k[0-7]|st\\([0-7]\\)|[c-gs]s|[cd]r\\d{1,2}'
    + '|[xw](?:[12]?\\d|3[01])|[xw]zr|wsp|lr|pc|[vz](?:[12]?\\d|3[01])(?:\\.\\d{0,2}[bhsdq])?|[bhsdq](?:[12]?\\d|3[01])'
    + '|f?[ast]\\d{1,2}|zero|ra|gp|tp|fp)';
  const ASM_SIZE = '(?:byte|[dqtoxyzf]?word|tbyte|[xyz]mmword|ptr|offset|rel|short|near|far)';
  const ASM_LABEL = '[\\w.$@?]+:(?!:)';
  const ASM_DATA = '(?:equ|d[bwdqt]|res[bwdqt]|times|proc|endp|macro|struc|segment|ends)';
  const ASM_PREFIX = '(?:lock|rep(?:n?[ez])?|bnd|notrack)[ \\t]+';
  const ASM_JUMP = '(?:j[a-z]{1,5}|call[a-z]?|loop[a-z]{0,2}|bl?|b\\.?(?:eq|ne|cs|cc|hs|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le|al)|tail)';
  function assemblyGrammar() {
    const start = /^[ \t]*/;
    const label = '(?:' + ASM_LABEL + '[ \\t]*)?';
    return {
      name: 'Assembly', case_insensitive: true,
      contains: [
        // An # at the start of a line is a comment or for the C preprocessor;
        // after an operand it is a comment unless it marks an ARM constant.
        { scope: 'meta', begin: /^[ \t]*#[ \t]*(?:include|define|undef|if|ifdef|ifndef|elif|else|endif|error|pragma)\b/, end: /$/,
          contains: [{ scope: 'comment', begin: /\/\*/, end: /\*\// }, { scope: 'comment', match: /\/\/.*/ }, { match: /\\\r?\n/ }] },
        { scope: 'comment', begin: /\/\*/, end: /\*\// },
        { scope: 'comment', match: /;.*|\/\/.*|^[ \t]*#.*|#(?![-+]?[\w(:$\\]).*|@(?=[ \t]|$).*/ },
        // A disassembly: the address and the bytes come before the instruction.
        { match: [/^[ \t]*[\da-f]+:/, /[ \t]+(?:[\da-f]{2} )*[\da-f]{2}[ \t]+/, /[a-z][\w.]*/], scope: { 1: 'symbol', 2: 'comment', 3: 'keyword' } },
        { match: [start, '[\\w.$@?]+', /[ \t]+/, ASM_DATA + '\\b'], scope: { 2: 'symbol', 4: 'keyword' } },
        { match: [start, label, '(?:' + ASM_PREFIX + ')?' + ASM_JUMP, /[ \t]+/,
          '(?!%?(?:' + ASM_REGISTER + '|' + ASM_SIZE + ')\\b)[a-z_.$@?][\\w.$@?]*'], scope: { 2: 'symbol', 3: 'keyword', 5: 'symbol' } },
        { match: [start, label, /[.%][a-z][\w.]*(?!:)\b/], scope: { 2: 'symbol', 3: 'meta' } },
        { match: [start, label, '(?:' + ASM_PREFIX + ')?[a-z][\\w.]*\\b(?![:(]|[ \\t]*=)'], scope: { 2: 'symbol', 3: 'keyword' } },
        { scope: 'symbol', match: '^[ \\t]*' + ASM_LABEL },
        { scope: 'string', match: /"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)+'/ },
        { scope: 'type', match: '[%$]?\\b' + ASM_REGISTER + '(?![\\w.$@])' },
        { scope: 'attr', match: '\\b' + ASM_SIZE + '\\b' },
        { scope: 'number', match: /(?:[$#][-+]?)?\b(?:0x[\da-f_]+|0b[01_]+|\d[\da-f]*h|\d[\d_]*(?:\.\d+)?(?:e[-+]?\d+)?[bf]?)\b/ },
        { scope: 'symbol', match: /(?:^|\B)\.L\w+/ },
        // Names are matched whole, so that no part of one reads as a register.
        { match: /[a-z_.$@?][\w.$@?]*/ }
      ]
    };
  }
  root.hljs?.registerLanguage('asm', assemblyGrammar);

  // Assembly without a label: most lines must have the form of it, and two must
  // be a common instruction that works on a register. An operand is one word or
  // one bracket, so a sentence does not have the form.
  const ASM_COMMON = '(?:mov[a-z]{0,6}|lea[a-z]?|push[a-z]?|pop[a-z]?|(?:add|sub|xor|and|or|cmp|test|not|neg|inc|dec|i?mul|i?div|sh[lr]|sa[lr]|ro[lr]|adc|sbb)[bwlqs]?'
    + '|xchg|bs[fr]|set[a-z]{1,3}|cmov[a-z]{1,3}|v?p?(?:mov|xor|or|and|add|sub|mul|div)[a-z\\d]{1,7}|ld[rpu][a-z]{0,3}|st[rpu][a-z]{0,3}|adrp?|eor|orr|cbn?z'
    + '|l[abhwd]u?|li|s[bhwd]|mv|addi?w?|andi|xori|ori|s[lr][la]i?|b(?:eq|ne|lt|ge)[uz]?)';
  const ASM_OPERAND = '(?:' + ASM_SIZE + '[ \\t]+)*(?:[\\w%$#.:*=-]*\\[[^\\]\\n]*\\]!?|[\\w%$.*+-]*\\([^)\\n]*\\)|\\{[^}\\n]*\\}[\\w{}%]*|[\\w%$#.@:*+=-]+)';
  const ASM_OPERANDS = ASM_OPERAND + '(?:[ \\t]*,[ \\t]*' + ASM_OPERAND + ')*';
  const ASM_BEFORE = '^[ \\t]*(?:[\\da-f]+:[ \\t]+(?:[\\da-f]{2} )*[\\da-f]{2}[ \\t]+|' + ASM_LABEL + '[ \\t]*)?';
  const ASM_STRONG = new RegExp(ASM_BEFORE + ASM_COMMON + '[ \\t]+(?=[^\\n]*\\b' + ASM_REGISTER + '\\b)' + ASM_OPERANDS + '$', 'i');
  const ASM_LINE = new RegExp(ASM_BEFORE + '(?:' + ASM_PREFIX + ')?(?:[.%]?[a-z][\\w.]*(?:[ \\t]+' + ASM_OPERANDS + ')?)?$', 'i');
  const ASM_DIRECTIVE = new RegExp('^[ \\t]*(?:[.%][a-z]\\w*\\b|(?:section|segment|global|extern|bits|default)[ \\t]|[\\w.$@?]+:?[ \\t]+' + ASM_DATA + '\\b)', 'i');
  function detectAssembly(sample) {
    let lines = 0, strong = 0, fitting = 0;
    for (const raw of sample.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '').split('\n')) {
      const line = raw.replace(/;.*|\/\/.*|^[ \t]*#.*|#(?![-+]?[\w(:$\\]).*|@(?=[ \t]).*/, '')
        .replace(/[ \t]*<[\w.$@+-]+>/, '').trimEnd(); // a name in a disassembly
      if (!line || line.length > 200) { if (line) lines += 1; continue; }
      lines += 1;
      if (ASM_STRONG.test(line)) { strong += 1; fitting += 1; }
      else if (ASM_LINE.test(line) || ASM_DIRECTIVE.test(line)) fitting += 1;
    }
    return strong >= 2 && strong * 8 >= lines && fitting * 10 >= lines * 8;
  }

  // Code inside boxes drawn with lines or with + - |: each box's code is colored
  // in its own language, and the boxes and everything else stay plain. A block
  // is read this way when nothing outside its boxes reads as code.
  const FRAME_HINT = /^[ \t]*(?:[┌╭╔┏]|\+[-=])/m;
  const FRAME_TOP = /^[ \t]*(?:[┌╭╔┏][─═━┄┈╌┬╦┳╤╥]+[┐╮╗┓]|\+[-=+]*[-=]\+)[ \t]*$/;
  const FRAME_BOTTOM = /^[ \t]*(?:[└╰╚┗][─═━┄┈╌┴╩┻╧╨]+[┘╯╝┛]|\+[-=+]*[-=]\+)[ \t]*$/;
  const FRAME_DIVIDER = /^[ \t]*(?:[├╠╟╞┣][─═━┄┈╌┼╬╪╫╋]+[┤╣╢╡┫]|\+[-=+]*[-=]\+)[ \t]*$/;
  // A line with walls inside it is a row of a table or of boxes side by side.
  const DRAWN_ROW = /^([ \t]*[│║┃] ?)([^│║┃]*?)([ \t]*[│║┃][ \t]*)$/;
  const TYPED_ROW = /^([ \t]*\| ?)(.*?)([ \t]*\|[ \t]*)$/;
  function framedCode(text) {
    if (text.length > MAX_HIGHLIGHTED_CHARS || !FRAME_HINT.test(text)) return null;
    const lines = text.split('\n');
    const boxes = [];
    const inside = new Set();
    for (let top = 0; top < lines.length; top += 1) {
      if (!FRAME_TOP.test(lines[top])) continue;
      const shape = lines[top].trimStart().startsWith('+') ? TYPED_ROW : DRAWN_ROW;
      const rows = [];
      let at = top + 1;
      for (; at < lines.length; at += 1) {
        const row = shape.exec(lines[at]);
        if (row) rows.push({ at, before: row[1], code: row[2], after: row[3] });
        else if (!(rows.length && FRAME_DIVIDER.test(lines[at]) && shape.test(lines[at + 1] || ''))) break;
      }
      if (!rows.length || !FRAME_BOTTOM.test(lines[at] || '')) continue;
      const code = rows.map((row) => row.code).join('\n');
      const language = detectUnframed(code);
      if (language) {
        boxes.push({ rows, code, language });
        for (let line = top; line <= at; line += 1) inside.add(line);
      }
      top = at;
    }
    if (!boxes.length) return null;
    const outside = lines.filter((line, i) => !inside.has(i)).join('\n');
    return detectUnframed(outside) ? null : { lines, boxes };
  }

  // Colored lines that each stand alone: a comment or a string can run over
  // several, so its spans are closed at the end of one and opened on the next.
  function colorLines(code, language) {
    if (language === 'tree') return highlightTree(code).split('\n');
    let colored;
    try { colored = root.hljs.highlight(code, { language, ignoreIllegals: true }).value; }
    catch { return []; }
    const open = [], lines = [''];
    for (const [token] of colored.matchAll(/<span [^>]*>|<\/span>|\n|[^<\n]+/g)) {
      if (token === '\n') {
        lines[lines.length - 1] += '</span>'.repeat(open.length);
        lines.push(open.join(''));
        continue;
      }
      if (token.startsWith('<span ')) open.push(token);
      else if (token === '</span>') open.pop();
      lines[lines.length - 1] += token;
    }
    return lines;
  }

  function highlightFramed({ lines, boxes }) {
    const out = lines.map(escapeTree);
    for (const { rows, code, language } of boxes) {
      const colored = colorLines(code, language);
      rows.forEach((row, i) => {
        out[row.at] = escapeTree(row.before) + (colored[i] ?? escapeTree(row.code)) + escapeTree(row.after);
      });
    }
    return out.join('\n');
  }

  function detect(text) {
    return (root.hljs && framedCode(text)?.boxes[0].language) || detectUnframed(text);
  }

  function detectUnframed(text) {
    if (!root.hljs || text.length < 12) return '';
    if (detectJson(text)) return 'json';
    if (detectTree(text.slice(0, 8192))) return 'tree';
    if (!/[{};=()\[\]#<>$:+-]/.test(text)) return '';
    const sample = text.slice(0, 8192);
    // Sessions and templates first: their contents look like the language they wrap.
    if (count(/^>>> /gm, sample) >= 1 && (count(/^>>> /gm, sample) >= 2 || /^\.\.\. /m.test(sample))) return 'python-repl';
    if (/^\s*\$ \S/.test(sample) || count(/^\$ \S/gm, sample) >= 2) return 'shell';
    if (/<\?(?:php\b|=)/.test(sample)) {
      const outside = sample.replace(/<\?(?:php\b|=)[\s\S]*?(?:\?>|$)/g, '');
      return /<\/?[a-z][\w-]*\b[^>]*>/i.test(outside) ? 'php-template' : 'php';
    }
    if (/^#{1,6}\s+\S/m.test(sample) && (/^(?:```|~~~)/m.test(sample) || /\*\*\S[^*\n]*\*\*/.test(sample) || /\[[^\]\n]+\]\([^)\s]+\)/.test(sample))) return 'markdown';
    if (detectAssembly(sample)) return 'asm';
    if (/^\s*\(module\b|\(func\b[\s\S]*\b(?:i32|i64|f32|f64)\./.test(sample)) return 'wasm';
    if (/^\s*(?:import\s+(?:SwiftUI|Foundation|UIKit)\b|@(?:main|State|Published)\b)|\bfunc\s+\w+\s*\([^\n]*\)\s*->|\bfunc\s+\w+\s*\(\s*(?:_\s+)?\w+\s*:\s*[A-Z]\w*/m.test(sample)) return 'swift';
    if (/\b(?:fun\s+(?:main|\w+)\s*\(|import\s+kotlin\.|(?:val|var)\s+\w+\s*:\s*(?:String|Int|Boolean)\b)/.test(sample)) return 'kotlin';
    if (/(?:^|[|=;({]\s*|PS[^>\n]*>\s*)(?:Get|Set|New|Remove|Add|Invoke|Write|Out|Where|ForEach|Select|Test|Start|Stop|Import|Export|ConvertTo|ConvertFrom|Split|Join|Resolve|Format|Measure|Sort|Group|Copy|Move|Rename|Clear|Wait|Read|Update|Register|Enable|Disable|Expand|Compress)-[A-Z][A-Za-z]+\b|\$(?:PS(?:Item|VersionTable|ScriptRoot)|MyInvocation)\b|\$env:\w+/m.test(sample)) return 'powershell';
    if (count(/^\s*(?:Imports\s+[\w.]+\s*$|(?:Public\s+|Private\s+|Friend\s+)?(?:Module|Class)\s+\w+\s*$|(?:Public\s+|Private\s+|Shared\s+)*(?:Sub|Function)\s+\w+\s*\(|Dim\s+\w+.*\bAs\b|End\s+(?:Sub|Function|Module|Class|If)\s*$|Next\s*$)/gm, sample) >= 2) return 'vbnet';
    if (/^\s*#import\s*[<"]|@(?:interface|implementation|autoreleasepool|property)\b|\bNS(?:String|Log|Array|MutableArray|Dictionary|Object)\b/m.test(sample)) return 'objectivec';
    if (/^\.PHONY\s*:|^[\w.$()\/%-]+\s*(?::=|\?=|\+=)\s*/m.test(sample) && /^[\w.$()\/%-]+\s*:(?!=)[^\n]*$/m.test(sample) || /^[\w.%\/-]+\s*:(?!=)[^\n]*\n\t\S/m.test(sample)) return 'makefile';
    if (/^\s*#![^\n]*\b(?:ba|z|da)?sh\b|\b(?:then|do)\s*\n[\s\S]*?^\s*(?:fi|done)\s*$/m.test(sample)) return 'bash';
    if (/^\s*<\?xml\b|<!doctype\s+html\b|<\/?(?:html|head|body|div|span|script|style|svg)\b[^>]*>/i.test(sample) || /^\s*<([a-z][\w:-]*)\b[^>]*>[\s\S]*<\/\1>\s*$/i.test(sample)) return 'xml';
    if (/^\s*(?:select\s+[\s\S]+?\s+from\s+|insert\s+into\s+|create\s+(?:table|view|index)\s+|update\s+\w+\s+set\s+|delete\s+from\s+|with\s+\w+\s+as\s*\()/im.test(sample)) return 'sql';
    if (/^diff --git\s|^@@\s+-\d+(?:,\d+)?\s+\+\d+/m.test(sample)) return 'diff';
    if (/^\s*(?:query|mutation|subscription|fragment)\b[^{\n]*\{/m.test(sample) || /^\s*(?:type|input|enum|schema)\s+\w*[^{=\n]*\{[\s\S]*^\s*\w+(?:\([^)]*\))?\s*:\s*\[?[A-Z]\w*!?\]?!?\s*$/m.test(sample)) return 'graphql';
    if (/^\s*\[{1,2}[\w .\-"]+\]{1,2}\s*$/m.test(sample) && /^\s*[\w.\-"]+\s*=\s*\S/m.test(sample) && !/[;{]\s*$/m.test(sample)) return 'ini';
    const stylesheet = detectStylesheet(sample);
    if (stylesheet) return stylesheet;
    if (/\b(?:interface\s+\w+\s*(?:extends\s+[\w, ]+)?\{|type\s+\w+(?:<[^>]*>)?\s*=)|\b(?:const|let)\s+\w+\s*:\s*\w+/.test(sample)) return 'typescript';
    if (/\b(?:std::|#\s*include\s*<(?:iostream|vector|string|memory)>|namespace\s+\w+\s*\{)/.test(sample)) return 'cpp';
    if (/\b(?:using\s+System\b|Console\.Write(?:Line)?\s*\(|namespace\s+[\w.]+\s*;)/.test(sample)) return 'csharp';
    if (/\b(?:System\.out\.print(?:ln)?|public\s+(?:static\s+)?(?:class|void|int)\b|import\s+java\.)/.test(sample)) return 'java';
    if (/\b(?:package\s+\w+\s*\n|func\s+(?:\w+\s*)?\([^\n]*\)\s*(?:\{|\w))/.test(sample)) return 'go';
    if (/\b(?:fn\s+\w+\s*\(|let\s+mut\s+\w+|(?:println|format|vec)!\s*[\[(])/.test(sample)) return 'rust';
    if (/#\s*include\s*<(?:stdio|stdlib|stdint|stdbool|string)\.h>|\b(?:printf|scanf)\s*\(/.test(sample)) return 'c';
    if (/^[ \t]*int\s+main\s*\(\s*(?:void|int\s+argc\b[^)\n]*)?\)\s*\{/m.test(sample)) return 'c';
    if (/^\s*use\s+(?:strict|warnings)\s*;|\bmy\s+[$@%]\w+|\bsub\s+\w+\s*\{/m.test(sample)) return 'perl';
    if (/\blocal\s+(?:function\s+[\w.:]+\s*\(|\w+(?:\s*,\s*\w+)*\s*=)|\bi?pairs\s*\(/.test(sample) && /^\s*end\b[\s)]*$|\bend\s*$/m.test(sample) && /\b(?:then|do)\s*$|\bthen\b.*\bend\b/m.test(sample)) return 'lua';
    if (count(/^\s*[\w.]+\s*<-\s*\S/gm, sample) >= 2 || /<-\s*function\s*\(/.test(sample)) return 'r';
    if (/\b(?:function\s+\w+\s*\([^)]*\)\s*\{|(?:const|let)\s+\w+\s*=.*=>|import\s+[\w{}*, ]+\s+from\s+['"])/.test(sample)) return 'javascript';
    if (/^\s*(?:async\s+)?def\s+\w+\s*\([^\n]*\)\s*(?:->\s*[^:]+)?\s*:/m.test(sample)) return 'python';
    if (/^\s*def\s+\w+(?:\([^\n]*\))?\s*$[\s\S]*?^\s*end\s*$/m.test(sample)) return 'ruby';
    if (/^(?:import\s+\w+(?:\.\w+)*(?:\s+as\s+\w+)?|from\s+[\w.]+\s+import\s+[\w*, ()]+)\s*$/m.test(sample) && !/[;{]\s*$/m.test(sample)) return 'python';
    if (detectYaml(sample)) return 'yaml';
    const commands = sample.split(/\r?\n/).filter((line) => line.trim() && !/^\s*#/.test(line));
    if (commands.length >= 2 && commands.every((line) => /^\s*(?:sudo\s+)?(?:npm|npx|yarn|pnpm|git|cd|ls|mkdir|rm|cp|mv|apt(?:-get)?|dnf|yum|brew|pip3?|python3?|node|docker|kubectl|curl|wget|export|chmod|chown|echo|cat|make|cargo|rustup|go|tar|unzip|ssh|scp|source|\.\/[\w.-]+)\b/.test(line))) return 'bash';
    // No statistical fallback: on ordinary prose it picked a language for about one paragraph in eleven.
    return '';
  }
  function resolve(text, info) {
    const explicit = normalize(info);
    return explicit ? (explicit === 'plaintext' ? '' : explicit) : detect(text);
  }
  function highlight(text, info) {
    const framed = !normalize(info) && root.hljs ? framedCode(text) : null;
    if (framed) return highlightFramed(framed);
    const language = resolve(text, info);
    if (!language) return null;
    // Marking up a tree takes far longer to draw than its text (1 MiB took
    // most of a second), so a larger one is marked up only where it shows: see
    // treeIndex.
    if (language === 'tree') return text.length > TREE_MARKUP_CHARS ? null : highlightTree(text);
    if (text.length > MAX_HIGHLIGHTED_CHARS || !root.hljs?.getLanguage(language)) return null;
    if (language !== 'json' && text.length > SHORT_BLOCK_CHARS && hasRunOver(text, MAX_UNBROKEN_RUN, inWordRun)) return null;
    try { return root.hljs.highlight(text, { language, ignoreIllegals: true }).value; }
    catch { return null; }
  }
  // Finding the character under the pointer in one line of highlighted code
  // takes time that grows with the square of the line's tokens (about 1 ms at
  // 2,000 characters, 76 ms at 16,000, minutes at 750,000), and selecting with
  // the mouse does it on every move. Highlighted code with a longer line wraps.
  const LONG_HIGHLIGHTED_LINE = 2000;
  function wrapsHighlighted(text) {
    return hasRunOver(text, LONG_HIGHLIGHTED_LINE, inLine);
  }
  function highlightedCodeClass(text) {
    return wrapsHighlighted(text) ? 'syntax-code syntax-code-wrap' : 'syntax-code';
  }
  const isLargeTree = (text, info) => text.length > TREE_MARKUP_CHARS && resolve(text, info) === 'tree';
  root.markdownVisionCode = { languages, normalize, detect, resolve, highlight, wrapsHighlighted, highlightedCodeClass,
    isLargeTree, treeIndex };
})(typeof self === 'undefined' ? globalThis : self);
