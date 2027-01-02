'use strict';
// Automatic code-language detection for unlabeled fenced blocks. The examples
// fixture labels one block per language and format the menu offers; with the
// labels removed, detection must find each one. Prose and other plain text must
// stay uncolored, because a wrong language is worse than none.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const context = vm.createContext({ performance });
context.self = context;
context.globalThis = context;
for (const file of ['vendor/highlight.min.js', 'vendor/highlight-powershell.min.js', 'code-highlighting.js']) {
  const filename = path.join(root, 'src/web', file);
  vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
}
const code = context.markdownVisionCode;

function fencedBlocks(markdown) {
  const blocks = [];
  let heading = '';
  let open = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (!open) {
      heading = /^## (.*)/.exec(line)?.[1] ?? heading;
      const fence = /^(`{3,}|~{3,})\s*(\S*)/.exec(line);
      if (fence) open = { fence: fence[1], info: fence[2], heading, lines: [] };
    } else if (line.trim() === open.fence) {
      blocks.push({ heading: open.heading, info: open.info, text: open.lines.join('\n') + '\n' });
      open = null;
    } else {
      open.lines.push(line);
    }
  }
  return blocks;
}

// Code inside drawn boxes is colored box by box; the boxes and the rest of the
// block stay plain.
{
  const shown = (html) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
  const drawn = '┌──────────────────┐\n│ int main(void) { │\n│   return 0; // % │\n│ }                │\n└──────────────────┘\n╔═══╦═══╗ ├──┼──┤\n';
  assert.equal(code.detect(drawn), 'c', 'code in a box');
  const colored = code.highlight(drawn, '');
  assert.equal(shown(colored), drawn, 'the text of a boxed block is unchanged');
  assert.ok(colored.split('\n')[1].startsWith('│ <span class="hljs-type">int</span>'), 'the code in the box is colored');
  assert.equal(colored.split('\n')[5].includes('<span'), false, 'lines outside the box stay plain');
  const two = '+------------------+\n| def f(x):        |\n|     return x + 1 |\n+------------------+\n\n┏━━━━━━━━━━━━━━━━━━┓\n┃ /* one           ┃\n┃    two */        ┃\n┃ int main(void) { ┃\n┗━━━━━━━━━━━━━━━━━━┛\n';
  const both = code.highlight(two, '');
  assert.equal(shown(both), two, 'two boxes keep their text');
  assert.ok(both.includes('hljs-keyword">def') && both.includes('hljs-comment'), 'each box has its own language');
  for (const line of both.split('\n')) {
    assert.equal((line.match(/<span /g) || []).length, (line.match(/<\/span>/g) || []).length, 'colors end with their line');
  }
  assert.equal(code.highlight('┌────────┐\n│ Client │\n└────────┘\n', ''), null, 'words in a box stay plain');
  assert.equal(code.detect('+----+------+\n| id | name |\n+----+------+\n| 1  | bob  |\n+----+------+\n'), '', 'a typed table is not a tree');
  assert.equal(code.detect('def draw():\n    """\n┌──────────────────┐\n│ int main(void) { │\n└──────────────────┘\n    """\n    return 1\n'), 'python', 'a box in a program');
}

function checkExamples() {
  const blocks = fencedBlocks(fs.readFileSync(path.join(root, 'tests/fixtures/code-language-examples.md'), 'utf8'));
  assert.ok(blocks.length >= 39, `examples fixture has ${blocks.length} blocks`);
  // Blocks the fixture itself leaves unlabeled, by heading.
  const unlabeled = { 'Automatic language detection': 'python' };
  const covered = new Set();
  for (const block of blocks) {
    const label = code.normalize(block.info);
    if (!label) assert.ok(Object.hasOwn(unlabeled, block.heading), `${block.heading}: unlabeled block in the labeled fixture`);
    const want = !label ? unlabeled[block.heading] : label === 'plaintext' ? '' : label;
    assert.equal(code.detect(block.text), want, `${block.heading}: unlabeled block detected as the wrong language`);
    if (want) covered.add(want);
  }
  const missing = Array.from(code.languages, ([language]) => language).filter((language) => !covered.has(language));
  assert.deepEqual(missing, [], 'every menu language has an unlabeled example');
}

const SAMPLES = {
  python: 'def greet(name):\n    print("hello", name)\n    return True',
  javascript: 'function greet(name) { const result = "hello"; return result; }',
  typescript: 'interface User { name: string; }\nconst greet = (u: User): string => u.name;',
  java: 'public class Example { public static void main(String[] args) { System.out.println("hello"); } }',
  c: '#include <stdio.h>\nint main(void) { printf("hello"); return 0; }',
  cpp: '#include <iostream>\nint main() { std::cout << "hello"; return 0; }',
  csharp: 'using System;\nclass Example { static void Main() { Console.WriteLine("hello"); } }',
  go: 'package main\nimport "fmt"\nfunc main() { fmt.Println("hello") }',
  rust: 'fn main() { let value = 42; println!("{}", value); }',
  ruby: 'class Greeter\n  def greet(name)\n    puts "hello #{name}"\n  end\nend',
  php: '<?php\nfunction greet($name) { return "Hello, " . $name; }',
  swift: 'import SwiftUI\nfunc greet(name: String) -> String { return "Hello, " + name }',
  kotlin: 'fun main() { val message: String = "hello"; println(message) }',
  powershell: 'Get-Process | Where-Object { $_.CPU -gt 10 } | Select-Object Name, CPU',
  xml: '<!DOCTYPE html>\n<html><body><div>Hello</div></body></html>',
  sql: 'SELECT id, name FROM users WHERE active = TRUE ORDER BY name;',
  bash: '#!/bin/bash\nfor item in *.txt; do\n  echo "$item"\ndone',
  yaml: 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: example\nspec:\n  containers: []',
  diff: 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new',
  json: '{"message": "hello", "items": [1, 2, 3]}',
};

// Common unlabeled blocks beyond the examples fixture.
const MORE = [
  ['tree', 'src/\n├── web/\n│   ├── app.js\n│   └── styles.css\n└── README.md\n'],
  ['tree', '.\n|-- core\n|   `-- alpha.go\n`-- LICENSE\n'],
  ['json', '{\n  // the home planet\n  "earth": "Earth",\n  "pluto": false,\n}\n'],
  ['json', '{"planet": "Earth", "order": 3}\n{"planet": "Mars", "order": 4}\n'],
  ['ini', '[[planets]]\nname = "Earth"\norder = 3\n\n[[planets]]\nname = "Mars"\norder = 4\n'],
  ['xml', '<?xml version="1.0" encoding="UTF-8"?>\n<planets>\n  <planet order="3">Earth</planet>\n</planets>\n'],
  ['xml', '<ul>\n  <li><a href="/earth">Earth</a></li>\n  <li>Mars</li>\n</ul>\n'],
  ['yaml', 'services:\n  web:\n    image: nginx:latest\n    ports:\n      - "8080:80"\n'],
  ['yaml', '- name: Earth\n  order: 3\n- name: Mars\n  order: 4\n'],
  ['python', 'import sys\nfor line in sys.stdin:\n    print(line.strip().upper())\n'],
  ['bash', 'npm install\nnpm run build\ncd dist && ls -la\n'],
  ['powershell', '$here = Split-Path -Parent $MyInvocation.MyCommand.Path\n$sut = (Split-Path -Leaf $MyInvocation.MyCommand.Path)\n'],
  ['powershell', "$env:MV_DOC_CHUNK = '262144'\nnode tools/qa/run.cjs\n"],
  ['graphql', 'type Planet {\n  name: String!\n  moons: [Moon!]!\n}\n'],
  ['asm', 'again:  or      byte ptr [rax], 1       ; 1st multiple\n        or      byte ptr [rax+rcx], 2   ; 2nd\n        add     rax, r8\n        jb      again\n'],
  ['asm', 'main:\n\tpushq\t%rbp\n\tmovq\t%rsp, %rbp\n\tmovl\t$5, -4(%rbp)\n\tcall\tputs@PLT\n.L2:\n\tret\n'],
  ['asm', 'section .data\nmsg db "Hi; there", 10\nlen equ $ - msg\nsection .text\nglobal _start\n_start:\n  mov rax, 1 ; write\n  mov edx, len\n  syscall\n'],
  ['asm', '_main:\n  stp x29, x30, [sp, #-16]!\n  mov w0, #0x10 // c\n  b.ne loop\n  ldp x29, x30, [sp], #16\n  ret\n'],
  ['asm', 'loop:\n  lw a0, 0(sp)\n  addi a0, a0, -1\n  bnez a0, loop\n'],
  ['asm', '0000000000401136 <main>:\n  401136:\t55                   \tpush   rbp\n  401137:\t48 89 e5             \tmov    rbp,rsp\n  40113f:\te8 00 ff ff ff       \tcall   401040 <puts@plt>\n'],
  ['c', '#include <stdio.h>\nint main(void) {\n  __asm__("mov eax, 1\\n"\n          "mov ebx, 2\\n");\n  printf("hi");\n}\n'],
  ['javascript', "import fs from 'node:fs';\nexport default async function main() {\n  return fs.promises.readFile('a.txt', 'utf8');\n}\n"],
];

// Plain text that must stay uncolored, including prose that earlier rules or
// the statistical fallback took for code.
const PLAIN = [
  'Note: Earth is the third planet; Mars is the fourth (and red).\n',
  '- Mercury is closest to the Sun.\n- Venus is the hottest planet.\n- Earth has one moon.\n',
  '2026-12-22 08:01:02 INFO Server started on port 8080\n2026-12-22 08:01:05 WARN Slow request: /api/planets (812 ms)\n',
  'planet,order,moons\nMercury,1,0\nVenus,2,0\nEarth,3,1\n',
  'The page worker emits the footnote footer at the end of the render pass, so the local copy does not need to do it.\n',
  'Counting the editor matches in a worker was tried: select the text from the page, then measure it again.\n',
  '- Passed: the virtual store benchmark at 1,000,000,000 bytes.\n- Passed: the renderer harness before adding the fixture.\n',
  '**[Windows installer (.exe)](https://example.com/setup.exe)** · **[ZIP](https://example.com/app.zip)**\n',
  'Run `node tools/export.cjs --check` to validate the catalog (it fails on missing keys).\n',
  'Add R1 and R2 to the board; then test D1.\nMove C3 next to R1, and push S1 to check it.\nCall me when it is done.\n',
  'This is ordinary prose about functions and examples.',
];

function checkSamples() {
  for (const [language, text] of Object.entries(SAMPLES)) assert.equal(code.detect(text), language, `sample: ${language}`);
  for (const [language, text] of MORE) assert.equal(code.detect(text), language, `more: ${text.slice(0, 40)}`);
  for (const text of PLAIN) assert.equal(code.detect(text), '', `plain text detected as code: ${text.slice(0, 50)}`);
  assert.equal(code.highlight(PLAIN.at(-1), ''), null);
}

// Each folder's color follows from what the tree says about it, and the colored
// text reads back exactly as written.
function checkTrees() {
  const classesOf = (tree) => {
    const html = code.highlight(tree, 'tree');
    const plain = html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    assert.equal(plain, tree, 'tree text is unchanged');
    return new Map(Array.from(html.matchAll(/<span class="tree-(?!branch|note)([^"]*)">([^<]*)<\/span>/g),
      ([, classes, name]) => [name, classes.replaceAll('tree-', '')]));
  };
  const found = classesOf([
    'app/', '├── src/', '│   ├── main.ts', '│   └── cart.ts', '├── public/', '│   ├── logo.svg', '│   └── README.md',
    '├── docs/', '├── kiln/', '├── mix/', '│   ├── a.py', '│   └── b.csv', '├── shots/', '│   ├── one.png',
    '│   ├── two.png', '│   └── ...', '├── art/          # icons', '├── node_modules/', '│   └── index.js',
    '├── out/          # generated', '└── thing', ''
  ].join('\r\n'));
  const expected = {
    'app/': 'root folder', 'src/': 'code folder', 'main.ts': 'code', 'public/': 'img folder guess', 'docs/': 'doc folder guess',
    'kiln/': 'unknown folder', 'mix/': 'mixed folder', 'shots/': 'img folder guess', 'art/': 'img folder guess',
    'node_modules/': 'gen folder', 'index.js': 'gen', 'out/': 'gen folder', thing: 'unknown'
  };
  for (const [name, classes] of Object.entries(expected)) assert.equal(found.get(name), classes, `tree: ${name}`);
  assert.equal(code.highlight('a <b> & c/\n└── x.md', 'tree').includes('<b>'), false, 'names are escaped');
  assert.equal(code.normalize('dirtree'), 'tree');
  const deep = Array.from({ length: 500 }, (_, i) => `${'│   '.repeat(i % 100)}├── d${i}/`).join('\n');
  const before = performance.now();
  assert.ok(deep.length < 128 * 1024 && code.highlight(deep, 'tree'));
  assert.ok(performance.now() - before < 2000, 'a large, deep tree is colored quickly');
  const huge = 'root/\n' + Array.from({ length: 200000 }, (_, i) => `├── file${i}.js`).join('\n');
  assert.ok(huge.length > 3 * 1024 * 1024);
  assert.equal(code.detect(huge), 'tree');
  assert.equal(code.highlight(huge, ''), null, 'a large tree is not marked up as a whole');
  assert.equal(code.isLargeTree(huge, ''), true);
  assert.equal(code.isLargeTree(huge, 'plaintext'), false);
  assert.equal(code.isLargeTree(huge.slice(0, 100 * 1024), 'tree'), false);
  // Styled by parts, a tree looks the same as when marked up.
  const painted = (text, chunk, pieceLines) => {
    const index = code.treeIndex();
    for (let from = 0; from < text.length; from += chunk) index.add(text.slice(from, from + chunk));
    const tree = index.end();
    const lines = text.split('\n');
    const runs = [];
    let offset = 0;
    for (let first = 0; first < lines.length; first += pieceLines) {
      const piece = lines.slice(first, first + pieceLines).join('\n') + (first + pieceLines < lines.length ? '\n' : '');
      tree.runs(piece, first, false, (start, end, classes) => runs.push(`${offset + start}-${offset + end} ${classes}`));
      offset += piece.length;
    }
    return runs.sort();
  };
  const marked = (text) => {
    const runs = [];
    let offset = 0;
    for (const [, classes, content, between] of code.highlight(text, 'tree')
      .matchAll(/<span class="([^"]*)">([^<]*)<\/span>|([^<]+)/g)) {
      const piece = content ?? between;
      // A carriage return is not styled.
      const length = piece.endsWith('\r') ? piece.length - 1 : piece.length;
      if (classes && length) runs.push(`${offset}-${offset + length} ${classes}`);
      offset += piece.length;
    }
    assert.equal(offset, text.length);
    return runs.sort();
  };
  const sample = ['', '│', 'app/', '├── src/', '│   └── main.ts   # entry', '├── docs', '│   ├── a.md', '│   └── …',
    '├── node_modules/', '│   ├── pkg/', '│   │   └── index.js', '│   └── x.js', '├── out   # generated',
    '│   └── y.py', '├── kiln/', '│', '└── thing', ''];
  for (const text of [sample.join('\n'), sample.join('\r\n')]) {
    for (const [chunk, pieceLines] of [[1e9, 1e9], [7, 3], [1, 1]]) {
      assert.deepEqual(painted(text, chunk, pieceLines), marked(text), 'the two ways of styling agree');
    }
  }
  // The output of Windows tree, with its own branches and unbranched files.
  for (const [bar, tee, end] of [['|', '+---', '\\---'], ['¦', '+---', '\\---'], ['\uFFFD', '+---', '\\---'], ['ª', '+---', '\\---'], ['│', '├───', '└───']]) {
    const listing = ['Folder PATH listing for volume Windows', 'Volume serial number is 1234-ABCD', 'C:.',
      `${bar}   notes #2.md`, `${bar}`, `${tee}Disc #1`, `${bar}   ${end}node_modules`, `${bar}           index.js`,
      `${tee}src`, `${bar}       main.ts`, `${bar}       util.ts`, `${end}alpha`, `    ${end}beta`, `            a.py`,
      '            b.py', ''].join('\r\n');
    assert.equal(code.detect(listing), 'tree', `Windows tree with ${tee}`);
    const roles = Object.fromEntries([...code.highlight(listing, 'tree').matchAll(/<span class="tree-(?!branch|note)([^"]*)">([^<]*)<\/span>/g)]
      .map(([, classes, name]) => [name, classes.replace(/tree-/g, '')]));
    assert.deepEqual(roles, { 'C:.': 'root folder', 'notes #2.md': 'doc', 'Disc #1': 'unknown folder', node_modules: 'gen folder',
      'index.js': 'gen', src: 'code folder', 'main.ts': 'code', 'util.ts': 'code', alpha: 'code folder', beta: 'code folder',
      'a.py': 'code', 'b.py': 'code' });
    for (const [chunk, pieceLines] of [[1e9, 1e9], [7, 3], [1, 1]]) {
      assert.deepEqual(painted(listing, chunk, pieceLines), marked(listing), 'Windows tree: the two ways of styling agree');
    }
  }
  assert.equal(code.detect('Folder PATH listing\r\nVolume serial number is 1234-ABCD\r\nC:.\r\n    a.txt\r\n    b.txt\r\n'), 'tree');
  assert.equal(code.detect('steps:\n    first one\n    second one\n    third one\n'), '');

  let last = null;
  const index = code.treeIndex();
  index.add(huge);
  index.end().runs('└── file199999.js', 199999, false, (start, end, kind) => { last = kind; });
  assert.equal(last, 'tree-code', 'a large tree is still styled, by lines');
}

// What each part of an assembly line is, in the dialects people paste.
function checkAssembly() {
  const plain = (html) => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
  const parts = (text) => {
    const html = code.highlight(text, 'asm');
    assert.equal(plain(html), text, 'assembly text is unchanged');
    return Array.from(html.matchAll(/<span class="hljs-(\w+)">([^<]*)<\/span>/g), ([, kind, word]) => kind + ' ' + plain(word).trim());
  };
  for (const [text, want] of [
    ['again:  or byte ptr [rax+rcx], 2 ; 2nd; "x"', ['symbol again:', 'keyword or', 'attr byte', 'attr ptr', 'type rax', 'type rcx', 'number 2', 'comment ; 2nd; "x"']],
    ['mov rdi,QWORD PTR [rsp+0x40]', ['keyword mov', 'type rdi', 'attr QWORD', 'attr PTR', 'type rsp', 'number 0x40']],
    ['\tvporq zmm31, zmm0, [rdi]', ['keyword vporq', 'type zmm31', 'type zmm0', 'type rdi']],
    ['jz run_512_next_word', ['keyword jz', 'symbol run_512_next_word']],
    ['jmp rax', ['keyword jmp', 'type rax']],
    ['mov edi, rax_total', ['keyword mov', 'type edi']],
    ['movl $5, %eax # five', ['keyword movl', 'number $5', 'type %eax', 'comment # five']],
    ['add x0, x1, #16', ['keyword add', 'type x0', 'type x1', 'number #16']],
    ['lock xadd [rdi], eax', ['keyword lock xadd', 'type rdi', 'type eax']],
    ['msg: .asciz "a;b"', ['symbol msg:', 'meta .asciz', 'string "a;b"']],
    ['len equ 13', ['symbol len', 'keyword equ', 'number 13']],
    ['#define N 3', ['meta #define N 3']],
    ['/* mov\n rax */', ['comment /* mov\n rax */']],
  ]) assert.deepEqual(parts(text), want, text);
  for (const name of ['nasm', 'ASM', 'gas', 'assembly', 'x86asm']) assert.equal(code.normalize(name), 'asm', name);
  const long = '        mov     rax, [rdi+rcx*8]   ; c\r\n'.repeat(20000);
  const before = performance.now();
  assert.ok(code.highlight(long, 'asm') && code.detect(long) === 'asm');
  assert.ok(performance.now() - before < 5000, 'long assembly is colored quickly');
}

function checkJsonLimit() {
  const item = (i) => ({ name: `Planet ${i}`, moons: i % 7, ring: i % 3 === 0 });
  const fits = JSON.stringify(Array.from({ length: 15000 }, (_, i) => item(i)));
  assert.ok(fits.length > 16000 && fits.length < 1000000);
  assert.equal(code.detect(fits), 'json', 'JSON past the 16 KB code limit is still detected');
  const tooBig = JSON.stringify(Array.from({ length: 40000 }, (_, i) => item(i)));
  assert.ok(tooBig.length > 1000000);
  assert.equal(code.detect(tooBig), '', 'JSON over 1 MB is not parsed for detection');
  assert.equal(code.highlight(tooBig, ''), null);
  assert.equal(code.detect('{ "unterminated": [1, 2 '), '');
}

// Highlighted code with a line over 2,000 characters wraps: selecting with
// the mouse in one long highlighted line froze the Reader.
function checkSizes() {
  const script = 'const total = items.reduce((sum, item) => sum + item.count, 0);\n'.repeat(4000);
  assert.ok(script.length > 200000);
  assert.equal(code.detect(script), 'javascript', 'code past 16 KB is detected');
  assert.ok(code.highlight(script, 'javascript'), 'code past 16 KB is colored');
  assert.equal(code.highlight('the quick brown fox jumps '.repeat(1000), 'cpp'), null,
    'a long run of words without punctuation would take minutes');
  assert.ok(code.highlight('the quick brown fox jumps '.repeat(100), 'cpp'), 'a short block is colored whatever it holds');
  assert.ok(code.highlight('{"k": "' + 'word '.repeat(20000) + '"}', 'json'), 'JSON is not limited by runs');
  const records = '{"id": 1, "ok": true}\n'.repeat(5000);
  assert.equal(code.detect(records), 'json', 'JSON Lines of any count');
}

function checkLongLineWrap() {
  assert.equal(code.wrapsHighlighted('x'.repeat(2000)), false);
  assert.equal(code.wrapsHighlighted('x'.repeat(2001)), true);
  assert.equal(code.wrapsHighlighted(('x'.repeat(2000) + '\r\n').repeat(40)), false, 'line breaks end a line');
  assert.equal(code.highlightedCodeClass('{"a": 1}'), 'syntax-code');
  const minified = JSON.stringify(Array.from({ length: 3000 }, (_, i) => ({ n: i, mean: i / 7 })));
  assert.equal(code.highlightedCodeClass(minified), 'syntax-code syntax-code-wrap');
}

checkExamples();
checkSamples();
checkTrees();
checkAssembly();
checkJsonLimit();
checkSizes();
checkLongLineWrap();
console.log('code language detection: examples, samples, plain text, sizes, JSON limit and long-line wrap pass');
