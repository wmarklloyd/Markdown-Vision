(function (root) {
  'use strict';
  const languages = [
    ['python', 'Python'], ['javascript', 'JavaScript'], ['typescript', 'TypeScript'],
    ['java', 'Java'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'],
    ['go', 'Go'], ['rust', 'Rust'], ['ruby', 'Ruby'], ['json', 'JSON']
  ];
  const aliases = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
    py: 'python', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', rs: 'rust', rb: 'ruby',
    text: 'plaintext', txt: 'plaintext', plain: 'plaintext', none: 'plaintext', auto: '' };
  const automaticLanguages = languages.filter(([name]) => name !== 'json').map(([name]) => name);
  function normalize(info) {
    const name = String(info || '').trim().split(/\s+/, 1)[0].toLowerCase();
    return Object.hasOwn(aliases, name) ? aliases[name] : name;
  }
  function detect(text) {
    if (!root.hljs || text.length < 24 || text.length > 16000 || !/[{};=()\[\]#]/.test(text)) return '';
    const sample = text.slice(0, 8192);
    // Prefer syntax that uniquely identifies a language before statistical scoring.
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
