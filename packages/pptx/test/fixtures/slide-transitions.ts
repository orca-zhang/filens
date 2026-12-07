import JSZip from 'jszip';
import { tone } from './slide-sounds';

const powerPoint2010 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
const compatibility = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

export async function buildSlideTransitionsFixture(base: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const transitions = [
    '<p:transition advClick="false"><p:fade thruBlk="1"/></p:transition>',
    `<mc:AlternateContent xmlns:mc="${compatibility}" xmlns:motion="${powerPoint2010}" xmlns:foreign="urn:test">
      <mc:Choice Requires="foreign"><p:transition><p:cut/></p:transition></mc:Choice>
      <mc:Choice Requires="motion"><p:transition spd="fast" advTm="0" motion:dur="1.6s"><p:push dir="u"/></p:transition></mc:Choice>
      <mc:Fallback><p:transition spd="slow"><p:push dir="u"/></p:transition></mc:Fallback>
    </mc:AlternateContent>`,
    `<mc:AlternateContent xmlns:mc="${compatibility}" xmlns:p14="${powerPoint2010}">
      <mc:Choice Requires="p14"><p:transition spd="med" p14:dur="1200"><p14:ripple dir="ld"/></p:transition></mc:Choice>
      <mc:Fallback><p:transition spd="slow"><p:wipe dir="r"/></p:transition></mc:Fallback>
    </mc:AlternateContent>`
  ];
  for (const [index, transition] of transitions.entries()) {
    const path = `ppt/slides/slide${index + 1}.xml`;
    const slide = await zip.file(path)!.async('text');
    zip.file(path, slide.replace('</p:sld>', transition + '</p:sld>'));
  }
  return zip.generateAsync({ type: 'uint8array' });
}

export const masterTransitionAudio = 'ppt/media/master-transition.wav';
export const layoutTransitionAudio = 'ppt/media/layout-transition.wav';

export async function buildSlidingTransitionsFixture(base: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const effects = ['<p:cover/>', '<p:cover dir="rd"/>', '<p:pull dir="lu"/>'];
  for (const [index, effect] of effects.entries()) {
    const path = `ppt/slides/slide${index + 1}.xml`;
    const xml = await zip.file(path)!.async('text');
    zip.file(path, xml.replace('</p:sld>', `<p:transition spd="slow">${effect}</p:transition></p:sld>`));
  }
  return zip.generateAsync({ type: 'uint8array' });
}

export async function buildMaskedTransitionsFixture(base: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const effects = ['', '<p:split orient="horz" dir="in"/>', '<p:split/>',
    '<p:split orient="vert" dir="in"/>', '<p:split orient="vert"/>', '<p:wipe dir="r"/>', '<p:wipe dir="u"/>'];
  const relationshipNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const slideRelationships = await zip.file('ppt/slides/_rels/slide3.xml.rels')!.async('string');
  for (const part of ['ppt/slideLayouts/slideLayout1.xml', 'ppt/slideMasters/slideMaster1.xml']) {
    const xml = await zip.file(part)!.async('string');
    zip.file(part, xml.replace(/(<\/p:grpSpPr>)[\s\S]*?<\/p:spTree>/, '$1</p:spTree>'));
  }
  for (const [index, effect] of effects.entries()) {
    const number = index + 1;
    const color = index % 2 ? '0000C8' : 'C80000';
    zip.file(`ppt/slides/slide${number}.xml`, `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:bg><p:bgPr>
      <a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
      <p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>
      </p:cSld>${effect ? `<p:transition spd="slow">${effect}</p:transition>` : ''}</p:sld>`);
    zip.file(`ppt/slides/_rels/slide${number}.xml.rels`, slideRelationships);
  }
  const appended = effects.slice(3).map((_, index) => index + 4);
  const presentation = 'ppt/presentation.xml';
  zip.file(presentation, (await zip.file(presentation)!.async('string')).replace('</p:sldIdLst>', appended.map(number =>
    `<p:sldId id="${255 + number}" r:id="rIdMask${number}"/>`).join('') + '</p:sldIdLst>'));
  const relationships = 'ppt/_rels/presentation.xml.rels';
  zip.file(relationships, (await zip.file(relationships)!.async('string')).replace('</Relationships>', appended.map(number =>
    `<Relationship Id="rIdMask${number}" Type="${relationshipNamespace}/slide" Target="slides/slide${number}.xml"/>`).join('') + '</Relationships>'));
  const types = '[Content_Types].xml';
  zip.file(types, (await zip.file(types)!.async('string')).replace('</Types>', appended.map(number =>
    `<Override PartName="/ppt/slides/slide${number}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('') + '</Types>'));
  return zip.generateAsync({ type: 'uint8array' });
}

export async function buildInheritedTransitionsFixture(base: Uint8Array, stopSound = true): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const update = async (path: string, replacement: (xml: string) => string) => {
    zip.file(path, replacement(await zip.file(path)!.async('string')));
  };
  const master = 'ppt/slideMasters/slideMaster1.xml';
  const masterRelationships = 'ppt/slideMasters/_rels/slideMaster1.xml.rels';
  const layout = 'ppt/slideLayouts/slideLayout1.xml';
  const layoutRelationships = 'ppt/slideLayouts/_rels/slideLayout1.xml.rels';
  const sound = (loop: boolean) => `<p:sndAc><p:stSnd loop="${loop ? 1 : 0}"><p:snd r:embed="rIdSound" name="Transition.wav"/></p:stSnd></p:sndAc>`;
  const relationship = (id: string, type: string, path: string) =>
    `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${path}"/>`;
  const addRelationship = (xml: string, value: string) => xml.replace('</Relationships>', value + '</Relationships>');

  zip.file('ppt/slideLayouts/slideLayout2.xml', await zip.file(layout)!.async('string'));
  zip.file('ppt/slideLayouts/_rels/slideLayout2.xml.rels', await zip.file(layoutRelationships)!.async('string'));
  await update(master, xml => xml
    .replace('</p:sldLayoutIdLst>', '<p:sldLayoutId id="2147483650" r:id="rIdLayout2"/></p:sldLayoutIdLst>')
    .replace('</p:sldMaster>', '<p:transition advClick="false" advTm="2200"><p:fade thruBlk="1"/>' +
      sound(true) + '</p:transition></p:sldMaster>'));
  await update(masterRelationships, xml => addRelationship(xml,
    relationship('rIdLayout2', 'slideLayout', '../slideLayouts/slideLayout2.xml') +
    relationship('rIdSound', 'audio', '../media/master-transition.wav')));
  await update(layout, xml => xml.replace('</p:sldLayout>', `
    <mc:AlternateContent xmlns:mc="${compatibility}" xmlns:p14="${powerPoint2010}">
      <mc:Choice Requires="p14"><p:transition spd="med" p14:dur="1200"><p14:ripple dir="ld"/></p:transition></mc:Choice>
      <mc:Fallback><p:transition spd="slow"><p:wipe dir="r"/>${sound(false)}</p:transition></mc:Fallback>
    </mc:AlternateContent></p:sldLayout>`));
  await update(layoutRelationships, xml => addRelationship(xml, relationship('rIdSound', 'audio', '../media/layout-transition.wav')));
  await update('ppt/slides/_rels/slide2.xml.rels', xml => addRelationship(xml,
    relationship('rIdSound', 'audio', '../media/master-transition.wav')));
  await update('ppt/slides/_rels/slide3.xml.rels', xml => xml.replace('slideLayout1.xml', 'slideLayout2.xml'));
  await update('ppt/slides/slide1.xml', xml => xml.replace('</p:sld>', (stopSound
    ? '<p:transition><p:sndAc><p:endSnd/></p:sndAc></p:transition>' : '<p:transition/>') + '</p:sld>'));
  await update('[Content_Types].xml', xml => xml.replace('</Types>',
    '<Default Extension="wav" ContentType="audio/wav"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/></Types>'));
  zip.file(masterTransitionAudio, tone(1.1, 260));
  zip.file(layoutTransitionAudio, tone(0.7, 440));
  return zip.generateAsync({ type: 'uint8array' });
}
