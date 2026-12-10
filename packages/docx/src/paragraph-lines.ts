/// <reference lib="es2022.intl" />
import { paragraphText, type DocxElement } from './pagination';

export type FootnoteSpace = (ids: string[]) => number;

export function textGeometry(paragraph: HTMLElement) {
  const document = paragraph.ownerDocument;
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as HTMLElement;
        if (Array.from(element.classList).some(name =>
          name.endsWith('-comment-ref') || name.endsWith('-comment-popover'))) {
          return NodeFilter.FILTER_REJECT;
        }
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const positions: { node: Node; start: number; end: number }[] = [];
  const footnotes: { id: string; end: number }[] = [];
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const sup = node.nodeName === 'SUP' ? (node as HTMLElement).dataset : undefined;
    const id = sup?.docxFootnote;
    const parent = node.parentElement;
    const value = node.nodeType === Node.TEXT_NODE
      ? parent?.nodeName === 'SUP' && (parent.hasAttribute('data-docx-footnote') || parent.hasAttribute('data-docx-endnote'))
        ? '' : parent?.localName === 'mo' && parent.namespaceURI === 'http://www.w3.org/1998/Math/MathML'
          ? '' : node.nodeValue
      : node.nodeName === 'BR' ? '\n' : id !== undefined || sup?.docxEndnote !== undefined ? '\uFFFC' : '';
    if (!value) continue;
    positions.push({ node, start: text.length, end: text.length + value.length });
    text += value;
    if (id !== undefined) footnotes.push({ id, end: text.length });
  }
  if (!text.length) return undefined;
  const range = document.createRange();
  const position = (offset: number) => {
    let low = 0, high = positions.length - 1;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (positions[middle].end < offset) low = middle + 1;
      else high = middle;
    }
    return positions[low];
  };
  const fittingOffset = (fits: (offset: number) => boolean, start = 0, previousSpan?: number) => {
    // Keep each probe near the current page even for a very long paragraph.
    let low = start, high = text.length;
    const guess = Math.min(start + (previousSpan ?? 0), high);
    if (guess > start) {
      if (fits(guess)) low = guess;
      else {
        high = guess - 1;
        for (let step = 1; guess - step > start; step *= 2) {
          const offset = guess - step;
          if (fits(offset)) { low = offset; break; }
          high = offset - 1;
        }
      }
    }
    if (high === text.length && low < high) {
      const base = low;
      high = Math.min(base + (base === start ? 64 : 1), high);
      while (high < text.length) {
        if (!fits(high)) { high--; break; }
        low = high;
        high = Math.min(base + 2 * (high - base), text.length);
      }
    }
    while (low < high) {
      const offset = (low + high + 1) >>> 1;
      if (fits(offset)) low = offset;
      else high = offset - 1;
    }
    return low;
  };
  const fits = (bottom: number, start: number, reserve?: (end: number) => number) => {
    if (start) {
      const part = position(start);
      if (part.node.nodeType === Node.TEXT_NODE) range.setStart(part.node, start - part.start);
      else range.setStartAfter(part.node);
    } else range.setStart(paragraph, 0);
    return (offset: number) => {
      const part = position(offset);
      if (part.node.nodeType === Node.TEXT_NODE) range.setEnd(part.node, offset - part.start);
      else range.setEndAfter(part.node);
      return range.getBoundingClientRect().bottom + (reserve?.(offset) ?? 0) <= bottom + 0.5;
    };
  };
  const fit = (bottom: number, start = 0, reserve?: (end: number) => number, previousSpan?: number) =>
    fittingOffset(fits(bottom, start, reserve), start, previousSpan);
  const box = (offset: number) => {
    offset = Math.min(offset, text.length - 1);
    const part = position(offset + 1);
    if (part.node.nodeType === Node.TEXT_NODE) {
      range.setStart(part.node, offset - part.start);
      range.setEnd(part.node, offset + 1 - part.start);
    } else range.selectNode(part.node);
    return range.getBoundingClientRect();
  };
  const selectPrefix = (offset: number) => {
    range.setStart(paragraph, 0);
    const part = position(offset);
    if (part.node.nodeType === Node.TEXT_NODE) range.setEnd(part.node, offset - part.start);
    else range.setEndAfter(part.node);
  };
  range.selectNodeContents(paragraph);
  let segments: Intl.Segments | undefined;
  return { text, fit, fits, fittingOffset, box, footnotes, bounds: range.getBoundingClientRect(),
    grapheme(offset: number) {
      segments ??= typeof Intl.Segmenter === 'function' ? new Intl.Segmenter().segment(text) : undefined;
      return segments?.containing(offset)?.index ?? (/[\uDC00-\uDFFF]/.test(text[offset]) ? offset - 1 : offset);
    },
    discardPrefix(offset: number) { selectPrefix(offset); range.deleteContents(); },
    takePrefix(offset: number, trimBreak = false) {
      selectPrefix(offset);
      const prefix = range.extractContents();
      if (trimBreak) {
        const last = position(offset).node;
        if (last.nodeName === 'BR') last.parentNode?.removeChild(last);
      }
      return prefix;
    },
    isBreak: (offset: number) => offset < text.length && position(offset + 1).node.nodeName === 'BR' };
}

export function* measureParagraphLines(node: HTMLElement, source: DocxElement | undefined, top: number, bottom: number,
  limit: number, height: number, hasPrevious: boolean, widowControl: boolean,
  single?: { offset: number; notes?: FootnoteSpace; extract?: boolean }, body?: { shift: number; resume: () => void }, includeDeleted = true) {
  const geometry = textGeometry(node);
  if (!geometry || (source && !single?.offset && paragraphText(source.children ?? [], includeDeleted) !== geometry.text)) return undefined;
  const notes = single?.notes;
  const box = node.getBoundingClientRect();
  const padding = Math.max(0, box.bottom - geometry.bounds.bottom);
  const localTop = (rect: DOMRect) => rect.top - (body?.shift ?? 0);
  const paragraphTop = localTop(box), firstLineTop = localTop(geometry.box(0));
  const length = geometry.text.length;
  const reserve = notes && ((end: number) => {
    const ids: string[] = [];
    for (const note of geometry.footnotes) {
      if (note.end > end) break;
      ids.push(note.id);
    }
    return notes(ids);
  });
  const boundary = (bottom: number, start: number, measureNotes?: (end: number) => number, previousSpan?: number) => {
    const offset = geometry.fit(bottom + (body?.shift ?? 0), start, measureNotes, previousSpan);
    return offset + Number(geometry.isBreak(offset));
  };
  const lastLineLimit = (end: number, start: number) => {
    const last = Math.max(start, end - (geometry.isBreak(end - 1) ? 2 : 1));
    return geometry.box(last).top - 1;
  };
  const lastLineStart = (end: number, start: number) => boundary(lastLineLimit(end, start) - (body?.shift ?? 0), start);
  let before = false, start = 0, finalLine: number | undefined;
  const cuts: number[] = [];
  while (bottom > limit + 0.5) {
    let fit = boundary(limit - padding, start, reserve, cuts.length ? start - (cuts.at(-2) ?? 0) : undefined);
    if (fit >= length) break;
    // Reservation can stop at a reference even when its surrounding line fits.
    if (reserve && fit > start && !geometry.isBreak(fit - 1)
      && geometry.box(fit - 1).bottom > geometry.box(fit).top + 0.5) fit = lastLineStart(fit + 1, start);
    if (widowControl && fit > start) {
      // A single cut only needs to know whether any line fits beyond it before the final line.
      const widow = single
        ? !geometry.fits(lastLineLimit(length, start), start)(fit + Number(!geometry.isBreak(fit)))
        : fit >= (finalLine ??= lastLineStart(length, start));
      const canMove = hasPrevious && !before && !cuts.length;
      if (widow || canMove) {
        const earlier = lastLineStart(fit, start);
        if (widow && earlier > start && lastLineStart(earlier, start) > start) fit = earlier;
        // Try a fresh page when moving a line would leave one behind.
        else if ((earlier <= start || widow) && canMove) fit = start;
      }
    }
    fit = geometry.grapheme(fit);
    if (single) {
      if (!fit) return undefined;
      const prefix = single.extract ? geometry.takePrefix(fit) : geometry.discardPrefix(fit);
      return { cuts: [single.offset + fit], before, limit, prefix };
    }
    if (fit <= start) {
      if (!hasPrevious || before || cuts.length) return undefined;
      before = true;
      limit = top + height;
      continue;
    }
    const nextLimit = paragraphTop + localTop(geometry.box(fit)) - firstLineTop + height;
    if (nextLimit <= limit + 0.5) return undefined;
    cuts.push(fit);
    start = fit;
    limit = nextLimit;
    yield body?.resume;
  }
  return cuts.length ? { cuts, before, limit } : undefined;
}
