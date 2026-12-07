import { cellTextFont } from './cell-text-metrics';
import type { TextOverflow } from './horizontal-overflow';
import { fitGeneralNumber, formatGeneralNumber } from './number-formats';
import { XLSX_MAX_ROW_HEIGHT } from './xlsx-row-heights';

export interface StackedNumber {
  raw: string;
  text: Text;
  displayed: string;
  digits: string;
  height?: number;
}

interface RotationLayout {
  rotation: number;
  width: number;
  height?: number;
  compact: boolean;
  wrap?: boolean;
  shrink: boolean;
  overflow?: TextOverflow;
  stackedNumber?: StackedNumber;
  formattedNumber?: { content: readonly ChildNode[]; overflow?: true };
}

interface RotatedValue {
  frame: HTMLDivElement;
  value: HTMLSpanElement;
  angle: number;
  sin: number;
  cos: number;
  layout: RotationLayout;
  vertical: string;
}

interface FillValue {
  line: HTMLSpanElement;
  pattern: HTMLSpanElement;
  width: number;
  start: number;
  end: number;
}

const lineHeight = (compact: boolean) => compact ? 1.15 : 1.3;
const maxAutoHeight = (compact: boolean) => XLSX_MAX_ROW_HEIGHT - (compact ? 2 : 8);

export function rotatedLineWidth(rotation: number, width: number, height: number | undefined, fontSize: number,
  compact: boolean): number {
  const radians = rotation * Math.PI / 180;
  const sin = Math.abs(Math.sin(radians)), cos = Math.abs(Math.cos(radians));
  const thickness = fontSize * lineHeight(compact);
  // The rotated line box projects its thickness onto both cell axes.
  const across = width - thickness * sin, down = (height ?? maxAutoHeight(compact)) - thickness * cos;
  if (across < 0 || down < 0) return 0;
  return Math.min(cos > 0.001 ? across / cos : Infinity, sin > 0.001 ? down / sin : Infinity);
}

function fitRotatedFormats(pending: readonly RotatedValue[], bounds: DOMRect[]): void {
  const overflowing: { index: number; marker: HTMLElement }[] = [];
  for (const [index, { layout, value, sin, cos }] of pending.entries()) {
    const format = layout.formattedNumber;
    if (!format?.content.length) continue;
    const { width, height } = bounds[index];
    const limit = layout.height ?? maxAutoHeight(layout.compact);
    if (format.overflow || width * cos + height * sin > layout.width + .5 || width * sin + height * cos > limit + .5) {
      const first = format.content[0];
      if (!value.contains(first)) continue;
      const marker = value.ownerDocument.createElement('span');
      marker.textContent = '#';
      first.before(marker);
      for (const node of format.content) node.remove();
      overflowing.push({ index, marker });
    }
  }
  const counts = overflowing.map(({ index, marker }) => {
    const { layout, value, sin, cos } = pending[index];
    const glyph = marker.getBoundingClientRect();
    const { width, height } = value.getBoundingClientRect();
    const limit = layout.height ?? maxAutoHeight(layout.compact);
    const stacked = layout.rotation === 255;
    const across = stacked ? 0 : glyph.width * cos, down = stacked ? glyph.height : glyph.width * sin;
    const extra = Math.min(across > .001 ? (layout.width - width * cos - height * sin) / across : Infinity,
      down > .001 ? (limit - width * sin - height * cos) / down : Infinity);
    return Number.isFinite(extra) ? Math.max(1, Math.min(32_767, Math.floor(extra) + 1)) : 1;
  });
  for (const [job, { marker }] of overflowing.entries()) {
    if (counts[job] > 1) marker.textContent = '#'.repeat(counts[job]);
  }
  for (const { index } of overflowing) bounds[index] = pending[index].value.getBoundingClientRect();
}

function fitStackedNumbers(probe: HTMLElement, pending: readonly RotatedValue[], bounds: DOMRect[]): void {
  type Glyphs = { samples: Map<string, HTMLElement>; advances: Map<string, number> };
  const fonts = new Map<string, Glyphs>();
  const jobs: { index: number; number: StackedNumber; height: number; textHeight: number; glyphs: Glyphs }[] = [];
  let range: Range | undefined;
  for (const [index, { value, layout }] of pending.entries()) {
    const number = layout.stackedNumber;
    if (!number || number.text.data !== number.displayed || !value.contains(number.text)) continue;
    const height = number.height ?? maxAutoHeight(layout.compact);
    if (bounds[index].height <= height) continue;
    let textHeight = bounds[index].height;
    if (value.firstChild !== number.text || value.childNodes.length > 1) {
      range ??= probe.ownerDocument.createRange();
      range.selectNodeContents(number.text);
      textHeight = range.getBoundingClientRect().height;
    }
    const key = value.style.font + '\0' + value.dir;
    let glyphs = fonts.get(key);
    if (!glyphs) fonts.set(key, glyphs = { samples: new Map(), advances: new Map() });
    const alphabet = formatGeneralNumber('0.123456789', undefined, number.digits) + 'E+-#';
    for (const glyph of alphabet) {
      if (glyphs.samples.has(glyph)) continue;
      const sample = value.cloneNode(false) as HTMLElement;
      sample.textContent = glyph;
      glyphs.samples.set(glyph, sample);
    }
    jobs.push({ index, number, height, textHeight, glyphs });
  }
  if (!jobs.length) return;
  // Insert the vertical probes together so values in one font share a layout pass.
  for (const { samples } of fonts.values()) probe.append(...samples.values());
  for (const { samples, advances } of fonts.values()) for (const [glyph, sample] of samples) {
    advances.set(glyph, sample.getBoundingClientRect().height);
  }
  const fitted = [];
  for (const { index, number, height, textHeight, glyphs: { advances } } of jobs) {
    const original = number.displayed;
    const digitWidth = Math.min(...Array.from(number.digits || '0123456789', digit => advances.get(digit) || 1));
    const available = height - Math.max(0, bounds[index].height - textHeight);
    const measure = (candidate: string) => {
      if (candidate === original) return textHeight;
      let length = 0;
      for (const glyph of candidate) length += advances.get(glyph) ?? digitWidth;
      return length;
    };
    number.text.data = fitGeneralNumber(number.raw, original, available, digitWidth, measure, number.digits);
    if (number.text.data !== original) fitted.push({ index, number, original, height, digitWidth });
  }
  for (const { index } of fitted) bounds[index] = pending[index].value.getBoundingClientRect();
  for (const { index, number, original, height, digitWidth } of fitted) {
    if (bounds[index].height <= height + 0.1 || number.text.data === '#') continue;
    // A font can position a run differently from its individual glyphs.
    const { value } = pending[index];
    const measure = (candidate: string) => {
      number.text.data = candidate;
      return value.getBoundingClientRect().height;
    };
    number.text.data = fitGeneralNumber(number.raw, original, height, digitWidth, measure, number.digits);
    bounds[index] = value.getBoundingClientRect();
  }
}

export function createCellTextLayout(document: Document) {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;contain:strict';
  const pending: RotatedValue[] = [];
  const fills: FillValue[] = [];

  return {
    addFill(cell: HTMLTableCellElement, width: number, start: number, end: number) {
      const line = document.createElement('span'), pattern = document.createElement('span');
      line.className = 'xlsxv-fill-line';
      pattern.className = 'xlsxv-fill-pattern';
      if (cell.dir) pattern.dir = cell.dir;
      pattern.style.font = cellTextFont(cell.style, Number.parseFloat(cell.style.fontSize) || 12);
      if (cell.classList.contains('xlsxv-number-tabular')) pattern.classList.add('xlsxv-number-tabular');
      pattern.append(...cell.childNodes);
      probe.append(pattern);
      cell.append(line);
      fills.push({ line, pattern, width, start, end });
    },

    add(cell: HTMLTableCellElement, layout: RotationLayout) {
      const { rotation, width, height, compact, wrap } = layout;
      const stacked = rotation === 255;
      const angle = stacked ? 0 : rotation;
      const radians = angle * Math.PI / 180;
      const sin = Math.abs(Math.sin(radians)), cos = Math.abs(Math.cos(radians));
      const frame = document.createElement('div'), value = document.createElement('span');
      frame.className = 'xlsxv-rotated-text';
      value.className = rotation ? 'xlsxv-rotated-value' : 'xlsxv-overflow-value';
      if (cell.dir) value.dir = cell.dir;
      const style = cell.style;
      const fontSize = Number.parseFloat(style.fontSize) || 12;
      value.style.font = cellTextFont(style, fontSize);
      if (layout.overflow) value.style.color = style.color;
      value.style.lineHeight = String(lineHeight(compact));
      value.style.textDecorationLine = style.textDecorationLine;
      value.style.textDecorationStyle = style.textDecorationStyle;
      if (cell.classList.contains('xlsxv-number-tabular')) value.classList.add('xlsxv-number-tabular');
      if (stacked) {
        value.style.writingMode = 'vertical-lr';
        value.style.textOrientation = 'upright';
      } else if (wrap) {
        value.style.whiteSpace = 'pre-wrap';
        value.style.overflowWrap = 'anywhere';
        const limit = Math.min(cos > .001 ? width / cos : Infinity, height === undefined ? Infinity : height / sin);
        if (Number.isFinite(limit)) value.style.maxWidth = `${Math.max(1, limit)}px`;
      }
      value.style.textAlign = style.textAlign;
      value.append(...cell.childNodes);
      probe.append(value);
      cell.append(frame);
      pending.push({ frame, value, angle, sin, cos, layout, vertical: style.verticalAlign });
    },

    finish() {
      document.body.append(probe);
      try {
        // Measure the browser's actual rich runs and line breaks in one layout pass.
        const bounds = pending.map(({ value }) => value.getBoundingClientRect());
        const fillBounds = fills.map(({ pattern }) => pattern.getBoundingClientRect().width);
        fitStackedNumbers(probe, pending, bounds);
        fitRotatedFormats(pending, bounds);
        for (const [index, { frame, value, angle, sin, cos, layout, vertical }] of pending.entries()) {
          const { width, height, compact, shrink } = layout;
          const text = bounds[index];
          const projectedWidth = text.width * cos + text.height * sin;
          const projectedHeight = text.width * sin + text.height * cos;
          const scale = shrink ? Math.min(1, width / (projectedWidth || 1), height === undefined ? 1 : height / (projectedHeight || 1)) : 1;
          const half = projectedWidth * scale / 2;
          const fullHeight = projectedHeight * scale;
          // Very long vertical text shares the height limit used for saved rows.
          const frameHeight = height === undefined ? Math.min(fullHeight, maxAutoHeight(compact)) : fullHeight;
          frame.style.height = `${frameHeight}px`;
          value.style.left = value.style.textAlign === 'center' ? '50%' : value.style.textAlign === 'right'
            ? `calc(100% - ${half}px)` : `${half}px`;
          if (frameHeight < fullHeight && vertical !== 'middle') {
            value.style.top = vertical === 'bottom' ? `calc(100% - ${fullHeight / 2}px)` : `${fullHeight / 2}px`;
          }
          value.style.transform = `translate(-50%, -50%) rotate(${angle}deg) scale(${scale})`;
          const padding = height !== undefined ? 2 : compact ? 1 : 4;
          if (!layout.overflow?.paint(value, projectedWidth * scale, frameHeight, vertical, padding, height !== undefined)) {
            if (layout.rotation) frame.append(value);
            else frame.replaceWith(...value.childNodes);
          }
        }
        for (const [index, { line, pattern, width, start, end }] of fills.entries()) {
          const advance = fillBounds[index];
          // shortcut: subpixel values render once to avoid creating thousands of imperceptible copies.
          const count = advance >= 1 ? Math.floor(width / advance) : 1;
          if (count <= 1) {
            line.replaceWith(...pattern.childNodes);
            continue;
          }
          pattern.style.font = '';
          const first = Math.min(count, Math.max(0, Math.floor(start / advance)));
          const last = Math.min(count, Math.ceil(end / advance));
          line.append(pattern);
          for (let i = Math.max(1, first); i < last; i++) {
            const copy = pattern.cloneNode(true) as HTMLSpanElement;
            copy.setAttribute('aria-hidden', 'true');
            line.append(copy);
          }
          if (first) {
            // Keep the source value available to accessibility APIs while mounting only the clipped interval.
            pattern.classList.add('is-source');
            line.style.paddingLeft = `${first * advance}px`;
          }
        }
      } finally {
        probe.remove();
      }
    }
  };
}
