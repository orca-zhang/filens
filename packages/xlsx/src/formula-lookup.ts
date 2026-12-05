import type { FormulaError, Scalar } from './formula-reader';
import { firstAfter } from './formula-array';
import { withFormulaRegexMatcher } from './formula-regex';
import { wildcardMatcher, wildcardSyntax } from './wildcard-matcher';

type Key = Exclude<Scalar, null>;
type LookupValue = Key | FormulaError | null;
export type VisitLookupKeys = (first: number, last: number, reverse: boolean,
  visit: (value: LookupValue, index: number) => false | void) => void;

function fold(value: Key): Key;
function fold(value: Scalar): Scalar;
function fold(value: Scalar): Scalar { return typeof value === 'string' ? value.toUpperCase() : value; }

function foldWildcardText(value: string): string {
  const uppercase = value.toUpperCase();
  if (uppercase.length === value.length) return uppercase;
  // Expanding a letter changes both exact equality and the width of a wildcard match.
  return Array.from(value, character => {
    const folded = character.toUpperCase();
    return folded.length === character.length ? folded : character;
  }).join('');
}
const compare = (left: Key, right: Key): number => left < right ? -1 : left > right ? 1 : 0;
const lookupOrder = (value: Scalar): number => value === null ? 3 : typeof value === 'boolean' ? 2 : typeof value === 'string' ? 1 : 0;

function compareLookupKeys(left: Scalar, right: Scalar, ordered: boolean): number {
  if (ordered) {
    const byType = compare(lookupOrder(left), lookupOrder(right));
    if (byType) return byType;
  }
  return left === null || right === null ? 0 : compare(left, right);
}

export function indexLookup(length: number, visit: VisitLookupKeys, reverse: boolean, matchMode = 0,
  normalize: (value: Scalar) => Scalar = fold): (key: Scalar) => number | undefined {
  const positions = new Map<Scalar, number>();
  let sorted: Key[] | undefined;
  let first = 0, last = length - 1;
  return key => {
    const needle = normalize(key);
    let found = positions.get(needle);
    if (found !== undefined) return found;
    if (first <= last) {
      // Extend the scan only as far as the first exact hit in search order.
      visit(first, last, reverse, (value, position) => {
        if (reverse) last = position - 1;
        else first = position + 1;
        if (typeof value === 'object' && (value !== null || !matchMode)) return;
        const candidate = normalize(value);
        if (!positions.has(candidate)) positions.set(candidate, position);
        if (candidate === needle) { found = position; return false; }
      });
      if (found !== undefined) return found;
      first = length;
    }
    if (!matchMode) return;
    // Blanks can match other blanks but are never approximate candidates for nonblank keys.
    sorted ??= Array.from(positions.keys()).filter(value => value !== null).sort((a, b) => compareLookupKeys(a, b, true));
    const insertion = firstAfter(sorted.length, i => compareLookupKeys(sorted![i], needle, true) < 0);
    return positions.get(sorted[insertion - Number(matchMode === -1)]);
  };
}

export function tableLookup(length: number, visit: () => VisitLookupKeys, indexed: boolean) {
  let exact: ReturnType<typeof indexLookup> | undefined;
  return (key: Key, approximate: boolean) => {
    if (indexed && !approximate && (typeof key !== 'string' || !wildcardSyntax.test(key))) {
      exact ??= indexLookup(length, visit(), false, 0, value => typeof value === 'string' ? foldWildcardText(value) : value);
      return exact(key);
    }
    return findLookupIndex(key, length, visit(), approximate ? -1 : 2, approximate ? 2 : 1, approximate);
  };
}

export function findLookupIndex(key: Scalar, length: number, visit: VisitLookupKeys,
  matchMode: number, searchMode: number, legacyTable = false): number | undefined {
  const ordered = !legacyTable && Math.abs(matchMode) === 1;
  if (key === null && !ordered) return findBlank(length, visit, searchMode === -1);
  if (matchMode === 3) {
    return withFormulaRegexMatcher(typeof key === 'boolean' ? (key ? 'TRUE' : 'FALSE') : String(key), matches => {
      let selected: number | undefined;
      visit(0, length - 1, searchMode === -1, (value, index) => {
        if (typeof value === 'object') return;
        const input = typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value);
        if (!matches(input)) return;
        selected = index;
        return false;
      });
      return selected;
    });
  }
  const needle = matchMode === 2 && typeof key === 'string' ? foldWildcardText(key) : fold(key);
  const pattern = matchMode === 2 && typeof needle === 'string' ? wildcardMatcher(needle) : undefined;
  if (!pattern && Math.abs(searchMode) === 2) {
    return findSorted(needle, length, visit, matchMode, searchMode === 2, legacyTable ? 'table' : 'modern');
  }
  let selected: number | undefined, closest: Scalar | undefined;
  visit(0, length - 1, searchMode === -1, (value, index) => {
    if (!canCompareKey(value, needle, ordered)) return;
    const candidate = pattern ? foldWildcardText(value as string) : fold(value);
    const relation = compareLookupKeys(candidate, needle, ordered);
    if (pattern ? pattern(candidate as string) : relation === 0) {
      selected = index;
      return false;
    }
    if (relation === matchMode && (closest === undefined || compareLookupKeys(closest, candidate, ordered) === matchMode)) {
      closest = candidate;
      selected = index;
    }
  });
  return selected;
}

export function findLegacyLookupIndex(key: Key, length: number, visit: VisitLookupKeys, ascending = true): number | undefined {
  const needle = fold(key);
  if (!ascending) {
    let withinBounds = false;
    // A descending MATCH stops when its first comparable key is already below the lookup value.
    visit(0, length - 1, false, value => {
      if (!canCompareKey(value, needle, false)) return;
      withinBounds = compareLookupKeys(fold(value), needle, false) >= 0;
      return false;
    });
    if (!withinBounds) return undefined;
  }
  return findSorted(needle, length, visit, ascending ? -1 : 1, ascending, 'legacy');
}

function canCompareKey(value: LookupValue, key: Scalar, ordered: boolean): value is Scalar {
  if (typeof value === 'object') return value === null && key === null;
  return ordered || typeof value === typeof key;
}

function findBlank(length: number, visit: VisitLookupKeys, reverse: boolean): number | undefined {
  let index = reverse ? length - 1 : 0;
  visit(0, length - 1, reverse, (value, occupied) => {
    if (index !== occupied || value === null) return false;
    index += reverse ? -1 : 1;
  });
  return index >= 0 && index < length ? index : undefined;
}

function findSorted(key: Scalar, length: number, visit: VisitLookupKeys, matchMode: number,
  ascending: boolean, method: 'legacy' | 'table' | 'modern'): number | undefined {
  let low = 0, high = length, before: number | undefined, after: number | undefined, exact: number | undefined;
  const direction = ascending ? 1 : -1;
  const modern = method === 'modern';
  while (low < high) {
    // Legacy table formulas use the upper midpoint. MATCH, LOOKUP and modern lookups use the lower one.
    const mid = low + Math.floor((high - low - Number(method !== 'table')) / 2);
    let index: number | undefined, relation = 0;
    // Seek an occupied, comparable key near the midpoint without materializing gaps.
    visit(mid, high - 1, false, (value, position) => {
      if (!canCompareKey(value, key, modern)) return;
      index = position;
      relation = compareLookupKeys(fold(value), key, modern) * direction;
      return false;
    });
    if (index === undefined) high = mid;
    else if (relation === 0 && modern) return index;
    else if (relation <= 0) {
      if (method === 'legacy' && relation === 0) exact = index;
      before = index;
      low = index + 1;
    } else {
      after = index;
      high = mid;
    }
  }
  return exact ?? (matchMode === 0 || matchMode === 2 ? undefined : matchMode === direction ? after : before);
}
