import JSZip from 'jszip';
import { tone } from './slide-sounds';

export async function buildTimedPlaybackFixture(
  base: Uint8Array, { useTimings = true, loop = true, showAnimation = true, firstDelay = 800, sound = false } = {}
) {
  const zip = await JSZip.loadAsync(base);
  const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rel = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${relationships}/${type}" Target="${target}"/>`;
  const update = async (path: string, transform: (xml: string) => string) =>
    zip.file(path, transform(await zip.file(path)!.async('string')));
  const append = (xml: string, close: string, value: string) => xml.replace(close, value + close);
  const fade = (id: number, nodeType: string, target: number) => `<p:par><p:cTn id="${id}" nodeType="${nodeType}"
    presetClass="entr" presetID="10" fill="hold"><p:childTnLst><p:animEffect transition="in" filter="fade">
    <p:cBhvr><p:cTn id="${id + 1}" dur="400" fill="hold"/><p:tgtEl><p:spTgt spid="${target}"/></p:tgtEl></p:cBhvr>
    </p:animEffect></p:childTnLst></p:cTn></p:par>`;
  const cue = sound ? `<p:audio><p:cMediaNode><p:cTn id="9" dur="900"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>
      <p:tgtEl><p:sndTgt r:embed="rIdTimedCue" name="Cue.wav"/></p:tgtEl></p:cMediaNode></p:audio>` : '';
  const timing = `<p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst>
    <p:seq><p:cTn id="2" nodeType="mainSeq"><p:childTnLst>
      <p:par><p:cTn id="3"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>
      </p:stCondLst><p:childTnLst>${fade(4, 'withEffect', 2)}</p:childTnLst></p:cTn></p:par>
      <p:par><p:cTn id="6"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>
      <p:childTnLst>${fade(7, 'clickEffect', 5)}${cue}</p:childTnLst></p:cTn></p:par>
    </p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
  await update('ppt/slides/slide1.xml', xml => append(xml, '</p:sld>',
    `<p:transition advClick="false" advTm="${firstDelay}"/>` + timing));
  await update('ppt/slides/slide2.xml', xml => xml.replace('<p:sld ', '<p:sld show="0" '));
  const third = await zip.file('ppt/slides/slide3.xml')!.async('string');
  const slideRels = await zip.file('ppt/slides/_rels/slide3.xml.rels')!.async('string');
  zip.file('ppt/slides/slide3.xml', append(third, '</p:sld>', '<p:transition spd="slow" advTm="500"><p:fade/></p:transition>'));
  zip.file('ppt/slides/slide4.xml', append(third, '</p:sld>', '<p:transition advTm="600"/>'));
  zip.file('ppt/slides/slide5.xml', third);
  for (const index of [4, 5]) zip.file(`ppt/slides/_rels/slide${index}.xml.rels`, slideRels);
  if (sound) {
    zip.file('ppt/media/timed-cue.wav', tone(1.1, 500));
    await update('ppt/slides/_rels/slide1.xml.rels', xml => append(xml, '</Relationships>',
      rel('rIdTimedCue', 'audio', '../media/timed-cue.wav')));
  }
  zip.file('ppt/settings/show.xml', `<show:presentationPr xmlns:show="http://schemas.openxmlformats.org/presentationml/2006/main">
    <show:showPr useTimings="${useTimings ? 1 : 0}" loop="${loop ? 1 : 0}" showAnimation="${showAnimation ? 1 : 0}">
      <show:present/><show:sldRg st="1" end="4"/>
    </show:showPr></show:presentationPr>`);
  await update('ppt/_rels/presentation.xml.rels', xml => append(xml, '</Relationships>',
    rel('rIdTimed4', 'slide', 'slides/slide4.xml') + rel('rIdTimed5', 'slide', 'slides/slide5.xml') +
    rel('rIdTimedSettings', 'presProps', 'settings/show.xml')));
  await update('ppt/presentation.xml', xml => append(xml, '</p:sldIdLst>',
    '<p:sldId id="259" r:id="rIdTimed4"/><p:sldId id="260" r:id="rIdTimed5"/>'));
  await update('[Content_Types].xml', xml => append(xml, '</Types>',
    [4, 5].map(index => `<Override PartName="/ppt/slides/slide${index}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('') +
    '<Override PartName="/ppt/settings/show.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>' +
    (sound ? '<Default Extension="wav" ContentType="audio/wav"/>' : '')));
  return zip.generateAsync({ type: 'uint8array' });
}
