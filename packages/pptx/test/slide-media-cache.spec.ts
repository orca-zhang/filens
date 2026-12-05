import { MediaRegistry, type ParsedPresentation, type SlideModel } from '@filens/core/presentation-support';
import { expect, it } from 'vitest';
import { SlideMediaCache } from '../src/slide-media-cache';
import { sensitiveMedia } from '../src/sensitive-media';

it('keeps 24 recent offscreen parts and retains shared and review-source media', () => {
  const size = { width: 1, height: 1 };
  const slide = (id: string): SlideModel => ({
    ...size, id, index: 0, title: '', warnings: [], items: [], background: { type: 'picture', mediaId: id }
  });
  const slides = Array.from({ length: 26 }, (_, index) => slide(`picture-${index}`));
  const shared = slide('shared'), review = slide('review');
  const presentation: ParsedPresentation = {
    slides, size, theme: { colors: {}, fonts: {} }, warnings: [],
    commentSources: [{ master: { id: '1' }, slide: review }],
    media: Object.fromEntries([...slides, shared, review].map(({ id }) => [id, {
      id, path: id, contentType: 'image/png', data: new Uint8Array([1])
    }]))
  };
  const evicted = presentation.media['picture-0'];
  evicted.preview = { contentType: 'image/svg+xml', data: new Uint8Array([2]) };
  sensitiveMedia.add(evicted);
  sensitiveMedia.add(presentation.media.shared);
  const cache = new SlideMediaCache(presentation, new MediaRegistry(presentation));
  cache.update([...slides, shared]);
  for (let index = 1; index < slides.length; index++) cache.update([shared, ...slides.slice(index)]);
  expect(presentation.media['picture-0']).toBeUndefined();
  expect(evicted.data[0]).toBe(0);
  expect(evicted.preview.data[0]).toBe(0);
  expect(Object.keys(presentation.media)).toHaveLength(27);
  expect(presentation.media.shared).toBeDefined();
  expect(presentation.media.shared.data[0]).toBe(1);
  expect(presentation.media.review).toBeDefined();
});
