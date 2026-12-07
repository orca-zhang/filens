// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withFormulaTime } from '../src/formula-clock';
import { FormulaReader, formulaMayUseRegex } from '../src/formula-reader';
import { prepareFormulaRegex, runFormulaRegex, withFormulaRegexMatcher } from '../src/formula-regex';
import type { ParsedSheet } from '../src/types';

const sheet: ParsedSheet = { id: 'regex', name: 'Regex', rows: [], rowCount: 0, columnCount: 0 };
const compilePattern = vi.fn<(pointer: number, length: number, ignoreCase: number) => number>();
const freeCode = vi.fn<(code: number) => void>();

beforeAll(async () => {
  const bytes = await readFile(new URL('../vendor/pcre2/pcre2.wasm', import.meta.url));
  const instantiate = WebAssembly.instantiate;
  const spy = vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (source: BufferSource, imports?: WebAssembly.Imports) => {
    const result = await instantiate(source, imports);
    const wasm = result.instance?.exports;
    if (!wasm?.compile_pattern) return result;
    compilePattern.mockImplementation(wasm.compile_pattern as typeof compilePattern);
    freeCode.mockImplementation(wasm.pcre2_code_free_16 as typeof freeCode);
    return { ...result, instance: { exports: { ...wasm, compile_pattern: compilePattern, pcre2_code_free_16: freeCode } } };
  }) as typeof WebAssembly.instantiate);
  vi.stubGlobal('fetch', async () => new Response(bytes));
  try { expect(await prepareFormulaRegex()).toBe(true); }
  finally {
    spy.mockRestore();
    vi.unstubAllGlobals();
  }
});

beforeEach(() => {
  compilePattern.mockClear();
  freeCode.mockClear();
});

describe('XLSX PCRE2 formulas', () => {
  const read = (formula: string) => new FormulaReader(formula, () => null, () => {}).read();

  it.each([
    [String.raw`REGEXTEST("αβ", "^\p{Greek}+$")`, true],
    [String.raw`REGEXTEST("Élise", "(?i)^é")`, true],
    [String.raw`REGEXTEST("Élise", "^é", 1.9)`, true],
    [String.raw`REGEXTEST("😀", "^.$")`, true],
    [String.raw`REGEXTEST("invoice", "^receipt$")`, false],
    [String.raw`REGEXREPLACE("a1 b2 c3", "\d", "!", -2)`, 'a1 b! c3'],
    [String.raw`REGEXREPLACE("a1 b2 c3", "\d", "!", 9)`, 'a1 b2 c3'],
    [String.raw`REGEXREPLACE("alex@example.com", "(?<=.).(?=[^@]*@)", "*")`, 'a***@example.com'],
    [String.raw`REGEXREPLACE("Wow!!!", "([!?])\1+", "$1")`, 'Wow!'],
    [String.raw`REGEXREPLACE("error detected", "(error)", "\U$1")`, 'ERROR detected'],
    [String.raw`REGEXEXTRACT("text A17 B42", "\d+")`, '17'],
    [String.raw`INDEX(REGEXEXTRACT("A17 B42", "\d+", 1), 1, 2)`, '42'],
    [String.raw`INDEX(REGEXEXTRACT({"A17 B42";"C73"}, "\d+", {1;0}), 1)`, '17'],
    [String.raw`INDEX(REGEXEXTRACT({"A17 B42";"C73"}, "(\d)(\d)", {1;2}), 2)`, '7'],
    [String.raw`INDEX(REGEXEXTRACT("Smith, John", "^(\w+), (\w+)$", 2), 1, 2)`, 'John'],
    [String.raw`LEN(REGEXEXTRACT("b", "(a*)b", 2))`, 0],
    [String.raw`COLUMNS(REGEXEXTRACT("😀x", "(?:)", 1))`, 3]
  ])('evaluates %s', (formula, expected) => {
    expect(read(formula)).toBe(expected);
  });

  it('returns an error for invalid syntax, inputs or absent matches', () => {
    expect(() => read('REGEXTEST("a", "(")')).toThrow('#VALUE!');
    expect(() => read('REGEXTEST("x", "x", 3)')).toThrow('#VALUE!');
    expect(() => read('REGEXEXTRACT("none", "digit")')).toThrow('#N/A');
    expect(() => read('REGEXEXTRACT("none", "digit", 3)')).toThrow('#VALUE!');
    expect(() => read(String.raw`REGEXEXTRACT("A17", "\d+", 2)`)).toThrow('#VALUE!');
    expect(() => read(String.raw`INDEX(REGEXEXTRACT("1a2b3c", "((\d)[bc]+|(3c))", 2), 1, 3)`)).toThrow('#N/A');
  });

  it('stops when PCRE2 reaches the work limit and can execute the next formula', () => {
    expect(() => runFormulaRegex('REGEXTEST', 'a'.repeat(4000) + '!', '(*NO_START_OPT)^(a+)+$', false, 0)).toThrow('#VALUE!');
    expect(read('REGEXTEST("after", "^after$")')).toBe(true);
  });

  it('reuses compiled patterns across formulas and nested lookups until the render window closes', () => {
    withFormulaTime(sheet, () => {
      expect(read('REGEXTEST("Alpha","^a")')).toBe(false);
      expect(read('REGEXTEST("Alpha","^a",1)')).toBe(true);
      withFormulaTime(sheet, () => withFormulaRegexMatcher('^a', matches => {
        expect(matches('alpha')).toBe(true);
        expect(read('REGEXEXTRACT("Alpha","^a",0,1)')).toBe('A');
        expect(read('REGEXTEST("beta","^a")')).toBe(false);
        expect(matches('apple')).toBe(true);
      }));
      expect(compilePattern.mock.calls.map(([, , option]) => option)).toEqual([0, 1]);
      expect(freeCode).not.toHaveBeenCalled();
    });
    expect(freeCode.mock.calls.flat()).toEqual(compilePattern.mock.results.map(result => result.value));
    expect(read('REGEXTEST("alpha","^a")')).toBe(true);
    expect(compilePattern).toHaveBeenCalledTimes(3);
    expect(freeCode).toHaveBeenCalledTimes(3);
  });

  it('frees compiled patterns when a calculation window throws', () => {
    expect(() => withFormulaTime(sheet, () => read('REGEXEXTRACT("none","^a")'))).toThrow('#N/A');
    expect(freeCode.mock.calls.flat()).toEqual([compilePattern.mock.results[0].value]);
    withFormulaTime(sheet, () => expect(read('REGEXTEST("alpha","^a")')).toBe(true));
    expect(compilePattern).toHaveBeenCalledTimes(2);
    expect(freeCode).toHaveBeenCalledTimes(2);
  });

  it('compiles overflow and long patterns per call while keeping active lookup code alive', () => {
    const testPattern = (pattern: string) => runFormulaRegex('REGEXTEST', 'alpha', pattern, false, 0);
    withFormulaTime(sheet, () => withFormulaRegexMatcher('^a', matches => {
      const activeCode = compilePattern.mock.results[0].value;
      const long = 'a'.repeat(1025);
      expect(testPattern(long)).toBe(false);
      expect(testPattern(long)).toBe(false);
      expect(freeCode).toHaveBeenCalledTimes(2);
      for (let index = 0; index < 31; index++) expect(testPattern(`^other${index}`)).toBe(false);
      expect(compilePattern).toHaveBeenCalledTimes(34);
      expect(testPattern('^overflow')).toBe(false);
      expect(testPattern('^overflow')).toBe(false);
      expect(testPattern('^a')).toBe(true);
      expect(freeCode).toHaveBeenCalledTimes(4);
      expect(freeCode).not.toHaveBeenCalledWith(activeCode);
      expect(matches('alpha')).toBe(true);
    }));
    expect(compilePattern).toHaveBeenCalledTimes(36);
    expect(freeCode).toHaveBeenCalledTimes(36);
  });

  it.each([
    ['_xlfn.XMATCH("^ab",{"AB12";"ab30";"ab20"},3)', 2],
    ['XMATCH("(?i)^ab",{"AB12";"ax30";"ab20"},3,-1)', 3],
    ['XMATCH(56,{"id20";"id56"},3)', 2],
    ['XMATCH("^56$",{123;56},3)', 2],
    [String.raw`XLOOKUP("\bMaple\b",{"Mapleton";"North Maple"},{10;20},1/0,3)`, 20],
    ['TEXTJOIN("|",FALSE,XLOOKUP("a$",{"ab","ba"},{1,2;3,4},,3))', '2|4'],
    ['TEXTJOIN("|",FALSE,XLOOKUP({"^H","^A","^Z"},{"Hat";"Apple"},{8;5},"none",3))', '8|5|none'],
    ['INDEX(XMATCH({"^z","^a"},{"alpha";"beta"},3),1,2)', 1],
    ['XLOOKUP("^a$",{"A"},{1},"missing",3)', 'missing'],
    ['XLOOKUP("^$",{"x";#N/A;""},{1;2;3},,3)', 3],
    ['LET(mode,3,XMATCH("^b",{"ab";"ba"},mode))', 2]
  ])('uses regex match mode in %s', (formula, expected) => {
    expect(read(formula)).toBe(expected);
  });

  it.each([
    ['XMATCH("^a$",{"A"},3)', '#N/A'],
    ['XLOOKUP("(",{"a"},{1},"missing",3)', '#VALUE!'],
    ['XMATCH("a",{"a"},3,2)', '#VALUE!'],
    ['XLOOKUP("a",{"a"},{1},,3,-2)', '#VALUE!']
  ])('reports lookup errors in %s', (formula, error) => {
    expect(() => read(formula)).toThrow(error);
  });

  it('shares a bounded regex budget across candidates, including nested regex reads', () => {
    expect(() => withFormulaTime(sheet, () => withFormulaRegexMatcher('(*NO_START_OPT)^(a+)+$', matches => {
      for (let index = 0; index < 200; index++) {
        expect(read('REGEXTEST("candidate","^c")')).toBe(true);
        expect(matches('aaaaaaaaaa!')).toBe(false);
      }
    }))).toThrow('#VALUE!');
    expect(read('XMATCH("^b",{"a";"b"},3)')).toBe(2);
  });

  it.each([
    ['_xlfn.XMATCH("a,{b}",{"a,b";"b"},3)', true],
    ['XLOOKUP("a",Table1[[#Data],[A]],Table1[B],,"3")', true],
    ['LET(mode,3,XMATCH("a",A:A,mode))', true],
    ['XMATCH("a",A:A,+3,-1)', true],
    ['XMATCH("a",A:A,,3)', false],
    ['XMATCH("a",A:A,-1)', false],
    ['XLOOKUP("a",A:A,B:B,"3",2)', false],
    ['XLOOKUP("a",A:A,B:B,XMATCH("b",C:C,3))', true],
    ['"XMATCH(a,b,3)"', false]
  ])('detects on-demand engine use in %s', (formula, expected) => {
    expect(formulaMayUseRegex(formula)).toBe(expected);
  });
});
