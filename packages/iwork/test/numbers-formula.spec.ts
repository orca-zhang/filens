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
});
