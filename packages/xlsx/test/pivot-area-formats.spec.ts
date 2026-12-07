import { expect, test } from 'vitest';
import { appendPivotFormatRules, createPivotFormatPlan } from '../src/pivot-area-formats';

test('applies PivotTable group offsets and singleton subtotals across axis batches', () => {
  const x = (v: number) => ({ v: String(v) });
  const reference = (field: number, ...members: number[]) => ({ field: String(field), x: members.map(x) });
  const subtotal = (field: number, ...members: number[]) => ({
    ...reference(field, ...members), defaultSubtotal: '1', selected: '0'
  });
  const rule = (references: ReturnType<typeof reference>[], offset?: string) => ({
    dxfId: '0',
    pivotArea: { references: { reference: references }, ...(offset && { offset, dataOnly: '0', labelOnly: '1' }) }
  });
  const appearance = { color: '#990000' };
  const selectedSubtotal = { ...subtotal(3, 2), selected: '1' };
  const rules = appendPivotFormatRules({ format: [
    rule([subtotal(3, 0, 1, 2, 3), subtotal(2, 0)]),
    rule([selectedSubtotal, subtotal(2, 0)]),
    rule([subtotal(3, 3)], 'A256'),
    rule([reference(3, 4, 5)], 'IV2:IV3'),
    rule([subtotal(2, 0)], 'IV1')
  ] }, () => appearance);
  const plan = createPivotFormatPlan({
    firstRow: 5, lastRow: 21, firstColumn: 2, lastColumn: 7, firstDataColumn: 4, headerRows: 2,
    totalRows: 0, totalColumns: 0, showColumnHeaders: true, rowSubtotals: new Map(), columnSubtotals: new Map()
  }, rules, {}, [3, 0], [2, 1], []);
  const detail = (group: number) => ({ x: [x(group), x(0)] });
  const repeat = { r: '1', x: x(1) };
  const total = (group: number) => ({ t: 'default', x: x(group) });
  plan.rows.append({ i: [total(0)] });
  plan.rows.append({ i: [detail(0), detail(1), repeat, total(1), detail(2)] });
  plan.rows.append({ i: [total(2), detail(3), repeat, total(3), detail(4), repeat] });
  plan.rows.append({ i: [repeat, detail(5), repeat] });
  plan.columns.append({ i: [detail(0), total(0), detail(1), total(1)] });

  expect(plan.finish()).toEqual([
    { firstRow: 7, lastRow: 21, firstColumn: 4, lastColumn: 7, appearance, rowRuns: [7, 8, 11, 13, 16, 16], columnRuns: [5, 5] },
    { firstRow: 7, lastRow: 21, firstColumn: 4, lastColumn: 7, appearance, rowRuns: [13, 13], columnRuns: [5, 5] },
    { firstRow: 7, lastRow: 21, firstColumn: 2, lastColumn: 2, appearance, rowRuns: [16, 16], columnRuns: undefined },
    { firstRow: 7, lastRow: 21, firstColumn: 2, lastColumn: 2, appearance, rowRuns: [18, 19, 21, 21], columnRuns: undefined },
    { firstRow: 5, lastRow: 5, firstColumn: 4, lastColumn: 7, appearance, rowRuns: undefined, columnRuns: [5, 5] }
  ]);
});

test('selects an implicit PivotTable measure and prefers the saved group level', () => {
  const x = (v: number) => ({ v: String(v) });
  const rule = (member: number, measure: number) => ({
    dxfId: '0', pivotArea: { references: { reference: [
      { field: '0', x: x(member) }, { field: '4294967294', x: x(measure) }
    ] } }
  });
  const rules = appendPivotFormatRules({ format: [rule(0, 0), rule(1, 0), rule(1, 1)] }, () => ({ color: '#990000' }));
  const plan = createPivotFormatPlan({
    firstRow: 1, lastRow: 6, firstColumn: 1, lastColumn: 3, firstDataColumn: 3, headerRows: 1,
    totalRows: 0, totalColumns: 0, showColumnHeaders: true, rowSubtotals: new Map(), columnSubtotals: new Map()
  }, rules, { dataFields: { dataField: { fld: '2' } } }, [0, 1], [], []);
  plan.rows.append({ i: [{ x: [x(0), x(0)] }, { x: x(0) }] });
  plan.rows.append({ i: [{ r: '1', x: x(1) }, { x: [x(1), x(0)] }, { r: '1', x: x(1) }] });
  expect(plan.finish().map(format => format.rowRuns)).toEqual([[3, 3], [5, 6]]);
});
