import { describe, expect, it, vi } from 'vitest';
import { XMLParser } from 'fast-xml-parser';
import JSZip from 'jszip';
import { loadPptxArchive } from '../src/parser/archive';
import { parseXmlFile, parseXmlFileOrdered, parseXmlFileViews } from '../src/parser/xml';
import { parseOpenXml } from '../src/parser/ordered-xml';
import { readFixture } from '../../core/test/helpers';

const options = { ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false, trimValues: false, parseAttributeValue: false };
const reference = new XMLParser(options);
const orderedReference = new XMLParser({ ...options, preserveOrder: true });

describe('shared ordered and lookup XML views', () => {
  it.each([
    '<a x="one\r\ntwo\tthree">left<!-- comment -->right <![CDATA[raw &amp;]]> tail </a>',
    '<?xml version="1.0" encoding="UTF-8"?><a x="a > b" y=\'a < b\'><b/><b id=""/></a>\n',
    '<a> before <b> middle </b> after <![CDATA[]]></a>'
  ])('preserves ordered text, whitespace and entity semantics: %s', source => {
    expect(parseOpenXml(source)).toEqual(orderedReference.parse(source));
  });

  it('retains the established numeric aliases in the OpenXML fast path', () => {
    expect(parseOpenXml('<a>&#38; &#x26; &#60; &#x3C; &#62; &#x3E; &#34; &#x22; &#39; &#x27; &#8226; &amp;lt; &unknown;</a>'))
      .toEqual([{ a: [{ '#text': `& & < < > > " " ' ' &#8226; &lt; &unknown;` }] }]);
  });

  it('decodes modern review character references once in both parsers', async () => {
    const body = '<a type="&#x1F44D;&#127881; &amp;#x1F44D;">&#x2764;<![CDATA[&#127881;]]></a>';
    const expected = [{ a: [{ '#text': '❤' }, { '#text': '&#127881;' }], ':@': { type: '👍🎉 &#x1F44D;' } }];
    expect(parseOpenXml(body, true)).toEqual(expected);
    const archive = await loadPptxArchive(await new JSZip().file('comments.xml', `<?custom value?>${body}`).generateAsync({ type: 'uint8array' }));
    expect((await parseXmlFileOrdered(archive, 'comments.xml', true))?.at(-1)).toEqual(expected[0]);
  });

  it.each(['__proto__', 'constructor', 'prototype'])('rejects reserved %s tags through the full parser', async tag => {
    const source = `<a><${tag}>value</${tag}></a>`;
    expect(parseOpenXml(source)).toBeNull();
    const archive = await loadPptxArchive(await new JSZip().file('part.xml', source).generateAsync({ type: 'uint8array' }));
    await expect(parseXmlFile(archive, 'part.xml')).rejects.toThrow('[SECURITY]');
    expect(Object.prototype).not.toHaveProperty('value');
  });

  it.each([
    '<!DOCTYPE a [<!ENTITY custom "expanded">]><a>&custom;</a>',
    '<?custom instruction?><a/>',
    '<a constructor="reserved"/>',
    '<__proto__/>',
    '<a><b></a>',
    '<a>'.repeat(103) + '</a>'.repeat(103)
  ])('defers unsupported syntax and excessive nesting: %s', source => {
    expect(parseOpenXml(source)).toBeNull();
  });

  it('retains the full parser for custom entities and processing instructions', async () => {
    for (const source of [
      '<!DOCTYPE a [<!ENTITY custom "expanded">]><a>&custom;</a>',
      '<?custom instruction?><a/>'
    ]) {
      const zip = new JSZip().file('fallback.xml', source);
      const archive = await loadPptxArchive(await zip.generateAsync({ type: 'uint8array' }));
      expect(await parseXmlFileOrdered(archive, 'fallback.xml')).toEqual(orderedReference.parse(source));
      expect(await parseXmlFile(archive, 'fallback.xml')).toEqual(reference.parse(source));
    }
  });

  it('retains attributes, mixed text order, repeated and empty tags', async () => {
    const source = '<?xml version="1.0"?><p:sld xmlns:p="p"><p:p id="0"><p:r>A &amp; B</p:r><p:br/><p:r><![CDATA[C < D]]></p:r><p:fld type="date">2026</p:fld> tail </p:p><p:p/><p:p flag=""/><p:group><p:child/><p:child a="x"/></p:group></p:sld>';
    const zip = new JSZip().file('slide.xml', source);
    const archive = await loadPptxArchive(await zip.generateAsync({ type: 'uint8array' }));
    expect(await parseXmlFile(archive, 'slide.xml')).toEqual(reference.parse(source));
    expect(await parseXmlFileOrdered(archive, 'slide.xml')).toEqual(new XMLParser({ ...options, preserveOrder: true }).parse(source));
    expect(await parseXmlFile(archive, 'missing.xml')).toBeNull();
  });

  it('keeps the 32 most recently used XML parts within the archive cache', async () => {
    const zip = new JSZip();
    const names = Array.from({ length: 33 }, (_, index) => `slide${index}.xml`);
    for (const name of names) zip.file(name, `<slide>${name}</slide>`);
    const archive = await loadPptxArchive(await zip.generateAsync({ type: 'uint8array' }));
    const first = await parseXmlFile(archive, names[0]);
    const second = await parseXmlFile(archive, names[1]);
    for (const name of names.slice(2, -1)) await parseXmlFile(archive, name);
    expect(await parseXmlFile(archive, names[0])).toBe(first);
    await parseXmlFile(archive, names[32]);
    expect(await parseXmlFile(archive, names[0])).toBe(first);
    const reopened = await parseXmlFile(archive, names[1]);
    expect(reopened).toEqual(second);
    expect(reopened).not.toBe(second);
  });

  it('reads both views of an oversized part once even when another part evicts it', async () => {
    const encoder = new TextEncoder();
    let resume!: (value: Uint8Array) => void;
    const bytes = vi.fn(() => new Promise<Uint8Array>(resolve => { resume = resolve; }));
    const small = encoder.encode('<small/>');
    const archive = await loadPptxArchive(new Uint8Array(), { zipEntries: new Map([
      ['large.xml', { name: 'large.xml', directory: false, size: 5 * 1024 * 1024, bytes, text: async () => '' }],
      ['small.xml', { name: 'small.xml', directory: false, size: small.length, bytes: async () => small, text: async () => '' }]
    ]) });
    const earlier = archive.xml('large.xml');
    const views = parseXmlFileViews(archive, 'large.xml');
    await parseXmlFile(archive, 'small.xml');
    expect(archive.xml('large.xml')).not.toBe(earlier);
    resume(encoder.encode('<slide><p>Hello</p></slide>'));
    await expect(views).resolves.toEqual({
      xml: { slide: { p: 'Hello' } }, ordered: [{ slide: [{ p: [{ '#text': 'Hello' }] }] }]
    });
    expect(bytes).toHaveBeenCalledTimes(1);
  });

  it.each([
    '<a><empty/><text>value</text><mixed>before<b/>after</mixed><empty/></a>',
    '<a id="attribute"><id>child</id><x/><x/><y flag=""/></a>',
    '<!DOCTYPE a [<!ENTITY text "value">]><a><x/><x>&text;</x><x flag=""/></a>'
  ])('preserves lookup properties and leaf values: %s', async source => {
    const archive = await loadPptxArchive(await new JSZip().file('part.xml', source).generateAsync({ type: 'uint8array' }));
    expect(await parseXmlFile(archive, 'part.xml')).toEqual(reference.parse(source));
    expect(await parseXmlFileOrdered(archive, 'part.xml')).toEqual(orderedReference.parse(source));
  });

  it('matches the previous lookup parser for every XML part in representative presentations', async () => {
    for (const fixture of [
      'fixtures-text-theme.pptx', 'fixtures-grouped-media.pptx', 'fixtures-table-style-text.pptx',
      '../../apps/demo/public/samples/vue-office-test.pptx',
      '../../apps/demo/public/samples/filens-field-notes.pptx',
      '../../apps/demo/public/samples/rich-pptx-shapes.pptx',
      '../../apps/demo/public/samples/rich-pptx-pictures.pptx',
      '../../apps/demo/public/samples/sample-deck.pptx'
    ]) {
      const bytes = await readFixture(fixture);
      const zip = await JSZip.loadAsync(bytes);
      const archive = await loadPptxArchive(bytes);
      for (const entry of Object.values(zip.files)) {
        if (!entry.name.endsWith('.xml') && !entry.name.endsWith('.rels')) continue;
        const source = await entry.async('text');
        expect(parseOpenXml(source), `${fixture}: ${entry.name}`).toEqual(orderedReference.parse(source));
        expect(await parseXmlFile(archive, entry.name), `${fixture}: ${entry.name}`).toEqual(reference.parse(source));
      }
    }
  });
});
