import { parseSheetRange } from './columns';
import { readColorScale, readDataBar, readDataBarPresentation, readDataBarSettings, readIconSet, resolveDataBar } from './conditional-visual-rules';
import { MAX_FORMULA_LENGTH } from './formula-reader';
import { readTextValue } from './rich-text';
import { readDifferentialStyle, type colorReader, type DifferentialStyleLookup } from './style-appearance';
import type { ConditionalComparison, ParsedCondition, ParsedConditionalRule, ParsedDataBar, ParsedMerge } from './types';
import { readLocalPath, readPath, toArray } from './xml-values';

const comparisons = new Map<string, ConditionalComparison>([
  ['equal', '='], ['notEqual', '<>'], ['lessThan', '<'], ['lessThanOrEqual', '<='], ['greaterThan', '>'],
  ['greaterThanOrEqual', '>='], ['between', 'between'], ['notBetween', 'notBetween']
]);

type ReadColor = ReturnType<typeof colorReader>;
export const conditionalFormatExtensionUri = '{78c0d931-6437-407d-a8ee-f0aad7539e65}';
const ruleExtensionUri = '{b025f937-c7b1-47d3-b67f-a62eff666e3e}';
const isTrue = (value: unknown) => value === '1' || value === 'true';
const visualTypes = new Set(['colorScale', 'dataBar', 'iconSet']);
const textRuleTypes = new Set(['containsText', 'notContainsText', 'beginsWith', 'endsWith']);
const predicateRuleTypes = new Set([...textRuleTypes,
  'containsBlanks', 'notContainsBlanks', 'containsErrors', 'notContainsErrors']);

function readCondition(entry: unknown, color: ReadColor, rightToLeft: boolean,
  extension = false): ParsedCondition | 'unsupported' | undefined {
  const savedType = readPath(entry, ['type']);
  const usesSavedPredicate = typeof savedType === 'string' && predicateRuleTypes.has(savedType);
  const read = extension ? readLocalPath : readPath;
  const savedPredicate = usesSavedPredicate ? read(entry, [extension ? 'f' : 'formula']) : undefined;
  const type = extension && savedPredicate !== undefined ? 'expression' : savedType;
  const baseFormula = !extension && usesSavedPredicate ? readTextValue(savedPredicate).trim() : '';
  const predicate = baseFormula && baseFormula.length <= MAX_FORMULA_LENGTH ? { formula: baseFormula } : undefined;
  switch (type) {
    case 'cellIs': case 'expression': {
      const formulas = toArray(read(entry, [extension ? 'f' : 'formula'])).map(formula => readTextValue(formula).trim());
      if (formulas.some(formula => !formula || formula.length > MAX_FORMULA_LENGTH)) return undefined;
      if (type === 'expression') {
        // Excel can save the text operand after the predicate in an x14 text rule.
        const hasTextOperand = extension && typeof savedType === 'string' && textRuleTypes.has(savedType);
        if (formulas.length === 1 || (hasTextOperand && formulas.length === 2)) return { type, formula: formulas[0] };
        return undefined;
      }
      const operator = comparisons.get(String(readPath(entry, ['operator'])));
      if (!operator || formulas.length !== (operator === 'between' || operator === 'notBetween' ? 2 : 1)) return undefined;
      return { type, operator, formulas };
    }
    case 'containsText': case 'notContainsText': case 'beginsWith': case 'endsWith': {
      const text = readPath(entry, ['text']);
      if (typeof text === 'string' && text.length <= 255) return { type, text, ...predicate };
      return predicate && { type: 'expression', ...predicate };
    }
    case 'top10': {
      const raw = readPath(entry, ['rank']);
      const percent = isTrue(readPath(entry, ['percent']));
      if (typeof raw !== 'string' || !/^\+?\d+$/.test(raw)) return undefined;
      const rank = Number(raw);
      if (percent ? rank > 100 : rank < 1 || rank > 1000) return undefined;
      return { type, rank, bottom: isTrue(readPath(entry, ['bottom'])), percent };
    }
    case 'aboveAverage': {
      const above = readPath(entry, ['aboveAverage']);
      const raw = readPath(entry, ['stdDev']) ?? '0';
      if (typeof raw !== 'string' || !/^[+-]?\d+$/.test(raw)) return undefined;
      const deviations = Number(raw);
      if (deviations < -0x80000000 || deviations > 0x7fffffff) return undefined;
      return { type, above: above === undefined || isTrue(above), equal: isTrue(readPath(entry, ['equalAverage'])), deviations };
    }
    case 'timePeriod': {
      const period = readPath(entry, ['timePeriod']);
      switch (period) {
        case 'yesterday': case 'today': case 'tomorrow': case 'last7Days':
        case 'lastWeek': case 'thisWeek': case 'nextWeek': case 'lastMonth': case 'thisMonth': case 'nextMonth':
          return { type, period };
        default: return undefined;
      }
    }
    case 'containsBlanks': case 'notContainsBlanks': case 'containsErrors': case 'notContainsErrors':
      return { type, ...predicate };
    case 'duplicateValues': case 'uniqueValues':
      return { type };
    case 'colorScale': return readColorScale(read(entry, ['colorScale']), color, extension);
    case 'dataBar': return readDataBar(read(entry, ['dataBar']), color, rightToLeft, extension);
    case 'iconSet': return readIconSet(read(entry, ['iconSet']), extension);
    default: return type ? 'unsupported' : undefined;
  }
}

function readActiveFormula(rule: unknown): string | false | undefined {
  const node = readLocalPath(rule, ['f']);
  if (node === undefined) return isTrue(readPath(rule, ['activePresent'])) ? false : undefined;
  const formula = readTextValue(node).trim();
  return formula.length > 0 && formula.length <= MAX_FORMULA_LENGTH ? formula : false;
}

interface LinkedDataBar {
  settings: ReturnType<typeof readDataBarSettings>;
  formula: ReturnType<typeof readActiveFormula>;
}

interface LinkedBaseDataBar {
  rule: Omit<ParsedConditionalRule, 'condition'>;
  legacy: ParsedDataBar | ReturnType<typeof readDataBarPresentation>;
  id: string;
  order: number;
}

function linkedDataBarId(rule: unknown): string | undefined {
  for (const extension of toArray(readPath(rule, ['extLst', 'ext']))) {
    if (String(readPath(extension, ['uri'])).toLowerCase() !== ruleExtensionUri) continue;
    const id = readTextValue(readLocalPath(extension, ['id'])).trim();
    if (id) return id.toLowerCase();
  }
}

function readRanges(ref: string) {
  const ranges: ParsedMerge[] = [];
  for (const [token] of ref.matchAll(/\S+/g)) {
    const range = parseSheetRange(token);
    if (!range) return;
    ranges.push(range);
  }
  return ranges.length ? ranges : undefined;
}

function geometryKey(ranges: ParsedConditionalRule['ranges']): number | string {
  const first = ranges[0];
  if (ranges.length === 1 && first.firstRow === first.lastRow && first.firstColumn === first.lastColumn) {
    return (first.firstRow - 1) * 16_384 + first.firstColumn - 1;
  }
  let key = '';
  // Each rectangle uses five code units, including the upper four bits of each zero-based row.
  for (const { firstRow, lastRow, firstColumn, lastColumn } of ranges) {
    const top = firstRow - 1, bottom = lastRow - 1;
    key += String.fromCharCode(top & 0xffff, bottom & 0xffff, ((top >>> 16) << 4) | (bottom >>> 16), firstColumn, lastColumn);
  }
  return key;
}

function collectPreviewRules() {
  type RuleKey = ParsedConditionalRule | string;
  type RuleGroup = {
    ranges: ParsedConditionalRule['ranges'];
    firstKey?: RuleKey;
    first?: ParsedConditionalRule;
    additional?: Map<RuleKey, ParsedConditionalRule>;
  };
  const byGeometry = new Map<number | string, RuleGroup>();
  const byRange = new WeakMap<ParsedConditionalRule['ranges'], RuleGroup>();
  const byAppearance = new Map<string, ParsedConditionalRule>();
  const rules = new Map<ParsedConditionalRule, number>();
  let next = 0;
  return {
    add(rule: ParsedConditionalRule, order = next++) {
      let group = byRange.get(rule.ranges);
      if (!group) {
        const geometry = geometryKey(rule.ranges);
        group = byGeometry.get(geometry);
        if (!group) {
          group = { ranges: rule.ranges };
          byGeometry.set(geometry, group);
        }
        byRange.set(rule.ranges, group);
      }
      const signature = JSON.stringify([rule.condition, rule.style, rule.activeFormula, rule.stopIfTrue]);
      let shared = byAppearance.get(signature);
      if (shared) {
        rule.condition = shared.condition;
        if (shared.style) rule.style = shared.style;
      } else if (byAppearance.size < 4096) {
        // Reuse the contents across targets without keeping another full index of unique rules.
        byAppearance.set(signature, rule);
        shared = rule;
      }
      const key = shared ?? signature;
      const first = group.firstKey === undefined || group.firstKey === key;
      const existing = first ? group.first : group.additional?.get(key);
      if (existing && (existing.priority < rule.priority
        || (existing.priority === rule.priority && rules.get(existing)! <= order))) return;
      if (existing) rules.delete(existing);
      rule.ranges = group.ranges;
      if (first) {
        group.firstKey = key;
        group.first = rule;
      } else (group.additional ??= new Map()).set(key, rule);
      rules.set(rule, order);
    },
    values: () => rules.keys(),
    finish: () => [...rules.keys()].sort((a, b) => a.priority - b.priority || rules.get(a)! - rules.get(b)!)
  };
}

function collectRules(preview: boolean) {
  if (preview) return collectPreviewRules();
  const rules: ParsedConditionalRule[] = [];
  return { add: (rule: ParsedConditionalRule, _order?: number) => { rules.push(rule); },
    values: () => rules.values(), finish: () => rules.sort((a, b) => a.priority - b.priority) };
}

interface ConditionalRuleGroup {
  group: unknown;
  entries: Iterable<unknown[]> | AsyncIterable<unknown[]>;
}
export type ConditionalRuleBatches = (group: unknown) => AsyncIterable<ConditionalRuleGroup> | undefined;

export function rightToLeftConditionalRules(worksheet: unknown): boolean {
  return isTrue(readPath(toArray(readPath(worksheet, ['sheetViews', 'sheetView']))[0], ['rightToLeft']));
}

export function createBaseConditionalRules(styles: DifferentialStyleLookup | undefined, color: ReadColor,
  rightToLeft: boolean, preview: boolean) {
  const result = collectRules(preview);
  const deferred: LinkedBaseDataBar[] = [];
  let invalid = 0, unsupported = 0, nextOrder = 0;

  function addLinked({ rule, legacy, id, order }: LinkedBaseDataBar, linkedBars: Map<string, LinkedDataBar>) {
    let condition = 'type' in legacy ? legacy : undefined;
    const extension = linkedBars.get(id);
    if (extension) {
      const { settings, formula } = extension;
      const resolved = resolveDataBar(settings, legacy);
      if (resolved && formula !== false) {
        condition = resolved;
        if (formula) rule.activeFormula = formula;
      } else if (condition) invalid++;
      if (condition) linkedBars.delete(id);
    }
    if (condition) result.add({ ...rule, condition }, order);
    else invalid++;
  }

  function group(node: unknown, linkedBars?: Map<string, LinkedDataBar>) {
    const ranges = readRanges(String(readPath(node, ['sqref']) ?? ''));
    return (entries: unknown[]) => {
      if (!ranges) { invalid += entries.length; return; }
      for (const entry of entries) {
        const condition = readCondition(entry, color, rightToLeft);
        if (condition === 'unsupported') { unsupported++; continue; }
        const priority = Number(readPath(entry, ['priority']));
        const dxf = readPath(entry, ['dxfId']);
        const style = typeof dxf === 'string' && /^\d+$/.test(dxf) ? styles?.(Number(dxf)) : undefined;
        if (!Number.isSafeInteger(priority) || priority < 1 || (dxf !== undefined && !style)) {
          invalid++;
          continue;
        }
        const order = nextOrder++;
        const rule = { ranges, priority, stopIfTrue: isTrue(readPath(entry, ['stopIfTrue'])), ...(style ? { style } : {}) };
        const baseBar = condition?.type === 'dataBar' ? condition : undefined;
        const id = linkedBars?.size !== 0 && (baseBar || (!condition && readPath(entry, ['type']) === 'dataBar'))
          ? linkedDataBarId(entry) : undefined;
        if (id) {
          // A valid x14 bar supplies its own thresholds. Legacy color and visibility still apply.
          const legacy = baseBar ?? readDataBarPresentation(readPath(entry, ['dataBar']), color);
          const pending = { rule, legacy, id, order };
          if (linkedBars) addLinked(pending, linkedBars);
          else deferred.push(pending);
        } else if (condition) result.add({ ...rule, condition }, order);
        else invalid++;
      }
    };
  }

  return {
    group, rightToLeft,
    resolveBars(linkedBars: Map<string, LinkedDataBar>) {
      for (const pending of deferred) addLinked(pending, linkedBars);
      deferred.length = 0;
    },
    finish(standalone: Iterable<ParsedConditionalRule> | undefined, warnings: string[], sheet: string, extraInvalid: number, extraUnsupported: number) {
      // Equal priorities keep base rules before standalone extensions.
      for (const rule of standalone ?? []) result.add(rule, nextOrder++);
      invalid += extraInvalid;
      unsupported += extraUnsupported;
      if (invalid) warnings.push(`Ignored ${invalid} invalid conditional formatting rules in sheet ${sheet}.`);
      if (unsupported) warnings.push(`Skipped ${unsupported} unsupported conditional formatting rules in sheet ${sheet}.`);
      return result.finish();
    }
  };
}

async function* ruleGroups(groups: unknown[], extended: boolean, batches?: ConditionalRuleBatches): AsyncIterable<ConditionalRuleGroup> {
  const read = extended ? readLocalPath : readPath;
  for (const group of groups) {
    const loaded = batches?.(group);
    if (loaded) yield* loaded;
    else yield { group, entries: [toArray(read(group, ['cfRule']))] };
  }
}

export function createExtendedConditionalRules(color: ReadColor, rightToLeft: boolean, preview: boolean) {
  const linkedBars = new Map<string, LinkedDataBar>();
  let standalone: ReturnType<typeof collectRules> | undefined;
  let invalid = 0, unsupported = 0;

  const rangesFor = (node: unknown) => readRanges(readTextValue(readLocalPath(node, ['sqref'])));
  const add = (rule: ParsedConditionalRule) => { (standalone ??= collectRules(preview)).add(rule); };

  function read(entries: unknown[], ranges: ParsedConditionalRule['ranges'] | undefined,
    addRule: (rule: ParsedConditionalRule) => void) {
    for (const entry of entries) {
      const savedPriority = readPath(entry, ['priority']);
      if (savedPriority === undefined) {
        const id = readPath(entry, ['id']);
        if (readPath(entry, ['type']) === 'dataBar' && typeof id === 'string' && id) {
          linkedBars.set(id.toLowerCase(), {
            settings: readDataBarSettings(readLocalPath(entry, ['dataBar']), color, rightToLeft, true),
            formula: readActiveFormula(entry)
          });
        }
        continue;
      }
      const priority = Number(savedPriority);
      const condition = readCondition(entry, color, rightToLeft, true);
      if (condition === 'unsupported') { unsupported++; continue; }
      const visual = condition && visualTypes.has(condition.type);
      const activeFormula = visual ? readActiveFormula(entry) : undefined;
      const dxf = readLocalPath(entry, ['dxf']);
      if (!ranges || !condition || activeFormula === false || !Number.isSafeInteger(priority) || priority < 1
        || (visual && dxf !== undefined)) { invalid++; continue; }
      const style = dxf === undefined ? undefined : readDifferentialStyle(dxf, color, readLocalPath);
      addRule({ ranges, priority, condition, stopIfTrue: isTrue(readPath(entry, ['stopIfTrue'])),
        ...(style ? { style } : {}), ...(activeFormula ? { activeFormula } : {}) });
    }
  }

  return {
    group(node: unknown) {
      const ranges = rangesFor(node);
      return (entries: unknown[]) => read(entries, ranges, add);
    },
    pendingGroup() {
      const unknownRanges: ParsedConditionalRule['ranges'] = [];
      const staged = collectRules(preview);
      let valid = 0;
      return {
        read: (entries: unknown[]) => read(entries, unknownRanges, rule => { valid++; staged.add(rule); }),
        finish(node: unknown) {
          const ranges = rangesFor(node);
          if (!ranges) { invalid += valid; return; }
          for (const rule of staged.values()) {
            rule.ranges = ranges;
            add(rule);
          }
        }
      };
    },
    linkedBars, rightToLeft,
    finish: () => ({ rules: standalone?.values(), invalid, unsupported })
  };
}

export async function readConditionalRules(document: unknown, styles: DifferentialStyleLookup | undefined,
  color: ReadColor, warnings: string[], sheet: string, preview = false, batches?: ConditionalRuleBatches,
  streamed?: ReturnType<typeof createBaseConditionalRules>, streamedExtensions?: ReturnType<typeof createExtendedConditionalRules>): Promise<ParsedConditionalRule[]> {
  const worksheet = readPath(document, ['worksheet']);
  const base = toArray(readPath(worksheet, ['conditionalFormatting']));
  const extensions = toArray(readPath(worksheet, ['extLst', 'ext']));
  if (!base.length && !extensions.length && !streamed && !streamedExtensions) return [];

  const rightToLeft = rightToLeftConditionalRules(worksheet);
  const result = streamed ?? createBaseConditionalRules(styles, color, rightToLeft, preview);
  const extended = streamedExtensions ?? createExtendedConditionalRules(color, rightToLeft, preview);
  for (const ext of extensions) {
    if (String(readPath(ext, ['uri'])).toLowerCase() !== conditionalFormatExtensionUri) continue;
    for await (const { group, entries } of ruleGroups(toArray(readLocalPath(ext, ['conditionalFormattings', 'conditionalFormatting'])), true, batches)) {
      const add = extended.group(group);
      for await (const batch of entries) add(batch);
    }
  }
  result.resolveBars(extended.linkedBars);
  for await (const { group, entries } of ruleGroups(base, false, batches)) {
    const add = result.group(group, extended.linkedBars);
    for await (const batch of entries) add(batch);
  }
  const { rules, invalid, unsupported } = extended.finish();
  return result.finish(rules, warnings, sheet, invalid, unsupported);
}
