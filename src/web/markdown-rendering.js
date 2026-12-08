'use strict';
(function (root) {
  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[char]);
  }

  function readListItem(line) {
    const item = line.match(/^([ \t]*)([-+*]|\d+[.)])([ \t]+)(?:(\[[ xX]\])([ \t]+|$))?(.*)$/);
    if (!item) return null;
    const [, indent, marker, spacing, task, taskSpacing, body] = item;
    const prefix = indent + marker + spacing;
    return { indent, marker, prefix, task, taskSpacing, body, bodyStart: line.length - body.length };
  }

  function renderFence(tokens, index) {
    const { content, info } = tokens[index];
    const text = content.replace(/\n$/, '');
    const detected = root.markdownVisionCode.normalize(info) ? '' : root.markdownVisionCode.detect(text);
    const highlighted = root.markdownVisionCode.highlight(text, root.markdownVisionCode.normalize(info) ? info : (detected || 'plaintext'));
    const codeInfo = escapeHtml(info.trim().split(/\s+/, 1)[0].slice(0, 80));
    const attributes = ' data-code-info="' + codeInfo + '" data-code-detected="' + escapeHtml(detected) + '"';
    return highlighted === null
      ? '<pre' + attributes + '><code>' + escapeHtml(text) + '</code></pre>\n'
      : '<pre' + attributes + '><code class="syntax-code">' + highlighted + '</code></pre>\n';
  }

  function decorateMarkdown(tokens, lines, locale, taskLabel) {
    const aliases = new Map();
    const usedIds = new Set();
    const nextSuffix = new Map();
    for (const token of tokens) {
      if (token.type !== 'inline') continue;
      const children = token.children;
      for (let index = 0; index < children.length - 2; index += 1) {
        const link = children[index];
        const label = children[index + 1];
        const href = link.type === 'link_open' && link.attrGet('href');
        if (href && /^#[\w-]+$/.test(href) && label.type === 'text' && children[index + 2].type === 'link_close') {
          aliases.set(label.content.toLowerCase(), href.slice(1));
        }
      }
    }

    for (const [index, token] of tokens.entries()) {
      if (token.type === 'heading_open') {
        const text = tokens[index + 1].children.map(({ type, content }) =>
          ['text', 'code_inline', 'image'].includes(type) ? content : '').join('').trim().toLowerCase();
        const slug = text.replace(/[^\p{L}\p{N}_ -]/gu, '').replace(/\s+/g, '-');
        const section = text.match(/^(\d+)\.\s/);
        const base = aliases.get(text) || slug || 'section';
        let id = base;
        if (usedIds.has(id)) {
          let suffix = nextSuffix.get(base) ?? 1;
          do { id = base + '-' + suffix++; } while (usedIds.has(id));
          nextSuffix.set(base, suffix);
        }
        usedIds.add(id);
        token.attrSet('id', id);
        if (section) {
          const shortId = 'section-' + section[1];
          if (!usedIds.has(shortId)) {
            usedIds.add(shortId);
            token.attrSet('data-section-anchor', shortId);
          }
        }
      }

      if (token.type !== 'list_item_open' || !token.map) continue;
      const item = readListItem(lines[token.map[0]] || '');
      const inline = tokens[index + 2];
      const text = inline?.children?.[0];
      if (!item?.task || tokens[index + 1]?.type !== 'paragraph_open' || text?.type !== 'text'
          || !text.content.startsWith(item.task)) continue;
      token.attrJoin('class', 'markdown-task');
      text.content = text.content.slice(item.task.length).trimStart();
      const checkbox = Object.assign(new token.constructor('html_inline', '', 0), {
        content: `<input type="checkbox" lang="${escapeHtml(locale)}" aria-label="${escapeHtml(taskLabel)}" disabled`
          + (item.task === '[ ]' ? '' : ' checked') + '> '
      });
      inline.children.unshift(checkbox);
    }
  }

  function usesBatchedMarkdown(source, name = '') {
    if (/\.json$/i.test(name)) return false;
    if (source.length > 1_000_000) return true;
    if (source.length < 128_000) return false;
    // Dense tables and lists can produce more nodes than much larger prose files.
    let offset = -1;
    for (let lines = 0; lines < 8000; lines++) {
      offset = source.indexOf('\n', offset + 1);
      if (offset < 0) return false;
    }
    return true;
  }

  root.markdownVisionRendering = { readListItem, renderFence, decorateMarkdown, usesBatchedMarkdown };
})(typeof self === 'undefined' ? globalThis : self);
