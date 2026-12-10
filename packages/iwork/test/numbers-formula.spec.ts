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
});
