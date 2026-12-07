import { waitForContainerTask } from '@filens/core';
import type { TextLayer } from 'pdfjs-dist';

export const PDF_SEARCH_MATCH_LIMIT = 10_000;
export const PDF_SEARCH_TEXT_BATCH_UNITS = 8_192;
const pdfSearchTextBatchRuns = 512;
export interface PdfTextMatch { pageIndex: number; start: number; end: number; }

type PdfTextItems = readonly ({ str?: string; hasEOL?: boolean } | { type: string })[];

export function* pdfTextRuns(items: PdfTextItems): IterableIterator<string> {
  for (const item of items) {
    if (!('str' in item) || typeof item.str !== 'string') continue;
    yield item.str;
    if (item.hasEOL) yield '\n';
  }
}

/** Read search text or append offsets for the textDivs, including empty text items. */
export function readPdfText(items: PdfTextItems): string;
export function readPdfText(items: PdfTextItems, maxUnits: number): string | undefined;
export function readPdfText(items: PdfTextItems, progress: PdfTextProgress): void;
export function readPdfText(items: PdfTextItems, progressOrLimit?: PdfTextProgress | number): string | void {
  const progress = typeof progressOrLimit === 'object' ? progressOrLimit : undefined;
  const limit = typeof progressOrLimit === 'number' ? progressOrLimit : Infinity;
  if (limit !== Infinity && items.length > pdfSearchTextBatchRuns) return;
  let text = '', length = progress?.length ?? 0;
  for (const item of items) {
    if (!('str' in item) || typeof item.str !== 'string') continue;
    const size = item.str.length + (item.hasEOL ? 1 : 0);
    if (progress) progress.offsets.push(length);
    else {
      if (length + size > limit) return;
      text += item.str + (item.hasEOL ? '\n' : '');
    }
    length += size;
  }
  if (progress) progress.length = length;
  else return text;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

export type PdfTextMatcher = (chunk: string, final?: boolean) => PdfTextMatch[];

const pdfLetter = /^\p{L}$/iu;

function canProjectPdfLetterWraps(query: string): boolean {
  // A leading space can match the newline of a wrap.
  return /^[a-z][\x00-\x7f]*$/i.test(query) && !query.includes('-');
}

function projectPdfLetterWraps(source: string) {
  const gaps: { index: number; removed: number }[] = [];
  let removed = 0;
  const text = source.replace(/(?:[-\u2010\u00ad]\n|\u00ad)(?=[a-z])/giu, (marker, at: number) => {
    if (!/[a-z]/iu.test(source.charAt(at - 1))) return marker;
    const index = at - removed;
    removed += marker.length;
    gaps.push({ index, removed });
    return '';
  });
  let gap = 0, shift = 0;
  return { text, sourceOffset(position: number, includeBreak: boolean) {
    // A match starting after a wrap skips its characters. A match ending immediately before it does not include them.
    while (gap < gaps.length && gaps[gap].index < position + Number(includeBreak)) shift = gaps[gap++].removed;
    return position + shift;
  } };
}

export function compilePdfTextMatcher(query: string) {
  const hasText = Boolean(query.trim());
  // Some engines cannot execute a case-insensitive literal of several thousand characters.
  if (hasText && query.length > 2_048) return compileLongPdfTextMatcher(query);
  const characters = [...query];
  const literals = characters.map(character => character === ' ' || character === '\n' ? '[ \\n]'
    : character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  let maxWidth = query.length;
  const source = characters.map((character, index) => {
    const literal = literals[index];
    const next = characters[index + 1] ?? '';
    if (!pdfLetter.test(next)) return literal;
    // Keep the source offsets and tolerate a typeset hyphen only between letters.
    if (pdfLetter.test(character)) {
      maxWidth += 2;
      return literal + '(?:[-\u2010\u00ad]\\n|\u00ad)?';
    }
    if ((character === '-' || character === '\u2010') && pdfLetter.test(characters[index - 1] ?? '')) {
      maxWidth++;
      return literal + '\\n?';
    }
    return literal;
  }).join('');
  const literal = hasText ? new RegExp(literals.join(''), 'giu') : undefined;
  const hasWraps = hasText && maxWidth > query.length;
  const canProjectWraps = hasWraps && canProjectPdfLetterWraps(query);
  const wrapped = hasWraps && !canProjectWraps ? new RegExp(source, 'giu') : undefined;
  return (pageIndex: number, limit: number): PdfTextMatcher => {
    const matches: PdfTextMatch[] = [];
    if (!literal || limit <= 0) return () => matches;
    let tail = '', offset = 0;
    return (chunk, final = false) => {
      const text = tail + chunk;
      // A trailing high surrogate may pair with the first code unit of the next chunk.
      const searchable = !final && isHighSurrogate(text.charCodeAt(text.length - 1)) ? text.slice(0, -1) : text;
      const hasBreak = hasWraps && /[-\u2010]\n|\u00ad/.test(searchable);
      const projected = canProjectWraps && hasBreak ? projectPdfLetterWraps(searchable) : undefined;
      const pattern = hasBreak && wrapped ? wrapped : literal;
      // Page readers can interleave between chunks. Each pass uses the pattern synchronously.
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null, matchedEnd = 0;
      while (matches.length < limit && (match = pattern.exec(projected?.text ?? searchable))) {
        const start = projected?.sourceOffset(match.index, true) ?? match.index;
        matchedEnd = projected?.sourceOffset(pattern.lastIndex, false) ?? pattern.lastIndex;
        matches.push({ pageIndex, start: offset + start, end: offset + matchedEnd });
      }
      // Only a possible unfinished match can start in the retained tail.
      let cut = Math.max(matchedEnd, searchable.length - maxWidth + 1);
      const next = text.charCodeAt(cut);
      if (cut > matchedEnd && isHighSurrogate(text.charCodeAt(cut - 1)) && next >= 0xdc00 && next <= 0xdfff) cut--;
      tail = text.slice(cut);
      offset += cut;
      return matches;
    };
  };
}

function foldAscii(code: number): number {
  if (code === 10) return 32;
  return code >= 65 && code <= 90 ? code + 32 : code;
}

function isPdfWrapLetter(code: number): boolean {
  const lower = code | 32;
  return (lower >= 97 && lower <= 122) || (code > 127 && pdfLetter.test(String.fromCodePoint(code)));
}

function compileLongPdfTextMatcher(query: string): (pageIndex: number, limit: number) => PdfTextMatcher {
  // A literal hyphen may be part of the query, and leading whitespace may match a line ending.
  const projectWraps = !/^[ \n]|[-\u2010\u00ad]/.test(query);
  const needle = new Uint32Array(query.length);
  let size = 0;
  for (const character of query) needle[size++] = foldAscii(character.codePointAt(0)!);
  const prefixUnits = projectWraps && size !== query.length ? new Uint32Array(size + 1) : undefined;
  if (prefixUnits) for (let i = 0; i < size; i++) {
    prefixUnits[i + 1] = prefixUnits[i] + (needle[i] > 0xffff ? 2 : 1);
  }
  const singleCharacters = new Map<number, RegExp>();
  const equal = (expected: number, actual: number): boolean => {
    if (expected === actual) return true;
    if (expected < 128 && actual < 128) return false;
    // Single-character regexes use the same Unicode case equivalence as the short-query matcher.
    let pattern = singleCharacters.get(expected);
    if (!pattern) {
      if (singleCharacters.size === 256) singleCharacters.clear();
      pattern = new RegExp('\\u{' + expected.toString(16) + '}', 'iu');
      singleCharacters.set(expected, pattern);
    }
    return pattern.test(String.fromCodePoint(actual));
  };

  // Follow the longest matching prefix on a mismatch without rescanning earlier text.
  const prefixLengths = new Uint32Array(size);
  const advance = (length: number, code: number): number => {
    while (!equal(needle[length], code)) {
      if (!length) return 0;
      length = prefixLengths[length - 1];
    }
    return length + 1;
  };
  for (let i = 1; i < size; i++) prefixLengths[i] = advance(prefixLengths[i - 1], needle[i]);

  return (pageIndex, limit) => {
    const matches: PdfTextMatch[] = [];
    let length = 0, offset = 0, trailing = '', preceding = 0;
    let skipped = 0, skippedBefore = 0, firstGap = 0;
    let gaps: { position: number; skipped: number }[] = [];
    const forgetWrapsThrough = (position: number) => {
      while (firstGap < gaps.length && gaps[firstGap].position <= position) skippedBefore = gaps[firstGap++].skipped;
      if (firstGap && firstGap * 2 >= gaps.length) {
        gaps = gaps.slice(firstGap);
        firstGap = 0;
      }
    };
    return (chunk, final = false) => {
      if (matches.length >= limit) return matches;
      const text = trailing + chunk;
      let end = text.length;
      if (!final && isHighSurrogate(text.charCodeAt(end - 1))) end--;
      let i = 0;
      while (i < end) {
        const code = text.codePointAt(i)!;
        if (projectWraps && (code === 45 || code === 0x2010 || code === 0x00ad) && isPdfWrapLetter(preceding)) {
          if (!final && i + 1 === end) break;
          const skip = text.charCodeAt(i + 1) === 10 ? 2 : Number(code === 0x00ad);
          if (skip && !final && i + skip === end) break;
          if (skip && isPdfWrapLetter(text.codePointAt(i + skip) ?? 0)) {
            const position = offset + i - skipped;
            skipped += skip;
            if (length) {
              // Shorter candidate prefixes can only start later than the longest one.
              forgetWrapsThrough(position - (prefixUnits?.[length] ?? length));
              gaps.push({ position, skipped });
            } else {
              gaps.length = firstGap = 0;
              skippedBefore = skipped;
            }
            i += skip;
            continue;
          }
        }
        preceding = code;
        i += code > 0xffff ? 2 : 1;
        length = advance(length, foldAscii(code));
        if (length !== size) continue;
        // Unicode simple case pairs have the same UTF-16 width.
        const matchEnd = offset + i, projectedStart = matchEnd - skipped - query.length;
        forgetWrapsThrough(projectedStart);
        matches.push({ pageIndex, start: projectedStart + skippedBefore, end: matchEnd });
        if (matches.length === limit) return matches;
        length = 0;
      }
      trailing = text.slice(i);
      offset += i;
      return matches;
    };
  };
}

export interface PdfTextProgress {
  offsets: number[];
  length: number;
  state?: 'complete' | 'unavailable';
  wake?: () => void;
}

function* pdfTextBlocks(runs: Iterable<string>) {
  let block = '', count = 0;
  for (const run of runs) {
    let start = 0;
    while (block.length + run.length - start >= PDF_SEARCH_TEXT_BATCH_UNITS) {
      const end = start + PDF_SEARCH_TEXT_BATCH_UNITS - block.length;
      yield block + run.slice(start, end);
      block = '';
      start = end;
    }
    block += run.slice(start);
    if (++count % pdfSearchTextBatchRuns === 0) {
      yield block;
      block = '';
    }
  }
  if (block) yield block;
}

export async function scanPdfText(runs: Iterable<string>, matchChunk: PdfTextMatcher, limit: number, signal: AbortSignal,
  onMatches?: (found: PdfTextMatch[]) => void): Promise<PdfTextMatch[]> {
  signal.throwIfAborted();
  let found: PdfTextMatch[] | undefined, deadline = performance.now() + 16;
  for (const block of pdfTextBlocks(runs)) {
    found = matchChunk(block);
    if (found.length === limit) return found;
    if (performance.now() >= deadline) {
      onMatches?.(found);
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      deadline = performance.now() + 16;
    }
  }
  return found ?? matchChunk('');
}

/** Consume rendered runs as they arrive without keeping a second copy of the page. */
export async function matchPdfTextRuns(runs: readonly string[], offsets: readonly number[], length: number,
  matchChunk: PdfTextMatcher, limit: number, signal: AbortSignal,
  progress?: PdfTextProgress, onMatches?: (found: PdfTextMatch[]) => void): Promise<PdfTextMatch[] | undefined> {
  let i = 0;
  function* unreadRuns() {
    for (; i < runs.length; i++) {
      const run = runs[i], end = offsets[i + 1] ?? progress?.length ?? length;
      // A one-code-unit gap is the same line separator used by readPdfText.
      yield run;
      if (end - offsets[i] > run.length) yield '\n';
    }
  }
  while (progress?.state !== 'unavailable') {
    const found = await scanPdfText(unreadRuns(), matchChunk, limit, signal, onMatches);
    signal.throwIfAborted();
    if (found.length === limit) return found;
    if (i < runs.length) continue;
    if (!progress || progress.state === 'complete') return matchChunk('', true);
    onMatches?.(found);
    // A render can be discarded while the search yields between batches.
    if (progress.state) continue;
    let wake!: () => void;
    const changed = new Promise<void>(resolve => { wake = progress.wake = resolve; });
    try { await waitForContainerTask(changed, signal); }
    finally { if (progress.wake === wake) progress.wake = undefined; }
  }
}

interface LayerHighlights {
  matches: readonly PdfTextMatch[];
  markedRuns: Set<number>;
  marks: Map<PdfTextMatch, HTMLElement[]>;
  active?: PdfTextMatch;
}

const layerHighlights = new WeakMap<TextLayer, LayerHighlights>();

function appendedMatchesStart(previous: readonly PdfTextMatch[] | undefined, matches: readonly PdfTextMatch[]): number {
  return previous && previous.length < matches.length && previous.every((match, index) => match === matches[index])
    ? previous.length : 0;
}

function activateTextMatch(state: LayerHighlights, active?: PdfTextMatch): HTMLElement | undefined {
  const marks = active && state.marks.get(active);
  // The selected match can be beyond the text runs that have been mounted so far.
  if (!marks) active = undefined;
  if (state.active !== active) {
    for (const mark of state.active ? state.marks.get(state.active) ?? [] : []) mark.classList.remove('is-active');
    for (const mark of marks ?? []) mark.classList.add('is-active');
    state.active = active;
  }
  return marks?.[0];
}

function firstMatchRun(runs: readonly string[], offsets: readonly number[], length: number, start: number, first: number): number {
  let last = length;
  while (first < last) {
    const middle = (first + last) >>> 1;
    if (offsets[middle] + runs[middle].length <= start) first = middle + 1;
    else last = middle;
  }
  return first;
}

function saveRunSelection(textDivs: readonly HTMLElement[], before: ReadonlySet<number> | undefined,
  after: ReadonlySet<number>): (() => void) | undefined {
  const document = textDivs[0]?.ownerDocument;
  if (!document) return;
  const selection = document.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;

  let changed = false;
  const save = (node: Node, offset: number): (() => [Node, number]) => {
    const element = node.nodeType === 1 ? node as Element : node.parentElement;
    const span = element?.closest<HTMLElement>('span:not(.markedContent)');
    const index = span ? textDivs.indexOf(span) : -1;
    if (!span || (!before?.has(index) && !after.has(index))) return () => [node, offset];
    const prefix = document.createRange();
    prefix.selectNodeContents(span);
    prefix.setEnd(node, offset);
    const length = prefix.toString().length;
    changed = true;
    return () => {
      const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
      let remaining = length;
      for (let text = walker.nextNode() as Text | null; text; text = walker.nextNode() as Text | null) {
        if (remaining <= text.length) return [text, remaining];
        remaining -= text.length;
      }
      return [span, span.childNodes.length];
    };
  };
  if (selection.rangeCount === 1 && selection.anchorNode && selection.focusNode) {
    const anchor = save(selection.anchorNode, selection.anchorOffset), focus = save(selection.focusNode, selection.focusOffset);
    if (changed) return () => selection.setBaseAndExtent(...anchor(), ...focus());
    return;
  }
  const ranges = Array.from({ length: selection.rangeCount }, (_, index) => {
    const range = selection.getRangeAt(index);
    return { start: save(range.startContainer, range.startOffset), end: save(range.endContainer, range.endOffset) };
  });
  if (changed) return () => {
    selection.removeAllRanges();
    for (const { start, end } of ranges) {
      const range = document.createRange();
      range.setStart(...start());
      range.setEnd(...end());
      selection.addRange(range);
    }
  };
}

export function highlightPdfText(layer: TextLayer, offsets: readonly number[], matches: readonly PdfTextMatch[],
  active?: PdfTextMatch): HTMLElement | undefined {
  const previous = layerHighlights.get(layer);
  if (previous?.matches === matches) return activateTextMatch(previous, active);
  if (!matches.length && !previous) return;

  const appended = appendedMatchesStart(previous?.matches, matches);
  const retained = appended ? previous : undefined;
  const { textDivs, textContentItemsStr: runs } = layer;
  const markedRuns = new Set<number>();
  let first = 0;
  for (let hit = appended; hit < matches.length; hit++) {
    const match = matches[hit];
    // Match order and run offsets are monotonic, including empty text runs.
    first = firstMatchRun(runs, offsets, textDivs.length, match.start, first);
    for (let i = first; i < textDivs.length && offsets[i] < match.end; i++) {
      if (runs[i].length) markedRuns.add(i);
    }
  }
  const replacedRuns = retained ? undefined : previous?.markedRuns;
  const restoreSelection = saveRunSelection(textDivs, replacedRuns, markedRuns);
  for (const index of replacedRuns ?? []) {
    if (!markedRuns.has(index)) textDivs[index].textContent = runs[index];
  }
  if (!matches.length) {
    layerHighlights.delete(layer);
    restoreSelection?.();
    return;
  }

  const marks = retained?.marks ?? new Map<PdfTextMatch, HTMLElement[]>();
  let next = appended;
  for (const index of markedRuns) {
    const div = textDivs[index], text = runs[index], document = div.ownerDocument;
    const start = offsets[index], end = start + text.length;
    while (next < matches.length && matches[next].end <= start) next++;
    const markup = document.createDocumentFragment();
    // New hits can share the last previously marked run, after its final mark.
    const tail = retained?.markedRuns.has(index) ? div.lastChild as Text : undefined;
    let cursor = tail ? text.length - tail.length : 0;
    for (let hit = next; hit < matches.length && matches[hit].start < end; hit++) {
      const match = matches[hit];
      const from = Math.max(0, match.start - start), to = Math.min(text.length, match.end - start);
      if (to <= from) continue;
      markup.append(document.createTextNode(text.slice(cursor, from)));
      const mark = document.createElement('mark');
      mark.className = 'pdfv-search-match';
      mark.textContent = text.slice(from, to);
      markup.append(mark);
      const pieces = marks.get(match);
      if (pieces) pieces.push(mark);
      else marks.set(match, [mark]);
      cursor = to;
    }
    markup.append(document.createTextNode(text.slice(cursor)));
    if (tail) tail.replaceWith(markup);
    else div.replaceChildren(markup);
    retained?.markedRuns.add(index);
  }
  restoreSelection?.();
  const state = retained ?? { matches, markedRuns, marks };
  state.matches = matches;
  if (!retained) layerHighlights.set(layer, state);
  return activateTextMatch(state, active);
}

const matchHighlightName = 'filens-pdf-search-match';
const activeHighlightName = 'filens-pdf-search-active';
const denseHighlightCount = 512;

interface PdfRangeHighlights {
  matches: readonly PdfTextMatch[];
  pieces: Map<PdfTextMatch, StaticRange[]>;
  rangeCount: number;
  registry: HighlightRegistry;
  normal: Highlight;
  selected: Highlight;
  active?: PdfTextMatch;
  range?: Range;
}

const rangeHighlights = new WeakMap<TextLayer, PdfRangeHighlights>();

export function releasePdfTextHighlights(layer: TextLayer): void {
  const state = rangeHighlights.get(layer);
  if (!state) return;
  rangeHighlights.delete(layer);
  const { registry, normal, selected } = state;
  if (normal.size + selected.size === state.rangeCount) {
    if (registry.get(matchHighlightName) === normal) registry.delete(matchHighlightName);
    if (registry.get(activeHighlightName) === selected) registry.delete(activeHighlightName);
    normal.clear();
    selected.clear();
    return;
  }
  for (const pieces of state.pieces.values()) for (const piece of pieces) {
    normal.delete(piece);
    selected.delete(piece);
  }
}

/** Paint dense results without replacing any of PDF.js's selectable text. */
export function highlightPdfRanges(layer: TextLayer, offsets: readonly number[], matches: readonly PdfTextMatch[],
  active?: PdfTextMatch): PdfRangeHighlights | undefined {
  let state = rangeHighlights.get(layer);
  if (state?.matches !== matches) {
    const { textDivs, textContentItemsStr: runs } = layer;
    const appended = appendedMatchesStart(state?.matches, matches);
    const view = textDivs[0]?.ownerDocument.defaultView;
    if (!view) return;
    if (!state || !appended) {
      releasePdfTextHighlights(layer);
      if (matches.length < denseHighlightCount) return;
      const registry = view.CSS?.highlights;
      if (!registry || typeof view.Highlight !== 'function' || typeof view.StaticRange !== 'function') return;
      // Dense custom highlights take longer to register in Firefox and to paint in WebKit.
      if (!/\b(?:Headless)?Chrom(?:e|ium)\//.test(view.navigator.userAgent)) return;
      highlightPdfText(layer, offsets, []);
      const normal = registry.get(matchHighlightName) ?? new view.Highlight();
      const selected = registry.get(activeHighlightName) ?? new view.Highlight();
      state = { matches, pieces: new Map(), rangeCount: 0, registry, normal, selected };
    }
    const { registry, normal, selected, pieces } = state;
    let first = 0;
    for (let hit = appended; hit < matches.length; hit++) {
      const match = matches[hit];
      first = firstMatchRun(runs, offsets, textDivs.length, match.start, first);
      for (let i = first; i < textDivs.length && offsets[i] < match.end; i++) {
        const node = textDivs[i].firstChild;
        if (!node || node.nodeType !== 3) continue;
        const startOffset = Math.max(0, match.start - offsets[i]);
        const endOffset = Math.min(node.textContent!.length, match.end - offsets[i]);
        if (endOffset <= startOffset) continue;
        const range = new view.StaticRange({ startContainer: node, startOffset, endContainer: node, endOffset });
        const existing = pieces.get(match);
        if (existing) existing.push(range);
        else pieces.set(match, [range]);
        normal.add(range);
        state.rangeCount++;
      }
    }
    if (!state.rangeCount) return;
    if (!registry.has(matchHighlightName)) registry.set(matchHighlightName, normal);
    if (!registry.has(activeHighlightName)) registry.set(activeHighlightName, selected);
    state.matches = matches;
    if (!appended) rangeHighlights.set(layer, state);
  }
  const current = active && state.pieces.get(active);
  if (!current) active = undefined;
  if (state.active === active) return state;
  for (const range of state.active ? state.pieces.get(state.active) ?? [] : []) {
    state.selected.delete(range);
    state.normal.add(range);
  }
  for (const range of current || []) {
    state.normal.delete(range);
    state.selected.add(range);
  }
  state.active = active;
  state.range = undefined;
  const first = current && current[0];
  if (first) {
    // Scroll to the first piece of a multi-line match.
    const target = first.startContainer.ownerDocument!.createRange();
    target.setStart(first.startContainer, first.startOffset);
    target.setEnd(first.endContainer, first.endOffset);
    state.range = target;
  }
  return state;
}
