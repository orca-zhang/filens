import { classifyPreviewFont, type PreviewFontReference } from '@filens/core';
import { roundedGeneralValue } from './cell-value';
import { formatCellValue, formatGeneralNumber, generalNumberDigits } from './number-formats';
import { RowRangeIndex } from './row-range-index';
import { resolveSharedFormula } from './shared-formulas';
import { worksheetPhoneticGuide } from './phonetic-visibility';
import type { ParsedCell, ParsedRichText, ParsedRichTextRun, ParsedWorkbook } from './types';

const SAMPLE_LIMIT = 4096;
const RECENT_FORMAT_LIMIT = 64;
const subsetScripts = new Set(['cjk-sc', 'cjk-tc', 'japanese', 'korean', 'emoji']);

interface FontSample {
  text: string;
  strings: Set<string>;
  complete: boolean;
}

export function workbookFontReferences(workbook: ParsedWorkbook, collectSamples: boolean) {
  const fonts = workbook.fonts ?? [];
  if (!fonts.length) return { all: [], loading: [] };
  const unused = new Set(fonts);
  const byFont = new Map<PreviewFontReference, FontSample>();
  const byFace = new Map<string, FontSample>();
  const varyingFamilies = new Set<string>();
  if (collectSamples) {
    for (const font of fonts) {
      if (!font.fontFamily || !subsetScripts.has(classifyPreviewFont(font.fontFamily, font.traits).script ?? '')) continue;
      const key = JSON.stringify([font.fontFamily.toLowerCase(), font.traits?.weight, font.fontStyle ?? 'normal']);
      let sample = byFace.get(key);
      if (!sample) byFace.set(key, sample = { text: '', strings: new Set(), complete: true });
      byFont.set(font, sample);
    }
  }
  let pendingSamples = byFace.size;
  const invalidate = (sample?: FontSample) => {
    if (!sample?.complete) return;
    sample.complete = false;
    pendingSamples--;
  };

  // Repeated shared strings and numeric values need only one copy in a sample.
  const append = (font: PreviewFontReference | undefined, value: string) => {
    const sample = font && byFont.get(font);
    if (!sample?.complete || !value || sample.strings.has(value)) return;
    if (sample.text.length + value.length > SAMPLE_LIMIT) {
      invalidate(sample);
      sample.text = '';
      sample.strings.clear();
      return;
    }
    sample.strings.add(value);
    sample.text += value;
  };
  const vary = (font?: PreviewFontReference) => {
    if (font?.fontFamily) varyingFamilies.add(font.fontFamily.toLowerCase());
  };
  const addRun = (run: ParsedRichTextRun, cellFont?: PreviewFontReference) => {
    const face = run.font?.fontFamily ? run.font : cellFont;
    if (run.font && face && byFont.has(face)) {
      const expectedWeight = face.traits?.weight ?? 400, expectedStyle = face.fontStyle ?? 'normal';
      const weight = run.font.traits?.weight ?? cellFont?.traits?.weight ?? 400;
      const style = run.font.fontStyle ?? cellFont?.fontStyle ?? 'normal';
      if (weight !== expectedWeight || style !== expectedStyle) vary(face);
    }
    append(face, run.text);
  };

  const richTexts = new Map<ParsedRichText, boolean>();
  const generalGlyphs = byFont.size ? formatGeneralNumber('0.123456789', undefined) + 'E+-#' : '';
  sheets: for (const sheet of workbook.sheets) {
    const phoneticGuide = worksheetPhoneticGuide(sheet);
    const widthFont = sheet.columnWidthSource?.font;
    if (widthFont) { unused.delete(widthFont); append(widthFont, '0123456789'); }
    const formats = sheet.cellStyles?.formats;
    const addStyleFont = (index: number) => {
      const font = formats?.[index]?.font;
      if (font) unused.delete(font);
    };
    addStyleFont(0);
    for (const range of sheet.cellStyles?.columns ?? []) {
      if (range.firstColumn <= sheet.columnCount && range.lastColumn >= 1) addStyleFont(range.styleIndex);
    }
    if (!unused.size && !pendingSamples) break;
    // A conditional rule can recalculate or change with the date. Index only the
    // ranges that can alter the displayed text or the font weight/style.
    const ranges = pendingSamples ? (sheet.conditionalRules ?? []).flatMap(({ style, ranges }) => {
      const varyingFace = style?.bold !== undefined || style?.italic !== undefined;
      return varyingFace || style?.numberFormat !== undefined ? ranges.map(range => ({ ...range, varyingFace })) : [];
    }) : [];
    const conditional = ranges.length ? new RowRangeIndex(ranges) : undefined;
    const richFormatParts = new Map<string | number | undefined, string[]>();
    const recentFormats = new Map<string | number, { sample: FontSample; value: string; type: ParsedCell['valueType'] }>();
    for (const row of sheet.rows) {
      if (row.styleIndex !== undefined) addStyleFont(row.styleIndex);
      if (!unused.size && !pendingSamples) break sheets;
      let rowRanges: typeof ranges | undefined;
      for (const cell of row.cells) {
        const cellStyle = formats?.[cell.styleIndex ?? 0];
        const font = cell.font ?? cellStyle?.font;
        if (font) unused.delete(font);
        const rich = cell.richText?.runs.length ? cell.richText : undefined;
        if (rich && !richTexts.has(rich)) {
          let hasSample = false;
          for (const run of rich.runs) if (run.font?.fontFamily) {
            unused.delete(run.font);
            hasSample ||= byFont.has(run.font);
          }
          richTexts.set(rich, hasSample);
        }
        const guide = phoneticGuide(cell, row.showPhonetic);
        if (guide && cell.richText?.value === cell.value && !(sheet.showFormulas && (cell.formula || cell.sharedFormulaId !== undefined))) {
          const phoneticFont = (guide.style ?? sheet.phoneticStyle)?.font ?? font;
          if (phoneticFont) {
            unused.delete(phoneticFont);
            for (const run of guide.runs) append(phoneticFont, run.text);
          }
        }
        if (!pendingSamples) continue;
        const sample = font && byFont.get(font);
        const richSample = rich && richTexts.get(rich);
        if (!sample?.complete && !richSample && !(conditional && sample)) continue;
        const formula = sheet.showFormulas ? cell.formula ?? resolveSharedFormula(sheet, cell) : undefined;
        let varyingFace = false, varyingFormat = false;
        if (conditional && !rowRanges) {
          const overlaps: typeof ranges = [];
          conditional.forEach(row.index, row.index, range => overlaps.push(range));
          rowRanges = overlaps;
        }
        for (const range of rowRanges ?? []) {
          if (cell.column < range.firstColumn || cell.column > range.lastColumn) continue;
          varyingFormat = true;
          varyingFace ||= range.varyingFace;
        }
        if (varyingFace) {
          vary(font);
          if (!formula) for (const run of rich?.runs ?? []) vary(run.font);
        }
        if (!sample?.complete && !richSample) continue;
        if (!formula && (cell.needsCalculation || varyingFormat)) {
          invalidate(sample);
          for (const run of rich?.runs ?? []) invalidate(run.font && byFont.get(run.font));
          continue;
        }
        if (formula) {
          append(font, '=' + formula.replace(/^=/, ''));
          continue;
        }
        const numberFormat = cellStyle?.numberFormat;
        if (rich?.value === cell.value) {
          let parts = richFormatParts.get(numberFormat);
          if (!parts) {
            const formatted = numberFormat === undefined ? '\0'
              : formattedFontSample('\0', 'text', numberFormat, sheet.date1904, sheet.numberFormatPalette);
            richFormatParts.set(numberFormat, parts = formatted.split('\0'));
          }
          for (const part of parts) append(font, part);
          if (parts.length > 1) for (const run of rich.runs) addRun(run, font);
        } else if (cell.value) {
          const display = roundedGeneralValue(cell, cell.value, numberFormat) ?? cell.value;
          const type = cell.valueType;
          if (sample?.complete && numberFormat !== undefined) {
            // The same display input only contributes once to this face's glyph sample.
            const previous = recentFormats.get(numberFormat);
            if (previous) {
              if (previous.sample === sample && previous.value === cell.value && previous.type === type) continue;
              previous.sample = sample;
              previous.value = cell.value;
              previous.type = type;
            } else if (recentFormats.size < RECENT_FORMAT_LIMIT) {
              recentFormats.set(numberFormat, { sample, value: cell.value, type });
            }
          }
          if (sheet.columnWidthSource && !type) {
            const digits = generalNumberDigits(numberFormat, cell.value);
            if (digits !== undefined) append(font, generalGlyphs + digits);
          }
          append(font, numberFormat === undefined ? formatGeneralNumber(display, type)
            : formattedFontSample(cell.value, type, numberFormat, sheet.date1904, sheet.numberFormatPalette, display));
        }
      }
    }
  }
  const all = fonts.map(font => {
    const sample = byFont.get(font);
    return sample?.complete && sample.text && !varyingFamilies.has(font.fontFamily!.toLowerCase())
      ? { ...font, text: sample.text, textComplete: true } : { ...font };
  });
  return { all, loading: all.filter((_, index) => !unused.has(fonts[index])) };
}
function formattedFontSample(...args: Parameters<typeof formatCellValue>): string {
  const { text, spacing } = formatCellValue(...args);
  return text + (spacing?.map(item => item.glyph).join('') ?? '');
}

