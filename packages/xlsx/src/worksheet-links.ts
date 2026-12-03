import { parseSheetRange } from './columns';
import { RowRangeIndex } from './row-range-index';
import type { ParsedMerge, ParsedWorkbook, ParsedWorksheetHyperlink, WorksheetHyperlink } from './types';
import { decodePlainXmlText, readPath, toArray } from './xml-values';

export type WorksheetLinkRecord = ParsedWorksheetHyperlink | (ParsedMerge & {
  id: string;
  location?: string;
  tooltip?: string;
  display?: string;
});

type LinkRelationship = { type?: string; target: string; external?: boolean };

const isHyperlinkType = (type: string | undefined) => type === 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'
  || type === 'http://purl.oclc.org/ooxml/officeDocument/relationships/hyperlink';

export function appendWorksheetLinks(links: WorksheetLinkRecord[], entries: unknown): void {
  for (const entry of toArray(entries)) {
    const ref = readPath(entry, ['ref']);
    const range = typeof ref === 'string' && parseSheetRange(ref);
    if (!range) continue;
    const id = attribute(entry, 'r:id'), location = attribute(entry, 'location');
    const tooltip = attribute(entry, 'tooltip'), display = attribute(entry, 'display');
    if (id) links.push({ ...range, id, location, tooltip, display });
    else if (location) links.push({ ...range, tooltip, display, location });
  }
}

// Common internal hyperlinks are self-closing and carry only unqualified attributes.
export function appendInternalLinkBatch(links: WorksheetLinkRecord[], batch: string, tag: string): boolean {
  const opening = /[ \t\r\n]*<([^\s<>/]+)/y;
  const attribute = /[ \t\r\n]+(ref|location|tooltip|display)[ \t\r\n]*=[ \t\r\n]*(?:"([^"\t\r\n]*)"|'([^'\t\r\n]*)')/y;
  const end = /[ \t\r\n]*\/>/y;
  let offset = 0;
  const initialLength = links.length;
  while (offset < batch.length) {
    opening.lastIndex = offset;
    if (opening.exec(batch)?.[1] !== tag) break;
    attribute.lastIndex = opening.lastIndex;
    const values: { ref?: string; location?: string; tooltip?: string; display?: string } = {};
    let position = attribute.lastIndex;
    for (let match; (match = attribute.exec(batch));) {
      const value = decodePlainXmlText(match[2] ?? match[3]);
      if (value === undefined) break;
      values[match[1] as keyof typeof values] = value || undefined;
      position = attribute.lastIndex;
    }
    end.lastIndex = position;
    if (!end.test(batch)) break;
    offset = end.lastIndex;
    const { ref, location, tooltip, display } = values;
    const range = ref && parseSheetRange(ref);
    if (range && location) links.push({ ...range, tooltip, display, location });
  }
  if (offset === batch.length) return true;
  links.length = initialLength;
  return false;
}

function attribute(node: unknown, name: string): string | undefined {
  const value = readPath(node, [name]);
  return typeof value === 'string' && value ? value : undefined;
}

function openableLink(target: string, location?: string): string | undefined {
  if (/[\u0000-\u001f\u007f]/.test(target)) return;
  target = target.trim();
  if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(target)) return;
  try {
    const url = new URL(target);
    if (location) url.hash = location;
    return url.href;
  } catch { return undefined; }
}

export function formulaWorksheetLink(target: string | undefined): WorksheetHyperlink | undefined {
  if (target?.startsWith('#') && target.length > 1) return { location: target.slice(1) };
  const href = target && openableLink(target);
  if (href) return { href };
}

export function resolveWorksheetLinks(links: readonly WorksheetLinkRecord[],
  relationships?: ReadonlyMap<string, LinkRelationship | null>): ParsedWorksheetHyperlink[] {
  const resolved: ParsedWorksheetHyperlink[] = [];
  for (const link of links) {
    if (!('id' in link)) {
      resolved.push(link);
      continue;
    }
    const { id, location, ...range } = link;
    const relationship = relationships?.get(id);
    if (!relationship?.external || !isHyperlinkType(relationship.type)) continue;
    const href = openableLink(relationship.target, location);
    if (href) resolved.push({ ...range, href });
  }
  return resolved;
}

const indexes = new WeakMap<readonly ParsedWorksheetHyperlink[], RowRangeIndex<ParsedWorksheetHyperlink>>();

export function worksheetLinkAt(links: readonly ParsedWorksheetHyperlink[], row: number, column: number): ParsedWorksheetHyperlink | undefined {
  let index = indexes.get(links);
  if (!index) {
    index = new RowRangeIndex(links.slice());
    indexes.set(links, index);
  }
  let link: ParsedWorksheetHyperlink | undefined;
  index.forEach(row, row, candidate => { link ??= candidate; }, [column, column]);
  return link;
}

function readLocation(location: string) {
  const value = location.trim().replace(/^[=#]/, '');
  // Excel quotes sheet names with apostrophes and doubles apostrophes inside them.
  const qualified = /^(?:'((?:[^']|'')+)'|([^!'\[\]]+))!(.+)$/.exec(value);
  return qualified ? { sheet: qualified[1]?.replace(/''/g, "'") ?? qualified[2], ref: qualified[3] } : { ref: value };
}

export function worksheetLinkDestination(workbook: ParsedWorkbook, current: number, location: string) {
  const findSheet = (name: string) => workbook.sheets.findIndex(sheet => sheet.name.toUpperCase() === name.toUpperCase());
  const target = readLocation(location);
  let index = target.sheet === undefined ? current : findSheet(target.sheet);
  if (index < 0) return;
  let range = parseSheetRange(target.ref);
  if (!range) {
    const name = target.ref.toUpperCase(), sheet = workbook.sheets[index].name.toUpperCase();
    const local = workbook.definedNames?.find(entry => entry.name.toUpperCase() === name && entry.sheet?.toUpperCase() === sheet);
    const definition = local ?? workbook.definedNames?.find(entry => entry.name.toUpperCase() === name && !entry.sheet);
    if (!definition) return;
    const reference = readLocation(definition.formula);
    if (reference.sheet !== undefined) index = findSheet(reference.sheet);
    range = parseSheetRange(reference.ref);
  }
  if (range && index >= 0) return { index, row: range.firstRow, column: range.firstColumn };
}
