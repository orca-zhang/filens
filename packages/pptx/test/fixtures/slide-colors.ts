import JSZip from 'jszip';

export async function buildSlideColorsFixture(base: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  let id = 0;
  const rgb = (value: string) => `<a:srgbClr val="${value}"/>`;
  const to = (value: string) => `<p:to>${value}</p:to>`;
  const range = (n: number) => `<p:txEl><p:pRg st="${n}" end="${n}"/></p:txEl>`;
  const behavior = (shape: number, attribute: string, subset = '') => `<p:cBhvr>
    <p:cTn id="${++id}" dur="400" fill="hold"/><p:tgtEl><p:spTgt spid="${shape}">${subset}</p:spTgt></p:tgtEl>
    <p:attrNameLst><p:attrName>${attribute}</p:attrName></p:attrNameLst></p:cBhvr>`;
  const color = (shape: number, attribute: string, options: string, subset = '', space = 'rgb') =>
    `<p:animClr clrSpc="${space}" dir="cw">${behavior(shape, attribute, subset)}${options}</p:animClr>`;
  const flag = (shape: number, attribute: string, value: string) =>
    `<p:set>${behavior(shape, attribute)}${to(`<p:strVal val="${value}"/>`)}</p:set>`;
  const container = (type: string, contents: string, conditions = '') =>
    `<p:par><p:cTn id="${++id}" fill="hold" ${type}>${conditions}<p:childTnLst>${contents}</p:childTnLst></p:cTn></p:par>`;
  const page = async (index: number, steps: string[]) => {
    const groups = steps.map(step => container('', container('nodeType="clickEffect" presetClass="emph"', step),
      '<p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>')).join('');
    const sequence = `<p:seq><p:cTn id="${++id}" nodeType="mainSeq"><p:childTnLst>${groups}</p:childTnLst></p:cTn></p:seq>`;
    const timing = `<p:timing><p:tnLst>${container('nodeType="tmRoot"', sequence)}</p:tnLst></p:timing>`;
    const path = `ppt/slides/slide${index}.xml`;
    zip.file(path, (await zip.file(path)!.async('string')).replace('</p:sld>', timing + '</p:sld>'));
  };
  await page(1, [
    color(3, 'style.color', to(rgb('0000FF'))),
    color(3, 'style.color', to(rgb('FF0000')), range(0)),
    color(3, 'style.color', to('<a:srgbClr val="00A000"><a:shade val="50000"/></a:srgbClr>'), range(1))
  ]);
  await page(2, [
    color(32, 'fillcolor', to('<a:schemeClr val="accent2"><a:tint val="40000"/></a:schemeClr>')) +
      flag(32, 'fill.type', 'solid') + flag(32, 'fill.on', 'true'),
    color(31, 'stroke.color', `<p:from>${rgb('204060')}</p:from>${to(rgb('6080A0'))}`),
    color(30, 'fill.color', to(rgb('FF0000'))) + flag(30, 'fill.type', 'solid'),
    color(30, 'fill.color', '<p:by><p:hsl h="7200000" s="0" l="0"/></p:by>', '', 'hsl'),
    color(30, 'fill.color', '<p:by><p:rgb r="33333" g="0" b="50000"/></p:by>'),
    flag(30, 'fill.on', 'false'),
    color(30, 'fill.color', to(rgb('0066FF'))),
    flag(30, 'fill.on', 'true')
  ]);
  return zip.generateAsync({ type: 'uint8array' });
}
