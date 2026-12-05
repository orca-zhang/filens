// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { FormulaReader, formulaMayUseRegex } from '../src/formula-reader';
import { prepareFormulaRegex, runFormulaRegex, withFormulaRegexMatcher } from '../src/formula-regex';

beforeAll(async () => {
  const bytes = await readFile(new URL('../vendor/pcre2/pcre2.wasm', import.meta.url));
  vi.stubGlobal('fetch', async () => new Response(bytes));
  try { expect(await prepareFormulaRegex()).toBe(true); }
  finally { vi.unstubAllGlobals(); }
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
    expect(() => withFormulaRegexMatcher('(*NO_START_OPT)^(a+)+$', matches => {
      for (let index = 0; index < 200; index++) {
        expect(read('REGEXTEST("candidate","^c")')).toBe(true);
        expect(matches('aaaaaaaaaa!')).toBe(false);
      }
    })).toThrow('#VALUE!');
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
