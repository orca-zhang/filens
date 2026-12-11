import { renderLatexMath } from './latex-math';

interface LatexMeta {
  title?: string;
  author?: string;
  date?: string;
  macros: Map<string, string>;
}

const MATH_ENVS = new Set([
  'equation', 'equation*', 'align', 'align*', 'gather', 'gather*',
  'multline', 'multline*', 'eqnarray', 'eqnarray*', 'displaymath', 'flalign', 'flalign*'
]);

const CALLOUT_ENVS: Record<string, string> = {
  theorem: 'Theorem',
  lemma: 'Lemma',
  proposition: 'Proposition',
  corollary: 'Corollary',
  definition: 'Definition',
  remark: 'Remark',
  example: 'Example',
  conjecture: 'Conjecture',
  proof: 'Proof'
};

const CODE_ENVS = new Set(['verbatim', 'lstlisting', 'minted', 'alltt', 'Verbatim']);

function stripComments(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let inVerbatim = false;
  return lines.map(line => {
    if (/\\begin\{(verbatim|lstlisting|minted|Verbatim)\}/.test(line)) inVerbatim = true;
    if (inVerbatim) {
      if (/\\end\{(verbatim|lstlisting|minted|Verbatim)\}/.test(line)) inVerbatim = false;
      return line;
    }
    let out = '';
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '\\' && i + 1 < line.length) {
        out += line[i] + line[i + 1];
        i++;
        continue;
      }
      if (line[i] === '%') break;
      out += line[i];
    }
    return out;
  }).join('\n');
}

function readBalanced(src: string, start: number, open = '{', close = '}'): { content: string; end: number } | null {
  let i = start;
  while (i < src.length && /\s/.test(src[i])) i++;
  if (src[i] !== open) return null;
  i++;
  let depth = 1;
  const contentStart = i;
  while (i < src.length && depth > 0) {
    if (src[i] === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (src[i] === open) depth++;
    else if (src[i] === close) depth--;
    if (depth > 0) i++;
  }
  return { content: src.slice(contentStart, i), end: i + 1 };
}

function findMatchingEnvEnd(src: string, env: string, from: number): { bodyEnd: number; afterEnd: number } | null {
  const escaped = env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\\\(begin|end)\\{${escaped}\\}`, 'g');
  re.lastIndex = from;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    if (m[1] === 'begin') depth++;
    else depth--;
    if (depth === 0) {
      return { bodyEnd: m.index, afterEnd: re.lastIndex };
    }
  }
  return null;
}

function extractPreamble(clean: string): { meta: LatexMeta; body: string } {
  const macros = new Map<string, string>();
  const beginDoc = clean.search(/\\begin\{document\}/);
  const preamble = beginDoc >= 0 ? clean.slice(0, beginDoc) : clean;
  let body = clean;
  if (beginDoc >= 0) {
    const start = beginDoc + '\\begin{document}'.length;
    const endDoc = clean.indexOf('\\end{document}', start);
    body = endDoc >= 0 ? clean.slice(start, endDoc) : clean.slice(start);
  }

  const extractCmd = (name: string): string | undefined => {
    const idx = preamble.indexOf(`\\${name}`);
    if (idx < 0) return undefined;
    const group = readBalanced(preamble, idx + name.length + 1);
    return group?.content.trim();
  };

  // Extract simple zero-arg \newcommand{\foo}{bar}
  const ncRe = /\\(?:re)?newcommand\*?\{\\([a-zA-Z]+)\}(?:\[0\])?/g;
  let m: RegExpExecArray | null;
  while ((m = ncRe.exec(preamble)) !== null) {
    const group = readBalanced(preamble, ncRe.lastIndex);
    if (group) macros.set(m[1], group.content);
  }

  return {
    meta: {
      title: extractCmd('title'),
      author: extractCmd('author'),
      date: extractCmd('date'),
      macros
    },
    body
  };
}

class LatexDocumentRenderer {
  private sectionCount = 0;
  private subsectionCount = 0;
  private subsubsectionCount = 0;
  private equationCount = 0;
  private figureCount = 0;
  private tableCount = 0;
  private calloutCounts = new Map<string, number>();
  private labels = new Map<string, string>();
  private footnotes: string[] = [];

  constructor(
    private readonly doc: Document,
    private readonly meta: LatexMeta
  ) {}

  render(body: string): HTMLElement {
    const article = this.doc.createElement('article');
    article.className = 'filens-sci-article filens-latex-article';
    const hasMaketitle = /\\maketitle\b/.test(body);
    if (!hasMaketitle && this.meta.title) {
      article.appendChild(this.renderTitleBlock());
    }
    this.renderBlocks(body, article);

    if (this.footnotes.length > 0) {
      const hr = this.doc.createElement('hr');
      hr.className = 'filens-sci-rule';
      article.appendChild(hr);
      const ol = this.doc.createElement('ol');
      ol.className = 'filens-latex-footnotes';
      for (const note of this.footnotes) {
        const li = this.doc.createElement('li');
        this.renderInline(note, li);
        ol.appendChild(li);
      }
      article.appendChild(ol);
    }
    return article;
  }

  private renderTitleBlock(): HTMLElement {
    const header = this.doc.createElement('header');
    header.className = 'filens-latex-titleblock';
    if (this.meta.title) {
      const h1 = this.doc.createElement('h1');
      h1.className = 'filens-latex-title';
      this.renderInline(this.meta.title, h1);
      header.appendChild(h1);
    }
    if (this.meta.author) {
      const author = this.doc.createElement('div');
      author.className = 'filens-latex-author';
      this.renderInline(this.meta.author.replace(/\\and\b/g, ' · '), author);
      header.appendChild(author);
    }
    if (this.meta.date) {
      const date = this.doc.createElement('div');
      date.className = 'filens-latex-date';
      const dateText = this.meta.date.replace(/\\today\b/g, new Date().toLocaleDateString());
      this.renderInline(dateText, date);
      header.appendChild(date);
    }
    return header;
  }

  private renderBlocks(src: string, container: HTMLElement): void {
    let pos = 0;
    let paraBuf = '';

    const flushPara = () => {
      const trimmed = paraBuf.trim();
      paraBuf = '';
      if (!trimmed) return;
      const p = this.doc.createElement('p');
      p.className = 'filens-sci-p';
      this.renderInline(trimmed, p);
      if (p.childNodes.length > 0) container.appendChild(p);
    };

    while (pos < src.length) {
      // Blank line separates paragraphs
      const blankMatch = src.slice(pos).match(/^[ \t]*\n[ \t]*\n+/);
      if (blankMatch) {
        flushPara();
        pos += blankMatch[0].length;
        continue;
      }

      // Display math $$...$$
      if (src.startsWith('$$', pos)) {
        const end = src.indexOf('$$', pos + 2);
        if (end >= 0) {
          flushPara();
          this.appendDisplayMath(src.slice(pos + 2, end), container, false);
          pos = end + 2;
          continue;
        }
      }

      // Display math \[...\]
      if (src.startsWith('\\[', pos)) {
        const end = src.indexOf('\\]', pos + 2);
        if (end >= 0) {
          flushPara();
          this.appendDisplayMath(src.slice(pos + 2, end), container, false);
          pos = end + 2;
          continue;
        }
      }

      // \begin{env}
      if (src.startsWith('\\begin{', pos)) {
        const envGroup = readBalanced(src, pos + '\\begin'.length);
        if (envGroup) {
          const env = envGroup.content.trim();
          const match = findMatchingEnvEnd(src, env, envGroup.end);
          if (match) {
            flushPara();
            const envBody = src.slice(envGroup.end, match.bodyEnd);
            this.renderEnvironment(env, envBody, container);
            pos = match.afterEnd;
            continue;
          }
        }
      }

      // \maketitle
      if (src.startsWith('\\maketitle', pos) && !/[a-zA-Z]/.test(src[pos + 10] ?? '')) {
        flushPara();
        container.appendChild(this.renderTitleBlock());
        pos += 10;
        continue;
      }

      // Sectioning commands
      const secMatch = src.slice(pos).match(/^\\(part|chapter|section|subsection|subsubsection|paragraph)(\*)?(?=\s*[\[{])/);
      if (secMatch) {
        flushPara();
        const level = secMatch[1];
        const starred = Boolean(secMatch[2]);
        let next = pos + secMatch[0].length;
        // Skip optional short title [...]
        const opt = readBalanced(src, next, '[', ']');
        if (opt) next = opt.end;
        const titleGroup = readBalanced(src, next);
        if (titleGroup) {
          this.renderHeading(level, starred, titleGroup.content, container);
          pos = titleGroup.end;
          continue;
        }
      }

      // Horizontal rule \hrule / \noindent / \newpage / \clearpage
      const layoutMatch = src.slice(pos).match(/^\\(hrule|newpage|clearpage|pagebreak|tableofcontents|noindent|bigskip|medskip|smallskip)\b/);
      if (layoutMatch) {
        const cmd = layoutMatch[1];
        if (cmd === 'hrule' || cmd === 'newpage' || cmd === 'clearpage' || cmd === 'pagebreak') {
          flushPara();
          const hr = this.doc.createElement('hr');
          hr.className = 'filens-sci-rule';
          container.appendChild(hr);
        }
        pos += layoutMatch[0].length;
        continue;
      }

      paraBuf += src[pos++];
    }
    flushPara();
  }

  private lastAnchorNumber = '';

  private renderHeading(level: string, starred: boolean, title: string, container: HTMLElement): void {
    const tagMap: Record<string, string> = {
      part: 'h1', chapter: 'h1', section: 'h2', subsection: 'h3', subsubsection: 'h4', paragraph: 'h5'
    };
    let numPrefix = '';
    if (!starred) {
      if (level === 'section' || level === 'chapter') {
        this.sectionCount++;
        this.subsectionCount = 0;
        this.subsubsectionCount = 0;
        this.lastAnchorNumber = `${this.sectionCount}`;
        numPrefix = `${this.lastAnchorNumber} `;
      } else if (level === 'subsection') {
        this.subsectionCount++;
        this.subsubsectionCount = 0;
        this.lastAnchorNumber = `${this.sectionCount}.${this.subsectionCount}`;
        numPrefix = `${this.lastAnchorNumber} `;
      } else if (level === 'subsubsection') {
        this.subsubsectionCount++;
        this.lastAnchorNumber = `${this.sectionCount}.${this.subsectionCount}.${this.subsubsectionCount}`;
        numPrefix = `${this.lastAnchorNumber} `;
      }
    }
    const h = this.doc.createElement(tagMap[level] ?? 'h3');
    h.className = `filens-latex-heading filens-latex-${level}`;
    if (numPrefix) {
      const span = this.doc.createElement('span');
      span.className = 'filens-latex-secnum';
      span.textContent = numPrefix;
      h.appendChild(span);
    }
    this.renderInline(title, h);
    container.appendChild(h);
  }

  private appendDisplayMath(expr: string, container: HTMLElement, numbered: boolean, env?: string): void {
    const wrap = this.doc.createElement('div');
    wrap.className = 'filens-sci-math-display';
    let clean = expr.trim();
    const labelMatch = clean.match(/\\label\{([^}]+)\}/);
    let eqNum = '';
    if (numbered) {
      this.equationCount++;
      eqNum = String(this.equationCount);
      if (labelMatch) this.labels.set(labelMatch[1], eqNum);
    }
    clean = clean.replace(/\\label\{[^}]+\}/g, '');

    const mathExpr = env && (env.startsWith('align') || env.startsWith('gather') || env.startsWith('eqnarray') || env.startsWith('flalign'))
      ? `\\begin{${env}}${clean}\\end{${env}}`
      : clean;

    wrap.appendChild(renderLatexMath(this.doc, mathExpr, true));
    if (eqNum) {
      const num = this.doc.createElement('span');
      num.className = 'filens-latex-eqnum';
      num.textContent = `(${eqNum})`;
      wrap.appendChild(num);
    }
    container.appendChild(wrap);
  }

  private renderEnvironment(env: string, body: string, container: HTMLElement): void {
    if (MATH_ENVS.has(env)) {
      const numbered = !env.endsWith('*') && env !== 'displaymath';
      this.appendDisplayMath(body, container, numbered, env);
      return;
    }

    if (CODE_ENVS.has(env)) {
      const pre = this.doc.createElement('pre');
      pre.className = 'filens-sci-code';
      const code = this.doc.createElement('code');
      // Strip optional minted/lstlisting arguments at start of body
      let clean = body;
      if (env === 'minted') {
        const lang = readBalanced(clean, 0);
        if (lang) clean = clean.slice(lang.end);
      } else if (env === 'lstlisting') {
        const opt = readBalanced(clean, 0, '[', ']');
        if (opt) clean = clean.slice(opt.end);
      }
      code.textContent = clean.replace(/^\n/, '').replace(/\n$/, '');
      pre.appendChild(code);
      container.appendChild(pre);
      return;
    }

    if (env === 'abstract') {
      const sec = this.doc.createElement('section');
      sec.className = 'filens-latex-abstract';
      const h = this.doc.createElement('div');
      h.className = 'filens-latex-abstract-title';
      h.textContent = 'Abstract';
      sec.appendChild(h);
      this.renderBlocks(body, sec);
      container.appendChild(sec);
      return;
    }

    if (env === 'itemize' || env === 'enumerate' || env === 'description') {
      const list = this.doc.createElement(env === 'enumerate' ? 'ol' : 'ul');
      list.className = `filens-latex-list filens-latex-${env}`;
      const items = this.splitTopLevelItems(body);
      for (const item of items) {
        const li = this.doc.createElement('li');
        let text = item.trim();
        const opt = readBalanced(text, 0, '[', ']');
        if (opt) {
          const strong = this.doc.createElement('strong');
          this.renderInline(opt.content, strong);
          li.appendChild(strong);
          li.appendChild(this.doc.createTextNode(' '));
          text = text.slice(opt.end).trim();
        }
        this.renderBlocks(text, li);
        list.appendChild(li);
      }
      container.appendChild(list);
      return;
    }

    if (env === 'tabular' || env === 'tabular*') {
      container.appendChild(this.renderTabular(body, env === 'tabular*'));
      return;
    }

    if (env === 'table' || env === 'table*' || env === 'figure' || env === 'figure*') {
      const fig = this.doc.createElement('figure');
      fig.className = `filens-latex-float filens-latex-${env.replace('*', '')}`;
      // Skip optional placement [htbp]
      let clean = body.trim();
      const placement = readBalanced(clean, 0, '[', ']');
      if (placement) clean = clean.slice(placement.end);

      let captionText: string | undefined;
      const capIdx = clean.indexOf('\\caption');
      if (capIdx >= 0) {
        const capGroup = readBalanced(clean, capIdx + '\\caption'.length);
        if (capGroup) {
          captionText = capGroup.content;
          clean = clean.slice(0, capIdx) + clean.slice(capGroup.end);
        }
      }
      clean = clean.replace(/\\centering\b/g, '');
      this.renderBlocks(clean, fig);

      if (captionText !== undefined) {
        const isTable = env.startsWith('table');
        const num = isTable ? ++this.tableCount : ++this.figureCount;
        this.lastAnchorNumber = String(num);
        const labelMatch = clean.match(/\\label\{([^}]+)\}/) ?? captionText.match(/\\label\{([^}]+)\}/);
        if (labelMatch) this.labels.set(labelMatch[1].trim(), String(num));
        const cap = this.doc.createElement('figcaption');
        cap.className = 'filens-latex-caption';
        const strong = this.doc.createElement('strong');
        strong.textContent = `${isTable ? 'Table' : 'Figure'} ${num}: `;
        cap.appendChild(strong);
        this.renderInline(captionText, cap);
        fig.appendChild(cap);
      }
      container.appendChild(fig);
      return;
    }

    if (env === 'quote' || env === 'quotation') {
      const bq = this.doc.createElement('blockquote');
      bq.className = 'filens-latex-quote';
      this.renderBlocks(body, bq);
      container.appendChild(bq);
      return;
    }

    if (env === 'center') {
      const div = this.doc.createElement('div');
      div.className = 'filens-latex-center';
      this.renderBlocks(body, div);
      container.appendChild(div);
      return;
    }

    if (env in CALLOUT_ENVS) {
      const box = this.doc.createElement('div');
      box.className = `filens-latex-callout filens-latex-callout--${env}`;
      let clean = body.trim();
      let titleNote = '';
      const opt = readBalanced(clean, 0, '[', ']');
      if (opt) {
        titleNote = opt.content;
        clean = clean.slice(opt.end).trim();
      }
      const heading = this.doc.createElement('div');
      heading.className = 'filens-latex-callout-title';
      if (env === 'proof') {
        heading.textContent = titleNote ? `${titleNote}.` : 'Proof.';
      } else {
        const n = (this.calloutCounts.get(env) ?? 0) + 1;
        this.calloutCounts.set(env, n);
        heading.textContent = `${CALLOUT_ENVS[env]} ${n}${titleNote ? ` (${titleNote})` : ''}.`;
      }
      box.appendChild(heading);
      this.renderBlocks(clean, box);
      if (env === 'proof') {
        const qed = this.doc.createElement('span');
        qed.className = 'filens-latex-qed';
        qed.textContent = '□';
        box.appendChild(qed);
      }
      container.appendChild(box);
      return;
    }

    if (env === 'thebibliography') {
      const sec = this.doc.createElement('section');
      sec.className = 'filens-latex-bib';
      const h = this.doc.createElement('h2');
      h.className = 'filens-latex-heading filens-latex-section';
      h.textContent = 'References';
      sec.appendChild(h);
      let clean = body.trim();
      const widthArg = readBalanced(clean, 0);
      if (widthArg) clean = clean.slice(widthArg.end);
      const ol = this.doc.createElement('ol');
      ol.className = 'filens-latex-bib-list';
      for (const entry of clean.split(/\\bibitem(?:\[[^\]]*\])?\{[^}]*\}/).slice(1)) {
        const li = this.doc.createElement('li');
        this.renderInline(entry.trim(), li);
        ol.appendChild(li);
      }
      sec.appendChild(ol);
      container.appendChild(sec);
      return;
    }

    // Default: render inner blocks directly
    this.renderBlocks(body, container);
  }

  private splitTopLevelItems(body: string): string[] {
    const items: string[] = [];
    let depth = 0;
    let currentStart = -1;
    let i = 0;
    while (i < body.length) {
      if (body.startsWith('\\begin{', i)) {
        depth++;
        i += 7;
        continue;
      }
      if (body.startsWith('\\end{', i)) {
        depth = Math.max(0, depth - 1);
        i += 5;
        continue;
      }
      if (depth === 0 && body.startsWith('\\item', i) && !/[a-zA-Z]/.test(body[i + 5] ?? '')) {
        if (currentStart >= 0) items.push(body.slice(currentStart, i));
        currentStart = i + 5;
        i += 5;
        continue;
      }
      i++;
    }
    if (currentStart >= 0) items.push(body.slice(currentStart));
    return items;
  }

  private renderTabular(body: string, hasWidthArg: boolean): HTMLElement {
    let clean = body.trim();
    if (hasWidthArg) {
      const w = readBalanced(clean, 0);
      if (w) clean = clean.slice(w.end);
    }
    const spec = readBalanced(clean, 0);
    const aligns: string[] = [];
    if (spec) {
      for (const ch of spec.content) {
        if (ch === 'l') aligns.push('left');
        else if (ch === 'c') aligns.push('center');
        else if (ch === 'r') aligns.push('right');
        else if (ch === 'p' || ch === 'm' || ch === 'b') aligns.push('left');
      }
      clean = clean.slice(spec.end);
    }
    clean = clean.replace(/\\(hline|toprule|midrule|bottomrule|cline\{[^}]*\})/g, '');
    const rows = clean.split(/\\\\(?:\[[^\]]*\])?/).map(r => r.trim()).filter(Boolean);
    const table = this.doc.createElement('table');
    table.className = 'filens-sci-table';
    const tbody = this.doc.createElement('tbody');
    rows.forEach((rowStr, rowIndex) => {
      const tr = this.doc.createElement('tr');
      const cells = rowStr.split(/(?<!\\)&/);
      cells.forEach((cellStr, colIndex) => {
        const cell = this.doc.createElement(rowIndex === 0 ? 'th' : 'td');
        let content = cellStr.trim();
        const mcMatch = content.match(/^\\multicolumn\{(\d+)\}\{[^}]*\}/);
        if (mcMatch) {
          cell.colSpan = Math.max(1, Number(mcMatch[1]));
          const mcBody = readBalanced(content, mcMatch[0].length);
          if (mcBody) content = mcBody.content.trim();
        }
        if (aligns[colIndex]) cell.style.textAlign = aligns[colIndex];
        this.renderInline(content, cell);
        tr.appendChild(cell);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    return table;
  }

  private renderInline(src: string, target: HTMLElement): void {
    let pos = 0;
    let textBuf = '';
    const flushText = () => {
      if (!textBuf) return;
      const formatted = textBuf
        .replace(/---/g, '—')
        .replace(/--/g, '–')
        .replace(/``/g, '“')
        .replace(/''/g, '”')
        .replace(/~/g, '\u00a0');
      target.appendChild(this.doc.createTextNode(formatted));
      textBuf = '';
    };

    while (pos < src.length) {
      const ch = src[pos];

      // Inline math $...$
      if (ch === '$' && src[pos + 1] !== '$') {
        let end = pos + 1;
        while (end < src.length) {
          if (src[end] === '\\') { end += 2; continue; }
          if (src[end] === '$') break;
          end++;
        }
        if (end < src.length) {
          flushText();
          target.appendChild(renderLatexMath(this.doc, src.slice(pos + 1, end), false));
          pos = end + 1;
          continue;
        }
      }

      // Inline math \(...\)
      if (src.startsWith('\\(', pos)) {
        const end = src.indexOf('\\)', pos + 2);
        if (end >= 0) {
          flushText();
          target.appendChild(renderLatexMath(this.doc, src.slice(pos + 2, end), false));
          pos = end + 2;
          continue;
        }
      }

      // Line break \\
      if (src.startsWith('\\\\', pos)) {
        flushText();
        target.appendChild(this.doc.createElement('br'));
        pos += 2;
        const opt = readBalanced(src, pos, '[', ']');
        if (opt) pos = opt.end;
        continue;
      }

      // Group {...}
      if (ch === '{') {
        const group = readBalanced(src, pos);
        if (group) {
          flushText();
          this.renderInline(group.content, target);
          pos = group.end;
          continue;
        }
      }

      if (ch !== '\\') {
        textBuf += ch;
        pos++;
        continue;
      }

      // Backslash command
      const nextCh = src[pos + 1] ?? '';
      if (!/[a-zA-Z]/.test(nextCh)) {
        if ('%$&#_{}'.includes(nextCh)) textBuf += nextCh;
        else if (nextCh === ' ' || nextCh === ',' || nextCh === ';') textBuf += ' ';
        pos += 2;
        continue;
      }

      let endCmd = pos + 1;
      while (endCmd < src.length && /[a-zA-Z*]/.test(src[endCmd])) endCmd++;
      const cmd = src.slice(pos + 1, endCmd);
      pos = endCmd;

      // User macro expansion
      const macroBody = this.meta.macros.get(cmd);
      if (macroBody !== undefined) {
        flushText();
        this.renderInline(macroBody, target);
        continue;
      }

      if (cmd === 'textbf' || cmd === 'bf') {
        const g = readBalanced(src, pos);
        if (g) {
          flushText();
          const el = this.doc.createElement('strong');
          this.renderInline(g.content, el);
          target.appendChild(el);
          pos = g.end;
        }
        continue;
      }

      if (cmd === 'textit' || cmd === 'emph' || cmd === 'it') {
        const g = readBalanced(src, pos);
        if (g) {
          flushText();
          const el = this.doc.createElement('em');
          this.renderInline(g.content, el);
          target.appendChild(el);
          pos = g.end;
        }
        continue;
      }

      if (cmd === 'texttt' || cmd === 'code') {
        const g = readBalanced(src, pos);
        if (g) {
          flushText();
          const el = this.doc.createElement('code');
          el.className = 'filens-sci-inline-code';
          el.textContent = g.content.replace(/\\([_%&$#{}])/g, '$1');
          target.appendChild(el);
          pos = g.end;
        }
        continue;
      }

      if (cmd === 'underline' || cmd === 'sout' || cmd === 'textsc' || cmd === 'textsf' || cmd === 'textrm') {
        const g = readBalanced(src, pos);
        if (g) {
          flushText();
          const tag = cmd === 'underline' ? 'u' : cmd === 'sout' ? 's' : 'span';
          const el = this.doc.createElement(tag);
          if (cmd === 'textsc') el.style.fontVariant = 'small-caps';
          if (cmd === 'textsf') el.style.fontFamily = 'sans-serif';
          this.renderInline(g.content, el);
          target.appendChild(el);
          pos = g.end;
        }
        continue;
      }

      if (cmd === 'textcolor') {
        const c = readBalanced(src, pos);
        const body = c ? readBalanced(src, c.end) : null;
        if (c && body) {
          flushText();
          const span = this.doc.createElement('span');
          span.style.color = c.content.trim();
          this.renderInline(body.content, span);
          target.appendChild(span);
          pos = body.end;
        }
        continue;
      }

      if (cmd === 'href') {
        const url = readBalanced(src, pos);
        const label = url ? readBalanced(src, url.end) : null;
        if (url && label) {
          flushText();
          const a = this.doc.createElement('a');
          const safeHref = /^(https?:|mailto:)/i.test(url.content.trim()) ? url.content.trim() : '#';
          a.href = safeHref;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          this.renderInline(label.content, a);
          target.appendChild(a);
          pos = label.end;
        }
        continue;
      }

      if (cmd === 'url') {
        const url = readBalanced(src, pos);
        if (url) {
          flushText();
          const a = this.doc.createElement('a');
          const safeHref = /^(https?:|mailto:)/i.test(url.content.trim()) ? url.content.trim() : '#';
          a.href = safeHref;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = url.content.trim();
          target.appendChild(a);
          pos = url.end;
        }
        continue;
      }

      if (cmd === 'verb' || cmd === 'verb*') {
        const delim = src[pos];
        if (delim) {
          const end = src.indexOf(delim, pos + 1);
          if (end >= 0) {
            flushText();
            const code = this.doc.createElement('code');
            code.className = 'filens-sci-inline-code';
            code.textContent = src.slice(pos + 1, end);
            target.appendChild(code);
            pos = end + 1;
          }
        }
        continue;
      }

      if (cmd === 'footnote') {
        const g = readBalanced(src, pos);
        if (g) {
          flushText();
          this.footnotes.push(g.content);
          const sup = this.doc.createElement('sup');
          sup.className = 'filens-latex-fnref';
          sup.textContent = `[${this.footnotes.length}]`;
          target.appendChild(sup);
          pos = g.end;
        }
        continue;
      }

      if (cmd === 'cite' || cmd === 'citep' || cmd === 'citet') {
        const opt = readBalanced(src, pos, '[', ']');
        if (opt) pos = opt.end;
        const g = readBalanced(src, pos);
        if (g) {
          flushText();
          const span = this.doc.createElement('span');
          span.className = 'filens-latex-cite';
          span.textContent = `[${g.content.trim()}${opt ? `, ${opt.content.trim()}` : ''}]`;
          target.appendChild(span);
          pos = g.end;
        }
        continue;
      }

      if (cmd === 'ref' || cmd === 'eqref') {
        const g = readBalanced(src, pos);
        if (g) {
          flushText();
          const val = this.labels.get(g.content.trim()) ?? g.content.trim();
          const span = this.doc.createElement('span');
          span.className = 'filens-latex-ref';
          span.textContent = cmd === 'eqref' ? `(${val})` : val;
          target.appendChild(span);
          pos = g.end;
        }
        continue;
      }

      if (cmd === 'includegraphics') {
        const opt = readBalanced(src, pos, '[', ']');
        if (opt) pos = opt.end;
        const g = readBalanced(src, pos);
        if (g) {
          flushText();
          const box = this.doc.createElement('div');
          box.className = 'filens-latex-image-placeholder';
          box.textContent = `Figure asset: ${g.content.trim()}`;
          target.appendChild(box);
          pos = g.end;
        }
        continue;
      }

      if (cmd === 'LaTeX') { textBuf += 'LaTeX'; continue; }
      if (cmd === 'TeX') { textBuf += 'TeX'; continue; }
      if (cmd === 'ldots' || cmd === 'dots') { textBuf += '…'; continue; }
      if (cmd === 'label') {
        const g = readBalanced(src, pos);
        if (g) {
          if (this.lastAnchorNumber && !this.labels.has(g.content.trim())) {
            this.labels.set(g.content.trim(), this.lastAnchorNumber);
          }
          pos = g.end;
        }
        continue;
      }
      if (cmd === 'vspace' || cmd === 'hspace' || cmd === 'usepackage' || cmd === 'documentclass') {
        const opt = readBalanced(src, pos, '[', ']');
        if (opt) pos = opt.end;
        const g = readBalanced(src, pos);
        if (g) pos = g.end;
        continue;
      }
    }
    flushText();
  }
}

export function renderLatexDocument(doc: Document, source: string): HTMLElement {
  const clean = stripComments(source);
  const { meta, body } = extractPreamble(clean);
  return new LatexDocumentRenderer(doc, meta).render(body);
}
