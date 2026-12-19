import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

function createTurndown() {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
    strongDelimiter: '**',
  });

  td.use(gfm);

  // Strip UI buttons/icons/tooltips that sneak inside Gemini message HTML
  td.remove((node) => {
    const tag = node.nodeName?.toLowerCase();
    if (tag === 'button' || tag === 'mat-icon' || tag === 'style' || tag === 'script') {
      return true;
    }
    const cls = typeof node.getAttribute === 'function' ? node.getAttribute('class') || '' : '';
    if (/\b(code-block-decoration|buttons|copy-button|tts-button|feedback|sr-only|cdk-visually-hidden)\b/i.test(cls)) {
      return true;
    }
    return false;
  });

  // Preserve Gemini custom <code-block> with language headers cleanly
  td.addRule('geminiCodeBlock', {
    filter(node) {
      if (!node || !node.nodeName) return false;
      const tag = node.nodeName.toLowerCase();
      if (tag === 'code-block') return true;
      if (tag === 'pre' && node.querySelector && node.querySelector('code')) return true;
      return false;
    },
    replacement(_content, node) {
      let lang = '';
      const headerSpan =
        node.querySelector?.('.code-block-decoration span') ||
        node.querySelector?.('[class*="header"] span');
      if (headerSpan && headerSpan.textContent) {
        const candidate = headerSpan.textContent.trim().toLowerCase();
        if (candidate && candidate !== 'copy code' && candidate.length <= 30 && !/\s{2,}/.test(candidate)) {
          lang = candidate.replace(/[^a-z0-9_+#.-]/g, '');
        }
      }
      const codeEl = node.querySelector?.('code') || node;
      if (!lang && codeEl.getAttribute) {
        const cls = codeEl.getAttribute('class') || '';
        const m = cls.match(/language-([a-z0-9_+#.-]+)/i);
        if (m) lang = m[1].toLowerCase();
      }
      const rawCode = (codeEl.textContent || '').replace(/\n$/, '');
      const fence = rawCode.includes('```') ? '````' : '```';
      return `\n\n${fence}${lang}\n${rawCode}\n${fence}\n\n`;
    },
  });

  // Preserve KaTeX math formulas cleanly from annotation or data-math
  td.addRule('geminiMath', {
    filter(node) {
      if (!node || typeof node.getAttribute !== 'function') return false;
      const cls = node.getAttribute('class') || '';
      return /\b(math-inline|math-block|katex)\b/i.test(cls) || node.hasAttribute('data-math');
    },
    replacement(_content, node) {
      const cls = node.getAttribute('class') || '';
      const isBlock = /\b(math-block|katex-display)\b/i.test(cls);
      const tex =
        node.getAttribute('data-math') ||
        node.querySelector?.('annotation[encoding="application/x-tex"]')?.textContent ||
        node.textContent ||
        '';
      const cleaned = tex.trim();
      if (!cleaned) return '';
      return isBlock ? `\n\n$$\n${cleaned}\n$$\n\n` : `$${cleaned}$`;
    },
  });

  return td;
}

const sharedTurndown = createTurndown();

export function htmlToMarkdown(html) {
  if (!html || !html.trim()) return '';
  const md = sharedTurndown.turndown(html);
  return md
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
