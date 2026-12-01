import type { MediaAsset } from '@filens/core';
import type { ParsedIworkDocument } from './types';

export function clearIworkBytes(bytes: Uint8Array): void {
  if (bytes.byteLength) bytes.fill(0);
}

export function clearIworkMedia(media?: Readonly<Record<string, MediaAsset>>): void {
  if (!media) return;
  for (const asset of Object.values(media)) {
    if (asset.preview) clearIworkBytes(asset.preview.data);
    clearIworkBytes(asset.data);
  }
}

export function clearIworkDocumentMedia(document: ParsedIworkDocument): void {
  clearIworkMedia(document.kind === 'key' ? document.presentation.media : document.media);
}
