import { describe, expect, it } from 'vitest';
import { evaluateNumbersFormula, type NumbersFormulaContext, type NumbersFormulaScalar } from '../src/parser/numbers-formula';

function makeContext(grid: Record<string, NumbersFormulaScalar>, row = 0, column = 0): NumbersFormulaContext {
  return {
    row,
    column,
    getCellValue(r, c) {
      return grid[`${r},${c}`] ?? null;
    }
  };
}

describe('Numbers TSCE.FormulaArchive AST evaluator', () => {
  it('evaluates arithmetic, negation, percent, concatenation, and comparisons', () => {
    const ctx = makeContext({ '0,0': 20, '0,1': 5 });

    // (A1 + B1) * 10% = 2.5
    expect(
      evaluateNumbersFormula(
        {
          ASTNodeArray: {
            ASTNode: [
              { ASTNodeType: 31, ASTRow: { row: 0, absolute: true }, ASTColumn: { column: 0, absolute: true } },
              { ASTNodeType: 31, ASTRow: { row: 0, absolute: true }, ASTColumn: { column: 1, absolute: true } },
              { ASTNodeType: 1 }, // +
              { ASTNodeType: 17, ASTNumberNodeNumber: 10 },
              { ASTNodeType: 15 }, // %
              { ASTNodeType: 3 } // *
            ]
          }
        },
        ctx
      )
    ).toEqual({ ok: true, value: 2.5 });

    // "Q" & "4"
    expect(
      evaluateNumbersFormula(
        {
          ASTNodeArray: {
            ASTNode: [
              { ASTNodeType: 19, ASTStringNodeString: 'Q' },
              { ASTNodeType: 19, ASTStringNodeString: '4' },
              { ASTNodeType: 6 } // &
            ]
          }
        },
        ctx
      )
    ).toEqual({ ok: true, value: 'Q4' });
  });

  it('evaluates relative cell references, COLON ranges, COLON_TRACT ranges, and aggregate functions', () => {
    const ctx = makeContext({
      '0,0': 10,
      '1,0': 20,
      '2,0': 30,
      '3,0': null,
      '0,1': 'note'
    }, 4, 0);

    // SUM(relative -4..relative -2) = 60
    expect(
      evaluateNumbersFormula(
        {
          ASTNodeArray: {
            ASTNode: [
              { ASTNodeType: 31, ASTRow: { row: -4, absolute: false }, ASTColumn: { column: 0, absolute: false } },
              { ASTNodeType: 31, ASTRow: { row: -2, absolute: false }, ASTColumn: { column: 0, absolute: false } },
              { ASTNodeType: 32 }, // :
              { ASTNodeType: 16, ASTFunctionNodeIndex: 177, ASTFunctionNodeNumArgs: 1 } // SUM
            ]
          }
        },
        ctx
      )
    ).toEqual({ ok: true, value: 60 });

    // AVERAGE via COLON_TRACT_NODE (rows 0..3, col 0 -> skips null -> 20)
    expect(
      evaluateNumbersFormula(
        {
          ASTNodeArray: {
            ASTNode: [
              {
                ASTNodeType: 68,
                ASTColonTract: {
                  absoluteRow: [{ rangeBegin: 0, rangeEnd: 3 }],
                  absoluteColumn: [{ rangeBegin: 0, rangeEnd: 0 }]
                }
              },
              { ASTNodeType: 16, ASTFunctionNodeIndex: 15, ASTFunctionNodeNumArgs: 1 } // AVERAGE
            ]
          }
        },
        ctx
      )
    ).toEqual({ ok: true, value: 20 });

    // COUNTBLANK(0..3, col 0) = 1
    expect(
      evaluateNumbersFormula(
        {
          ASTNodeArray: {
            ASTNode: [
              {
                ASTNodeType: 68,
                ASTColonTract: {
                  absoluteRow: [{ rangeBegin: 0, rangeEnd: 3 }],
                  absoluteColumn: [{ rangeBegin: 0, rangeEnd: 0 }]
                }
              },
              { ASTNodeType: 16, ASTFunctionNodeIndex: 35, ASTFunctionNodeNumArgs: 1 } // COUNTBLANK
            ]
          }
        },
        ctx
      )
    ).toEqual({ ok: true, value: 1 });
  });

  it('evaluates IF, IFERROR, math, and text functions with safe division-by-zero handling', () => {
    const ctx = makeContext({ '0,0': 10, '0,1': 0 });

    // IFERROR(A1 / B1, -1) -> -1
    expect(
      evaluateNumbersFormula(
        {
          ASTNodeArray: {
            ASTNode: [
              { ASTNodeType: 31, ASTRow: { row: 0, absolute: true }, ASTColumn: { column: 0, absolute: true } },
              { ASTNodeType: 31, ASTRow: { row: 0, absolute: true }, ASTColumn: { column: 1, absolute: true } },
              { ASTNodeType: 4 }, // /
              { ASTNodeType: 17, ASTNumberNodeNumber: 1 },
              { ASTNodeType: 13 }, // unary -
              { ASTNodeType: 16, ASTFunctionNodeIndex: 85, ASTFunctionNodeNumArgs: 2 } // IFERROR
            ]
          }
        },
        ctx
      )
    ).toEqual({ ok: true, value: -1 });

    // Direct 10 / 0 -> #DIV/0!
    expect(
      evaluateNumbersFormula(
        {
          ASTNodeArray: {
            ASTNode: [
              { ASTNodeType: 17, ASTNumberNodeNumber: 10 },
              { ASTNodeType: 17, ASTNumberNodeNumber: 0 },
              { ASTNodeType: 4 }
            ]
          }
        },
        ctx
      )
    ).toEqual({ ok: false, error: '#DIV/0!' });

    // IF(A1 > 5, UPPER("ok"), "no") -> "OK"
    expect(
      evaluateNumbersFormula(
        {
          ASTNodeArray: {
            ASTNode: [
              { ASTNodeType: 31, ASTRow: { row: 0, absolute: true }, ASTColumn: { column: 0, absolute: true } },
              { ASTNodeType: 17, ASTNumberNodeNumber: 5 },
              { ASTNodeType: 7 }, // >
              { ASTNodeType: 19, ASTStringNodeString: 'ok' },
              { ASTNodeType: 16, ASTFunctionNodeIndex: 196, ASTFunctionNodeNumArgs: 1 }, // UPPER
              { ASTNodeType: 19, ASTStringNodeString: 'no' },
              { ASTNodeType: 16, ASTFunctionNodeIndex: 74, ASTFunctionNodeNumArgs: 3 } // IF
            ]
          }
        },
        ctx
      )
    ).toEqual({ ok: true, value: 'OK' });
  });

  it('evaluates SUMIF, COUNTIF, AVERAGEIF, SUMPRODUCT, VLOOKUP, INDEX and MATCH', () => {
    const ctx = makeContext({
      '0,0': 'Apple', '0,1': 10, '0,2': 2,
      '1,0': 'Apricot', '1,1': 25, '1,2': 3,
      '2,0': 'Banana', '2,1': 40, '2,2': 4
    });
    const colA = { ASTNodeType: 68, ASTColonTract: { absoluteRow: [{ rangeBegin: 0, rangeEnd: 2 }], absoluteColumn: [{ rangeBegin: 0, rangeEnd: 0 }] } };
    const colB = { ASTNodeType: 68, ASTColonTract: { absoluteRow: [{ rangeBegin: 0, rangeEnd: 2 }], absoluteColumn: [{ rangeBegin: 1, rangeEnd: 1 }] } };
    const colC = { ASTNodeType: 68, ASTColonTract: { absoluteRow: [{ rangeBegin: 0, rangeEnd: 2 }], absoluteColumn: [{ rangeBegin: 2, rangeEnd: 2 }] } };
    const tableAB = { ASTNodeType: 68, ASTColonTract: { absoluteRow: [{ rangeBegin: 0, rangeEnd: 2 }], absoluteColumn: [{ rangeBegin: 0, rangeEnd: 1 }] } };

    // SUMIF(A1:A3, "Ap*", B1:B3) = 35
    expect(evaluateNumbersFormula({
      ASTNodeArray: { ASTNode: [colA, { ASTNodeType: 19, ASTStringNodeString: 'Ap*' }, colB, { ASTNodeType: 16, ASTFunctionNodeIndex: 178, ASTFunctionNodeNumArgs: 3 }] }
    }, ctx)).toEqual({ ok: true, value: 35 });

    // COUNTIF(B1:B3, ">=25") = 2
    expect(evaluateNumbersFormula({
      ASTNodeArray: { ASTNode: [colB, { ASTNodeType: 19, ASTStringNodeString: '>=25' }, { ASTNodeType: 16, ASTFunctionNodeIndex: 36, ASTFunctionNodeNumArgs: 2 }] }
    }, ctx)).toEqual({ ok: true, value: 2 });

    // AVERAGEIF(A1:A3, "Ap*", B1:B3) = 17.5
    expect(evaluateNumbersFormula({
      ASTNodeArray: { ASTNode: [colA, { ASTNodeType: 19, ASTStringNodeString: 'Ap*' }, colB, { ASTNodeType: 16, ASTFunctionNodeIndex: 209, ASTFunctionNodeNumArgs: 3 }] }
    }, ctx)).toEqual({ ok: true, value: 17.5 });

    // SUMPRODUCT(B1:B3, C1:C3) = 10*2 + 25*3 + 40*4 = 255
    expect(evaluateNumbersFormula({
      ASTNodeArray: { ASTNode: [colB, colC, { ASTNodeType: 16, ASTFunctionNodeIndex: 179, ASTFunctionNodeNumArgs: 2 }] }
    }, ctx)).toEqual({ ok: true, value: 255 });

    // VLOOKUP("Banana", A1:B3, 2, FALSE) = 40
    expect(evaluateNumbersFormula({
      ASTNodeArray: { ASTNode: [{ ASTNodeType: 19, ASTStringNodeString: 'Banana' }, tableAB, { ASTNodeType: 17, ASTNumberNodeNumber: 2 }, { ASTNodeType: 18, ASTBooleanNodeBoolean: false }, { ASTNodeType: 16, ASTFunctionNodeIndex: 198, ASTFunctionNodeNumArgs: 4 }] }
    }, ctx)).toEqual({ ok: true, value: 40 });

    // INDEX(A1:B3, MATCH("Apricot", A1:A3, 0), 2) = 25
    expect(evaluateNumbersFormula({
      ASTNodeArray: {
        ASTNode: [
          tableAB,
          { ASTNodeType: 19, ASTStringNodeString: 'Apricot' }, colA, { ASTNodeType: 17, ASTNumberNodeNumber: 0 },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 115, ASTFunctionNodeNumArgs: 3 },
          { ASTNodeType: 17, ASTNumberNodeNumber: 2 },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 88, ASTFunctionNodeNumArgs: 3 }
        ]
      }
    }, ctx)).toEqual({ ok: true, value: 25 });
  });

  it('evaluates date, text, math, and modern logic functions (DATE, MID, SUBSTITUTE, SWITCH, ISERROR)', () => {
    const ctx = makeContext({});

    // YEAR(DATE(2026, 12, 10)) = 2026
    expect(evaluateNumbersFormula({
      ASTNodeArray: {
        ASTNode: [
          { ASTNodeType: 17, ASTNumberNodeNumber: 2026 },
          { ASTNodeType: 17, ASTNumberNodeNumber: 12 },
          { ASTNodeType: 17, ASTNumberNodeNumber: 10 },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 40, ASTFunctionNodeNumArgs: 3 },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 201, ASTFunctionNodeNumArgs: 1 }
        ]
      }
    }, ctx)).toEqual({ ok: true, value: 2026 });

    // SUBSTITUTE(TRIM("  hello   world  "), "world", "filens") = "hello filens"
    expect(evaluateNumbersFormula({
      ASTNodeArray: {
        ASTNode: [
          { ASTNodeType: 19, ASTStringNodeString: '  hello   world  ' },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 192, ASTFunctionNodeNumArgs: 1 },
          { ASTNodeType: 19, ASTStringNodeString: 'world' },
          { ASTNodeType: 19, ASTStringNodeString: 'filens' },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 176, ASTFunctionNodeNumArgs: 3 }
        ]
      }
    }, ctx)).toEqual({ ok: true, value: 'hello filens' });

    // SWITCH("b", "a", 1, "b", 2, 0) = 2
    expect(evaluateNumbersFormula({
      ASTNodeArray: {
        ASTNode: [
          { ASTNodeType: 19, ASTStringNodeString: 'b' },
          { ASTNodeType: 19, ASTStringNodeString: 'a' }, { ASTNodeType: 17, ASTNumberNodeNumber: 1 },
          { ASTNodeType: 19, ASTStringNodeString: 'b' }, { ASTNodeType: 17, ASTNumberNodeNumber: 2 },
          { ASTNodeType: 17, ASTNumberNodeNumber: 0 },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 379, ASTFunctionNodeNumArgs: 6 }
        ]
      }
    }, ctx)).toEqual({ ok: true, value: 2 });

    // ISERROR(1 / 0) = true
    expect(evaluateNumbersFormula({
      ASTNodeArray: {
        ASTNode: [
          { ASTNodeType: 17, ASTNumberNodeNumber: 1 },
          { ASTNodeType: 17, ASTNumberNodeNumber: 0 },
          { ASTNodeType: 4 },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 95, ASTFunctionNodeNumArgs: 1 }
        ]
      }
    }, ctx)).toEqual({ ok: true, value: true });
  });

  it('evaluates statistical, multi-criteria, financial, XLOOKUP, text, math, and date functions (105+ total)', () => {
    const ctx = makeContext({
      '0,0': 'East', '0,1': 'Q1', '0,2': 10,
      '1,0': 'East', '1,1': 'Q2', '1,2': 20,
      '2,0': 'West', '2,1': 'Q1', '2,2': 30,
      '3,0': 'East', '3,1': 'Q1', '3,2': 40
    });
    const range = (r0: number, r1: number, c0: number, c1: number) => ({
      ASTNodeType: 68,
      ASTColonTract: {
        absoluteRow: [{ rangeBegin: r0, rangeEnd: r1 }],
        absoluteColumn: [{ rangeBegin: c0, rangeEnd: c1 }]
      }
    });
    const num = (n: number) => ({ ASTNodeType: 17, ASTNumberNodeNumber: n });
    const str = (s: string) => ({ ASTNodeType: 19, ASTStringNodeString: s });
    const fn = (idx: number, argc: number) => ({ ASTNodeType: 16, ASTFunctionNodeIndex: idx, ASTFunctionNodeNumArgs: argc });
    const run = (nodes: Record<string, unknown>[]) =>
      evaluateNumbersFormula({ ASTNodeArray: { ASTNode: nodes } }, ctx);

    // SUMIFS(C1:C4, A1:A4, "East", B1:B4, "Q1") = 50
    expect(run([range(0, 3, 2, 2), range(0, 3, 0, 0), str('East'), range(0, 3, 1, 1), str('Q1'), fn(212, 5)]))
      .toEqual({ ok: true, value: 50 });
    // COUNTIFS(A1:A4, "East", B1:B4, "Q1") = 2
    expect(run([range(0, 3, 0, 0), str('East'), range(0, 3, 1, 1), str('Q1'), fn(211, 4)]))
      .toEqual({ ok: true, value: 2 });
    // AVERAGEIFS(C1:C4, A1:A4, "East", B1:B4, "Q1") = 25
    expect(run([range(0, 3, 2, 2), range(0, 3, 0, 0), str('East'), range(0, 3, 1, 1), str('Q1'), fn(210, 5)]))
      .toEqual({ ok: true, value: 25 });

    // STDEVP(C1:C4) = sqrt(125) ~= 11.1803398875, VAR(C1:C4) = 166.6667
    const stdevp = run([range(0, 3, 2, 2), fn(175, 1)]);
    expect(stdevp.ok).toBe(true);
    if (stdevp.ok) expect(stdevp.value as number).toBeCloseTo(Math.sqrt(125), 6);
    const sampleVar = run([range(0, 3, 2, 2), fn(200, 1)]);
    expect(sampleVar.ok).toBe(true);
    if (sampleVar.ok) expect(sampleVar.value as number).toBeCloseTo(500 / 3, 6);

    // LARGE(C1:C4, 2) = 30, SMALL(C1:C4, 2) = 20, RANK(20, C1:C4) = 3, PERCENTILE(C1:C4, 0.5) = 25
    expect(run([range(0, 3, 2, 2), num(2), fn(104, 2)])).toEqual({ ok: true, value: 30 });
    expect(run([range(0, 3, 2, 2), num(2), fn(170, 2)])).toEqual({ ok: true, value: 20 });
    expect(run([num(20), range(0, 3, 2, 2), fn(153, 2)])).toEqual({ ok: true, value: 3 });
    expect(run([range(0, 3, 2, 2), num(0.5), fn(139, 2)])).toEqual({ ok: true, value: 25 });

    // Financial: PMT(0.05/12, 12, 1200) ~= -102.7289, SLN(1000, 100, 9) = 100, NPV(0.1, 110, 121) = 200
    const pmt = run([num(0.05 / 12), num(12), num(1200), fn(142, 3)]);
    expect(pmt.ok).toBe(true);
    if (pmt.ok) expect(pmt.value as number).toBeCloseTo(-102.728978, 4);
    expect(run([num(1000), num(100), num(9), fn(169, 3)])).toEqual({ ok: true, value: 100 });
    const npv = run([num(0.1), num(110), num(121), fn(133, 3)]);
    expect(npv.ok).toBe(true);
    if (npv.ok) expect(npv.value as number).toBeCloseTo(200, 6);
    const fv = run([num(0.1), num(2), num(0), num(-100), fn(66, 4)]);
    expect(fv.ok).toBe(true);
    if (fv.ok) expect(fv.value as number).toBeCloseTo(121, 6);
    const pv = run([num(0.1), num(2), num(0), num(-121), fn(151, 4)]);
    expect(pv.ok).toBe(true);
    if (pv.ok) expect(pv.value as number).toBeCloseTo(100, 6);

    // XLOOKUP("West", A1:A4, C1:C4, -1) = 30; not-found returns -1
    expect(run([str('West'), range(0, 3, 0, 0), range(0, 3, 2, 2), num(-1), fn(381, 4)])).toEqual({ ok: true, value: 30 });
    expect(run([str('North'), range(0, 3, 0, 0), range(0, 3, 2, 2), num(-1), fn(381, 4)])).toEqual({ ok: true, value: -1 });

    // ROW() = 1, COLUMN() = 1
    expect(run([fn(162, 0)])).toEqual({ ok: true, value: 1 });
    expect(run([fn(28, 0)])).toEqual({ ok: true, value: 1 });

    // PROPER, TEXTJOIN, CHAR, CODE
    expect(run([str('hello world-test'), fn(149, 1)])).toEqual({ ok: true, value: 'Hello World-Test' });
    expect(run([str(', '), { ASTNodeType: 18, ASTBooleanNodeBoolean: true }, str('A'), str(''), str('B'), fn(380, 5)]))
      .toEqual({ ok: true, value: 'A, B' });
    expect(run([num(65), fn(24, 1)])).toEqual({ ok: true, value: 'A' });
    expect(run([str('A'), fn(27, 1)])).toEqual({ ok: true, value: 65 });

    // MROUND(10, 3) = 9, FACT(5) = 120, GCD(24, 36) = 12, LCM(4, 6) = 12
    expect(run([num(10), num(3), fn(125, 2)])).toEqual({ ok: true, value: 9 });
    expect(run([num(5), fn(59, 1)])).toEqual({ ok: true, value: 120 });
    expect(run([num(24), num(36), fn(67, 2)])).toEqual({ ok: true, value: 12 });
    expect(run([num(4), num(6), fn(105, 2)])).toEqual({ ok: true, value: 12 });

    // EDATE(DATE(2024,1,31), 1) -> 2024-02-29, EOMONTH(DATE(2024,1,15), 1) -> 2024-02-29, DATEDIF(DATE(2020,1,15), DATE(2024,3,15), "Y") = 4
    const jan31 = run([num(2024), num(1), num(31), fn(40, 3)]);
    const feb29 = run([num(2024), num(2), num(29), fn(40, 3)]);
    expect(jan31.ok && feb29.ok).toBe(true);
    if (jan31.ok && feb29.ok) {
      expect(run([num(jan31.value as number), num(1), fn(53, 2)])).toEqual({ ok: true, value: feb29.value });
      expect(run([num(jan31.value as number), num(1), fn(54, 2)])).toEqual({ ok: true, value: feb29.value });
    }
    const dStart = run([num(2020), num(1), num(15), fn(40, 3)]);
    const dEnd = run([num(2024), num(3), num(15), fn(40, 3)]);
    if (dStart.ok && dEnd.ok) {
      expect(run([num(dStart.value as number), num(dEnd.value as number), str('Y'), fn(41, 3)])).toEqual({ ok: true, value: 4 });
      expect(run([num(dStart.value as number), num(dEnd.value as number), str('M'), fn(41, 3)])).toEqual({ ok: true, value: 50 });
    }
  });
});
