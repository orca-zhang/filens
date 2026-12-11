import { renderLatexMath } from './latex-math';

interface LatexMeta {
  title?: string;
  author?: string;
  date?: string;
  macros: Map<string, string>;
  colors: Map<string, string>;
}

const BUILTIN_COLORS: Record<string, string> = {
  black: '#111827', white: '#ffffff', red: '#dc2626', green: '#16a34a', blue: '#2563eb',
  cyan: '#0891b2', magenta: '#db2777', yellow: '#ca8a04', orange: '#ea580c', purple: '#7c3aed',
  gray: '#64748b', darkgray: '#334155', lightgray: '#cbd5e1', teal: '#0d9488', violet: '#7c3aed',
  brown: '#92400e', olive: '#65a30d', pink: '#ec4899'
};

function parseLatexLengthPx(raw: string, fallback = 14): number {
  const m = raw.trim().match(/^(-?[0-9.]+)\s*(cm|mm|pt|in|em|ex|px)?$/i);
  if (!m) return fallback;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return fallback;
  switch ((m[2] ?? 'pt').toLowerCase()) {
    case 'cm': return val * 37.795;
    case 'mm': return val * 3.7795;
    case 'in': return val * 96;
    case 'em': return val * 13;
    case 'ex': return val * 6.5;
    case 'px': return val;
    case 'pt':
    default: return val * 1.3333;
  }
}

const FONT_SIZE_MAP: Record<string, string> = {
  tiny: '0.72em',
  scriptsize: '0.78em',
  footnotesize: '0.84em',
  small: '0.9em',
  normalsize: '1em',
  large: '1.12em',
  Large: '1.28em',
  LARGE: '1.46em',
  huge: '1.68em',
  Huge: '1.92em'
};

function resolveLatexColor(spec: string, customColors: Map<string, string>): string {
  const trimmed = spec.trim();
  const bang = trimmed.indexOf('!');
  if (bang >= 0) {
    const baseName = trimmed.slice(0, bang).trim();
    const rest = trimmed.slice(bang + 1).split('!');
    const pct = Math.min(100, Math.max(0, Number(rest[0])));
    const baseHex = customColors.get(baseName) ?? BUILTIN_COLORS[baseName.toLowerCase()];
    if (baseHex && /^#[0-9a-f]{6}$/i.test(baseHex) && Number.isFinite(pct)) {
      const mixHex = rest[1] ? (customColors.get(rest[1].trim()) ?? BUILTIN_COLORS[rest[1].trim().toLowerCase()] ?? '#ffffff') : '#ffffff';
      const f = pct / 100;
      const r = Math.round(parseInt(baseHex.slice(1, 3), 16) * f + parseInt(mixHex.slice(1, 3), 16) * (1 - f));
      const g = Math.round(parseInt(baseHex.slice(3, 5), 16) * f + parseInt(mixHex.slice(3, 5), 16) * (1 - f));
      const b = Math.round(parseInt(baseHex.slice(5, 7), 16) * f + parseInt(mixHex.slice(5, 7), 16) * (1 - f));
      return `rgb(${r},${g},${b})`;
    }
    return baseHex ?? baseName;
  }
  return customColors.get(trimmed) ?? BUILTIN_COLORS[trimmed.toLowerCase()] ?? trimmed;
}

function renderTikzSvg(doc: Document, body: string, colors: Map<string, string>): SVGSVGElement {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const scale = 38;
  const cmds = body.split(';').map(s => s.trim()).filter(Boolean);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const expand = (x: number, y: number) => {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  };

  interface TikzOp {
    kind: 'path' | 'rect' | 'circle' | 'node';
    pts?: Array<[number, number]>;
    cx?: number; cy?: number; r?: number;
    text?: string;
    stroke?: string; fill?: string; dash?: string; width?: number; arrow?: boolean;
  }
  const ops: TikzOp[] = [];

  for (const cmd of cmds) {
    const m = cmd.match(/^\\(draw|fill|filldraw|path|node)\b/);
    if (!m) continue;
    const verb = m[1];
    let rest = cmd.slice(m[0].length).trim();
    let opts = '';
    if (rest.startsWith('[')) {
      const optGroup = readBalanced(rest, 0, '[', ']');
      if (optGroup) { opts = optGroup.content; rest = rest.slice(optGroup.end).trim(); }
    }
    let stroke = verb === 'fill' ? 'none' : '#1e293b';
    let fill = verb === 'draw' ? 'none' : '#3b82f6';
    let dash: string | undefined;
    let width = 1.6;
    let arrow = false;
    for (const part of opts.split(',').map(s => s.trim()).filter(Boolean)) {
      if (part === '->' || part === '-stealth' || part === '-latex') arrow = true;
      else if (part === 'dashed') dash = '6,4';
      else if (part === 'dotted') dash = '2,3';
      else if (part === 'thick' || part === 'very thick') width = part === 'very thick' ? 2.8 : 2.2;
      else if (part.startsWith('draw=')) stroke = resolveLatexColor(part.slice(5), colors);
      else if (part.startsWith('fill=')) fill = resolveLatexColor(part.slice(5), colors);
      else if (part.startsWith('color=')) { stroke = resolveLatexColor(part.slice(6), colors); if (verb !== 'draw') fill = stroke; }
      else if (colors.has(part) || part.toLowerCase() in BUILTIN_COLORS || part.includes('!')) {
        const c = resolveLatexColor(part, colors);
        if (verb === 'fill') fill = c; else stroke = c;
      }
    }

    if (verb === 'node') {
      const atM = rest.match(/at\s*\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\)/);
      const braceIdx = rest.indexOf('{');
      const label = braceIdx >= 0 ? (readBalanced(rest, braceIdx)?.content ?? '') : '';
      const x = atM ? Number(atM[1]) : 0, y = atM ? Number(atM[2]) : 0;
      expand(x, y);
      ops.push({ kind: 'node', cx: x, cy: y, text: label, stroke });
      continue;
    }

    const circleM = rest.match(/\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\)\s*circle\s*(?:\(\s*([-0-9.]+)(?:cm|pt)?\s*\)|\[radius=([-0-9.]+))/);
    if (circleM) {
      const cx = Number(circleM[1]), cy = Number(circleM[2]), r = Number(circleM[3] ?? circleM[4] ?? 1);
      expand(cx - r, cy - r); expand(cx + r, cy + r);
      ops.push({ kind: 'circle', cx, cy, r, stroke, fill, dash, width });
      continue;
    }

    const rectM = rest.match(/\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\)\s*rectangle\s*\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\)/);
    if (rectM) {
      const x1 = Number(rectM[1]), y1 = Number(rectM[2]), x2 = Number(rectM[3]), y2 = Number(rectM[4]);
      expand(x1, y1); expand(x2, y2);
      ops.push({ kind: 'rect', pts: [[x1, y1], [x2, y2]], stroke, fill, dash, width });
      continue;
    }

    const pts: Array<[number, number]> = [];
    for (const pm of rest.matchAll(/\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\)/g)) {
      const x = Number(pm[1]), y = Number(pm[2]);
      expand(x, y);
      pts.push([x, y]);
    }
    if (pts.length >= 2) {
      ops.push({ kind: 'path', pts, stroke, fill: rest.includes('cycle') ? fill : 'none', dash, width, arrow });
    }
  }

  if (!Number.isFinite(minX)) { minX = 0; maxX = 4; minY = 0; maxY = 2; }
  const pad = 28;
  const W = Math.max(180, Math.round((maxX - minX) * scale + pad * 2));
  const H = Math.max(120, Math.round((maxY - minY) * scale + pad * 2));
  const mx = (x: number) => pad + (x - minX) * scale;
  const my = (y: number) => H - pad - (y - minY) * scale;

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'filens-nb-graphics filens-tikz-svg');

  for (const op of ops) {
    if (op.kind === 'path' && op.pts) {
      const poly = doc.createElementNS(SVG_NS, 'polyline');
      poly.setAttribute('fill', op.fill ?? 'none');
      poly.setAttribute('stroke', op.stroke ?? '#1e293b');
      poly.setAttribute('stroke-width', String(op.width ?? 1.6));
      if (op.dash) poly.setAttribute('stroke-dasharray', op.dash);
      poly.setAttribute('points', op.pts.map(([x, y]) => `${mx(x).toFixed(1)},${my(y).toFixed(1)}`).join(' '));
      svg.appendChild(poly);
    } else if (op.kind === 'rect' && op.pts) {
      const [p1, p2] = op.pts;
      const x = Math.min(mx(p1[0]), mx(p2[0])), y = Math.min(my(p1[1]), my(p2[1]));
      const r = doc.createElementNS(SVG_NS, 'rect');
      r.setAttribute('x', x.toFixed(1));
      r.setAttribute('y', y.toFixed(1));
      r.setAttribute('width', Math.abs(mx(p2[0]) - mx(p1[0])).toFixed(1));
      r.setAttribute('height', Math.abs(my(p2[1]) - my(p1[1])).toFixed(1));
      r.setAttribute('fill', op.fill ?? 'none');
      r.setAttribute('stroke', op.stroke ?? '#1e293b');
      r.setAttribute('stroke-width', String(op.width ?? 1.6));
      svg.appendChild(r);
    } else if (op.kind === 'circle' && op.cx !== undefined && op.cy !== undefined && op.r !== undefined) {
      const c = doc.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', mx(op.cx).toFixed(1));
      c.setAttribute('cy', my(op.cy).toFixed(1));
      c.setAttribute('r', (op.r * scale).toFixed(1));
      c.setAttribute('fill', op.fill ?? 'none');
      c.setAttribute('stroke', op.stroke ?? '#1e293b');
      c.setAttribute('stroke-width', String(op.width ?? 1.6));
      svg.appendChild(c);
    } else if (op.kind === 'node' && op.cx !== undefined && op.cy !== undefined && op.text) {
      const t = doc.createElementNS(SVG_NS, 'text');
      t.setAttribute('x', mx(op.cx).toFixed(1));
      t.setAttribute('y', (my(op.cy) + 4).toFixed(1));
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('font-size', '12');
      t.setAttribute('fill', '#0f172a');
      t.textContent = op.text.replace(/\$+/g, '');
      svg.appendChild(t);
    }
  }
  return svg;
}

function formatPictureLabelText(raw: string): string {
  return raw
    .replace(/\\le\b|\\leq\b/g, '≤')
    .replace(/\\ge\b|\\geq\b/g, '≥')
    .replace(/\\neq\b|\\ne\b/g, '≠')
    .replace(/\\times\b/g, '×')
    .replace(/\\pm\b/g, '±')
    .replace(/\\sim\b/g, '~')
    .replace(/\\approx\b/g, '≈')
    .replace(/\\to\b|\\rightarrow\b/g, '→')
    .replace(/\\mu\b/g, 'μ')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\sigma\b/g, 'σ')
    .replace(/\\lambda\b/g, 'λ')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\bullet\b/g, '●')
    .replace(/\\quad\b/g, '   ')
    .replace(/\\qquad\b/g, '      ')
    .replace(/\\[,;: ]/g, ' ')
    .replace(/\\([%$&#_{}])/g, '$1')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/~/g, '\u00a0');
}

function renderPictureSvg(
  doc: Document,
  body: string,
  colors: Map<string, string>,
  unitLengthPx: number
): SVGSVGElement {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let clean = body.trim();
  let w = 10, h = 6, x0 = 0, y0 = 0;
  const sizeM = clean.match(/^\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\)(?:\s*\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\))?/);
  if (sizeM) {
    w = Math.max(0.5, Number(sizeM[1]));
    h = Math.max(0.5, Number(sizeM[2]));
    if (sizeM[3] !== undefined && sizeM[4] !== undefined) {
      x0 = Number(sizeM[3]);
      y0 = Number(sizeM[4]);
    }
    clean = clean.slice(sizeM[0].length);
  }

  const scale = Math.max(unitLengthPx, 1) * 1.45;
  const pad = 18;
  const W = Math.max(180, Math.round(w * scale + pad * 2));
  const H = Math.max(120, Math.round(h * scale + pad * 2));
  const mx = (x: number) => pad + (x - x0) * scale;
  const my = (y: number) => pad + (y0 + h - y) * scale;

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'filens-nb-graphics filens-picture-svg');
  svg.style.width = '100%';
  svg.style.maxWidth = `${Math.min(W, 880)}px`;
  svg.style.height = 'auto';

  const defs = doc.createElementNS(SVG_NS, 'defs');
  const marker = doc.createElementNS(SVG_NS, 'marker');
  marker.setAttribute('id', 'filens-pic-arrow');
  marker.setAttribute('viewBox', '0 0 10 10');
  marker.setAttribute('refX', '8');
  marker.setAttribute('refY', '5');
  marker.setAttribute('markerWidth', '6');
  marker.setAttribute('markerHeight', '6');
  marker.setAttribute('orient', 'auto-start-reverse');
  const arrowPath = doc.createElementNS(SVG_NS, 'path');
  arrowPath.setAttribute('d', 'M 0 1 L 10 5 L 0 9 z');
  arrowPath.setAttribute('fill', 'context-stroke');
  marker.appendChild(arrowPath);
  defs.appendChild(marker);
  svg.appendChild(defs);

  interface PicState {
    x: number;
    y: number;
    color: string;
    strokeWidth: number;
    anchor: 'start' | 'middle' | 'end';
    baseline: 'auto' | 'central' | 'hanging';
    fontSize: number;
    parent: SVGElement;
  }

  const readCoord = (s: string, start: number): { x: number; y: number; end: number } | null => {
    const m = s.slice(start).match(/^\s*\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\)/);
    if (!m) return null;
    return { x: Number(m[1]), y: Number(m[2]), end: start + m[0].length };
  };

  interface InlineRun {
    kind: 'text' | 'swatch';
    text?: string;
    color: string;
    bold?: boolean;
    italic?: boolean;
    w?: number;
    h?: number;
  }

  const collectLabelRuns = (src: string, curColor: string, bold = false, italic = false): InlineRun[] => {
    const runs: InlineRun[] = [];
    let p = 0;
    let buf = '';
    const flush = () => {
      if (!buf) return;
      runs.push({ kind: 'text', text: formatPictureLabelText(buf), color: curColor, bold, italic });
      buf = '';
    };
    while (p < src.length) {
      if (src[p] === '$') {
        const end = src.indexOf('$', p + 1);
        if (end >= 0) {
          flush();
          const inner = src.slice(p + 1, end).trim();
          const isSingleVar = /^[a-zA-Z]$/.test(inner);
          runs.push({
            kind: 'text',
            text: formatPictureLabelText(inner),
            color: curColor,
            bold,
            italic: italic || isSingleVar
          });
          p = end + 1;
          continue;
        }
      }
      if (src[p] === '{') {
        const g = readBalanced(src, p);
        if (g) {
          flush();
          runs.push(...collectLabelRuns(g.content, curColor, bold, italic));
          p = g.end;
          continue;
        }
      }
      if (src[p] === '\\') {
        const m = src.slice(p).match(/^\\([a-zA-Z]+)/);
        if (m) {
          const cmd = m[1];
          const after = p + m[0].length;
          if (cmd === 'textcolor') {
            const c = readBalanced(src, after);
            const b = c ? readBalanced(src, c.end) : null;
            if (c && b) {
              flush();
              runs.push(...collectLabelRuns(b.content, resolveLatexColor(c.content, colors), bold, italic));
              p = b.end;
              continue;
            }
          } else if (cmd === 'textbf' || cmd === 'bf') {
            const b = readBalanced(src, after);
            if (b) {
              flush();
              runs.push(...collectLabelRuns(b.content, curColor, true, italic));
              p = b.end;
              continue;
            }
          } else if (cmd === 'textit' || cmd === 'emph') {
            const b = readBalanced(src, after);
            if (b) {
              flush();
              runs.push(...collectLabelRuns(b.content, curColor, bold, true));
              p = b.end;
              continue;
            }
          } else if (cmd === 'rule') {
            const raise = readBalanced(src, after, '[', ']');
            const wArg = readBalanced(src, raise ? raise.end : after);
            const hArg = wArg ? readBalanced(src, wArg.end) : null;
            if (wArg && hArg) {
              flush();
              runs.push({
                kind: 'swatch',
                color: curColor,
                w: Math.max(8, parseLatexLengthPx(wArg.content, 16)),
                h: Math.max(2, parseLatexLengthPx(hArg.content, 2.5))
              });
              p = hArg.end;
              continue;
            }
          } else if (cmd === 'quad' || cmd === 'qquad') {
            buf += cmd === 'qquad' ? '      ' : '   ';
            p = after;
            continue;
          }
        }
      }
      buf += src[p++];
    }
    flush();
    return runs;
  };

  const renderLabel = (src: string, st: PicState) => {
    const trimmed = src.trim();
    if (!trimmed) return;
    // Fast-path centered bullet marker (e.g. \textcolor{evidence}{$\bullet$})
    const bulletM = trimmed.match(/^(?:\\textcolor\{([^}]+)\}\{)?\s*\$\\bullet\$\s*\}?$/);
    if (bulletM) {
      const c = doc.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', mx(st.x).toFixed(1));
      c.setAttribute('cy', my(st.y).toFixed(1));
      c.setAttribute('r', '3.5');
      c.setAttribute('fill', bulletM[1] ? resolveLatexColor(bulletM[1], colors) : st.color);
      st.parent.appendChild(c);
      return;
    }

    const runs = collectLabelRuns(trimmed, st.color);
    if (runs.length === 0) return;

    const hasSwatch = runs.some(r => r.kind === 'swatch');
    if (!hasSwatch) {
      const t = doc.createElementNS(SVG_NS, 'text');
      t.setAttribute('x', mx(st.x).toFixed(1));
      t.setAttribute('y', my(st.y).toFixed(1));
      t.setAttribute('text-anchor', st.anchor);
      t.setAttribute('dominant-baseline', st.baseline);
      t.setAttribute('font-size', String(st.fontSize));
      t.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
      for (const r of runs) {
        if (!r.text) continue;
        const ts = doc.createElementNS(SVG_NS, 'tspan');
        ts.setAttribute('fill', r.color);
        if (r.bold) ts.setAttribute('font-weight', '700');
        if (r.italic) ts.setAttribute('font-style', 'italic');
        ts.textContent = r.text;
        t.appendChild(ts);
      }
      st.parent.appendChild(t);
      return;
    }

    // Legend / mixed swatch + text line laid out horizontally
    let cursorX = mx(st.x);
    const cy = my(st.y);
    for (const r of runs) {
      if (r.kind === 'swatch') {
        const sw = r.w ?? 16;
        const sh = r.h ?? 2.5;
        const rect = doc.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', cursorX.toFixed(1));
        rect.setAttribute('y', (cy - sh / 2 - 2).toFixed(1));
        rect.setAttribute('width', sw.toFixed(1));
        rect.setAttribute('height', Math.max(2, sh).toFixed(1));
        rect.setAttribute('rx', '1');
        rect.setAttribute('fill', r.color);
        st.parent.appendChild(rect);
        cursorX += sw + 5;
      } else if (r.text) {
        const t = doc.createElementNS(SVG_NS, 'text');
        t.setAttribute('x', cursorX.toFixed(1));
        t.setAttribute('y', cy.toFixed(1));
        t.setAttribute('text-anchor', 'start');
        t.setAttribute('dominant-baseline', st.baseline);
        t.setAttribute('font-size', String(st.fontSize));
        t.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
        t.setAttribute('fill', r.color);
        if (r.bold) t.setAttribute('font-weight', '700');
        if (r.italic) t.setAttribute('font-style', 'italic');
        t.textContent = r.text;
        st.parent.appendChild(t);
        cursorX += r.text.length * st.fontSize * 0.56;
      }
    }
  };

  const execPicture = (src: string, st: PicState) => {
    let p = 0;
    let curColor = st.color;
    let curStroke = st.strokeWidth;
    let drewGraphics = false;

    while (p < src.length) {
      while (p < src.length && /\s/.test(src[p])) p++;
      if (p >= src.length) break;

      if (src[p] === '\\') {
        const m = src.slice(p).match(/^\\([a-zA-Z]+\*?)/);
        if (m) {
          const cmd = m[1];
          const after = p + m[0].length;

          if (cmd === 'put') {
            const c = readCoord(src, after);
            const g = c ? readBalanced(src, c.end) : null;
            if (c && g) {
              drewGraphics = true;
              execPicture(g.content, {
                ...st,
                x: st.x + c.x,
                y: st.y + c.y,
                color: curColor,
                strokeWidth: curStroke,
                anchor: 'start',
                baseline: 'auto'
              });
              p = g.end;
              continue;
            }
          }

          if (cmd === 'multiput') {
            const c1 = readCoord(src, after);
            const c2 = c1 ? readCoord(src, c1.end) : null;
            const nG = c2 ? readBalanced(src, c2.end) : null;
            const bodyG = nG ? readBalanced(src, nG.end) : null;
            if (c1 && c2 && nG && bodyG) {
              drewGraphics = true;
              const n = Math.min(200, Math.max(0, Math.round(Number(nG.content))));
              for (let k = 0; k < n; k++) {
                execPicture(bodyG.content, {
                  ...st,
                  x: st.x + c1.x + k * c2.x,
                  y: st.y + c1.y + k * c2.y,
                  color: curColor,
                  strokeWidth: curStroke
                });
              }
              p = bodyG.end;
              continue;
            }
          }

          if (cmd === 'textcolor') {
            const cG = readBalanced(src, after);
            const bG = cG ? readBalanced(src, cG.end) : null;
            if (cG && bG) {
              const col = resolveLatexColor(cG.content, colors);
              if (/\\(line|vector|circle|qbezier|put|multiput|linethickness|makebox|rotatebox)\b/.test(bG.content)) {
                drewGraphics = true;
                execPicture(bG.content, { ...st, color: col, strokeWidth: curStroke });
                p = bG.end;
                continue;
              }
            }
          }

          if (cmd === 'color') {
            const cG = readBalanced(src, after);
            if (cG) { curColor = resolveLatexColor(cG.content, colors); p = cG.end; continue; }
          }

          if (cmd === 'linethickness') {
            const g = readBalanced(src, after);
            if (g) { curStroke = Math.max(0.7, parseLatexLengthPx(g.content, 1.2) * 1.15); p = g.end; continue; }
          }
          if (cmd === 'thicklines') { curStroke = 1.6; p = after; continue; }
          if (cmd === 'thinlines') { curStroke = 0.85; p = after; continue; }

          if (cmd === 'line' || cmd === 'vector') {
            const dir = readCoord(src, after);
            const lenG = dir ? readBalanced(src, dir.end) : null;
            if (dir && lenG) {
              drewGraphics = true;
              const len = Number(lenG.content);
              const x1 = st.x, y1 = st.y;
              let x2 = x1, y2 = y1;
              if (dir.x === 0) {
                y2 = y1 + Math.sign(dir.y || 1) * len;
              } else {
                x2 = x1 + Math.sign(dir.x) * len;
                y2 = y1 + (dir.y / Math.abs(dir.x)) * len;
              }
              const line = doc.createElementNS(SVG_NS, 'line');
              line.setAttribute('x1', mx(x1).toFixed(1));
              line.setAttribute('y1', my(y1).toFixed(1));
              line.setAttribute('x2', mx(x2).toFixed(1));
              line.setAttribute('y2', my(y2).toFixed(1));
              line.setAttribute('stroke', curColor);
              line.setAttribute('stroke-width', curStroke.toFixed(2));
              line.setAttribute('stroke-linecap', 'round');
              if (cmd === 'vector') line.setAttribute('marker-end', 'url(#filens-pic-arrow)');
              st.parent.appendChild(line);
              p = lenG.end;
              continue;
            }
          }

          if (cmd === 'circle' || cmd === 'circle*') {
            const dG = readBalanced(src, after);
            if (dG) {
              drewGraphics = true;
              const r = Math.max(1.5, (Number(dG.content) / 2) * scale);
              const c = doc.createElementNS(SVG_NS, 'circle');
              c.setAttribute('cx', mx(st.x).toFixed(1));
              c.setAttribute('cy', my(st.y).toFixed(1));
              c.setAttribute('r', r.toFixed(1));
              c.setAttribute('fill', cmd === 'circle*' ? curColor : 'none');
              c.setAttribute('stroke', curColor);
              c.setAttribute('stroke-width', curStroke.toFixed(2));
              st.parent.appendChild(c);
              p = dG.end;
              continue;
            }
          }

          if (cmd === 'qbezier') {
            let next = after;
            const optN = readBalanced(src, next, '[', ']');
            if (optN) next = optN.end;
            const p1 = readCoord(src, next);
            const p2 = p1 ? readCoord(src, p1.end) : null;
            const p3 = p2 ? readCoord(src, p2.end) : null;
            if (p1 && p2 && p3) {
              drewGraphics = true;
              const pathEl = doc.createElementNS(SVG_NS, 'path');
              pathEl.setAttribute(
                'd',
                `M ${mx(p1.x).toFixed(1)} ${my(p1.y).toFixed(1)} Q ${mx(p2.x).toFixed(1)} ${my(p2.y).toFixed(1)} ${mx(p3.x).toFixed(1)} ${my(p3.y).toFixed(1)}`
              );
              pathEl.setAttribute('fill', 'none');
              pathEl.setAttribute('stroke', curColor);
              pathEl.setAttribute('stroke-width', curStroke.toFixed(2));
              pathEl.setAttribute('stroke-linecap', 'round');
              st.parent.appendChild(pathEl);
              p = p3.end;
              continue;
            }
          }

          if (cmd === 'makebox') {
            const dim = readCoord(src, after);
            if (dim) {
              let next = dim.end;
              const posOpt = readBalanced(src, next, '[', ']');
              let anchor: 'start' | 'middle' | 'end' = 'middle';
              let baseline: 'auto' | 'central' | 'hanging' = 'central';
              if (posOpt) {
                next = posOpt.end;
                const flags = posOpt.content;
                if (flags.includes('l')) anchor = 'start';
                else if (flags.includes('r')) anchor = 'end';
                if (flags.includes('b')) baseline = 'auto';
                else if (flags.includes('t')) baseline = 'hanging';
              }
              const bodyG = readBalanced(src, next);
              if (bodyG) {
                drewGraphics = true;
                execPicture(bodyG.content, {
                  ...st,
                  x: st.x + dim.x / 2,
                  y: st.y + dim.y / 2,
                  color: curColor,
                  strokeWidth: curStroke,
                  anchor,
                  baseline
                });
                p = bodyG.end;
                continue;
              }
            }
          }

          if (cmd === 'rotatebox') {
            const degG = readBalanced(src, after);
            const bodyG = degG ? readBalanced(src, degG.end) : null;
            if (degG && bodyG) {
              drewGraphics = true;
              const deg = Number(degG.content) || 0;
              const g = doc.createElementNS(SVG_NS, 'g');
              g.setAttribute('transform', `rotate(${-deg} ${mx(st.x).toFixed(1)} ${my(st.y).toFixed(1)})`);
              st.parent.appendChild(g);
              execPicture(bodyG.content, { ...st, color: curColor, strokeWidth: curStroke, parent: g });
              p = bodyG.end;
              continue;
            }
          }
        }
      }

      // If no picture primitive matched, treat the remainder as a rich SVG text/legend label
      if (!drewGraphics) {
        renderLabel(src.slice(p), { ...st, color: curColor, strokeWidth: curStroke });
        return;
      }
      p++;
    }
  };

  execPicture(clean, {
    x: 0,
    y: 0,
    color: '#0f172a',
    strokeWidth: 0.9,
    anchor: 'start',
    baseline: 'auto',
    fontSize: 11,
    parent: svg
  });
  return svg;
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
  const colors = new Map<string, string>();
  const beginDoc = clean.search(/\\begin\{document\}/);
  const preamble = beginDoc >= 0 ? clean.slice(0, beginDoc) : clean;
  let body = clean;
  if (beginDoc >= 0) {
    const start = beginDoc + '\\begin{document}'.length;
    const endDoc = clean.indexOf('\\end{document}', start);
    body = endDoc >= 0 ? clean.slice(start, endDoc) : clean.slice(start);
  }

  // Extract \definecolor{name}{HTML}{RRGGBB} and {rgb}{r,g,b}
  const dcRe = /\\definecolor\{([^}]+)\}\{(HTML|html|rgb|RGB)\}\{([^}]+)\}/g;
  let dcm: RegExpExecArray | null;
  while ((dcm = dcRe.exec(clean)) !== null) {
    const name = dcm[1].trim(), model = dcm[2], val = dcm[3].trim();
    if (model.toLowerCase() === 'html') colors.set(name, `#${val.replace(/^#/, '')}`);
    else if (model === 'RGB') {
      const [r, g, b] = val.split(',').map(n => Math.min(255, Math.max(0, Math.round(Number(n)))));
      colors.set(name, `#${[r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')}`);
    } else if (model === 'rgb') {
      const [r, g, b] = val.split(',').map(n => Math.min(255, Math.max(0, Math.round(Number(n) * 255))));
      colors.set(name, `#${[r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')}`);
    }
  }
  body = body.replace(dcRe, '');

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

  // Expand zero-arg preamble macros in body so table rows (e.g. \BwTableRows) and inline metrics resolve everywhere
  if (macros.size > 0) {
    const macroRe = /\\([a-zA-Z]+)(?:\{\}|(?![a-zA-Z]))/g;
    for (let pass = 0; pass < 2; pass++) {
      let changed = false;
      body = body.replace(macroRe, (full, name: string) => {
        const replacement = macros.get(name);
        if (replacement !== undefined) {
          changed = true;
          return replacement;
        }
        return full;
      });
      if (!changed) break;
    }
  }

  return {
    meta: {
      title: extractCmd('title'),
      author: extractCmd('author'),
      date: extractCmd('date'),
      macros,
      colors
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
  private bibNumbers = new Map<string, number>();
  private footnotes: string[] = [];
  private unitLengthPx = 1.3333;

  constructor(
    private readonly doc: Document,
    private readonly meta: LatexMeta
  ) {}

  private prescanReferences(body: string): void {
    // 1. Pre-index \bibitem{key} -> 1, 2, ...
    const bibRe = /\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g;
    let bm: RegExpExecArray | null;
    let bibIdx = 0;
    while ((bm = bibRe.exec(body)) !== null) {
      const key = bm[1].trim();
      if (key && !this.bibNumbers.has(key)) {
        this.bibNumbers.set(key, ++bibIdx);
      }
    }

    // 2. Pre-index figure / table / equation / section labels for forward \ref / \eqref
    let fig = 0, tab = 0, eq = 0, sec = 0, sub = 0, subsub = 0;
    const tokenRe = /\\(begin\{(figure\*?|table\*?|equation|align|gather|eqnarray)\}|section\*?\{|subsection\*?\{|subsubsection\*?\{|label\{([^}]+)\})/g;
    let m: RegExpExecArray | null;
    let lastNum = '';
    while ((m = tokenRe.exec(body)) !== null) {
      const full = m[1];
      if (full.startsWith('begin{figure')) {
        lastNum = String(++fig);
      } else if (full.startsWith('begin{table')) {
        lastNum = String(++tab);
      } else if (full.startsWith('begin{equation') || full.startsWith('begin{align') || full.startsWith('begin{gather') || full.startsWith('begin{eqnarray')) {
        lastNum = String(++eq);
      } else if (full.startsWith('section{')) {
        sec++; sub = 0; subsub = 0; lastNum = `${sec}`;
      } else if (full.startsWith('subsection{')) {
        sub++; subsub = 0; lastNum = `${sec}.${sub}`;
      } else if (full.startsWith('subsubsection{')) {
        subsub++; lastNum = `${sec}.${sub}.${subsub}`;
      } else if (full.startsWith('label{') && m[3]) {
        const key = m[3].trim();
        if (lastNum && !this.labels.has(key)) this.labels.set(key, lastNum);
      }
    }
  }

  render(body: string): HTMLElement {
    this.prescanReferences(body);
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
    let pendingRunIn: string | null = null;

    const flushPara = () => {
      const trimmed = paraBuf.trim();
      paraBuf = '';
      if (!trimmed && !pendingRunIn) return;
      const p = this.doc.createElement('p');
      p.className = pendingRunIn ? 'filens-sci-p filens-latex-p-runin' : 'filens-sci-p';
      if (pendingRunIn) {
        const strong = this.doc.createElement('strong');
        strong.className = 'filens-latex-runin';
        this.renderInline(pendingRunIn, strong);
        p.appendChild(strong);
        pendingRunIn = null;
      }
      if (trimmed) this.renderInline(trimmed, p);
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

      // Group wrapper {...} around block environments or font-size declarations
      if (src[pos] === '{') {
        const grp = readBalanced(src, pos);
        if (grp && (/\\begin\{/.test(grp.content) || /^\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|centering|setlength)\b/.test(grp.content.trim()))) {
          flushPara();
          let inner = grp.content.trim();
          let fontSize: string | undefined;
          const fsM = inner.match(/^\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)\b/);
          if (fsM) {
            fontSize = FONT_SIZE_MAP[fsM[1]];
            inner = inner.slice(fsM[0].length);
          }
          const savedUnit = this.unitLengthPx;
          if (fontSize) {
            const wrap = this.doc.createElement('div');
            wrap.style.fontSize = fontSize;
            this.renderBlocks(inner, wrap);
            container.appendChild(wrap);
          } else {
            this.renderBlocks(inner, container);
          }
          this.unitLengthPx = savedUnit;
          pos = grp.end;
          continue;
        }
      }

      // \begingroup / \endgroup / font-size switches at block level
      const grpCmdM = src.slice(pos).match(/^\\(begingroup|endgroup|centering|raggedright|raggedleft|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)\b/);
      if (grpCmdM) {
        pos += grpCmdM[0].length;
        continue;
      }

      // \setlength{\unitlength}{0.52cm} etc.
      const setLenM = src.slice(pos).match(/^\\(setlength|addtolength|setcounter)\b/);
      if (setLenM) {
        const a1 = readBalanced(src, pos + setLenM[0].length);
        const a2 = a1 ? readBalanced(src, a1.end) : null;
        if (a1 && a2) {
          if (setLenM[1] === 'setlength' && a1.content.trim() === '\\unitlength') {
            this.unitLengthPx = parseLatexLengthPx(a2.content, 14);
          }
          pos = a2.end;
          continue;
        }
      }

      // \input{file} / \include{file}
      const inputM = src.slice(pos).match(/^\\(input|include)\b/);
      if (inputM) {
        const g = readBalanced(src, pos + inputM[0].length);
        if (g) {
          flushPara();
          const pill = this.doc.createElement('div');
          pill.className = 'filens-latex-image-placeholder';
          pill.textContent = `Included LaTeX file: ${g.content.trim()}`;
          container.appendChild(pill);
          pos = g.end;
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
      const secMatch = src.slice(pos).match(/^\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(\*)?(?=\s*[\[{])/);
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
          if (level === 'paragraph' || level === 'subparagraph') {
            pendingRunIn = titleGroup.content;
            pos = titleGroup.end;
            while (pos < src.length && (src[pos] === ' ' || src[pos] === '\t' || src[pos] === '\n')) pos++;
            continue;
          }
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

    if (env === 'tikzpicture') {
      const wrap = this.doc.createElement('div');
      wrap.className = 'filens-latex-center';
      wrap.appendChild(renderTikzSvg(this.doc, body, this.meta.colors));
      container.appendChild(wrap);
      return;
    }

    if (env === 'picture') {
      const wrap = this.doc.createElement('div');
      wrap.className = 'filens-latex-center';
      wrap.appendChild(renderPictureSvg(this.doc, body, this.meta.colors, this.unitLengthPx));
      container.appendChild(wrap);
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
      // Strip @{...}, >{...}, <{...}, and p{width}/m{width}/b{width} brace arguments before reading l/c/r
      let sp = 0;
      const s = spec.content;
      while (sp < s.length) {
        const ch = s[sp];
        if ((ch === '@' || ch === '>' || ch === '<' || ch === '!') && s[sp + 1] === '{') {
          const skip = readBalanced(s, sp + 1);
          sp = skip ? skip.end : sp + 1;
          continue;
        }
        if ((ch === 'p' || ch === 'm' || ch === 'b') && s[sp + 1] === '{') {
          aligns.push('left');
          const skip = readBalanced(s, sp + 1);
          sp = skip ? skip.end : sp + 1;
          continue;
        }
        if (ch === 'l') aligns.push('left');
        else if (ch === 'c') aligns.push('center');
        else if (ch === 'r') aligns.push('right');
        sp++;
      }
      clean = clean.slice(spec.end);
    }
    const midruleIdx = clean.search(/\\midrule\b/);
    const hasHeaderRule = midruleIdx >= 0;
    const headerRowCount = hasHeaderRule
      ? clean.slice(0, midruleIdx).replace(/\\(hline|toprule|addlinespace(?:\[[^\]]*\])?)/g, '').split(/\\\\(?:\[[^\]]*\])?/).map(r => r.trim()).filter(Boolean).length
      : 0;
    clean = clean.replace(/\\(hline|toprule|midrule|bottomrule|addlinespace(?:\[[^\]]*\])?|cmidrule(?:\([^)]*\))?\{[^}]*\}|cline\{[^}]*\})/g, '');
    const rows = clean.split(/\\\\(?:\[[^\]]*\])?/).map(r => r.trim()).filter(Boolean);
    const table = this.doc.createElement('table');
    table.className = 'filens-sci-table';
    const tbody = this.doc.createElement('tbody');
    rows.forEach((rowStr, rowIndex) => {
      const tr = this.doc.createElement('tr');
      const cells = rowStr.split(/(?<!\\)&/);
      cells.forEach((cellStr, colIndex) => {
        const cell = this.doc.createElement(rowIndex < headerRowCount ? 'th' : 'td');
        let content = cellStr.trim();
        if (content.startsWith('\\multicolumn')) {
          const spanG = readBalanced(content, '\\multicolumn'.length);
          const alignG = spanG ? readBalanced(content, spanG.end) : null;
          const bodyG = alignG ? readBalanced(content, alignG.end) : null;
          if (spanG && alignG && bodyG) {
            cell.colSpan = Math.max(1, Number(spanG.content.trim()) || 1);
            const mcAlign = alignG.content.replace(/@\{[^}]*\}/g, '');
            if (mcAlign.includes('c')) cell.style.textAlign = 'center';
            else if (mcAlign.includes('r')) cell.style.textAlign = 'right';
            else if (mcAlign.includes('l')) cell.style.textAlign = 'left';
            content = bodyG.content.trim();
          }
        } else if (aligns[colIndex]) {
          cell.style.textAlign = aligns[colIndex];
        }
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
          span.style.color = resolveLatexColor(c.content, this.meta.colors);
          this.renderInline(body.content, span);
          target.appendChild(span);
          pos = body.end;
        }
        continue;
      }

      if (cmd === 'rule') {
        const raise = readBalanced(src, pos, '[', ']');
        let next = raise ? raise.end : pos;
        const w = readBalanced(src, next);
        const h = w ? readBalanced(src, w.end) : null;
        if (w && h) {
          flushText();
          const bar = this.doc.createElement('span');
          bar.style.display = 'inline-block';
          bar.style.width = w.content.trim();
          bar.style.height = h.content.trim();
          bar.style.backgroundColor = 'currentColor';
          bar.style.verticalAlign = raise ? raise.content.trim() : 'baseline';
          bar.style.borderRadius = '2px';
          target.appendChild(bar);
          pos = h.end;
        }
        continue;
      }

      if (cmd === 'makebox') {
        const w = readBalanced(src, pos, '[', ']');
        let next = w ? w.end : pos;
        const align = readBalanced(src, next, '[', ']');
        if (align) next = align.end;
        const body = readBalanced(src, next);
        if (body) {
          flushText();
          const box = this.doc.createElement('span');
          box.style.display = 'inline-block';
          box.style.position = 'relative';
          if (w) box.style.width = w.content.trim();
          if (align) {
            const a = align.content.trim();
            box.style.textAlign = a === 'r' ? 'right' : a === 'c' ? 'center' : 'left';
          }
          this.renderInline(body.content, box);
          target.appendChild(box);
          pos = body.end;
        }
        continue;
      }

      if (cmd === 'rlap' || cmd === 'llap') {
        const body = readBalanced(src, pos);
        if (body) {
          flushText();
          const span = this.doc.createElement('span');
          span.style.display = 'inline-block';
          span.style.width = '0';
          span.style.overflow = 'visible';
          span.style.whiteSpace = 'nowrap';
          if (cmd === 'llap') span.style.direction = 'rtl';
          this.renderInline(body.content, span);
          target.appendChild(span);
          pos = body.end;
        }
        continue;
      }

      if (cmd === 'colorbox' || cmd === 'fbox') {
        const c = cmd === 'colorbox' ? readBalanced(src, pos) : null;
        const body = readBalanced(src, c ? c.end : pos);
        if (body) {
          flushText();
          const span = this.doc.createElement('span');
          span.style.display = 'inline-block';
          span.style.padding = '1px 5px';
          span.style.borderRadius = '3px';
          if (c) span.style.backgroundColor = resolveLatexColor(c.content, this.meta.colors);
          if (cmd === 'fbox') span.style.border = '1px solid currentColor';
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
          const keys = g.content.split(',').map(k => k.trim()).filter(Boolean);
          const resolved = keys.map(k => {
            const num = this.bibNumbers.get(k);
            return num !== undefined ? String(num) : k;
          });
          const span = this.doc.createElement('span');
          span.className = 'filens-latex-cite';
          span.textContent = `[${resolved.join(', ')}${opt ? `, ${opt.content.trim()}` : ''}]`;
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
      if (cmd === 'quad') { textBuf += '\u2003'; continue; }
      if (cmd === 'qquad') { textBuf += '\u2003\u2003'; continue; }
      if (cmd === 'rotatebox') {
        const deg = readBalanced(src, pos);
        const body = deg ? readBalanced(src, deg.end) : null;
        if (deg && body) {
          flushText();
          const span = this.doc.createElement('span');
          span.style.display = 'inline-block';
          span.style.transform = `rotate(${-(Number(deg.content) || 0)}deg)`;
          this.renderInline(body.content, span);
          target.appendChild(span);
          pos = body.end;
        }
        continue;
      }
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
      if (cmd === 'setlength' || cmd === 'addtolength' || cmd === 'setcounter') {
        const a1 = readBalanced(src, pos);
        const a2 = a1 ? readBalanced(src, a1.end) : null;
        if (a1 && a2) {
          if (cmd === 'setlength' && a1.content.trim() === '\\unitlength') {
            this.unitLengthPx = parseLatexLengthPx(a2.content, 14);
          }
          pos = a2.end;
        }
        continue;
      }
      if (cmd === 'vspace' || cmd === 'hspace' || cmd === 'vspace*' || cmd === 'hspace*' || cmd === 'usepackage' || cmd === 'documentclass' || cmd === 'urlstyle' || cmd === 'bibliographystyle') {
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
  const clean = stripComments(source.replace(/\r\n?/g, '\n'));
  const { meta, body } = extractPreamble(clean);
  return new LatexDocumentRenderer(doc, meta).render(body);
}
