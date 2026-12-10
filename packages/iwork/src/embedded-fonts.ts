import {
  bindPreviewEmbeddedFonts,
  readPreviewFontEmbeddingFlags,
  readPreviewFontMetadata,
  type PreviewFontDiagnostic
} from '@filens/core';

const FONT_FILE_PATTERN = /\.(?:ttf|otf|woff2?)$/i;

export interface IworkFontAsset {
  data?: Uint8Array;
  read?: () => Promise<Uint8Array>;
  contentType?: string;
}

export interface IworkEmbeddedFontRecord {
  path: string;
  family: string;
  weight: string;
  style: 'normal' | 'italic';
}

/**
 * OpenType OS/2 fsType bits 0-3:
 * 0x0002 alone means Restricted License embedding (embedding prohibited).
 */
export function isIworkEmbeddedFontAllowed(bytes: Uint8Array): boolean {
  const flags = readPreviewFontEmbeddingFlags(bytes);
  if (flags === undefined) return true;
  const licenseBits = flags & 0x000f;
  return licenseBits !== 0x0002;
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
    if (view.getUint32(rec) === 0x4f532f32) { // 'OS/2'
      const offset = view.getUint32(rec + 8);
      const length = view.getUint32(rec + 12);
      if (length >= 64 && offset + 64 <= bytes.byteLength) {
        return (view.getUint16(offset + 62) & 0x0001) !== 0;
      }
    }
  }
  return false;
}

function fallbackFamilyFromPath(path: string): string {
  const file = path.split('/').pop() ?? path;
  return file.replace(FONT_FILE_PATTERN, '').replace(/[_-]+/g, ' ').trim();
}

export function collectIworkFontEntries(
  assets: Readonly<Record<string, IworkFontAsset>> | undefined
): Array<{ path: string; entry: IworkFontAsset }> {
  if (!assets) return [];
  return Object.entries(assets)
    .filter(([path, entry]) => FONT_FILE_PATTERN.test(path) || Boolean(entry.contentType && /font/i.test(entry.contentType)))
    .map(([path, entry]) => ({ path, entry }));
}

export function createIworkEmbeddedFonts(
  assets: Readonly<Record<string, IworkFontAsset>> | undefined,
  ownerDocument: Document,
  signal: AbortSignal,
  sensitive = false
) {
  const entries = collectIworkFontEntries(assets);
  const loaded = new Map<string, IworkEmbeddedFontRecord[]>();
  const rejected: string[] = [];

  return {
    loaded,
    rejected,
    async load(): Promise<boolean> {
      if (!entries.length || signal.aborted) return false;
      const register = bindPreviewEmbeddedFonts(ownerDocument, signal);
      if (!register) return false;

      for (const { path, entry } of entries) {
        if (signal.aborted) break;
        let bytes: Uint8Array | undefined;
        try {
          bytes = entry.read ? await entry.read() : entry.data;
          if (!bytes || !bytes.byteLength || signal.aborted) continue;
          if (!isIworkEmbeddedFontAllowed(bytes)) {
            rejected.push(path);
            continue;
          }
          const metadata = readPreviewFontMetadata(bytes);
          const family = metadata.fontFamily?.trim() || fallbackFamilyFromPath(path);
          if (!family) continue;
          const weight = metadata.traits.weight ? String(metadata.traits.weight) : '400';
          const style: 'normal' | 'italic' = isSfntItalic(bytes, metadata.subfamily) ? 'italic' : 'normal';
          const bufferCopy = new Uint8Array(bytes);
          try {
            const ok = await register(family, bufferCopy, { weight, style });
            if (ok) {
              const key = family.toLowerCase();
              const list = loaded.get(key) ?? [];
              list.push({ path, family, weight, style });
              loaded.set(key, list);
            }
          } finally {
            bufferCopy.fill(0);
          }
        } catch {
          /* Malformed or unsupported font entries fall back cleanly to CSS stacks. */
        } finally {
          if (sensitive && bytes && bytes !== entry.data) bytes.fill(0);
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
