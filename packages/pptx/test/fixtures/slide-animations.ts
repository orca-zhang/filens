import JSZip from 'jszip';

export async function buildSlideAnimationsFixture(
  base: Uint8Array, mode: 'objects' | 'paragraphs' | 'text' | 'chart' | 'path-chart' | 'scatter-chart' | 'radar-chart'
    | 'interactive' | 'motion' | 'rotation' | 'scale' | 'opacity' | 'repeat' = 'objects'
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  let nextId = 0;
  const wrapper = (nodes: string, attributes: string, conditions = '') => `<p:par>
    <p:cTn id="${++nextId}" ${attributes}>${conditions}<p:childTnLst>${nodes}</p:childTnLst></p:cTn>
  </p:par>`;
  const conditions = (delay: number | 'indefinite') => `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>`;
  const behavior = (shape: number, duration: number | 'indefinite', visibility = false, subset = '', fill = 'hold', delay = 0) => `<p:cBhvr>
    <p:cTn id="${++nextId}" dur="${duration}" fill="${fill}">${delay ? conditions(delay) : ''}</p:cTn>
    <p:tgtEl><p:spTgt spid="${shape}">${subset}</p:spTgt></p:tgtEl>
    ${visibility ? '<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>' : ''}
  </p:cBhvr>`;
  const visibility = (shape: number, enter: boolean, subset?: string) =>
    `<p:set>${behavior(shape, 1, true, subset)}<p:to><p:strVal val="${enter ? 'visible' : 'hidden'}"/></p:to></p:set>`;
  const effect = (shape: number, transition: 'in' | 'out', filter: string, duration: number, subset?: string) =>
    `<p:animEffect transition="${transition}" filter="${filter}">${behavior(shape, duration, false, subset)}</p:animEffect>`;
  const action = (nodes: string, preset: number, mode: 'entr' | 'exit', start: string, delay = 0, iterate = '') =>
    wrapper(nodes, `presetID="${preset}" presetClass="${mode}" fill="hold" nodeType="${start}"`, conditions(delay) + iterate);
  const paragraphRange = (start: number, end: number) => `<p:txEl><p:pRg st="${start}" end="${end}"/></p:txEl>`;
  const click = (nodes: string) => wrapper(nodes, 'fill="hold"', conditions('indefinite'));
  const motion = (shape: number, path: string, fill = 'hold', origin = 'layout', points = '') =>
    `<p:animMotion ${origin ? `origin="${origin}"` : ''} ${path ? `path="${path}"` : ''} pathEditMode="relative">${behavior(shape, 400, false, '', fill)}${points}</p:animMotion>`;
  const move = (nodes: string, delay = 0, settings = '') =>
    wrapper(nodes, `presetClass="path" fill="hold" nodeType="clickEffect" ${settings}`, conditions(delay));
  const spin = (shape: number, angles: string, duration = 400, delay = 0, fill = 'hold') =>
    `<p:animRot ${angles}>${behavior(shape, duration, false, '', fill, delay)}</p:animRot>`;
  const grow = (shape: number, factors: string, duration = 400, delay = 0, fill = 'hold') =>
    `<p:animScale>${behavior(shape, duration, false, '', fill, delay)}${factors}</p:animScale>`;
  const turn = (nodes: string, settings = '') => wrapper(nodes, `presetClass="emph" fill="hold" nodeType="clickEffect" ${settings}`, conditions(0));
  const objectSteps = () => click(
    action(visibility(10, true) + effect(10, 'in', 'fade', 400), 10, 'entr', 'clickEffect') +
      action(visibility(30, true), 1, 'entr', 'withEffect', 120) +
      wrapper(action(effect(31, 'out', 'fade', 200) + visibility(31, false), 10, 'exit', 'afterEffect'), 'fill="hold"', conditions(600)) +
      action(visibility(33, true) + effect(33, 'in', 'wheel(4)', 500), 21, 'entr', 'withEffect') +
      action(effect(34, 'in', 'fade', 200, paragraphRange(20, 20)), 10, 'entr', 'withEffect')
  ) + click(
    action(visibility(32, true) + effect(32, 'in', 'wipe(up)', 400), 22, 'entr', 'clickEffect') +
      action(visibility(30, false), 1, 'exit', 'withEffect')
  );
  const interactiveMain = () => click(action(effect(32, 'in', 'wipe(up)', 400), 22, 'entr', 'clickEffect')) +
    click(action(visibility(32, false), 1, 'exit', 'clickEffect'));
  const interactive = (target: number, groups: string[], restart: string, start: number, next: number, evt = 'onClick') => {
    const condition = (delay: number, event: string) =>
      `<p:cond evt="${event}" delay="${delay}"><p:tgtEl><p:spTgt spid="${target}"/></p:tgtEl></p:cond>`;
    const children = groups.map((group, index) =>
      wrapper(group, 'nodeType="clickPar" fill="hold"', conditions(index === 0 ? 0 : 'indefinite'))).join('');
    return `<p:seq concurrent="1" nextAc="seek">
      <p:cTn id="${++nextId}" restart="${restart}" fill="hold" nodeType="interactiveSeq">
        <p:stCondLst>${condition(start, evt)}</p:stCondLst><p:childTnLst>${children}</p:childTnLst>
      </p:cTn><p:nextCondLst>${condition(next, 'onClick')}</p:nextCondLst></p:seq>`;
  };
  const interactiveSequences = () =>
    interactive(30, [
      action(effect(31, 'in', 'fade', 400), 10, 'entr', 'clickEffect'),
      action(effect(31, 'out', 'wipe(left)', 400), 22, 'exit', 'clickEffect')
    ], 'whenNotActive', 100, 40) +
    interactive(33, [action(effect(34, 'in', 'fade', 400), 10, 'entr', 'clickEffect')], 'never', 50, 0) +
    interactive(10, [action(visibility(38, true), 1, 'entr', 'clickEffect')], 'always', 0, 0) +
    interactive(35, [action(visibility(38, false), 1, 'exit', 'clickEffect')], 'always', 0, 0, 'onBegin') +
    interactive(899, [action(visibility(38, false), 1, 'exit', 'clickEffect')], 'always', 0, 0);
  const motionSteps = () => [
    move(motion(30, 'M 0 0 L 0.2 .1 E'), 80, 'accel="50000" decel="50%"') +
      move(motion(31, 'M 0 0 C 1 1 E', 'hold', 'layout', '<p:to x="10000" y="10000"/>') +
        motion(31, 'M 0 0 Q 1 2 3 4') + motion(31, 'M 0 0 L 1 1 E', 'hold', 'unknown') +
        motion(31, '', 'hold', 'layout', '<p:by x="bogus" y="20000"/>')),
    move(motion(30, 'M 0 0 C 0 .1 .1 .2 .1 .3 E')),
    move(motion(30, 'M .1 .3 l .05 -.1 e'), 0, 'autoRev="1"'),
    move(motion(30, 'M .1 .3 L .05 -.05 E', 'remove')),
    move(motion(10, 'M 0 0 l 5e-2 0 0 5e-2 z')),
    move(motion(30, 'M .675 .2 c .02 .01 .08 -.01 .1 0 E', 'hold', 'parent', '<p:to x="20000" y="20000"/>')),
    move(motion(10, 'M .575 .45 L .475 .45 E', 'remove', '')),
    move(motion(30, '', 'hold', 'layout', '<p:from x="-7500" y="5000"/><p:to x="+10%" y="0"/><p:by x="50000" y="30000"/>')),
    move(motion(13, '', 'hold', '', '<p:by x="-10000" y="5%"/>')),
    move(motion(30, '', 'hold', 'layout', '<p:from x="2000" y="4000"/><p:by x="16000" y="-10000"/>') +
      motion(31, '', 'hold', 'layout', '<p:to x="5000" y="-4000"/>'), 0, 'autoRev="1"')
  ].map(click).join('');
  const rotationSteps = () => [
    turn(spin(30, 'by="3600000"') + spin(30, 'by="1800000"') + spin(31, 'by="-21600000"') + motion(30, 'M 0 0 L .08 .04 E')),
    turn(spin(30, 'by="1200000"', 100) + spin(30, 'by="-2400000"', 200, 200) + spin(30, 'by="1200000"', 100, 400)),
    turn(spin(30, 'from="-1800000" to="9000000"'), 'autoRev="1"'),
    turn(spin(30, 'by="5400000"', 400, 0, 'remove') + spin(30, 'to="5400000"', 200, 200, 'remove')),
    turn(spin(10, 'by="5400000"') + spin(13, 'by="1800000"'))
  ].map(click).join('');
  const scaleSteps = () => [
    turn(grow(30, '<p:by x="2e5"/>') + grow(30, '<p:by x="150%" y="50000"/>', 200, 200) +
      spin(30, 'by="3600000"') + motion(30, 'M 0 0 L .08 .04 E')),
    turn(grow(30, '<p:by x="900000" y="200000"/><p:to x="50%"/>'), 'accel="50000"'),
    turn(grow(30, '<p:from x="50000"/><p:by x="300000" y="200000"/>'), 'autoRev="1"'),
    turn(grow(30, '<p:by x="200000" y="200000"/>', 400, 0, 'remove')),
    turn(grow(10, '<p:by x="200000" y="50000"/>') + grow(13, '<p:by y="300000"/>'))
  ].map(click).join('');
  const opacityBehavior = (shape: number, duration: number | 'indefinite', subset = '', fill = 'hold') =>
    behavior(shape, duration, false, subset, fill).replace('</p:cBhvr>',
      '<p:attrNameLst><p:attrName>style.opacity</p:attrName></p:attrNameLst></p:cBhvr>');
  const opacitySet = (shape: number, value: number, subset = '') =>
    `<p:set>${opacityBehavior(shape, 'indefinite', subset)}<p:to><p:strVal val="${value}"/></p:to></p:set>`;
  const opacityAnim = (shape: number, values: [number, number][], discrete = false, fill = 'hold') =>
    `<p:anim calcmode="${discrete ? 'discrete' : 'lin'}" valueType="num">${opacityBehavior(shape, 400, '', fill)}
      <p:tavLst>${values.map(([time, value]) => `<p:tav tm="${time}"><p:val><p:fltVal val="${value}"/></p:val></p:tav>`).join('')}</p:tavLst></p:anim>`;
  const opacitySteps = () => [
    turn(opacitySet(30, 0.4) + `<p:animEffect filter="image" prLst="opacity: 0.4">${behavior(30, 'indefinite')}</p:animEffect>`),
    action(effect(30, 'out', 'fade', 400), 10, 'exit', 'clickEffect'),
    action(effect(30, 'in', 'fade', 400), 10, 'entr', 'clickEffect'),
    action(effect(30, 'out', 'fade', 400), 10, 'exit', 'clickEffect') +
      turn(opacityAnim(30, [[0, 0.4], [25000, 0.6], [100000, 0.8]]), 'accel="50000"'),
    action(effect(30, 'in', 'fade', 400), 10, 'entr', 'clickEffect'),
    turn(opacityAnim(30, [[0, 0.8], [50000, 0.5], [50000, 0.4], [100000, 0.3]], true, 'remove')),
    turn(opacitySet(34, 0.45, '<p:bg/>') + opacitySet(34, 0.6, paragraphRange(0, 0))),
    turn(opacitySet(34, 0.25))
  ].map(click).join('');
  const timing = (primitive: string, attributes: string) => primitive.replace('<p:cTn ', `<p:cTn ${attributes} `);
  const repeatSteps = () => [
    turn(timing(spin(30, 'by="7200000"', 200), 'repeatCount="2500"')),
    turn(spin(30, 'by="4800000"', 200, 200) + grow(31, '<p:by x="200000"/>'), 'repeatCount="2500"'),
    move(timing(motion(30, 'M 0 0 L .1 .2 E'), 'repeatCount="indefinite" repeatDur="600"')),
    turn(timing(spin(30, 'by="4800000"', 200), 'repeatCount="1500"'), 'repeatCount="1750" autoRev="1"'),
    turn(timing(opacityAnim(30, [[0, 1], [100000, 0.2]]), 'repeatCount="3000" repeatDur="500"')),
    turn(timing(spin(31, 'by="4800000"'), 'repeatCount="0"')),
    turn(spin(31, 'by="4800000"'), 'repeatCount="indefinite"')
  ].map(click).join('');
  const paragraphSteps = () => click(
    action(effect(3, 'in', 'fade', 400, paragraphRange(0, 1)), 10, 'entr', 'clickEffect') +
      action(effect(3, 'out', 'wipe(left)', 200, paragraphRange(3, 3)), 22, 'exit', 'withEffect', 600) +
      action(effect(3, 'in', 'fade', 200, paragraphRange(5, 4)), 10, 'entr', 'withEffect') +
      action(effect(3, 'in', 'fade', 200, paragraphRange(16, 17)), 10, 'entr', 'withEffect') +
      action(effect(3, 'in', 'fade', 200, '<p:txEl><p:charRg st="0" end="99999"/></p:txEl>'), 10, 'entr', 'withEffect')
  ) + click(
    action(visibility(3, true, paragraphRange(3, 4)), 1, 'entr', 'clickEffect')
  ) + click(
    action(visibility(3, false), 1, 'exit', 'clickEffect') +
      action(effect(3, 'in', 'fade', 400, paragraphRange(0, 0)), 10, 'entr', 'withEffect', 100)
  );
  const textSteps = () => click(
    action(effect(3, 'in', 'fade', 400, paragraphRange(3, 3)), 10, 'entr', 'clickEffect', 0,
      '<p:iterate type="wd" backwards="1"><p:tmPct val="50000"/></p:iterate>') +
    action(visibility(3, false, '<p:txEl><p:charRg st="0" end="4"/></p:txEl>'), 1, 'exit', 'withEffect', 600)
  ) + click(
    action(visibility(3, true, paragraphRange(5, 5)), 1, 'entr', 'clickEffect', 0,
      '<p:iterate type="lt"><p:tmAbs val="160"/></p:iterate>') +
    action(effect(3, 'out', 'fade', 400, paragraphRange(11, 11)), 10, 'exit', 'withEffect', 200,
      '<p:iterate type="wd"><p:tmAbs val="150"/></p:iterate>')
  );
  const chartTarget = (step: string, indices = '') =>
    `<p:graphicEl><a:chart xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" bldStep="${step}" ${indices}/></p:graphicEl>`;
  const chartSteps = () => [
    action(visibility(3, true, chartTarget('gridLegend')), 1, 'entr', 'clickEffect') +
      action(visibility(3, true, chartTarget('series', 'seriesIdx="1"')), 1, 'entr', 'withEffect') +
      action(visibility(3, true, chartTarget('category', 'categoryIdx="100"')), 1, 'entr', 'withEffect'),
    action(effect(3, 'in', 'fade', 400, chartTarget('series', 'seriesIdx="17"')), 10, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('category', 'categoryIdx="2"')), 1, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('ptInCategory', 'seriesIdx="40" categoryIdx="3"')), 1, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('ptInSeries', 'seriesIdx="40" categoryIdx="1"')), 1, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('allPts')), 1, 'entr', 'clickEffect')
  ].map(click).join('');
  const pathSteps = () => [
    action(visibility(3, true, chartTarget('gridLegend')), 1, 'entr', 'clickEffect'),
    action(effect(3, 'in', 'fade', 400, chartTarget('category', 'categoryIdx="2"')), 10, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('ptInSeries', 'seriesIdx="40" categoryIdx="3"')), 1, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('category', 'categoryIdx="4"')), 1, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('allPts')), 1, 'entr', 'clickEffect')
  ].map(click).join('');
  const scatterSteps = () => [
    action(visibility(3, true, chartTarget('gridLegend')), 1, 'entr', 'clickEffect'),
    action(effect(3, 'in', 'fade', 400, chartTarget('ptInSeries', 'seriesIdx="0" categoryIdx="2"')), 10, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('ptInCategory', 'seriesIdx="0" categoryIdx="1"')), 1, 'entr', 'clickEffect') +
      action(visibility(3, true, chartTarget('category', 'categoryIdx="4"')), 1, 'entr', 'withEffect'),
    action(visibility(3, true, chartTarget('category', 'categoryIdx="0"')), 1, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('allPts')), 1, 'entr', 'clickEffect'),
    action(effect(3, 'out', 'fade', 400, chartTarget('category', 'categoryIdx="2"')), 10, 'exit', 'clickEffect')
  ].map(click).join('');
  const radarSteps = () => [
    action(visibility(3, true, chartTarget('gridLegend')), 1, 'entr', 'clickEffect'),
    action(effect(3, 'in', 'fade', 400, chartTarget('ptInSeries', 'seriesIdx="7" categoryIdx="0"')), 10, 'entr', 'clickEffect'),
    action(visibility(3, true, chartTarget('ptInCategory', 'seriesIdx="7" categoryIdx="3"')), 1, 'entr', 'clickEffect') +
      action(visibility(3, true, chartTarget('category', 'categoryIdx="2"')), 1, 'entr', 'withEffect'),
    action(visibility(3, true, chartTarget('allPts')), 1, 'entr', 'clickEffect'),
    action(effect(3, 'out', 'fade', 400, chartTarget('ptInSeries', 'seriesIdx="7" categoryIdx="0"')), 10, 'exit', 'clickEffect')
  ].map(click).join('');
  const steps = mode === 'chart' ? chartSteps() : mode === 'path-chart' ? pathSteps() : mode === 'scatter-chart' ? scatterSteps()
    : mode === 'radar-chart' ? radarSteps()
    : mode === 'paragraphs' ? paragraphSteps() : mode === 'text' ? textSteps()
    : mode === 'interactive' ? interactiveMain() : mode === 'motion' ? motionSteps()
    : mode === 'rotation' ? rotationSteps() : mode === 'scale' ? scaleSteps() : mode === 'opacity' ? opacitySteps()
    : mode === 'repeat' ? repeatSteps() : objectSteps();
  const sequence = `<p:seq concurrent="1" nextAc="seek"><p:cTn id="${++nextId}" dur="indefinite" nodeType="mainSeq">
    <p:childTnLst>${steps}</p:childTnLst></p:cTn></p:seq>`;
  const root = wrapper(sequence + (mode === 'interactive' ? interactiveSequences() : ''), 'dur="indefinite" restart="never" nodeType="tmRoot"');
  const path = ['objects', 'interactive', 'motion', 'rotation', 'scale', 'opacity', 'repeat'].includes(mode) ? 'ppt/slides/slide2.xml' : 'ppt/slides/slide1.xml';
  let xml = await zip.file(path)!.async('text');
  if (mode === 'text') xml = xml.replace('中文主题字体', '中👩‍💻e\u0301 字');
  if (mode === 'motion' || mode === 'rotation' || mode === 'scale') {
    xml = xml.replace(/(<p:cNvPr id="30"[^>]*\/>[\s\S]*?)<a:xfrm>/, '$1<a:xfrm rot="1800000">');
  }
  if (mode === 'scale') {
    xml = xml.replace(/(<p:cNvPr id="10"[^>]*\/>[\s\S]*?)<a:xfrm>/, '$1<a:xfrm rot="5400000">');
  }
  const builds = mode === 'paragraphs' ? '<p:bldLst><p:bldP spid="3" grpId="0" build="p"/></p:bldLst>'
    : mode === 'chart' || mode === 'path-chart' || mode === 'scatter-chart' || mode === 'radar-chart' ? `<p:bldLst><p:bldGraphic spid="3" grpId="0"><p:bldSub>
        <a:bldChart xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" bld="${mode === 'chart' ? 'seriesEl' : 'categoryEl'}" animBg="1"/>
      </p:bldSub></p:bldGraphic></p:bldLst>` : '';
  zip.file(path, xml.replace('</p:sld>', `<p:timing><p:tnLst>${root}</p:tnLst>${builds}</p:timing></p:sld>`));
  return zip.generateAsync({ type: 'uint8array' });
}
