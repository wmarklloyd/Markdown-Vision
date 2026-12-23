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
    ['vbnet', 'Visual Basic .NET'], ['wasm', 'WebAssembly'], ['python-repl', 'Python console']
  ];
  const aliases = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
    py: 'python', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', rs: 'rust', rb: 'ruby',
    text: 'plaintext', txt: 'plaintext', plain: 'plaintext', none: 'plaintext', auto: '' };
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
  function detect(text) {
    if (!root.hljs || text.length < 12) return '';
    if (detectJson(text)) return 'json';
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
    const language = resolve(text, info);
    if (!language || text.length > MAX_HIGHLIGHTED_CHARS || !root.hljs?.getLanguage(language)) return null;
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
  root.markdownVisionCode = { languages, normalize, detect, resolve, highlight, wrapsHighlighted, highlightedCodeClass };
})(typeof self === 'undefined' ? globalThis : self);
