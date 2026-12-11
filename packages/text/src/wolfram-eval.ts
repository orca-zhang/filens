const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_STEPS = 200_000;
const MAX_DEPTH = 64;

const SERIES_COLORS = ['#086788', '#d97706', '#059669', '#dc2626', '#7c3aed', '#2563eb'];

// --- Tokenizer ---

type TokKind = 'num' | 'str' | 'id' | 'op' | 'eof';
interface Tok { kind: TokKind; val: string; }

const MULTI_OPS = ['[[', ']]', ':=', '==', '!=', '<=', '>=', '&&', '||', '->', ':>', '<>', '/@', '@@', '/.', '*^'];

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    // Nested (* ... *) comments
    if (ch === '(' && src[i + 1] === '*') {
      i += 2;
      let depth = 1;
      while (i < src.length && depth > 0) {
        if (src[i] === '(' && src[i + 1] === '*') { depth++; i += 2; }
        else if (src[i] === '*' && src[i + 1] === ')') { depth--; i += 2; }
        else i++;
      }
      continue;
    }
    if (ch === '"') {
      i++;
      let s = '';
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) {
          const n = src[i + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          i += 2;
        } else {
          s += src[i++];
        }
      }
      if (src[i] === '"') i++;
      toks.push({ kind: 'str', val: s });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      if (src.startsWith('*^', i)) {
        i += 2;
        if (src[i] === '+' || src[i] === '-') i++;
        while (i < src.length && /[0-9]/.test(src[i])) i++;
      } else if ((src[i] === 'e' || src[i] === 'E') && /[0-9+-]/.test(src[i + 1] ?? '')) {
        i++;
        if (src[i] === '+' || src[i] === '-') i++;
        while (i < src.length && /[0-9]/.test(src[i])) i++;
      }
      toks.push({ kind: 'num', val: src.slice(start, i).replace('*^', 'e') });
      continue;
    }
    if (/[A-Za-z$#_]/.test(ch)) {
      const start = i;
      while (i < src.length && /[A-Za-z0-9$_#`]/.test(src[i])) i++;
      toks.push({ kind: 'id', val: src.slice(start, i) });
      continue;
    }
    let matched = false;
    for (const op of MULTI_OPS) {
      if (src.startsWith(op, i)) {
        toks.push({ kind: 'op', val: op });
        i += op.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      toks.push({ kind: 'op', val: ch });
      i++;
    }
  }
  toks.push({ kind: 'eof', val: '' });
  return toks;
}

// --- AST ---

type Ast =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'sym'; name: string }
  | { t: 'list'; items: Ast[] }
  | { t: 'call'; head: Ast; args: Ast[] }
  | { t: 'part'; expr: Ast; indices: Ast[] }
  | { t: 'bin'; op: string; l: Ast; r: Ast }
  | { t: 'un'; op: string; a: Ast }
  | { t: 'fn'; body: Ast }
  | { t: 'seq'; exprs: Ast[] };

class Parser {
  private pos = 0;
  constructor(private readonly toks: Tok[]) {}

  private peek(offset = 0): Tok {
    return this.toks[this.pos + offset] ?? { kind: 'eof', val: '' };
  }
  private next(): Tok {
    return this.toks[this.pos++] ?? { kind: 'eof', val: '' };
  }
  private matchOp(op: string): boolean {
    if (this.peek().kind === 'op' && this.peek().val === op) { this.pos++; return true; }
    return false;
  }

  parseProgram(): Ast {
    const exprs: Ast[] = [];
    while (this.peek().kind !== 'eof') {
      if (this.matchOp(';')) continue;
      exprs.push(this.parseCompound());
    }
    return { t: 'seq', exprs };
  }

  private parseCompound(): Ast {
    const exprs: Ast[] = [this.parseSet()];
    while (this.matchOp(';')) {
      const p = this.peek();
      if (p.kind === 'eof' || (p.kind === 'op' && (p.val === ')' || p.val === ']' || p.val === '}' || p.val === ','))) {
        exprs.push({ t: 'sym', name: 'Null' });
        break;
      }
      exprs.push(this.parseSet());
    }
    return exprs.length === 1 ? exprs[0] : { t: 'seq', exprs };
  }

  private parseSet(): Ast {
    let left = this.parsePureFn();
    if (this.matchOp('=')) return { t: 'bin', op: '=', l: left, r: this.parseSet() };
    if (this.matchOp(':=')) return { t: 'bin', op: ':=', l: left, r: this.parseSet() };
    return left;
  }

  private parsePureFn(): Ast {
    let left = this.parseReplace();
    if (this.matchOp('&')) return { t: 'fn', body: left };
    return left;
  }

  private parseReplace(): Ast {
    let left = this.parseRule();
    while (this.matchOp('/.')) {
      left = { t: 'bin', op: '/.', l: left, r: this.parseRule() };
    }
    return left;
  }

  private parseRule(): Ast {
    let left = this.parseOr();
    if (this.matchOp('->')) return { t: 'bin', op: '->', l: left, r: this.parseRule() };
    if (this.matchOp(':>')) return { t: 'bin', op: ':>', l: left, r: this.parseRule() };
    return left;
  }

  private parseOr(): Ast {
    let left = this.parseAnd();
    while (this.matchOp('||')) left = { t: 'bin', op: '||', l: left, r: this.parseAnd() };
    return left;
  }

  private parseAnd(): Ast {
    let left = this.parseCompare();
    while (this.matchOp('&&')) left = { t: 'bin', op: '&&', l: left, r: this.parseCompare() };
    return left;
  }

  private parseCompare(): Ast {
    let left = this.parseConcat();
    while (this.peek().kind === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(this.peek().val)) {
      const op = this.next().val;
      left = { t: 'bin', op, l: left, r: this.parseConcat() };
    }
    return left;
  }

  private parseConcat(): Ast {
    let left = this.parseAdd();
    while (this.matchOp('<>')) left = { t: 'bin', op: '<>', l: left, r: this.parseAdd() };
    return left;
  }

  private parseAdd(): Ast {
    let left = this.parseMul();
    while (this.peek().kind === 'op' && (this.peek().val === '+' || this.peek().val === '-')) {
      const op = this.next().val;
      left = { t: 'bin', op, l: left, r: this.parseMul() };
    }
    return left;
  }

  private canStartImplicitMul(): boolean {
    const t = this.peek();
    if (t.kind === 'id' || t.kind === 'num') return true;
    if (t.kind === 'op' && t.val === '(') return true;
    return false;
  }

  private parseMul(): Ast {
    let left = this.parseUnary();
    while (true) {
      if (this.matchOp('*')) {
        left = { t: 'bin', op: '*', l: left, r: this.parseUnary() };
      } else if (this.matchOp('/')) {
        left = { t: 'bin', op: '/', l: left, r: this.parseUnary() };
      } else if (this.canStartImplicitMul()) {
        left = { t: 'bin', op: '*', l: left, r: this.parseUnary() };
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): Ast {
    if (this.matchOp('-')) return { t: 'un', op: '-', a: this.parseUnary() };
    if (this.matchOp('+')) return this.parseUnary();
    if (this.matchOp('!')) return { t: 'un', op: '!', a: this.parseUnary() };
    return this.parsePower();
  }

  private parsePower(): Ast {
    let left = this.parseMapApply();
    if (this.matchOp('^')) return { t: 'bin', op: '^', l: left, r: this.parseUnary() };
    return left;
  }

  private parseMapApply(): Ast {
    let left = this.parsePostfix();
    if (this.matchOp('/@')) return { t: 'bin', op: '/@', l: left, r: this.parseMapApply() };
    if (this.matchOp('@@')) return { t: 'bin', op: '@@', l: left, r: this.parseMapApply() };
    return left;
  }

  private parsePostfix(): Ast {
    let expr = this.parseAtom();
    while (true) {
      if (this.matchOp('[[')) {
        const indices: Ast[] = [];
        while (this.peek().kind !== 'eof' && !(this.peek().kind === 'op' && this.peek().val === ']]')) {
          indices.push(this.parseCompound());
          this.matchOp(',');
        }
        this.matchOp(']]');
        expr = { t: 'part', expr, indices };
      } else if (this.matchOp('[')) {
        const args: Ast[] = [];
        while (this.peek().kind !== 'eof' && !(this.peek().kind === 'op' && this.peek().val === ']')) {
          args.push(this.parseCompound());
          this.matchOp(',');
        }
        this.matchOp(']');
        expr = { t: 'call', head: expr, args };
      } else if (this.matchOp(':')) {
        // Optional default argument pattern x_: default
        const def = this.parseAdd();
        expr = { t: 'bin', op: ':', l: expr, r: def };
      } else {
        break;
      }
    }
    return expr;
  }

  private parseAtom(): Ast {
    const t = this.peek();
    if (t.kind === 'num') { this.next(); return { t: 'num', v: Number(t.val) }; }
    if (t.kind === 'str') { this.next(); return { t: 'str', v: t.val }; }
    if (t.kind === 'id') { this.next(); return { t: 'sym', name: t.val }; }
    if (this.matchOp('(')) {
      const inner = this.parseCompound();
      this.matchOp(')');
      return inner;
    }
    if (this.matchOp('{')) {
      const items: Ast[] = [];
      while (this.peek().kind !== 'eof' && !(this.peek().kind === 'op' && this.peek().val === '}')) {
        items.push(this.parseCompound());
        this.matchOp(',');
      }
      this.matchOp('}');
      return { t: 'list', items };
    }
    this.next();
    return { t: 'sym', name: 'Null' };
  }
}

// --- Runtime Values ---

type WVal =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'null' }
  | { k: 'sym'; name: string }
  | { k: 'list'; items: WVal[] }
  | { k: 'rule'; lhs: WVal; rhs: WVal }
  | { k: 'fn'; body: Ast; closure: Env }
  | { k: 'svg'; title: string; svg: string };

interface UserRule {
  params: Array<{ name: string; defaultAst?: Ast }>;
  body: Ast;
}

interface Env {
  vars: Map<string, WVal>;
  rules: Map<string, UserRule[]>;
  parent?: Env;
}

export interface WolframEvalResult {
  figures: Array<{ title: string; svg: string }>;
  prints: string[];
  lastValue?: string;
  error?: string;
}

function asNum(v: WVal | undefined): number {
  if (!v) return NaN;
  if (v.k === 'num') return v.v;
  if (v.k === 'sym') {
    if (v.name === 'Pi') return Math.PI;
    if (v.name === 'E') return Math.E;
    if (v.name === 'Degree') return Math.PI / 180;
    if (v.name === 'Infinity') return Infinity;
  }
  return NaN;
}

function valToStr(v: WVal): string {
  if (v.k === 'num') return Number.isInteger(v.v) ? String(v.v) : String(Number(v.v.toPrecision(6)));
  if (v.k === 'str') return v.v;
  if (v.k === 'bool') return v.v ? 'True' : 'False';
  if (v.k === 'null') return '';
  if (v.k === 'sym') return v.name;
  if (v.k === 'list') return `{${v.items.map(valToStr).join(', ')}}`;
  if (v.k === 'rule') return `${valToStr(v.lhs)} -> ${valToStr(v.rhs)}`;
  if (v.k === 'svg') return `[Graphics: ${v.title}]`;
  return 'Function[...]';
}

function valsEqual(a: WVal, b: WVal): boolean {
  if (a.k !== b.k) return false;
  if (a.k === 'num' && b.k === 'num') return a.v === b.v;
  if (a.k === 'str' && b.k === 'str') return a.v === b.v;
  if (a.k === 'bool' && b.k === 'bool') return a.v === b.v;
  if (a.k === 'sym' && b.k === 'sym') return a.name === b.name;
  if (a.k === 'list' && b.k === 'list') {
    return a.items.length === b.items.length && a.items.every((x, i) => valsEqual(x, b.items[i]));
  }
  return false;
}

// --- SVG Plot Generators ---

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildLinePlotSvg(
  series: Array<{ points: Array<[number, number]>; label?: string; color?: string }>,
  opts: { title?: string; xLabel?: string; yLabel?: string; rangeY?: [number, number]; filled?: boolean; dots?: boolean } = {}
): string {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of series) {
    for (const [x, y] of s.points) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) { minX = 0; maxX = 1; minY = 0; maxY = 1; }
  if (opts.rangeY) { minY = opts.rangeY[0]; maxY = opts.rangeY[1]; }
  if (maxX === minX) { minX -= 1; maxX += 1; }
  if (maxY === minY) { minY -= 1; maxY += 1; }
  const padY = (maxY - minY) * 0.08;
  minY -= padY; maxY += padY;

  const W = 560, H = 340;
  const ml = 54, mr = 24, mt = opts.title ? 38 : 20, mb = 40;
  const pw = W - ml - mr, ph = H - mt - mb;
  const mx = (x: number) => ml + ((x - minX) / (maxX - minX)) * pw;
  const my = (y: number) => mt + ph - ((y - minY) / (maxY - minY)) * ph;

  const parts: string[] = [
    `<svg xmlns="${SVG_NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`
  ];

  if (opts.title) {
    parts.push(`<text x="${W / 2}" y="23" text-anchor="middle" font-family="system-ui,sans-serif" font-size="14" font-weight="600" fill="#0f172a">${escXml(opts.title)}</text>`);
  }

  // Grid & ticks
  for (let i = 0; i <= 4; i++) {
    const tx = minX + (maxX - minX) * (i / 4);
    const px = mx(tx);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${mt}" x2="${px.toFixed(1)}" y2="${mt + ph}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${mt + ph + 16}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" fill="#64748b">${Number(tx.toPrecision(3))}</text>`);

    const ty = minY + (maxY - minY) * (i / 4);
    const py = my(ty);
    parts.push(`<line x1="${ml}" y1="${py.toFixed(1)}" x2="${ml + pw}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${ml - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-family="system-ui,sans-serif" font-size="11" fill="#64748b">${Number(ty.toPrecision(3))}</text>`);
  }

  // Axes
  const zeroY = minY <= 0 && maxY >= 0 ? my(0) : mt + ph;
  const zeroX = minX <= 0 && maxX >= 0 ? mx(0) : ml;
  parts.push(`<line x1="${ml}" y1="${zeroY.toFixed(1)}" x2="${ml + pw}" y2="${zeroY.toFixed(1)}" stroke="#475569" stroke-width="1.2"/>`);
  parts.push(`<line x1="${zeroX.toFixed(1)}" y1="${mt}" x2="${zeroX.toFixed(1)}" y2="${mt + ph}" stroke="#475569" stroke-width="1.2"/>`);

  series.forEach((s, idx) => {
    const col = s.color ?? SERIES_COLORS[idx % SERIES_COLORS.length];
    const valid = s.points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (valid.length === 0) return;
    if (opts.filled && valid.length >= 2) {
      const firstX = mx(valid[0][0]).toFixed(1);
      const lastX = mx(valid[valid.length - 1][0]).toFixed(1);
      const pts = valid.map(([x, y]) => `${mx(x).toFixed(1)},${my(y).toFixed(1)}`).join(' ');
      parts.push(`<polygon points="${firstX},${zeroY.toFixed(1)} ${pts} ${lastX},${zeroY.toFixed(1)}" fill="${col}" fill-opacity="0.14"/>`);
    }
    if (valid.length >= 2 && !opts.dots) {
      const pts = valid.map(([x, y]) => `${mx(x).toFixed(1)},${my(y).toFixed(1)}`).join(' ');
      parts.push(`<polyline fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" points="${pts}"/>`);
    }
    if (opts.dots) {
      for (const [x, y] of valid) {
        parts.push(`<circle cx="${mx(x).toFixed(1)}" cy="${my(y).toFixed(1)}" r="3.2" fill="${col}"/>`);
      }
    }
  });

  if (opts.xLabel) {
    parts.push(`<text x="${ml + pw / 2}" y="${H - 6}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11.5" fill="#334155">${escXml(opts.xLabel)}</text>`);
  }
  if (opts.yLabel) {
    parts.push(`<text x="14" y="${mt + ph / 2}" text-anchor="middle" transform="rotate(-90 14 ${mt + ph / 2})" font-family="system-ui,sans-serif" font-size="11.5" fill="#334155">${escXml(opts.yLabel)}</text>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

function buildSurface3DSvg(
  grid: Array<Array<[number, number, number]>>,
  title?: string
): string {
  const proj = ([x, y, z]: [number, number, number]): [number, number] => [
    (x - y) * 0.8660254,
    z - (x + y) * 0.45
  ];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const row of grid) {
    for (const p of row) {
      if (!Number.isFinite(p[2])) continue;
      if (p[2] < minZ) minZ = p[2];
      if (p[2] > maxZ) maxZ = p[2];
      const [px, py] = proj(p);
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
  }
  if (!Number.isFinite(minX)) return '';
  if (maxX === minX) { minX -= 1; maxX += 1; }
  if (maxY === minY) { minY -= 1; maxY += 1; }
  const W = 540, H = 360, pad = 34;
  const mx = (x: number) => pad + ((x - minX) / (maxX - minX)) * (W - pad * 2);
  const my = (y: number) => H - pad - ((y - minY) / (maxY - minY)) * (H - pad * 2);

  const parts: string[] = [
    `<svg xmlns="${SVG_NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`
  ];
  if (title) {
    parts.push(`<text x="${W / 2}" y="22" text-anchor="middle" font-family="system-ui,sans-serif" font-size="14" font-weight="600" fill="#0f172a">${escXml(title)}</text>`);
  }

  for (let i = 0; i < grid.length - 1; i++) {
    for (let j = 0; j < grid[i].length - 1; j++) {
      const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
      if (![a, b, c, d].every(p => Number.isFinite(p[2]))) continue;
      const avgZ = (a[2] + b[2] + c[2] + d[2]) / 4;
      const t = maxZ > minZ ? (avgZ - minZ) / (maxZ - minZ) : 0.5;
      const hue = Math.round(215 - t * 185);
      const pts = [a, b, c, d].map(p => {
        const [px, py] = proj(p);
        return `${mx(px).toFixed(1)},${my(py).toFixed(1)}`;
      }).join(' ');
      parts.push(`<polygon points="${pts}" fill="hsl(${hue},70%,58%)" fill-opacity="0.82" stroke="#1e293b" stroke-opacity="0.28" stroke-width="0.7"/>`);
    }
  }
  parts.push('</svg>');
  return parts.join('');
}

function buildBarChartSvg(values: number[], title?: string): string {
  const W = 540, H = 300, ml = 46, mr = 20, mt = title ? 36 : 20, mb = 32;
  const maxV = Math.max(1e-9, ...values.map(v => Math.abs(v)));
  const pw = W - ml - mr, ph = H - mt - mb;
  const bw = pw / Math.max(1, values.length);
  const parts: string[] = [
    `<svg xmlns="${SVG_NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`
  ];
  if (title) {
    parts.push(`<text x="${W / 2}" y="22" text-anchor="middle" font-family="system-ui,sans-serif" font-size="14" font-weight="600" fill="#0f172a">${escXml(title)}</text>`);
  }
  values.forEach((v, i) => {
    const h = (Math.max(0, v) / maxV) * ph;
    const x = ml + i * bw + bw * 0.14;
    const y = mt + ph - h;
    parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.72).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${SERIES_COLORS[i % SERIES_COLORS.length]}"/>`);
    parts.push(`<text x="${(x + bw * 0.36).toFixed(1)}" y="${mt + ph + 15}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" fill="#64748b">${i + 1}</text>`);
  });
  parts.push(`<line x1="${ml}" y1="${mt + ph}" x2="${ml + pw}" y2="${mt + ph}" stroke="#475569" stroke-width="1.2"/>`);
  parts.push('</svg>');
  return parts.join('');
}

// --- Evaluator ---

class Evaluator {
  private steps = 0;
  private depth = 0;
  readonly figures: Array<{ title: string; svg: string }> = [];
  readonly prints: string[] = [];

  private tick(): void {
    if (++this.steps > MAX_STEPS) throw new Error('Evaluation step limit exceeded');
  }

  private lookup(env: Env, name: string): WVal | undefined {
    for (let e: Env | undefined = env; e; e = e.parent) {
      const v = e.vars.get(name);
      if (v !== undefined) return v;
    }
    return undefined;
  }

  private lookupRules(env: Env, name: string): UserRule[] | undefined {
    for (let e: Env | undefined = env; e; e = e.parent) {
      const r = e.rules.get(name);
      if (r) return r;
    }
    return undefined;
  }

  private setVar(env: Env, name: string, val: WVal): void {
    for (let e: Env | undefined = env; e; e = e.parent) {
      if (e.vars.has(name)) { e.vars.set(name, val); return; }
    }
    env.vars.set(name, val);
  }

  eval(ast: Ast, env: Env): WVal {
    this.tick();
    if (++this.depth > MAX_DEPTH) {
      this.depth--;
      throw new Error('Recursion depth limit exceeded');
    }
    try {
      return this.evalInner(ast, env);
    } finally {
      this.depth--;
    }
  }

  private evalInner(ast: Ast, env: Env): WVal {
    switch (ast.t) {
      case 'num': return { k: 'num', v: ast.v };
      case 'str': return { k: 'str', v: ast.v };
      case 'sym': {
        if (ast.name === 'True') return { k: 'bool', v: true };
        if (ast.name === 'False') return { k: 'bool', v: false };
        if (ast.name === 'Null') return { k: 'null' };
        const bound = this.lookup(env, ast.name);
        if (bound !== undefined) return bound;
        if (ast.name === 'Pi') return { k: 'num', v: Math.PI };
        if (ast.name === 'E') return { k: 'num', v: Math.E };
        if (ast.name === 'Degree') return { k: 'num', v: Math.PI / 180 };
        if (ast.name === 'Infinity') return { k: 'num', v: Infinity };
        return { k: 'sym', name: ast.name };
      }
      case 'list': return { k: 'list', items: ast.items.map(x => this.eval(x, env)) };
      case 'fn': return { k: 'fn', body: ast.body, closure: env };
      case 'seq': {
        let last: WVal = { k: 'null' };
        for (const e of ast.exprs) last = this.eval(e, env);
        return last;
      }
      case 'un': {
        const a = this.eval(ast.a, env);
        if (ast.op === '-') return { k: 'num', v: -asNum(a) };
        if (ast.op === '!') return { k: 'bool', v: !(a.k === 'bool' ? a.v : Boolean(asNum(a))) };
        return a;
      }
      case 'part': {
        let cur = this.eval(ast.expr, env);
        for (const idxAst of ast.indices) {
          const idx = Math.round(asNum(this.eval(idxAst, env)));
          if (cur.k === 'list') {
            const pos = idx > 0 ? idx - 1 : cur.items.length + idx;
            cur = cur.items[pos] ?? { k: 'null' };
          } else {
            return { k: 'null' };
          }
        }
        return cur;
      }
      case 'bin': return this.evalBin(ast.op, ast.l, ast.r, env);
      case 'call': return this.evalCall(ast.head, ast.args, env);
    }
  }

  private evalBin(op: string, l: Ast, r: Ast, env: Env): WVal {
    if (op === '=' || op === ':=') {
      if (l.t === 'sym') {
        const val = this.eval(r, env);
        this.setVar(env, l.name, val);
        return val;
      }
      if (l.t === 'call' && l.head.t === 'sym') {
        const params = l.args.map(arg => {
          if (arg.t === 'bin' && arg.op === ':' && arg.l.t === 'sym') {
            return { name: arg.l.name.replace(/_.*$/, ''), defaultAst: arg.r };
          }
          if (arg.t === 'sym') return { name: arg.name.replace(/_.*$/, '') };
          return { name: '_' };
        });
        const list = env.rules.get(l.head.name) ?? [];
        list.push({ params, body: r });
        env.rules.set(l.head.name, list);
        return { k: 'null' };
      }
      return { k: 'null' };
    }

    if (op === '->' || op === ':>') {
      return { k: 'rule', lhs: this.eval(l, env), rhs: this.eval(r, env) };
    }

    if (op === '/.') {
      const ruleVal = this.eval(r, env);
      const rules = ruleVal.k === 'list' ? ruleVal.items : [ruleVal];
      const sub: Env = { vars: new Map(), rules: new Map(), parent: env };
      for (const rv of rules) {
        if (rv.k === 'rule' && rv.lhs.k === 'sym') sub.vars.set(rv.lhs.name, rv.rhs);
      }
      return this.eval(l, sub);
    }

    if (op === '/@') {
      const fn = this.eval(l, env);
      const target = this.eval(r, env);
      if (target.k !== 'list') return this.applyCallable(fn, [target], env);
      return { k: 'list', items: target.items.map(item => this.applyCallable(fn, [item], env)) };
    }

    if (op === '@@') {
      const fn = this.eval(l, env);
      const target = this.eval(r, env);
      const args = target.k === 'list' ? target.items : [target];
      return this.applyCallable(fn, args, env);
    }

    const lv = this.eval(l, env);
    if (op === '&&') return { k: 'bool', v: (lv.k === 'bool' ? lv.v : false) && (this.eval(r, env).k === 'bool' && (this.eval(r, env) as { k: 'bool'; v: boolean }).v) };
    if (op === '||') {
      if (lv.k === 'bool' && lv.v) return { k: 'bool', v: true };
      const rv = this.eval(r, env);
      return { k: 'bool', v: rv.k === 'bool' ? rv.v : false };
    }

    const rv = this.eval(r, env);
    if (op === '<>') return { k: 'str', v: valToStr(lv) + valToStr(rv) };
    if (op === '==') return { k: 'bool', v: valsEqual(lv, rv) };
    if (op === '!=') return { k: 'bool', v: !valsEqual(lv, rv) };
    if (op === '<') return { k: 'bool', v: asNum(lv) < asNum(rv) };
    if (op === '<=') return { k: 'bool', v: asNum(lv) <= asNum(rv) };
    if (op === '>') return { k: 'bool', v: asNum(lv) > asNum(rv) };
    if (op === '>=') return { k: 'bool', v: asNum(lv) >= asNum(rv) };

    const a = asNum(lv), b = asNum(rv);
    if (op === '+') return { k: 'num', v: a + b };
    if (op === '-') return { k: 'num', v: a - b };
    if (op === '*') return { k: 'num', v: a * b };
    if (op === '/') return { k: 'num', v: a / b };
    if (op === '^') return { k: 'num', v: Math.pow(a, b) };
    return { k: 'null' };
  }

  private applyCallable(fn: WVal, args: WVal[], env: Env): WVal {
    if (fn.k === 'fn') {
      const local: Env = { vars: new Map(), rules: new Map(), parent: fn.closure };
      if (args[0] !== undefined) local.vars.set('#', args[0]);
      args.forEach((a, idx) => local.vars.set(`#${idx + 1}`, a));
      return this.eval(fn.body, local);
    }
    if (fn.k === 'sym') {
      return this.callByName(fn.name, args.map(v => this.valToLiteralAst(v)), env, args);
    }
    return { k: 'null' };
  }

  private valToLiteralAst(v: WVal): Ast {
    if (v.k === 'num') return { t: 'num', v: v.v };
    if (v.k === 'str') return { t: 'str', v: v.v };
    if (v.k === 'list') return { t: 'list', items: v.items.map(x => this.valToLiteralAst(x)) };
    return { t: 'sym', name: valToStr(v) };
  }

  private evalCall(head: Ast, args: Ast[], env: Env): WVal {
    if (head.t === 'sym') {
      return this.callByName(head.name, args, env);
    }
    const fn = this.eval(head, env);
    return this.applyCallable(fn, args.map(a => this.eval(a, env)), env);
  }

  private callByName(name: string, args: Ast[], env: Env, preEvaluated?: WVal[]): WVal {
    // Special forms (lazy arguments)
    if (name === 'Module' || name === 'Block' || name === 'With') {
      const local: Env = { vars: new Map(), rules: new Map(), parent: env };
      if (args[0]?.t === 'list') {
        for (const decl of args[0].items) {
          if (decl.t === 'sym') local.vars.set(decl.name, { k: 'null' });
          else if (decl.t === 'bin' && decl.op === '=' && decl.l.t === 'sym') {
            local.vars.set(decl.l.name, this.eval(decl.r, local));
          }
        }
      }
      return args[1] ? this.eval(args[1], local) : { k: 'null' };
    }

    if (name === 'If') {
      const cond = this.eval(args[0], env);
      const truthy = cond.k === 'bool' ? cond.v : Boolean(asNum(cond));
      if (truthy) return args[1] ? this.eval(args[1], env) : { k: 'null' };
      return args[2] ? this.eval(args[2], env) : { k: 'null' };
    }

    if (name === 'Table' || name === 'Do') {
      const spec = args[1];
      if (!spec || spec.t !== 'list') return { k: 'list', items: [] };
      const items: WVal[] = [];
      const local: Env = { vars: new Map(), rules: new Map(), parent: env };
      if (spec.items.length === 1) {
        const n = Math.min(5000, Math.round(asNum(this.eval(spec.items[0], env))));
        for (let i = 0; i < n; i++) {
          const val = this.eval(args[0], local);
          if (name === 'Table') items.push(val);
        }
      } else if (spec.items[0].t === 'sym') {
        const varName = spec.items[0].name;
        const start = spec.items.length === 2 ? 1 : asNum(this.eval(spec.items[1], env));
        const end = asNum(this.eval(spec.items[spec.items.length === 2 ? 1 : 2], env));
        const step = spec.items.length >= 4 ? asNum(this.eval(spec.items[3], env)) : 1;
        if (step !== 0 && Number.isFinite(start) && Number.isFinite(end)) {
          for (let v = start, c = 0; (step > 0 ? v <= end + 1e-12 : v >= end - 1e-12) && c < 5000; v += step, c++) {
            local.vars.set(varName, { k: 'num', v });
            const val = this.eval(args[0], local);
            if (name === 'Table') items.push(val);
          }
        }
      }
      return name === 'Table' ? { k: 'list', items } : { k: 'null' };
    }

    if (name === 'Plot' || name === 'PolarPlot') {
      return this.evalPlot(name, args, env);
    }

    if (name === 'ParametricPlot') {
      return this.evalParametricPlot(args, env);
    }

    if (name === 'Plot3D') {
      return this.evalPlot3D(args, env);
    }

    if (name === 'ListPlot' || name === 'ListLinePlot') {
      const vals = preEvaluated ?? args.map(a => this.eval(a, env));
      return this.evalListPlot(name === 'ListPlot', vals);
    }

    if (name === 'BarChart') {
      const vals = preEvaluated ?? args.map(a => this.eval(a, env));
      const nums = vals[0]?.k === 'list' ? vals[0].items.map(asNum) : [];
      const title = this.optStr(vals.slice(1), 'PlotLabel');
      const svg = buildBarChartSvg(nums, title);
      const fig = { title: title ?? 'BarChart', svg };
      this.figures.push(fig);
      return { k: 'svg', ...fig };
    }

    // User-defined rules
    const userRules = this.lookupRules(env, name);
    if (userRules && userRules.length > 0) {
      const evalArgs = preEvaluated ?? args.map(a => this.eval(a, env));
      const rule = userRules.find(r => r.params.length >= evalArgs.length) ?? userRules[userRules.length - 1];
      const local: Env = { vars: new Map(), rules: new Map(), parent: env };
      rule.params.forEach((p, idx) => {
        if (idx < evalArgs.length) local.vars.set(p.name, evalArgs[idx]);
        else if (p.defaultAst) local.vars.set(p.name, this.eval(p.defaultAst, local));
      });
      return this.eval(rule.body, local);
    }

    const vals = preEvaluated ?? args.map(a => this.eval(a, env));
    const n0 = asNum(vals[0]);

    switch (name) {
      case 'Sin': return { k: 'num', v: Math.sin(n0) };
      case 'Cos': return { k: 'num', v: Math.cos(n0) };
      case 'Tan': return { k: 'num', v: Math.tan(n0) };
      case 'ArcSin': return { k: 'num', v: Math.asin(n0) };
      case 'ArcCos': return { k: 'num', v: Math.acos(n0) };
      case 'ArcTan': return { k: 'num', v: vals.length >= 2 ? Math.atan2(asNum(vals[1]), n0) : Math.atan(n0) };
      case 'Exp': return { k: 'num', v: Math.exp(n0) };
      case 'Log': return { k: 'num', v: vals.length >= 2 ? Math.log(asNum(vals[1])) / Math.log(n0) : Math.log(n0) };
      case 'Sqrt': return { k: 'num', v: Math.sqrt(n0) };
      case 'Abs': return { k: 'num', v: Math.abs(n0) };
      case 'Floor': return { k: 'num', v: Math.floor(n0) };
      case 'Ceiling': return { k: 'num', v: Math.ceil(n0) };
      case 'Round': return { k: 'num', v: Math.round(n0) };
      case 'Mod': return { k: 'num', v: ((n0 % asNum(vals[1])) + asNum(vals[1])) % asNum(vals[1]) };
      case 'N': return vals[0] ?? { k: 'null' };
      case 'Min': {
        const flat = vals.flatMap(v => v.k === 'list' ? v.items.map(asNum) : [asNum(v)]);
        return { k: 'num', v: Math.min(...flat) };
      }
      case 'Max': {
        const flat = vals.flatMap(v => v.k === 'list' ? v.items.map(asNum) : [asNum(v)]);
        return { k: 'num', v: Math.max(...flat) };
      }
      case 'Total': {
        const flat = vals[0]?.k === 'list' ? vals[0].items.map(asNum) : vals.map(asNum);
        return { k: 'num', v: flat.reduce((a, b) => a + b, 0) };
      }
      case 'Mean': {
        const flat = vals[0]?.k === 'list' ? vals[0].items.map(asNum) : vals.map(asNum);
        return { k: 'num', v: flat.length ? flat.reduce((a, b) => a + b, 0) / flat.length : 0 };
      }
      case 'Length': return { k: 'num', v: vals[0]?.k === 'list' ? vals[0].items.length : 0 };
      case 'First': return vals[0]?.k === 'list' ? (vals[0].items[0] ?? { k: 'null' }) : { k: 'null' };
      case 'Last': return vals[0]?.k === 'list' ? (vals[0].items[vals[0].items.length - 1] ?? { k: 'null' }) : { k: 'null' };
      case 'Rest': return vals[0]?.k === 'list' ? { k: 'list', items: vals[0].items.slice(1) } : { k: 'list', items: [] };
      case 'Most': return vals[0]?.k === 'list' ? { k: 'list', items: vals[0].items.slice(0, -1) } : { k: 'list', items: [] };
      case 'Take': return vals[0]?.k === 'list' ? { k: 'list', items: vals[0].items.slice(0, Math.round(asNum(vals[1]))) } : { k: 'list', items: [] };
      case 'Drop': return vals[0]?.k === 'list' ? { k: 'list', items: vals[0].items.slice(Math.round(asNum(vals[1]))) } : { k: 'list', items: [] };
      case 'Reverse': return vals[0]?.k === 'list' ? { k: 'list', items: [...vals[0].items].reverse() } : { k: 'list', items: [] };
      case 'Range': {
        const s = vals.length === 1 ? 1 : asNum(vals[0]);
        const e = vals.length === 1 ? asNum(vals[0]) : asNum(vals[1]);
        const st = vals.length >= 3 ? asNum(vals[2]) : 1;
        const out: WVal[] = [];
        for (let x = s, c = 0; (st > 0 ? x <= e + 1e-12 : x >= e - 1e-12) && c < 5000; x += st, c++) out.push({ k: 'num', v: x });
        return { k: 'list', items: out };
      }
      case 'Subdivide': {
        const min = vals.length === 1 ? 0 : vals.length === 2 ? 0 : asNum(vals[0]);
        const max = vals.length === 1 ? 1 : vals.length === 2 ? asNum(vals[0]) : asNum(vals[1]);
        const n = Math.max(1, Math.min(2000, Math.round(asNum(vals[vals.length - 1]))));
        const out: WVal[] = [];
        for (let i = 0; i <= n; i++) out.push({ k: 'num', v: min + ((max - min) * i) / n });
        return { k: 'list', items: out };
      }
      case 'Select': {
        if (vals[0]?.k !== 'list' || !vals[1]) return { k: 'list', items: [] };
        return {
          k: 'list',
          items: vals[0].items.filter(item => {
            const res = this.applyCallable(vals[1], [item], env);
            return res.k === 'bool' ? res.v : Boolean(asNum(res));
          })
        };
      }
      case 'Map': {
        if (!vals[0] || vals[1]?.k !== 'list') return { k: 'list', items: [] };
        return { k: 'list', items: vals[1].items.map(item => this.applyCallable(vals[0], [item], env)) };
      }
      case 'ToString': return { k: 'str', v: vals[0] ? valToStr(vals[0]) : '' };
      case 'ToExpression': {
        const s = vals[0] ? valToStr(vals[0]) : '';
        const n = Number(s);
        return Number.isFinite(n) ? { k: 'num', v: n } : { k: 'str', v: s };
      }
      case 'StringJoin': {
        const flat = vals.flatMap(v => v.k === 'list' ? v.items : [v]);
        return { k: 'str', v: flat.map(valToStr).join('') };
      }
      case 'StringDrop': {
        const s = vals[0] ? valToStr(vals[0]) : '';
        const n = Math.round(asNum(vals[1]));
        return { k: 'str', v: n >= 0 ? s.slice(n) : s.slice(0, Math.max(0, s.length + n)) };
      }
      case 'StringTake': {
        const s = vals[0] ? valToStr(vals[0]) : '';
        const n = Math.round(asNum(vals[1]));
        return { k: 'str', v: n >= 0 ? s.slice(0, n) : s.slice(n) };
      }
      case 'Print': {
        this.prints.push(vals.map(valToStr).join(''));
        return { k: 'null' };
      }
      case 'Export': {
        const fileName = vals[0] ? valToStr(vals[0]) : 'figure.svg';
        const content = vals[1] ? valToStr(vals[1]) : '';
        if (content.trim().startsWith('<svg')) {
          this.figures.push({ title: fileName, svg: content.trim() });
        }
        return { k: 'str', v: fileName };
      }
      default:
        return { k: 'null' };
    }
  }

  private optStr(opts: WVal[], key: string): string | undefined {
    for (const o of opts) {
      if (o.k === 'rule' && o.lhs.k === 'sym' && o.lhs.name === key) return valToStr(o.rhs);
    }
    return undefined;
  }

  private evalPlot(kind: 'Plot' | 'PolarPlot', args: Ast[], env: Env): WVal {
    const exprArg = args[0];
    const domain = args[1];
    if (!exprArg || !domain || domain.t !== 'list' || domain.items.length < 3 || domain.items[0].t !== 'sym') {
      return { k: 'null' };
    }
    const varName = domain.items[0].name;
    const min = asNum(this.eval(domain.items[1], env));
    const max = asNum(this.eval(domain.items[2], env));
    const optVals = args.slice(2).map(a => this.eval(a, env));
    const exprs = exprArg.t === 'list' ? exprArg.items : [exprArg];
    const samples = 240;
    const local: Env = { vars: new Map(), rules: new Map(), parent: env };

    const series = exprs.map(ex => {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= samples; i++) {
        const t = min + ((max - min) * i) / samples;
        local.vars.set(varName, { k: 'num', v: t });
        const y = asNum(this.eval(ex, local));
        if (kind === 'PolarPlot') pts.push([y * Math.cos(t), y * Math.sin(t)]);
        else pts.push([t, y]);
      }
      return { points: pts };
    });

    const title = this.optStr(optVals, 'PlotLabel');
    const filled = optVals.some(o => o.k === 'rule' && o.lhs.k === 'sym' && o.lhs.name === 'Filling');
    const svg = buildLinePlotSvg(series, { title, xLabel: varName, filled });
    const fig = { title: title ?? `${kind}[${varName}]`, svg };
    this.figures.push(fig);
    return { k: 'svg', ...fig };
  }

  private evalParametricPlot(args: Ast[], env: Env): WVal {
    const pair = args[0];
    const domain = args[1];
    if (!pair || pair.t !== 'list' || pair.items.length < 2 || !domain || domain.t !== 'list' || domain.items.length < 3 || domain.items[0].t !== 'sym') {
      return { k: 'null' };
    }
    const varName = domain.items[0].name;
    const min = asNum(this.eval(domain.items[1], env));
    const max = asNum(this.eval(domain.items[2], env));
    const optVals = args.slice(2).map(a => this.eval(a, env));
    const local: Env = { vars: new Map(), rules: new Map(), parent: env };
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 280; i++) {
      const t = min + ((max - min) * i) / 280;
      local.vars.set(varName, { k: 'num', v: t });
      pts.push([asNum(this.eval(pair.items[0], local)), asNum(this.eval(pair.items[1], local))]);
    }
    const title = this.optStr(optVals, 'PlotLabel');
    const svg = buildLinePlotSvg([{ points: pts }], { title });
    const fig = { title: title ?? 'ParametricPlot', svg };
    this.figures.push(fig);
    return { k: 'svg', ...fig };
  }

  private evalPlot3D(args: Ast[], env: Env): WVal {
    const expr = args[0], dx = args[1], dy = args[2];
    if (!expr || !dx || dx.t !== 'list' || dx.items[0]?.t !== 'sym' || !dy || dy.t !== 'list' || dy.items[0]?.t !== 'sym') {
      return { k: 'null' };
    }
    const xn = dx.items[0].name, yn = dy.items[0].name;
    const x0 = asNum(this.eval(dx.items[1], env)), x1 = asNum(this.eval(dx.items[2], env));
    const y0 = asNum(this.eval(dy.items[1], env)), y1 = asNum(this.eval(dy.items[2], env));
    const optVals = args.slice(3).map(a => this.eval(a, env));
    const local: Env = { vars: new Map(), rules: new Map(), parent: env };
    const steps = 22;
    const grid: Array<Array<[number, number, number]>> = [];
    for (let i = 0; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const row: Array<[number, number, number]> = [];
      for (let j = 0; j <= steps; j++) {
        const y = y0 + ((y1 - y0) * j) / steps;
        local.vars.set(xn, { k: 'num', v: x });
        local.vars.set(yn, { k: 'num', v: y });
        row.push([x, y, asNum(this.eval(expr, local))]);
      }
      grid.push(row);
    }
    const title = this.optStr(optVals, 'PlotLabel');
    const svg = buildSurface3DSvg(grid, title);
    const fig = { title: title ?? 'Plot3D', svg };
    this.figures.push(fig);
    return { k: 'svg', ...fig };
  }

  private evalListPlot(dots: boolean, vals: WVal[]): WVal {
    const data = vals[0];
    if (!data || data.k !== 'list') return { k: 'null' };
    const optVals = vals.slice(1);
    const isPair = (v: WVal) => v.k === 'list' && v.items.length === 2 && v.items[0].k === 'num' && v.items[1].k === 'num';
    const series: Array<{ points: Array<[number, number]> }> = [];
    if (data.items.every(v => v.k === 'num')) {
      series.push({ points: data.items.map((v, i) => [i + 1, asNum(v)]) });
    } else if (data.items.every(isPair)) {
      series.push({ points: data.items.map(v => [asNum((v as { k: 'list'; items: WVal[] }).items[0]), asNum((v as { k: 'list'; items: WVal[] }).items[1])]) });
    } else {
      for (const sub of data.items) {
        if (sub.k !== 'list') continue;
        if (sub.items.every(isPair)) {
          series.push({ points: sub.items.map(v => [asNum((v as { k: 'list'; items: WVal[] }).items[0]), asNum((v as { k: 'list'; items: WVal[] }).items[1])]) });
        } else {
          series.push({ points: sub.items.map((v, i) => [i + 1, asNum(v)]) });
        }
      }
    }
    const title = this.optStr(optVals, 'PlotLabel');
    const svg = buildLinePlotSvg(series, { title, dots });
    const fig = { title: title ?? (dots ? 'ListPlot' : 'ListLinePlot'), svg };
    this.figures.push(fig);
    return { k: 'svg', ...fig };
  }
}

export function evaluateWolframScript(source: string): WolframEvalResult {
  const evaluator = new Evaluator();
  const rootEnv: Env = { vars: new Map(), rules: new Map() };
  try {
    const ast = new Parser(tokenize(source)).parseProgram();
    const last = evaluator.eval(ast, rootEnv);
    return {
      figures: evaluator.figures,
      prints: evaluator.prints,
      lastValue: last.k === 'null' || last.k === 'svg' ? undefined : valToStr(last)
    };
  } catch (err) {
    return {
      figures: evaluator.figures,
      prints: evaluator.prints,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

// --- Safe SVG DOM Sanitizer ---

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'linearGradient', 'stop', 'title'
]);

const ALLOWED_SVG_ATTRS = new Set([
  'viewbox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'd', 'points', 'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray',
  'stroke-linejoin', 'stroke-linecap', 'font-family', 'font-size', 'font-weight', 'text-anchor',
  'transform', 'opacity', 'offset', 'stop-color', 'stop-opacity', 'id', 'class'
]);

export function sanitizeSvgElement(doc: Document, rawSvg: string): SVGSVGElement | null {
  const parsed = new DOMParser().parseFromString(rawSvg, 'image/svg+xml');
  const srcRoot = parsed.documentElement;
  if (!srcRoot || srcRoot.localName.toLowerCase() !== 'svg') return null;

  const cloneSafe = (node: Element): Element | null => {
    const tag = node.localName;
    if (!ALLOWED_SVG_TAGS.has(tag)) return null;
    const el = doc.createElementNS(SVG_NS, tag);
    for (const attr of Array.from(node.attributes)) {
      const lower = attr.name.toLowerCase();
      if (lower === 'xmlns') continue;
      if (!ALLOWED_SVG_ATTRS.has(lower)) continue;
      if (/javascript:|data:/i.test(attr.value)) continue;
      el.setAttribute(attr.name, attr.value);
    }
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        el.appendChild(doc.createTextNode(child.nodeValue ?? ''));
      } else if (child.nodeType === 1) {
        const sub = cloneSafe(child as Element);
        if (sub) el.appendChild(sub);
      }
    }
    return el;
  };

  const safe = cloneSafe(srcRoot);
  if (!safe) return null;
  safe.setAttribute('class', 'filens-nb-graphics filens-wl-svg');
  return safe as SVGSVGElement;
}

export function renderWolframScriptDocument(doc: Document, source: string): HTMLElement {
  const article = doc.createElement('article');
  article.className = 'filens-sci-article filens-wl-article';
  const result = evaluateWolframScript(source);

  if (result.figures.length > 0) {
    for (const fig of result.figures) {
      const card = doc.createElement('figure');
      card.className = 'filens-wl-figure';
      const svg = sanitizeSvgElement(doc, fig.svg);
      if (svg) card.appendChild(svg);
      const cap = doc.createElement('figcaption');
      cap.className = 'filens-latex-caption';
      cap.textContent = fig.title;
      card.appendChild(cap);
      article.appendChild(card);
    }
  }

  if (result.prints.length > 0) {
    const outBox = doc.createElement('section');
    outBox.className = 'filens-wl-output';
    const label = doc.createElement('div');
    label.className = 'filens-wl-output-title';
    label.textContent = 'Simulation Output';
    outBox.appendChild(label);
    const pre = doc.createElement('pre');
    pre.className = 'filens-nb-print';
    pre.textContent = result.prints.join('\n');
    outBox.appendChild(pre);
    article.appendChild(outBox);
  }

  if (result.lastValue) {
    const out = doc.createElement('div');
    out.className = 'filens-wl-result';
    out.textContent = `Out = ${result.lastValue}`;
    article.appendChild(out);
  }

  if (result.figures.length === 0 && result.prints.length === 0 && !result.lastValue) {
    const note = doc.createElement('div');
    note.className = 'filens-wl-note';
    note.textContent = result.error
      ? `Script requires external data or full Wolfram/Mathics kernel (${result.error}).`
      : 'No plot or visual output produced by this script. Switch to Source view to inspect the code.';
    article.appendChild(note);
    const pre = doc.createElement('pre');
    pre.className = 'filens-sci-code';
    pre.textContent = source;
    article.appendChild(pre);
  }

  return article;
}
