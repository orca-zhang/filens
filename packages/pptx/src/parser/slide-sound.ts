import type { XmlElement } from './xml';

export type ResolveSound = (relationship: string) => string | undefined;

const relationships = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships'
]);

export function embeddedSound(node: XmlElement | undefined, resolve?: ResolveSound): string | undefined {
  if (!node || !resolve) return undefined;
  const id = Object.entries(node.attributes).find(([name]) => name.endsWith(':embed') &&
    relationships.has(node.bindings.get(name.slice(0, -6)) ?? ''))?.[1];
  return typeof id === 'string' && id.length ? resolve(id) : undefined;
}
