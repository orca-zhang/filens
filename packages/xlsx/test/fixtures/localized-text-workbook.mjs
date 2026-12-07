import JSZip from 'jszip';
import { createRegionalNumberWorkbook } from './regional-number-workbook.mjs';

const formats = {
  'en-US': ['#,##0.00 €', 'dddd, dd/mm/yyyy', '0.0 %', '0.00E+00'],
  'ja-JP': ['#,##0.00 €', 'dddd, mmmm d, yyyy', '0.0 %', '0.00E+00'],
  'zh-CN': ['#,##0.00 €', 'dddd, mmmm d, yyyy', '0.0 %', '0.00E+00'],
  'ko-KR': ['#,##0.00 €', 'dddd, mmmm d, yyyy', '0.0 %', '0.00E+00'],
  'de-DE': ['#.##0,00 €', 'TTTT, TT.MM.JJJJ', '0,0\u00a0%', '0,00E+00'],
  'fr-FR': ['#\u00a0##0,00\u00a0€', 'JJJJ, JJ/MM/AAAA', '0,0\u00a0%', '0,00E+00'],
  'es-ES': ['#.##0,00 €', 'dddd, dd/mm/aaaa', '0,0 %', '0,00E+00'],
  'it-IT': ['€ #.##0,00', 'gggg, gg/mm/aaaa', '0,0%', '0,00E+00'],
  'pt-BR': ['R$ #.##0,00', 'dddd, dd/mm/aaaa', '0,0%', '0,00E+00'],
  'pt-PT': ['# ##0,00\\ [$€-x-euro1]', 'dddd, dd/mm/aaaa', '0,0 %', '0,00E+00'],
  'nl-NL': ['€ #.##0,00', 'dddd, dd-mm-jjjj', '0,0%', '0,00E+00', 'U:MM AM/PM'],
  'sv-SE': ['$#\u00a0##0,00', 'dddd, åååå-mm-dd', '0,0\u00a0%', '0,00E+00', 'T:MM FM/EM'],
  'el-GR': ['#.##0,00 €', 'ΗΗΗΗ, ΗΗ/ΜΜ/ΕΕΕΕ', '0,0%', '0,00E+00', 'Ω:ΛΛ ΠΜ/ΜΜ'],
  'nb-NO': ['# ##0,00 kr', 'dddd, dd/mm/åååå', '0,0%', '0,00E+00', 'TT:MM'],
  'cs-CZ': ['# ##0,00 Kč', 'DD. MM. RRRR', '0,0%', '0,00E+00', 'HH:MM'],
  'sk-SK': ['# ##0,00 €', 'DDDD, DD/MM/RRRR', '0,0%', '0,00E+00', 'HH:MM'],
  'ro-RO': ['#.##0,00 lei', 'DDDD, DD.MM.YYYY', '0,0%', '0,00E+00', 'HH:MM'],
  'bg-BG': ['# ##0,00 лв.', 'DDDD, DD/MM/YYYY', '0,0%', '0,00E+00', 'ЧЧ:ММ'],
  'uk-UA': ['###0,00 ₴', 'ДДДД, ДД.ММ.РРРР', '0,0%', '0,00E+00', 'ГГ:ХХ'],
  'sl-SI': ['#.##0,00 €', 'DDDD, DD.MM.LLLL', '0,0%', '0,00E+00', 'HH:MM'],
  'hr-HR': ['#.##0,00 USD', 'DDDD, DD.MM.GGGG.', '0,0%', '0,00E+00', 'HH:MM'],
  'lt-LT': ['# ##0,00 €', 'DDDD, YYYY-MM-DD', '0,0%', '0,00E+00', 'HH:MM'],
  'lv-LV': ['# ##0,00 €', 'DDDD, DD.MM.GGGG.', '0,0%', '0,00E+00', 'HH:MM'],
  'et-EE': ['# ##0,00 €', 'PPPP, PP.KK.AAAA', '0,0%', '0,00E+00', 'HH:MM'],
  'da-DK': ['#.##0,00 kr.', 'DD-MM-ÅÅ', '0,0%', '0,00E+00', 'TT:MM'],
  'fi-FI': ['# ##0,00 €', 'PPPP, P.K.VVVV', '0,0%', '0,00E+00', 'T:MM'],
  'hu-HU': ['#\u00a0##0,00 Ft', 'ÉÉÉÉ.HH.NN.', '0,0%', '0,00E+00', 'Ó:PP de./du.'],
  'pl-PL': ['# ##0,00 zł', 'RR-MM-DD', '0,0%', '0,00E+00', 'G:MM AM/PM'],
  'tr-TR': ['₺#.##0,00', 'GGGG, GG/AA/YY', '%0,0', '0,00E+00', 'SS:DD:SS'],
  'ru-RU': ['# ##0,00\\ €', 'ДДДД, ДД.ММ.ГГГГ', '0,0 %', '0,00E+00', '[ч]:мм:сс']
};

export async function createLocalizedTextWorkbook(locale, date1904 = false) {
  const [money, date, percent, scientific, clock] = formats[locale];
  const zip = await JSZip.loadAsync(await createRegionalNumberWorkbook());
  const clockValue = locale === 'ru-RU' ? '1+TIME(13,29,0)' : 'TIME(13,29,0)';
  const workbook = await zip.file('xl/workbook.xml').async('string');
  const relationships = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const contentTypes = await zip.file('[Content_Types].xml').async('string');
  zip.file('xl/workbook.xml', workbook.replace('<sheets>', `<workbookPr date1904="${Number(date1904)}"/><sheets>`)
    .replace('</sheets>', '<sheet name="Source Data" sheetId="2" r:id="source"/></sheets>'));
  zip.file('xl/_rels/workbook.xml.rels', relationships.replace('</Relationships>', '<Relationship Id="source"'
    + ' Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/source.xml"/></Relationships>'));
  zip.file('[Content_Types].xml', contentTypes.replace('</Types>', '<Override PartName="/xl/worksheets/source.xml"'
    + ' ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'));
  zip.file('xl/worksheets/source.xml', '<worksheet><sheetData><row r="1"><c r="A1"><v>12200000</v></c>'
    + `<c r="B1"><v>${date1904 ? 43889 : 45351}</v></c></row></sheetData></worksheet>`);
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="24"/><sheetData>'
    + '<row r="1"><c r="A1" s="1"><v>1234.567</v></c><c r="B1"><f>TEXT(A1,A2)</f></c>'
    + `<c r="C1"><f>TEXT('Source Data'!B1,"${date}")</f></c><c r="D1"><f>TEXT(0.285,"${percent}")</f></c>`
    + `<c r="E1" t="str"><f>TEXT(A1,"${money}")</f><v>Saved 1,234.57 €</v></c>`
    + '<c r="F1"><f>TEXT(A1,"#,##0.00")</f></c>'
    + (clock ? `<c r="G1"><f>TEXT(${clockValue},"${clock}")</f></c>` : '') + '</row>'
    + `<row r="2"><c r="A2" t="inlineStr"><is><t>${money}</t></is></c></row>`
    + `<row r="1048576"><c r="XFD1048576"><f>TEXT('Source Data'!A1,"${scientific}")</f></c></row>`
    + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
