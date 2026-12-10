export function normalizeFontFamilyName(fontFamily: string): string {
  return fontFamily.trim().replace(/^['"]+|['"]+$/g, '');
}

export function normalizeLocalizedFontAlias(fontFamily: string): string {
  const normalized = normalizeFontFamilyName(fontFamily);
  switch (normalized) {
    case '等线': return 'DengXian';
    case '等线 Light':
    case '等线 light': return 'DengXian Light';
    case '宋体': return 'SimSun';
    case '新宋体': return 'NSimSun';
    case '华文宋体': return 'STSong';
    case '黑体': return 'SimHei';
    case '微软雅黑': return 'Microsoft YaHei';
    case '苹方-简': return 'PingFang SC';
    case '楷体': return 'KaiTi';
    case '华文楷体': return 'STKaiti';
    case '仿宋': return 'FangSong';
    case '华文仿宋': return 'STFangsong';
    case '微軟正黑體': return 'Microsoft JhengHei';
    case '細明體': return 'MingLiU';
    case '新細明體': return 'PMingLiU';
    case '蘋方-繁': return 'PingFang TC';
    case '游ゴシック': return 'Yu Gothic';
    case '游ゴシック Light':
    case '游ゴシック light': return 'Yu Gothic Light';
    case '游明朝': return 'Yu Mincho';
    case 'メイリオ': return 'Meiryo';
    case 'ＭＳ 明朝': return 'MS Mincho';
    case 'ＭＳ Ｐ明朝': return 'MS PMincho';
    case 'ＭＳ ゴシック': return 'MS Gothic';
    case 'ＭＳ Ｐゴシック': return 'MS PGothic';
    case 'ヒラギノ角ゴ ProN': return 'Hiragino Sans';
    case 'ヒラギノ明朝 ProN': return 'Hiragino Mincho ProN';
    case '맑은 고딕': return 'Malgun Gothic';
    case '바탕': return 'Batang';
    case '바탕체': return 'BatangChe';
    case '굴림': return 'Gulim';
    case '굴림체': return 'GulimChe';
    case '돋움': return 'Dotum';
    case '돋움체': return 'DotumChe';
    case '궁서': return 'Gungsuh';
    case '궁서체': return 'GungsuhChe';
    default: return normalized;
  }
}
