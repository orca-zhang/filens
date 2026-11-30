import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createPdfAttachmentIndexFixture, createPdfFileAnnotationFixture, createPdfOutlineFixture, servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

test('defers PDF file annotation payloads and opens them from pins, links and bookmarks', async ({ page }) => {
  const { bytes, specOffset, payloadOffset, unrelatedOffset } = createPdfFileAnnotationFixture();
  const server = await servePdfFixture(bytes);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const document = page.locator('.filens-attachments-document').first();
  const panel = page.locator('.filens-attachment-panel').first();
  const back = panel.getByRole('button', { name: 'Back to document', exact: true });
  const pin = document.getByRole('button', { name: 'Open attachment', exact: true }).first();
  const child = (index: number) => panel.locator(`canvas[data-page-index="${index}"][data-rendered="true"]`);
  try {
    server.pauseRanges(payloadOffset);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(document.locator('canvas[data-page-index="0"][data-rendered="true"]')).toBeInViewport();
    await expect(pin).toHaveAttribute('data-pdf-attachment-icon', 'paperclip');
    await expect(pin.locator('span')).toHaveCSS('opacity', '0.75');
    await expect(pin.locator('span')).toHaveCSS('background-image', /url/);
    expect(reads(specOffset)).toHaveLength(0);
    expect(reads(payloadOffset)).toHaveLength(0);

    await pin.press('Enter');
    await expect.poll(() => reads(payloadOffset)[0]?.bytesSent).toBe(0);
    expect(reads(specOffset)).toHaveLength(1);
    await back.click();
    await expect.poll(() => reads(payloadOffset)[0]?.cancelled).toBe(true);
    await expect(pin).toBeFocused();

    server.resumeRanges();
    server.pauseRanges(unrelatedOffset);
    await pin.press('Space');
    await expect(child(0)).toBeInViewport();
    await expect(panel.locator('.filens-attachment-navigation')).toContainText('annotated-child.pdf');
    await back.click();
    await expect(pin).toBeFocused();

    const numbered = document.getByRole('button', { name: 'Open numbered annotation' });
    await numbered.press('Enter');
    await expect(child(2)).toBeInViewport();
    await back.click();
    await expect(numbered).toBeFocused();

    const named = document.getByRole('button', { name: 'Open named annotation' });
    await named.press('Enter');
    await expect(child(1)).toBeInViewport();
    await back.click();
    await expect(named).toBeFocused();

    await document.locator('.pdfv-outline summary').click();
    const bookmark = document.getByRole('button', { name: 'Open attachment bookmark' });
    await bookmark.press('Enter');
    await expect(child(1)).toBeInViewport();
    await back.click();
    await expect(bookmark).toBeFocused();
    expect(reads(unrelatedOffset)).toHaveLength(0);
    expect(reads(payloadOffset)).toHaveLength(2);
  } finally { await server.close(); }
});

test('opens embedded PDF page links and bookmarks without opening the attachment index', async ({ page }) => {
  const { bytes, offset, targetOffset } = createPdfAttachmentIndexFixture(true, true);
  const server = await servePdfFixture(bytes);
  const reads = (at: number) => server.requests.filter(r => r.partial && r.begin <= at && at < r.end);
  const document = page.locator('.filens-attachments-document').first();
  const link = document.getByRole('button', { name: 'Open linked attachment', exact: true });
  const panel = page.locator('.filens-attachment-panel').first();
  const back = panel.getByRole('button', { name: 'Back to document', exact: true });
  const childPage = (index: number) => panel.locator(`canvas[data-page-index="${index}"][data-rendered="true"]`);
  try {
    server.pauseRanges(targetOffset);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(link).toBeVisible();
    expect(reads(targetOffset)).toHaveLength(0);
    expect(reads(offset)).toHaveLength(0);

    const position = await document.locator('.pdfv-preview').evaluate(view => view.scrollTop);
    await link.press('Enter');
    await expect.poll(() => reads(targetOffset)[0]?.bytesSent).toBe(0);
    await back.click();
    await expect.poll(() => reads(targetOffset)[0]?.cancelled).toBe(true);
    await expect(link).toBeFocused();

    server.resumeRanges();
    server.pauseRanges(offset);
    await link.press('Space');
    await expect(childPage(2)).toBeInViewport();
    await expect(panel.locator('.filens-attachment-navigation')).toContainText('child.pdf');
    await expect(panel.locator('.pdfv-page-slot[data-page-index="2"] .pdfv-text-layer')).toHaveText('Embedded document page 3');
    await back.click();
    await expect(link).toBeFocused();
    expect(await document.locator('.pdfv-preview').evaluate(view => view.scrollTop)).toBe(position);

    await document.locator('.pdfv-outline summary').click();
    const bookmark = document.getByRole('button', { name: 'Open embedded chapter', exact: true });
    await bookmark.press('Enter');
    await expect(childPage(1)).toBeInViewport();
    await expect.poll(() => childPage(1).evaluate(canvas => {
      const bounds = canvas.getBoundingClientRect();
      const view = canvas.closest('.pdfv-preview')!.getBoundingClientRect();
      return Math.abs(view.top - bounds.top - bounds.height * 380 / 800);
    })).toBeLessThan(2);
    await back.click();
    await expect(bookmark).toBeFocused();
    expect(reads(offset)).toHaveLength(0);
    expect(reads(targetOffset)).toHaveLength(2);

    // Two different byte keys can decode to the same display name.
    server.resumeRanges();
    const attachments = page.locator('.filens-attachments').first();
    await attachments.locator('summary').click();
    await expect(attachments.getByRole('button', { name: 'unrelated.txt', exact: true })).toBeVisible();
    await link.press('Enter');
    await expect(childPage(2)).toBeInViewport();
  } finally { await server.close(); }
});

test('activates PDF page links and cancels replaced destination reads', async ({ page }) => {
  const { bytes, destinationOffset } = createPdfOutlineFixture({ pageLinks: true });
  const server = await servePdfFixture(bytes);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = () => server.requests.filter(request => request.partial && request.begin <= destinationOffset && destinationOffset < request.end);
  const root = page.locator('.pdfv-preview');
  const slot = (index: number) => root.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  const state = () => page.evaluate(() => (window as any).linkedPdf.getState());
  const go = (index: number) => page.evaluate(index => (window as any).linkedPdf.goToPage(index), index);
  const relativeBox = (element: HTMLElement) => {
    const page = element.closest('.pdfv-page-slot')!.getBoundingClientRect(), rect = element.getBoundingClientRect();
    return [rect.x - page.x, rect.y - page.y, rect.width, rect.height].map(Math.round);
  };
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { linkedPdf: session });
      await session.load(source, { descriptor: { source, name: 'page-links.pdf' } });
    }, { moduleUrl, source: server.url });

    const direct = slot(0).getByRole('button', { name: 'Jump to chapter' });
    const named = slot(0).getByRole('button', { name: 'Jump to rotated page' });
    const external = slot(0).getByRole('link', { name: 'Web reference' });
    await expect(direct.locator('span')).toHaveCount(2);
    expect(await direct.locator('span').first().evaluate(relativeBox)).toEqual([24, 40, 156, 20]);
    expect(await direct.locator('span').last().evaluate(relativeBox)).toEqual([24, 80, 96, 20]);
    expect(await direct.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.left + 8, rect.top + 30));
    })).toBe(false);
    await expect(external).toHaveAttribute('href', 'https://example.com/spec');
    await expect(external).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(slot(0).locator('.pdfv-page-links > *')).toHaveCount(3);
    expect(requests()).toHaveLength(0);

    await direct.locator('span').last().click();
    await expect.poll(state).toMatchObject({ pageIndex: 5, scale: 1 });
    await expect(root).toBeFocused();
    await expect.poll(() => slot(5).evaluate(element => Math.round(
      element.closest('.pdfv-preview')!.getBoundingClientRect().top - element.getBoundingClientRect().top))).toBe(420);
    await expect(slot(0).locator('.pdfv-page-links')).toHaveCount(0);

    await go(0);
    server.pauseRanges(destinationOffset);
    await named.press('Enter');
    await expect.poll(() => requests()[0]?.bytesSent).toBe(0);
    await go(2);
    await expect.poll(() => requests()[0]?.cancelled).toBe(true);
    await expect.poll(state).toMatchObject({ pageIndex: 2 });

    server.resumeRanges();
    await go(0);
    await named.press('Enter');
    await expect.poll(state).toMatchObject({ pageIndex: 22, scale: 1 });
    const back = slot(22).getByRole('button', { name: 'Return to first page' });
    await expect(back).toBeInViewport();
    expect(await back.evaluate(relativeBox)).toEqual([740, 420, 100, 70]);
    await page.evaluate(() => (window as any).linkedPdf.setScale(1.25));
    await expect.poll(() => back.evaluate(relativeBox)).toEqual([925, 525, 125, 88]);
    await back.press('Enter');
    await expect.poll(state).toMatchObject({ pageIndex: 0, scale: 1.25 });
    await expect(root).toBeFocused();
    expect(requests()).toHaveLength(2);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('follows encoded PDF destinations while an unrelated name-tree branch is unavailable', async ({ page }) => {
  const { bytes, destinationOffset, unrelatedOffset } = createPdfOutlineFixture({ pageLinks: true, encodedDestination: true });
  const server = await servePdfFixture(bytes);
  const requests = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const root = page.locator('.pdfv-preview');
  const target = root.locator('[data-page-index="22"] .pdfv-text-layer[data-rendered="true"]');
  const outline = page.locator('.pdfv-outline');
  try {
    server.pauseRanges(unrelatedOffset);
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { linkedPdf: session });
      await session.load(source, { descriptor: { source, name: 'encoded-destination.pdf' } });
    }, { moduleUrl, source: server.url });

    await expect.poll(() => requests(destinationOffset).length).toBe(0);
    await root.getByRole('button', { name: 'Jump to rotated page' }).press('Enter');
    await expect.poll(() => requests(destinationOffset).length).toBe(1);
    await expect.poll(async () => {
      if (requests(unrelatedOffset).length) return 'unrelated branch requested';
      return await target.count() ? await target.textContent() : '';
    }).toBe('Document page 23');

    await page.evaluate(() => (window as any).linkedPdf.goToPage(0));
    await expect(target).toHaveCount(0);
    await outline.locator('summary').press('Enter');
    await outline.getByRole('button', { name: 'Expand Main chapter' }).click();
    await outline.getByRole('button', { name: 'Rotated subject' }).click();
    await expect(target).toHaveText('Document page 23');
    await expect(root).toBeFocused();
    expect(requests(unrelatedOffset)).toHaveLength(0);

    await page.evaluate(() => (window as any).linkedPdf.goToPage(0));
    await root.getByRole('button', { name: 'Alternate destination encoding' }).press('Enter');
    await expect.poll(() => requests(unrelatedOffset)[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    await expect(target).toHaveText('Document page 23');
  } finally { await server.close(); }
});

test('follows PDF named page actions from links and bookmarks', async ({ page }) => {
  const { bytes, destinationOffset } = createPdfOutlineFixture({ pageLinks: true, namedActions: true });
  const server = await servePdfFixture(bytes);
  const requests = () => server.requests.filter(r => r.partial && r.begin <= destinationOffset && destinationOffset < r.end);
  const root = page.locator('.pdfv-preview');
  const outline = page.locator('.pdfv-outline');
  const slot = (index: number) => root.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  const visiblePage = (index: number) => expect(slot(index).locator('canvas[data-rendered="true"]')).toBeInViewport();
  const pressLink = (index: number, action: string, key = 'Enter') => slot(index).getByRole('button', { name: `Link ${action}` }).press(key);
  const pressBookmark = async (action: string) => {
    await outline.locator('summary').press('Enter');
    await outline.getByRole('button', { name: `Bookmark ${action}` }).press('Enter');
    await expect(outline).not.toHaveAttribute('open', '');
    await expect(root).toBeFocused();
  };
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await visiblePage(0);
    await expect(slot(0).getByLabel('Link Print')).toHaveCount(0);
    await pressLink(0, 'PrevPage');
    await expect(root).toBeFocused();
    await visiblePage(0);
    await pressLink(0, 'NextPage', 'Space');
    await visiblePage(1);
    await pressLink(1, 'PrevPage');
    await visiblePage(0);

    server.pauseRanges(destinationOffset);
    await slot(0).getByRole('button', { name: 'Jump to rotated page' }).press('Enter');
    await expect.poll(() => requests()[0]?.bytesSent).toBe(0);
    await pressLink(0, 'LastPage');
    await expect.poll(() => requests()[0]?.cancelled).toBe(true);
    await visiblePage(23);
    await pressLink(23, 'NextPage');
    await expect(root).toBeFocused();
    await visiblePage(23);
    await pressLink(23, 'FirstPage');
    await visiblePage(0);

    await pressBookmark('LastPage');
    await visiblePage(23);
    await pressBookmark('PrevPage');
    await visiblePage(22);
    await pressBookmark('NextPage');
    await visiblePage(23);
    await pressBookmark('FirstPage');
    await visiblePage(0);

    await outline.locator('summary').press('Enter');
    await expect(outline.getByText('Bookmark Print')).toBeVisible();
    await expect(outline.getByRole('button', { name: 'Bookmark Print' })).toHaveCount(0);
    await outline.getByRole('button', { name: 'Expand Main chapter' }).press('Enter');
    await outline.getByRole('button', { name: 'Rotated subject' }).press('Enter');
    await expect.poll(() => requests()[1]?.bytesSent).toBe(0);
    await outline.getByRole('button', { name: 'Bookmark NextPage' }).press('Enter');
    await expect.poll(() => requests()[1]?.cancelled).toBe(true);
    await visiblePage(1);
    await expect(root).toBeFocused();
  } finally { await server.close(); }
});
