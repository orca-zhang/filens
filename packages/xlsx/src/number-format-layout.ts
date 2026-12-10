import { cellTextContext, cellTextFont } from './cell-text-metrics';
import { fitGeneralNumber, type FormattedCellValue } from './number-formats';

export function createNumberLayout(document: Document) {
  const measure = cellTextContext(document);
  const spacers = new Map<string, HTMLSpanElement>();
  let brush: CanvasRenderingContext2D | null | undefined;
  return (cell: HTMLTableCellElement, { text, spacing }: FormattedCellValue, singleLine: boolean,
    appendText = (target: HTMLElement, part: string) => target.append(part)) => {
    if (!spacing?.length) { appendText(cell, text); return; }
    const fill = singleLine && !/[\r\n]/.test(text) && spacing.some(item => item.kind === 'fill');
    const target = fill ? document.createElement('span') : cell;
    if (fill) {
      target.className = 'xlsxv-number-layout';
      cell.append(target);
    }

    const fontSize = Number.parseFloat(cell.style.fontSize) || 12;
    const font = cellTextFont(cell.style, fontSize);
    const color = cell.style.color || '#172033';
    let start = 0;
    for (const item of spacing) {
      if (item.kind === 'fill' && !fill) continue;
      if (item.offset > start) appendText(target, text.slice(start, item.offset));
      const pad = item.kind === 'pad';
      const key = JSON.stringify([font, pad ? '' : color, item.glyph]);
      let spacer = spacers.get(key);
      if (!spacer) {
        spacer = document.createElement('span');
        spacer.setAttribute('aria-hidden', 'true');
        if (pad) {
          spacer.className = 'xlsxv-number-pad';
          spacer.textContent = ' ';
          if (item.glyph === '0') spacer.style.width = '1ch';
          else if (measure) {
            measure.font = font;
            spacer.style.width = `${measure.measureText(item.glyph).width}px`;
          }
        } else {
          spacer.className = 'xlsxv-number-fill';
          if (measure && item.glyph.trim()) {
            if (brush === undefined) brush = cellTextContext(document);
            measure.font = font;
            const tile = brush && drawGlyph(brush, measure.measureText(item.glyph), item.glyph, font, color, fontSize);
            if (tile) {
              spacer.style.setProperty('--xlsxv-glyph-image', `url(${tile.image})`);
              spacer.style.setProperty('--xlsxv-glyph-width', `${tile.width}px`);
              spacer.style.setProperty('--xlsxv-glyph-height', `${tile.height}px`);
            }
          }
        }
        if (spacers.size >= 128) spacers.delete(spacers.keys().next().value!);
        spacers.set(key, spacer);
      }
      target.append(spacer.cloneNode(true));
      start = item.offset + (pad ? 1 : 0);
    }
    if (start < text.length) appendText(target, text.slice(start));
  };
}

function drawGlyph(brush: CanvasRenderingContext2D, metrics: TextMetrics, glyph: string, font: string, color: string, fontSize: number) {
  const width = metrics.width;
  if (!Number.isFinite(width) || width <= 0) return undefined;
  const ascent = metrics.fontBoundingBoxAscent ?? fontSize, descent = metrics.fontBoundingBoxDescent ?? fontSize / 4;
  const height = Math.max(ascent + descent, 1);
  const { canvas } = brush;
  // A constant-size tile also covers merged cells with millions of pixels of source width.
  canvas.width = Math.ceil(width * 2);
  canvas.height = Math.ceil(height * 2);
  brush.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  brush.font = font;
  brush.fillStyle = color;
  brush.fillText(glyph, 0, ascent);
  try { return { image: canvas.toDataURL(), width, height }; }
  catch { return undefined; }
}

const decimalDigits = /\p{Nd}/gu;
const maxCachedWidths = 4096;
const maxCachedFonts = 64;
const maxCachedFits = 512;

export function createNumberWidthMeasurer(document: Document) {
  let context: CanvasRenderingContext2D | null | undefined;
  const textWidths = new Map<string, number>();
  const digitAdjustments = new Map<string, Map<string, number>>();
  const generalDigits = new Map<string, number>(), generalFits = new Map<string, string>();
  let currentFont: string | undefined, currentDirection: CanvasDirection | undefined, currentTabular: boolean | undefined;
  function measureWidth(text: string, font: string, direction: CanvasDirection, format?: FormattedCellValue): number | undefined {
    if (context === undefined) context = cellTextContext(document);
    if (!context) return;
    const canvas = context;
    const spacing = format?.spacing, tabular = Boolean(format?.alignRight);
    let key = '';
    if (text.length <= 256 && (spacing?.length ?? 0) <= 16) {
      key = spacing?.length ? JSON.stringify([font, direction, tabular, text, spacing])
        : `${font}\0${direction}${Number(tabular)}${text}`;
    }
    let measured = key ? textWidths.get(key) : undefined;
    if (measured === undefined) {
      if (font !== currentFont) context.font = currentFont = font;
      if (direction !== currentDirection) context.direction = currentDirection = direction;
      if (tabular !== currentTabular) {
        currentTabular = tabular;
        if ('fontKerning' in context) context.fontKerning = tabular ? 'none' : 'auto';
      }
      let adjustments: Map<string, number> | undefined;
      if (tabular) {
        adjustments = digitAdjustments.get(font);
        if (!adjustments) {
          if (digitAdjustments.size >= maxCachedFonts) digitAdjustments.delete(digitAdjustments.keys().next().value!);
          digitAdjustments.set(font, adjustments = new Map());
        }
        const glyphs = new Set(text.match(decimalDigits));
        if (!adjustments.size) for (const digit of '0123456789') glyphs.add(digit);
        for (const glyph of adjustments.keys()) glyphs.delete(glyph);
        if (glyphs.size) measureTabularDigits(document, context, font, glyphs, adjustments);
      }
      if (!adjustments && !spacing?.length) measured = text ? canvas.measureText(text).width : 0;
      else {
        const measure = (part: string) => {
          if (!part) return 0;
          let width = canvas.measureText(part).width;
          if (adjustments) for (const glyph of part.match(decimalDigits) ?? []) width += adjustments.get(glyph) ?? 0;
          return width;
        };
        measured = 0;
        let start = 0;
        for (const space of spacing ?? []) {
          if (space.kind === 'fill') continue;
          const pad = space.glyph === '0' ? measure('0') : context.measureText(space.glyph).width;
          measured += measure(text.slice(start, space.offset)) + pad;
          start = space.offset + 1;
        }
        measured += measure(text.slice(start));
      }
      if (key && key.length <= 512) {
        if (textWidths.size >= maxCachedWidths) textWidths.clear();
        textWidths.set(key, measured);
      }
    }
    return measured;
  }

  return {
    measure(cell: HTMLTableCellElement, text: string, format?: FormattedCellValue) {
      const style = cell.style;
      const direction = cell.dir === 'rtl' ? 'rtl' : 'ltr';
      const size = Number.parseFloat(style.fontSize) || 12;
      const richWidth = measureRichRuns(cell, style, size, direction);
      return richWidth ?? measureWidth(text, cellTextFont(style, size), direction, format);
    },
    fitGeneral(cell: HTMLTableCellElement, raw: string, text: string, width: number, numeralDigits: string) {
      const style = cell.style, direction = cell.dir === 'rtl' ? 'rtl' : 'ltr';
      const font = cellTextFont(style, Number.parseFloat(style.fontSize) || 12);
      const measured = measureWidth(text, font, direction);
      if (measured === undefined || measured <= width) return text;
      const metric = `${font}\0${direction}\0${numeralDigits}`;
      const key = text.length + raw.length <= 256 ? `${metric}\0${width}\0${raw}\0${text}\0${globalThis.navigator?.language}` : '';
      const cached = key ? generalFits.get(key) : undefined;
      if (cached !== undefined) return cached;
      const measure = (candidate: string) => candidate === text ? measured : measureWidth(candidate, font, direction)!;
      let digitWidth = generalDigits.get(metric);
      if (digitWidth === undefined) {
        digitWidth = Math.min(...Array.from(numeralDigits || '0123456789', measure)) || 1;
        if (generalDigits.size < maxCachedFonts) generalDigits.set(metric, digitWidth);
      }
      const fitted = fitGeneralNumber(raw, text, width, digitWidth, measure, numeralDigits);
      if (key && key.length <= 512) {
        if (generalFits.size >= maxCachedFits) generalFits.delete(generalFits.keys().next().value!);
        generalFits.set(key, fitted);
      }
      return fitted;
    },
    reset() {
      context = undefined;
      currentFont = currentDirection = currentTabular = undefined;
      textWidths.clear();
      digitAdjustments.clear();
      generalDigits.clear();
      generalFits.clear();
    }
  };

  function measureRichRuns(cell: HTMLTableCellElement, base: CSSStyleDeclaration,
    size: number, direction: CanvasDirection): number | undefined {
    const wrapper = cell.firstElementChild;
    if (!wrapper || wrapper.tagName !== 'SPAN' || wrapper.className || !wrapper.children.length) return;
    let measured = 0;
    for (const child of wrapper.children) {
      const width = measureRichElement(child, base, size, direction);
      if (width === undefined) return;
      measured += width;
    }
    return measured;
  }

  function measureRichElement(element: Element, base: CSSStyleDeclaration, inheritedSize: number,
    direction: CanvasDirection): number | undefined {
    if (!(element instanceof HTMLElement)) return;
    const style = element.style;
    const isAnnotation = element.tagName === 'RT';
    const size = Number.parseFloat(style.fontSize) || (isAnnotation ? inheritedSize * .55 : inheritedSize);
    if (element.tagName === 'RUBY') {
      let body = 0, annotation = 0;
      for (const child of element.children) {
        const width = measureRichElement(child, base, size, direction);
        if (width === undefined) return;
        if (child.tagName === 'RT') annotation = Math.max(annotation, width);
        else body += width;
      }
      return Math.max(body, annotation);
    }
    if (element.children.length) {
      let width = 0;
      for (const child of element.children) {
        const childWidth = measureRichElement(child, base, size, direction);
        if (childWidth === undefined) return;
        width += childWidth;
      }
      return width;
    }
    return measureWidth(element.textContent ?? '', cellTextFont(base, size, style), direction);
  }
}

function measureTabularDigits(document: Document, context: CanvasRenderingContext2D, font: string,
  glyphs: ReadonlySet<string>, adjustments: Map<string, number>): void {
  const probe = document.createElement('span');
  // Canvas cannot select tabular figures. Shape the digits in the DOM once per font.
  probe.style.cssText = 'all:initial;position:fixed;top:0;left:0;visibility:hidden;white-space:pre;pointer-events:none';
  probe.style.font = font;
  probe.style.fontVariantNumeric = 'tabular-nums';
  probe.style.fontKerning = 'none';
  probe.setAttribute('aria-hidden', 'true');
  const samples = Array.from(glyphs, glyph => {
    const digit = document.createElement('span');
    digit.style.cssText = 'display:inline-block;padding:0;border:0';
    digit.textContent = glyph.repeat(16);
    probe.append(digit);
    return { glyph, digit };
  });
  (document.body ?? document.documentElement).append(probe);
  try {
    for (const { glyph, digit } of samples) {
      const width = Number.parseFloat(document.defaultView?.getComputedStyle(digit).width ?? '');
      const difference = width / 16 - context.measureText(glyph).width;
      adjustments.set(glyph, Number.isFinite(difference) && Math.abs(difference) >= 1 / 64 ? difference : 0);
    }
  } finally {
    probe.remove();
  }
}
