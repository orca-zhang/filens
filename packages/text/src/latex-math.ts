const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

const GREEK_LOWER: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω'
};

const GREEK_UPPER: Record<string, string> = {
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω'
};

const SYMBOLS: Record<string, string> = {
  ...GREEK_LOWER,
  ...GREEK_UPPER,
  infty: '∞', partial: '∂', nabla: '∇', hbar: 'ℏ', ell: 'ℓ', wp: '℘',
  Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', emptyset: '∅', varnothing: '∅',
  forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬',
  angle: '∠', measuredangle: '∡', perp: '⊥', parallel: '∥', triangle: '△',
  degree: '°', prime: '′', dagger: '†', ddagger: '‡', S: '§', P: '¶',
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '⋅', ast: '∗', star: '⋆',
  circ: '∘', bullet: '∙', oplus: '⊕', ominus: '⊖', otimes: '⊗', odot: '⊙',
  land: '∧', wedge: '∧', lor: '∨', vee: '∨', cap: '∩', cup: '∪',
  setminus: '∖', smallsetminus: '∖', uplus: '⊎', sqcap: '⊓', sqcup: '⊔',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝',
  ll: '≪', gg: '≫', prec: '≺', succ: '≻', preceq: '⪯', succeq: '⪰',
  subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇', nsubseteq: '⊈',
  in: '∈', notin: '∉', ni: '∋', mid: '∣', nmid: '∤', models: '⊨', vdash: '⊢',
  to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', implies: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔',
  longrightarrow: '⟶', longleftarrow: '⟵', longleftrightarrow: '⟷',
  Longrightarrow: '⟹', Longleftarrow: '⟸', Longleftrightarrow: '⟺',
  mapsto: '↦', longmapsto: '⟼', uparrow: '↑', downarrow: '↓', updownarrow: '↕',
  Uparrow: '⇑', Downarrow: '⇓', nearrow: '↗', searrow: '↘', swarrow: '↙', nwarrow: '↖',
  cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱',
  therefore: '∴', because: '∵', colon: ':', langle: '⟨', rangle: '⟩',
  lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', vert: '|', Vert: '‖',
  backslash: '\\', '{': '{', '}': '}', '%': '%', '&': '&', '#': '#', '_': '_', '$': '$'
};

const BIG_OPS: Record<string, string> = {
  sum: '∑', prod: '∏', coprod: '∐',
  int: '∫', iint: '∬', iiint: '∭', oint: '∮',
  bigcup: '⋃', bigcap: '⋂', bigoplus: '⨁', bigotimes: '⨂',
  bigvee: '⋁', bigwedge: '⋀', bigsqcup: '⨆', biguplus: '⨄'
};

const LIMITS_FUNCS = new Set(['lim', 'limsup', 'liminf', 'sup', 'inf', 'max', 'min', 'det', 'gcd', 'Pr', 'arg']);

const NAMED_FUNCS = new Set([
  ...LIMITS_FUNCS,
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'coth', 'exp', 'ln', 'log', 'lg', 'dim', 'hom', 'ker', 'deg', 'mod', 'bmod', 'pmod'
]);

const ACCENTS: Record<string, { char: string; under?: boolean; stretchy?: boolean }> = {
  hat: { char: '^' },
  widehat: { char: '^', stretchy: true },
  bar: { char: '¯' },
  overline: { char: '¯', stretchy: true },
  vec: { char: '→' },
  overrightarrow: { char: '→', stretchy: true },
  overleftarrow: { char: '←', stretchy: true },
  tilde: { char: '~' },
  widetilde: { char: '~', stretchy: true },
  dot: { char: '˙' },
  ddot: { char: '¨' },
  check: { char: 'ˇ' },
  acute: { char: '´' },
  grave: { char: '`' },
  breve: { char: '˘' },
  underline: { char: '_', under: true, stretchy: true },
  overbrace: { char: '⏞', stretchy: true },
  underbrace: { char: '⏟', under: true, stretchy: true }
};

const SPACES: Record<string, string> = {
  ',': '0.167em', ':': '0.222em', ';': '0.278em', '!': '-0.167em',
  ' ': '0.25em', quad: '1em', qquad: '2em', enspace: '0.5em', thinspace: '0.167em'
};

const BLACKBOARD: Record<string, string> = {
  A: '𝔸', B: '𝔹', C: 'ℂ', D: '𝔻', E: '𝔼', F: '𝔽', G: '𝔾', H: 'ℍ', I: '𝕀',
  J: '𝕁', K: '𝕂', L: '𝕃', M: '𝕄', N: 'ℕ', O: '𝕆', P: 'ℙ', Q: 'ℚ', R: 'ℝ',
  S: '𝕊', T: '𝕋', U: '𝕌', V: '𝕍', W: '𝕎', X: '𝕏', Y: '𝕐', Z: 'ℤ'
};

const CALLIGRAPHIC: Record<string, string> = {
  A: '𝒜', B: 'ℬ', C: '𝒞', D: '𝒟', E: 'ℰ', F: 'ℱ', G: '𝒢', H: 'ℋ', I: 'ℐ',
  J: '𝒥', K: '𝒦', L: 'ℒ', M: 'ℳ', N: '𝒩', O: '𝒪', P: '𝒫', Q: '𝒬', R: 'ℛ',
  S: '𝒮', T: '𝒯', U: '𝒰', V: '𝒱', W: '𝒲', X: '𝒳', Y: '𝒴', Z: '𝒵'
};

const FRAKTUR: Record<string, string> = {
  A: '𝔄', B: '𝔅', C: 'ℭ', D: '𝔇', E: '𝔈', F: '𝔉', G: '𝔊', H: 'ℌ', I: 'ℑ',
  J: '𝔍', K: '𝔎', L: '𝔏', M: '𝔐', N: '𝔑', O: '𝔒', P: '𝔓', Q: '𝔔', R: 'ℜ',
  S: '𝔖', T: '𝔗', U: '𝔘', V: '𝔙', W: '𝔚', X: '𝔛', Y: '𝔜', Z: 'ℨ'
};

const MATRIX_FENCES: Record<string, [string, string]> = {
  matrix: ['', ''],
  smallmatrix: ['', ''],
  pmatrix: ['(', ')'],
  bmatrix: ['[', ']'],
  Bmatrix: ['{', '}'],
  vmatrix: ['|', '|'],
  Vmatrix: ['‖', '‖'],
  cases: ['{', ''],
  dcases: ['{', '']
};

const OPERATOR_CHARS = new Set(['+', '-', '=', '<', '>', '/', '*', '!', ',', ';', ':', '|', '(', ')', '[', ']']);

function mEl(doc: Document, tag: string, text?: string, attrs?: Record<string, string>): Element {
  const el = doc.createElementNS(MATHML_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  }
  if (text !== undefined) el.textContent = text;
  return el;
}

class MathParser {
  private pos = 0;

  constructor(
    private readonly doc: Document,
    private readonly src: string,
    private readonly display: boolean
  ) {}

  parse(): Element {
    const math = mEl(this.doc, 'math', undefined, {
      display: this.display ? 'block' : 'inline'
    });
    const nodes = this.parseSequence();
    if (nodes.length === 1) math.appendChild(nodes[0]);
    else if (nodes.length > 1) {
      const row = mEl(this.doc, 'mrow');
      for (const n of nodes) row.appendChild(n);
      math.appendChild(row);
    }
    return math;
  }

  private skipWs(): void {
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        this.pos++;
      } else if (ch === '%') {
        while (this.pos < this.src.length && this.src[this.pos] !== '\n') this.pos++;
      } else {
        break;
      }
    }
  }

  private peek(): string {
    return this.src[this.pos] ?? '';
  }

  private readCommand(): string {
    // Assumes current char is '\\'
    this.pos++;
    if (this.pos >= this.src.length) return '';
    const first = this.src[this.pos];
    if (!/[a-zA-Z]/.test(first)) {
      this.pos++;
      return first;
    }
    const start = this.pos;
    while (this.pos < this.src.length && /[a-zA-Z*]/.test(this.src[this.pos])) {
      this.pos++;
    }
    return this.src.slice(start, this.pos);
  }

  private readGroupText(): string {
    this.skipWs();
    if (this.peek() !== '{') {
      const ch = this.peek();
      if (ch === '\\') return '\\' + this.readCommand();
      if (ch) {
        this.pos++;
        return ch;
      }
      return '';
    }
    this.pos++; // skip '{'
    let depth = 1;
    const start = this.pos;
    while (this.pos < this.src.length && depth > 0) {
      const ch = this.src[this.pos];
      if (ch === '\\') {
        this.pos += 2;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      if (depth > 0) this.pos++;
    }
    const content = this.src.slice(start, this.pos);
    if (this.peek() === '}') this.pos++;
    return content;
  }

  private readOptionalBracket(): string | undefined {
    this.skipWs();
    if (this.peek() !== '[') return undefined;
    this.pos++;
    let depth = 1;
    const start = this.pos;
    while (this.pos < this.src.length && depth > 0) {
      const ch = this.src[this.pos];
      if (ch === '\\') {
        this.pos += 2;
        continue;
      }
      if (ch === '[') depth++;
      else if (ch === ']') depth--;
      if (depth > 0) this.pos++;
    }
    const content = this.src.slice(start, this.pos);
    if (this.peek() === ']') this.pos++;
    return content;
  }

  private wrapNodes(nodes: Element[]): Element {
    if (nodes.length === 0) return mEl(this.doc, 'mrow');
    if (nodes.length === 1) return nodes[0];
    const row = mEl(this.doc, 'mrow');
    for (const n of nodes) row.appendChild(n);
    return row;
  }

  private parseArg(): Element {
    this.skipWs();
    if (this.peek() === '{') {
      this.pos++;
      const nodes = this.parseSequence('}');
      if (this.peek() === '}') this.pos++;
      return this.wrapNodes(nodes);
    }
    const atom = this.parseAtom();
    return atom ?? mEl(this.doc, 'mrow');
  }

  private parseSequence(stopChar?: string, stopEndEnv?: string): Element[] {
    const out: Element[] = [];
    while (this.pos < this.src.length) {
      this.skipWs();
      if (this.pos >= this.src.length) break;
      const ch = this.peek();
      if (stopChar && ch === stopChar) break;
      if (ch === '&' || (ch === '\\' && this.src[this.pos + 1] === '\\')) break;
      if (ch === '\\' && this.src.startsWith('\\right', this.pos) && !/[a-zA-Z]/.test(this.src[this.pos + 6] ?? '')) {
        if (stopChar === '\\right') break;
      }
      if (stopEndEnv && ch === '\\' && this.src.startsWith('\\end', this.pos)) {
        const saved = this.pos;
        this.readCommand();
        const envName = this.readGroupText().trim();
        if (envName === stopEndEnv) {
          this.pos = saved;
          break;
        }
        this.pos = saved;
      }

      const item = this.parseScripted();
      if (item) out.push(item);
    }
    return out;
  }

  private parseScripted(): Element | null {
    const baseInfo = this.parseAtomWithMeta();
    if (!baseInfo) return null;
    let { node, isLimitOp } = baseInfo;
    let sub: Element | undefined;
    let sup: Element | undefined;

    while (this.pos < this.src.length) {
      this.skipWs();
      const ch = this.peek();
      if (ch === '_' && !sub) {
        this.pos++;
        sub = this.parseArg();
      } else if (ch === '^' && !sup) {
        this.pos++;
        sup = this.parseArg();
      } else if (ch === "'") {
        let primes = '';
        while (this.peek() === "'") {
          primes += '′';
          this.pos++;
        }
        const primeNode = mEl(this.doc, 'mo', primes);
        if (!sup) sup = primeNode;
        else sup = this.wrapNodes([sup, primeNode]);
      } else if (ch === '\\' && (this.src.startsWith('\\limits', this.pos) || this.src.startsWith('\\nolimits', this.pos))) {
        const cmd = this.readCommand();
        if (cmd === 'limits') isLimitOp = true;
        else if (cmd === 'nolimits') isLimitOp = false;
      } else {
        break;
      }
    }

    if (sub && sup) {
      const tag = isLimitOp && this.display ? 'munderover' : 'msubsup';
      const el = mEl(this.doc, tag);
      el.append(node, sub, sup);
      return el;
    }
    if (sub) {
      const tag = isLimitOp && this.display ? 'munder' : 'msub';
      const el = mEl(this.doc, tag);
      el.append(node, sub);
      return el;
    }
    if (sup) {
      const tag = isLimitOp && this.display ? 'mover' : 'msup';
      const el = mEl(this.doc, tag);
      el.append(node, sup);
      return el;
    }
    return node;
  }

  private parseAtom(): Element | null {
    return this.parseAtomWithMeta()?.node ?? null;
  }

  private parseAtomWithMeta(): { node: Element; isLimitOp?: boolean } | null {
    this.skipWs();
    if (this.pos >= this.src.length) return null;
    const ch = this.peek();

    if (ch === '{') {
      this.pos++;
      const nodes = this.parseSequence('}');
      if (this.peek() === '}') this.pos++;
      return { node: this.wrapNodes(nodes) };
    }

    if (ch === '}') {
      this.pos++;
      return null;
    }

    if (ch === '~') {
      this.pos++;
      return { node: mEl(this.doc, 'mspace', undefined, { width: '0.25em' }) };
    }

    if (/[0-9]/.test(ch)) {
      const start = this.pos;
      while (this.pos < this.src.length && /[0-9.]/.test(this.src[this.pos])) this.pos++;
      return { node: mEl(this.doc, 'mn', this.src.slice(start, this.pos)) };
    }

    if (/[a-zA-Z]/.test(ch)) {
      this.pos++;
      return { node: mEl(this.doc, 'mi', ch) };
    }

    if (OPERATOR_CHARS.has(ch)) {
      this.pos++;
      const text = ch === '-' ? '−' : ch;
      return { node: mEl(this.doc, 'mo', text) };
    }

    if (ch !== '\\') {
      this.pos++;
      return { node: mEl(this.doc, 'mo', ch) };
    }

    const cmd = this.readCommand();
    if (!cmd) return null;

    if (cmd in SPACES) {
      return { node: mEl(this.doc, 'mspace', undefined, { width: SPACES[cmd] }) };
    }

    if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac') {
      const num = this.parseArg();
      const den = this.parseArg();
      const frac = mEl(this.doc, 'mfrac');
      frac.append(num, den);
      return { node: frac };
    }

    if (cmd === 'binom' || cmd === 'dbinom' || cmd === 'tbinom') {
      const top = this.parseArg();
      const bot = this.parseArg();
      const frac = mEl(this.doc, 'mfrac', undefined, { linethickness: '0' });
      frac.append(top, bot);
      const row = mEl(this.doc, 'mrow');
      row.append(mEl(this.doc, 'mo', '('), frac, mEl(this.doc, 'mo', ')'));
      return { node: row };
    }

    if (cmd === 'sqrt') {
      const index = this.readOptionalBracket();
      const body = this.parseArg();
      if (index !== undefined) {
        const root = mEl(this.doc, 'mroot');
        const idxEl = new MathParser(this.doc, index, false).parseSequence();
        root.append(body, this.wrapNodes(idxEl));
        return { node: root };
      }
      const sq = mEl(this.doc, 'msqrt');
      sq.appendChild(body);
      return { node: sq };
    }

    if (cmd in ACCENTS) {
      const spec = ACCENTS[cmd];
      const base = this.parseArg();
      const accent = mEl(this.doc, 'mo', spec.char, spec.stretchy ? { stretchy: 'true' } : undefined);
      const el = mEl(this.doc, spec.under ? 'munder' : 'mover', undefined, { accent: 'true' });
      el.append(base, accent);
      return { node: el };
    }

    if (cmd === 'overset' || cmd === 'stackrel') {
      const over = this.parseArg();
      const base = this.parseArg();
      const el = mEl(this.doc, 'mover');
      el.append(base, over);
      return { node: el };
    }

    if (cmd === 'underset') {
      const under = this.parseArg();
      const base = this.parseArg();
      const el = mEl(this.doc, 'munder');
      el.append(base, under);
      return { node: el };
    }

    if (cmd === 'left') {
      const openDelim = this.readDelimiter();
      const inner = this.parseSequence('\\right');
      let closeDelim = '';
      this.skipWs();
      if (this.src.startsWith('\\right', this.pos)) {
        this.readCommand();
        closeDelim = this.readDelimiter();
      }
      const row = mEl(this.doc, 'mrow');
      if (openDelim) row.appendChild(mEl(this.doc, 'mo', openDelim, { fence: 'true', stretchy: 'true' }));
      for (const n of inner) row.appendChild(n);
      if (closeDelim) row.appendChild(mEl(this.doc, 'mo', closeDelim, { fence: 'true', stretchy: 'true' }));
      return { node: row };
    }

    if (cmd === 'big' || cmd === 'Big' || cmd === 'bigg' || cmd === 'Bigg' ||
        cmd === 'bigl' || cmd === 'bigr' || cmd === 'Bigl' || cmd === 'Bigr' ||
        cmd === 'biggl' || cmd === 'biggr' || cmd === 'Biggl' || cmd === 'Biggr') {
      const delim = this.readDelimiter();
      return { node: mEl(this.doc, 'mo', delim || '', { stretchy: 'true' }) };
    }

    if (cmd === 'text' || cmd === 'textrm' || cmd === 'textup' || cmd === 'mbox' || cmd === 'hbox') {
      const text = this.readGroupText();
      return { node: mEl(this.doc, 'mtext', text) };
    }

    if (cmd === 'operatorname' || cmd === 'operatorname*') {
      const name = this.readGroupText();
      return { node: mEl(this.doc, 'mo', name), isLimitOp: cmd.endsWith('*') };
    }

    if (cmd === 'mathrm' || cmd === 'mathbf' || cmd === 'boldsymbol' || cmd === 'bm' ||
        cmd === 'mathit' || cmd === 'mathsf' || cmd === 'mathtt' || cmd === 'textbf' || cmd === 'textit') {
      const variantMap: Record<string, string> = {
        mathrm: 'normal', mathbf: 'bold', boldsymbol: 'bold-italic', bm: 'bold-italic',
        textbf: 'bold', mathit: 'italic', textit: 'italic', mathsf: 'sans-serif', mathtt: 'monospace'
      };
      const inner = this.parseArg();
      const style = mEl(this.doc, 'mstyle', undefined, { mathvariant: variantMap[cmd] });
      style.appendChild(inner);
      return { node: style };
    }

    if (cmd === 'mathbb' || cmd === 'mathcal' || cmd === 'mathfrak') {
      const raw = this.readGroupText();
      const table = cmd === 'mathbb' ? BLACKBOARD : cmd === 'mathcal' ? CALLIGRAPHIC : FRAKTUR;
      const mapped = [...raw].map(c => table[c] ?? c).join('');
      return { node: mEl(this.doc, 'mi', mapped, { mathvariant: 'normal' }) };
    }

    if (cmd === 'textcolor') {
      const color = this.readGroupText().trim();
      const body = this.parseArg();
      const style = mEl(this.doc, 'mstyle', undefined, color ? { mathcolor: color } : undefined);
      style.appendChild(body);
      return { node: style };
    }

    if (cmd === 'begin') {
      const env = this.readGroupText().trim();
      return { node: this.parseEnvironment(env) };
    }

    if (cmd === 'not') {
      const next = this.parseAtom();
      if (next?.textContent === '=') return { node: mEl(this.doc, 'mo', '≠') };
      if (next?.textContent === '∈') return { node: mEl(this.doc, 'mo', '∉') };
      if (next?.textContent === '⊂') return { node: mEl(this.doc, 'mo', '⊄') };
      const row = mEl(this.doc, 'mrow');
      row.append(mEl(this.doc, 'mo', '̸'));
      if (next) row.appendChild(next);
      return { node: row };
    }

    if (cmd in BIG_OPS) {
      return { node: mEl(this.doc, 'mo', BIG_OPS[cmd], { largeop: 'true', movablelimits: 'true' }), isLimitOp: true };
    }

    if (NAMED_FUNCS.has(cmd)) {
      const label = cmd === 'bmod' || cmd === 'pmod' ? 'mod' : cmd;
      return { node: mEl(this.doc, 'mo', label), isLimitOp: LIMITS_FUNCS.has(cmd) };
    }

    if (cmd in SYMBOLS) {
      const isGreek = cmd in GREEK_LOWER || cmd in GREEK_UPPER;
      const tag = isGreek ? 'mi' : 'mo';
      return { node: mEl(this.doc, tag, SYMBOLS[cmd]) };
    }

    if (cmd === 'displaystyle' || cmd === 'textstyle' || cmd === 'scriptstyle' || cmd === 'scriptscriptstyle' ||
        cmd === 'notag' || cmd === 'nonumber' || cmd === 'label') {
      if (cmd === 'label') this.readGroupText();
      return null;
    }

    // Fallback: render unknown macro cleanly
    return { node: mEl(this.doc, 'mi', cmd) };
  }

  private readDelimiter(): string {
    this.skipWs();
    const ch = this.peek();
    if (ch === '.') {
      this.pos++;
      return '';
    }
    if (ch === '\\') {
      const cmd = this.readCommand();
      return SYMBOLS[cmd] ?? cmd;
    }
    if (ch) {
      this.pos++;
      return ch;
    }
    return '';
  }

  private parseEnvironment(env: string): Element {
    if (env === 'array') {
      this.readGroupText(); // column spec like {cc}
    }
    const table = mEl(this.doc, 'mtable', undefined, {
      rowspacing: '0.4ex',
      columnspacing: '0.8em'
    });
    let currentRow = mEl(this.doc, 'mtr');
    let hasCell = false;

    const pushCell = (nodes: Element[]) => {
      const td = mEl(this.doc, 'mtd');
      for (const n of nodes) td.appendChild(n);
      currentRow.appendChild(td);
      hasCell = true;
    };

    while (this.pos < this.src.length) {
      const cellNodes = this.parseSequence(undefined, env);
      this.skipWs();
      if (this.peek() === '&') {
        pushCell(cellNodes);
        this.pos++;
        continue;
      }
      if (this.src.startsWith('\\\\', this.pos)) {
        pushCell(cellNodes);
        this.pos += 2;
        this.readOptionalBracket(); // optional \\[4pt]
        table.appendChild(currentRow);
        currentRow = mEl(this.doc, 'mtr');
        hasCell = false;
        continue;
      }
      if (cellNodes.length > 0 || hasCell) {
        pushCell(cellNodes);
        table.appendChild(currentRow);
      }
      if (this.src.startsWith('\\end', this.pos)) {
        this.readCommand();
        this.readGroupText();
      }
      break;
    }

    const fences = MATRIX_FENCES[env];
    if (fences && (fences[0] || fences[1])) {
      const row = mEl(this.doc, 'mrow');
      if (fences[0]) row.appendChild(mEl(this.doc, 'mo', fences[0], { fence: 'true', stretchy: 'true' }));
      row.appendChild(table);
      if (fences[1]) row.appendChild(mEl(this.doc, 'mo', fences[1], { fence: 'true', stretchy: 'true' }));
      return row;
    }
    return table;
  }
}

export function renderLatexMath(doc: Document, expression: string, display = false): Element {
  return new MathParser(doc, expression.trim(), display).parse();
}
