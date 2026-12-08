import { resolve } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import JSZip from 'jszip';
import { createHairBorderWorkbook, createLargeStyleWorkbook, createMergeBorderWorkbook, createSavedWorksheetViewWorkbook, createSharedBorderWorkbook, createStyledWorkbookFixture, createStyleResourceWorkbook } from '../../../packages/xlsx/test/fixtures/styled-workbook.mjs';
import { createGeneralAlignmentWorkbook } from '../../../packages/xlsx/test/fixtures/number-format-workbook.mjs';
import { createPatternFillWorkbook, patternFills } from '../../../packages/xlsx/test/fixtures/pattern-fill-workbook.mjs';
import { createPresetTableWorkbook, createStyledTableWorkbook, createWideTableWorkbook } from '../../../packages/xlsx/test/fixtures/styled-table-workbook.mjs';
import { countNearbyPixels, readViewportPixels } from './screenshot-pixels';

test('paints saved XLSX patterns and keeps their phase in clipped merges', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 780 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'patterns.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createPatternFillWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (r: number, c: number) => grid.locator(`tr[aria-rowindex="${r + 1}"] td[aria-colindex="${c + 1}"]`);
  const tile = (target: Locator, palette: number[]) => target.evaluate(async (element, palette) => {
    const css = getComputedStyle(element).backgroundImage;
    const source = /^url\(["']?(data:image\/bmp;base64,[A-Za-z0-9+/=]+)["']?\)$/.exec(css)?.[1];
    if (!source) return { css };
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, 8, 8).data;
    let mask = '';
    for (let i = 0; i < pixels.length; i += 4) {
      const value = pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2];
      mask += value === palette[0] ? '1' : value === palette[1] ? '0' : '?';
    }
    return { mask, size: [image.naturalWidth, image.naturalHeight] };
  }, palette);
  await expect(cell(1, 1)).toBeVisible();
  const masks = new Set();
  for (const [index, [pattern, density]] of patternFills.entries()) {
    const result = await tile(cell(index + 1, 1), [0xcc1010, 0xeeeecc]);
    expect(result, pattern).toMatchObject({ size: [8, 8] });
    expect(result.mask, pattern).toMatch(/^[01]{64}$/);
    expect(result.mask!.replaceAll('0', ''), pattern).toHaveLength(density);
    masks.add(result.mask);
  }
  expect(masks.size).toBe(17);
  for (const [column, density] of [[2, 16], [3, 32]]) {
    const result = await tile(cell(1, column), [0x0044aa, 0xffddfa]);
    expect(result.mask).toMatch(/^[01]{64}$/);
    expect(result.mask!.replaceAll('0', '')).toHaveLength(density);
  }

  for (const rtl of [false, true]) {
    await page.getByRole('button', { name: rtl ? 'Clipped RTL' : 'Clipped LTR', exact: true }).click();
    const merge = grid.locator('[data-merge-ref="A1"]');
    await expect(merge).toHaveCSS('background-size', '8px 8px');
    const phases = new Set();
    let lastColumn = 100, lastRow = 100;
    for (const fraction of [.19, .43, .77]) {
      await grid.evaluate((el, { rtl, fraction }) => {
        el.scrollTop = (el.scrollHeight - el.clientHeight) * fraction;
        el.scrollLeft = (rtl ? -1 : 1) * (el.scrollWidth - el.clientWidth) * fraction;
      }, { rtl, fraction });
      const phase = () => merge.evaluate((el: HTMLTableCellElement, rtl) => {
        const first = Number(el.getAttribute('aria-colindex')) - 1;
        const row = Number(el.parentElement!.getAttribute('aria-rowindex')) - 1;
        const width = parseFloat(el.style.width) / el.colSpan;
        const left = rtl ? 16_384 - (first + el.colSpan - 1) : first - 1;
        const top = (row - 1) * 75;
        const [x, y] = getComputedStyle(el).backgroundPosition.split(' ').map(parseFloat);
        return { first, row, x: x || 0, y: y || 0, expectedX: -(left * width % 8), expectedY: -(top % 8) };
      }, rtl);
      await expect.poll(async () => (await phase()).first).toBeGreaterThan(lastColumn);
      await expect.poll(async () => (await phase()).row).toBeGreaterThan(lastRow);
      const { first, row, x, y, expectedX, expectedY } = await phase();
      lastColumn = first;
      lastRow = row;
      expect(x).toBeCloseTo(expectedX);
      expect(y).toBeCloseTo(expectedY);
      phases.add(`${x},${y}`);
    }
    expect(phases.size).toBeGreaterThan(1);
    const { x, y } = await grid.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    });
    expect(await countNearbyPixels(page, x, y, [204, 16, 16], 0, true)).toBeGreaterThan(0);
    expect(await countNearbyPixels(page, x, y, [238, 238, 204], 0, true)).toBeGreaterThan(60);
  }
});

test('renders built-in XLSX table presets with the saved theme', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'preset-tables.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createPresetTableWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 3)).toHaveCSS('background-color', 'rgb(36, 104, 172)');
  await expect(cell(2, 3)).toHaveCSS('color', 'rgb(248, 252, 255)');
  await expect(cell(3, 3)).toHaveCSS('background-color', 'rgb(205, 225, 245)');
  await expect(cell(3, 4)).toHaveText('local 12');
  await expect(cell(3, 4)).toHaveCSS('background-color', 'rgb(185, 160, 221)');
  await expect(cell(4, 4)).toHaveCSS('background-color', 'rgb(232, 245, 233)');
  await expect(cell(8, 3)).toHaveCSS('border-top-style', 'double');
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(cell(2, 16_384)).toHaveCSS('background-color', 'rgb(195, 99, 36)');
  await expect(cell(3, 16_381)).toHaveCSS('background-color', 'rgb(112, 239, 255)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toBeEmpty();
  await expect(final).toHaveCSS('background-color', 'rgb(184, 247, 255)');
  await expect(final).toHaveCSS('border-top-color', 'rgb(21, 34, 56)');
  await expect(final).toHaveCSS('border-top-style', 'double');
  await expect(final).toBeInViewport();
});

test('preserves XLSX custom table styles through the final worksheet cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'styled-tables.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createStyledTableWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 2)).toHaveCSS('background-color', 'rgb(24, 67, 174)');
  await expect(cell(2, 2)).toHaveCSS('font-weight', '700');
  await expect(cell(3, 3)).toHaveText('7.0');
  await expect(cell(3, 4)).toHaveText('local 12');
  await expect(cell(3, 4)).toHaveCSS('background-color', 'rgb(185, 160, 221)');
  await expect(cell(4, 4)).toHaveCSS('background-color', 'rgb(232, 245, 233)');
  await expect(cell(6, 3)).toHaveCSS('background-color', 'rgb(255, 242, 204)');
  await expect(cell(8, 3)).toHaveText('7.0');

  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(cell(3, 16_384)).toHaveCSS('background-color', 'rgb(208, 213, 219)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toBeEmpty();
  await expect(final).toHaveCSS('background-color', 'rgb(138, 193, 204)');
  await expect(final).toHaveCSS('border-bottom-color', 'rgb(185, 28, 28)');
  await expect(final).toBeInViewport();
});

test('applies table and column differential formats to stored and sparse cells', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'table-differentials.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createWideTableWorkbook({ prefixed: true })) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 2)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(cell(2, 3)).toHaveCSS('background-color', 'rgb(254, 215, 170)');
  await expect(cell(2, 3)).toHaveCSS('border-bottom-color', 'rgb(8, 145, 178)');
  await expect(cell(3, 2)).toHaveCSS('background-color', 'rgb(204, 251, 241)');
  await expect(cell(3, 2)).toHaveCSS('border-left-color', 'rgb(180, 83, 9)');
  await expect(cell(3, 3)).toHaveText('USD 7.00');
  await expect(cell(3, 4)).toHaveText('local 12');
  await expect(cell(4, 4)).toHaveCSS('background-color', 'rgb(232, 245, 233)');
  await expect(cell(8, 3)).toHaveText('7.000');
  await expect(cell(8, 3)).toHaveCSS('background-color', 'rgb(233, 213, 255)');
  await expect(cell(8, 3)).toHaveCSS('border-bottom-color', 'rgb(162, 28, 175)');

  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(cell(2, 16_384)).toHaveText('Value & Tax');
  await expect(cell(2, 16_384).getByRole('img', { name: 'Filter applied, sorted descending' })).toBeVisible();
  await expect(cell(3, 16_384)).toHaveText('USD 4.50');
  await expect(cell(4, 16_384)).toBeEmpty();
  await expect(cell(4, 16_384)).toHaveCSS('background-color', 'rgb(219, 234, 254)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toBeInViewport();
  await expect(last).toHaveText('4.500');
  await expect(last).toHaveCSS('background-color', 'rgb(233, 213, 255)');
  await expect(last).toHaveCSS('border-bottom-color', 'rgb(162, 28, 175)');
});

test('applies XLSX General alignment to typed values and calculated results', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'general-alignment.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createGeneralAlignmentWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const paintedInset = (target: Locator) => target.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const cell = element.closest('td')!.getBoundingClientRect();
    const text = range.getBoundingClientRect();
    return { right: cell.right - text.right, bottom: cell.bottom - text.bottom };
  });
  for (const rtl of [false, true]) {
    await page.getByRole('button', { name: rtl ? 'General RTL' : 'General LTR', exact: true }).click();
    await expect(grid).toHaveCSS('direction', rtl ? 'rtl' : 'ltr');
    for (const [index, [text, horizontal, vertical]] of [
      ['123.5', 'right', 'bottom'], ['12.50%', 'right', 'bottom'], ['00123', 'left', 'bottom'],
      ['TRUE', 'center', 'bottom'], ['#DIV/0!', 'center', 'bottom'], ['2/29/24', 'right', 'bottom'],
      ['124.5', 'right', 'bottom'], ['12', 'left', 'top'], ['Manual', 'right', 'middle'], ['00123', 'left', 'bottom']
    ].entries()) {
      const cell = at(1, index + 1);
      await expect(cell).toHaveText(text);
      await expect(cell).toHaveCSS('text-align', horizontal);
      await expect(cell).toHaveCSS('vertical-align', vertical);
    }
    const inset = await paintedInset(at(1, 1).locator('.xlsxv-fixed-clip > div'));
    expect(inset.right).toBeLessThan(12);
    expect(inset.bottom).toBeLessThan(10);
    const merge = grid.locator('[data-merge-ref="B2"]');
    await expect(merge).toHaveText('123.625');
    const mergedInset = await paintedInset(merge.locator('.xlsxv-merged-content'));
    expect(mergedInset.right).toBeLessThan(12);
    expect(mergedInset.bottom).toBeLessThan(10);
    await grid.evaluate((element, reverse) => {
      element.scrollTop = element.scrollHeight;
      element.scrollLeft = reverse ? -element.scrollWidth : element.scrollWidth;
    }, rtl);
    const last = at(1048576, 16384);
    await expect(last).toHaveText('249');
    await expect(last).toHaveCSS('text-align', 'right');
    await expect(last).toBeInViewport();
  }
});

test('preserves late XLSX cell styles and differential styles at the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'large-styles.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createLargeStyleWorkbook({ prefixed: true })) });
  const grid = page.locator('.xlsxv-grid');
  const first = grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]');
  await expect(first).toHaveText('7.000');
  await expect(first).toHaveCSS('font-weight', '700');
  await expect(first).toHaveCSS('background-color', 'rgb(34, 102, 187)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
  await expect(last).toHaveText('42.0');
  await expect(last).toHaveCSS('font-weight', '700');
  await expect(last).toHaveCSS('background-color', 'rgb(193, 241, 191)');
  await expect(last).toBeInViewport();
});

test('preserves inherited XLSX font, fill and borders from large style tables', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'style-resources.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createStyleResourceWorkbook(true)) });
  const grid = page.locator('.xlsxv-grid');
  await expect(grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]')).toHaveText('Tail 7.000');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
  await expect(last).toHaveText('Tail 42.000');
  await expect(last).toHaveCSS('color', 'rgb(23, 46, 72)');
  await expect(last).toHaveCSS('font-weight', '700');
  await expect(last).toHaveCSS('background-color', 'rgb(54, 120, 178)');
  await expect(last).toHaveCSS('border-left-color', 'rgb(23, 46, 72)');
  await expect(last).toBeInViewport();
});

test('suppresses gridlines along filled XLSX cell and merge edges', async ({ page }) => {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Fills" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="FF4F9CD6"/>'
    + '</patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill></fills>'
    + '<borders><border/><border><bottom style="medium"><color rgb="FFCF1A1A"/></bottom></border></borders>'
    + '<cellXfs><xf/><xf fillId="1"/><xf fillId="2"/><xf fillId="1" borderId="1"/><xf borderId="1"/></cellXfs>'
    + '<dxfs><dxf><fill><patternFill><bgColor rgb="FFFDE68A"/></patternFill></fill></dxf>'
    + '<dxf><fill><patternFill patternType="none"/></fill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="12" defaultRowHeight="20"/>'
    + '<sheetData><row r="2"><c r="B2" s="1"/><c r="E2" s="2"/><c r="H2" s="1"/></row>'
    + '<row r="4"><c r="B4" s="3"/><c r="D4"><v>5</v></c><c r="F4" s="1"><v>1</v></c></row>'
    + '<row r="6"><c r="I6" s="4"/></row><row r="7"><c r="H7" s="1"/></row>'
    + '<row r="1048576"><c r="XFD1048576" s="1"><v>7</v></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="H2:J3"/><mergeCell ref="H5:J6"/></mergeCells>'
    + '<conditionalFormatting sqref="D4"><cfRule type="expression" priority="1" dxfId="0"><formula>TRUE</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="F4"><cfRule type="expression" priority="1" dxfId="1"><formula>TRUE</formula></cfRule></conditionalFormatting>'
    + '</worksheet>');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 770 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'fill-gridlines.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const gray: [number, number, number] = [216, 222, 232];
  const pixels = async (target: Locator, x: number, y: number, color = gray) => {
    const box = await target.boundingBox();
    expect(box).not.toBeNull();
    return countNearbyPixels(page, box!.x + x * box!.width, box!.y + y * box!.height, color, 4, true);
  };
  await expect(cell(2, 2)).toHaveCSS('background-color', 'rgb(79, 156, 214)');
  expect(await pixels(cell(2, 4), .5, 1)).toBeGreaterThan(5);
  for (const target of [cell(2, 2), cell(2, 5), cell(4, 4), grid.locator('[data-merge-ref="H2"]')]) {
    for (const [x, y] of [[0, .25], [1, .25], [.5, 0], [.5, 1]]) {
      const ref = await target.evaluate(node => [node.parentElement!.getAttribute('aria-rowindex'), node.getAttribute('aria-colindex')]);
      expect(await pixels(target, x, y), `Gridline at ${ref} near ${x},${y}`).toBe(0);
    }
  }
  expect(await pixels(cell(4, 2), .5, 1, [207, 26, 26])).toBeGreaterThan(5);
  expect(await pixels(cell(4, 6), .5, 1)).toBeGreaterThan(5);
  const merge = grid.locator('[data-merge-ref="H5"]');
  expect(await pixels(merge, 1 / 6, 1)).toBe(0);
  expect(await pixels(merge, .5, 1, [207, 26, 26])).toBeGreaterThan(5);
  expect(await pixels(merge, 5 / 6, 1)).toBeGreaterThan(5);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1048576, 16384);
  await expect(last).toHaveText('7');
  await expect(last).toBeInViewport();
  expect(await pixels(last, .5, 0)).toBe(0);
  expect(await pixels(last, 0, .5)).toBe(0);
});

test('honors saved XLSX tab colors, zero and heading visibility in frozen worksheets', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 770 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'sheet-views.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createSavedWorksheetViewWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const tabs = page.locator('.xlsxv-sheet-tabs');
  const tab = (name: string) => tabs.getByRole('button', { name, exact: true });
  const cell = (r: number, c: number) => grid.locator(`tr[aria-rowindex="${r}"] td[aria-colindex="${c}"]`);
  await expect(grid.locator('.xlsxv-col-header').first()).toHaveText('A');
  await expect(tab('Visible')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(tab('Hidden')).toHaveCSS('background-color', 'rgb(40, 90, 171)');
  await expect(tab('Hidden')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(tab('Hidden RTL')).toHaveCSS('background-color', 'rgb(51, 255, 51)');
  await expect(tab('Formulas')).toHaveCSS('background-color', 'rgb(245, 203, 92)');
  await expect(tab('Formulas')).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(cell(2, 2)).toHaveText('0');
  await expect(cell(2, 9)).toHaveText('zero');
  for (const name of ['Hidden', 'Hidden RTL']) {
    await tab(name).click();
    await expect(tab(name)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(tab(name)).toHaveCSS('border-bottom-color', name === 'Hidden' ? 'rgb(40, 90, 171)' : 'rgb(51, 255, 51)');
    await expect(grid.locator('.xlsxv-row-header, .xlsxv-col-header, .xlsxv-corner')).toHaveCount(0);
    await expect(grid.locator('table')).toHaveAttribute('aria-rowcount', '1048576');
    await expect(grid.locator('table')).toHaveAttribute('aria-colcount', '16384');
    const zero = cell(1, 1);
    await expect(zero).toBeEmpty();
    await expect(zero).toHaveCSS('background-color', 'rgb(187, 238, 221)');
    for (const [column, text] of [[2, '0'], [3, 'FALSE'], [4, '#DIV/0!'], [5, '0']] as const) {
      await expect(cell(1, column)).toHaveText(text);
    }
    for (let column = 6; column <= 9; column++) await expect(cell(1, column)).toBeEmpty();
    await expect(grid.locator('[data-merge-ref="D2"]')).toHaveText('');
    const rtl = name.endsWith('RTL');
    const freezeIsAtEdge = () => zero.evaluate((element, rtl) => {
      const grid = element.closest('.xlsxv-grid')!;
      const cell = element.getBoundingClientRect(), bounds = grid.getBoundingClientRect();
      const left = bounds.left + grid.clientLeft;
      return Math.abs((rtl ? cell.right : cell.left) - left - (rtl ? grid.clientWidth : 0)) < 2
        && Math.abs(cell.top - bounds.top - grid.clientTop) < 2;
    }, rtl);
    await expect.poll(freezeIsAtEdge).toBe(true);
    await grid.getByRole('link', { name: 'Jump' }).click();
    await expect(cell(1048576, 16384)).toHaveText('1');
    await expect(cell(1048576, 16384)).toBeFocused();
    await expect(cell(1048576, 16384)).toBeInViewport();
    await expect(cell(1048576, 16383)).toBeEmpty();
    await expect.poll(freezeIsAtEdge).toBe(true);
  }
  await tab('Formulas').click();
  await expect(tab('Hidden')).toHaveCSS('background-color', 'rgb(40, 90, 171)');
  await expect(cell(1, 7)).toHaveText('=A1');
  await expect(cell(1, 1)).toBeEmpty();
});

test('honors saved XLSX gridline colors and visibility while retaining authored borders', async ({ page }) => {
  const zip = await JSZip.loadAsync(await createMergeBorderWorkbook());
  const workbookPath = 'xl/workbook.xml', relationshipsPath = 'xl/_rels/workbook.xml.rels';
  const workbook = await zip.file(workbookPath)!.async('string');
  zip.file(workbookPath, workbook.replace('</sheets>', '<sheet name="Hidden" sheetId="2" r:id="hidden"/>'
    + '<sheet name="Hidden RTL" sheetId="3" r:id="rtl"/><sheet name="Custom color" sheetId="4" r:id="color"/></sheets>'));
  const rels = await zip.file(relationshipsPath)!.async('string');
  zip.file(relationshipsPath, rels.replace('</Relationships>', '<Relationship Id="hidden" Target="worksheets/hidden.xml"/>'
    + '<Relationship Id="rtl" Target="worksheets/rtl.xml"/>'
    + '<Relationship Id="color" Target="worksheets/color.xml"/></Relationships>'));
  const stylesPath = 'xl/styles.xml';
  const styles = await zip.file(stylesPath)!.async('string');
  zip.file(stylesPath, styles.replace('</styleSheet>', '<colors><indexedColors><rgbColor rgb="FF000000"/>'
    + '<rgbColor rgb="FFFFFFFF"/><rgbColor rgb="FFBD73E5"/></indexedColors></colors></styleSheet>'));
  const path = 'xl/worksheets/sheet.xml';
  const sheet = (await zip.file(path)!.async('string'))
    .replace('</row><row r="3">', '</row><row r="2"><c r="J2" s="5"/></row><row r="3">')
    .replace('<mergeCells>', '<mergeCells><mergeCell ref="I1:K2"/>');
  zip.file(path, sheet);
  zip.file('xl/worksheets/hidden.xml', sheet.replace('<worksheet>', '<worksheet><sheetViews><sheetView showGridLines="0"/></sheetViews>'));
  zip.file('xl/worksheets/rtl.xml', sheet.replace('<worksheet>', '<worksheet><sheetViews>'
    + '<sheetView showGridLines="false" defaultGridColor="0" colorId="2" rightToLeft="1"><pane xSplit="1" ySplit="1" state="frozen"/>'
    + '</sheetView></sheetViews>'));
  zip.file('xl/worksheets/color.xml', sheet.replace('<worksheet>', '<worksheet><sheetViews>'
    + '<sheetView defaultGridColor="0" colorId="2" rightToLeft="1"/></sheetViews>'));
  await page.setViewportSize({ width: 1440, height: 770 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'gridlines.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  const grid = page.locator('.xlsxv-grid');
  const plain = grid.locator('tr[aria-rowindex="5"] td[aria-colindex="8"]');
  const merge = grid.locator('[data-merge-ref="I1"]');
  const gridlinePixels = async (color: [number, number, number] = [216, 222, 232]) => {
    const box = await plain.boundingBox();
    return box ? countNearbyPixels(page, box.x + box.width / 2, box.y + box.height - 1, color, 4, true) : 0;
  };
  const custom: [number, number, number] = [189, 115, 229];
  await expect.poll(() => gridlinePixels()).toBeGreaterThan(5);
  await expect(merge.locator('.xlsxv-merge-border-segment[style*="rgb(216, 222, 232)"]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Custom color', exact: true }).click();
  await expect.poll(() => gridlinePixels(custom)).toBeGreaterThan(5);
  await expect(merge.locator('.xlsxv-merge-border-segment[style*="rgb(189, 115, 229)"]')).toHaveCount(2);
  await expect(merge.locator('.xlsxv-merge-border-segment[style*="rgb(207, 26, 26)"]')).toBeInViewport();
  for (const name of ['Hidden', 'Hidden RTL']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(grid.locator('table')).toHaveClass(/xlsxv-no-gridlines/);
    await expect(plain).toBeInViewport();
    expect(await gridlinePixels()).toBe(0);
    expect(await gridlinePixels(custom)).toBe(0);
    const red = merge.locator('.xlsxv-merge-border-segment[style*="rgb(207, 26, 26)"]');
    await expect(red).toBeInViewport();
    await expect(merge.locator('.xlsxv-merge-border-segment[style*="rgb(216, 222, 232)"]')).toHaveCount(0);
    await expect(grid.locator('[data-merge-ref="E1"]:not([aria-hidden])')).toHaveCSS('border-right-color', 'rgb(129, 57, 187)');
    const rtl = name.endsWith('RTL');
    await grid.evaluate((element, rtl) => {
      element.scrollTop = element.scrollHeight;
      element.scrollLeft = rtl ? -element.scrollWidth : element.scrollWidth;
    }, rtl);
    await expect(grid.locator('[data-merge-ref="XFB1048575"]')).toBeInViewport();
    expect(await grid.locator('tbody tr[aria-rowindex]').count()).toBeLessThanOrEqual(rtl ? 101 : 100);
  }
});

test('paints stored XLSX merge perimeter segments across both virtual axes', async ({ page }) => {
  await page.setViewportSize({ width: 1260, height: 850 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'merge-borders.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createMergeBorderWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const merge = (ref: string) => grid.locator(`[data-merge-ref="${ref}"]`);
  const segment = (side: string, color: string) => merge('A5').locator(`.xlsxv-merge-border-segment[style*="border-${side}:"][style*="${color}"]`);
  const column = (name: string) => grid.locator('.xlsxv-col-header').getByText(name, { exact: true });
  const width = async (letter: string) => (await column(letter).boundingBox())!.width;
  const blue = 'rgb(24, 71, 199)', green = 'rgb(18, 126, 34)', red = 'rgb(207, 26, 26)';
  await expect(merge('A1')).toHaveText('Uniform');
  await expect(merge('A1')).toHaveCSS('border-right-color', green);
  await expect(merge('A1')).toHaveCSS('border-bottom-style', 'double');
  await expect(merge('E1')).toHaveCSS('border-right-color', 'rgb(129, 57, 187)');
  await expect(merge('E1')).toHaveCSS('border-bottom-width', '0px');
  const topBlue = segment('top', blue).first();
  await expect(topBlue).toBeVisible();
  const bounds = (await topBlue.boundingBox())!;
  expect(Math.abs(bounds.width - (await width('B') + await width('C')))).toBeLessThan(2);
  await expect.poll(async () => {
    const edge = await topBlue.boundingBox();
    return edge ? countNearbyPixels(page, edge.x + edge.width / 2, edge.y + 1, [24, 71, 199]) : 0;
  }).toBeGreaterThan(10);
  await expect(segment('top', 'rgb(231, 139, 18)')).toHaveCount(0);
  const columnWidth = await width('A');
  const seek = (row: number, left: number) => grid.evaluate((element, { row, left }) => {
    const headerHeight = element.querySelector('thead')!.getBoundingClientRect().height;
    const ratio = Math.max(1, (1048576 * 30 - element.clientHeight + headerHeight) / (element.scrollHeight - element.clientHeight));
    element.scrollTop = (row - 1) * 30 / ratio;
    element.scrollLeft = left;
  }, { row, left });

  await seek(1, columnWidth * 41);
  await expect(merge('A5')).not.toHaveAttribute('aria-colindex', '2');
  await expect(segment('top', blue)).toHaveCount(1);
  await expect(merge('A5')).toHaveCSS('border-left-width', '0px');
  await seek(98, columnWidth * 43);
  await expect(segment('top', blue)).toHaveCount(0);
  await expect(segment('right', red)).toHaveCount(1);
  await expect(segment('right', green)).toHaveCount(2);
  await seek(190, columnWidth * 36);
  await expect(segment('bottom', red)).toHaveCount(1);
  await expect(segment('bottom', blue).first()).toHaveCSS('border-bottom-style', 'double');

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(merge('XFB1048575')).toHaveText('Tail');
  await expect(merge('XFB1048575')).toHaveCSS('border-bottom-style', 'double');
  await expect(merge('XFB1048575')).toHaveCSS('border-right-color', green);
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('paints dash-dot borders in ordinary and clipped XLSX cells', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1260, height: 850 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'patterned-borders.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createMergeBorderWorkbook({ patterned: true })) });
  const grid = page.locator('.xlsxv-grid');
  const merge = (ref: string) => grid.locator(`[data-merge-ref="${ref}"]`);
  const strokes = (target: Locator, edge: string) => target.locator(`.xlsxv-border-pattern:not([hidden])[style*="${edge}: 0px"]`);
  const patternRuns = async (target: Locator, rgb: number[], vertical = false) => {
    const png = (await target.screenshot({ scale: 'css' })).toString('base64');
    return page.evaluate(async ({ png, rgb, vertical }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), byte => byte.charCodeAt(0))], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const lengths: number[] = [];
      let run = 0;
      const along = vertical ? canvas.height : canvas.width, across = vertical ? canvas.width : canvas.height;
      for (let index = 0; index < along; index++) {
        const colored = Array.from({ length: across }, (_, step) => (vertical ? index * canvas.width + step : step * canvas.width + index) * 4)
          .some(offset => rgb.every((channel, component) => Math.abs(data[offset + component] - channel) < 30));
        if (colored) run++;
        else if (run) { lengths.push(run); run = 0; }
      }
      return lengths.slice(1);
    }, { png, rgb, vertical });
  };
  const repeats = (runs: number[], dots: number) => runs.some((length, index) => length >= 8
    && runs[index + dots + 1] >= 8 && runs.slice(index + 1, index + dots + 1).every(dot => dot >= 2 && dot <= 4));
  const ordinary = grid.locator('tr[aria-rowindex="5"] td[aria-colindex="7"]');
  await expect(ordinary).toHaveText('Pattern');
  expect(repeats(await patternRuns(strokes(ordinary, 'top'), [207, 26, 26]), 1)).toBe(true);
  const bottom = strokes(merge('A1'), 'bottom');
  expect(repeats(await patternRuns(bottom, [24, 71, 199]), 2)).toBe(true);
  const slant = strokes(grid.locator('tr[aria-rowindex="5"] td[aria-colindex="6"]'), 'top');
  await expect(slant).toHaveCSS('height', '2px');
  await expect(slant).toHaveCSS('background-image', /45deg/);
  const conditional = strokes(merge('E1'), 'right');
  await expect(conditional).toHaveCSS('width', '2px');
  expect(repeats(await patternRuns(conditional, [129, 57, 187], true), 1)).toBe(true);

  const width = (letter: string) => grid.getByText(letter, { exact: true }).evaluate(header => parseFloat((header as HTMLElement).style.width));
  const [widthA, widthB] = await Promise.all([width('A'), width('B')]);
  await grid.evaluate((element, left) => { element.scrollLeft = left; }, widthA * 41);
  await expect(merge('A5')).not.toHaveAttribute('aria-colindex', '2');
  await expect(merge('A5')).toHaveCSS('border-left-width', '0px');
  const clipped = strokes(merge('A5'), 'top');
  const firstColumn = Number(await merge('A5').getAttribute('aria-colindex')) - 1;
  const sourceOffset = (firstColumn - 3) * widthA + widthB;
  const gradient = await clipped.first().evaluate(stroke => getComputedStyle(stroke).backgroundImage);
  const start = /rgb\(207, 26, 26\) (-?[\d.]+)px/.exec(gradient);
  expect(Number(start?.[1])).toBeCloseTo(-(sourceOffset % 18), 3);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(merge('XFB1048575')).toHaveText('Tail');
  await expect(strokes(merge('XFB1048575'), 'bottom')).toHaveCSS('background-image', /repeating-linear-gradient/);
});

test('keeps XLSX dash and dot patterns on clipped and conditional merge borders', async ({ page }) => {
  await page.setViewportSize({ width: 1260, height: 850 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'dash-borders.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createMergeBorderWorkbook({ patterned: 'standard' })) });
  const grid = page.locator('.xlsxv-grid');
  const merge = (ref: string) => grid.locator(`[data-merge-ref="${ref}"]`);
  const stroke = (cell: Locator, side: string) => cell.locator(`.xlsxv-border-pattern:not([hidden])[style*="${side}: 0px"]`);
  const ordinary = grid.locator('tr[aria-rowindex="5"] td[aria-colindex="7"]');
  await expect(stroke(ordinary, 'top')).toHaveCSS('background-image', /0px.* 3px.* 3px.* 4px/);
  await expect(stroke(merge('A1'), 'bottom')).toHaveCSS('background-image', /0px.* 2px.* 2px.* 4px/);
  await expect(stroke(merge('E1'), 'right')).toHaveCSS('background-image', /0px.* 9px.* 9px.* 12px/);
  await expect(stroke(merge('E1'), 'right')).toHaveCSS('width', '2px');

  const width = (name: string) => grid.getByText(name, { exact: true }).evaluate(header => parseFloat((header as HTMLElement).style.width));
  const [widthA, widthB] = await Promise.all([width('A'), width('B')]);
  await grid.evaluate((element, left) => { element.scrollLeft = left; }, widthA * 41);
  await expect(merge('A5')).not.toHaveAttribute('aria-colindex', '2');
  const column = Number(await merge('A5').getAttribute('aria-colindex')) - 1;
  const sourceOffset = (column - 3) * widthA + widthB;
  const gradient = await stroke(merge('A5'), 'top').first().evaluate(stroke => getComputedStyle(stroke).backgroundImage);
  const start = /rgb\(207, 26, 26\) (-?[\d.]+)px/.exec(gradient);
  expect(Number(start?.[1])).toBeCloseTo(-(sourceOffset % 4), 3);
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(stroke(merge('A5'), 'top').first()).toHaveCSS('border-top-style', 'dashed');
  await page.emulateMedia({ forcedColors: 'none' });

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(merge('XFB1048575')).toHaveText('Tail');
  await expect(stroke(merge('XFB1048575'), 'bottom')).toHaveCSS('background-image', /0px.* 2px.* 2px.* 4px/);
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(merge('XFB1048575')).toHaveCSS('border-bottom-style', 'dotted');
});

for (const rtl of [false, true]) test(`draws one XLSX patterned stroke at shared edges (RTL=${rtl})`, async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 720 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'shared-borders.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createSharedBorderWorkbook({ rtl, frozen: rtl })) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (r: number, c: number) => grid.locator(`tr[aria-rowindex="${r + 1}"] td[aria-colindex="${c + 1}"]`);
  const strokes = (target: Locator) => target.locator('.xlsxv-border-pattern:not([hidden])');
  const verticalStroke = (target: Locator) => strokes(target).and(page.locator('.xlsxv-border-vertical'));
  const end = rtl ? 'left' : 'right';
  const centered = async (stroke: Locator, side: 'left' | 'right' | 'bottom', color: [number, number, number]) => {
    const bounds = await stroke.evaluate(node => {
      const stroke = node.getBoundingClientRect(), cell = node.parentElement!.getBoundingClientRect();
      return { x: stroke.x, y: stroke.y, width: stroke.width, height: stroke.height,
        left: cell.left, right: cell.right, bottom: cell.bottom };
    });
    const horizontal = side === 'bottom', axis = bounds[side];
    const center = horizontal ? bounds.y + bounds.height / 2 : bounds.x + bounds.width / 2;
    expect(Math.abs(center - axis)).toBeLessThan(0.75);
    for (const offset of [-5, 4]) {
      const x = horizontal ? bounds.x + bounds.width / 2 : axis + offset;
      const y = horizontal ? axis + offset : bounds.y + bounds.height / 2;
      expect(await countNearbyPixels(page, x, y, color, 0, true)).toBeGreaterThan(0);
    }
  };
  await expect(strokes(cell(1, 1))).toHaveCount(2);
  await expect(strokes(cell(1, 2))).toHaveCount(0);
  await expect(strokes(cell(1, 5))).toHaveCount(0);
  await expect(strokes(cell(3, 1))).toHaveCount(0);
  await expect(strokes(cell(3, 4))).toHaveCount(1);
  await expect(strokes(cell(3, 4))).toHaveCSS('background-image', /118, 30, 156/);
  await expect(cell(3, 2)).toHaveCSS(`border-${end}-color`, 'rgba(0, 0, 0, 0)');
  await expect(cell(1, 1)).toHaveCSS('overflow', 'hidden');
  const vertical = verticalStroke(cell(1, 1));
  const horizontal = strokes(cell(1, 1)).and(page.locator('.xlsxv-border-horizontal'));
  await centered(vertical, end, [204, 34, 34]);
  await centered(horizontal, 'bottom', [204, 34, 34]);
  const boundary = (await vertical.boundingBox())!;
  expect(await countNearbyPixels(page, boundary.x + 1, boundary.y + 4, [204, 34, 34])).toBeGreaterThan(4);
  expect(await countNearbyPixels(page, boundary.x + 1, boundary.y + 4, [34, 68, 204])).toBe(0);

  const merge = grid.locator('[data-merge-ref="A4"]');
  const pieces = strokes(merge);
  await expect(pieces).toHaveCount(2);
  await expect(cell(6, 2)).toHaveCSS('border-top-color', 'rgb(25, 115, 49)');
  await expect(strokes(cell(6, 4))).toHaveCount(0);
  const width = await grid.getByText('A', { exact: true }).evaluate(header => parseFloat(header.style.width));
  const gradient = await pieces.last().evaluate(stroke => getComputedStyle(stroke).backgroundImage);
  expect(Number(/rgb\(118, 30, 156\) (-?[\d.]+)px/.exec(gradient)?.[1])).toBeCloseTo(-(2 * width % 24), 3);
  await centered(pieces.last(), 'bottom', [118, 30, 156]);

  if (rtl) {
    await grid.evaluate(async element => {
      element.scrollTop = 300;
      element.scrollLeft = -170;
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await centered(vertical, end, [204, 34, 34]);
    await centered(horizontal, 'bottom', [204, 34, 34]);
  }

  await grid.evaluate((element, rtl) => {
    element.scrollTop = element.scrollHeight;
    element.scrollLeft = rtl ? -element.scrollWidth : element.scrollWidth;
  }, rtl);
  await expect(cell(1048576, 16384)).toBeInViewport();
  await expect(strokes(cell(1048576, 16384))).toHaveCount(0);
  await expect(strokes(cell(1048576, 16383))).toHaveCount(2);
  await centered(verticalStroke(cell(1048576, 16383)), end, [204, 34, 34]);
});

for (const rtl of [false, true]) test(`aligns the endpoints of XLSX dash-dot borders (RTL=${rtl})`, async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 720 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'dash-dot-corners.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createHairBorderWorkbook(rtl, 'dashDot')) });
  const cell = page.locator('.xlsxv-grid tr[aria-rowindex="2"] td[aria-colindex="2"]');
  const stroke = (side: string) => cell.locator(`.xlsxv-border-pattern:not([hidden])[style*="${side}: 0px"]`);
  await expect(stroke('top')).toBeVisible();
  const boxes = await Promise.all(['top', 'right', 'bottom', 'left'].map(side => stroke(side).boundingBox()));
  const [top, right, bottom, left] = boxes.map(box => box!);
  expect(Math.abs(top.x - left.x)).toBeLessThan(.05);
  expect(Math.abs(bottom.x + bottom.width - right.x - right.width)).toBeLessThan(.05);
  expect(Math.abs(right.y - top.y)).toBeLessThan(.05);
  expect(Math.abs(left.y + left.height - bottom.y - bottom.height)).toBeLessThan(.05);
  const corner = { x: rtl ? top.x + top.width - 1 : top.x, y: top.y };
  const pixels = await readViewportPixels(page, [corner, { x: corner.x + (rtl ? -1 : 1), y: corner.y },
    { x: corner.x, y: corner.y + 1 }]);
  for (const rgb of pixels) expect(Math.max(...rgb)).toBeLessThan(180);
});

for (const rtl of [false, true]) test(`keeps the one-pixel XLSX hairline cadence through intersections (RTL=${rtl})`, async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 720 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'hairline.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createHairBorderWorkbook(rtl)) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const shown = (target: Locator) => target.locator('.xlsxv-border-pattern:not([hidden])');
  await expect(shown(cell(2, 2))).toHaveCount(2);
  await expect(shown(cell(4, 2)).and(page.locator('.xlsxv-border-horizontal'))).toHaveCount(0);
  await expect(shown(cell(5, 2))).toHaveCSS('background-image', /rgb\(34, 68, 204\) 0px.* 2px.* 2px.* 4px/);
  const joins = await Promise.all([[1, 1], [1, 2], [4, 3]].map(([row, column]) => cell(row, column).evaluate((node, rtl) => {
    const box = node.getBoundingClientRect();
    return { x: Math.floor(rtl ? box.left : box.right), y: Math.floor(box.bottom), width: box.width };
  }, rtl)));
  expect(joins.map(join => join.width)).toEqual([69, 69, 70]);
  const png = (await page.screenshot({ scale: 'css' })).toString('base64');
  const masks = await page.evaluate(async ({ png, joins }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), byte => byte.charCodeAt(0))], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 17;
    const ctx = canvas.getContext('2d')!;
    const masks = joins.map(({ x, y }) => {
      ctx.drawImage(bitmap, 8 - x, 8 - y);
      const data = ctx.getImageData(0, 0, 17, 17).data;
      return [Array.from({ length: 17 }, (_, i) => data[4 * (8 * 17 + i)] < 32 ? '1' : '0').join(''),
        Array.from({ length: 17 }, (_, i) => data[4 * (i * 17 + 8)] < 32 ? '1' : '0').join('')];
    });
    bitmap.close();
    return masks;
  }, { png, joins });
  expect(masks).toEqual([
    ['01010101010101010', '01010101010101010'],
    ['10101010101010101', '10101010101010101'],
    [rtl ? '00000000101010101' : '10101010100000000', '10101010100000000']
  ]);
});

test('preserves XLSX source styles, wrapped rows and merged alignment while windowing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'styled.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createStyledWorkbookFixture())
  });
  const grid = page.locator('.xlsxv-grid'), table = grid.locator('table');
  const cell = (row: number, col: number) => table.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const first = cell(1, 1);
  await expect(first).toHaveText(/Six short words/);
  await expect(first).toHaveCSS('font-style', 'italic');
  await expect(first).toHaveCSS('font-size', '16px');
  await expect(first).toHaveCSS('text-align', 'center');
  await expect(first).toHaveCSS('border-top-color', 'rgb(185, 28, 28)');
  await expect(first).toHaveCSS('border-bottom-style', 'double');
  await expect(first).toHaveCSS('color', 'rgb(25, 51, 77)');
  await expect(first).toHaveCSS('white-space', 'pre-wrap');
  await expect(cell(1, 2)).toHaveText('');
  await expect(cell(1, 2)).toHaveCSS('background-color', 'rgb(140, 178, 217)');
  await expect(cell(1, 3)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(cell(1, 4)).toHaveCSS('background-image', /data:image\/bmp;base64,/);
  await expect(cell(2, 3)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(cell(2, 2)).toHaveCSS('background-color', 'rgb(140, 178, 217)');
  await expect.poll(() => first.evaluate(cell => cell.parentElement!.offsetHeight)).toBeGreaterThan(80);
  const firstHeight = await first.evaluate(cell => cell.parentElement!.offsetHeight);

  await grid.evaluate(grid => { grid.scrollTop = 26 * 120 + 250; grid.scrollLeft = 1100; });
  const blankMerge = table.locator('[data-merge-ref="B90"]');
  await expect(blankMerge).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(blankMerge).toHaveCSS('border-left-width', '0px');
  await expect(blankMerge).toHaveCSS('border-top-width', '0px');

  await grid.evaluate(grid => { grid.scrollTop = 26 * 1080 + 250; grid.scrollLeft = grid.scrollWidth / 2; });
  const merge = table.locator('[data-merge-ref="A500"]');
  const mergedContent = merge.locator('.xlsxv-merged-content');
  await expect(mergedContent).toHaveText('Centered merged text');
  await expect(mergedContent).toHaveCSS('justify-content', 'center');
  await expect(merge).toHaveCSS('background-repeat', 'no-repeat');
  await expect(merge).toHaveCSS('background-position-x', /^-/);
  const centerError = await mergedContent.evaluate(content => {
    const range = document.createRange();
    range.selectNodeContents(content);
    const text = range.getBoundingClientRect(), bounds = content.getBoundingClientRect();
    return Math.abs(text.top + text.height / 2 - bounds.top - bounds.height / 2);
  });
  expect(centerError).toBeLessThan(2);

  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(2000, 64)).toHaveText('15');
  await expect(cell(2000, 64)).toHaveCSS('background-color', 'rgb(140, 178, 217)');
  await expect(cell(2000, 64)).toBeInViewport();
  expect(await table.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2600);

  await grid.evaluate(grid => { grid.scrollTop = grid.scrollLeft = 0; });
  await expect(first).toBeInViewport();
  await expect.poll(() => first.evaluate(cell => cell.parentElement!.offsetHeight)).toBe(firstHeight);
  expect(errors).toEqual([]);
});

test('remeasures wrapped rows after a font change while preserving the reading row', async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/xlsx/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const measureText = CanvasRenderingContext2D.prototype.measureText;
    const metrics = { digitWidth: 7 };
    CanvasRenderingContext2D.prototype.measureText = function (text: string) {
      return /^\d$/.test(text) && this.font.includes('Arial')
        ? { width: metrics.digitWidth } as TextMetrics : measureText.call(this, text);
    };
    const { createXlsxPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.replaceChildren(host);
    const session = createXlsxPreviewDriver().createSession(host), source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, extension: 'xlsx', name: 'styled.xlsx' } });
    Object.assign(window, { remeasureStyledSheet: () => {
      metrics.digitWidth = 14;
      session.refreshFonts({ references: [...session.getFontReferences()], loaded: [], warnings: [], relayout: true });
    } });
  }, { moduleUrl, bytes: [...await createStyledWorkbookFixture()] });
  const grid = page.locator('.xlsxv-grid'), first = grid.locator('tr[aria-rowindex="2"]');
  let height = 0;
  await expect.poll(async () => height = await first.evaluate(row => row.offsetHeight)).toBeGreaterThan(80);
  await grid.evaluate(grid => {
    const row = grid.querySelector('tr[aria-rowindex="4"]')!;
    grid.scrollTop += row.getBoundingClientRect().top - grid.getBoundingClientRect().top + 4;
  });
  const readingRow = () => grid.evaluate(grid => {
    const top = grid.getBoundingClientRect().top + grid.clientTop;
    return [...grid.querySelectorAll('tbody tr[aria-rowindex]')]
      .find(row => row.getBoundingClientRect().bottom > top)?.getAttribute('aria-rowindex');
  });
  await expect.poll(readingRow).toBe('4');
  await page.evaluate(() => (window as any).remeasureStyledSheet());
  await expect.poll(() => first.evaluate(row => row.offsetHeight)).toBeLessThan(height - 40);
  await expect.poll(readingRow).toBe('4');
});
