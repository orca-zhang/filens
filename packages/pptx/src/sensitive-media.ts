import type { ParsedPresentation } from '@filens/core/presentation-support';

type Media = ParsedPresentation['media'][string];

export const sensitiveMedia = new WeakSet<Media>();

export function clearSensitiveMedia(media: Media | undefined): void {
  if (!media || !sensitiveMedia.delete(media)) return;
  if (media.data.byteLength) media.data.fill(0);
  if (media.preview?.data.byteLength) media.preview.data.fill(0);
}
