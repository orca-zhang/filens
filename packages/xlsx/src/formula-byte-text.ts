const encodings = new Map<string, Uint8Array>();
// Microsoft CP936 two-byte ranges from the Unicode vendor mapping.
const gbkRanges = [
  0x8140, 0xa0fe, 0xa1a1, 0xa1fe, 0xa2a1, 0xa2aa, 0xa2b1, 0xa2e2,
  0xa2e5, 0xa2ee, 0xa2f1, 0xa2fc, 0xa3a1, 0xa3fe, 0xa4a1, 0xa4f3,
  0xa5a1, 0xa5f6, 0xa6a1, 0xa6b8, 0xa6c1, 0xa6d8, 0xa6e0, 0xa6eb,
  0xa6ee, 0xa6f2, 0xa6f4, 0xa6f5, 0xa7a1, 0xa7c1, 0xa7d1, 0xa7f1,
  0xa840, 0xa895, 0xa8a1, 0xa8bb, 0xa8bd, 0xa8be, 0xa8c0, 0xa8c0,
  0xa8c5, 0xa8e9, 0xa940, 0xa957, 0xa959, 0xa95a, 0xa95c, 0xa95c,
  0xa960, 0xa988, 0xa996, 0xa996, 0xa9a4, 0xa9ef, 0xaa40, 0xaaa0,
  0xab40, 0xaba0, 0xac40, 0xaca0, 0xad40, 0xada0, 0xae40, 0xaea0,
  0xaf40, 0xafa0, 0xb040, 0xd7f9, 0xd840, 0xf8a0, 0xf940, 0xf9a0,
  0xfa40, 0xfaa0, 0xfb40, 0xfba0, 0xfc40, 0xfca0, 0xfd40, 0xfda0, 0xfe40, 0xfe4f
];
const windowsByteRanges = {
  shift_jis: [0x8140, 0xeffc, 0xfa40, 0xfc4b],
  gbk: gbkRanges,
  big5: [0xa140, 0xa3bf, 0xa3e1, 0xa3e1, 0xa440, 0xc67e, 0xc940, 0xf9fe],
  'euc-kr': [0x8140, 0xc8fe, 0xca40, 0xfdfe]
};

export function formulaDoubleByteCharacters(): Uint8Array | undefined {
  const locale = globalThis.navigator?.language?.toLowerCase() ?? '';
  const language = locale.split('-', 1)[0];
  const encoding = language === 'ja' ? 'shift_jis' : language === 'ko' ? 'euc-kr'
    : language === 'zh' ? (!locale.includes('-hans') && /-(?:hant|tw|hk|mo)(?:-|$)/.test(locale) ? 'big5' : 'gbk') : undefined;
  if (!encoding) return;
  const existing = encodings.get(encoding);
  if (existing) return existing;

  // The browser decoders include extensions beyond the Excel code pages.
  const decoder = new TextDecoder(encoding);
  const doubleByte = new Uint8Array(0x10000);
  const pair = new Uint8Array(2);
  const ranges = windowsByteRanges[encoding];
  for (let index = 0; index < ranges.length; index += 2) {
    for (let code = ranges[index]; code <= ranges[index + 1]; code++) {
      const trail = code & 0xff;
      if (trail < 0x40 || trail === 0x7f || trail === 0xff) continue;
      pair[0] = code >> 8;
      pair[1] = trail;
      const decoded = encoding === 'big5' && code === 0xf9fe ? '▓' : decoder.decode(pair);
      if (decoded.length === 1 && decoded !== '\ufffd') doubleByte[decoded.charCodeAt(0)] = 1;
    }
  }
  if (encoding === 'euc-kr') {
    // Node's ICU decoder omits the CP949 extensions to EUC-KR.
    doubleByte.fill(1, 0xac00, 0xd7a4);
    doubleByte[0x20ac] = doubleByte[0x00ae] = 1;
  }
  const single = pair.subarray(0, 1);
  for (let byte = 0; byte <= 0xff; byte++) {
    single[0] = byte;
    doubleByte[decoder.decode(single).charCodeAt(0)] = 0;
  }
  encodings.set(encoding, doubleByte);
  return doubleByte;
}

export function formulaByteLength(text: string, doubleByte: Uint8Array, end = text.length): number {
  let length = end;
  for (let index = 0; index < end; index++) length += doubleByte[text.charCodeAt(index)];
  return length;
}

function byteBoundary(text: string, doubleByte: Uint8Array, offset: number, from = 0): [index: number, partial: boolean] {
  for (let index = from; index < text.length; index++) {
    if (offset === 0) return [index, false];
    offset -= 1 + doubleByte[text.charCodeAt(index)];
    if (offset < 0) return [index, true];
  }
  return [text.length, false];
}

export function sliceFormulaBytes(text: string, doubleByte: Uint8Array, start: number, end = Infinity): string {
  if (end <= start) return '';
  const [first, partialStart] = byteBoundary(text, doubleByte, start);
  const [last, partialEnd] = byteBoundary(text, doubleByte, end - start + Number(partialStart), first);
  // A requested half of a double-byte character occupies one space.
  return (partialStart ? ' ' : '') + text.slice(first + Number(partialStart), last) + (partialEnd ? ' ' : '');
}
