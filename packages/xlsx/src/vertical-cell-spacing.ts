import { cellTextFont } from './cell-text-metrics';
import { centerLoneVerticalWords, loneVerticalWords } from './vertical-word-alignment';
import { XLSX_MAX_ROW_HEIGHT } from './xlsx-row-heights';

interface VerticalLayout {
  width: number;
  left: number;
  padding: number;
  compact: boolean;
  centerSingle: boolean;
  natural?: HTMLTableCellElement;
  extraHeight?: number;
  inlineRotation?: number;
  height?: number;
  fragment?: { top: number; height: number };
}

const measureGap = 4;

interface LinePart {
  start: number;
  end: number;
  top: number;
  bottom: number;
}

function characterRect(range: Range, node: Text, offset: number): DOMRect {
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  return range.getBoundingClientRect();
}

function measureLineParts(text: HTMLElement, range: Range): Map<Text, LinePart[]> {
  const origin = text.getBoundingClientRect().top;
  const walker = text.ownerDocument.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  const runs = new Map<Text, LinePart[]>();
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.length) continue;
    const parts: LinePart[] = [];
    const last = characterRect(range, node, node.length - 1);
    for (let start = 0; start < node.length;) {
      const first = characterRect(range, node, start);
      let end = node.length;
      if (last.top > first.top) {
        let low = start + 1;
        while (low < end) {
          const middle = Math.floor((low + end) / 2);
          if (characterRect(range, node, middle).top <= first.top) low = middle + 1;
          else end = middle;
        }
      }
      parts.push({ start, end, top: first.top - origin, bottom: first.bottom - origin });
      start = end;
    }
    runs.set(node, parts);
  }
  return runs;
}

function positionFragment(text: HTMLElement, range: Range, layout: VerticalLayout,
  runs: Map<Text, LinePart[]>, naturalHeight: number, gaps: number): void {
  const fragment = layout.fragment!;
  const spare = Math.max(0, layout.height! - 2 * layout.padding - naturalHeight);
  const start = layout.padding - fragment.top + (gaps <= 0 && layout.centerSingle ? spare / 2 : 0);
  const gap = gaps > 0 ? spare / gaps : 0;
  const origin = text.getBoundingClientRect().top;
  const document = text.ownerDocument;
  const replacements = new Map<Text, DocumentFragment>();
  for (const [node, parts] of runs) {
    const contents = document.createDocumentFragment();
    for (const part of parts) {
      // Extra leading moves a glyph by half the increment plus one increment per preceding line.
      const shift = characterRect(range, node, part.start).top - origin - part.top;
      const line = Math.max(0, Math.min(gaps, Math.round(shift / measureGap - .5)));
      const offset = start + line * gap;
      const visible = offset + part.bottom > 0 && offset + part.top < fragment.height;
      const last = contents.lastElementChild as HTMLSpanElement | null;
      if (!visible && last?.style.opacity === '0') {
        last.append(node.data.slice(part.start, part.end));
        continue;
      }
      const span = document.createElement('span');
      span.textContent = node.data.slice(part.start, part.end);
      if (visible) {
        span.style.position = 'relative';
        span.style.top = `${offset}px`;
      } else {
        span.style.opacity = '0';
        span.style.pointerEvents = 'none';
      }
      contents.append(span);
    }
    replacements.set(node, contents);
  }
  for (const [node, contents] of replacements) node.replaceWith(contents);
}

function setVerticalWriting(text: HTMLDivElement, cell: HTMLTableCellElement, layout: VerticalLayout): void {
  const rotation = layout.inlineRotation;
  const align = cell.style.textAlign;
  const left = align === 'right' ? 100 : align === 'center' ? 50 : 0;
  if (rotation === 255) {
    text.style.writingMode = 'vertical-lr';
    text.style.textOrientation = 'upright';
  }
  text.style.inlineSize = layout.height === undefined ? 'max-content' : `${Math.max(1, layout.height - 2 * layout.padding)}px`;
  text.style.maxInlineSize = layout.height === undefined ? `${XLSX_MAX_ROW_HEIGHT - 2 * layout.padding}px` : '';
  text.style.textAlign = 'justify';
  text.style.textAlignLast = layout.centerSingle || cell.style.textAlignLast === 'justify' ? 'justify' : 'start';
  text.style.setProperty('text-justify', 'inter-word');
  if (layout.centerSingle && !/\S[ \t]+\S/.test(text.textContent ?? '')) {
    text.style.textAlign = 'center';
    text.style.textAlignLast = '';
  }
  text.style.position = 'absolute';
  text.style.top = '0';
  text.style.left = `${left}%`;
  text.style.transformOrigin = '0 0';
  // The translation uses the live block size, so wrapping can change the cross-axis position.
  text.style.transform = rotation === 255 ? `translateX(${-left}%)`
    : rotation === 90 ? `rotate(90deg) translateY(${left - 100}%)` : `rotate(-90deg) translate(-100%, ${-left}%)`;
}

export function createVerticalCellSpacing(document: Document) {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;contain:strict';
  const cells: { frame: HTMLDivElement; text: HTMLDivElement; flow?: HTMLDivElement; layout: VerticalLayout }[] = [];

  return {
    add(cell: HTMLTableCellElement, parent: HTMLElement, layout: VerticalLayout) {
      if (!parent.hasChildNodes()) return;
      const frame = document.createElement('div'), text = document.createElement('div');
      frame.className = 'xlsxv-vertical-frame';
      frame.style.left = `${layout.left}px`;
      frame.style.width = `${Math.max(1, layout.width)}px`;
      frame.style.insetBlock = `${layout.fragment ? 0 : layout.padding}px`;
      text.className = 'xlsxv-vertical-lines';
      if (cell.dir) text.dir = cell.dir;
      if (cell.classList.contains('xlsxv-number-tabular')) text.classList.add('xlsxv-number-tabular');
      if (!layout.inlineRotation) text.style.width = frame.style.width;
      text.style.font = cellTextFont(cell.style, parseFloat(cell.style.fontSize) || 12);
      // Set the line-height through the shared rule so the probe and the live inline runs use the same leading.
      text.style.lineHeight = '';
      text.style.setProperty('--xlsxv-vertical-line-height', layout.compact ? '1.15' : '1.3');
      text.style.textAlign = parent.style.textAlign || cell.style.textAlign;
      text.style.textAlignLast = cell.style.textAlignLast;
      text.style.setProperty('text-justify', cell.style.getPropertyValue('text-justify'));
      text.append(...parent.childNodes);
      if (layout.inlineRotation) setVerticalWriting(text, cell, layout);
      parent.append(frame);
      probe.append(text);
      let flow: HTMLDivElement | undefined;
      if (layout.natural) {
        flow = document.createElement('div');
        flow.className = 'xlsxv-auto-row-clip';
        flow.setAttribute('aria-hidden', 'true');
        if (layout.extraHeight) flow.style.setProperty('--xlsxv-row-padding-height', '0px');
        layout.natural.append(flow);
      }
      cells.push({ frame, text, flow, layout });
    },

    finish() {
      if (!cells.length) return;
      document.body.append(probe);
      try {
        const view = document.defaultView;
        const length = (text: HTMLDivElement, axis: 'width' | 'height') =>
          (view && parseFloat(view.getComputedStyle(text)[axis])) || (axis === 'width' ? text.offsetWidth : text.offsetHeight);
        const natural = cells.map(({ text, layout }) => length(text, layout.inlineRotation && layout.inlineRotation !== 255 ? 'width' : 'height'));
        const loneWords = cells.map(({ text, layout }) => {
          if (!layout.inlineRotation || !layout.centerSingle || text.style.textAlign !== 'justify') return;
          const rtl = text.dir === 'rtl' && layout.inlineRotation !== 255;
          return loneVerticalWords(text, (layout.inlineRotation === -90) !== rtl);
        });
        // Measure an isolated leading change to count visual wraps without splitting text or styled runs.
        const range = document.createRange();
        const lineParts = cells.map(({ text, layout }) => layout.fragment && typeof range.getBoundingClientRect === 'function'
          ? measureLineParts(text, range) : undefined);
        probe.style.setProperty('--xlsxv-vertical-gap', `${measureGap}px`);
        const lineCounts = cells.map(({ text, layout }, index) => layout.inlineRotation ? 0
          : Math.round((length(text, 'height') - natural[index]) / measureGap));
        for (const [index, { frame, text, flow, layout }] of cells.entries()) {
          const base = natural[index], gaps = lineCounts[index] - 1;
          if (flow) flow.style.height = `${base + (layout.extraHeight ?? 0)}px`;
          if (layout.inlineRotation) {
            text.style.inlineSize = '100cqh';
            text.style.maxInlineSize = '';
            if (loneWords[index]?.length) centerLoneVerticalWords(loneWords[index]!);
          } else if (lineParts[index]) {
            positionFragment(text, range, layout, lineParts[index]!, base, gaps);
          } else if (gaps > 0) {
            text.style.setProperty('--xlsxv-vertical-gap', `max(0px, calc((100cqh - ${base}px) / ${gaps}))`);
            text.style.marginTop = 'calc(-0.5 * var(--xlsxv-vertical-gap))';
          } else if (layout.centerSingle) text.style.marginTop = `max(0px, calc((100cqh - ${base}px) / 2))`;
          frame.append(text);
        }
      } finally { probe.remove(); }
    }
  };
}
