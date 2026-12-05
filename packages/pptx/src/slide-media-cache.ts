import type { MediaRegistry, ParsedPresentation, SlideModel } from '@filens/core/presentation-support';
import { slideMediaIds } from './parser/load-pptx';
import { clearSensitiveMedia } from './sensitive-media';

const MAX_OFFSCREEN_PARTS = 24;
const MAX_OFFSCREEN_BYTES = 8 * 1024 * 1024;

export class SlideMediaCache {
  private readonly reviewMedia = new Set<string>();
  private readonly held = new Set<Set<string>>();
  private readonly idle = new Map<string, number>();
  private idleBytes = 0;
  private visible = new Set<string>();
  private active: Set<string>;

  constructor(private readonly presentation: ParsedPresentation, private readonly registry: MediaRegistry) {
    this.active = new Set(Object.keys(presentation.media));
    for (const { slide } of presentation.commentSources ?? []) {
      for (const id of slideMediaIds(slide.items, slide.background)) this.reviewMedia.add(id);
    }
  }

  update(slides: Iterable<SlideModel>): void {
    const visible = new Set<string>();
    for (const slide of slides) {
      for (const id of slideMediaIds(slide.items, slide.background)) visible.add(id);
    }
    this.visible = visible;
    this.trim();
  }

  hold(slide: SlideModel): () => void {
    const ids = slideMediaIds(slide.items, slide.background);
    this.held.add(ids);
    return () => {
      this.held.delete(ids);
      this.trim();
    };
  }

  private trim(): void {
    const next = new Set([...this.reviewMedia, ...this.visible]);
    for (const ids of this.held) for (const id of ids) next.add(id);
    for (const id of next) {
      const bytes = this.idle.get(id);
      if (bytes === undefined) continue;
      this.idle.delete(id);
      this.idleBytes -= bytes;
    }
    for (const id of this.active) {
      if (next.has(id)) continue;
      const media = this.presentation.media[id];
      if (!media) continue;
      const bytes = media.data.byteLength + (media.preview?.data.byteLength ?? 0);
      if (bytes > MAX_OFFSCREEN_BYTES) this.evict(id);
      else {
        this.idle.set(id, bytes);
        this.idleBytes += bytes;
      }
    }
    this.active = next;
    while (this.idle.size > MAX_OFFSCREEN_PARTS || this.idleBytes > MAX_OFFSCREEN_BYTES) {
      const [id, bytes] = this.idle.entries().next().value!;
      this.idle.delete(id);
      this.idleBytes -= bytes;
      this.evict(id);
    }
  }

  private evict(id: string): void {
    this.registry.evict(id);
    clearSensitiveMedia(this.presentation.media[id]);
    delete this.presentation.media[id];
  }
}
