// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createTextPreviewRoutes, SCIENTIFIC_FORMAT_ROUTES } from '../src/routes';
import { createScientificPreviewDriver } from '../src/scientific';
import { renderLatexDocument } from '../src/latex-renderer';
import { renderLatexMath } from '../src/latex-math';
import { renderNotebookDocument } from '../src/notebook-renderer';
import { evaluateWolframScript, renderWolframScriptDocument } from '../src/wolfram-eval';

describe('LaTeX math and document renderer', () => {
  it('renders fractions, roots, big operators, matrices, and Greek letters to MathML', () => {
    const math = renderLatexMath(
      document,
      String.raw`\sum_{i=1}^{n} \frac{\alpha_i + \sqrt[3]{x_i}}{\mathbb{R}} = \begin{pmatrix} 1 & 0 \\ 0 & 1 \end{pmatrix}`,
      true
    );
    expect(math.tagName.toLowerCase()).toBe('math');
    expect(math.getAttribute('display')).toBe('block');
    expect(math.querySelector('munderover')).not.toBeNull();
    expect(math.querySelector('mfrac')).not.toBeNull();
    expect(math.querySelector('mroot')).not.toBeNull();
    expect(math.querySelector('mtable')).not.toBeNull();
    expect(math.textContent).toContain('∑');
    expect(math.textContent).toContain('α');
    expect(math.textContent).toContain('ℝ');
  });

  it('renders a complete LaTeX document with title, abstract, sections, equations, tables, and theorems', () => {
    const tex = String.raw`
\documentclass{article}
\title{Quantum Harmonic Oscillator}
\author{Ada Lovelace}
\date{2026}
\newcommand{\ket}[0]{\psi}
\begin{document}
\maketitle
\begin{abstract}
We study $E_n = \hbar \omega (n + \frac{1}{2})$.
\end{abstract}
\section{Introduction}
See \eqref{eq:schrodinger} and \textbf{bold} \emph{italic} \href{javascript:alert(1)}{unsafe} \href{https://example.com}{safe}.
\begin{equation}\label{eq:schrodinger}
i\hbar \frac{\partial \ket}{\partial t} = \hat{H}\ket
\end{equation}
\begin{theorem}[Energy Levels]
All eigenvalues are positive.
\end{theorem}
\begin{proof}
Follows from ladder operators.
\end{proof}
\begin{tabular}{lc}
Level & Energy \\ \hline
0 & $\frac{1}{2}\hbar\omega$ \\
\end{tabular}
\end{document}
`;
    const el = renderLatexDocument(document, tex);
    expect(el.querySelector('.filens-latex-title')?.textContent).toBe('Quantum Harmonic Oscillator');
    expect(el.querySelector('.filens-latex-author')?.textContent).toBe('Ada Lovelace');
    expect(el.querySelector('.filens-latex-abstract')?.textContent).toContain('ℏ');
    expect(el.querySelector('.filens-latex-section')?.textContent).toContain('1 Introduction');
    expect(el.querySelector('.filens-latex-eqnum')?.textContent).toBe('(1)');
    expect(el.querySelector('.filens-latex-callout--theorem')?.textContent).toContain('Theorem 1 (Energy Levels)');
    expect(el.querySelector('.filens-latex-qed')?.textContent).toBe('□');
    expect(el.querySelectorAll('.filens-sci-table tr').length).toBe(2);
    const links = [...el.querySelectorAll('a')];
    expect(links[0].getAttribute('href')).toBe('#');
    expect(links[1].getAttribute('href')).toBe('https://example.com');
  });
});

describe('Mathematica / Mathics Notebook (.nb) renderer', () => {
  it('renders Notebook cells, BoxData MathML, Wolfram named chars, and 2D/3D Graphics SVG', () => {
    const nb = String.raw`
(* Content-type: application/vnd.wolfram.mathematica *)
Notebook[{
  Cell[CellGroupData[{
    Cell["Harmonic Simulation", "Title"],
    Cell[TextData[{"Energy for ", Cell[BoxData[RowBox[{"\[Alpha]", "+", "1"}]]], "."}], "Text"],
    Cell[BoxData[RowBox[{"Integrate", "[", RowBox[{SuperscriptBox["x", "2"], ",", "x"}], "]"}]], "Input", CellLabel->"In[1]:="],
    Cell[BoxData[FractionBox[SuperscriptBox["x", "3"], "3"]], "Output", CellLabel->"Out[1]="],
    Cell[BoxData[GraphicsBox[{RGBColor[1, 0, 0], LineBox[{{0, 0}, {1, 1}, {2, 0}}], CircleBox[{1, 0.5}, 0.4]}, Axes->True]], "Output", CellLabel->"Out[2]="],
    Cell[BoxData[Graphics3DBox[{Blue, CuboidBox[{0, 0, 0}, {1, 1, 1}], SphereBox[{1, 1, 1}, 0.3]}]], "Output", CellLabel->"Out[3]="]
  }, Open]]
}]
`;
    const el = renderNotebookDocument(document, nb);
    expect(el.querySelector('.filens-nb-title')?.textContent).toBe('Harmonic Simulation');
    expect(el.querySelector('.filens-nb-text math')?.textContent).toContain('α');
    expect(el.querySelector('.filens-nb-code')?.textContent).toContain('Integrate[x^2,x]');
    expect(el.querySelector('.filens-nb-math mfrac msup')?.textContent).toBe('x3');
    const svgs = el.querySelectorAll('svg.filens-nb-graphics');
    expect(svgs.length).toBe(2);
    expect(svgs[0].querySelector('polyline')).not.toBeNull();
    expect(svgs[0].querySelector('ellipse')).not.toBeNull();
    expect(svgs[1].querySelectorAll('polyline').length).toBe(12); // 12 edges of Cuboid
  });
});

describe('ScientificPreviewDriver and routes', () => {
  it('routes tex/latex/ltx/nb to scientific while preserving sty/cls on text', () => {
    const routes = createTextPreviewRoutes();
    expect(SCIENTIFIC_FORMAT_ROUTES.flatMap(r => r.extensions)).toEqual(['tex', 'latex', 'ltx', 'nb', 'wl', 'wls']);
    const texRoute = routes.find(r => r.extensions.includes('tex'));
    const nbRoute = routes.find(r => r.extensions.includes('nb'));
    const styRoute = routes.find(r => r.extensions.includes('sty'));
    expect(texRoute?.driverId).toBe('scientific');
    expect(nbRoute?.driverId).toBe('scientific');
    expect(styRoute?.driverId).toBe('text');
  });

  it('loads LaTeX and toggles between Rendered and Source views', async () => {
    const container = document.createElement('div');
    const driver = createScientificPreviewDriver();
    expect(driver.supports('tex')).toBe(true);
    expect(driver.supports('nb')).toBe(true);
    expect(driver.supports('pdf')).toBe(false);

    const session = driver.createSession(container);
    let rendered = false;
    session.on('rendered', () => { rendered = true; });
    const bytes = new TextEncoder().encode(String.raw`\section{Hello} $x^2 + 1$`);
    await session.load(bytes, {
      descriptor: {
        source: bytes,
        name: 'demo.tex',
        extension: 'tex'
      }
    });
    expect(rendered).toBe(true);
    expect(container.querySelector('math msup')).not.toBeNull();

    const toggle = container.querySelector<HTMLButtonElement>('.filens-sci-toggle')!;
    toggle.click();
    expect(container.querySelector('pre.filens-sci-code')?.textContent).toContain('\\section{Hello}');
    session.destroy();
  });

  it('evaluates Wolfram/Mathics .wl scripts into real SVG simulation plots and exported SVGs', () => {
    const wl = `
zeta = 0.15;
Plot[{Exp[-zeta * t] * Cos[2 * Pi * t], Exp[-zeta * t]}, {t, 0, 2}, PlotLabel -> "Wave"]
Plot3D[Sin[x] * Cos[y], {x, -2, 2}, {y, -2, 2}, PlotLabel -> "Surface"]
Export["bar.svg", "<svg xmlns='http://www.w3.org/2000/svg' width='200' height='40'><rect x='0' y='0' width='120' height='20' fill='#086788'/></svg>", "Text"]
Print["Done: ", zeta]
`;
    const res = evaluateWolframScript(wl);
    expect(res.error).toBeUndefined();
    expect(res.figures.length).toBe(3);
    expect(res.prints).toEqual(['Done: 0.15']);

    const el = renderWolframScriptDocument(document, wl);
    expect(el.querySelectorAll('svg.filens-wl-svg').length).toBe(3);
    expect(el.querySelector('.filens-wl-output')?.textContent).toContain('Done: 0.15');
  });

  it('renders LaTeX xcolor/makebox/rlap/rule bar charts and tikzpicture SVG graphics', () => {
    const tex = String.raw`
\definecolor{baseline}{HTML}{6B778D}
\definecolor{warncol}{HTML}{C84B31}
\begin{tabular}{llr}
Fixed 32-bit & \makebox[13em][l]{\rlap{\textcolor{baseline!15}{\rule{13em}{0.85ex}}}\textcolor{warncol}{\rule{10em}{0.85ex}}} & 107\% \\
\end{tabular}
\begin{tikzpicture}
\draw[blue, thick] (0,0) -- (3,0) -- (3,2) -- cycle;
\draw[red] (1.5,1) circle (0.6);
\node at (1.5,2.3) {Triangle};
\end{tikzpicture}
`;
    const el = renderLatexDocument(document, tex);
    expect(el.textContent).not.toContain('6B778D');
    expect(el.textContent).not.toContain('HTML');
    const rules = el.querySelectorAll('span[style*="background-color: currentcolor"]');
    expect(rules.length).toBe(2);
    const tikz = el.querySelector('svg.filens-tikz-svg');
    expect(tikz).not.toBeNull();
    expect(tikz?.querySelector('polyline')).not.toBeNull();
    expect(tikz?.querySelector('circle')).not.toBeNull();
    expect(tikz?.querySelector('text')?.textContent).toBe('Triangle');
  });

  it('renders LaTeX picture environments to SVG and resolves forward cite/ref', () => {
    const tex = String.raw`
\definecolor{evidence}{HTML}{087E84}
\definecolor{baseline}{HTML}{6B778D}
See Figure~\ref{fig:surv} and~\cite{foo2026}.
\begin{figure}[t]
{\scriptsize\setlength{\unitlength}{0.52cm}
\begin{picture}(10,5)(-1,-1)
\put(0,0){\line(1,0){8}}
\put(0,0){\textcolor{evidence}{\linethickness{1.6pt}\line(0,1){4}}}
\textcolor{evidence}{\qbezier[60](0,0)(4,2)(8,4)}
\put(4,2){\textcolor{evidence}{\circle*{0.3}}}
\put(-0.8,2){\makebox(0,0)[c]{\rotatebox{90}{Y Axis}}}
\end{picture}}
\caption{Survival curve.}
\label{fig:surv}
\end{figure}
\begin{thebibliography}{1}
\bibitem{foo2026} Author. Title, 2026.
\end{thebibliography}
`;
    const el = renderLatexDocument(document, tex);
    expect(el.textContent).toContain('Figure\u00a01');
    expect(el.textContent).toContain('[1]');
    expect(el.textContent).not.toContain('0.52cm');
    const pic = el.querySelector('svg.filens-picture-svg');
    expect(pic).not.toBeNull();
    expect(pic?.querySelectorAll('line').length).toBeGreaterThanOrEqual(2);
    expect(pic?.querySelector('path[d^="M "]')).not.toBeNull();
    expect(pic?.querySelector('circle')).not.toBeNull();
    expect(pic?.querySelector('g[transform*="rotate(-90"]')).not.toBeNull();
  });

  it('expands zero-arg preamble macros in prose and tabular rows', () => {
    const tex = String.raw`
\newcommand{\FoldPct}{99.2}
\newcommand{\MyRows}{%
RowA & 10\% \\
RowB & 20\% \\
}
\begin{document}
Folding \FoldPct{}\% latency.
\begin{tabular}{lr}
Name & Val \\
\midrule
\MyRows
\end{tabular}
\end{document}
`;
    const el = renderLatexDocument(document, tex);
    expect(el.textContent).toContain('99.2%');
    const rows = el.querySelectorAll('table.filens-sci-table tr');
    expect(rows.length).toBe(3);
    expect(rows[1].textContent).toContain('RowA');
    expect(rows[2].textContent).toContain('RowB');
  });
});
