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
  const automaticLanguages = ['python', 'javascript', 'typescript', 'java', 'c', 'cpp', 'csharp', 'go', 'rust', 'ruby'];
  function normalize(info) {
    const name = String(info || '').trim().split(/\s+/, 1)[0].toLowerCase();
    if (Object.hasOwn(aliases, name)) return aliases[name];
    const grammar = root.hljs?.getLanguage(name);
    return languages.find(([canonical]) => grammar && root.hljs.getLanguage(canonical) === grammar)?.[0] || name;
  }
  function detect(text) {
    if (!root.hljs || text.length < 12 || text.length > 16000 || !/[{};=()\[\]#<>$:+-]/.test(text)) return '';
    const sample = text.slice(0, 8192);
    // Prefer syntax that uniquely identifies a language before statistical scoring.
    if (/<\?php\b/.test(sample)) return 'php';
    if (/^\s*(?:import\s+(?:SwiftUI|Foundation)\b|@(?:main|State|Published)\b)|\bfunc\s+\w+\s*\([^\n]*\)\s*->/m.test(sample)) return 'swift';
    if (/\b(?:fun\s+(?:main|\w+)\s*\(|import\s+kotlin\.|(?:val|var)\s+\w+\s*:\s*(?:String|Int|Boolean)\b)/.test(sample)) return 'kotlin';
    if (/\b(?:Get|Set|New|Remove|Add|Invoke|Write|Out|Where|ForEach)-[A-Za-z]+\b|\$PS(?:Item|VersionTable)\b/i.test(sample)) return 'powershell';
    if (/^\s*#![^\n]*\b(?:ba|z|da)?sh\b|\b(?:then|do)\s*\n[\s\S]*?^\s*(?:fi|done)\s*$/m.test(sample)) return 'bash';
    if (/<!doctype\s+html\b|<\/?(?:html|head|body|div|span|script|style|svg)\b[^>]*>/i.test(sample)) return 'xml';
    if (/\b(?:select\s+[\s\S]+?\s+from\s+|insert\s+into\s+|create\s+table\s+|update\s+\w+\s+set\s+)/i.test(sample)) return 'sql';
    if (/^diff --git\s|^@@\s+-\d+(?:,\d+)?\s+\+\d+/m.test(sample)) return 'diff';
    if (/^\s*(?:apiVersion|kind):\s*\S/m.test(sample) && /^\s*(?:metadata|spec):\s*$/m.test(sample)) return 'yaml';
    if (text.length <= 16000 && /^[\s]*[\[{]/.test(text)) {
      try { const value = JSON.parse(text); if (value && typeof value === 'object') return 'json'; } catch { /* Not JSON. */ }
    }
    if (/\b(?:interface|type)\s+\w+\s*(?:\{|=)|\b(?:const|let)\s+\w+\s*:\s*\w+/.test(sample)) return 'typescript';
    if (/\b(?:std::|#\s*include\s*<(?:iostream|vector|string|memory)>|namespace\s+\w+\s*\{)/.test(sample)) return 'cpp';
    if (/\b(?:using\s+System\b|Console\.Write(?:Line)?\s*\(|namespace\s+[\w.]+\s*;)/.test(sample)) return 'csharp';
    if (/\b(?:System\.out\.print(?:ln)?|public\s+(?:static\s+)?(?:class|void|int)\b|import\s+java\.)/.test(sample)) return 'java';
    if (/\b(?:package\s+\w+\s*\n|func\s+(?:\w+\s*)?\([^\n]*\)\s*(?:\{|\w))/.test(sample)) return 'go';
    if (/\b(?:fn\s+\w+\s*\(|let\s+mut\s+\w+|(?:println|format|vec)!\s*[\[(])/.test(sample)) return 'rust';
    if (/#\s*include\s*<(?:stdio|stdlib|stdint|stdbool|string)\.h>|\b(?:printf|scanf)\s*\(/.test(sample)) return 'c';
    if (/\b(?:function\s+\w+\s*\([^)]*\)\s*\{|(?:const|let)\s+\w+\s*=.*=>)/.test(sample)) return 'javascript';
    if (/^\s*(?:async\s+)?def\s+\w+\s*\([^\n]*\)\s*(?:->\s*[^:]+)?\s*:/m.test(sample)) return 'python';
    if (/^\s*def\s+\w+(?:\([^\n]*\))?\s*$[\s\S]*?^\s*end\s*$/m.test(sample)) return 'ruby';
    try {
      const result = root.hljs.highlightAuto(sample, automaticLanguages);
      if (result.relevance < 5 || result.relevance - (result.secondBest?.relevance || 0) < 2) return '';
      if (['c', 'cpp', 'javascript', 'typescript', 'java', 'csharp'].includes(result.language)) return '';
      return result.language || '';
    } catch { return ''; }
  }
  function resolve(text, info) {
    const explicit = normalize(info);
    return explicit ? (explicit === 'plaintext' ? '' : explicit) : detect(text);
  }
  function highlight(text, info) {
    const language = resolve(text, info);
    const maxLength = language === 'json' ? 1000000 : 16000;
    if (!language || text.length > maxLength || !root.hljs?.getLanguage(language)) return null;
    try { return root.hljs.highlight(text, { language, ignoreIllegals: true }).value; }
    catch { return null; }
  }
  root.markdownVisionCode = { languages, normalize, detect, resolve, highlight };
})(typeof self === 'undefined' ? globalThis : self);
