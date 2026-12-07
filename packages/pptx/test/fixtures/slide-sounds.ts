import JSZip from 'jszip';

const soundRelationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/audio';
export const cueAudioPart = 'ppt/media/animation-cue.wav';
export const transitionAudioPart = 'ppt/media/transition-cue.wav';

export function tone(seconds: number, pitch: number): Uint8Array {
  const sampleRate = 16000;
  const samples = Math.round(seconds * sampleRate);
  const data = new Uint8Array(44 + samples * 2);
  const writer = new DataView(data.buffer);
  const text = (offset: number, value: string) => data.set(new TextEncoder().encode(value), offset);
  text(0, 'RIFF');
  writer.setUint32(4, data.length - 8, true);
  text(8, 'WAVEfmt ');
  writer.setUint32(16, 16, true);
  writer.setUint16(20, 1, true);
  writer.setUint16(22, 1, true);
  writer.setUint32(24, sampleRate, true);
  writer.setUint32(28, sampleRate * 2, true);
  writer.setUint16(32, 2, true);
  writer.setUint16(34, 16, true);
  text(36, 'data');
  writer.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) writer.setInt16(44 + i * 2, Math.round(1400 * Math.sin(2 * Math.PI * pitch * i / sampleRate)), true);
  return data;
}

export async function buildSlideSoundsFixture(base: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const relationship = (id: string, target: string, external = false) =>
    `<Relationship Id="${id}" Type="${soundRelationship}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`;
  const begin = (id: number, delay: number) => `<p:cond evt="begin" delay="${delay}"><p:tn val="${id}"/></p:cond>`;
  const audio = (relationship: string, when: string, id: number, options = '', media = '') => `<p:audio><p:cMediaNode ${media}>
    <p:cTn id="${id}" display="0" ${options}><p:stCondLst>${when}</p:stCondLst></p:cTn>
    <p:tgtEl><p:sndTgt r:embed="${relationship}" name="Cue.wav"/></p:tgtEl></p:cMediaNode></p:audio>`;
  const timing = `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" nodeType="tmRoot"><p:childTnLst>
    <p:seq><p:cTn id="2" nodeType="mainSeq"><p:childTnLst>
      <p:par><p:cTn id="3"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>
        <p:par><p:cTn id="4" nodeType="clickEffect"><p:stCondLst><p:cond delay="60"/></p:stCondLst><p:subTnLst>
          ${audio('rIdCue', begin(4, 180), 5, 'dur="1400"', 'vol="35000"')}
          ${audio('rIdOutsideCue', begin(4, 0), 6)}
          ${audio('rIdCue', begin(98, 0), 7)}
        </p:subTnLst></p:cTn></p:par>
      </p:childTnLst></p:cTn></p:par>
      <p:par><p:cTn id="8"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>
        ${audio('rIdCue', '<p:cond delay="0"/>', 9)}
      </p:childTnLst></p:cTn></p:par>
    </p:childTnLst></p:cTn></p:seq>
    <p:seq><p:cTn id="10" nodeType="interactiveSeq" restart="whenNotActive"><p:stCondLst>
      <p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="5"/></p:tgtEl></p:cond>
    </p:stCondLst><p:childTnLst>
      <p:par><p:cTn id="11"><p:childTnLst>
        <p:par><p:cTn id="12" nodeType="clickEffect"><p:subTnLst>${audio('rIdCue', begin(12, 0), 13)}</p:subTnLst></p:cTn></p:par>
      </p:childTnLst></p:cTn></p:par>
    </p:childTnLst></p:cTn></p:seq>
  </p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
  for (const [slide, value, relations] of [
    [1, timing, relationship('rIdCue', '../media/animation-cue.wav') +
      relationship('rIdOutsideCue', 'https://example.invalid/outside.wav', true)],
    [2, '<p:transition><p:sndAc><p:stSnd loop="1"><p:snd r:embed="rIdTransitionCue"/></p:stSnd></p:sndAc></p:transition>',
      relationship('rIdTransitionCue', '../media/transition-cue.wav')],
    [3, '<p:transition><p:sndAc><p:endSnd/></p:sndAc></p:transition>', '']
  ] as const) {
    const path = `ppt/slides/slide${slide}.xml`;
    zip.file(path, (await zip.file(path)!.async('string')).replace('</p:sld>', value + '</p:sld>'));
    if (relations) {
      const path = `ppt/slides/_rels/slide${slide}.xml.rels`;
      zip.file(path, (await zip.file(path)!.async('string')).replace('</Relationships>', relations + '</Relationships>'));
    }
  }
  const contentTypes = '[Content_Types].xml';
  const xml = await zip.file(contentTypes)!.async('string');
  zip.file(contentTypes, xml.replace('</Types>', '<Default Extension="wav" ContentType="audio/wav"/></Types>'));
  zip.file(cueAudioPart, tone(1.8, 500));
  zip.file(transitionAudioPart, tone(0.8, 280));
  return zip.generateAsync({ type: 'uint8array' });
}
