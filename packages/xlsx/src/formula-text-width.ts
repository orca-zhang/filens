const narrowPunctuation = new Map([
  ['―', 'ｰ'], ['‘', "`"], ['’', "'"], ['”', '"'], ['￥', '\\'], ['゛', 'ﾞ'], ['゜', 'ﾟ']
]);
const widePunctuation = new Map([
  ["`", '‘'], ["'", '’'], ['"', '”'], ['\\', '￥'], ['ﾞ', '゛'], ['ﾟ', '゜']
]);
const narrowKana = new Map<string, string>();
for (let code = 0xff61; code <= 0xff9d; code++) {
  const kana = String.fromCharCode(code);
  narrowKana.set(kana.normalize('NFKC'), kana);
}

/** Apply the Japanese ASC and JIS character mappings used by spreadsheet formulas. */
export function convertJapaneseTextWidth(value: string, fullWidth: boolean): string {
  if (!fullWidth) {
    return value.replace(/[―‘’”、。「」゛゜ァ-ー！-～￥]/g, character => {
      const special = narrowPunctuation.get(character);
      if (special !== undefined) return special;
      const code = character.charCodeAt(0);
      if (code >= 0xff01) return String.fromCharCode(code - 0xfee0);
      const [base, mark] = character.normalize('NFD');
      const kana = narrowKana.get(base) ?? base;
      return mark ? kana + (mark === '\u3099' ? 'ﾞ' : 'ﾟ') : kana;
    });
  }
  const wide = value.replace(/[!-~｡-ﾟ]/g, character => {
    const special = widePunctuation.get(character);
    if (special !== undefined) return special;
    const code = character.charCodeAt(0);
    return code < 128 ? String.fromCharCode(code + 0xfee0) : character.normalize('NFKC');
  });
  return wide.replace(/([ぁ-ゖァ-ヺ])([\u3099-\u309c])/g, (pair, base, mark) => {
    // Excel JIS leaves katakana U and its voiced mark as separate characters.
    if (base === 'ウ') return pair;
    const combining = mark === '゛' ? '\u3099' : mark === '゜' ? '\u309a' : mark;
    const composed = (base + combining).normalize('NFC');
    return composed.length === 1 ? composed : pair;
  });
}
