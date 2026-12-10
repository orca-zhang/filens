import { describe, expect, it, vi } from 'vitest';
import { renderTableCellContent, withTextMeasurementScope } from '../src/rendering';
import { renderTextFrame } from '../src/render/content';
import type { TableCell } from '../src/types';

vi.mock('@filens/pptx', () => { throw new Error('Table rendering imported the slide renderer.'); });
vi.mock('utif', () => { throw new Error('Table rendering imported the TIFF decoder.'); });

describe('shared table cell content', () => {
  it('continues numbered bullets when a text block starts at a saved ordinal', () => {
    const frame = renderTextFrame({
      paragraphs: [
        { bullet: { autoType: 'romanUcPeriod', startAt: 2, listId: 'pages-list' }, runs: [{ text: 'Second' }] },
        { bullet: { autoType: 'romanUcPeriod', startAt: 3, listId: 'pages-list' }, runs: [{ text: 'Third' }] }
      ],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    expect([...frame.querySelectorAll('.pptxv-run--bullet')].map(element => element.textContent)).toEqual(['II.', 'III.']);
  });

  it('renders Pages East Asian automatic list labels', () => {
    const labels = renderTextFrame({
      paragraphs: [
        { bullet: { autoType: 'cjkPeriod', startAt: 1, listId: 'cjk' }, runs: [{ text: 'Chinese' }] },
        { bullet: { autoType: 'cjkParenBoth', startAt: 2, listId: 'cjk' }, runs: [{ text: 'Chinese' }] },
        { bullet: { autoType: 'hiraganaPeriod', startAt: 1, listId: 'hiragana' }, runs: [{ text: 'Hiragana' }] },
        { bullet: { autoType: 'katakanaPeriod', startAt: 1, listId: 'katakana' }, runs: [{ text: 'Katakana' }] },
        { bullet: { autoType: 'irohaHiraganaPeriod', startAt: 1, listId: 'iroha' }, runs: [{ text: 'Iroha' }] }
      ],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    expect([...labels.querySelectorAll('.pptxv-run--bullet')].map(element => element.textContent))
      .toEqual(['一.', '(二)', 'あ.', 'ア.', 'い.']);
  });

  it('renders shared text shadows from run styles', () => {
    const frame = renderTextFrame({
      paragraphs: [{ runs: [{ text: 'Shadowed', shadow: {
        color: '#000000', alpha: 0.4, blur: 2, distance: 4, angle: 30, offsetX: 3.464, offsetY: 2
      } }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    expect(frame.querySelector<HTMLElement>('.pptxv-run')!.style.textShadow).toContain('3.464px 2px 2px');
  });

  it('renders shared text outlines from run styles', () => {
    const frame = renderTextFrame({
      paragraphs: [{ runs: [{ text: 'Outlined', outlineColor: '#ff0000', outlineAlpha: 0.75, outlineWidth: 0.36 }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    expect(frame.querySelector<HTMLElement>('.pptxv-run')!.style.getPropertyValue('-webkit-text-stroke'))
      .toContain('0.36px');
  });

  it('renders shared underline color and thickness from run styles', () => {
    const frame = renderTextFrame({
      paragraphs: [{ runs: [{ text: 'Underlined', underline: true, underlineColor: '#0080ff', underlineAlpha: 0.6, underlineWidth: 0.48 }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    const run = frame.querySelector<HTMLElement>('.pptxv-run')!;
    expect(run.style.textDecoration).toContain('underline');
    expect(run.style.textDecorationColor).toBe('rgba(0, 128, 255, 0.6)');
    expect(run.style.textDecorationThickness).toBe('0.48px');
  });

  it('renders shared strikethrough color and thickness from run styles', () => {
    const frame = renderTextFrame({
      paragraphs: [{ runs: [{ text: 'Struck', strike: true, strikeColor: '#ff0000', strikeAlpha: 0.5, strikeWidth: 0.42 }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    const run = frame.querySelector<HTMLElement>('.pptxv-run')!;
    expect(run.style.textDecoration).toContain('line-through');
    expect(run.style.textDecorationColor).toBe('rgba(255, 0, 0, 0.5)');
    expect(run.style.textDecorationThickness).toBe('0.42px');
  });

  it('keeps underline paint when a run also carries a differently colored strike', () => {
    const frame = renderTextFrame({
      paragraphs: [{ runs: [{ text: 'Decorated', underline: true, underlineColor: '#0080ff', underlineWidth: 0.48,
        strike: true, strikeColor: '#ff0000', strikeWidth: 0.42 }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    const run = frame.querySelector<HTMLElement>('.pptxv-run')!;
    expect(run.style.textDecorationColor).toBe('#0080ff');
    expect(run.style.textDecorationThickness).toBe('0.48px');
  });

  it('renders character emphasis marks from shared text runs', () => {
    const frame = renderTextFrame({
      paragraphs: [{ runs: [{ text: 'Marked', emphasisMark: 'dot' }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    const run = frame.querySelector<HTMLElement>('.pptxv-run')!;
    expect(run.style.textEmphasisStyle).toBe('dot');
    expect(run.style.textEmphasisPosition).toBe('over right');
  });

  it('renders kerning and ligature settings from shared text runs', () => {
    const frame = renderTextFrame({
      paragraphs: [{ runs: [{ text: 'Typography', fontKerning: 'none', fontVariantLigatures: 'common-ligatures discretionary-ligatures' }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top', wrap: 'none'
    }, '#000000');
    const run = frame.querySelector<HTMLElement>('.pptxv-run')!;
    expect(run.style.getPropertyValue('font-kerning')).toBe('none');
    expect(run.style.getPropertyValue('font-variant-ligatures')).toBe('common-ligatures discretionary-ligatures');
  });

  it('counts and scales saved right padding when an unwrapped shape fits its text', () => {
    const frame = renderTextFrame({
      paragraphs: [{ marginRight: 40, runs: [{ text: 'A', fontSize: 10 }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      verticalAlign: 'top', wrap: 'none', autofit: { type: 'shape' }
    }, '#000000', { availableWidth: 25 });
    const inset = Number.parseFloat(frame.querySelector<HTMLElement>('.pptxv-paragraph')!.style.paddingRight);
    expect(inset).toBeGreaterThan(0);
    expect(inset).toBeLessThan(25);
  });

  it('counts explicit line breaks when sizing an unwrapped autofit frame', () => {
    const frame = renderTextFrame({
      paragraphs: [{ runs: [{ text: 'First\nSecond\nThird', fontSize: 20 }] }],
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      verticalAlign: 'top', wrap: 'none', autofit: { type: 'shape' }
    }, '#000000', { availableWidth: 200, availableHeight: 40 });
    const run = frame.querySelector<HTMLElement>('.pptxv-run')!;
    expect(Number.parseFloat(run.style.fontSize)).toBeCloseTo(13.333, 2);
  });

  it('shares font probes across cells and refreshes them for the next render batch', () => {
    const originalCreateElement = document.createElement.bind(document), targetFont = 'Table Dynamic Light';
    let available = false, canvases = 0;
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() !== 'canvas') return originalCreateElement(tagName);
      canvases++;
      const context = { font: '', measureText() {
        return { width: 100 + Number(available && this.font.includes(targetFont)) * 12 };
      } };
      return { getContext: () => context } as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);
    const source: TableCell = { row: 0, column: 0, rowSpan: 1, colSpan: 1, isMergedContinuation: false, fill: { type: 'none' },
      textFrame: { padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top',
        paragraphs: [{ runs: [{ text: 'Shared typography', fontFamily: targetFont, fontSize: 14 }] }] } };
    const render = () => withTextMeasurementScope(() => Array.from({ length: 20 }, () => {
      const td = document.createElement('td'); renderTableCellContent(td, source, { getUrl: () => '' });
      return td.querySelector<HTMLElement>('.pptxv-run')!.style.fontWeight;
    }));
    try {
      expect(render()).toEqual(Array(20).fill('310')); expect(canvases).toBe(1);
      available = true;
      expect(render()).toEqual(Array(20).fill('')); expect(canvases).toBe(2);
    } finally { spy.mockRestore(); }
  });

  it.each(['javascript:alert(1)', ' \tJaVa\nScRiPt:alert(1)', 'vbscript:msgbox(1)', 'data:text/html,<script>alert(1)</script>'])(
    'disables executable source hyperlinks: %s', href => {
      const source: TableCell = { row: 0, column: 0, rowSpan: 1, colSpan: 1, isMergedContinuation: false, fill: { type: 'none' },
        textFrame: { padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAlign: 'top',
          paragraphs: [{ runs: [{ text: 'Source link', href }] }] } };
      const target = document.createElement('td'); renderTableCellContent(target, source, { getUrl: () => '' });
      const link = target.querySelector('a')!;
      expect(link.textContent).toBe('Source link'); expect(link.hasAttribute('href')).toBe(false);
      expect(link.getAttribute('aria-disabled')).toBe('true');
      expect(source.textFrame.paragraphs[0].runs[0].href).toBe(href);
    }
  );
});
