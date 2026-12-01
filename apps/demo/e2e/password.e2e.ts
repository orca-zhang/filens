import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createPdfFixture } from '../../../packages/pdf/test/fixtures/document.mjs';
import { servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

const fixtures = path.resolve('packages/converter-client/test/fixtures/password');
const officePassword = ' filens 密码🔐 ';

test('previews an unencrypted legacy Office document without downloading the decryptor', async ({ page }) => {
  const officeRequests: string[] = [];
  page.on('request', request => { if (request.url().includes('converter-office.wasm')) officeRequests.push(request.url()); });
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(path.resolve('examples/converter/fixtures/doc/sample.doc'));
  await expect(page.locator('section.docx').first()).toBeVisible();
  expect(officeRequests).toHaveLength(0);
});

for (const [fixture, selector, text, password] of [
  ['agile.docx', 'section.docx', 'Fixture DOCX document', officePassword],
  ['agile.xlsx', '.xlsxv-preview', 'Fixture XLSX workbook', officePassword],
  ['agile.pptx', '.pptxv-slide', 'Fixture PPTX presentation slide', officePassword],
  ['encrypted.pdf', 'canvas.pdfv-page[data-rendered="true"]', '', 'test123'],
  ['reference/ecma376standard_password.docx', 'section.docx', 'lorem ipsum', 'Password1234_']
]) {
  test(`opens encrypted ${fixture} after correcting a wrong password`, async ({ page }) => {
    const errors: string[] = [];
    const officeRequests: string[] = [];
    page.on('request', request => { if (request.url().includes('converter-office.wasm')) officeRequests.push(request.url()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles(path.join(fixtures, fixture));
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await expect(field).toBeFocused();
    expect(officeRequests).toHaveLength(0);
    await field.fill('wrong');
    await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确，请重试。');
    await expect(field).toHaveValue('');
    await field.fill(password);
    await field.press('Enter');
    await expect(field).toHaveCount(0);
    await expect(page.locator(selector).first()).toBeVisible();
    if (text) await expect(page.locator(selector).first()).toContainText(text);
    await expect(page.locator('.wb-note.is-error')).toHaveCount(0);
    expect(errors).toEqual([]);
    expect(officeRequests).toHaveLength(fixture.endsWith('.pdf') ? 0 : 1);
  });
}

for (const [fixture, message] of [
  ['damaged-encryption.pdf', 'The PDF encryption metadata is damaged.'],
  ['unsupported-encryption.pdf', 'This PDF uses an unsupported encryption algorithm.'],
  ['certificate-handler.pdf', "This PDF uses certificate-based encryption and requires the recipient's private key."],
  ['drm-handler.pdf', 'This PDF uses digital rights management and requires an authorized PDF application.']
]) {
  test(`reports ${fixture} without prompting for a password`, async ({ page }) => {
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles(path.join(fixtures, fixture));
    await expect(page.locator('.wb-note.is-error')).toContainText(message);
    await expect(page.getByLabel('文档密码', { exact: true })).toHaveCount(0);
  });
}

test('opens an Office document with an explicitly submitted empty password on each visit', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh_CN');
  const upload = page.getByLabel('导入文件', { exact: true });
  const field = page.getByLabel('文档密码', { exact: true });
  for (let open = 0; open < 2; open++) {
    await upload.setInputFiles(path.join(fixtures, 'empty-agile.docx'));
    await expect(field).toBeVisible();
    await expect(field).toHaveValue('');
    await page.getByRole('button', { name: '打开文档', exact: true }).click();
    await expect(page.locator('section.docx').first()).toContainText('Fixture DOCX document');
    await expect(field).toHaveCount(0);
    await upload.setInputFiles({ name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement') });
    await expect(page.locator('.wb-preview-stage')).toContainText('Replacement');
  }
});

test('previews an Office-compatible encrypted envelope on the WPS extension route', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh_CN');
  const buffer = await readFile(path.join(fixtures, 'agile.docx'));
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'office-envelope.wps', mimeType: 'application/octet-stream', buffer });
  const field = page.getByLabel('文档密码', { exact: true });
  await field.fill(officePassword);
  await field.press('Enter');
  await expect(page.locator('section.docx').first()).toContainText('Fixture DOCX document');
  await expect(field).toHaveCount(0);
});

test('renders the page of a digitally signed PDF without requesting a password', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(path.join(fixtures, 'signed.pdf'));
  await expect(page.locator('.pdfv-text-layer[data-rendered="true"]')).toContainText('Digitally signed PDF fixture');
  await expect(page.getByLabel('文档密码', { exact: true })).toHaveCount(0);
});

test('reopens a permission-only PDF without prompting or sharing its first-page raster', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh_CN');
  const cacheUrl = new URL(`@fs${path.resolve('packages/pdf/src/page-cache.ts')}`, page.url()).href;
  const driverUrl = new URL(`@fs${path.resolve('packages/pdf/src/preview-driver.ts')}`, page.url()).href;
  await page.evaluate(async ({ cacheUrl, driverUrl }) => {
    const { pdfPageCache } = await import(/* @vite-ignore */ cacheUrl);
    const { PdfPreviewSession } = await import(/* @vite-ignore */ driverUrl) as typeof import('../../../packages/pdf/src/preview-driver');
    const activity = { reads: 0, writes: 0 };
    const buffers: Uint8Array[] = [];
    Object.assign(window, { pdfCacheActivity: activity, pdfAttachmentBuffers: buffers });
    const getAttachments = PdfPreviewSession.prototype.getAttachments;
    PdfPreviewSession.prototype.getAttachments = async function (signal) {
      const attachments = await getAttachments.call(this, signal);
      return attachments.map(attachment => ({ ...attachment, async read(signal) {
        const value = await attachment.read(signal);
        if (ArrayBuffer.isView(value.source)) buffers.push(value.source);
        return value;
      } }));
    };
    const { read, write } = pdfPageCache;
    pdfPageCache.read = (key: string, target: HTMLCanvasElement) => {
      activity.reads++;
      return read.call(pdfPageCache, key, target);
    };
    pdfPageCache.write = (key: string, source: HTMLCanvasElement) => {
      activity.writes++;
      write.call(pdfPageCache, key, source);
    };
  }, { cacheUrl, driverUrl });
  const getActivity = () => page.evaluate(() => (window as Window & { pdfCacheActivity: { reads: number; writes: number } }).pdfCacheActivity);
  const attachmentStatus = () => page.evaluate(() => (window as Window & { pdfAttachmentBuffers: Uint8Array[] }).pdfAttachmentBuffers
    .map(bytes => bytes.byteLength > 0 && bytes.some(byte => byte !== 0)));
  const upload = page.getByLabel('导入文件', { exact: true });
  const textLayer = page.locator('.pdfv-text-layer[data-rendered="true"]');
  await upload.setInputFiles({ name: 'plain.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfFixture(1)) });
  await expect(textLayer).toContainText('Document page 1');
  const plaintextActivity = await getActivity();
  expect(plaintextActivity.reads).toBeGreaterThan(0);
  expect(plaintextActivity.writes).toBeGreaterThan(0);

  for (let open = 0; open < 2; open++) {
    await upload.setInputFiles(path.join(fixtures, 'permissions-only.pdf'));
    await expect(page.locator('canvas.pdfv-page[data-rendered="true"]')).toBeVisible();
    await expect(textLayer).toContainText('Permission restricted PDF');
    await expect(page.getByLabel('文档密码', { exact: true })).toHaveCount(0);
    expect(await getActivity()).toEqual(plaintextActivity);
    await page.locator('.filens-attachments summary').click();
    const attachment = page.getByRole('button', { name: 'private-notes.pdf', exact: true });
    const childText = page.locator('.filens-attachment-preview .pdfv-text-layer[data-rendered="true"]');
    await attachment.click();
    await expect(childText).toContainText('Permission restricted attachment');
    expect((await attachmentStatus()).at(-1)).toBe(true);
    await page.getByRole('button', { name: '返回文档', exact: true }).click();
    expect((await attachmentStatus()).at(-1)).toBe(false);
    await attachment.click();
    await expect(childText).toContainText('Permission restricted attachment');
    expect((await attachmentStatus()).at(-1)).toBe(true);
    expect(await getActivity()).toEqual(plaintextActivity);
    await upload.setInputFiles({ name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replaced PDF') });
    await expect(page.locator('.wb-preview-stage')).toContainText('Replaced PDF');
    await expect(textLayer).toHaveCount(0);
    expect(await attachmentStatus()).toEqual(Array(2 * (open + 1)).fill(false));
  }
});

test('searches a permission-only PDF without retaining offscreen text', async ({ page }) => {
  await page.goto('./?view=preview');
  const moduleUrl = new URL(`@fs${path.resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  const plain = await servePdfFixture(createPdfFixture(12), { ranges: false });
  const encrypted = await servePdfFixture(await readFile(path.join(fixtures, 'permission-search.pdf')), { ranges: false });
  try {
    const activity = await page.evaluate(async ({ moduleUrl, plain, encrypted }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;background:white';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      const cache = (session as unknown as { searchPageText: ReadonlyMap<number, string> }).searchPageText;
      try {
        const probe = async (source: string, query: string) => {
          await session.load(source, { descriptor: { source } });
          await session.find('No matching phrase in this fixture');
          const entries = cache.size;
          await session.find(query);
          return { entries, afterSearch: cache.size, search: session.getState().search };
        };
        return { plain: await probe(plain, 'Document page'), encrypted: await probe(encrypted, 'Permission restricted search page') };
      } finally { session.destroy(); }
    }, { moduleUrl, plain: plain.url, encrypted: encrypted.url });
    expect(activity.plain.entries).toBeGreaterThan(0);
    expect(activity.plain.search).toMatchObject({ total: 12, pagesScanned: 12 });
    expect(activity.encrypted).toMatchObject({ entries: 0, afterSearch: 0, search: { total: 12, pagesScanned: 12 } });
  } finally { await Promise.all([plain.close(), encrypted.close()]); }
});

test('previews encrypted Numbers after a Unicode password retry and prompts again on reopening', async ({ page }) => {
  const workbook = path.resolve('packages/iwork/test/fixtures/password/encrypted-non-latin.numbers');
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.goto('./?view=preview&lang=zh_CN');
  const upload = page.getByLabel('导入文件', { exact: true });
  const field = page.getByLabel('文档密码', { exact: true });
  const table = page.locator('.xlsxv-grid table').first();
  await upload.setInputFiles(workbook);
  await expect(field).toBeVisible();
  await expect(table).toHaveCount(0);
  await field.fill('错误密码');
  await field.press('Enter');
  await expect(page.getByRole('alert')).toContainText('密码不正确，请重试。');
  await field.fill('秘密');
  await field.press('Enter');
  await expect(table).toContainText('Decryption');
  await expect(field).toHaveCount(0);

  await upload.setInputFiles({ name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document') });
  await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
  await expect(table).toHaveCount(0);
  await upload.setInputFiles(workbook);
  await expect(field).toBeVisible();
  await expect(field).toHaveValue('');
  await expect(table).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('cancels password entry, reopens it and clears it when switching documents', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(path.join(fixtures, 'agile.docx'));
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill('secret that must be cleared');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(field).toHaveCount(0);
  await page.getByRole('button', { name: '重新输入密码' }).click();
  await expect(field).toHaveValue('');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'hello.txt', mimeType: 'text/plain', buffer: Buffer.from('A different document') });
  await expect(field).toHaveCount(0);
  await expect(page.locator('.wb-preview-stage')).toContainText('A different document');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(path.join(fixtures, 'agile.docx'));
  await expect(field).toHaveValue('');
});
