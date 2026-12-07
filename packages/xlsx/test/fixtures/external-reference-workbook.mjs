import JSZip from 'jszip';

export async function createExternalReferenceWorkbook({ cacheRows = 0, storedCache = false, summaryXml, singleSheet = false,
  mixedCacheRows = false } = {}) {
  const zip = new JSZip();
  // Keep the ZIP directory probe out of the stored cache when counting range bytes.
  if (storedCache) zip.comment = ' '.repeat(65_535);
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const last = cacheRows + 5;
  const cachedRows = Array.from({ length: cacheRows }, (_, index) => {
    const row = index + 6;
    const cells = [...'CDEFGHIJ'].map((column, offset) => `<x:cell r="${column}${row}"><x:v>${row * (offset + 1)}</x:v></x:cell>`);
    if (row === last) cells.push(`<x:cell r="K${row}" t="str"><x:v>東京 &amp; 🧭</x:v></x:cell>`);
    if (mixedCacheRows && (row % 16 === 0 || row === last)) cells.push(
      `<x:cell r="L${row}" t="str"><x:v>  東京 &amp; &#x1F9ED; _x4E2D_ &amp;lt;  </x:v></x:cell>`,
      `<x:cell r="M${row}" t="b"><x:v>true</x:v></x:cell>`,
      `<x:cell r="N${row}" t="e"><x:v>#DIV/0!</x:v></x:cell>`,
      `<x:cell r="O${row}" t="d"><x:v>2024-02-29T14:30:00</x:v></x:cell>`,
      `<x:cell r="P${row}" t="str"><x:v/></x:cell>`);
    return `<x:row r="${row}">${cells.join('')}</x:row>`;
  }).join('');
  zip.file('xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:rel="${rel}">
    <sheets><sheet name="Summary" sheetId="1" rel:id="summary"/>${singleSheet ? '' : '<sheet name="Data" sheetId="2" rel:id="local"/>'}</sheets>
    <externalReferences><externalReference rel:id="first"/><externalReference rel:id="remote"/><externalReference rel:id="last"/></externalReferences>
    <definedNames><definedName name="SavedLabel">'[3]July ''Sales'!$A$1</definedName></definedNames>
  </workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships>
    <Relationship Id="last" Type="${rel}/externalLink" Target="/xl/externalLinks/other.xml"/>
    <Relationship Id="remote" Type="${rel}/externalLink" Target="https://example.invalid/source.xlsx" TargetMode="External"/>
    <Relationship Id="summary" Type="${rel}/worksheet" Target="worksheets/summary.xml"/>
    ${singleSheet ? '' : `<Relationship Id="local" Type="${rel}/worksheet" Target="worksheets/local.xml"/>`}
    <Relationship Id="first" Type="${rel}/externalLink" Target="externalLinks/data.xml"/>
    <Relationship Id="metadata" Type="${rel}/sheetMetadata" Target="metadata.xml"/>
  </Relationships>`);
  zip.file('xl/metadata.xml', '<metadata xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">'
    + '<metadataTypes><metadataType name="XLDAPR"/></metadataTypes>'
    + '<futureMetadata name="XLDAPR"><bk><extLst><ext><xda:dynamicArrayProperties fDynamic="1"/>'
    + '</ext></extLst></bk></futureMetadata><cellMetadata><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>');
  zip.file('xl/externalLinks/_rels/data.xml.rels', `<Relationships>
    <Relationship Id="target" Type="${rel}/externalLinkPath" Target="https://example.invalid/cached-source.xlsx" TargetMode="External"/>
  </Relationships>`);
  zip.file('xl/externalLinks/data.xml', `<x:externalLink xmlns:x="${ns}" xmlns:r="${rel}"><x:externalBook r:id="target">
    <x:sheetNames><x:sheetName val="Data"/>${cacheRows ? '<x:sheetName val="Summary"/>' : ''}</x:sheetNames>
    <x:definedNames><x:definedName name="CachedRange" refersTo="='Data'!$A$1:$A$3"/>
      <x:definedName name="CachedFlag" sheetId="0" refersTo="=$B$1"/>
      <x:definedName name="MissingRange"/><x:definedName name="BrokenRange" refersTo="=#REF!"/>
    </x:definedNames><x:sheetDataSet><x:sheetData sheetId="0" refreshError="1">
      <x:row r="1"><x:cell r="A1"><x:v>2</x:v></x:cell><x:cell r="B1" t="b"><x:v>1</x:v></x:cell></x:row>
      <x:row r="3"><x:cell r="A3"><x:v>5</x:v></x:cell><x:cell r="B3" t="e"><x:v>#N/A</x:v></x:cell></x:row>
      ${cachedRows}
      <x:row r="1048576"><x:cell r="XFD1048576"><x:v>42</x:v></x:cell></x:row>
    </x:sheetData>${cacheRows ? `<s:sheetData xmlns:s="${ns}" sheetId="1"><s:row r="1"><s:cell r="A1"><s:v>8</s:v></s:cell></s:row></s:sheetData>` : ''}
    </x:sheetDataSet></x:externalBook></x:externalLink>`, { compression: storedCache ? 'STORE' : 'DEFLATE' });
  zip.file('xl/externalLinks/other.xml', '<externalLink><externalBook><sheetNames>'
    + '<sheetName val="July &apos;Sales"/></sheetNames><sheetDataSet><sheetData sheetId="0">'
    + '<row r="1"><cell r="A1" t="str"><v>Saved &amp; _x4E2D_</v></cell></row>'
    + '</sheetData></sheetDataSet></externalBook></externalLink>');
  const formula = (ref, source, cached = '') => `<c r="${ref}"><f>${source}</f>${cached}</c>`;
  zip.file('xl/worksheets/summary.xml', summaryXml ?? ('<worksheet><sheetFormatPr defaultColWidth="13"/><sheetData><row r="1">'
    + formula('A1', singleSheet ? '[1]Data!A1' : '[1]Data!A1+Data!A1') + formula('B1', '[1]data!B1') + formula('C1', 'SavedLabel')
    + formula('D1', 'SUM([1]Data!A1:[1]Data!A3)') + formula('E1', '[1]Data!B3')
    + formula('F1', '[2]Data!A1') + formula('G1', '[1]Data!A1', '<v>999</v>')
    + formula('H1', '_xlfn.XLOOKUP([1]Data!A:A,[1]Data!A:A,[1]Data!A:A)')
    + '</row><row r="2"><c r="A2"><f t="shared" si="0" ref="A2:A4">[1]Data!A1</f></c>'
    + '<c r="B2" cm="1"><f t="array" ref="B2">_xlfn.XLOOKUP([1]Data!A:A,[1]Data!A:A,[1]Data!A:A)</f></c></row>'
    + '<row r="3"><c r="A3"><f t="shared" si="0"/></c></row><row r="4"><c r="A4"><f t="shared" si="0"/></c></row>'
    + '<row r="5">' + formula('A5', 'SUM([1]!CachedRange)') + formula('B5', '[1]Data!CachedFlag')
    + formula('C5', '[1]!MissingRange') + formula('D5', "A2:'[1]Data'!A2")
    + formula('E5', 'SUM([1]Data!A1:Data!A2)') + formula('F5', '[1]!BrokenRange')
    + formula('G5', 'A2:INDEX([1]Data!A:A,3)') + '</row>'
    + (cacheRows ? '<row r="6">' + formula('A6', `SUM([1]Data!C6:C${last})`) + formula('B6', `[1]Data!K${last}`)
      + formula('C6', '[1]Summary!A1') + '</row>' : '')
    + (cacheRows && mixedCacheRows ? '<row r="7">' + formula('A7', `[1]Data!L${last}`) + formula('B7', `[1]Data!M${last}`)
      + formula('C7', `[1]Data!N${last}`) + formula('D7', `TEXT([1]Data!O${last},"yyyy-mm-dd hh:mm")`)
      + formula('E7', `LEN([1]Data!P${last})`) + '</row>' : '')
    + '<row r="1048576">' + formula('XFD1048576', 'SUM([1]Data!XFD:XFD)+[1]Data!XFD1048576')
    + '</row></sheetData></worksheet>'));
  if (!singleSheet) zip.file('xl/worksheets/local.xml', '<worksheet><sheetData><row r="1"><c r="A1"><v>20</v></c></row></sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

function additionalWorksheetRows(streamed, firstRow, column = 'A') {
  return streamed ? Array.from({ length: 8_000 }, (_, index) => {
    const row = index + firstRow;
    return `<row r="${row}"><c r="${column}${row}" t="inlineStr"><is><t>Saved worksheet row ${row}</t></is></c></row>`;
  }).join('') : '';
}

export function createSavedFormulaDependencyWorkbook({ cacheRows = 6500, streamedWorksheet = false } = {}) {
  const summaryXml = '<worksheet><sheetFormatPr defaultColWidth="24"/><sheetData><row r="1">'
    + '<c r="A1"><f>[1]Data!A1</f><v>87</v></c>'
    + '<c r="B1" t="str"><f>_xlfn.REGEXEXTRACT("Example","[A-Z]")</f><v>Saved text</v></c>'
    + '<c r="C1"><f>A1+1</f></c><c r="D1"><f>SavedLabel</f></c></row>' + additionalWorksheetRows(streamedWorksheet, 2)
    + '<row r="1048576"><c r="XFD1048576"><f>SUM([1]Data!C:C)</f><v>901</v></c></row></sheetData></worksheet>';
  return createExternalReferenceWorkbook({ cacheRows, storedCache: true, summaryXml, singleSheet: true });
}

export function createSharedFormulaDependencyWorkbook({ cacheRows = 6500, streamedWorksheet = false, uncachedFollower = false } = {}) {
  const summaryXml = '<worksheet><sheetFormatPr defaultColWidth="24"/><sheetData><row r="1">'
    + '<c r="A1"><f t="shared" si="0" ref="A1:A1048576">[1]Data!$A$1+ROW()</f><v>87</v></c>'
    + '<c r="B1" t="str"><f t="shared" si="1" ref="B1:B2">_xlfn.REGEXEXTRACT("Example","[A-Z]")</f><v>Saved text</v></c>'
    + '<c r="C1"><f>A1+1</f></c><c r="D1"><f>SavedLabel</f></c></row>'
    + '<row r="2"><c r="B2" t="str"><f t="shared" si="1"/><v/></c></row>' + additionalWorksheetRows(streamedWorksheet, 3, 'E')
    + '<row r="1048576"><c r="A1048576"><f t="shared" si="0"/>' + (uncachedFollower ? '' : '<v>901</v>')
    + '</c><c r="XFD1048576"><f>A1048576+1</f></c></row></sheetData></worksheet>';
  return createExternalReferenceWorkbook({ cacheRows, storedCache: true, summaryXml, singleSheet: true });
}
