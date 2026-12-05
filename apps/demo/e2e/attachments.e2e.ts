import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import * as cfb from 'cfb';
import SevenZip from '7z-wasm';
import { ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { createDocxFixture } from '../../../packages/docx/test/fixtures/document.mjs';
import { createComicFixture, createStyledBookFixture } from '../../../packages/ebook/test/fixtures/books.mjs';
import { createWorkbookFixture } from '../../../packages/xlsx/test/fixtures/workbook.mjs';
import { buildOleObjectsFixture, embeddedObjectName } from '../../../packages/pptx/test/fixtures/ole-objects';

async function encryptedZip(files: Array<{ name: string; data: Uint8Array; password: string }>, zipCrypto = false): Promise<Buffer> {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const file of files) await writer.add(file.name, new Uint8ArrayReader(file.data), { password: file.password, zipCrypto });
  return Buffer.from(await writer.close());
}

async function encrypted7z(files: Record<string, Uint8Array>, password: string, encryptHeaders: boolean): Promise<Buffer> {
  const engine = await SevenZip({ print: () => {}, printErr: () => {} });
  engine.FS.mkdir('/data'); engine.FS.chdir('/data');
  for (const [name, bytes] of Object.entries(files)) engine.FS.writeFile(name, bytes);
  engine.callMain(['a', '/archive.7z', '.', `-p${password}`, `-mhe=${encryptHeaders ? 'on' : 'off'}`, '-bd']);
  return Buffer.from(engine.FS.readFile('/archive.7z'));
}

test('keeps a workbook inside a decrypted nested ZIP out of the shared model cache', async ({ page }) => {
  const workbook = Buffer.from(await createWorkbookFixture());
  const inner = new JSZip();
  inner.file('ledger.xlsx', workbook);
  const buffer = await encryptedZip([{ name: 'inner.zip', data: await inner.generateAsync({ type: 'uint8array' }), password: 'outer secret' }]);
  await page.goto('./?view=preview&lang=zh_CN');
  const cacheUrl = new URL(`@fs${resolve('packages/core/src/preview/model-cache.ts')}`, page.url()).href;
  const cacheSize = () => page.evaluate(async url => (await import(/* @vite-ignore */ url)).previewModelCache.size, cacheUrl);
  const upload = page.getByLabel('导入文件', { exact: true });
  await upload.setInputFiles({ name: 'locked.zip', mimeType: 'application/zip', buffer });
  await page.locator('tr.archivev-row').filter({ hasText: 'inner.zip' }).click();
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill('outer secret'); await field.press('Enter');
  await page.locator('tr.archivev-row').filter({ hasText: 'ledger.xlsx' }).click();
  await expect(page.locator('.archivev-entry-preview .xlsxv-grid')).toContainText('First 1');
  expect(await cacheSize()).toBe(0);
  await page.getByRole('button', { name: 'locked.zip', exact: true }).click();
  await page.locator('tr.archivev-row').filter({ hasText: 'inner.zip' }).click();
  await expect(field).toBeVisible();
  await field.fill('outer secret'); await field.press('Enter');
  await page.locator('tr.archivev-row').filter({ hasText: 'ledger.xlsx' }).click();
  await expect(page.locator('.archivev-entry-preview .xlsxv-grid')).toContainText('First 1');
  expect(await cacheSize()).toBe(0);

  await upload.setInputFiles({ name: 'ledger.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook });
  await expect(page.locator('.xlsxv-grid')).toContainText('First 1');
  await expect.poll(cacheSize).toBe(1);
});

test('reopens protected EPUB, CBZ and illustrated DOCX entries from the same encrypted ZIP', async ({ page }) => {
  const password = 'entry secret';
  const buffer = await encryptedZip([
    { name: 'book.epub', data: await createStyledBookFixture(), password },
    { name: 'comic.cbz', data: await createComicFixture(2), password },
    { name: 'report.docx', data: createDocxFixture(1), password }
  ]);
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'locked.zip', mimeType: 'application/zip', buffer });
  const field = page.getByLabel('文档密码', { exact: true });
  const child = page.locator('.archivev-entry-preview');
  const frame = child.frameLocator('iframe.ebookv-frame');
  const imageWidth = (image: HTMLImageElement) => image.complete ? image.naturalWidth : 0;
  for (let visit = 0; visit < 2; visit++) {
    for (const name of ['book.epub', 'comic.cbz', 'report.docx']) {
      await page.locator('tr.archivev-row').filter({ hasText: name }).click();
      await expect(field).toBeVisible();
      await field.fill(password);
      await field.press('Enter');
      if (name === 'book.epub') {
        await expect(frame.locator('h1')).toHaveText('First chapter');
        await expect(frame.locator('.imported')).toHaveCSS('color', 'rgb(18, 52, 86)');
        await expect.poll(() => frame.locator('img').evaluate(imageWidth)).toBe(80);
        await child.getByRole('button', { name: 'Last chapter', exact: true }).click();
        await expect(frame.locator('h1')).toHaveText('Last chapter');
      } else if (name === 'comic.cbz') {
        await expect(frame.getByAltText('Page 1')).toBeVisible();
        await child.getByRole('button', { name: 'Page 2', exact: true }).click();
        await expect.poll(() => frame.getByAltText('Page 2').evaluate(imageWidth)).toBeGreaterThan(0);
      } else {
        await expect(child.locator('section.docx')).toContainText('Image 1');
        await expect.poll(() => child.locator('section.docx img').evaluate(imageWidth)).toBe(256);
      }
      await page.getByRole('button', { name: 'locked.zip', exact: true }).click();
    }
  }
});

test('reopens a protected PPTX and draws its deferred metafiles from an encrypted ZIP', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const source = await buildOleObjectsFixture(base, new Uint8Array([1]), true);
  const password = 'entry secret';
  const buffer = await encryptedZip([{ name: 'deck.pptx', data: source, password }]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'locked.zip', mimeType: 'application/zip', buffer });
  const field = page.getByLabel('文档密码', { exact: true });
  const viewer = page.locator('.archivev-entry-preview .pptxv-viewer');
  const slide = viewer.locator('.pptxv-slide-shell[data-slide-index="1"]');
  const objects = slide.locator('.pptxv-item--ole');
  for (let visit = 0; visit < 2; visit++) {
    await page.locator('tr.archivev-row').filter({ hasText: 'deck.pptx' }).click();
    await expect(field).toBeVisible();
    await field.fill(password);
    await field.press('Enter');
    await expect(viewer.locator('.pptxv-slide-stage').first()).toBeVisible();
    await slide.scrollIntoViewIfNeeded();
    await expect(objects).toHaveCount(3);
    await expect.poll(() => objects.evaluateAll(items => items.slice(0, 2).map(item =>
      (item.querySelector('img')?.naturalWidth ?? 0) > 0))).toEqual([true, true]);
    await page.getByRole('button', { name: 'locked.zip', exact: true }).click();
  }
});

for (const encryptHeaders of [false, true]) {
  test(`opens password protected 7z with encrypted ${encryptHeaders ? 'filenames' : 'entries'}`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    const buffer = await encrypted7z({ '秘密.txt': Buffer.from('SevenZip encrypted preview') }, ' 7z 密码🔐 ', encryptHeaders);
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'protected.7z', mimeType: 'application/x-7z-compressed', buffer });
    if (!encryptHeaders) await page.locator('tr.archivev-row').filter({ hasText: '秘密.txt' }).click();
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await field.fill('wrong'); await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确');
    await field.fill(' 7z 密码🔐 '); await field.press('Enter');
    if (encryptHeaders) await page.locator('tr.archivev-row').filter({ hasText: '秘密.txt' }).click();
    await expect(page.locator('.archivev-entry-preview')).toContainText('SevenZip encrypted preview');
    expect(errors).toEqual([]);
  });
}

for (const version of [4, 5]) {
  test(`opens RAR ${version} entries with independent passwords`, async ({ page }) => {
    const buffer = await readFile(`packages/archive/test/fixtures/rar${version}-encrypted.rar`);
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: `test${version}.rar`, mimeType: 'application/vnd.rar', buffer });
    for (const [name, password] of [['b.txt', 'password'], ['d.txt', 'password2']]) {
      await page.locator('tr.archivev-row').filter({ hasText: name }).click();
      const field = page.getByLabel('文档密码', { exact: true });
      await expect(field).toBeVisible();
      await field.fill(password); await field.press('Enter');
      await expect(page.locator('.archivev-entry-preview')).toContainText(`This is from ${name}`);
      await page.getByRole('button', { name: 'Back to archive', exact: true }).click();
    }
  });

  test(`unlocks RAR ${version} encrypted filenames`, async ({ page }) => {
    const buffer = await readFile(`packages/archive/test/fixtures/rar${version}-encrypted-filenames.rar`);
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: `headers${version}.rar`, mimeType: 'application/vnd.rar', buffer });
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await field.fill('wrong'); await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确');
    await field.fill('password'); await field.press('Enter');
    await page.locator('tr.archivev-row').filter({ hasText: 'c.txt' }).click();
    await expect(page.locator('.archivev-entry-preview')).toContainText('This is from c.txt');
  });
}

test('opens an anonymous 7z embedded in Office, then RAR, and returns through both containers', async ({ page }) => {
  const rar = await readFile('packages/archive/test/fixtures/rar5-encrypted.rar');
  const sevenZip = await encrypted7z({ 'inner.rar': rar }, 'outer password', true);
  const buffer = await documentWithAttachment('docx', sevenZip, 'object.bin');
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'parent.docx', mimeType: 'application/octet-stream', buffer });
  await page.locator('.filens-attachments summary').click();
  await page.getByRole('button', { name: 'object.bin', exact: true }).click();
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('.filens-attachment-panel')).toHaveCount(0);
  await page.getByRole('button', { name: 'object.bin', exact: true }).click();
  await field.fill('outer password'); await field.press('Enter');
  await page.locator('tr.archivev-row').filter({ hasText: 'inner.rar' }).click();
  await page.locator('tr.archivev-row').filter({ hasText: 'b.txt' }).click();
  await expect(field).toHaveValue('');
  await expect(page.locator('.pptxv-password-filename')).toHaveText('inner.rar › b.txt');
  await field.fill('password'); await field.press('Enter');
  await expect(page.locator('.archivev-entry-preview')).toContainText('This is from b.txt');
  await page.getByRole('button', { name: 'Back to archive', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('tr.archivev-row')).toContainText('inner.rar');
  await page.getByRole('button', { name: '返回文档', exact: true }).click();
  await expect(page.locator('section.docx').first()).toBeVisible();
});

function olePackage(name: string, data: Uint8Array): Uint8Array {
  const strings = Buffer.from(`${name}\0C:\\source\\${name}\0`);
  const temporary = Buffer.from(`C:\\temp\\${name}\0`);
  const stream = Buffer.alloc(6 + strings.length + 4 + temporary.length + 4 + data.length);
  stream.writeUInt32LE(stream.length - 4, 0);
  stream.writeUInt16LE(2, 4);
  strings.copy(stream, 6);
  const offset = 6 + strings.length + 4;
  temporary.copy(stream, offset);
  stream.writeUInt32LE(data.length, offset + temporary.length);
  stream.set(data, offset + temporary.length + 4);
  const file = cfb.utils.cfb_new();
  cfb.utils.cfb_add(file, '\u0001Ole10Native', stream);
  return new Uint8Array(cfb.write(file, { type: 'array' }));
}

async function documentWithAttachment(format: 'docx' | 'xlsx' | 'pptx', source: Uint8Array, name: string): Promise<Buffer> {
  const [sample, root] = format === 'docx' ? ['rich-docx-tables.docx', 'word']
    : format === 'xlsx' ? ['rich-xlsx-data-types.xlsx', 'xl'] : ['sample-deck.pptx', 'ppt'];
  const zip = await JSZip.loadAsync(await readFile(`apps/demo/public/samples/${sample}`));
  zip.file(`${root}/embeddings/${name}`, source);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

test('reopens and downloads an OLE attachment inside a protected DOCX entry', async ({ page }) => {
  const payload = Buffer.from('Protected document attachment');
  const name = 'protected-note.txt', password = 'entry secret';
  const report = await documentWithAttachment('docx', olePackage(name, payload), 'object.bin');
  const buffer = await encryptedZip([{ name: 'report.docx', data: report, password }]);
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'locked.zip', mimeType: 'application/zip', buffer });
  await page.locator('tr.archivev-row').filter({ hasText: 'report.docx' }).click();
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill(password); await field.press('Enter');
  const reportPreview = page.locator('.archivev-entry-preview');
  await reportPreview.locator('.filens-attachments summary').click();
  for (let visit = 0; visit < 2; visit++) {
    await reportPreview.getByRole('button', { name: 'object.bin', exact: true }).click();
    await expect(reportPreview.locator('.filens-attachment-preview')).toContainText(payload.toString());
    const downloading = page.waitForEvent('download');
    await reportPreview.locator('.filens-attachment-navigation').getByRole('button', { name: '下载附件', exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(name);
    expect(await readFile((await download.path())!)).toEqual(payload);
    await reportPreview.getByRole('button', { name: '返回文档', exact: true }).click();
    await expect(reportPreview.locator('section.docx').first()).toBeVisible();
  }
});

function pdfWithAttachment(payload: Uint8Array): Buffer {
  const objects: Array<Buffer | string> = [
    '<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(bundle.zip) 6 0 R] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
    '<< >>',
    '<< /Type /Filespec /F (bundle.zip) /EF << /F 7 0 R >> >>',
    Buffer.concat([Buffer.from(`<< /Type /EmbeddedFile /Length ${payload.length} >>\nstream\n`), payload, Buffer.from('\nendstream')])
  ];
  const chunks = [Buffer.from('%PDF-1.7\n')];
  const offsets = [0];
  let size = chunks[0].length;
  objects.forEach((object, index) => {
    offsets.push(size);
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')]);
    chunks.push(chunk); size += chunk.length;
  });
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF`));
  return Buffer.concat(chunks);
}

for (const zipCrypto of [true, false]) {
  test(`opens encrypted ZIP entries with password retry (${zipCrypto ? 'ZipCrypto' : 'AES'})`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    const password = ' ZIP 密码🔐 ';
    const buffer = zipCrypto ? await readFile('packages/core/test/fixtures/zipcrypto-verifier-collision.zip')
      : await encryptedZip([{ name: 'secret.txt', data: Buffer.from('Decrypted ZIP preview'), password }]);
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'encrypted.zip', mimeType: 'application/zip', buffer });
    await page.locator('tr.archivev-row').filter({ hasText: 'secret.txt' }).click();
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await expect(page.locator('.pptxv-password-filename')).toHaveText('encrypted.zip › secret.txt');
    await field.fill('wrong'); await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确');
    await expect(field).toHaveValue('');
    await field.fill(password); await field.press('Enter');
    await expect(field).toHaveCount(0);
    await expect(page.locator('.archivev-entry-preview')).toContainText('Decrypted ZIP preview');
    await page.getByRole('button', { name: 'Back to archive', exact: true }).click();
    await page.locator('tr.archivev-row').filter({ hasText: 'secret.txt' }).click();
    await expect(field).toBeVisible();
    await expect(field).toHaveValue('');
    await field.fill('wrong'); await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确');
    await field.fill(password); await field.press('Enter');
    await expect(page.locator('.archivev-entry-preview')).toContainText('Decrypted ZIP preview');
    expect(errors).toEqual([]);
  });
}

for (const format of ['docx', 'xlsx', 'pptx'] as const) {
  test(`previews an embedded file and restores its parent ${format}`, async ({ page }) => {
    const buffer = await documentWithAttachment(format, Buffer.from('An embedded document attachment'), 'notes.txt');
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: `parent.${format}`, mimeType: 'application/octet-stream', buffer });
    await page.locator('.filens-attachments summary').click();
    await page.getByRole('button', { name: 'notes.txt', exact: true }).click();
    await expect(page.locator('.filens-attachment-preview')).toContainText('An embedded document attachment');
    await page.getByRole('button', { name: '返回文档', exact: true }).click();
    await expect(page.locator('.filens-attachment-panel')).toHaveCount(0);
    const selector = format === 'docx' ? 'section.docx' : format === 'xlsx' ? '.xlsxv-preview' : '.pptxv-slide';
    await expect(page.locator(selector).first()).toBeVisible();
  });
}

test('renders OLE previews on the slide and opens the embedded workbook by keyboard', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const workbook = new Uint8Array(await createWorkbookFixture());
  const fixture = await buildOleObjectsFixture(base, workbook);
  const external: string[] = [];
  await page.route('https://example.invalid/**', route => {
    external.push(route.request().url());
    return route.abort();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=zh_CN');
  const upload = page.getByLabel('导入文件', { exact: true });
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await upload.setInputFiles({ name: 'quarterly-deck.pptx', mimeType, buffer: Buffer.from(fixture) });
  const shell = page.locator('.pptxv-shell');
  await expect(shell.locator('.pptxv-slide-stage').first()).toBeVisible();
  await shell.press('ArrowRight');
  const frame = shell.locator('.pptxv-slide-shell[data-slide-index="1"] .pptxv-slide-stage');
  const objects = frame.locator('.pptxv-item--ole');
  const opener = objects.getByRole('button', { name: `打开附件 · ${embeddedObjectName}`, exact: true });
  await expect(objects).toHaveCount(3);
  await expect(opener).toBeVisible();
  await expect(objects.nth(0)).toHaveCSS('top', '400px');
  const poster = objects.nth(0).locator('img');
  expect(await poster.evaluate(image => Number.parseFloat(image.style.width))).toBeCloseTo(114.2857, 3);
  await expect.poll(() => objects.nth(1).locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(objects.nth(1).locator('button')).toHaveCount(0);
  await expect(objects.nth(2).locator('.pptxv-ole-label')).toBeVisible();
  await expect(objects.nth(2)).toContainText('Unavailable object');
  await expect(objects.nth(2).locator('button')).toHaveCount(0);

  await expect(opener).toBeInViewport();
  await opener.press('Enter');
  const child = page.locator('.filens-attachment-panel');
  await expect(child.locator('.xlsxv-grid')).toContainText('First 1');
  await expect(child.locator('.filens-attachment-navigation')).toContainText('quarterly-deck.pptx › quarterly.xlsx');
  await child.getByRole('button', { name: '返回文档', exact: true }).click();
  await expect(child).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(opener).toBeInViewport();
  expect(external).toEqual([]);

  await opener.press('Enter');
  await expect(child.locator('.xlsxv-grid')).toContainText('First 1');
  await upload.setInputFiles({ name: 'another-deck.pptx', mimeType, buffer: base });
  await expect(child).toHaveCount(0);
  await expect(page.locator('.pptxv-item--ole')).toHaveCount(0);
});

test('paints EMF and WMF OLE previews and retains a fallback for an invalid metafile', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const fixture = await buildOleObjectsFixture(base, new Uint8Array([1]), true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'metafile-deck.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: Buffer.from(fixture) });
  const shell = page.locator('.pptxv-shell');
  await expect(shell.locator('.pptxv-slide-stage').first()).toBeVisible();
  await shell.press('ArrowRight');
  const objects = shell.locator('.pptxv-slide-shell[data-slide-index="1"] .pptxv-item--ole');
  await expect(objects.nth(2).locator('.pptxv-ole-label')).toBeVisible();
  await expect.poll(() => objects.evaluateAll(items => items.slice(0, 2).map(item => {
    const picture = item.querySelector('img');
    if (!picture?.naturalWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(picture, 0, 0);
    return [...context.getImageData(canvas.width >> 1, Math.round(canvas.height * 0.75), 1, 1).data];
  }))).toEqual([[34, 85, 160, 255], [49, 128, 75, 255]]);
});

test('opens OLE ZIP payloads, keeps nested passwords independent, and can cancel or return', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const inner = await encryptedZip([{ name: 'inside.txt', data: Buffer.from('Deeply nested document payload'), password: 'inner secret' }]);
  const outer = await encryptedZip([{ name: 'inner.zip', data: inner, password: 'outer secret' }]);
  const buffer = await documentWithAttachment('docx', olePackage('bundle.zip', outer), 'oleObject1.bin');
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'parent.docx', mimeType: 'application/octet-stream', buffer });
  await page.locator('.filens-attachments summary').click();
  await page.getByRole('button', { name: 'oleObject1.bin', exact: true }).click();
  await expect(page.locator('.filens-attachment-navigation')).toContainText('bundle.zip');
  await page.locator('tr.archivev-row').filter({ hasText: 'inner.zip' }).click();
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill('outer secret'); await field.press('Enter');
  await page.locator('tr.archivev-row').filter({ hasText: 'inside.txt' }).click();
  await expect(field).toHaveValue('');
  await expect(page.locator('.pptxv-password-filename')).toHaveText('inner.zip › inside.txt');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(field).toHaveCount(0);
  await page.locator('tr.archivev-row').filter({ hasText: 'inside.txt' }).click();
  await field.fill('inner secret'); await field.press('Enter');
  await expect(page.locator('.archivev-entry-preview')).toContainText('Deeply nested document payload');
  await page.getByRole('button', { name: '返回文档', exact: true }).click();
  await expect(page.locator('section.docx').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('opens an encrypted ZIP embedded in a PDF', async ({ page }) => {
  const archive = await encryptedZip([{ name: 'notes.txt', data: Buffer.from('PDF embedded ZIP payload'), password: 'pdf zip' }]);
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'attachments.pdf', mimeType: 'application/pdf', buffer: pdfWithAttachment(archive) });
  await page.locator('.filens-attachments summary').click();
  await page.getByRole('button', { name: 'bundle.zip', exact: true }).click();
  await page.locator('tr.archivev-row').filter({ hasText: 'notes.txt' }).click();
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill('pdf zip'); await field.press('Enter');
  await expect(page.locator('.archivev-entry-preview')).toContainText('PDF embedded ZIP payload');
  await page.getByRole('button', { name: '返回文档', exact: true }).click();
  await expect(page.locator('canvas.pdfv-page[data-rendered="true"]')).toBeVisible();
});

test('cancels an encrypted Office attachment and clears its prompt when replacing the parent', async ({ page }) => {
  const encrypted = await readFile('packages/converter-client/test/fixtures/password/agile.docx');
  const buffer = await documentWithAttachment('docx', encrypted, 'protected.docx');
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'parent.docx', mimeType: 'application/octet-stream', buffer });
  await page.locator('.filens-attachments summary').click();
  await page.getByRole('button', { name: 'protected.docx', exact: true }).click();
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill('must be cleared');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('.filens-attachment-panel')).toHaveCount(0);
  await expect(page.locator('section.docx').first()).toBeVisible();
  await page.getByRole('button', { name: 'protected.docx', exact: true }).click();
  await expect(field).toHaveValue('');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replaced the parent and attachment') });
  await expect(field).toHaveCount(0);
  await expect(page.locator('.wb-preview-stage')).toContainText('Replaced the parent and attachment');
  await expect(page.locator('.filens-attachment-panel')).toHaveCount(0);
});

test('downloads unsupported attachments without blocking the parent document', async ({ page }) => {
  const payload = Buffer.from([1, 2, 3, 0, 255]);
  const buffer = await documentWithAttachment('docx', payload, 'opaque.custom-file');
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'parent.docx', mimeType: 'application/octet-stream', buffer });
  await page.locator('.filens-attachments summary').click();
  await page.getByRole('button', { name: 'opaque.custom-file', exact: true }).click();
  await expect(page.locator('.filens-attachment-status')).toContainText('Unsupported preview format');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载附件', exact: true }).filter({ visible: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('opaque.custom-file');
  expect(await readFile((await download.path())!)).toEqual(payload);
  await page.getByRole('button', { name: '返回文档', exact: true }).click();
  await expect(page.locator('section.docx').first()).toBeVisible();
});

test('downloads the original bytes of a corrupt OLE attachment and restores its parent', async ({ page }) => {
  const file = cfb.utils.cfb_new();
  cfb.utils.cfb_add(file, '\u0001Ole10Native', new Uint8Array([255, 255, 255, 255, 2, 0]));
  const payload = Buffer.from(cfb.write(file, { type: 'array' }));
  const buffer = await documentWithAttachment('docx', payload, 'broken.bin');
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'parent.docx', mimeType: 'application/octet-stream', buffer });
  await page.locator('.filens-attachments summary').click();
  await page.getByRole('button', { name: 'broken.bin', exact: true }).click();
  await expect(page.locator('.filens-attachment-status')).toContainText('truncated');
  const downloading = page.waitForEvent('download');
  await page.locator('.filens-attachment-navigation').getByRole('button', { name: '下载附件', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('broken.bin');
  expect(await readFile((await download.path())!)).toEqual(payload);
  await page.getByRole('button', { name: '返回文档', exact: true }).click();
  await expect(page.locator('section.docx').first()).toBeVisible();
});

async function splitFiles(format: '7z' | 'zip' = '7z') {
  const engine = await SevenZip({ print: () => {}, printErr: () => {} });
  engine.FS.writeFile('notes.txt', Buffer.from('Multipart archive preview payload'));
  engine.callMain(['a', `/bundle.${format}`, 'notes.txt', '-v80b', '-pvolume password', ...(format === '7z' ? ['-mhe=on'] : ['-mem=AES256']), '-bd']);
  return engine.FS.readdir('/').filter(name => name.startsWith(`bundle.${format}.`)).sort().map(name => ({
    name, mimeType: 'application/octet-stream', buffer: Buffer.from(engine.FS.readFile(`/${name}`))
  }));
}

for (const format of ['7z', 'zip'] as const) {
  test(`previews shuffled encrypted ${format} volumes selected together`, async ({ page }) => {
    const files = await splitFiles(format);
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles([...files].reverse());
    if (format === 'zip') await page.locator('tr.archivev-row').filter({ hasText: 'notes.txt' }).click();
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await field.fill('wrong'); await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确');
    await field.fill('volume password'); await field.press('Enter');
    if (format === '7z') await page.locator('tr.archivev-row').filter({ hasText: 'notes.txt' }).click();
    await expect(page.locator('.archivev-entry-preview')).toContainText('Multipart archive preview payload');
  });
}

for (const version of [4, 5]) {
  test(`previews real RAR ${version} volumes uploaded in reverse order`, async ({ page }) => {
    const { readdir } = await import('node:fs/promises');
    const root = 'packages/archive/test/fixtures/multivolume/';
    const names = (await readdir(root)).filter(name => version === 4 ? name.startsWith('test_rar_') : name.startsWith('test_read_')).sort().reverse();
    const files = await Promise.all(names.map(async name => ({ name, mimeType: 'application/vnd.rar', buffer: await readFile(root + name) })));
    await page.goto('./?view=preview&lang=zh_CN');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles(files);
    const name = version === 4 ? 'LibarchiveAddingTest.html' : 'cebula.txt';
    await page.locator('tr.archivev-row').filter({ hasText: name }).click();
    await expect(page.locator('.archivev-entry-preview')).toBeVisible();
    await expect(page.locator('.archivev-entry-error')).toHaveCount(0);
    if (version === 4) await expect(page.locator('.archivev-entry-preview iframe')).toBeVisible();
    else await expect(page.locator('.archivev-entry-preview')).toContainText('Cebula');
  });
}

test('opens a split 7z nested in ZIP from any volume and returns to its parent', async ({ page }) => {
  const files = await splitFiles();
  const zip = new JSZip();
  for (const file of files) zip.file(`parts/${file.name}`, file.buffer);
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'outer.zip', mimeType: 'application/zip', buffer });
  await page.locator('tr.archivev-row').filter({ hasText: 'parts/' }).click();
  await page.locator('tr.archivev-row').filter({ hasText: files[files.length - 1].name }).click();
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill('volume password'); await field.press('Enter');
  await page.locator('tr.archivev-row').filter({ hasText: 'notes.txt' }).click();
  await expect(page.locator('.archivev-entry-preview')).toContainText('Multipart archive preview payload');
  await page.getByRole('button', { name: 'Back to archive', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('tr.archivev-row')).toContainText('parts/');
});

test('collects OLE-wrapped archive volumes embedded in a document', async ({ page }) => {
  const files = await splitFiles();
  const buffer = await documentWithAttachment('docx', olePackage(files[0].name, files[0].buffer), 'oleObject1.bin');
  const zip = await JSZip.loadAsync(buffer);
  for (const [index, file] of files.slice(1).entries()) zip.file(`word/embeddings/oleObject${index + 2}.bin`, olePackage(file.name, file.buffer));
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'volumes.docx', mimeType: 'application/octet-stream', buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await page.locator('.filens-attachments summary').click();
  await page.getByRole('button', { name: 'oleObject2.bin', exact: true }).click();
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill('volume password'); await field.press('Enter');
  await page.locator('tr.archivev-row').filter({ hasText: 'notes.txt' }).click();
  await expect(page.locator('.archivev-entry-preview')).toContainText('Multipart archive preview payload');
  await page.getByRole('button', { name: '返回文档', exact: true }).click();
  await expect(page.locator('section.docx').first()).toBeVisible();
});

test('reports a missing intermediate archive volume by filename', async ({ page }) => {
  const files = await splitFiles();
  let releaseSample!: () => void;
  const holdSample = new Promise<void>(resolve => { releaseSample = resolve; });
  let sampleRequested = false;
  await page.route('**/filens-introduction.zh-CN.pptx', async route => {
    sampleRequested = true;
    await holdSample;
    await route.continue();
  });
  await page.goto('./?view=preview&lang=zh_CN');
  try {
    await expect.poll(() => sampleRequested).toBe(true);
    await page.getByLabel('导入文件', { exact: true }).setInputFiles(files.filter((_, index) => index !== 1));
    await expect(page.getByRole('alert')).toContainText('bundle.7z.002');
  } finally { releaseSample(); }
  await expect(page.getByText('放回设备上', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('bundle.7z.002');
});
