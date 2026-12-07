/// <reference lib="es2022.intl" />

import type { ChartTextRun } from '@filens/core/presentation-support';

let graphemes: Intl.Segmenter | undefined;

export function wrapChartLabel(
  rows: ChartTextRun[][], width: number, measure: (run: ChartTextRun) => number
): ChartTextRun[][] {
  const lines: ChartTextRun[][] = [];
  for (const row of rows) {
    const text = row.map(run => run.text).join('');
    if (!text || row.reduce((sum, run) => sum + measure(run), 0) <= width) {
      lines.push(row);
      continue;
    }
    let runIndex = 0;
    let offset = 0;
    let line: ChartTextRun[] = [];
    let lineWidth = 0;
    let space: ChartTextRun[] = [];
    let spaceWidth = 0;
    const finish = () => {
      lines.push(line);
      line = [];
      lineWidth = 0;
    };
    for (const token of text.matchAll(/[^\t\n\v\f\r ]+|[\t\n\v\f\r ]+/gu)) {
      const parts: ChartTextRun[] = [];
      const end = token.index! + token[0].length;
      let position = token.index!;
      while (position < end && runIndex < row.length) {
        const run = row[runIndex];
        const count = Math.min(end - position, run.text.length - offset);
        if (count) parts.push({ ...run, text: run.text.slice(offset, offset + count) });
        offset += count;
        position += count;
        if (offset === run.text.length) {
          runIndex++;
          offset = 0;
        }
      }
      const partWidth = parts.reduce((sum, run) => sum + measure(run), 0);
      if (/^[\t\n\v\f\r ]/u.test(token[0])) {
        space = parts;
        spaceWidth = partWidth;
        continue;
      }
      if (line.length && lineWidth + spaceWidth + partWidth > width) finish();
      if (line.length) {
        line.push(...space);
        lineWidth += spaceWidth;
      }
      space = [];
      spaceWidth = 0;
      if (partWidth <= width) {
        line.push(...parts);
        lineWidth += partWidth;
        continue;
      }
      for (const part of parts) {
        const segments = typeof Intl.Segmenter === 'function'
          ? (graphemes ??= new Intl.Segmenter()).segment(part.text) : part.text;
        let segment = '';
        let segmentWidth = 0;
        for (const entry of segments) {
          const character = typeof entry === 'string' ? entry : entry.segment;
          const advance = measure({ ...part, text: character });
          if (lineWidth + segmentWidth + advance > width && (segment || line.length)) {
            if (segment) line.push({ ...part, text: segment });
            finish();
            segment = '';
            segmentWidth = 0;
          }
          segment += character;
          segmentWidth += advance;
        }
        if (segment) {
          line.push({ ...part, text: segment });
          lineWidth += segmentWidth;
        }
      }
    }
    lines.push(line);
  }
  return lines;
}
