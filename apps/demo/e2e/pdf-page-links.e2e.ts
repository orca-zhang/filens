import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createPdfAttachmentIndexFixture, createPdfCachedNameScanFixture, createPdfDestinationFallbackFixture, createPdfFileAnnotationFixture, createPdfFlatPageRangeFixture, createPdfNestedLinkRangeFixture, createPdfOutlineFixture, createPdfPageTreeRangeFixture, servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

test('defers PDF file annotation payloads and opens them from pins, links and bookmarks', async ({ page }) => {
  const { bytes, specOffset, payloadOffset, unrelatedOffset } = createPdfFileAnnotationFixture();
  const server = await servePdfFixture(bytes);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const document = page.locator('.filens-attachments-document').first();
  const panel = page.locator('.filens-attachment-panel').first();
  const back = panel.getByRole('button', { name: 'Back to document', exact: true });
  const pin = document.getByRole('button', { name: 'Open attachment', exact: true }).first();
  const child = (index: number) => panel.locator(`canvas[data-page-index="${index}"][data-rendered="true"]`);
  const atDestination = async (index: number, inset: number) => {
    await expect(child(index)).toBeInViewport();
    await expect.poll(() => child(index).evaluate((canvas, inset) => {
      const bounds = canvas.getBoundingClientRect(), view = canvas.closest('.pdfv-preview')!.getBoundingClientRect();
      return Math.abs(view.top - bounds.top - bounds.height * inset / 800);
    }, inset)).toBeLessThan(2);
  };
  try {
    server.pauseRanges(specOffset);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(document.locator('canvas[data-page-index="0"][data-rendered="true"]')).toBeInViewport();
    await expect(pin).toHaveAttribute('data-pdf-attachment-icon', 'paperclip');
    await expect(pin.locator('span')).toHaveCSS('opacity', '0.75');
    await expect(pin.locator('span')).toHaveCSS('background-image', /url/);
    expect(reads(specOffset)).toHaveLength(0);
    expect(reads(payloadOffset)).toHaveLength(0);

    await pin.press('Enter');
    await expect.poll(() => reads(specOffset)[0]?.bytesSent).toBe(0);
    await back.click();
    await expect.poll(() => reads(specOffset)[0]?.cancelled).toBe(true);
    await expect(pin).toBeFocused();
    expect(reads(payloadOffset)).toHaveLength(0);

    server.resumeRanges();
    server.pauseRanges(payloadOffset);
    await pin.press('Enter');
    await expect.poll(() => reads(payloadOffset)[0]?.bytesSent).toBe(0);
    expect(reads(specOffset)).toHaveLength(2);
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
    await atDestination(2, 360);
    await back.click();
    await expect(numbered).toBeFocused();

    const named = document.getByRole('button', { name: 'Open named annotation' });
    await named.press('Enter');
    await atDestination(1, 350);
    await back.click();
    await expect(named).toBeFocused();

    await document.locator('.pdfv-outline summary').click();
    const bookmark = document.getByRole('button', { name: 'Open attachment bookmark' });
    await bookmark.press('Enter');
    await atDestination(1, 350);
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

    // Both attachment entries keep their own payload when their name-tree keys decode identically.
    server.resumeRanges();
    const attachments = page.locator('.filens-attachments').first();
    const summary = attachments.locator('summary');
    await summary.click();
    await expect(summary).toHaveText('Attachments (2)');
    const listedChild = attachments.getByRole('button', { name: 'child.pdf', exact: true });
    const listedText = attachments.getByRole('button', { name: 'unrelated.txt', exact: true });
    await listedChild.click();
    await expect(childPage(0)).toBeInViewport();
    await expect(panel.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer')).toHaveText('Embedded document page 1');
    await back.click();
    await listedText.click();
    await expect(panel.locator('.filens-attachment-preview').getByText('Other attachment', { exact: true })).toBeVisible();
    await back.click();
    await link.press('Enter');
    await expect(childPage(2)).toBeInViewport();
  } finally { await server.close(); }
});

for (const fallback of ['exact', 'decoded']) test(`resolves ${fallback} embedded PDF links without reading unrelated file specifications`, async ({ page }) => {
  const { bytes, offset, targetOffset, branchOffset } = createPdfAttachmentIndexFixture(true, true, fallback);
  const server = await servePdfFixture(bytes);
  const reads = (at: number) => server.requests.filter(request => request.partial && request.begin <= at && at < request.end);
  const document = page.locator('.filens-attachments-document').first();
  const panel = page.locator('.filens-attachment-panel').first();
  const back = panel.getByRole('button', { name: 'Back to document', exact: true });
  const link = document.getByRole('button', { name: 'Open linked attachment', exact: true });
  const target = (index: number) => panel.locator(`.pdfv-page-slot[data-page-index="${index}"] .pdfv-text-layer`);
  const expectDestination = async (index: number) => expect.poll(async () => {
    if (reads(offset).length) return 'unrelated file specification requested';
    if (fallback === 'exact' && reads(branchOffset).length) return 'later name-tree branch requested';
    const layer = target(index);
    return await layer.count() ? await layer.textContent() : '';
  }).toBe(`Embedded document page ${index + 1}`);
  try {
    server.pauseRanges([offset, targetOffset, branchOffset]);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(link).toBeVisible();
    expect(reads(targetOffset)).toHaveLength(0);
    await link.press('Enter');
    if (fallback === 'decoded') {
      await expect.poll(() => reads(branchOffset)[0]?.bytesSent).toBe(0);
      await back.click();
      await expect.poll(() => reads(branchOffset)[0]?.cancelled).toBe(true);
      await expect(link).toBeFocused();
      expect(reads(targetOffset)).toHaveLength(0);
      server.resumeRanges();
      server.pauseRanges([offset, targetOffset]);
      await link.press('Enter');
    }
    await expect.poll(() => fallback === 'exact' && reads(branchOffset).length ? 'later name-tree branch requested'
      : reads(targetOffset)[0]?.bytesSent).toBe(0);
    await back.click();
    await expect.poll(() => reads(targetOffset)[0]?.cancelled).toBe(true);
    await expect(link).toBeFocused();
    server.resumeRanges();
    server.pauseRanges(fallback === 'exact' ? [offset, branchOffset] : offset);
    await link.press('Enter');
    await expectDestination(2);
    await expect(panel.locator('.filens-attachment-navigation')).toContainText('child.pdf');
    await back.click();
    await expect(link).toBeFocused();
    await document.locator('.pdfv-outline summary').click();
    const bookmark = document.getByRole('button', { name: 'Open embedded chapter', exact: true });
    await bookmark.press('Enter');
    await expectDestination(1);
    await back.click();
    await expect(bookmark).toBeFocused();
    expect(reads(targetOffset)).toHaveLength(2);
    expect(reads(offset)).toHaveLength(0);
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
    const popup = page.waitForEvent('popup');
    await external.locator('span').first().click();
    const opened = await popup;
    await expect(opened).toHaveURL('https://example.com/spec');
    await opened.close();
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

test('keeps external PDF links clickable when virtualization is disabled', async ({ page }) => {
  const { bytes } = createPdfOutlineFixture({ pageLinks: true });
  const server = await servePdfFixture(bytes);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', virtual: false });
      Object.assign(window, { linkedPdf: session });
      await session.load(source, { descriptor: { source, name: 'non-virtual-page-links.pdf' } });
    }, { moduleUrl, source: server.url });

    const link = page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-page-links a', { has: page.locator('span') }).first();
    await expect(link).toHaveAttribute('href', 'https://example.com/spec');
    const popup = page.waitForEvent('popup');
    await link.locator('span').first().click();
    await expect(await popup).toHaveURL('https://example.com/spec');
  } finally { await server.close(); }
});

test('follows links and bookmarks to wide rotated PDF pages in a right-to-left host', async ({ page }) => {
  const { bytes } = createPdfOutlineFixture({ pageLinks: true });
  const server = await servePdfFixture(bytes);
  const root = page.locator('.pdfv-preview');
  const target = root.locator('.pdfv-page-slot[data-page-index="22"]');
  const positionedAt = (scale: number) => expect.poll(() => target.evaluate((slot, scale) => {
    const page = slot.getBoundingClientRect(), view = slot.closest('.pdfv-preview')!;
    const viewport = view.getBoundingClientRect();
    // XYZ (200, 350) becomes (700, 400) after Rotate 90 and UserUnit 2.
    return Math.round(Math.max(Math.abs(viewport.left + view.clientLeft - page.left - 700 * scale),
      Math.abs(viewport.top + view.clientTop - page.top - 400 * scale)));
  }, scale)).toBeLessThan(2);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.dir = 'rtl';
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { linkedPdf: session });
      await session.load(source, { descriptor: { source, name: 'rtl-page-links.pdf' } });
    }, { moduleUrl, source: server.url });

    await root.getByRole('button', { name: 'Jump to rotated page' }).press('Enter');
    await expect(target.locator('.pdfv-text-layer')).toHaveText('Document page 23');
    await expect(root).toBeFocused();
    await positionedAt(1);
    await page.evaluate(() => (window as any).linkedPdf.setScale(1.25));
    await positionedAt(1.25);

    await page.evaluate(() => (window as any).linkedPdf.goToPage(0));
    await expect(target).toHaveCount(0);
    const outline = page.locator('.pdfv-outline');
    await outline.locator('summary').press('Enter');
    await outline.getByRole('button', { name: 'Expand Main chapter' }).click();
    await outline.getByRole('button', { name: 'Rotated subject' }).press('Enter');
    await positionedAt(1.25);
    await expect(root).toBeFocused();
  } finally { await server.close(); }
});

for (const [view, mode, width, height, x, y] of [
  ['/XYZ 200 350 3', 'absolute', 800, 600, 700, 400],
  ['/Fit', 'page', 800, 600, 0, 0], ['/FitB', 'page', 800, 600, 0, 0],
  ['/FitH 350', 'width', 800, 520, 700, 0], ['/FitBH 350', 'width', 800, 520, 700, 0],
  ['/FitV 200', 'height', 550, 720, 1600, 400], ['/FitBV 200', 'height', 550, 720, 1600, 400],
  ['/FitR 100 200 300 400', 'rectangle', 800, 600, 400, 200]
] as const) test(`applies the saved ${view.split(' ')[0]} view from a page link and a mounted-page bookmark`, async ({ page }) => {
  const { bytes } = createPdfOutlineFixture({ pageLinks: true, rotatedView: view });
  const server = await servePdfFixture(bytes);
  const root = page.locator('.pdfv-preview');
  const outline = page.locator('.pdfv-outline');
  const target = root.locator('canvas[data-page-index="22"][data-rendered="true"]');
  const checkView = async () => {
    await expect(target).toBeInViewport();
    await expect.poll(() => target.evaluate((canvas, { mode, x, y }) => {
      const view = canvas.closest('.pdfv-preview')!, bounds = view.getBoundingClientRect();
      const rect = canvas.getBoundingClientRect();
      // The target's Rotate 90 and UserUnit 2 produce an unscaled 1600 × 1200 viewport.
      const widthScale = view.clientWidth / 1600, heightScale = view.clientHeight / 1200;
      const scale = mode === 'absolute' ? 2 : mode === 'width' ? widthScale : mode === 'height' ? heightScale
        : mode === 'rectangle' ? Math.min(view.clientWidth, view.clientHeight) / 400 : Math.min(widthScale, heightScale);
      const left = Math.min(x * scale - (mode === 'rectangle' ? (view.clientWidth - 400 * scale) / 2 : 0),
        view.scrollWidth - view.clientWidth);
      const top = y * scale - (mode === 'rectangle' ? (view.clientHeight - 400 * scale) / 2 : 0);
      return Math.max(Math.abs(rect.width - 1600 * scale), Math.abs(view.scrollLeft - left),
        Math.abs(bounds.top + view.clientTop - rect.top - top));
    }, { mode, x, y })).toBeLessThan(2);
    await expect(root).toBeFocused();
  };
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source, width, height }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', maxScale: 2 });
      (window as any).linkedPdf = session;
      await session.load(source, { descriptor: { source, name: 'saved-link-view.pdf' } });
    }, { moduleUrl, source: server.url, width, height });
    await root.getByRole('button', { name: 'Jump to rotated page' }).press('Enter');
    await checkView();

    await page.evaluate(() => (window as any).linkedPdf.setScale(.25));
    await expect(target).toHaveCSS('width', '400px');
    await outline.locator('summary').press('Enter');
    await outline.getByRole('button', { name: 'Expand Main chapter' }).press('Enter');
    await outline.getByRole('button', { name: 'Rotated subject' }).press('Enter');
    await checkView();
  } finally { await server.close(); }
});

for (const [view, mode, x, y] of [
  ['/XYZ null 350 2.5', 'rotated', 700, 150],
  ['/XYZ 200 null 2.5', 'rotated', 1370, 400],
  ['/FitH null', 'width', 0, 37.5], ['/FitBH null', 'width', 0, 37.5],
  ['/FitV null', 'height', 18, 0], ['/FitBV null', 'height', 18, 0]
] as const) test(`retains the current PDF coordinate for ${view} in links and bookmarks`, async ({ page }) => {
  const rotated = mode === 'rotated';
  const { bytes } = createPdfOutlineFixture({ pageLinks: true, ...(rotated ? { rotatedView: view } : { chapterView: view }) });
  const server = await servePdfFixture(bytes);
  const root = page.locator('.pdfv-preview');
  const outline = page.locator('.pdfv-outline');
  const renderedPage = (index: number) => root.locator(`canvas[data-page-index="${index}"][data-rendered="true"]`);
  const target = renderedPage(rotated ? 22 : 5);
  const checkPosition = async () => {
    await expect(target).toBeInViewport();
    await expect.poll(() => target.evaluate((canvas, { x, y, mode }) => {
      const view = canvas.closest('.pdfv-preview')!, bounds = view.getBoundingClientRect();
      const rect = canvas.getBoundingClientRect();
      const width = mode === 'rotated' ? 1600 : 600;
      const scale = mode === 'rotated' ? 2.5 : mode === 'width' ? view.clientWidth / 600 : view.clientHeight / 800;
      const left = Math.min(x * scale, view.scrollWidth - view.clientWidth);
      return Math.max(Math.abs(rect.width - width * scale), Math.abs(view.scrollLeft - left),
        Math.abs(bounds.top + view.clientTop - rect.top - y * scale));
    }, { x, y, mode })).toBeLessThan(2);
  };
  const setReadingPosition = async () => {
    await expect(renderedPage(0)).toHaveCSS('width', '1200px');
    // At 2×, these offsets correspond to PDF points (75, 685) and (18, 762.5).
    await root.evaluate((view, [left, top]) => view.scrollTo(left, top), rotated ? [150, 230] : [36, 75]);
  };
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:440px;height:650px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', initialScale: 2 });
      (window as any).linkedPdf = session;
      await session.load(source, { descriptor: { source, name: 'retained-link-coordinate.pdf' } });
    }, { moduleUrl, source: server.url });
    const link = root.getByRole('button', { name: rotated ? 'Jump to rotated page' : 'Jump to chapter' });
    await expect(link).toBeVisible();
    await setReadingPosition();
    await link.press('Enter');
    await checkPosition();

    await page.evaluate(() => {
      const session = (window as any).linkedPdf;
      session.goToPage(0);
      session.fit('none');
      session.setScale(2);
    });
    await outline.locator('summary').press('Enter');
    if (rotated) await outline.getByRole('button', { name: 'Expand Main chapter' }).press('Enter');
    await setReadingPosition();
    await outline.getByRole('button', { name: rotated ? 'Rotated subject' : 'Main chapter', exact: true }).press('Enter');
    await checkPosition();
  } finally { await server.close(); }
});

test('applies a link rectangle after retrying the target PDF page geometry', async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(true, 12, 'link', '/FitR 50 150 250 350');
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const link = page.getByRole('button', { name: 'Jump to fitted page' });
    await link.press('Enter');
    const held = () => server.requests.find(({ partial, begin, end }) => partial && begin <= offset && offset < end);
    await expect.poll(() => held()?.bytesSent).toBe(0);
    server.disconnectRange(offset);
    const retry = page.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.press('Enter');
    const target = page.locator('canvas[data-page-index="11"][data-rendered="true"]');
    await expect(target).toBeInViewport();
    await expect.poll(() => target.evaluate(canvas => {
      const view = canvas.closest('.pdfv-preview')!;
      const scale = Math.min(view.clientWidth / 200, view.clientHeight / 200, 4);
      const rect = canvas.getBoundingClientRect(), bounds = view.getBoundingClientRect();
      const left = Math.max(0, 50 * scale - (view.clientWidth - 200 * scale) / 2);
      const top = 280 * scale - (view.clientHeight - 200 * scale) / 2;
      return Math.max(Math.abs(rect.height - 630 * scale), Math.abs(view.scrollLeft - left),
        Math.abs(bounds.top + view.clientTop - rect.top - top));
    })).toBeLessThan(1);
    await expect(retry).toHaveCount(0);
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

test('cancels a cached PDF name scan before requesting the destination', async ({ page }) => {
  const { bytes, targetOffset } = createPdfCachedNameScanFixture();
  const server = await servePdfFixture(bytes);
  const reads = () => server.requests.filter(request => request.partial && request.begin <= targetOffset && targetOffset < request.end);
  const root = page.locator('.pdfv-preview');
  const link = root.getByRole('button', { name: 'Open cached name', exact: true });
  try {
    server.pauseRanges(targetOffset);
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    const requestedBeforeCancel = await page.evaluate(async ({ moduleUrl, source, targetOffset }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'cached-name.pdf' } });
      const pdf = (session as any).document;
      await pdf.getDestination('missing destination');
      const messages = pdf._transport.messageHandler;
      const getRange = messages.actionHandler.GetRangeReader;
      let requests = 0;
      messages.actionHandler.GetRangeReader = function (range: { begin: number; end: number }, sink: unknown) {
        if (range.begin <= targetOffset && targetOffset < range.end) requests++;
        return getRange.call(this, range, sink);
      };
      try {
        const reader = messages.sendWithStream('GetFilensNavigation', { destination: 'Chapter', destKey: '\xef\xbb\xbfChapter' }).getReader();
        await reader.cancel(new DOMException('Test navigation displaced.', 'AbortError'));
        return requests;
      } finally { messages.actionHandler.GetRangeReader = getRange; }
    }, { moduleUrl, source: server.url, targetOffset });
    expect(requestedBeforeCancel).toBe(0);
    expect(reads()).toHaveLength(0);
    await link.press('Enter');
    await expect.poll(() => reads()[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    const target = root.locator('[data-page-index="2"] .pdfv-text-layer[data-rendered="true"]');
    await expect(target).toHaveText('Named page 3');
    await expect(target).toBeInViewport();
    expect(reads()).toHaveLength(1);
  } finally { await server.close(); }
});

for (const missingLimits of [false, true]) test(`stops at an exact PDF destination with ${missingLimits ? 'missing' : 'stale'} name-tree limits`, async ({ page }) => {
  const { bytes, destinationOffset, unrelatedOffset, branchOffset } = createPdfDestinationFallbackFixture(missingLimits);
  const server = await servePdfFixture(bytes);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const root = page.locator('.pdfv-preview');
  const link = (name: string) => root.getByRole('button', { name, exact: true });
  const outline = page.locator('.pdfv-outline');
  const go = (index: number) => page.evaluate(index => (window as any).linkedPdf.goToPage(index), index);
  const reached = async (index: number) => {
    const text = root.locator(`[data-page-index="${index}"] .pdfv-text-layer[data-rendered="true"]`);
    await expect.poll(async () => reads(unrelatedOffset).length ? 'unrelated destination value requested'
      : (await text.allTextContents()).join('')).toBe(`Destination page ${index + 1}`);
    await expect(text).toBeInViewport();
  };
  try {
    server.pauseRanges([destinationOffset, unrelatedOffset, branchOffset]);
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { linkedPdf: session });
      await session.load(source, { descriptor: { source, name: 'destination-fallback.pdf' } });
    }, { moduleUrl, source: server.url });

    await link('Exact destination').press('Enter');
    await expect.poll(() => reads(branchOffset).length ? 'later name-tree branch requested'
      : reads(unrelatedOffset).length ? 'unrelated destination value requested' : reads(destinationOffset)[0]?.bytesSent).toBe(0);
    await go(1);
    await expect.poll(() => reads(destinationOffset)[0]?.cancelled).toBe(true);
    await reached(1);

    server.resumeRanges();
    server.pauseRanges([unrelatedOffset, branchOffset]);
    await outline.locator('summary').press('Enter');
    await outline.getByRole('button', { name: 'Exact destination bookmark' }).press('Enter');
    await reached(2);
    expect(reads(destinationOffset)).toHaveLength(2);

    await go(0);
    await link('Distinct byte key').press('Enter');
    await reached(1);
    expect(reads(branchOffset)).toHaveLength(0);
    await go(0);
    await link('Decoded alias').press('Enter');
    await expect.poll(() => reads(branchOffset)[0]?.bytesSent).toBe(0);
    await go(1);
    await expect.poll(() => reads(branchOffset)[0]?.cancelled).toBe(true);
    await reached(1);
    await go(0);
    await link('Decoded alias').press('Enter');
    await expect.poll(() => reads(branchOffset)[1]?.bytesSent).toBe(0);
    server.resumeRanges();
    server.pauseRanges(unrelatedOffset);
    await reached(2);

    server.resumeRanges();
    const all = await page.evaluate(() => (window as any).linkedPdf.document.getDestinations());
    expect(all).toHaveProperty('aaa');
    expect(all).toHaveProperty('章节');
    expect(reads(unrelatedOffset)).toHaveLength(1);
    await go(0);
    await link('Distinct byte key').press('Enter');
    await expect(root.locator('[data-page-index="1"] .pdfv-text-layer[data-rendered="true"]')).toBeInViewport();
  } finally { await server.close(); }
});

test('follows links near the end of a flat PDF without reading earlier page dictionaries', async ({ page }) => {
  const { bytes, offset, destinationOffset } = createPdfFlatPageRangeFixture(12, false, true);
  const server = await servePdfFixture(bytes);
  const requests = (at: number) => server.requests.filter(request => request.partial && request.begin <= at && at < request.end);
  const root = page.locator('.pdfv-preview');
  const outline = page.locator('.pdfv-outline');
  const summary = outline.locator('summary');
  const first = root.locator('.pdfv-page-slot[data-page-index="0"]');
  const destination = root.locator('.pdfv-page-slot[data-page-index="10"]');
  const bookmark = outline.getByRole('button', { name: 'Bookmark near end' });
  const reached = () => expect.poll(async () => requests(offset).length ? 'early page requested'
    : (await destination.locator('.pdfv-text-layer[data-rendered="true"]').allTextContents()).join('')).toBe('Flat page 11');
  try {
    server.pauseRanges([offset, destinationOffset]);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const link = first.getByRole('button', { name: 'Jump near end' });
    await expect(link).toBeVisible();
    await summary.press('Enter');
    await bookmark.press('Enter');
    await expect.poll(() => requests(destinationOffset)[0]?.bytesSent).toBe(0);
    await summary.press('Enter');
    await expect.poll(() => requests(destinationOffset)[0]?.cancelled).toBe(true);
    expect(requests(offset)).toHaveLength(0);

    server.pauseRanges(offset);
    await link.press('Enter');
    await reached();
    await expect(destination.locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(root).toBeFocused();

    await root.evaluate(element => { element.scrollTop = 0; });
    await expect(link).toBeVisible();
    await summary.press('Enter');
    await bookmark.press('Enter');
    await reached();
    await expect(root).toBeFocused();
    expect(requests(destinationOffset)).toHaveLength(2);
  } finally { await server.close(); }
});

test('resolves the linked page inside a branch of a mostly flat PDF tree', async ({ page }) => {
  const { bytes } = createPdfFlatPageRangeFixture(12, true, true);
  const server = await servePdfFixture(bytes);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Jump near end' }).press('Enter');
    const destination = page.locator('.pdfv-page-slot[data-page-index="10"]');
    await expect(destination.locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(destination.locator('.pdfv-text-layer')).toHaveText('Flat page 11');
  } finally { await server.close(); }
});

for (const pageOrder of ['descending', 'unordered']) test(`resolves links and bookmarks in a large ${pageOrder} flat PDF tree`, async ({ page }) => {
  const pages = 15_000, destinationPage = pages - 1;
  const { bytes } = createPdfFlatPageRangeFixture(pages, false, true, { pages, destinationPage, pageOrder });
  const server = await servePdfFixture(bytes);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const link = page.getByRole('button', { name: 'Jump near end' });
    const destination = page.locator(`.pdfv-page-slot[data-page-index="${destinationPage - 1}"]`);
    const reached = async () => {
      await expect(destination.locator('canvas[data-rendered="true"]')).toBeInViewport();
      await expect(destination.locator('.pdfv-text-layer')).toHaveText(`Flat page ${pageOrder === 'descending' ? 2 : pages}`);
    };
    await link.press('Enter');
    await reached();
    await page.locator('.pdfv-preview').evaluate(root => { root.scrollTop = 0; });
    await expect(link).toBeVisible();
    await page.locator('.pdfv-outline summary').press('Enter');
    await page.getByRole('button', { name: 'Bookmark near end' }).press('Enter');
    await reached();
    expect(server.requests.some(request => request.partial)).toBe(true);
  } finally { await server.close(); }
});

test('bounds flat PDF suffix validation and releases the batch on cancel or failure', async ({ page }) => {
  const { bytes, dictionaryOffsets } = createPdfFlatPageRangeFixture(48, false, true,
    { pages: 48, destinationPage: 32, padDictionaries: true });
  const server = await servePdfFixture(bytes);
  const suffix = dictionaryOffsets.slice(31, -1);
  const held = () => server.requests.filter(request => request.partial && suffix.some(offset => request.begin <= offset && offset < request.end));
  const outline = page.locator('.pdfv-outline');
  const summary = outline.locator('summary');
  const bookmark = outline.getByRole('button', { name: 'Bookmark near end' });
  server.pauseRanges(suffix);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(page.getByRole('button', { name: 'Jump near end' })).toBeVisible();
    expect(held()).toHaveLength(0);
    await summary.press('Enter');
    await bookmark.press('Enter');
    await expect.poll(() => held().length).toBe(4);
    expect(held().every(request => request.bytesSent === 0)).toBe(true);
    await summary.press('Enter');
    await expect.poll(() => held().filter(request => request.cancelled).length).toBe(4);

    await summary.press('Enter');
    await bookmark.press('Enter');
    await expect.poll(() => held().length).toBe(8);
    server.disconnectRange(dictionaryOffsets[44]);
    await expect(outline.getByText('Bookmark unavailable')).toBeVisible();
    await expect.poll(() => held().filter(request => request.cancelled).length).toBe(8);

    server.resumeRanges();
    await bookmark.press('Enter');
    const target = page.locator('.pdfv-page-slot[data-page-index="31"]');
    await expect(target.locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(target.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Flat page 32');
  } finally { await server.close(); }
});

test('bounds the preceding page reads started by a cancelled PDF bookmark', async ({ page }) => {
  const { bytes, slow: held, following, beyondWindow } = createPdfNestedLinkRangeFixture();
  const server = await servePdfFixture(bytes);
  const requests = (at: number) => server.requests.filter(request => request.partial && request.begin <= at && at < request.end);
  const outline = page.locator('.pdfv-outline');
  const summary = outline.locator('summary');
  const bookmark = outline.getByRole('button', { name: 'Bookmark inside branch' });
  const link = page.getByRole('button', { name: 'Jump into branch' });
  try {
    server.pauseRanges(held);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(link).toBeVisible();
    await summary.press('Enter');
    await bookmark.press('Enter');
    await expect.poll(() => requests(held)[0]?.bytesSent).toBe(0);
    await expect.poll(() => requests(following)[0]?.bytesSent ?? 0).toBeGreaterThan(0);
    expect(requests(held)[0]?.cancelled).toBe(false);
    expect(beyondWindow.flatMap(requests)).toHaveLength(0);
    await summary.press('Enter');
    await expect.poll(() => requests(held)[0]?.cancelled).toBe(true);
    expect(beyondWindow.flatMap(requests)).toHaveLength(0);

    server.resumeRanges();
    await link.press('Enter');
    const destination = page.locator('.pdfv-page-slot[data-page-index="34"]');
    await expect(destination.locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(destination.locator('.pdfv-text-layer')).toHaveText('Nested page 35');
    expect(requests(held)).toHaveLength(2);
  } finally { await server.close(); }
});

test('releases an earlier PDF range when a later page in the same lookup fails', async ({ page }) => {
  const { bytes, held, failing } = createPdfNestedLinkRangeFixture();
  let rejected = false;
  const server = await servePdfFixture(bytes, { rangeResponse: ({ begin, end }) => {
    if (rejected || failing < begin || failing >= end) return;
    rejected = true;
    return { status: 503 };
  } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const heldRange = () => server.requests.find(request => request.partial && request.begin <= held && held < request.end);
  try {
    server.pauseRanges(held);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const link = page.getByRole('button', { name: 'Jump into branch' });
    await link.press('Enter');
    await expect.poll(() => rejected && heldRange()?.cancelled).toBe(true);
    expect(heldRange()?.bytesSent).toBe(0);
    server.resumeRanges();
    await link.press('Enter');
    const destination = page.locator('.pdfv-page-slot[data-page-index="34"]');
    await expect(destination.locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(destination.locator('.pdfv-text-layer')).toHaveText('Nested page 35');
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('adds preceding PDF branch counts that resolve concurrently', async ({ page }) => {
  const { bytes, branchCounts: [slow, next] } = createPdfNestedLinkRangeFixture(true);
  const server = await servePdfFixture(bytes);
  const bodyBytes = (at: number) => server.requests.find(request => request.partial && request.begin <= at && at < request.end)?.bytesSent;
  try {
    server.pauseRanges(slow);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Jump into branch' }).press('Enter');
    await expect.poll(() => bodyBytes(slow)).toBe(0);
    await expect.poll(() => bodyBytes(next) ?? 0).toBeGreaterThan(0);
    server.resumeRanges();
    const destination = page.locator('.pdfv-page-slot[data-page-index="34"]');
    await expect(destination.locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(destination.locator('.pdfv-text-layer')).toHaveText('Nested page 35');
  } finally { await server.close(); }
});

test('keeps nested PDF page order through a cancelled jump, a backward jump and search', async ({ page }) => {
  const { bytes, held } = createPdfNestedLinkRangeFixture(true);
  const server = await servePdfFixture(bytes);
  const root = page.locator('.pdfv-preview');
  const at = (index: number) => root.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  const go = (index: number) => root.evaluate((element, index) => {
    element.scrollTop = element.scrollHeight * index / 36;
  }, index);
  const reached = async (index: number) => {
    await expect(at(index).locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(at(index).locator('.pdfv-text-layer')).toHaveText(`Nested page ${index + 1}`);
  };
  const request = () => server.requests.find(read => read.partial && read.begin <= held && held < read.end);
  server.pauseRanges(held);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await reached(0);
    await go(34);
    await expect.poll(() => request()?.bytesSent).toBe(0);
    await go(0);
    await expect.poll(() => request()?.cancelled).toBe(true);
    server.resumeRanges();
    await go(34);
    await reached(34);
    await go(5);
    await reached(5);
    await go(18);
    await reached(18);

    const search = page.locator('.pdfv-search-controls');
    await search.locator('summary').click();
    const input = search.getByRole('searchbox');
    await input.fill('Nested page 12');
    await input.press('Enter');
    await expect(search.locator('output')).toHaveText('1 / 1');
    await reached(11);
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
