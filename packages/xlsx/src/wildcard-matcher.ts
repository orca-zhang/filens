export const wildcardSyntax = /[*?]|~[~*?]/;

function searchLocale(locale?: string): string | undefined {
  if (!locale) return;
  try {
    ''.toLocaleLowerCase(locale);
    return locale;
  } catch { return; }
}

export function caseFoldText(value: string, locale?: string): string {
  return locale ? value.toLocaleLowerCase(locale) : value.toLowerCase();
}

export function wildcardMatcher(pattern: string): (input: string) => boolean {
  if (!wildcardSyntax.test(pattern)) return input => input === pattern;
  const { initial, accept, advance } = wildcardStates(pattern.match(/~[~*?]|./gsu) ?? [], false);
  return input => {
    let active = initial;
    for (const char of input) {
      active = advance(active, char);
      if (!active) return false;
    }
    return (active & accept) !== 0n;
  };
}

const ascii = /^[\x00-\x7f]*$/;
const searchSyntax = /[*?~]/;

export function searchMatcher(pattern: string, codePoints = false, locale?: string): (input: string) => boolean {
  const language = searchLocale(locale);
  const fold = (value: string) => caseFoldText(value, language);
  const literal = !searchSyntax.test(pattern) && ascii.test(pattern) ? fold(pattern) : undefined;
  const { initial, accept, advance } = wildcardStates(searchTokens(pattern, codePoints), true,
    value => foldSearchUnit(value, language));
  return input => {
    if (literal !== undefined && ascii.test(input)) return fold(input).includes(literal);
    let active = initial;
    for (let index = 0; index < input.length;) {
      if (active & accept) return true;
      const end = index + (codePoints && input.codePointAt(index)! > 0xffff ? 2 : 1);
      active = advance(active, foldSearchUnit(input.slice(index, end), language));
      index = end;
    }
    return (active & accept) !== 0n;
  };
}

export function wildcardSearch(pattern: string, input: string, codePoints = false): number {
  if (!searchSyntax.test(pattern) && ascii.test(pattern) && ascii.test(input)) {
    return input.toLowerCase().indexOf(pattern.toLowerCase());
  }
  const { initial, accept, advance } = wildcardStates(searchTokens(pattern, codePoints).reverse(), true, foldSearchUnit);
  if (initial & accept) return 0;
  // Reverse the scan so an accepting state gives the start of a match.
  let active = initial, first = -1;
  for (let index = input.length; index > 0;) {
    const end = index--;
    if (codePoints && index > 0 && input.codePointAt(index - 1)! > 0xffff) index--;
    const char = end - index === 1 ? input[index] : input.slice(index, end);
    active = advance(active, foldSearchUnit(char));
    if (active & accept) first = index;
  }
  return first;
}

function searchTokens(pattern: string, codePoints: boolean): string[] {
  // SEARCH escapes the following character and ignores a trailing escape.
  return pattern.match(codePoints ? /~.|[^~]/gsu : /~.|[^~]/gs) ?? [];
}

function foldSearchUnit(unit: string, locale?: string): string {
  const upper = locale ? unit.toLocaleUpperCase(locale) : unit.toUpperCase();
  const width = unit.length === 2 ? 2 : 1;
  const folded = upper.length === width ? upper : unit;
  return locale ? folded.toLocaleLowerCase(locale) : folded.toLowerCase();
}

function wildcardStates(tokens: string[], substring: boolean, fold?: (literal: string) => string) {
  const literals = new Map<string, bigint>();
  let stars = 0n, wildcards = 0n, state = 1n, previousStar = false;
  for (const token of tokens) {
    if (token === '*') {
      if (previousStar) continue;
      stars |= state;
    } else if (token === '?') wildcards |= state;
    else {
      const unescaped = token.startsWith('~') && token.length > 1 ? token.slice(1) : token;
      const literal = fold ? fold(unescaped) : unescaped;
      literals.set(literal, (literals.get(literal) ?? 0n) | state);
    }
    previousStar = token === '*';
    state <<= 1n;
  }
  const accept = state, restart = substring ? 1n : 0n;
  return {
    accept,
    initial: 1n | ((1n & stars) << 1n),
    advance(active: bigint, char: string): bigint {
      const matches = wildcards | (literals.get(char) ?? 0n);
      const next = ((active & matches) << 1n) | (active & stars) | restart;
      return next | ((next & stars) << 1n);
    }
  };
}
