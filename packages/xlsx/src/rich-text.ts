import type { PreviewFontReference } from '@filens/core';
import { convertJapaneseTextWidth } from './formula-text-width';
import { readFontAppearance, readFontReference, type colorReader } from './style-appearance';
import type { ParsedPhoneticRun, ParsedPhoneticStyle, ParsedRichText, ParsedRichTextRun } from './types';
import { decodeSpreadsheetText, readPath, toArray } from './xml-values';

export function readTextValue(node: unknown): string {
  if (typeof node === 'string') return node;
  const text = readPath(node, ['#text']);
  return typeof text === 'string' ? text : '';
}

interface RichTextReader {
  (item: unknown): string | ParsedRichText;
  appendRuns(item: unknown, runs: ParsedRichTextRun[]): boolean;
  appendPhonetics(item: unknown, target?: PhoneticText): PhoneticText | undefined;
  phoneticStyle(properties: unknown): ParsedPhoneticStyle | undefined;
  checkpoint(): () => void;
  fork(): RichTextReader;
  stage(): { reader: RichTextReader; hasFonts: boolean; commit(): void; discard(): void };
}

export interface PhoneticText {
  runs: ParsedPhoneticRun[];
  type?: string;
  style?: ParsedPhoneticStyle;
}

function appendPhonetics(item: unknown, readStyle: RichTextReader['phoneticStyle'], target?: PhoneticText): PhoneticText | undefined {
  const entries = readPath(item, ['rPh']);
  const properties = readPath(item, ['phoneticPr']);
  if (entries === undefined && properties === undefined) return target;
  target ??= { runs: [] };
  const type = readPath(properties, ['type']);
  if (typeof type === 'string') target.type = type;
  if (properties !== undefined) target.style = readStyle(properties);
  for (const entry of toArray(entries)) {
    const start = Number(readPath(entry, ['sb'])), end = Number(readPath(entry, ['eb']));
    const node = readPath(entry, ['t']);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || node === undefined) continue;
    target.runs.push({ start, end, text: decodeSpreadsheetText(readTextValue(node)) });
  }
  return target;
}

function formatPhonetics(value: string, type: string | undefined): string {
  if (type === 'noConversion') return value;
  const wide = value.replace(/[ｦ-ﾟ]+/g, kana => kana.normalize('NFKC'));
  if (type === 'Hiragana') return wide.replace(/[ァ-ヶヽヾ]/g, kana => String.fromCharCode(kana.charCodeAt(0) - 0x60));
  const katakana = wide.replace(/[ぁ-ゖゝゞ]/g, kana => String.fromCharCode(kana.charCodeAt(0) + 0x60));
  return type === 'halfwidthKatakana'
    ? katakana.replace(/[ァ-ヺー]+/g, kana => convertJapaneseTextWidth(kana, false)) : katakana;
}

function finishText(value: string, runs?: ParsedRichTextRun[], phonetics?: PhoneticText): string | ParsedRichText {
  if (phonetics) {
    const parts: string[] = [];
    const guides: ParsedPhoneticRun[] = [];
    let offset = 0;
    for (const { start, end, text } of phonetics.runs.sort((a, b) => a.start - b.start)) {
      if (start < offset || end > value.length) continue;
      parts.push(value.slice(offset, start), text);
      if (text) guides.push({ start, end, text: formatPhonetics(text, phonetics.type) });
      offset = end;
    }
    const reading = formatPhonetics(parts.join('') + value.slice(offset), phonetics.type);
    if (guides.length || reading !== value) return { value, runs: runs ?? [],
      ...(reading !== value ? { phonetic: reading } : {}),
      ...(guides.length ? { phoneticGuide: { runs: guides, ...(phonetics.style ? { style: phonetics.style } : {}) } } : {}) };
  }
  return runs ? { value, runs } : value;
}

export function finishRichTextRuns(runs: ParsedRichTextRun[], styled: boolean, phonetics?: PhoneticText): string | ParsedRichText {
  const value = runs.map(run => run.text).join('');
  return finishText(value, styled ? runs : undefined, phonetics);
}

export function createRichTextReader(theme: unknown, color: ReturnType<typeof colorReader>, fonts: PreviewFontReference[],
  fontStyle?: (index: number) => ParsedPhoneticStyle): RichTextReader {
  const faces = new Map(fonts.filter(font => font.fontFamily).map(font => [JSON.stringify(font), font]));
  const registered = new Set(fonts);
  const stages = new Set<Set<PreviewFontReference>>();

  function phoneticStyle(properties: unknown): ParsedPhoneticStyle | undefined {
    if (properties === undefined) return undefined;
    const alignment = readPath(properties, ['alignment']);
    return { ...fontStyle?.(Number(readPath(properties, ['fontId']))),
      alignment: alignment === 'center' || alignment === 'distributed' || alignment === 'noControl' ? alignment : 'left' };
  }

  function intern(font: PreviewFontReference): PreviewFontReference {
    const key = JSON.stringify(font), known = faces.get(key);
    if (known) return known;
    faces.set(key, font);
    return font;
  }

  function register(font: PreviewFontReference): void {
    if (registered.has(font)) return;
    registered.add(font);
    fonts.push(font);
  }

  function discardUnreferencedFaces(): void {
    const retained = new Set(registered);
    for (const stage of stages) for (const face of stage) retained.add(face);
    for (const [key, face] of faces) if (!retained.has(face)) faces.delete(key);
  }

  function reader(pending?: Set<PreviewFontReference>): RichTextReader {
    function appendRuns(item: unknown, runs: ParsedRichTextRun[]): boolean {
      let styled = false;
      for (const run of toArray(readPath(item, ['r']))) {
        const text = decodeSpreadsheetText(readTextValue(readPath(run, ['t'])));
        if (!text) continue;
        const properties = readPath(run, ['rPr']);
        if (!properties) {
          runs.push({ text });
          continue;
        }
        let font: PreviewFontReference | undefined = readFontReference(properties, theme, true);
        if (font.fontFamily) {
          font = intern(font);
          if (pending) pending.add(font);
          else register(font);
        } else if (!font.fontStyle && font.traits?.weight === undefined) font = undefined;
        const appearance = readFontAppearance(properties, color);
        const alignment = readPath(properties, ['vertAlign', 'val']);
        const verticalAlign: ParsedRichTextRun['verticalAlign'] = alignment === 'superscript' ? 'super' : alignment === 'subscript' ? 'sub'
          : alignment === 'baseline' ? alignment : undefined;
        styled ||= Boolean(font || appearance.fontSize || appearance.color || appearance.underline || appearance.strike !== undefined || verticalAlign);
        runs.push({ text, font, ...appearance, verticalAlign });
      }
      return styled;
    }
    const read = (item: unknown): string | ParsedRichText => {
      const text = readPath(item, ['t']);
      const phonetics = appendPhonetics(item, phoneticStyle);
      if (text != null) return finishText(decodeSpreadsheetText(readTextValue(text)), undefined, phonetics);
      const runs: ParsedRichTextRun[] = [];
      return finishRichTextRuns(runs, appendRuns(item, runs), phonetics);
    };
    read.appendRuns = appendRuns;
    read.appendPhonetics = (item: unknown, target?: PhoneticText) => appendPhonetics(item, phoneticStyle, target);
    read.phoneticStyle = phoneticStyle;
    read.checkpoint = () => {
      const before = fonts.length;
      return () => {
        for (const font of fonts.splice(before)) registered.delete(font);
        discardUnreferencedFaces();
      };
    };
    read.fork = () => createRichTextReader(theme, color, [], fontStyle);
    read.stage = () => {
      // Share face identity immediately while keeping the registered order transactional.
      const stage = new Set<PreviewFontReference>();
      stages.add(stage);
      return {
        reader: reader(stage),
        get hasFonts() { return stage.size !== 0; },
        commit() {
          if (stages.delete(stage)) for (const face of stage) register(face);
        },
        discard() {
          if (stages.delete(stage) && stage.size) discardUnreferencedFaces();
        }
      };
    };
    return read;
  }
  return reader();
}
