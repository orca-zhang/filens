const SKIP_TAGS = new Set(['CODE', 'PRE', 'SCRIPT', 'STYLE', 'TEXTAREA', 'MATH', 'SVG', 'NOSCRIPT', 'OPTION']);

const TEX_TOKEN_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$)/g;

function isLikelyInlineTex(inner: string): boolean {
  if (!inner) return false;
  // Reject currency ranges or prose starting with digits like "$100 to $200"
  if (/^\d[\d,.]*(?:\s+[a-zA-Z]|$)/.test(inner)) return false;
  // Accept if it contains explicit LaTeX/math syntax
  if (/[\\^_=<>+\-*/{}|]/.test(inner)) return true;
  // Accept short math variables like $x$, $n$, $E$, $x_1$
  if (/^[a-zA-Z]$/.test(inner)) return true;
  return false;
}

interface TextMatch {
  start: number;
  end: number;
  expr: string;
  display: boolean;
}

function findTexMatches(text: string): TextMatch[] {
  const matches: TextMatch[] = [];
  TEX_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TEX_TOKEN_RE.exec(text)) !== null) {
    const token = m[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      const expr = token.slice(2, -2).trim();
      if (expr) matches.push({ start: m.index, end: m.index + token.length, expr, display: true });
    } else if (token.startsWith('\\[') && token.endsWith('\\]')) {
      const expr = token.slice(2, -2).trim();
      if (expr) matches.push({ start: m.index, end: m.index + token.length, expr, display: true });
    } else if (token.startsWith('\\(') && token.endsWith('\\)')) {
      const expr = token.slice(2, -2).trim();
      if (expr) matches.push({ start: m.index, end: m.index + token.length, expr, display: false });
    } else if (token.startsWith('$') && token.endsWith('$')) {
      const expr = token.slice(1, -1);
      if (isLikelyInlineTex(expr)) {
        matches.push({ start: m.index, end: m.index + token.length, expr, display: false });
      }
    }
  }
  return matches;
}

function shouldSkipNode(node: Node): boolean {
  let parent = node.parentElement;
  while (parent) {
    if (SKIP_TAGS.has(parent.tagName.toUpperCase())) return true;
    parent = parent.parentElement;
  }
  return false;
}

/**
 * Lazily enhances embedded TeX formulas ($$...$$, \[...\], \(...\), and unambiguous $...$)
 * inside a rendered document subtree into native MathML.
 * Zero-cost fast path when no TeX delimiters are present.
 */
export async function renderEmbeddedTexMath(root: Element | null | undefined): Promise<number> {
  if (!root) return 0;
  const fullText = root.textContent ?? '';
  if (!fullText.includes('$') && !fullText.includes('\\(') && !fullText.includes('\\[')) {
    return 0;
  }

  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const candidates: Array<{ node: Text; matches: TextMatch[] }> = [];
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const text = current.nodeValue;
    if (!text || (!text.includes('$') && !text.includes('\\(') && !text.includes('\\['))) continue;
    if (shouldSkipNode(current)) continue;
    const matches = findTexMatches(text);
    if (matches.length > 0) candidates.push({ node: current as Text, matches });
  }

  if (candidates.length === 0) return 0;

  const { renderLatexMath } = await import('./latex-math');
  let count = 0;

  for (const { node, matches } of candidates) {
    if (!node.parentNode) continue;
    const text = node.nodeValue ?? '';
    const frag = doc.createDocumentFragment();
    let cursor = 0;
    for (const match of matches) {
      if (match.start > cursor) {
        frag.appendChild(doc.createTextNode(text.slice(cursor, match.start)));
      }
      frag.appendChild(renderLatexMath(doc, match.expr, match.display));
      count++;
      cursor = match.end;
    }
    if (cursor < text.length) {
      frag.appendChild(doc.createTextNode(text.slice(cursor)));
    }
    node.parentNode?.replaceChild(frag, node);
  }

  return count;
}
