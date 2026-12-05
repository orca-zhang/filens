import { describe, expect, it, vi } from 'vitest';
import { IworkPreviewMedia, numbersMediaIds, slideMediaIds } from '../src/worker/preview-media';
import type { SlideModel } from '@filens/core';
import type { ParsedNumbersSheet } from '../src/types';

const asset = { id: '1', contentType: 'image/png', path: 'Data/First.png' };
const sheet = { canvas: { slide: { background: { type: 'picture', mediaId: '1' }, items: [] } }, tables: [] } as unknown as ParsedNumbersSheet;

describe('iWork preview media', () => {
  it('includes picture backgrounds, fills, table cells, and media posters used by slides', () => {
    const picture = (mediaId: string) => ({ type: 'picture', mediaId });
    const slide = { background: picture('background'), items: [
      { kind: 'image', mediaId: 'image' },
      { kind: 'shape', fill: picture('fill') },
      { kind: 'media', mediaId: 'movie', posterMediaId: 'poster' },
      { kind: 'ole', posterMediaId: 'ole-poster' },
      { kind: 'table', cells: [{ fill: picture('table-cell') }, { fill: picture('image') }] }
    ] } as SlideModel;
    expect([...slideMediaIds([slide, slide])]).toEqual(['background', 'image', 'fill', 'movie', 'poster', 'ole-poster', 'table-cell']);
  });

  it('retries failed media and publishes only the bytes of each ZIP member once', async () => {
    const member = Uint8Array.of(0, 1, 2, 3).subarray(1, 3);
    const bytes = vi.fn().mockRejectedValueOnce(new Error('Interrupted read')).mockResolvedValue(member);
    const archive = new Map([['1', { asset, file: { name: asset.path, directory: false, bytes, text: async () => '' } }]]);
    const loader = new IworkPreviewMedia(archive);
    const post = vi.fn();
    await expect(loader.publish(numbersMediaIds([sheet]), post)).rejects.toThrow('Interrupted read');
    expect(post).not.toHaveBeenCalled();

    await loader.publish(numbersMediaIds([sheet]), post);
    const data: Uint8Array = post.mock.calls[0][0]['1'].data;
    expect([...data]).toEqual([1, 2]);
    expect(data.buffer.byteLength).toBe(data.byteLength);
    await loader.publish(numbersMediaIds([sheet]), post);
    expect(post).toHaveBeenLastCalledWith({});
    expect(bytes).toHaveBeenCalledTimes(2);
  });

  it('clears the worker copy after publishing while leaving a borrowed ZIP member readable', async () => {
    const member = Uint8Array.of(1, 2, 3);
    const file = { name: asset.path, directory: false, bytes: async () => member, text: async () => '' };
    const loader = new IworkPreviewMedia(new Map([['1', { asset, file }]]), true);
    const published = vi.fn(media => structuredClone(media));
    await loader.publish(numbersMediaIds([sheet]), published);
    expect([...published.mock.calls[0][0]['1'].data]).toEqual([0, 0, 0]);
    expect([...published.mock.results[0].value['1'].data]).toEqual([1, 2, 3]);
    expect([...member]).toEqual([1, 2, 3]);
  });

  it('clears an encrypted asset that returns after the workbook is closed', async () => {
    const member = Uint8Array.of(1, 2, 3);
    let complete!: (data: Uint8Array) => void;
    const held = new Promise<Uint8Array>(resolve => { complete = resolve; });
    const file = { name: asset.path, directory: false, encrypted: true, bytes: () => held, text: async () => '' };
    const loader = new IworkPreviewMedia(new Map([['1', { asset, file }]]), true);
    const post = vi.fn();
    const publication = loader.publish(numbersMediaIds([sheet]), post);
    loader.close();
    complete(member);
    await expect(publication).rejects.toMatchObject({ name: 'AbortError' });
    expect(post).not.toHaveBeenCalled();
    expect([...member]).toEqual([0, 0, 0]);
  });
});
