import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createPdfFixture } from '../../../packages/pdf/test/fixtures/document.mjs';
import { createPdfConcurrentOutlineFixture, createPdfOutlineFixture, servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

async function openOutlinePreview(page: Page, source: string, name: string) {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, source, name }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host, { fit: 'none' });
    Object.assign(window, { outlinePdf: session });
    await session.load(source, { descriptor: { source, name } });
  }, { moduleUrl, source, name });
}

test('keeps page navigation responsive with eight expanded PDF bookmark branches', async ({ page }) => {
  const { bytes, branchOffsets, targetOffset } = createPdfConcurrentOutlineFixture();
  const server = await servePdfFixture(bytes);
  const requests = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const background = () => branchOffsets.flatMap(requests);
  const outline = page.locator('.pdfv-outline');
  const slot = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  server.pauseRanges(branchOffsets);
  try {
    await openOutlinePreview(page, server.url, 'concurrent-bookmarks.pdf');
    await expect(slot(0).locator('canvas[data-rendered="true"]')).toBeInViewport();
    await outline.locator('summary').click();
    const toggle = (action: string, index: number) => outline.getByRole('button', { name: `${action} Chapter ${index}`, exact: true });
    for (let index = 1; index <= branchOffsets.length; index++) await toggle('Expand', index).click();
    await expect.poll(() => background().length).toBeGreaterThanOrEqual(4);
    expect(requests(targetOffset)).toHaveLength(0);

    await page.evaluate(() => (window as any).outlinePdf.goToPage(11));
    await expect(slot(11).locator('canvas[data-rendered="true"]')).toBeInViewport({ timeout: 5000 });
    await expect(slot(11).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Outline fixture page 12');
    expect(background()).toHaveLength(4);
    expect(background().every(request => !request.cancelled && request.bytesSent === 0)).toBe(true);

    await toggle('Collapse', 8).click();
    expect(requests(branchOffsets[7])).toHaveLength(0);
    await toggle('Collapse', 1).click();
    await expect.poll(() => requests(branchOffsets[0])[0]?.cancelled).toBe(true);
    await expect.poll(() => requests(branchOffsets[4])[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    await expect(outline.getByRole('button', { name: 'Section 7', exact: true })).toBeVisible();
    expect(requests(branchOffsets[7])).toHaveLength(0);
    await toggle('Expand', 1).click();
    await toggle('Expand', 8).click();
    await expect(outline.getByRole('button', { name: 'Section 1', exact: true })).toBeVisible();
    await expect(outline.getByRole('button', { name: 'Section 8', exact: true })).toBeVisible();
    expect(requests(branchOffsets[0])).toHaveLength(2);
    expect(requests(branchOffsets[7])).toHaveLength(1);
    await page.evaluate(() => (window as any).outlinePdf.destroy());
  } finally { await server.close(); }
});

test('reads independent PDF bookmark actions in bounded groups and releases them on close or failure', async ({ page }) => {
  const { bytes, actionOffsets } = createPdfOutlineFixture({ extraBookmarks: 8, indirectActions: true });
  const server = await servePdfFixture(bytes);
  const held = actionOffsets.slice(2, 6);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const outline = page.locator('.pdfv-outline');
  const summary = outline.locator('summary');
  const slot = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  const paused = (attempt: number) => held.every(offset => reads(offset)[attempt]?.bytesSent === 0);
  const cancelled = (attempt: number) => held.every(offset => reads(offset)[attempt]?.cancelled);
  try {
    await openOutlinePreview(page, server.url, 'indirect-bookmark-actions.pdf');
    await expect(slot(0).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 1');
    for (const offset of actionOffsets) expect(reads(offset)).toHaveLength(0);
    server.pauseRanges(held);
    await summary.click();
    await expect.poll(() => paused(0)).toBe(true);
    for (const offset of actionOffsets.slice(6)) expect(reads(offset)).toHaveLength(0);
    const available = outline.getByRole('button', { name: 'Extra bookmark 2', exact: true });
    await expect(available).toBeVisible();
    await expect(outline.getByRole('button', { name: 'Extra bookmark 3', exact: true })).toHaveCount(0);
    await available.evaluate(item => { item.setAttribute('data-original-bookmark', 'true'); });
    await available.press('Enter');
    await expect(slot(8).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 9');
    await expect.poll(() => cancelled(0)).toBe(true);

    await summary.press('Enter');
    await expect.poll(() => paused(1)).toBe(true);
    server.disconnectRange(held[2]);
    await expect(outline.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    await expect.poll(() => cancelled(1)).toBe(true);
    server.resumeRanges();
    await outline.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(outline.getByRole('button', { name: /^Extra bookmark / })).toHaveText(
      Array.from({ length: 8 }, (_, i) => `Extra bookmark ${i + 1}`));
    await expect(available).toHaveAttribute('data-original-bookmark', 'true');
    await outline.getByRole('button', { name: 'Extra bookmark 6', exact: true }).click();
    await expect(slot(12).locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(slot(12).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 13');
  } finally { await server.close(); }
});

test('reads PDF bookmarks on demand and cancels displaced outline and destination reads', async ({ page }) => {
  const { bytes, outlineOffset, destinationOffset, childOffset, nextOffset } = createPdfOutlineFixture({
    extraBookmarks: 104, deferOutline: true, deferBookmarkAt: 102
  });
  const server = await servePdfFixture(bytes);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const outline = page.locator('.pdfv-outline');
  const summary = outline.locator('summary');
  const root = page.locator('.pdfv-preview');
  const slot = (index: number) => root.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  const state = () => page.evaluate(() => (window as any).outlinePdf.getState());
  const position = (index: number) => slot(index).evaluate(element => {
    const root = element.closest('.pdfv-preview')!.getBoundingClientRect(), page = element.getBoundingClientRect();
    return { x: root.left - page.left, y: root.top - page.top };
  });
  try {
    await openOutlinePreview(page, server.url, 'bookmarks.pdf');

    await expect(slot(0).locator('canvas[data-rendered="true"]')).toBeInViewport();
    expect(requests(outlineOffset)).toHaveLength(0);
    expect(requests(destinationOffset)).toHaveLength(0);
    server.pauseRanges(outlineOffset);
    await summary.click();
    await expect.poll(() => requests(outlineOffset)[0]?.bytesSent).toBe(0);
    await summary.press('Escape');
    await expect.poll(() => requests(outlineOffset)[0]?.cancelled).toBe(true);
    await expect(summary).toBeFocused();

    server.resumeRanges();
    server.pauseRanges([childOffset, nextOffset]);
    await summary.press('Enter');
    const chapter = outline.getByRole('button', { name: 'Main chapter', exact: true });
    await expect(chapter).toBeVisible();
    await expect(outline.getByRole('link', { name: 'Online reference' })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(requests(childOffset)).toHaveLength(0);
    expect(requests(nextOffset)).toHaveLength(0);
    const firstMore = outline.getByRole('button', { name: 'Extra bookmark 99', exact: true });
    const lastBookmark = outline.getByRole('button', { name: 'Extra bookmark 104', exact: true });
    await expect(lastBookmark).toHaveCount(0);
    server.pauseRanges(nextOffset);
    await outline.getByRole('button', { name: 'Show more' }).click();
    await expect.poll(() => requests(nextOffset)[0]?.bytesSent).toBe(0);
    await expect(chapter).toBeAttached();
    await expect(firstMore).toBeVisible();
    await firstMore.evaluate(item => { item.setAttribute('data-original-bookmark', 'true'); });
    await expect(lastBookmark).toHaveCount(0);
    await summary.press('Escape');
    await expect.poll(() => requests(nextOffset)[0]?.cancelled).toBe(true);
    await summary.press('Enter');
    await expect.poll(() => requests(nextOffset)[1]?.bytesSent).toBe(0);
    server.disconnectRange(nextOffset);
    await expect(outline.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    server.resumeRanges();
    await outline.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(lastBookmark).toHaveCount(1);
    await expect(firstMore).toHaveAttribute('data-original-bookmark', 'true');
    expect(requests(nextOffset)).toHaveLength(3);
    expect(requests(childOffset)).toHaveLength(0);
    const subject = outline.getByRole('button', { name: 'Rotated subject' });
    const expand = outline.getByRole('button', { name: 'Expand Main chapter' });
    await expect(subject).toHaveCount(0);
    server.pauseRanges(childOffset);
    await expand.click();
    await expect.poll(() => requests(childOffset)[0]?.bytesSent).toBe(0);
    await outline.getByRole('button', { name: 'Collapse Main chapter' }).evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect.poll(() => requests(childOffset)[0]?.cancelled).toBe(true);
    await expect.poll(() => requests(childOffset)[1]?.bytesSent).toBe(0);
    await expect(subject).toHaveCount(0);
    await summary.press('Escape');
    await expect.poll(() => requests(childOffset)[1]?.cancelled).toBe(true);
    await expect(summary).toBeFocused();
    await summary.press('Enter');
    await expect.poll(() => requests(childOffset)[2]?.bytesSent).toBe(0);
    server.resumeRanges();
    await expect(subject).toBeVisible();
    expect(requests(childOffset)).toHaveLength(3);
    await chapter.click();
    await expect.poll(state).toMatchObject({ pageIndex: 5, pageCount: 24, scale: 1 });
    await expect.poll(async () => Math.abs((await position(5)).y - 420)).toBeLessThan(2);
    await expect(root).toBeFocused();
    expect(requests(destinationOffset)).toHaveLength(0);

    server.pauseRanges(destinationOffset);
    await summary.click();
    await subject.click();
    await expect.poll(() => requests(destinationOffset)[0]?.bytesSent).toBe(0);
    await subject.press('Escape');
    await expect.poll(() => requests(destinationOffset)[0]?.cancelled).toBe(true);
    await expect.poll(state).toMatchObject({ pageIndex: 5 });
    server.resumeRanges();
    await summary.click();
    await subject.click();
    await expect.poll(state).toMatchObject({ pageIndex: 22, scale: 1 });
    await expect(slot(22).locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect.poll(async () => Math.abs((await position(22)).y - 400)).toBeLessThan(2);
    await expect.poll(async () => Math.abs((await position(22)).x - 700)).toBeLessThan(2);
    expect(requests(destinationOffset)).toHaveLength(2);

    await page.evaluate(async data => {
      const source = new Uint8Array(data);
      await (window as any).outlinePdf.load(source, { descriptor: { source, name: 'no-bookmarks.pdf' } });
    }, [...createPdfFixture(1)]);
    await summary.click();
    await expect(outline.getByRole('status')).toHaveText('No table of contents');
    await expect(chapter).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});
