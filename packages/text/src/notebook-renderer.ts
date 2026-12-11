const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const SVG_NS = 'http://www.w3.org/2000/svg';

const WOLFRAM_CHARS: Record<string, string> = {
  Alpha: 'α', Beta: 'β', Gamma: 'γ', Delta: 'δ', Epsilon: 'ϵ', CurlyEpsilon: 'ε',
  Zeta: 'ζ', Eta: 'η', Theta: 'θ', CurlyTheta: 'ϑ', Iota: 'ι', Kappa: 'κ',
  Lambda: 'λ', Mu: 'μ', Nu: 'ν', Xi: 'ξ', Pi: 'π', Rho: 'ρ', Sigma: 'σ',
  Tau: 'τ', Upsilon: 'υ', Phi: 'ϕ', CurlyPhi: 'φ', Chi: 'χ', Psi: 'ψ', Omega: 'ω',
  CapitalGamma: 'Γ', CapitalDelta: 'Δ', CapitalTheta: 'Θ', CapitalLambda: 'Λ',
  CapitalXi: 'Ξ', CapitalPi: 'Π', CapitalSigma: 'Σ', CapitalUpsilon: 'Υ',
  CapitalPhi: 'Φ', CapitalPsi: 'Ψ', CapitalOmega: 'Ω',
  Infinity: '∞', Integral: '∫', ContourIntegral: '∮', DoubleIntegral: '∬',
  Sum: '∑', Product: '∏', PartialD: '∂', Del: '∇',
  Rule: '→', RuleDelayed: '⧴', RightArrow: '→', LeftArrow: '←', LeftRightArrow: '↔',
  DoubleRightArrow: '⇒', DoubleLeftArrow: '⇐', DoubleLeftRightArrow: '⇔',
  Implies: '⇒', Equivalent: '⇔', Equal: '==', NotEqual: '≠',
  LessEqual: '≤', GreaterEqual: '≥', Congruent: '≡', TildeTilde: '≈', Proportional: '∝',
  Times: '×', Divide: '÷', PlusMinus: '±', MinusPlus: '∓', CenterDot: '·',
  Cross: '×', CirclePlus: '⊕', CircleTimes: '⊗',
  Element: '∈', NotElement: '∉', Subset: '⊂', SubsetEqual: '⊆', Superset: '⊃',
  Union: '∪', Intersection: '∩', EmptySet: '∅',
  ForAll: '∀', Exists: '∃', Not: '¬', And: '∧', Or: '∨',
  ImaginaryI: '𝑖', ImaginaryJ: '𝑗', ExponentialE: '𝑒', Degree: '°',
  Prime: '′', DoublePrime: '″', Ellipsis: '…', CenterEllipsis: '⋯',
  LeftAngleBracket: '⟨', RightAngleBracket: '⟩',
  LeftFloor: '⌊', RightFloor: '⌋', LeftCeiling: '⌈', RightCeiling: '⌉',
  IndentingNewLine: '\n', NewLine: '\n', NonBreakingSpace: '\u00a0', SpaceIndicator: ' ',
  RawReturn: '\n', Null: '', InvisibleTimes: ' ', InvisibleComma: ', '
};

function decodeWolframString(raw: string): string {
  return raw.replace(/\\\[([A-Za-z0-9]+)\]/g, (_m, name: string) => WOLFRAM_CHARS[name] ?? `\\[${name}]`);
}

// --- Wolfram Expression AST & Parser ---

type WExpr =
  | { kind: 'symbol'; name: string }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number; raw: string }
  | { kind: 'list'; items: WExpr[] }
  | { kind: 'call'; head: string; args: WExpr[] }
  | { kind: 'rule'; lhs: WExpr; rhs: WExpr; delayed: boolean };

class WolframParser {
  private pos = 0;

  constructor(private readonly src: string) {}

  parseTopLevel(): WExpr[] {
    const out: WExpr[] = [];
    while (true) {
      this.skipWsAndComments();
      if (this.pos >= this.src.length) break;
      const expr = this.parseExpr();
      if (expr) out.push(expr);
      else this.pos++;
    }
    return out;
  }

  private skipWsAndComments(): void {
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        this.pos++;
        continue;
      }
      if (ch === '\\' && (this.src[this.pos + 1] === '\n' || this.src[this.pos + 1] === '\r')) {
        this.pos += 2;
        continue;
      }
      if (ch === '(' && this.src[this.pos + 1] === '*') {
        this.pos += 2;
        let depth = 1;
        while (this.pos < this.src.length && depth > 0) {
          if (this.src[this.pos] === '(' && this.src[this.pos + 1] === '*') {
            depth++;
            this.pos += 2;
          } else if (this.src[this.pos] === '*' && this.src[this.pos + 1] === ')') {
            depth--;
            this.pos += 2;
          } else {
            this.pos++;
          }
        }
        continue;
      }
      break;
    }
  }

  private parseExpr(): WExpr | null {
    const left = this.parsePrimary();
    if (!left) return null;
    this.skipWsAndComments();
    if (this.src.startsWith('->', this.pos) || this.src.startsWith(':>', this.pos)) {
      const delayed = this.src[this.pos] === ':';
      this.pos += 2;
      const right = this.parseExpr() ?? { kind: 'symbol', name: 'Null' };
      return { kind: 'rule', lhs: left, rhs: right, delayed };
    }
    if (this.src.startsWith('==', this.pos) || this.src.startsWith(':=', this.pos)) {
      const op = this.src.slice(this.pos, this.pos + 2);
      this.pos += 2;
      const right = this.parseExpr() ?? { kind: 'symbol', name: 'Null' };
      return { kind: 'call', head: op === '==' ? 'Equal' : 'SetDelayed', args: [left, right] };
    }
    if (this.src[this.pos] === '=' && this.src[this.pos + 1] !== '=') {
      this.pos++;
      const right = this.parseExpr() ?? { kind: 'symbol', name: 'Null' };
      return { kind: 'call', head: 'Set', args: [left, right] };
    }
    return left;
  }

  private parsePrimary(): WExpr | null {
    this.skipWsAndComments();
    if (this.pos >= this.src.length) return null;
    const ch = this.src[this.pos];

    if (ch === '{') {
      this.pos++;
      const items: WExpr[] = [];
      while (this.pos < this.src.length) {
        this.skipWsAndComments();
        if (this.src[this.pos] === '}') {
          this.pos++;
          break;
        }
        const item = this.parseExpr();
        if (item) items.push(item);
        this.skipWsAndComments();
        if (this.src[this.pos] === ',') this.pos++;
        else if (this.src[this.pos] === '}') {
          this.pos++;
          break;
        } else if (!item) {
          this.pos++;
        }
      }
      return { kind: 'list', items };
    }

    if (ch === '(') {
      this.pos++;
      const inner = this.parseExpr();
      this.skipWsAndComments();
      if (this.src[this.pos] === ')') this.pos++;
      return inner;
    }

    if (ch === '"') {
      return this.parseString();
    }

    if ((ch === '-' || ch === '+') && /[0-9.]/.test(this.src[this.pos + 1] ?? '')) {
      return this.parseNumber();
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(this.src[this.pos + 1] ?? ''))) {
      return this.parseNumber();
    }

    if (/[A-Za-z$`]/.test(ch)) {
      const start = this.pos;
      while (this.pos < this.src.length && /[A-Za-z0-9$`]/.test(this.src[this.pos])) this.pos++;
      const name = this.src.slice(start, this.pos);
      this.skipWsAndComments();
      if (this.src[this.pos] === '[') {
        return this.parseCallArgs(name);
      }
      return { kind: 'symbol', name };
    }

    return null;
  }

  private parseCallArgs(head: string): WExpr {
    this.pos++; // skip '['
    const args: WExpr[] = [];
    while (this.pos < this.src.length) {
      this.skipWsAndComments();
      if (this.src[this.pos] === ']') {
        this.pos++;
        break;
      }
      const arg = this.parseExpr();
      if (arg) args.push(arg);
      this.skipWsAndComments();
      if (this.src[this.pos] === ',') this.pos++;
      else if (this.src[this.pos] === ']') {
        this.pos++;
        break;
      } else if (!arg) {
        this.pos++;
      }
    }
    return { kind: 'call', head, args };
  }

  private parseString(): WExpr {
    this.pos++; // skip '"'
    let out = '';
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (ch === '\\') {
        const next = this.src[this.pos + 1];
        if (next === '"' || next === '\\') {
          out += next;
          this.pos += 2;
          continue;
        }
        if (next === 'n') {
          out += '\n';
          this.pos += 2;
          continue;
        }
        if (next === 't') {
          out += '\t';
          this.pos += 2;
          continue;
        }
        if (next === '\n' || next === '\r') {
          this.pos += 2;
          continue;
        }
        out += ch;
        this.pos++;
        continue;
      }
      if (ch === '"') {
        this.pos++;
        break;
      }
      out += ch;
      this.pos++;
    }
    return { kind: 'string', value: decodeWolframString(out) };
  }

  private parseNumber(): WExpr {
    const start = this.pos;
    if (this.src[this.pos] === '-' || this.src[this.pos] === '+') this.pos++;
    while (this.pos < this.src.length && /[0-9.]/.test(this.src[this.pos])) this.pos++;
    // Optional Wolfram precision mark `16.0 or `
    if (this.src[this.pos] === '`') {
      this.pos++;
      while (this.pos < this.src.length && /[0-9.]/.test(this.src[this.pos])) this.pos++;
    }
    // Optional Wolfram scientific notation *^e
    if (this.src.startsWith('*^', this.pos)) {
      this.pos += 2;
      if (this.src[this.pos] === '-' || this.src[this.pos] === '+') this.pos++;
      while (this.pos < this.src.length && /[0-9]/.test(this.src[this.pos])) this.pos++;
    }
    const raw = this.src.slice(start, this.pos);
    const normalized = raw.replace(/`[0-9.]*/, '').replace('*^', 'e');
    const value = Number(normalized);
    return { kind: 'number', value: Number.isFinite(value) ? value : 0, raw };
  }
}

function getOption(args: WExpr[], name: string): WExpr | undefined {
  for (const arg of args) {
    if (arg.kind === 'rule' && arg.lhs.kind === 'symbol' && arg.lhs.name === name) {
      return arg.rhs;
    }
    if (arg.kind === 'call' && (arg.head === 'Rule' || arg.head === 'RuleDelayed') &&
        arg.args[0]?.kind === 'symbol' && arg.args[0].name === name) {
      return arg.args[1];
    }
  }
  return undefined;
}

function numVal(expr: WExpr | undefined): number | undefined {
  if (!expr) return undefined;
  if (expr.kind === 'number') return expr.value;
  if (expr.kind === 'call' && expr.head === 'Minus' && expr.args[0]?.kind === 'number') return -expr.args[0].value;
  return undefined;
}

function strVal(expr: WExpr | undefined): string | undefined {
  if (!expr) return undefined;
  if (expr.kind === 'string') return expr.value;
  if (expr.kind === 'symbol') return expr.name;
  return undefined;
}

// --- BoxData -> MathML Renderer ---

function mEl(doc: Document, tag: string, text?: string, attrs?: Record<string, string>): Element {
  const el = doc.createElementNS(MATHML_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  }
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderBoxToMathML(doc: Document, expr: WExpr): Element {
  if (expr.kind === 'string') {
    const s = expr.value;
    if (/^[0-9]+(\.[0-9]+)?$/.test(s)) return mEl(doc, 'mn', s);
    if (/^[+\-−=<>/*^(),[\]{}|:;!±×÷≤≥≠≈≡→←↔⇒⇔∫∑∏∂∇∞]+$/.test(s)) return mEl(doc, 'mo', s === '-' ? '−' : s);
    if (/^[A-Za-zα-ωΑ-Ω𝑖𝑗𝑒]+$/.test(s)) return mEl(doc, 'mi', s);
    return mEl(doc, 'mtext', s);
  }

  if (expr.kind === 'number') return mEl(doc, 'mn', expr.raw);
  if (expr.kind === 'symbol') return mEl(doc, 'mi', expr.name);

  if (expr.kind === 'list') {
    const row = mEl(doc, 'mrow');
    for (const item of expr.items) row.appendChild(renderBoxToMathML(doc, item));
    return row;
  }

  if (expr.kind === 'call') {
    switch (expr.head) {
      case 'BoxData':
      case 'FormBox':
      case 'TagBox':
      case 'InterpretationBox':
      case 'DynamicBox':
      case 'TooltipBox':
      case 'PaneBox':
        return expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow');

      case 'RowBox': {
        const row = mEl(doc, 'mrow');
        const list = expr.args[0];
        if (list?.kind === 'list') {
          for (const item of list.items) row.appendChild(renderBoxToMathML(doc, item));
        }
        return row;
      }

      case 'FractionBox': {
        const frac = mEl(doc, 'mfrac');
        frac.append(
          expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow'),
          expr.args[1] ? renderBoxToMathML(doc, expr.args[1]) : mEl(doc, 'mrow')
        );
        return frac;
      }

      case 'SuperscriptBox': {
        const sup = mEl(doc, 'msup');
        sup.append(
          expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow'),
          expr.args[1] ? renderBoxToMathML(doc, expr.args[1]) : mEl(doc, 'mrow')
        );
        return sup;
      }

      case 'SubscriptBox': {
        const sub = mEl(doc, 'msub');
        sub.append(
          expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow'),
          expr.args[1] ? renderBoxToMathML(doc, expr.args[1]) : mEl(doc, 'mrow')
        );
        return sub;
      }

      case 'SubsuperscriptBox': {
        const ss = mEl(doc, 'msubsup');
        ss.append(
          expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow'),
          expr.args[1] ? renderBoxToMathML(doc, expr.args[1]) : mEl(doc, 'mrow'),
          expr.args[2] ? renderBoxToMathML(doc, expr.args[2]) : mEl(doc, 'mrow')
        );
        return ss;
      }

      case 'SqrtBox': {
        const sq = mEl(doc, 'msqrt');
        if (expr.args[0]) sq.appendChild(renderBoxToMathML(doc, expr.args[0]));
        return sq;
      }

      case 'RadicalBox': {
        const root = mEl(doc, 'mroot');
        root.append(
          expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow'),
          expr.args[1] ? renderBoxToMathML(doc, expr.args[1]) : mEl(doc, 'mrow')
        );
        return root;
      }

      case 'UnderoverscriptBox': {
        const uo = mEl(doc, 'munderover');
        uo.append(
          expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow'),
          expr.args[1] ? renderBoxToMathML(doc, expr.args[1]) : mEl(doc, 'mrow'),
          expr.args[2] ? renderBoxToMathML(doc, expr.args[2]) : mEl(doc, 'mrow')
        );
        return uo;
      }

      case 'OverscriptBox': {
        const ov = mEl(doc, 'mover');
        ov.append(
          expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow'),
          expr.args[1] ? renderBoxToMathML(doc, expr.args[1]) : mEl(doc, 'mrow')
        );
        return ov;
      }

      case 'UnderscriptBox': {
        const un = mEl(doc, 'munder');
        un.append(
          expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow'),
          expr.args[1] ? renderBoxToMathML(doc, expr.args[1]) : mEl(doc, 'mrow')
        );
        return un;
      }

      case 'GridBox': {
        const table = mEl(doc, 'mtable', undefined, { rowspacing: '0.4ex', columnspacing: '0.8em' });
        const rows = expr.args[0];
        if (rows?.kind === 'list') {
          for (const rowExpr of rows.items) {
            const tr = mEl(doc, 'mtr');
            if (rowExpr.kind === 'list') {
              for (const cellExpr of rowExpr.items) {
                const td = mEl(doc, 'mtd');
                td.appendChild(renderBoxToMathML(doc, cellExpr));
                tr.appendChild(td);
              }
            }
            table.appendChild(tr);
          }
        }
        return table;
      }

      case 'StyleBox': {
        const inner = expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow');
        const fontWeight = strVal(getOption(expr.args.slice(1), 'FontWeight'));
        const fontSlant = strVal(getOption(expr.args.slice(1), 'FontSlant'));
        const attrs: Record<string, string> = {};
        if (fontWeight === 'Bold' && fontSlant === 'Italic') attrs.mathvariant = 'bold-italic';
        else if (fontWeight === 'Bold') attrs.mathvariant = 'bold';
        else if (fontSlant === 'Italic') attrs.mathvariant = 'italic';
        else if (fontSlant === 'Plain') attrs.mathvariant = 'normal';
        const style = mEl(doc, 'mstyle', undefined, attrs);
        style.appendChild(inner);
        return style;
      }

      case 'TemplateBox': {
        const argsList = expr.args[0];
        if (argsList?.kind === 'list' && argsList.items.length > 0) {
          const row = mEl(doc, 'mrow');
          argsList.items.forEach((item, idx) => {
            if (idx > 0) row.appendChild(mEl(doc, 'mo', ','));
            row.appendChild(renderBoxToMathML(doc, item));
          });
          return row;
        }
        return mEl(doc, 'mrow');
      }

      case 'FrameBox':
      case 'PanelBox': {
        const inner = expr.args[0] ? renderBoxToMathML(doc, expr.args[0]) : mEl(doc, 'mrow');
        return inner;
      }

      default: {
        const row = mEl(doc, 'mrow');
        row.appendChild(mEl(doc, 'mi', expr.head));
        if (expr.args.length > 0) {
          row.appendChild(mEl(doc, 'mo', '['));
          expr.args.forEach((a, i) => {
            if (i > 0) row.appendChild(mEl(doc, 'mo', ','));
            row.appendChild(renderBoxToMathML(doc, a));
          });
          row.appendChild(mEl(doc, 'mo', ']'));
        }
        return row;
      }
    }
  }

  return mEl(doc, 'mrow');
}

function boxToPlainCode(expr: WExpr): string {
  if (expr.kind === 'string') return expr.value;
  if (expr.kind === 'number') return expr.raw;
  if (expr.kind === 'symbol') return expr.name;
  if (expr.kind === 'list') return expr.items.map(boxToPlainCode).join('');
  if (expr.kind === 'call') {
    if (expr.head === 'RowBox' && expr.args[0]?.kind === 'list') {
      return expr.args[0].items.map(boxToPlainCode).join('');
    }
    if (expr.head === 'BoxData' || expr.head === 'StyleBox' || expr.head === 'TagBox' || expr.head === 'FormBox') {
      return expr.args[0] ? boxToPlainCode(expr.args[0]) : '';
    }
    if (expr.head === 'SuperscriptBox') {
      return `${boxToPlainCode(expr.args[0])}^${boxToPlainCode(expr.args[1])}`;
    }
    if (expr.head === 'SubscriptBox') {
      return `${boxToPlainCode(expr.args[0])}_${boxToPlainCode(expr.args[1])}`;
    }
    if (expr.head === 'FractionBox') {
      return `(${boxToPlainCode(expr.args[0])})/(${boxToPlainCode(expr.args[1])})`;
    }
    if (expr.head === 'SqrtBox') {
      return `Sqrt[${boxToPlainCode(expr.args[0])}]`;
    }
    return expr.args.map(boxToPlainCode).join(' ');
  }
  return '';
}

// --- 2D & 3D Graphics / Simulation Plot Renderer -> SVG ---

interface DrawStyle {
  color: string;
  opacity: number;
  strokeWidth: number;
  dash?: string;
}

function parseColor(expr: WExpr): string | undefined {
  if (expr.kind !== 'call') return undefined;
  if (expr.head === 'RGBColor') {
    const nums = expr.args.length === 1 && expr.args[0].kind === 'list' ? expr.args[0].items : expr.args;
    const r = Math.round((numVal(nums[0]) ?? 0) * 255);
    const g = Math.round((numVal(nums[1]) ?? 0) * 255);
    const b = Math.round((numVal(nums[2]) ?? 0) * 255);
    const a = numVal(nums[3]);
    return a !== undefined ? `rgba(${r},${g},${b},${a})` : `rgb(${r},${g},${b})`;
  }
  if (expr.head === 'GrayLevel') {
    const v = Math.round((numVal(expr.args[0]) ?? 0) * 255);
    return `rgb(${v},${v},${v})`;
  }
  if (expr.head === 'Hue') {
    const h = Math.round(((numVal(expr.args[0]) ?? 0) % 1) * 360);
    const s = Math.round((numVal(expr.args[1]) ?? 1) * 100);
    const b = numVal(expr.args[2]) ?? 1;
    const l = Math.round(b * (100 - s / 2));
    return `hsl(${h},${s}%,${Math.min(100, Math.max(0, l))}%)`;
  }
  return undefined;
}

function readPoint2D(expr: WExpr): [number, number] | null {
  if (expr.kind !== 'list' || expr.items.length < 2) return null;
  const x = numVal(expr.items[0]);
  const y = numVal(expr.items[1]);
  return x !== undefined && y !== undefined ? [x, y] : null;
}

function readPoint3D(expr: WExpr): [number, number, number] | null {
  if (expr.kind !== 'list' || expr.items.length < 3) return null;
  const x = numVal(expr.items[0]);
  const y = numVal(expr.items[1]);
  const z = numVal(expr.items[2]);
  return x !== undefined && y !== undefined && z !== undefined ? [x, y, z] : null;
}

function project3D(p: [number, number, number]): [number, number] {
  const cos30 = 0.8660254;
  const sin30 = 0.5;
  return [(p[0] - p[1]) * cos30, p[2] - (p[0] + p[1]) * sin30];
}

interface SvgPrimitive {
  kind: 'line' | 'polygon' | 'circle' | 'rect' | 'point' | 'text';
  points?: [number, number][];
  cx?: number;
  cy?: number;
  rx?: number;
  ry?: number;
  text?: string;
  fill?: boolean;
  style: DrawStyle;
}

function collectGraphicsPrimitives(
  expr: WExpr,
  is3D: boolean,
  style: DrawStyle,
  out: SvgPrimitive[],
  complexCoords?: [number, number][]
): void {
  const toPt = (e: WExpr): [number, number] | null => {
    if (complexCoords && e.kind === 'number') {
      const idx = Math.round(e.value) - 1;
      return complexCoords[idx] ?? null;
    }
    if (is3D) {
      const p3 = readPoint3D(e);
      return p3 ? project3D(p3) : null;
    }
    return readPoint2D(e);
  };

  const toPtList = (e: WExpr): [number, number][] => {
    if (e.kind !== 'list') return [];
    const pts: [number, number][] = [];
    for (const item of e.items) {
      const p = toPt(item);
      if (p) pts.push(p);
    }
    return pts;
  };

  if (expr.kind === 'list') {
    let cur: DrawStyle = { ...style };
    for (const item of expr.items) {
      const col = parseColor(item);
      if (col) { cur = { ...cur, color: col }; continue; }
      if (item.kind === 'symbol') {
        const named: Record<string, string> = {
          Red: '#dc2626', Green: '#16a34a', Blue: '#2563eb', Black: '#111827',
          White: '#ffffff', Gray: '#6b7280', Orange: '#ea580c', Purple: '#7c3aed',
          Yellow: '#ca8a04', Cyan: '#0891b2', Magenta: '#db2777', Brown: '#92400e'
        };
        if (item.name in named) { cur = { ...cur, color: named[item.name] }; continue; }
        if (item.name === 'Dashed') { cur = { ...cur, dash: '6,4' }; continue; }
        if (item.name === 'Dotted') { cur = { ...cur, dash: '2,3' }; continue; }
        if (item.name === 'Thick') { cur = { ...cur, strokeWidth: 2.5 }; continue; }
        if (item.name === 'Thin') { cur = { ...cur, strokeWidth: 0.9 }; continue; }
      }
      if (item.kind === 'call') {
        if (item.head === 'Opacity') {
          const op = numVal(item.args[0]);
          if (op !== undefined) cur = { ...cur, opacity: op };
          continue;
        }
        if (item.head === 'AbsoluteThickness' || item.head === 'Thickness') {
          const t = numVal(item.args[0]);
          if (t !== undefined) cur = { ...cur, strokeWidth: item.head === 'Thickness' ? Math.max(1, t * 240) : t };
          continue;
        }
        if (item.head === 'Directive') {
          collectGraphicsPrimitives({ kind: 'list', items: item.args }, is3D, cur, out, complexCoords);
          continue;
        }
      }
      collectGraphicsPrimitives(item, is3D, cur, out, complexCoords);
    }
    return;
  }

  if (expr.kind !== 'call') return;

  if (expr.head === 'GraphicsComplex' || expr.head === 'GraphicsComplexBox' || expr.head === 'GraphicsComplex3DBox') {
    const coordList = expr.args[0];
    const coords = coordList?.kind === 'list' ? coordList.items.map(toPt).filter((p): p is [number, number] => p !== null) : [];
    if (expr.args[1]) collectGraphicsPrimitives(expr.args[1], is3D, style, out, coords);
    return;
  }

  if (expr.head === 'Style' && expr.args[0]) {
    collectGraphicsPrimitives({ kind: 'list', items: [...expr.args.slice(1), expr.args[0]] }, is3D, style, out, complexCoords);
    return;
  }

  if (expr.head === 'Line' || expr.head === 'LineBox' || expr.head === 'Line3DBox' ||
      expr.head === 'Arrow' || expr.head === 'ArrowBox' || expr.head === 'BezierCurve') {
    const arg = expr.args[0];
    if (!arg) return;
    if (arg.kind === 'list' && arg.items[0]?.kind === 'list' && (is3D ? readPoint3D(arg.items[0]) === null : readPoint2D(arg.items[0]) === null)) {
      for (const sub of arg.items) {
        const pts = toPtList(sub);
        if (pts.length >= 2) out.push({ kind: 'line', points: pts, style });
      }
    } else {
      const pts = toPtList(arg);
      if (pts.length >= 2) out.push({ kind: 'line', points: pts, style });
    }
    return;
  }

  if (expr.head === 'Polygon' || expr.head === 'PolygonBox' || expr.head === 'Polygon3DBox') {
    const arg = expr.args[0];
    if (!arg) return;
    const pts = toPtList(arg);
    if (pts.length >= 3) out.push({ kind: 'polygon', points: pts, fill: true, style });
    else if (arg.kind === 'list') {
      for (const sub of arg.items) {
        const subPts = toPtList(sub);
        if (subPts.length >= 3) out.push({ kind: 'polygon', points: subPts, fill: true, style });
      }
    }
    return;
  }

  if (expr.head === 'Point' || expr.head === 'PointBox' || expr.head === 'Point3DBox') {
    const arg = expr.args[0];
    if (!arg) return;
    const single = toPt(arg);
    if (single) out.push({ kind: 'point', cx: single[0], cy: single[1], style });
    else {
      for (const p of toPtList(arg)) out.push({ kind: 'point', cx: p[0], cy: p[1], style });
    }
    return;
  }

  if (expr.head === 'Circle' || expr.head === 'CircleBox' || expr.head === 'Disk' || expr.head === 'DiskBox') {
    const center = expr.args[0] ? toPt(expr.args[0]) ?? [0, 0] : [0, 0];
    const rArg = expr.args[1];
    let rx = 1, ry = 1;
    if (rArg) {
      const rn = numVal(rArg);
      if (rn !== undefined) { rx = rn; ry = rn; }
      else {
        const rp = readPoint2D(rArg);
        if (rp) { rx = rp[0]; ry = rp[1]; }
      }
    }
    out.push({
      kind: 'circle',
      cx: center[0],
      cy: center[1],
      rx,
      ry,
      fill: expr.head.startsWith('Disk'),
      style
    });
    return;
  }

  if (expr.head === 'Rectangle' || expr.head === 'RectangleBox') {
    const p1: [number, number] = expr.args[0] ? toPt(expr.args[0]) ?? [0, 0] : [0, 0];
    const p2: [number, number] = expr.args[1] ? toPt(expr.args[1]) ?? [p1[0] + 1, p1[1] + 1] : [p1[0] + 1, p1[1] + 1];
    out.push({
      kind: 'polygon',
      points: [p1, [p2[0], p1[1]], p2, [p1[0], p2[1]]],
      fill: true,
      style
    });
    return;
  }

  if (expr.head === 'Sphere' || expr.head === 'SphereBox') {
    const c = expr.args[0] ? toPt(expr.args[0]) ?? [0, 0] : [0, 0];
    const r = numVal(expr.args[1]) ?? 1;
    out.push({ kind: 'circle', cx: c[0], cy: c[1], rx: r, ry: r, fill: true, style });
    return;
  }

  if (expr.head === 'Cuboid' || expr.head === 'CuboidBox') {
    const p1 = expr.args[0] ? readPoint3D(expr.args[0]) ?? [0, 0, 0] : [0, 0, 0];
    const p2 = expr.args[1] ? readPoint3D(expr.args[1]) ?? [p1[0] + 1, p1[1] + 1, p1[2] + 1] : [p1[0] + 1, p1[1] + 1, p1[2] + 1];
    const corners: [number, number, number][] = [
      [p1[0], p1[1], p1[2]], [p2[0], p1[1], p1[2]], [p2[0], p2[1], p1[2]], [p1[0], p2[1], p1[2]],
      [p1[0], p1[1], p2[2]], [p2[0], p1[1], p2[2]], [p2[0], p2[1], p2[2]], [p1[0], p2[1], p2[2]]
    ];
    const edges: [number, number][] = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7]
    ];
    for (const [a, b] of edges) {
      out.push({ kind: 'line', points: [project3D(corners[a]), project3D(corners[b])], style });
    }
    return;
  }

  if (expr.head === 'Text' || expr.head === 'Inset') {
    const label = strVal(expr.args[0]);
    const pt = expr.args[1] ? toPt(expr.args[1]) : [0, 0];
    if (label && pt) out.push({ kind: 'text', cx: pt[0], cy: pt[1], text: label, style });
    return;
  }

  if (expr.head === 'JoinedCurve' || expr.head === 'JoinedCurveBox') {
    if (expr.args[0]) collectGraphicsPrimitives(expr.args[0], is3D, style, out, complexCoords);
    return;
  }

  // Recurse into any wrapper head (e.g. TagBox, Tooltip, etc.)
  for (const arg of expr.args) {
    if (arg.kind === 'list' || arg.kind === 'call') {
      collectGraphicsPrimitives(arg, is3D, style, out, complexCoords);
    }
  }
}

function renderGraphicsSvg(doc: Document, expr: WExpr, is3D: boolean): SVGSVGElement | null {
  if (expr.kind !== 'call' || !expr.args[0]) return null;
  const prims: SvgPrimitive[] = [];
  collectGraphicsPrimitives(
    expr.args[0],
    is3D,
    { color: '#2563eb', opacity: 1, strokeWidth: 1.8 },
    prims
  );
  if (prims.length === 0) return null;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const expand = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const p of prims) {
    if (p.points) for (const [x, y] of p.points) expand(x, y);
    if (p.cx !== undefined && p.cy !== undefined) {
      expand(p.cx - (p.rx ?? 0), p.cy - (p.ry ?? 0));
      expand(p.cx + (p.rx ?? 0), p.cy + (p.ry ?? 0));
    }
  }
  if (!Number.isFinite(minX)) return null;
  if (maxX === minX) { minX -= 1; maxX += 1; }
  if (maxY === minY) { minY -= 1; maxY += 1; }

  const W = 480, H = 300, pad = 34;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const mapX = (x: number) => pad + ((x - minX) / spanX) * (W - pad * 2);
  const mapY = (y: number) => H - pad - ((y - minY) / spanY) * (H - pad * 2);

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'filens-nb-graphics');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', is3D ? '3D Graphics Plot' : '2D Graphics Plot');

  // Subtle plot frame & axes
  const bg = doc.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', String(W));
  bg.setAttribute('height', String(H));
  bg.setAttribute('fill', '#ffffff');
  svg.appendChild(bg);

  if (!is3D) {
    const axesOpt = getOption(expr.args.slice(1), 'Axes');
    const showAxes = !axesOpt || (axesOpt.kind === 'symbol' && axesOpt.name !== 'False');
    if (showAxes) {
      const axisY = minY <= 0 && maxY >= 0 ? mapY(0) : H - pad;
      const axisX = minX <= 0 && maxX >= 0 ? mapX(0) : pad;
      const xAxis = doc.createElementNS(SVG_NS, 'line');
      xAxis.setAttribute('x1', String(pad));
      xAxis.setAttribute('y1', String(axisY));
      xAxis.setAttribute('x2', String(W - pad));
      xAxis.setAttribute('y2', String(axisY));
      xAxis.setAttribute('stroke', '#9ca3af');
      xAxis.setAttribute('stroke-width', '1');
      svg.appendChild(xAxis);

      const yAxis = doc.createElementNS(SVG_NS, 'line');
      yAxis.setAttribute('x1', String(axisX));
      yAxis.setAttribute('y1', String(pad));
      yAxis.setAttribute('x2', String(axisX));
      yAxis.setAttribute('y2', String(H - pad));
      yAxis.setAttribute('stroke', '#9ca3af');
      yAxis.setAttribute('stroke-width', '1');
      svg.appendChild(yAxis);
    }
  }

  for (const p of prims) {
    if (p.kind === 'line' && p.points) {
      const poly = doc.createElementNS(SVG_NS, 'polyline');
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', p.style.color);
      poly.setAttribute('stroke-width', String(p.style.strokeWidth));
      poly.setAttribute('stroke-opacity', String(p.style.opacity));
      if (p.style.dash) poly.setAttribute('stroke-dasharray', p.style.dash);
      poly.setAttribute('points', p.points.map(([x, y]) => `${mapX(x).toFixed(2)},${mapY(y).toFixed(2)}`).join(' '));
      svg.appendChild(poly);
    } else if (p.kind === 'polygon' && p.points) {
      const poly = doc.createElementNS(SVG_NS, 'polygon');
      poly.setAttribute('fill', p.style.color);
      poly.setAttribute('fill-opacity', String(Math.min(0.85, p.style.opacity)));
      poly.setAttribute('stroke', p.style.color);
      poly.setAttribute('stroke-width', '1');
      poly.setAttribute('points', p.points.map(([x, y]) => `${mapX(x).toFixed(2)},${mapY(y).toFixed(2)}`).join(' '));
      svg.appendChild(poly);
    } else if (p.kind === 'circle' && p.cx !== undefined && p.cy !== undefined) {
      const ell = doc.createElementNS(SVG_NS, 'ellipse');
      ell.setAttribute('cx', mapX(p.cx).toFixed(2));
      ell.setAttribute('cy', mapY(p.cy).toFixed(2));
      ell.setAttribute('rx', (((p.rx ?? 1) / spanX) * (W - pad * 2)).toFixed(2));
      ell.setAttribute('ry', (((p.ry ?? 1) / spanY) * (H - pad * 2)).toFixed(2));
      ell.setAttribute('fill', p.fill ? p.style.color : 'none');
      ell.setAttribute('fill-opacity', String(p.style.opacity));
      ell.setAttribute('stroke', p.style.color);
      ell.setAttribute('stroke-width', String(p.style.strokeWidth));
      svg.appendChild(ell);
    } else if (p.kind === 'point' && p.cx !== undefined && p.cy !== undefined) {
      const dot = doc.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('cx', mapX(p.cx).toFixed(2));
      dot.setAttribute('cy', mapY(p.cy).toFixed(2));
      dot.setAttribute('r', '2.8');
      dot.setAttribute('fill', p.style.color);
      dot.setAttribute('fill-opacity', String(p.style.opacity));
      svg.appendChild(dot);
    } else if (p.kind === 'text' && p.cx !== undefined && p.cy !== undefined && p.text) {
      const txt = doc.createElementNS(SVG_NS, 'text');
      txt.setAttribute('x', mapX(p.cx).toFixed(2));
      txt.setAttribute('y', mapY(p.cy).toFixed(2));
      txt.setAttribute('fill', '#111827');
      txt.setAttribute('font-size', '11');
      txt.textContent = p.text;
      svg.appendChild(txt);
    }
  }
  return svg;
}

// --- Notebook Cell Renderer ---

function findGraphicsCall(expr: WExpr): { call: WExpr; is3D: boolean } | null {
  if (expr.kind === 'call') {
    if (expr.head === 'GraphicsBox' || expr.head === 'Graphics') return { call: expr, is3D: false };
    if (expr.head === 'Graphics3DBox' || expr.head === 'Graphics3D') return { call: expr, is3D: true };
    if (expr.head === 'BoxData' || expr.head === 'TagBox' || expr.head === 'FormBox' || expr.head === 'PaneBox') {
      if (expr.args[0]) return findGraphicsCall(expr.args[0]);
    }
  }
  return null;
}

function renderTextData(doc: Document, expr: WExpr, target: HTMLElement): void {
  if (expr.kind === 'string') {
    target.appendChild(doc.createTextNode(expr.value));
    return;
  }
  if (expr.kind === 'list') {
    for (const item of expr.items) renderTextData(doc, item, target);
    return;
  }
  if (expr.kind === 'call') {
    if (expr.head === 'TextData' && expr.args[0]) {
      renderTextData(doc, expr.args[0], target);
      return;
    }
    if (expr.head === 'StyleBox' && expr.args[0]) {
      const span = doc.createElement('span');
      const w = strVal(getOption(expr.args.slice(1), 'FontWeight'));
      const s = strVal(getOption(expr.args.slice(1), 'FontSlant'));
      if (w === 'Bold') span.style.fontWeight = '700';
      if (s === 'Italic') span.style.fontStyle = 'italic';
      renderTextData(doc, expr.args[0], span);
      target.appendChild(span);
      return;
    }
    if (expr.head === 'Cell' && expr.args[0]) {
      const math = mEl(doc, 'math', undefined, { display: 'inline' });
      math.appendChild(renderBoxToMathML(doc, expr.args[0]));
      target.appendChild(math);
      return;
    }
    if (expr.head === 'ButtonBox' && expr.args[0]) {
      renderTextData(doc, expr.args[0], target);
    }
  }
}

function renderCell(doc: Document, expr: WExpr, container: HTMLElement): void {
  if (expr.kind === 'list') {
    for (const item of expr.items) renderCell(doc, item, container);
    return;
  }
  if (expr.kind !== 'call') return;

  if (expr.head === 'Notebook' || expr.head === 'CellGroupData') {
    if (expr.args[0]) renderCell(doc, expr.args[0], container);
    return;
  }

  if (expr.head !== 'Cell') return;

  const content = expr.args[0];
  const style = strVal(expr.args[1]) ?? 'Text';
  const label = strVal(getOption(expr.args.slice(2), 'CellLabel'));
  if (!content) return;

  if (content.kind === 'call' && content.head === 'CellGroupData') {
    const group = doc.createElement('section');
    group.className = 'filens-nb-group';
    renderCell(doc, content, group);
    container.appendChild(group);
    return;
  }

  const headingMap: Record<string, string> = {
    Title: 'h1', Subtitle: 'h2', Subsubtitle: 'h3', Chapter: 'h2',
    Section: 'h2', Subsection: 'h3', Subsubsection: 'h4'
  };
  if (style in headingMap) {
    const h = doc.createElement(headingMap[style]);
    h.className = `filens-nb-heading filens-nb-${style.toLowerCase()}`;
    renderTextData(doc, content, h);
    container.appendChild(h);
    return;
  }

  if (style === 'Text' || style === 'Item' || style === 'ItemNumbered' || style === 'Subitem') {
    const p = doc.createElement('p');
    p.className = `filens-sci-p filens-nb-${style.toLowerCase()}`;
    if (style === 'Item' || style === 'Subitem') {
      const bullet = doc.createElement('span');
      bullet.className = 'filens-nb-bullet';
      bullet.textContent = style === 'Subitem' ? '◦ ' : '• ';
      p.appendChild(bullet);
    }
    renderTextData(doc, content, p);
    container.appendChild(p);
    return;
  }

  const row = doc.createElement('div');
  row.className = `filens-nb-cell filens-nb-cell--${style.toLowerCase()}`;

  if (label || style === 'Input' || style === 'Output') {
    const gutter = doc.createElement('div');
    gutter.className = 'filens-nb-gutter';
    gutter.textContent = label ?? (style === 'Input' ? 'In[ ]:=' : 'Out[ ]=');
    row.appendChild(gutter);
  }

  const body = doc.createElement('div');
  body.className = 'filens-nb-cell-body';

  const gfx = findGraphicsCall(content);
  if (gfx) {
    const svg = renderGraphicsSvg(doc, gfx.call, gfx.is3D);
    if (svg) {
      body.appendChild(svg);
      row.appendChild(body);
      container.appendChild(row);
      return;
    }
  }

  if (style === 'Input' || style === 'Code') {
    const pre = doc.createElement('pre');
    pre.className = 'filens-sci-code filens-nb-code';
    const code = doc.createElement('code');
    code.textContent = boxToPlainCode(content);
    pre.appendChild(code);
    body.appendChild(pre);
  } else if (style === 'Print' || style === 'Message') {
    const pre = doc.createElement('pre');
    pre.className = `filens-nb-${style.toLowerCase()}`;
    pre.textContent = boxToPlainCode(content);
    body.appendChild(pre);
  } else {
    const mathWrap = doc.createElement('div');
    mathWrap.className = 'filens-sci-math-display filens-nb-math';
    const math = mEl(doc, 'math', undefined, { display: 'block' });
    math.appendChild(renderBoxToMathML(doc, content));
    mathWrap.appendChild(math);
    body.appendChild(mathWrap);
  }

  row.appendChild(body);
  container.appendChild(row);
}

export function renderNotebookDocument(doc: Document, source: string): HTMLElement {
  const article = doc.createElement('article');
  article.className = 'filens-sci-article filens-nb-article';
  const exprs = new WolframParser(source).parseTopLevel();
  for (const expr of exprs) {
    renderCell(doc, expr, article);
  }
  if (article.childNodes.length === 0) {
    const pre = doc.createElement('pre');
    pre.className = 'filens-sci-code';
    pre.textContent = source;
    article.appendChild(pre);
  }
  return article;
}
