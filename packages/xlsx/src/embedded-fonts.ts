import {
  bindPreviewEmbeddedFonts,
  readPreviewFontEmbeddingFlags,
  readPreviewFontMetadata,
  type PreviewFontDiagnostic
} from '@filens/core';

const XLSX_FONT_PATTERN = /^xl\/fonts\/.+\.(?:ttf|otf|odttf|woff2?)$/i;

export interface XlsxEmbeddedFontSource {
  path: string;
  key?: string;
  read: () => Promise<Uint8Array>;
}

export interface XlsxEmbeddedFontRecord {
  path: string;
  family: string;
  weight: string;
  style: 'normal' | 'italic';
}

export function deobfuscateOdttfFont(bytes: Uint8Array, guid: string): boolean {
  const value = guid.startsWith('{') && guid.endsWith('}') ? guid.slice(1, -1) : guid;
  if (bytes.length < 32 || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) return false;
  const hex = value.replace(/-/g, '');
  for (let i = 0; i < 16; i++) {
    const k = parseInt(hex.slice(30 - i * 2, 32 - i * 2), 16);
    bytes[i] ^= k;
    bytes[i + 16] ^= k;
  }
  return true;
}

export function isXlsxEmbeddedFontAllowed(bytes: Uint8Array): boolean {
  const flags = readPreviewFontEmbeddingFlags(bytes);
  if (flags === undefined) return true;
  return (flags & 0x000f) !== 0x0002;
}

function isSfntItalic(bytes: Uint8Array, subfamily?: string): boolean {
  if (subfamily && /italic|oblique/i.test(subfamily)) return true;
  if (bytes.byteLength < 12) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag0 = view.getUint32(0);
  if (tag0 !== 0x00010000 && tag0 !== 0x4f54544f && tag0 !== 0x74727565) return false;
  const numTables = view.getUint16(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (rec + 16 > bytes.byteLength) break;
    if (view.getUint32(rec) === 0x4f532f32) {
      const offset = view.getUint32(rec + 8);
      const length = view.getUint32(rec + 12);
      if (length >= 64 && offset + 64 <= bytes.byteLength) {
        return (view.getUint16(offset + 62) & 0x0001) !== 0;
      }
    }
  }
  return false;
}

function inferGuidFromPath(path: string): string | undefined {
  const match = /([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})/i.exec(path);
  return match?.[1];
}

function fallbackFamilyFromPath(path: string): string {
  const file = path.split('/').pop() ?? path;
  return file.replace(/\.(?:ttf|otf|odttf|woff2?)$/i, '').replace(/[_-]+/g, ' ').trim();
}

export function isXlsxFontPath(path: string): boolean {
  return XLSX_FONT_PATTERN.test(path.replace(/^\/+/, ''));
}

export function createXlsxEmbeddedFonts(
  sources: readonly XlsxEmbeddedFontSource[],
  ownerDocument: Document,
  signal: AbortSignal,
  sensitive = false
) {
  const loaded = new Map<string, XlsxEmbeddedFontRecord[]>();
  const rejected: string[] = [];

  return {
    loaded,
    rejected,
    async load(): Promise<boolean> {
      if (!sources.length || signal.aborted) return false;
      const register = bindPreviewEmbeddedFonts(ownerDocument, signal);
      if (!register) return false;

      for (const source of sources) {
        if (signal.aborted) break;
        let raw: Uint8Array | undefined;
        let working: Uint8Array | undefined;
        try {
          raw = await source.read();
          if (!raw || !raw.byteLength || signal.aborted) continue;
          working = new Uint8Array(raw);
          const key = source.key ?? (source.path.toLowerCase().endsWith('.odttf') ? inferGuidFromPath(source.path) : undefined);
          if (key && !deobfuscateOdttfFont(working, key)) continue;
          if (!isXlsxEmbeddedFontAllowed(working)) {
            rejected.push(source.path);
            continue;
          }
          const metadata = readPreviewFontMetadata(working);
          const family = metadata.fontFamily?.trim() || fallbackFamilyFromPath(source.path);
          if (!family) continue;
          const weight = metadata.traits.weight ? String(metadata.traits.weight) : '400';
          const style: 'normal' | 'italic' = isSfntItalic(working, metadata.subfamily) ? 'italic' : 'normal';
          const ok = await register(family, working, { weight, style });
          if (ok) {
            const norm = family.toLowerCase();
            const list = loaded.get(norm) ?? [];
            list.push({ path: source.path, family, weight, style });
            loaded.set(norm, list);
          }
        } catch {
          /* Ignore malformed or rejected font parts; CSS fallback remains active. */
        } finally {
          working?.fill(0);
          if (sensitive) raw?.fill(0);
        }
      }
      return loaded.size > 0;
    },
    diagnostics(fonts: PreviewFontDiagnostic[]): PreviewFontDiagnostic[] {
      if (!loaded.size) return fonts;
      return fonts.map((font) =>
        loaded.has(font.fontFamily?.trim().toLowerCase() ?? '')
          ? { ...font, status: 'available', source: 'embedded' }
          : font
      );
    }
  };
}
