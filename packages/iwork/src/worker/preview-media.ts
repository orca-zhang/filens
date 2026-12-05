import type { FillStyle, SlideModel } from '@filens/core';
import { readMediaEntry, type ArchiveMediaEntry } from '../parser/archive';
import { clearIworkBytes, clearIworkMedia } from '../media-bytes';
import type { IworkImageAsset, ParsedNumbersSheet } from '../types';

export class IworkPreviewMedia {
  private readonly sent = new Set<string>();
  private readonly reads = new Map<string, Promise<IworkImageAsset>>();
  private closed = false;

  constructor(private readonly entries: ReadonlyMap<string, ArchiveMediaEntry>, private readonly sensitive = false) {}

  close(): void {
    this.closed = true;
    if (this.sensitive) for (const read of this.reads.values()) {
      void read.then(asset => clearIworkBytes(asset.data), () => {});
    }
    this.reads.clear();
  }

  async publish(ids: Iterable<string>, send: (media: Record<string, IworkImageAsset>) => void): Promise<void> {
    const media: Record<string, IworkImageAsset> = {};
    this.checkOpen();
    if (this.sent.size !== this.entries.size) {
      for (const id of ids) {
        if (this.sent.has(id) || media[id]) continue;
        const entry = this.entries.get(id);
        if (!entry) continue;
        let read = this.reads.get(id);
        if (!read) {
          read = readMediaEntry(entry, undefined, this.sensitive).then(asset => {
            // A stored member can be a view into the complete ZIP or its tail.
            // Clone only that member when the result crosses the worker boundary.
            const { data } = asset;
            if (data.byteLength !== data.buffer.byteLength) {
              asset.data = new Uint8Array(data);
              if (this.sensitive) clearIworkBytes(data);
            }
            return asset;
          }).catch(error => {
            this.reads.delete(id);
            throw error;
          });
          this.reads.set(id, read);
        }
        media[id] = await read;
        this.checkOpen();
      }
    }

    // Other preview requests can complete while this one is reading. Only the
    // first response to publish an asset sends its bytes to the viewer.
    for (const id of Object.keys(media)) if (this.sent.has(id)) delete media[id];
    send(media);
    for (const id of Object.keys(media)) {
      this.sent.add(id);
      this.reads.delete(id);
    }
    if (this.sensitive) clearIworkMedia(media);
  }

  private checkOpen(): void {
    if (this.closed) throw new DOMException('iWork media read cancelled.', 'AbortError');
  }
}

function addPictureFill(ids: Set<string>, fill?: FillStyle): void {
  if (fill?.type === 'picture' && fill.mediaId) ids.add(fill.mediaId);
}

export function slideMediaIds(slides: Iterable<SlideModel>): Set<string> {
  const ids = new Set<string>();
  for (const slide of slides) {
    addPictureFill(ids, slide.background);
    for (const item of slide.items) {
      addPictureFill(ids, item.fill);
      if (item.kind === 'image' || item.kind === 'media') ids.add(item.mediaId);
      if ((item.kind === 'media' || item.kind === 'ole') && item.posterMediaId) ids.add(item.posterMediaId);
      if (item.kind === 'table') for (const cell of item.cells) addPictureFill(ids, cell.fill);
    }
  }
  return ids;
}

export function* numbersMediaIds(sheets: Iterable<ParsedNumbersSheet>): IterableIterator<string> {
  for (const sheet of sheets) {
    const ids = slideMediaIds([sheet.canvas.slide]);
    for (const { item } of sheet.tables) {
      const styles = item.blankCellStyles;
      if (!styles) continue;
      addPictureFill(ids, styles.gridPaint.bandedFill);
      for (const paint of Object.values(styles.defaults)) addPictureFill(ids, paint.fill);
      for (const paint of Object.values(styles.rows)) addPictureFill(ids, paint.fill);
      for (const paint of Object.values(styles.columns)) addPictureFill(ids, paint.fill);
    }
    yield* ids;
  }
}
