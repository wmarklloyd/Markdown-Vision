'use strict';
(function (root) {
  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[char]);
  }

  function configureGfmLinks(parser) {
    parser.core.ruler.after('inline', 'gfm_nested_strong', (state) => {
      for (const token of state.tokens) {
        if (token.type !== 'inline' || !token.children) continue;
        const stack = [];
        token.children = token.children.filter((child) => {
          if (child.nesting === 1) {
            const suppressed = child.type === 'strong_open' && stack.at(-1)?.type === 'strong_open';
            stack.push({ type: child.type, suppressed });
            return !suppressed;
          }
          if (child.nesting === -1) return !stack.pop()?.suppressed;
          return true;
        });
      }
    });
    parser.inline.ruler.before('strikethrough', 'gfm_single_strikethrough', (state, silent) => {
      if (silent || state.src.charCodeAt(state.pos) !== 0x7e) return false;
      const delimiter = state.scanDelims(state.pos, true);
      if (delimiter.length !== 1) return false;
      const token = state.push('text', '', 0);
      token.content = '~';
      state.delimiters.push({ marker: 0xe000, length: 0, token: state.tokens.length - 1,
        end: -1, open: delimiter.can_open, close: delimiter.can_close });
      state.pos++;
      return true;
    });
    parser.inline.ruler2.after('strikethrough', 'gfm_single_strikethrough', (state) => {
      const process = (delimiters) => {
        for (const delimiter of delimiters || []) {
          if (delimiter.marker !== 0xe000 || delimiter.end === -1) continue;
          const open = state.tokens[delimiter.token];
          const close = state.tokens[delimiters[delimiter.end].token];
          Object.assign(open, { type: 's_open', tag: 's', nesting: 1, markup: '~', content: '' });
          Object.assign(close, { type: 's_close', tag: 's', nesting: -1, markup: '~', content: '' });
        }
      };
      process(state.delimiters);
      for (const meta of state.tokens_meta) process(meta?.delimiters);
    });
    parser.linkify.set({ fuzzyLink: true });
    parser.linkify.add('www.', {
      validate(text, position) {
        const remaining = text.slice(position);
        const domain = /^[a-z\d_-]+(?:\.[a-z\d_-]+)+/i.exec(remaining);
        if (!domain || domain[0].split('.').slice(-2).some((part) => part.includes('_'))) return 0;
        let match = (/^[^\s<]*/.exec(remaining)?.[0] || '').replace(/[?!.,:*_~]+$/, '');
        match = match.replace(/&[a-z\d]+;$/i, '');
        if (match.endsWith(')')) {
          let balance = 0;
          for (const char of match) balance += char === '(' ? 1 : char === ')' ? -1 : 0;
          while (balance < 0 && match.endsWith(')')) { match = match.slice(0, -1); balance++; }
        }
        return match.length >= domain[0].length ? match.length : 0;
      },
      normalize(match) { match.url = 'http://' + match.raw; },
    });
    parser.core.ruler.after('linkify', 'gfm_fuzzy_links', (state) => {
      for (const token of state.tokens) {
        if (token.type !== 'inline' || !token.children) continue;
        const children = token.children;
        for (let i = children.length - 3; i >= 0; i--) {
          const open = children[i], label = children[i + 1], close = children[i + 2];
          if (open.type !== 'link_open' || open.markup !== 'linkify' || label.type !== 'text'
              || close.type !== 'link_close') continue;
          const href = open.attrGet('href') || '';
          const previous = children[i - 1];
          if (/^(?:https?:\/\/|ftp:\/\/|www\.)/i.test(label.content) && previous?.type === 'text'
              && previous.content && !/[\s*_~(]$/.test(previous.content)) {
            children.splice(i, 3, label);
            continue;
          }
          if (href.startsWith('http://') && !/^https?:\/\//i.test(label.content)
              && !/^www\./i.test(label.content)) {
            children.splice(i, 3, label);
            continue;
          }
          if (href.startsWith('mailto:') && !/^[a-z\d._+-]+@[a-z\d_-]+(?:\.[a-z\d_-]+)*\.[a-z\d_-]*[a-z\d]$/i.test(label.content)) {
            children.splice(i, 3, label);
            continue;
          }
          const next = children[i + 3];
          if (next?.type !== 'text' || !/^(?:https?:\/\/|ftp:\/\/|www\.)/i.test(label.content)) continue;
          const entity = label.content.match(/&[a-z\d]+$/i);
          if (entity && next.content.startsWith(';')) {
            label.content = label.content.slice(0, -entity[0].length);
            next.content = entity[0] + next.content;
            open.attrSet('href', parser.normalizeLink(/^www\./i.test(label.content) ? 'http://' + label.content : label.content));
          }
          const suffix = next.content.match(/^\)+[^\s<)]*[^\s<).,!?:;*_~]/);
          if (suffix) {
            label.content += suffix[0];
            next.content = next.content.slice(suffix[0].length);
            open.attrSet('href', parser.normalizeLink(/^www\./i.test(label.content) ? 'http://' + label.content : label.content));
          }
        }
      }
    });
  }

  const disallowedGfmHtmlTags = /<(?=\/?(?:title|textarea|style|xmp|noembed|noframes|script|plaintext)(?=[\t\n\f\r />]))/gi;

  function filterGfmHtml(tokens, iframeStack = []) {
    for (const token of tokens) {
      if (token.type === 'html_inline' || token.type === 'html_block') {
        disallowedGfmHtmlTags.lastIndex = 0;
        token.content = token.content.replace(disallowedGfmHtmlTags, '&lt;').replace(/<\/?iframe(?=[\t\n\f\r />])[^>]*>/gi, (tag) => {
          if (/^<\/iframe/i.test(tag)) return iframeStack.pop() ? tag : '&lt;' + tag.slice(1);
          const trusted = /\ssrc\s*=\s*(["'])https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}(?:\?start=\d+)?\1/i.test(tag);
          if (!/\/\s*>$/.test(tag)) iframeStack.push(trusted);
          return trusted ? tag : '&lt;' + tag.slice(1);
        });
      }
      if (token.children) filterGfmHtml(token.children, iframeStack);
    }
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
    const text = content;
    const detected = root.markdownVisionCode.normalize(info) ? '' : root.markdownVisionCode.detect(text);
    const highlighted = root.markdownVisionCode.highlight(text, root.markdownVisionCode.normalize(info) ? info : (detected || 'plaintext'));
    const codeInfo = escapeHtml(info.trim().split(/\s+/, 1)[0].slice(0, 80));
    const attributes = ' data-code-info="' + codeInfo + '" data-code-detected="' + escapeHtml(detected) + '"'
      + (content.endsWith('\n') ? ' data-code-terminal-newline="true"' : '');
    return highlighted === null
      ? '<pre' + attributes + '><code>' + escapeHtml(text) + '</code></pre>\n'
      : '<pre' + attributes + '><code class="syntax-code">' + highlighted + '</code></pre>\n';
  }

  function decorateMarkdown(tokens, lines, locale, taskLabel, alertLabels = {}, decorationState = null) {
    filterGfmHtml(tokens);
    const aliases = decorationState?.aliases || new Map();
    const usedIds = decorationState?.usedIds || new Set();
    const nextSuffix = decorationState?.nextSuffix || new Map();
    for (const token of tokens) {
      if (token.type !== 'inline') continue;
      const children = token.children;
      for (const child of children) {
        if (child.type === 's_open' || child.type === 's_close') child.tag = 'del';
      }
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
      if (token.type === 'blockquote_open' && token.level === 0 && tokens[index + 1]?.type === 'paragraph_open') {
        const inline = tokens[index + 2];
        const first = inline?.children?.[0];
        const marker = first?.type === 'text' && /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/.exec(first.content);
        const next = inline?.children?.[1];
        if (marker && (!next || next.type === 'softbreak' || next.type === 'hardbreak')) {
          const type = marker[1].toLowerCase();
          token.attrJoin('class', 'markdown-alert markdown-alert-' + type);
          const open = new token.constructor('strong_open', 'strong', 1);
          open.attrSet('class', 'markdown-alert-title');
          open.attrSet('lang', locale);
          open.attrSet('dir', 'auto');
          const label = new token.constructor('text', '', 0);
          label.content = alertLabels[type] || type[0].toUpperCase() + type.slice(1);
          const close = new token.constructor('strong_close', 'strong', -1);
          const separator = new token.constructor('text', '', 0);
          separator.content = ' ';
          inline.children.splice(0, next ? 2 : 1, open, label, close, ...(next ? [separator] : []));
        }
      }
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
      const inline = tokens[index + 2];
      const text = inline?.children?.[0];
      const task = inline?.content.match(/^\[([ xX])\](?=[ \t\n]|$)/);
      if (!task || tokens[index + 1]?.type !== 'paragraph_open' || text?.type !== 'text'
          || !text.content.startsWith(task[0])) continue;
      token.attrJoin('class', 'markdown-task');
      text.content = text.content.slice(task[0].length).replace(/^[ \t]+/, '');
      const checkbox = Object.assign(new token.constructor('html_inline', '', 0), {
        content: `<input type="checkbox" lang="${escapeHtml(locale)}" aria-label="${escapeHtml(taskLabel)}" disabled`
          + (task[1] === ' ' ? '' : ' checked') + '> '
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

  root.markdownVisionRendering = { readListItem, renderFence, decorateMarkdown, usesBatchedMarkdown, configureGfmLinks };
})(typeof self === 'undefined' ? globalThis : self);
