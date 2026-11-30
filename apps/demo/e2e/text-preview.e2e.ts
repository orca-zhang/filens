import { createServer, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

test('windows 200,000 code lines, keeps the last line aligned/selectable and copies the original source', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/core/src/preview/index.ts')}`, page.url()).href;
  await page.evaluate(async moduleUrl => {
    const lib = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0'; document.body.replaceChildren(host);
    const text = Array.from({ length: 200_000 }, (_, i) => `const row${i + 1} = ${i + 1};`).join('\n');
    const source = new TextEncoder().encode(text), session = lib.createTextPreviewDriver().createSession(host);
    await session.load(source, { descriptor: { source, name: 'large.js' }, route: lib.resolveFormatRoute({ name: 'large.js' }) });
    (window as any).largeText = { host, text, session };
  }, moduleUrl);
  const root = page.locator('.pptxv-native-preview');
  expect(await page.locator('.pptxv-text-line').count()).toBeLessThanOrEqual(512);
  await root.evaluate(root => { root.scrollTop = root.scrollHeight; });
  await expect(page.locator('.pptxv-text-number').last()).toHaveText('200000');
  const last = page.locator('.pptxv-text-line').last(); await expect(last).toHaveText('const row200000 = 200000;');
  await expect(last).toBeInViewport();
  const result = await page.evaluate(() => {
    const { host, text, session } = (window as any).largeText;
    const line = [...host.querySelectorAll('.pptxv-text-line')].at(-1)!, number = [...host.querySelectorAll('.pptxv-text-number')].at(-1)!;
    const selection = getSelection()!, range = document.createRange(); range.selectNodeContents(line); selection.removeAllRanges(); selection.addRange(range);
    return { lineCount: session.getState().lineCount, selected: selection.toString(), deltaY: Math.abs(line.getBoundingClientRect().y - number.getBoundingClientRect().y),
      rendered: [...host.querySelectorAll('pre')].reduce((sum: number, pre: Element) => sum + pre.textContent!.length, 0), full: text.length };
  });
  expect(result).toMatchObject({ lineCount: 200_000, selected: 'const row200000 = 200000;' });
  expect(result.deltaY).toBeLessThan(1); expect(result.rendered).toBeLessThan(20_000); expect(result.full).toBeGreaterThan(4_000_000);
  await root.focus(); await root.press('ControlOrMeta+a');
  expect(await root.evaluate(root => {
    let copied = ''; const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { setData: (_type: string, value: string) => { copied = value; } } });
    root.dispatchEvent(event); return event.defaultPrevented && copied === (window as any).largeText.text;
  })).toBe(true);
  await page.evaluate(() => (window as any).largeText.session.destroy());
  await expect(page.locator('.pptxv-text-container')).toHaveCount(0); expect(errors).toEqual([]);
});

test('keeps the current file when a replaced URL finishes late and clears pending work on destroy', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/core/src/preview/index.ts')}`, page.url()).href;
  const result = await page.evaluate(async moduleUrl => {
    const lib = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div'); document.body.replaceChildren(host);
    const session = lib.createTextPreviewDriver().createSession(host);
    const originalFetch = window.fetch;
    let finish!: (response: Response) => void;
    let signal!: AbortSignal;
    window.fetch = (_source, options) => { signal = options!.signal!; return new Promise(resolve => { finish = resolve; }); };
    try {
      const events: string[] = [], sessionErrors: string[] = [];
      session.on('rendered', state => events.push(state.title));
      session.on('error', error => sessionErrors.push(String(error)));
      const pending = session.load('/slow.txt', { descriptor: { source: '/slow.txt', name: 'old.txt' } });
      const source = new TextEncoder().encode('current');
      await session.load(source, { descriptor: { source, name: 'current.txt' } });
      const abortedOnReplace = signal.aborted;
      finish(new Response('stale')); await pending;
      const current = host.querySelector('pre')?.textContent;
      const destroyed = session.load('/slow-again.txt', { descriptor: { source: '/slow-again.txt', name: 'destroyed.txt' } });
      session.destroy(); const abortedOnDestroy = signal.aborted;
      finish(new Response('destroyed')); await destroyed;
      return { current, events, sessionErrors, abortedOnReplace, abortedOnDestroy, empty: !host.childElementCount };
    } finally { window.fetch = originalFetch; session.destroy(); }
  }, moduleUrl);
  expect(result).toEqual({ current: 'current', events: ['current.txt'], sessionErrors: [], abortedOnReplace: true, abortedOnDestroy: true, empty: true });
  expect(errors).toEqual([]);
});

test('previews highlighted code through the demo upload flow', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('./?view=preview');
  const text = 'const answer: number = 42;\nconsole.log(answer);';
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'answer.ts', mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.locator('pre.pptxv-native-text')).toHaveText(text);
  await expect(page.locator('.pptxv-native-text-gutter')).toHaveText('1\n2');
  await expect(page.locator('.pptxv-token--keyword').first()).toHaveText('const');
  await expect(page.locator('.wb-note.is-error')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const ending of ['complete', 'replace', 'invalid'] as const) test(`reads complete text lines before the HTTP body ends (${ending})`, async ({ page }) => {
  const moon = Buffer.from('🌙');
  const first = Buffer.concat([Buffer.from('First available line\r\n' + 'readable log entry\r\n'.repeat(8_000) + 'Across reads '), moon.subarray(0, 2)]);
  const later = Buffer.concat([moon.subarray(2), Buffer.from('\r\n' + 'later log entry\r\n'.repeat(20_000))]);
  const final = Buffer.from(ending === 'invalid' ? 'Invalid\0data' : 'Final 🌙 checkpoint');
  let response!: ServerResponse, cancelled = false, requests = 0, sent = 0;
  const server = createServer((_request, res) => {
    response = res; requests++;
    res.on('close', () => { cancelled = !res.writableFinished; });
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/plain;charset=utf-8',
      'Content-Length': first.length + later.length + final.length, 'Cache-Control': 'no-store' });
    res.write(first); sent += first.length;
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const text = page.locator('.pptxv-native-preview--text'), status = page.locator('.wb-status');
  const lineAtTop = () => text.evaluate(root => {
    const top = root.getBoundingClientRect().top;
    return [...root.querySelectorAll<HTMLElement>('.pptxv-text-line')].find(line => line.getBoundingClientRect().bottom > top)?.dataset.textStart;
  });
  try {
    await page.goto(`./?url=${encodeURIComponent(`http://127.0.0.1:${port}/growing.log`)}&lang=en`);
    await expect(text.getByText('First available line', { exact: false })).toBeInViewport();
    await expect(status).toHaveText('Opening file…');
    await expect(page.locator('.pptxv-overlay.is-progress')).toBeVisible();
    expect(sent).toBe(first.length);
    expect(requests).toBe(1);
    if (ending === 'replace') {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement text') });
      await expect(text).toHaveText('1Replacement text');
      await expect(status).toHaveText('Preview ready');
      await expect.poll(() => cancelled).toBe(true);
    } else if (ending === 'invalid') {
      response.end(Buffer.concat([later, final]));
      await expect(status).toHaveText('Preview failed');
      await expect(text.locator('pre')).toHaveCount(0);
    } else {
      await text.evaluate(root => { root.scrollTop = 4000; });
      await expect.poll(lineAtTop).not.toBe('0');
      const reading = await lineAtTop();
      expect(reading).toBeDefined();
      const height = await text.evaluate(root => root.scrollHeight);
      await text.evaluate((root, offset) => {
        const line = root.querySelector<HTMLElement>(`.pptxv-text-line[data-text-start="${offset}"]`)!;
        const range = document.createRange(); range.selectNodeContents(line);
        const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range);
        Object.assign(window, { streamedTextSelection: { line, text: selection.toString() } });
      }, reading);
      response.write(later); sent += later.length;
      await expect.poll(() => text.evaluate(root => root.scrollHeight)).toBeGreaterThan(height);
      await expect.poll(lineAtTop).toBe(reading);
      expect(await text.evaluate(root => {
        const { line, text } = (window as any).streamedTextSelection;
        return root.contains(line) && text.trim() === 'readable log entry' && getSelection()?.toString() === text;
      })).toBe(true);
      await expect(status).toHaveText('Opening file…');
      await page.locator('.pptxv-find-controls summary').click();
      const find = page.getByRole('searchbox', { name: 'Find in document', exact: true });
      await find.fill('Final 🌙 checkpoint'); await find.press('Enter');
      await expect(page.locator('mark.is-active')).toHaveCount(0);
      expect(sent).toBe(first.length + later.length);
      response.end(final);
      await expect(status).toHaveText('Preview ready');
      await expect(page.locator('mark.is-active')).toHaveText('Final 🌙 checkpoint');
      await expect(page.locator('mark.is-active')).toBeInViewport();
      await find.fill('Across reads 🌙'); await find.press('Enter');
      await expect(page.locator('mark.is-active')).toHaveText('Across reads 🌙');
      await expect(page.locator('mark.is-active')).toBeInViewport();
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('opens a large local text file in bounded slices and displays its first lines during the second read', async ({ page }) => {
  const name = 'local-history.log';
  await page.addInitScript(name => {
    const original = Blob.prototype.slice;
    const reads: Array<{ start: number; end: number }> = [];
    Object.assign(window, { textSliceReads: reads });
    Blob.prototype.slice = function (start = 0, end = this.size, type?: string) {
      const slice = original.call(this, start, end, type);
      if (!(this instanceof File) || this.name !== name) return slice;
      const arrayBuffer = slice.arrayBuffer.bind(slice);
      slice.arrayBuffer = async () => {
        reads.push({ start, end });
        if (start === 256 * 1024) await new Promise(resolve => Object.assign(window, { releaseTextSlice: resolve }));
        return arrayBuffer();
      };
      return slice;
    };
  }, name);
  await page.goto('./?view=preview&lang=en');
  const buffer = Buffer.from('Local text begins\r\n' + 'line in large file\r\n'.repeat(30_000) + 'Local text ends');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'text/plain', buffer });
  const text = page.locator('.pptxv-native-preview--text'), status = page.locator('.wb-status');
  await expect(text.getByText('Local text begins')).toBeInViewport();
  await expect(status).toHaveText('Opening file…');
  await expect.poll(() => page.evaluate(() => (window as any).textSliceReads)).toEqual([
    { start: 0, end: 256 * 1024 }, { start: 256 * 1024, end: 512 * 1024 }
  ]);
  await page.evaluate(() => (window as any).releaseTextSlice());
  await expect(status).toHaveText('Preview ready');
  await text.evaluate(root => { root.scrollTop = root.scrollHeight; });
  await expect(text.getByText('Local text ends')).toBeInViewport();
});
