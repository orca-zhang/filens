import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { buildAreaCombinationFixture, buildAreaLabelsFixture, buildBubbleChartFixture, buildCachedChartFixture, buildChartAnimationDataFixture, buildChartAxisTitleFixture,
  buildChartErrorBarsFixture, buildChartFontFixture, buildChartLabelLayoutFixture, buildChartPointLabelsFixture, buildCircularChartLabelsFixture, buildCombinedChartFixture,
  buildDateChartFixture, buildDensePieLabelsFixture,
  buildLogScatterFixture, buildManualChartTitleFixture,
  buildMixedChartLabelFixture, buildRadarChartFixture, buildScatterChartFixture, buildStackedLineChartFixture, buildStockChartFixture,
  buildVerticalChartTitleFixture, buildXYChartLabelsFixture
} from '../../../packages/pptx/test/fixtures/cached-charts';
import { buildCustomGeometryTextRectangleFixture, buildGuidedCustomPathFixture } from '../../../packages/pptx/test/fixtures/custom-geometry';
import { buildDirectionalTableFixture } from '../../../packages/pptx/test/fixtures/directional-table';
import { rewriteTableStyle } from '../../../packages/pptx/test/fixtures/table-styles';
import { buildSpeakerNotesFixture, firstSpeakerNotes, secondSpeakerNotes } from '../../../packages/pptx/test/fixtures/speaker-notes';
import { buildCommentLocationsFixture, buildCommentReviewFixture, buildCommentSourcesFixture, buildSlideCommentsFixture, legacyComment, modernComment } from '../../../packages/pptx/test/fixtures/slide-comments';
import {
  buildInheritedTransitionsFixture, buildMaskedTransitionsFixture, buildSlideTransitionsFixture, buildSlidingTransitionsFixture
} from '../../../packages/pptx/test/fixtures/slide-transitions';
import { buildSlideAnimationsFixture } from '../../../packages/pptx/test/fixtures/slide-animations';
import { buildSlideColorsFixture } from '../../../packages/pptx/test/fixtures/slide-colors';
import { buildSlideSoundsFixture } from '../../../packages/pptx/test/fixtures/slide-sounds';
import { buildTimedPlaybackFixture } from '../../../packages/pptx/test/fixtures/timed-playback';
import { buildPlaceholderAutofitFixture } from '../../../packages/pptx/test/fixtures/text-autofit';
import { buildParagraphSpacingFixture } from '../../../packages/pptx/test/fixtures/paragraph-spacing';
import { buildTextColumnsFixture } from '../../../packages/pptx/test/fixtures/text-columns';
import { countNearbyPixels, readViewportPixels } from './screenshot-pixels';

test('fits inherited placeholder text using the saved font scale', async ({ page }) => {
  const base = await readFile(resolve('packages/core/fixtures-text-theme.pptx'));
  await page.goto('./?view=preview&lang=en');
  const input = page.locator('input[type=file]').first();
  const upload = (buffer: Buffer) => input.setInputFiles({
    name: 'placeholder-autofit.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer
  });
  const run = page.locator('.pptxv-slide .pptxv-run').getByText('Inherited bullet placeholder style.', { exact: true });
  const lines = () => run.evaluate(element => element.getClientRects().length);

  await upload(base);
  await expect.poll(lines).toBeGreaterThan(1);
  await upload(Buffer.from(await buildPlaceholderAutofitFixture(base)));
  await expect.poll(() => run.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeCloseTo(13.333, 2);
  await expect.poll(lines).toBe(1);
});

test('renders saved positive and negative character spacing in a PowerPoint deck', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first()
    .setInputFiles(resolve('apps/demo/public/samples/filens-introduction.en.pptx'));

  const firstSlide = page.locator('.pptxv-slide-shell[data-slide-index="0"] .pptxv-slide');
  for (const [text, spacing] of [['FILE LENS  ·  FILE NATIVE SERVICES', 3.733], ['File intelligence', -0.533]] as const) {
    const run = firstSlide.locator('.pptxv-run').getByText(text, { exact: true });
    const metrics = await run.evaluate(el => {
      const style = getComputedStyle(el);
      const body = el.closest('.pptxv-slide') as HTMLElement;
      const scale = body.getBoundingClientRect().width / parseFloat(body.style.width);
      const width = el.getBoundingClientRect().width;
      const control = el.cloneNode(true) as HTMLElement;
      control.style.cssText += ';position:absolute;visibility:hidden;white-space:nowrap;letter-spacing:0';
      el.parentElement!.appendChild(control);
      const delta = (width - control.getBoundingClientRect().width) / scale;
      control.remove();
      return { spacing: parseFloat(style.letterSpacing), delta };
    });
    expect(metrics.spacing).toBeCloseTo(spacing, 2);
    expect(Math.sign(metrics.delta)).toBe(Math.sign(spacing));
  }
});

test('uses authored paragraph spacing inside autofitted PPTX text', async ({ page }) => {
  const base = await readFile(resolve('packages/core/fixtures-text-theme.pptx'));
  await page.goto('./?view=preview&lang=en');
  const input = page.locator('input[type=file]').first();
  await input.setInputFiles({
    name: 'paragraph-spacing.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildParagraphSpacingFixture(base, false, true))
  });

  const frame = page.locator('.pptxv-slide .pptxv-text-frame').filter({ hasText: 'First spacing paragraph' });
  const paragraphs = frame.locator('.pptxv-paragraph');
  await expect(paragraphs).toHaveCount(3);
  const margins = await paragraphs.evaluateAll(elements => elements.map(element => {
    const style = getComputedStyle(element);
    return [parseFloat(style.marginTop), parseFloat(style.marginBottom)];
  }));
  expect(margins[0]).toEqual([0, 8]);
  expect(margins[1][0]).toBeCloseTo(40 / 3, 1);
  expect(margins[1][1]).toBe(10);
  expect(margins[2]).toEqual([0, 0]);
});

test('flows PPTX text down authored columns in either order and clips overflow', async ({ page }) => {
  const bytes = await buildTextColumnsFixture(await readFile(resolve('packages/core/fixtures-bodypr-wrap-anchor.pptx')));
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'text-columns.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(bytes)
  });
  for (const [label, sign] of [['Left', 1], ['Right', -1]] as const) {
    const frame = page.locator('.pptxv-slide .pptxv-text-frame').filter({ hasText: `${label} 1` });
    await expect(frame).toHaveCSS('column-count', '3');
    await expect(frame).toHaveCSS('column-gap', '10px');
    await expect(frame).toHaveCSS('overflow-x', 'clip');
    const { pos, visibleEnd, overflowStart, startDirection } = await frame.evaluate(element => {
      const box = element.getBoundingClientRect();
      const scale = box.width / 300;
      const runs = [...element.querySelectorAll<HTMLElement>('.pptxv-run')].filter(run => run.textContent.trim());
      return {
        pos: runs.map(run => {
          const rect = run.getBoundingClientRect();
          return { x: (rect.left - box.left) / scale, y: (rect.top - box.top) / scale };
        }),
        visibleEnd: element.contains(document.elementFromPoint(runs[5].getBoundingClientRect().left + 2, runs[5].getBoundingClientRect().top + 5)),
        overflowStart: element.contains(document.elementFromPoint(runs[6].getBoundingClientRect().left + 2, runs[6].getBoundingClientRect().top + 5)),
        startDirection: getComputedStyle(runs[0]).direction
      };
    });
    expect(pos).toHaveLength(8);
    expect(pos[1].x).toBeCloseTo(pos[0].x, 1);
    expect(pos[1].y - pos[0].y).toBeCloseTo(18.667, 1);
    expect(Math.abs(pos[2].y - pos[0].y)).toBeLessThan(3);
    expect(pos[2].x - pos[0].x).toBeCloseTo(sign * (290 / 3), 1);
    expect(pos[4].x - pos[2].x).toBeCloseTo(sign * (290 / 3), 1);
    expect(startDirection).toBe('ltr');
    expect(visibleEnd).toBe(true);
    expect(overflowStart).toBe(false);
  }

  const mixed = page.locator('.pptxv-slide .pptxv-text-frame').filter({ hasText: 'Left-to-right override' });
  const rtl = mixed.locator('.pptxv-paragraph').first();
  const override = mixed.locator('.pptxv-paragraph').last();
  await expect(mixed).toHaveCSS('direction', 'ltr');
  await expect(rtl).toHaveCSS('direction', 'rtl');
  await expect(rtl).toHaveCSS('padding-right', '24px');
  await expect(rtl.locator('.pptxv-run--bullet')).toHaveText('❖');
  await expect(override).toHaveCSS('direction', 'ltr');
  await expect(override).toHaveCSS('padding-left', '10px');
  await expect(override).toHaveCSS('padding-right', '0px');
  const positions = await rtl.evaluate(paragraph => {
    const words = [...paragraph.querySelectorAll('.pptxv-run')].filter(run => run.textContent === 'אב');
    const word = words[0].getBoundingClientRect();
    const digit = document.createRange();
    digit.setStart(words[0].nextElementSibling!.firstChild!, 2);
    digit.setEnd(words[0].nextElementSibling!.firstChild!, 3);
    const number = digit.getBoundingClientRect();
    const column = paragraph.getClientRects()[0];
    const frame = paragraph.parentElement!.getBoundingClientRect();
    const bullet = paragraph.querySelector('.pptxv-run--bullet')!.getBoundingClientRect();
    return {
      numberBeforeWord: number.right <= word.left && Math.abs(number.top - word.top) < 1,
      bulletOffset: (bullet.right - column.right) * 300 / frame.width,
      nextColumn: (words[2].getBoundingClientRect().left - word.left) * 300 / frame.width,
      rightInset: (column.right - word.right) * 300 / frame.width
    };
  });
  expect(positions.numberBeforeWord, JSON.stringify(positions)).toBe(true);
  expect(positions.bulletOffset).toBeCloseTo(0, 1);
  expect(positions.nextColumn).toBeCloseTo(290 / 3, 1);
  expect(positions.rightInset).toBeCloseTo(24, 1);
});

test('centers adjusted vertical arrow callout labels in their rectangular bodies', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-shape-text-bounds.pptx'));
  for (const [label, center, tip] of [['Up callout', 80, '100,0'], ['Down callout', 20, '100,100']] as const) {
    const shape = page.locator('.pptxv-item--shape').filter({ hasText: label });
    const text = shape.locator('.pptxv-shape-text');
    await expect(text).toHaveText(label);
    await expect(text).toHaveCSS('top', `${center}px`);
    await expect(text).toHaveCSS('max-height', '40px');
    const points = (await shape.locator('polygon').getAttribute('points'))!.split(' ');
    expect(points).toContain(tip);
  }
});

test('keeps frame and plus labels inside their usable preset areas', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-shape-text-bounds.pptx'));
  for (const [label, left, width, maxHeight] of [
    ['Frame label', 12, 96, 72],
    ['Plus label', 24, 72, 48]
  ] as const) {
    const shape = page.locator('.pptxv-item--shape').filter({ hasText: label });
    const text = shape.locator('.pptxv-shape-text');
    await expect(text).toHaveText(label);
    await expect(text).toHaveCSS('left', `${left}px`);
    await expect(text).toHaveCSS('width', `${width}px`);
    await expect(text).toHaveCSS('max-height', `${maxHeight}px`);
    await expect(text).toHaveCSS('top', '48px');
  }
});

test('keeps corner and diagonal stripe labels inside their source text rectangles', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-shape-text-bounds.pptx'));
  const read = async (label: string) => page.locator('.pptxv-item--shape').filter({ hasText: label }).locator('.pptxv-shape-text')
    .evaluate(element => {
      const style = getComputedStyle(element);
      return {
        left: parseFloat(style.left),
        top: parseFloat(style.top),
        width: parseFloat(style.width),
        maxHeight: parseFloat(style.maxHeight)
      };
    });
  const corner = await read('Corner label');
  expect(corner.left).toBeCloseTo(0, 3);
  expect(corner.top).toBeCloseTo(79.758, 3);
  expect(corner.width).toBeCloseTo(120, 3);
  expect(corner.maxHeight).toBeCloseTo(32.484, 3);
  const stripe = await read('Diagonal stripe label');
  expect(stripe.left).toBeCloseTo(0, 3);
  expect(stripe.top).toBeCloseTo(33.818, 3);
  expect(stripe.width).toBeCloseTo(84.545, 1);
  expect(stripe.maxHeight).toBeCloseTo(67.636, 1);
});

test('keeps arc labels inside the authored sweep bounds', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-shape-text-bounds.pptx'));
  const text = page.locator('.pptxv-item--shape').filter({ hasText: 'Arc label' }).locator('.pptxv-shape-text');
  await expect(text).toHaveText('Arc label');
  const bounds = await text.evaluate(element => {
    const style = getComputedStyle(element);
    return { left: parseFloat(style.left), width: parseFloat(style.width), maxHeight: parseFloat(style.maxHeight) };
  });
  expect(bounds.left).toBeCloseTo(60, 3);
  expect(bounds.width).toBeCloseTo(60, 3);
  expect(bounds.maxHeight).toBeCloseTo(48, 3);
});

test('renders wedge callout pointers beyond the body and centers their text boxes', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-shape-text-bounds.pptx'));
  for (const [label, tip, width, arcs] of [
    ['Rectangle bubble', 'L 160 -40', 200, 0],
    ['Rounded bubble', 'L 250 65', 187.112, 4],
    ['Ellipse bubble', 'M -50 25', 141.422, 1]
  ] as const) {
    const shape = page.locator('.pptxv-item--shape').filter({ hasText: label });
    const text = shape.locator('.pptxv-shape-text');
    await expect(text).toHaveText(label);
    await expect(text).toHaveCSS('top', '50px');
    expect(await text.evaluate(element => parseFloat(element.style.width))).toBeCloseTo(width, 2);
    const path = shape.locator('svg path');
    const outline = await path.getAttribute('d');
    expect(outline).toContain(tip + ' ');
    expect(outline?.match(/\bA /g)?.length ?? 0).toBe(arcs);
    expect(await path.evaluate((element: SVGPathElement) => {
      const box = element.getBBox();
      return box.x < 0 || box.y < 0 || box.x + box.width > 200;
    })).toBe(true);
    await expect(shape.locator('svg')).toHaveAttribute('overflow', 'visible');
  }
});

test('renders accent border callout geometry instead of an unsupported placeholder', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-unsupported-shape.pptx'));
  const shape = page.locator('[data-shape-type="accentBorderCallout1"]');
  await expect(shape).toHaveCount(1);
  await expect(page.locator('.pptxv-item--unsupported')).toHaveCount(0);
  await expect(shape.locator('path')).toHaveCount(3);
  const paths = await shape.locator('path').evaluateAll(elements => elements.map(element => element.getAttribute('d') ?? ''));
  expect(paths[0]).toContain('M 0 0');
  const coordinates = paths.slice(1).map(path => [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map(match => Number(match[0])));
  expect(coordinates[0]?.[0]).toBeCloseTo(coordinates[0]?.[2], 2);
  expect(coordinates[0]?.[1]).toBeCloseTo(0, 2);
  expect(coordinates[0]?.[3]).toBeGreaterThan(0);
  expect(coordinates[1]?.[0]).toBeCloseTo(coordinates[0]?.[0], 2);
  expect(coordinates[1]?.[1]).toBeGreaterThan(0);
  expect(coordinates[1]?.[2]).not.toBeCloseTo(coordinates[1]?.[0], 2);
  const second = page.locator('[data-shape-type="accentBorderCallout2"]');
  await expect(second).toHaveCount(1);
  await expect(second.locator('path')).toHaveCount(3);
  const secondPath = await second.locator('path').nth(2).getAttribute('d');
  expect(secondPath?.match(/L/g)?.length ?? 0).toBe(2);
  const third = page.locator('[data-shape-type="accentBorderCallout3"]');
  await expect(third).toHaveCount(1);
  await expect(third.locator('path')).toHaveCount(3);
  const thirdPath = await third.locator('path').nth(2).getAttribute('d');
  expect(thirdPath?.match(/L/g)?.length ?? 0).toBe(3);
  const fourth = page.locator('[data-shape-type="accentCallout1"]');
  await expect(fourth).toHaveCount(1);
  await expect(fourth.locator('path')).toHaveCount(3);
  const fifth = page.locator('[data-shape-type="accentCallout2"]');
  await expect(fifth).toHaveCount(1);
  await expect(fifth.locator('path')).toHaveCount(3);
  const sixth = page.locator('[data-shape-type="accentCallout3"]');
  await expect(sixth).toHaveCount(1);
  await expect(sixth.locator('path')).toHaveCount(3);
  const sixthPath = await sixth.locator('path').nth(2).getAttribute('d');
  expect(sixthPath?.match(/L/g)?.length ?? 0).toBe(3);
  const heart = page.locator('[data-shape-type="heart"]');
  await expect(heart).toHaveCount(1);
  await expect(heart.locator('path')).toHaveCount(1);
  await expect(heart.locator('path')).toHaveAttribute('d', /^M /);
  const sun = page.locator('[data-shape-type="sun"]');
  await expect(sun).toHaveCount(1);
  await expect(sun.locator('polygon')).toHaveCount(1);
  await expect(sun.locator('polygon')).toHaveAttribute('points', / /);
  const lightning = page.locator('[data-shape-type="lightningBolt"]');
  await expect(lightning).toHaveCount(1);
  await expect(lightning.locator('polygon')).toHaveCount(1);
  const wave = page.locator('[data-shape-type="wave"]');
  await expect(wave).toHaveCount(1);
  await expect(wave.locator('path')).toHaveCount(1);
  const mathPlus = page.locator('[data-shape-type="mathPlus"]');
  await expect(mathPlus).toHaveCount(1);
  await expect(mathPlus.locator('path')).toHaveCount(1);
  const moon = page.locator('[data-shape-type="moon"]');
  await expect(moon).toHaveCount(1);
  await expect(moon.locator('path')).toHaveCount(1);
  const blockArc = page.locator('[data-shape-type="blockArc"]');
  await expect(blockArc).toHaveCount(1);
  await expect(blockArc.locator('path')).toHaveCount(1);
  for (const [type, paths] of [['mathMinus', 1], ['mathEqual', 2]] as const) {
    const shape = page.locator(`[data-shape-type="${type}"]`);
    await expect(shape).toHaveCount(1);
    await expect(shape.locator('path')).toHaveCount(1);
    await expect(shape.locator('path')).toHaveAttribute('d', paths === 2 ? /M .*M / : /M /);
  }
  const mathDivide = page.locator('[data-shape-type="mathDivide"]');
  await expect(mathDivide).toHaveCount(1);
  await expect(mathDivide.locator('circle')).toHaveCount(2);
  await expect(mathDivide.locator('path')).toHaveCount(1);
  const mathMultiply = page.locator('[data-shape-type="mathMultiply"]');
  await expect(mathMultiply).toHaveCount(1);
  await expect(mathMultiply.locator('path')).toHaveCount(1);
  const mathNotEqual = page.locator('[data-shape-type="mathNotEqual"]');
  await expect(mathNotEqual).toHaveCount(1);
  await expect(mathNotEqual.locator('path')).toHaveCount(1);
  for (const [type, child] of [['flowChartProcess', 'path'], ['flowChartDecision', 'polygon'], ['flowChartConnector', 'ellipse'], ['flowChartPreparation', 'polygon'], ['flowChartTerminator', 'path'], ['flowChartAlternateProcess', 'path'], ['flowChartInputOutput', 'polygon'], ['flowChartPredefinedProcess', 'g'], ['flowChartManualOperation', 'polygon'], ['flowChartDocument', 'path'], ['flowChartInternalStorage', 'g'], ['flowChartMultidocument', 'g'], ['flowChartDelay', 'path'], ['flowChartDisplay', 'path'], ['flowChartManualInput', 'polygon'], ['flowChartOffpageConnector', 'polygon'], ['flowChartSort', 'g'], ['flowChartSummingJunction', 'g'], ['flowChartExtract', 'polygon'], ['flowChartMerge', 'polygon'], ['flowChartOnlineStorage', 'path'], ['flowChartMagneticDisk', 'path'], ['flowChartPunchedTape', 'path'], ['flowChartPunchedCard', 'polygon'], ['flowChartCollate', 'path'], ['flowChartMagneticTape', 'path'], ['flowChartOfflineStorage', 'g'], ['flowChartMagneticDrum', 'path'], ['flowChartOr', 'g'], ['gear6', 'path'], ['gear9', 'path'], ['cross', 'polygon'], ['doubleWave', 'path'], ['ribbon', 'g'], ['ribbon2', 'g'], ['horizontalScroll', 'g'], ['verticalScroll', 'g'], ['ellipseRibbon', 'g']] as const) {
    const shape = page.locator(`[data-shape-type="${type}"]`);
    await expect(shape).toHaveCount(1);
    await expect(shape.locator(child)).toHaveCount(1);
  }
  for (const type of ['leftBrace', 'rightBrace']) {
    const brace = page.locator(`[data-shape-type="${type}"]`);
    await expect(brace).toHaveCount(1);
    await expect(brace.locator('path')).toHaveCount(1);
  }
  for (const type of ['leftBracket', 'rightBracket']) {
    const bracket = page.locator(`[data-shape-type="${type}"]`);
    await expect(bracket).toHaveCount(1);
    await expect(bracket.locator('path')).toHaveCount(1);
  }
  await expect(page.locator('.pptxv-item--unsupported')).toHaveCount(0);
});

test('renders the six-point star preset from a real slide fixture', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-grouped-media.pptx'));
  const shape = page.locator('[data-shape-type="star6"]');
  await expect(shape).toHaveCount(1);
  await expect(shape.locator('polygon')).toHaveCount(1);
  const points = await shape.locator('polygon').getAttribute('points');
  expect(points?.split(' ')).toHaveLength(12);
  await expect(page.locator('.pptxv-item--unsupported')).toHaveCount(0);
});

test('renders seven- and eight-point star presets from a real slide fixture', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-grouped-media.pptx'));
  for (const [type, points] of [['star7', 14], ['star8', 16]] as const) {
    const shape = page.locator(`[data-shape-type="${type}"]`);
    await expect(shape).toHaveCount(1);
    await expect(shape.locator('polygon')).toHaveCount(1);
    expect((await shape.locator('polygon').getAttribute('points'))?.split(' ')).toHaveLength(points);
  }
});

test('renders long-tail star presets from a real slide fixture', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles(resolve('packages/core/fixtures-grouped-media.pptx'));
  for (const [type, points] of [['star4', 8], ['star10', 20], ['star12', 24], ['star16', 32], ['star24', 48], ['star32', 64]] as const) {
    const shape = page.locator(`[data-shape-type="${type}"]`);
    await expect(shape).toHaveCount(1);
    await expect(shape.locator('polygon')).toHaveCount(1);
    expect((await shape.locator('polygon').getAttribute('points'))?.split(' ')).toHaveLength(points);
  }
  const folded = page.locator('[data-shape-type="foldedCorner"]');
  await expect(folded).toHaveCount(1);
  await expect(folded.locator('polygon')).toHaveCount(2);
  await expect(folded.locator('path')).toHaveCount(1);
  const upDown = page.locator('[data-shape-type="upDownArrowCallout"]');
  await expect(upDown).toHaveCount(1);
  await expect(upDown.locator('polygon')).toHaveCount(1);
  const funnel = page.locator('[data-shape-type="funnel"]');
  await expect(funnel).toHaveCount(1);
  await expect(funnel.locator('path')).toHaveCount(1);
  await expect(page.locator('.pptxv-item--unsupported')).toHaveCount(0);
});

test('lays out RTL table columns, spans and authored edge styles', async ({ page }) => {
  const base = await readFile(resolve('packages/core/fixtures-table-style-text.pptx'));
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'rtl-table.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildDirectionalTableFixture(base, '1'))
  });

  const table = page.locator('.pptxv-slide .pptxv-table');
  const cell = (name: string) => table.getByRole('cell', { name, exact: true });
  await expect(table).toHaveAttribute('dir', 'rtl');
  await expect(table.getByRole('cell')).toHaveCount(10);
  await expect(cell('Start (42)').locator('p')).toHaveCSS('direction', 'ltr');
  await expect(cell('Start (42)')).toHaveCSS('background-color', 'rgb(254, 202, 202)');
  await expect(cell('Start (42)')).toHaveCSS('border-right-color', 'rgb(190, 18, 60)');
  await expect(cell('End')).toHaveCSS('border-left-color', 'rgb(23, 37, 84)');
  await expect(cell('Band 1')).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(cell('Band 2')).toHaveCSS('background-color', 'rgb(219, 234, 254)');
  await expect(cell('Horizontal span')).toHaveAttribute('colspan', '2');
  await expect(cell('Vertical span')).toHaveAttribute('rowspan', '2');
  await expect(cell('Horizontal span')).toHaveCSS('border-left-color', 'rgb(23, 37, 84)');
  await expect(cell('Vertical span')).toHaveCSS('border-bottom-color', 'rgb(54, 83, 20)');

  await expect(async () => {
    const [[start, header2, header3, end], [verticalSpan], [, horizontalSpan]] = await table.evaluate(element =>
      Array.from((element as HTMLTableElement).rows, row => Array.from(row.cells, cell => {
        const { x, width, height } = cell.getBoundingClientRect();
        return { x, width, height };
      }))
    );
    expect(start.x).toBeGreaterThan(header2.x);
    expect(header2.x).toBeGreaterThan(header3.x);
    expect(header3.x).toBeGreaterThan(end.x);
    expect(end.width / start.width).toBeCloseTo(3.2, 1);
    expect(horizontalSpan.x).toBeCloseTo(end.x, 1);
    expect(horizontalSpan.width).toBeCloseTo(end.width + header3.width, 1);
    expect(verticalSpan.x).toBeCloseTo(start.x, 1);
    expect(verticalSpan.height / start.height).toBeCloseTo(2, 1);
  }).toPass({ timeout: 5000 });
});

test('renders a built-in table style from its ID and keeps the header separator', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'built-in-table-style.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await rewriteTableStyle(base, 'id'))
  });

  const rows = page.locator('.pptxv-slide .pptxv-table tr');
  const header = rows.first().getByRole('cell').first();
  const body = rows.nth(1).getByRole('cell').first();
  await expect(header).toHaveText('shapes[3]');
  await expect(header).toHaveCSS('background-color', 'rgb(79, 129, 189)');
  await expect(header).toHaveCSS('border-bottom-width', '4px');
  await expect(header.locator('.pptxv-run')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(header.locator('.pptxv-run')).toHaveCSS('font-weight', '700');
  await expect(body).toHaveCSS('background-color', 'rgb(208, 216, 232)');
});

test('renders a Medium Style 1 band and horizontal rule from the style ID', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  const bytes = await rewriteTableStyle(base, 'id', { styleId: '{793D81CF-94F2-401A-BA57-92F5A7B2D0C5}' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'medium-table-style.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(bytes)
  });

  const cells = page.locator('.pptxv-slide .pptxv-table td');
  await expect(cells.first()).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(cells.first()).toHaveCSS('border-bottom-color', 'rgb(0, 0, 0)');
  await expect(cells.first()).toHaveCSS('border-right-width', '0px');
  await expect(cells.nth(2)).toHaveCSS('background-color', 'rgb(231, 231, 231)');
});

test('renders the Light Style 2 header and theme border from the style ID', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  const bytes = await rewriteTableStyle(base, 'id', { styleId: '{69012ECD-51FC-41F1-AA8D-1B2483CD663E}' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'light-table-style.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(bytes)
  });

  const rows = page.locator('.pptxv-slide .pptxv-table tr');
  const header = rows.first().getByRole('cell').first();
  const body = rows.nth(1).getByRole('cell').first();
  await expect(header).toHaveText('shapes[3]');
  await expect(header).toHaveCSS('background-color', 'rgb(79, 129, 189)');
  await expect(header).toHaveCSS('border-left-width', '1px');
  await expect(header).toHaveCSS('border-right-width', '0px');
  await expect(header.locator('.pptxv-run')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(body).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('renders Light Style 1 bands and restores the plain grid after clearing the style', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview&lang=en');
  const input = page.locator('input[type=file]').first();
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const styleId = '{3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5}';
  await input.setInputFiles({ name: 'light-style-1.pptx', mimeType,
    buffer: Buffer.from(await rewriteTableStyle(base, 'id', { styleId })) });

  const cells = page.locator('.pptxv-slide .pptxv-table td');
  const header = cells.first();
  const body = cells.nth(2);
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(header).toHaveCSS('border-bottom-color', 'rgb(79, 129, 189)');
  await expect(header).toHaveCSS('border-right-width', '0px');
  await expect(body).toHaveCSS('background-color', 'rgba(79, 129, 189, 0.2)');

  await input.setInputFiles({ name: 'clear-table-style.pptx', mimeType,
    buffer: Buffer.from(await rewriteTableStyle(base, 'clear')) });
  await expect(header).toHaveCSS('border-bottom-color', 'rgb(0, 0, 0)');
  await expect(header).toHaveCSS('border-right-color', 'rgb(0, 0, 0)');
  await expect(header).toHaveCSS('border-right-width', '1px');
  await expect(body).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('plays the current slide’s object effects in click order and can restore the static slide', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=zh');
  const input = page.getByLabel('导入文件', { exact: true });
  await input.setInputFiles({ name: 'slide-animations.pptx', mimeType, buffer: Buffer.from(await buildSlideAnimationsFixture(base)) });
  const shell = page.locator('.pptxv-shell');
  const controls = shell.getByRole('group', { name: '幻灯片动画' });
  const stage = shell.locator('.pptxv-slide-shell[data-slide-index="1"] .pptxv-slide-stage');
  const item = (text: string) => stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: text });
  const groupedText = item(/^Group$/);
  const note = item('Gradient surface support');
  const panel = item('Theme style matrix');
  const picture = item('Picture fill support');
  const unsupported = item('Theme pattern fill');
  const play = controls.getByRole('button', { name: '播放', exact: true });
  const next = controls.getByRole('button', { name: '下一个效果' });
  await expect(shell.locator('[data-slide-index="0"] .pptxv-slide')).toBeVisible();
  await expect(controls).toBeHidden();
  await shell.press('ArrowRight');
  await expect(play).toBeVisible();
  await expect(picture).toBeVisible();
  await play.press('Enter');
  await expect(next).toBeFocused();
  await expect(picture).toBeHidden();
  const scrub = (time: number) => stage.evaluate(async (element, ms) => {
    const animations = element.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = ms;
    }
    await Promise.all(animations.map(animation => animation.ready));
    return animations.length;
  }, time);
  expect(await scrub(200)).toBe(5);
  await expect(groupedText).toHaveCSS('opacity', '0.5');
  await expect(note).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(unsupported).toBeVisible();
  expect(await scrub(850)).toBe(5);
  await expect(panel).toBeHidden();
  await next.press('Enter');
  await expect(note).toBeHidden();
  expect(await scrub(200)).toBe(2);
  await expect(picture).toHaveCSS('clip-path', /^inset\(50%/);
  const reset = controls.getByRole('button', { name: '重置视图' });
  await reset.press('Enter');
  await expect(play).toBeFocused();
  for (const object of [groupedText, note, panel, picture]) await expect(object).toBeVisible();
  expect(await scrub(0)).toBe(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await play.press('Enter');
  await expect(panel).toBeHidden();
  await expect(picture).toBeHidden();
  expect(await scrub(0)).toBe(0);
  await next.press('Enter');
  await expect(picture).toBeVisible();
  await expect(note).toBeHidden();
  await shell.press('ArrowRight');
  await expect(controls).toBeHidden();
  await shell.press('ArrowLeft');
  await expect(play).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(note).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(false);
  await play.press('Enter');
  expect(await scrub(100)).toBe(5);
  await input.setInputFiles({ name: 'static-slides.pptx', mimeType, buffer: base });
  await expect(controls).toBeHidden();
  await expect(stage.locator('.pptxv-slide')).toHaveCount(0);
});

test('plays authored shape triggers independently of ordinary animation steps', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'interactive-animations.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideAnimationsFixture(base, 'interactive'))
  });
  const shell = page.locator('.pptxv-shell');
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const stage = shell.locator('[data-slide-index="1"] .pptxv-slide-stage');
  const item = (text: string) => stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: text });
  const first = item('Gradient surface support');
  const second = item(/^Theme pattern fill$/);
  const firstButton = first.getByRole('button', { name: 'Play Gradient surface support' });
  const secondButton = second.getByRole('button', { name: 'Play Theme pattern fill' });
  const panel = item('Theme style matrix');
  const note = item('Pattern fill note');
  const picture = item('Picture fill support');
  const groupText = item(/^Group$/);
  const vertical = item('Vertical label');
  const animations = () => stage.evaluate(element => element.getAnimations({ subtree: true }).length);
  const scrub = (time: number) => stage.evaluate(async (element, ms) => {
    const running = element.getAnimations({ subtree: true });
    for (const animation of running) {
      animation.pause();
      animation.currentTime = ms;
    }
    await Promise.all(running.map(animation => animation.ready));
    return running.length;
  }, time);
  const finish = async () => {
    await stage.evaluate(element => {
      for (const animation of element.getAnimations({ subtree: true })) animation.finish();
    });
    await expect.poll(animations).toBe(0);
  };

  await expect(shell.locator('[data-slide-index="0"] .pptxv-slide')).toBeVisible();
  await shell.press('ArrowRight');
  await expect(firstButton).toBeVisible();
  await expect(panel).toBeVisible();
  await firstButton.press('Enter');
  expect(await scrub(50)).toBe(1);
  await expect(panel).toBeHidden();
  await expect(note).toBeHidden();
  await expect(picture).toBeHidden();
  await secondButton.press('Space');
  expect(await scrub(250)).toBe(2);
  await expect(panel).toHaveCSS('opacity', '0.375');
  await expect(note).toHaveCSS('opacity', '0.5');
  await secondButton.press('Enter');
  expect(await animations()).toBe(2);
  await expect(play).toBeVisible();
  await play.press('Enter');
  expect(await scrub(250)).toBe(3);
  await expect(picture).toHaveCSS('clip-path', /^inset\(37\.5%/);
  await finish();
  await expect(panel).toBeVisible();
  await expect(note).toBeVisible();
  await secondButton.press('Enter');
  expect(await animations()).toBe(0);

  await expect(vertical).toBeHidden();
  const linkUrl = 'https://example.com/pptx-previewer/grouped-media';
  await page.context().route(linkUrl, route => route.fulfill({ body: 'Linked shape' }));
  const [linked] = await Promise.all([page.waitForEvent('popup'), groupText.getByRole('link').press('Enter')]);
  await expect(linked).toHaveURL(linkUrl);
  await linked.close();
  await expect(vertical).toBeHidden();
  await stage.getByRole('button', { name: 'Play Group Panel' }).press('Enter');
  await expect(vertical).toBeVisible();
  await next.press('Enter');
  await expect(picture).toBeHidden();
  await firstButton.press('Enter');
  expect(await scrub(240)).toBe(1);
  await expect(panel).toHaveCSS('clip-path', /50%/);
  await finish();
  await expect(panel).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await firstButton.press('Enter');
  await expect(panel).toBeVisible();
  expect(await animations()).toBe(0);
  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  await expect(play).toBeFocused();
  await expect(picture).toBeVisible();
  await shell.press('ArrowRight');
  await expect(controls).toBeHidden();
  await expect(firstButton).toHaveCount(0);
});

test('plays PPTX motion paths and coordinate moves with easing, hold, reverse and reset', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'motion-paths.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideAnimationsFixture(base, 'motion'))
  });
  const shell = page.locator('.pptxv-shell');
  const stage = shell.locator('[data-slide-index="1"] .pptxv-slide-stage');
  const shape = stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: 'Gradient surface support' });
  const group = stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: /^Group$/ });
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const reset = controls.getByRole('button', { name: 'Reset view' });
  const position = (target = shape) => target.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const slide = element.parentElement!.getBoundingClientRect();
    return [(bounds.x - slide.x) / slide.width, (bounds.y - slide.y) / slide.height];
  });
  const scrub = (time: number) => stage.evaluate(async (element, ms) => {
    const animations = element.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = ms;
    }
    await Promise.all(animations.map(animation => animation.ready));
    return animations.length;
  }, time);
  const finish = async () => {
    await stage.evaluate(element => element.getAnimations({ subtree: true }).forEach(animation => animation.finish()));
    await expect.poll(() => stage.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
  };

  await expect(shell.locator('[data-slide-index="0"] .pptxv-slide')).toBeVisible();
  await shell.press('ArrowRight');
  await expect(play).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(false);
  const original = await position();
  const groupOriginal = await position(group);
  const expectOffset = async (x: number, y: number) => {
    const offset = await position();
    expect(offset[0] - original[0]).toBeCloseTo(x, 3);
    expect(offset[1] - original[1]).toBeCloseTo(y, 3);
  };
  await play.press('Enter');
  expect(await scrub(40)).toBe(1);
  await expect(shape).toBeVisible();
  await expectOffset(0, 0);
  await scrub(180);
  await expectOffset(0.025, 0.0125);
  await expect(shape).toHaveCSS('transform', /matrix\(0\.866025, 0\.5, -0\.5, 0\.866025/);
  await finish();
  await expectOffset(0.2, 0.1);

  await next.press('Enter');
  expect(await scrub(0)).toBe(1);
  await expectOffset(0, 0);
  await finish();
  await expectOffset(0.1, 0.3);
  await next.press('Enter');
  expect(await scrub(400)).toBe(1);
  await expectOffset(0.15, 0.2);
  await scrub(600);
  await expectOffset(0.125, 0.25);
  await finish();
  await expectOffset(0.1, 0.3);
  await next.press('Enter');
  expect(await scrub(200)).toBe(1);
  await expectOffset(0.075, 0.125);
  await finish();
  await expectOffset(0.1, 0.3);

  await next.press('Enter');
  expect(await scrub(200)).toBe(3);
  expect((await position(group))[0] - groupOriginal[0]).toBeCloseTo(0.05, 3);
  await finish();
  expect((await position(group))[0]).toBeCloseTo(groupOriginal[0], 3);

  await next.press('Enter');
  expect(await scrub(200)).toBe(1);
  await expectOffset(0.05, 0.2 - 76.8 / 540);
  await finish();
  await expectOffset(0.1, 0.2 - 76.8 / 540);

  await next.press('Enter');
  expect(await scrub(200)).toBe(3);
  let groupPosition = await position(group);
  expect(groupPosition[0] - groupOriginal[0]).toBeCloseTo(-0.15, 3);
  expect(groupPosition[1] - groupOriginal[1]).toBeCloseTo(0.45 - 224 / 540, 3);
  await finish();
  expect((await position(group))[0]).toBeCloseTo(groupOriginal[0], 3);

  await next.press('Enter');
  expect(await scrub(200)).toBe(1);
  await expectOffset(0.0125, 0.025);
  await finish();
  await expectOffset(0.1, 0);

  await next.press('Enter');
  expect(await scrub(200)).toBe(1);
  await finish();
  groupPosition = await position(group);
  expect(groupPosition[0] - groupOriginal[0]).toBeCloseTo(-0.1, 3);
  expect(groupPosition[1] - groupOriginal[1]).toBeCloseTo(0.05, 3);

  await next.press('Enter');
  expect(await scrub(400)).toBe(3);
  await expectOffset(0.18, -0.06);
  await finish();
  await expectOffset(0.02, 0.04);
  await reset.press('Enter');
  await expectOffset(0, 0);
  expect((await position(group))[0]).toBeCloseTo(groupOriginal[0], 3);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  await play.press('Enter');
  await expectOffset(0.2, 0.1);
  expect(await scrub(0)).toBe(0);
  for (let step = 0; step < 5; step++) await next.press('Enter');
  await expectOffset(0.1, 0.2 - 76.8 / 540);
  await next.press('Enter');
  await next.press('Enter');
  await expectOffset(0.1, 0);
  expect(await scrub(0)).toBe(0);
});

async function scrubSlideAnimations(stage: Locator, time: number): Promise<number> {
  return stage.evaluate(async (element, ms) => {
    const animations = element.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = ms;
    }
    await Promise.all(animations.map(animation => animation.ready));
    return animations.length;
  }, time);
}

async function finishSlideAnimations(stage: Locator): Promise<void> {
  await stage.evaluate(element => element.getAnimations({ subtree: true }).forEach(animation => animation.finish()));
  await expect.poll(() => stage.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
}

function animatedGeometry(target: Locator) {
  return target.evaluate(element => {
    const slide = element.parentElement!;
    const bounds = element.getBoundingClientRect();
    const view = slide.getBoundingClientRect();
    const transform = getComputedStyle(element).transform;
    const matrix = new DOMMatrix(transform === 'none' ? undefined : transform);
    return {
      angle: Math.atan2(matrix.b, matrix.a) * 180 / Math.PI,
      scaleX: Math.hypot(matrix.a, matrix.b), scaleY: Math.hypot(matrix.c, matrix.d),
      x: (bounds.x + bounds.width / 2 - view.x) * parseFloat(slide.style.width) / view.width,
      y: (bounds.y + bounds.height / 2 - view.y) * parseFloat(slide.style.height) / view.height
    };
  });
}

test('adds authored turns around drawing and group centers while preserving motion', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'rotation.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideAnimationsFixture(base, 'rotation'))
  });
  const shell = page.locator('.pptxv-shell');
  const stage = shell.locator('[data-slide-index="1"] .pptxv-slide-stage');
  const item = (text: string | RegExp) => stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: text });
  const shape = item('Gradient surface support'), panel = item('Theme style matrix'), group = item(/^Group$/);
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const scrub = (time: number) => scrubSlideAnimations(stage, time);
  const finish = () => finishSlideAnimations(stage);
  const geometry = (target = shape) => animatedGeometry(target);
  await expect(shell.locator('[data-slide-index="0"] .pptxv-slide')).toBeVisible();
  await shell.press('ArrowRight');
  await expect(play).toBeVisible();
  const origin = await geometry();
  const groupOrigin = await geometry(group);
  await play.press('Enter');
  expect(await scrub(100)).toBe(4);
  const moved = await geometry();
  expect(moved.angle).toBeCloseTo(52.5, 3);
  expect(Math.abs(moved.x - origin.x - 19.2)).toBeLessThan(0.3);
  expect(Math.abs(moved.y - origin.y - 5.4)).toBeLessThan(0.3);
  expect((await geometry(panel)).angle).toBeCloseTo(-90, 3);
  await finish();
  expect((await geometry()).angle).toBeCloseTo(120, 3);

  await next.press('Enter');
  expect(await scrub(150)).toBe(3);
  expect((await geometry()).angle).toBeCloseTo(140, 3);
  await scrub(250);
  expect((await geometry()).angle).toBeCloseTo(130, 3);
  await finish();
  expect((await geometry()).angle).toBeCloseTo(120, 3);

  await next.press('Enter');
  expect(await scrub(0)).toBe(1);
  expect((await geometry()).angle).toBeCloseTo(0, 3);
  await scrub(600);
  expect((await geometry()).angle).toBeCloseTo(90, 3);
  await finish();
  expect((await geometry()).angle).toBeCloseTo(0, 3);
  await next.press('Enter');
  expect(await scrub(200)).toBe(2);
  expect((await geometry()).angle).toBeCloseTo(45, 3);
  await scrub(300);
  expect((await geometry()).angle).toBeCloseTo(82.5, 3);
  await finish();
  expect((await geometry()).angle).toBeCloseTo(0, 3);

  await next.press('Enter');
  expect(await scrub(200)).toBe(4);
  const groupMid = await geometry(group);
  expect(groupMid.angle).toBeCloseTo(60, 3);
  expect(Math.abs(groupMid.x - (648 + (groupOrigin.x - 648 - (groupOrigin.y - 224)) / Math.SQRT2))).toBeLessThan(0.3);
  expect(Math.abs(groupMid.y - (224 + (groupOrigin.x - 648 + groupOrigin.y - 224) / Math.SQRT2))).toBeLessThan(0.3);
  await finish();
  expect((await geometry(group)).angle).toBeCloseTo(120, 3);
  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  expect((await geometry()).angle).toBeCloseTo(30, 3);
  expect(Math.abs((await geometry()).x - origin.x)).toBeLessThan(0.3);
  expect((await geometry(group)).angle).toBeCloseTo(0, 3);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await play.press('Enter');
  expect((await geometry()).angle).toBeCloseTo(120, 3);
  expect(await scrub(0)).toBe(0);
});

test('plays grow and shrink in authored axes while composing with rotation and motion', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'scale.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideAnimationsFixture(base, 'scale'))
  });
  const shell = page.locator('.pptxv-shell');
  const stage = shell.locator('[data-slide-index="1"] .pptxv-slide-stage');
  const item = (text: string | RegExp) => stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: text });
  const shape = item('Gradient surface support'), groupChild = item(/^Group$/);
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const scrub = (time: number) => scrubSlideAnimations(stage, time);
  const finish = () => finishSlideAnimations(stage);
  const checkScale = async (x: number, y: number, target = shape) => {
    const geometry = await animatedGeometry(target);
    expect(geometry.scaleX).toBeCloseTo(x, 3);
    expect(geometry.scaleY).toBeCloseTo(y, 3);
    return geometry;
  };

  await expect(shell.locator('[data-slide-index="0"] .pptxv-slide')).toBeVisible();
  await shell.press('ArrowRight');
  await expect(play).toBeVisible();
  const origin = await checkScale(1, 1);
  const groupOrigin = await checkScale(1, 1, groupChild);
  await play.press('Enter');
  expect(await scrub(200)).toBe(5);
  const moved = await checkScale(1.5, 1);
  expect(moved.angle).toBeCloseTo(60, 3);
  expect(Math.abs(moved.x - origin.x - 38.4)).toBeLessThan(0.3);
  expect(Math.abs(moved.y - origin.y - 10.8)).toBeLessThan(0.3);
  await scrub(300);
  await checkScale(1.75 * 1.25, 0.75);
  await finish();
  await checkScale(3, 0.5);

  await next.press('Enter');
  expect(await scrub(200)).toBe(2);
  await checkScale(3 - 2.5 / 3, 2 / 3);
  await finish();
  await checkScale(0.5, 1);
  await next.press('Enter');
  await scrub(600);
  await checkScale(1, 1.5);
  await finish();
  await checkScale(0.5, 1);
  await next.press('Enter');
  await scrub(200);
  await checkScale(0.75, 1.5);
  await finish();
  await checkScale(0.5, 1);

  await next.press('Enter');
  await scrub(200);
  const groupMid = await checkScale(1.5, 1.5, groupChild);
  expect(groupMid.angle).toBeCloseTo(90, 3);
  expect(Math.abs(groupMid.x - (648 + (groupOrigin.x - 648) * 0.75))).toBeLessThan(0.3);
  expect(Math.abs(groupMid.y - (224 + (groupOrigin.y - 224) * 1.5))).toBeLessThan(0.3);
  await finish();
  await checkScale(2, 1.5, groupChild);
  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  await checkScale(1, 1);
  await checkScale(1, 1, groupChild);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  await play.press('Enter');
  await checkScale(3, 0.5);
  expect(await scrub(0)).toBe(0);
});

test('composes authored transparency with fades and keeps body and paragraph opacity independent', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'opacity.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideAnimationsFixture(base, 'opacity'))
  });
  const shell = page.locator('.pptxv-shell');
  const stage = shell.locator('[data-slide-index="1"] .pptxv-slide-stage');
  const item = (text: string) => stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: text });
  const whole = item('Gradient surface support'), split = item('Pattern fill note');
  const surface = split.locator(':scope > .pptxv-animation-surface');
  const paragraph = split.locator(':scope > .pptxv-text-frame > .pptxv-paragraph');
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const scrub = (time: number) => scrubSlideAnimations(stage, time);
  const finish = () => finishSlideAnimations(stage);
  const opacity = (target: Locator) => target.evaluate(element => Number(getComputedStyle(element).opacity));
  await expect(shell.locator('[data-slide-index="0"] .pptxv-slide')).toBeVisible();
  await shell.press('ArrowRight');
  await expect(play).toBeVisible();
  await expect(whole).toHaveCSS('opacity', '1');
  await expect(surface).toBeHidden();
  await play.press('Enter');
  await expect(whole).toHaveCSS('opacity', '0.4');
  await expect(whole).toBeVisible();
  const surfaceOffset = await surface.evaluate(element => {
    const body = element.getBoundingClientRect();
    const box = element.parentElement!.getBoundingClientRect();
    return Math.max(Math.abs(body.left - box.left), Math.abs(body.top - box.top),
      Math.abs(body.right - box.right), Math.abs(body.bottom - box.bottom));
  });
  expect(surfaceOffset).toBeLessThan(0.03);

  await next.press('Enter');
  expect(await scrub(200)).toBe(1);
  await expect(whole).toHaveCSS('opacity', '0.2');
  await finish();
  await expect(whole).toBeHidden();
  await next.press('Enter');
  await scrub(200);
  await expect(whole).toHaveCSS('opacity', '0.2');
  await finish();
  await expect(whole).toHaveCSS('opacity', '0.4');

  await next.press('Enter');
  expect(await scrub(200)).toBe(2);
  expect(await opacity(whole)).toBeCloseTo((0.6 + 0.2 / 9) * 0.5, 4);
  await finish();
  await expect(whole).toBeHidden();
  await next.press('Enter');
  await scrub(200);
  await expect(whole).toHaveCSS('opacity', '0.4');
  await finish();
  await expect(whole).toHaveCSS('opacity', '0.8');

  await next.press('Enter');
  await scrub(199);
  await expect(whole).toHaveCSS('opacity', '0.8');
  await scrub(200);
  await expect(whole).toHaveCSS('opacity', '0.4');
  await finish();
  await expect(whole).toHaveCSS('opacity', '0.8');
  await next.press('Enter');
  await expect(surface).toHaveCSS('opacity', '0.45');
  await expect(paragraph).toHaveCSS('opacity', '0.6');
  await next.press('Enter');
  await expect(surface).toHaveCSS('opacity', '0.25');
  await expect(paragraph).toHaveCSS('opacity', '0.6');
  await expect(split).toHaveCSS('opacity', '1');

  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  await expect(whole).toHaveCSS('opacity', '1');
  await expect(surface).toBeHidden();
  await expect(paragraph).toHaveCSS('opacity', '1');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  await play.press('Enter');
  await expect(whole).toHaveCSS('opacity', '0.4');
  expect(await scrub(0)).toBe(0);
});

test('repeats finite behaviors and groups with fractional stops and relative delays', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'repeat.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideAnimationsFixture(base, 'repeat'))
  });
  const shell = page.locator('.pptxv-shell');
  const stage = shell.locator('[data-slide-index="1"] .pptxv-slide-stage');
  const item = (text: string) => stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: text });
  const shape = item('Gradient surface support'), panel = item('Theme style matrix');
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const scrub = (time: number) => stage.evaluate(async (root, ms) => {
    const clocks = root.getAnimations({ subtree: true }).filter(animation => animation.timeline !== null);
    for (const clock of clocks) {
      clock.pause();
      clock.currentTime = ms;
    }
    await Promise.all(clocks.map(clock => clock.ready));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return clocks.map(clock => Number(clock.effect!.getComputedTiming().endTime.toFixed(6)));
  }, time);
  const finish = () => finishSlideAnimations(stage);
  const geometry = () => animatedGeometry(shape);
  await expect(shell.locator('[data-slide-index="0"] .pptxv-slide')).toBeVisible();
  await shell.press('ArrowRight');
  await expect(play).toBeVisible();
  const origin = await geometry();
  await play.press('Enter');
  expect(await scrub(250)).toEqual([500]);
  expect((await geometry()).angle).toBeCloseTo(30, 3);
  await finish();
  expect((await geometry()).angle).toBeCloseTo(60, 3);

  await next.press('Enter');
  expect(await scrub(650)).toEqual([1000]);
  expect((await geometry()).angle).toBeCloseTo(80, 3);
  expect((await animatedGeometry(panel)).scaleX).toBeCloseTo(1.625, 3);
  await scrub(850);
  expect((await geometry()).angle).toBeCloseTo(60, 3);
  expect((await animatedGeometry(panel)).scaleX).toBeCloseTo(1.125, 3);
  await finish();
  expect((await geometry()).angle).toBeCloseTo(60, 3);
  expect((await animatedGeometry(panel)).scaleX).toBeCloseTo(1.5, 3);

  await next.press('Enter');
  expect(await scrub(500)).toEqual([600]);
  let moved = await geometry();
  expect(Math.abs(moved.x - origin.x - 24)).toBeLessThan(0.3);
  expect(Math.abs(moved.y - origin.y - 27)).toBeLessThan(0.3);
  await finish();
  moved = await geometry();
  expect(Math.abs(moved.x - origin.x - 48)).toBeLessThan(0.3);
  expect(Math.abs(moved.y - origin.y - 54)).toBeLessThan(0.3);

  await next.press('Enter');
  expect(await scrub(375)).toEqual([1050]);
  expect((await geometry()).angle).toBeCloseTo(70, 3);
  await scrub(675);
  expect((await geometry()).angle).toBeCloseTo(90, 3);
  await finish();
  expect((await geometry()).angle).toBeCloseTo(120, 3);

  await next.press('Enter');
  expect(await scrub(450)).toEqual([500]);
  await expect(shape).toHaveCSS('opacity', '0.9');
  await finish();
  await expect(shape).toHaveCSS('opacity', '0.8');
  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  await expect(shape).toHaveCSS('opacity', '1');
  expect(Math.abs((await geometry()).x - origin.x)).toBeLessThan(0.3);
  expect((await geometry()).angle).toBeCloseTo(origin.angle, 3);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  await play.press('Enter');
  expect(await scrub(0)).toEqual([]);
  expect((await geometry()).angle).toBeCloseTo(60, 3);

  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(false);
  await play.press('Enter');
  await next.press('Enter');
  expect(await scrub(650)).toEqual([1000]);
  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  expect(await scrub(0)).toEqual([]);
  expect(await stage.evaluate(root => root.getAnimations({ subtree: true }).length)).toBe(0);
  expect((await geometry()).angle).toBeCloseTo(origin.angle, 3);
  expect((await animatedGeometry(panel)).scaleX).toBeCloseTo(1, 3);
});

test('plays embedded animation cues and starts and stops transition loops on navigation', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const fixture = Buffer.from(await buildSlideSoundsFixture(base));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  const external: string[] = [];
  await page.route('https://example.invalid/**', route => { external.push(route.request().url()); return route.abort(); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const starts: Array<{ id: number; delay: number; when: number; duration: number; loop: boolean; volume: number }> = [];
    const stops: Array<{ id: number; when?: number }> = [];
    const observation = { starts, stops, closed: 0 };
    Object.assign(window, { slideSounds: observation });
    const ids = new WeakMap<AudioBufferSourceNode, number>();
    const volumes = new WeakMap<AudioBufferSourceNode, number>();
    const connect = AudioBufferSourceNode.prototype.connect;
    AudioBufferSourceNode.prototype.connect = function(this: AudioBufferSourceNode, ...args: Parameters<typeof connect>) {
      const destination = args[0];
      if (destination instanceof GainNode) volumes.set(this, destination.gain.value);
      return Reflect.apply(connect, this, args);
    } as typeof connect;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) {
      start.apply(this, args);
      const id = starts.length + 1, when = args[0] ?? 0;
      ids.set(this, id);
      starts.push({ id, when, delay: when - this.context.currentTime,
        duration: this.buffer!.duration, loop: this.loop, volume: volumes.get(this) ?? 1 });
    };
    const stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function(...args) {
      stop.apply(this, args);
      stops.push({ id: ids.get(this)!, when: args[0] });
    };
    const close = AudioContext.prototype.close;
    AudioContext.prototype.close = function() {
      observation.closed++;
      return close.call(this);
    };
  });
  type ObservedSound = { starts: Array<{ id: number; delay: number; when: number; duration: number; loop: boolean; volume: number }>;
    stops: Array<{ id: number; when?: number }>; closed: number };
  const sounds = () => page.evaluate(() => (window as unknown as { slideSounds: ObservedSound }).slideSounds);
  const open = () => page.locator('input[type=file]').first().setInputFiles({
    name: 'sounds.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: fixture
  });
  await page.goto('./?view=preview&lang=en');
  await open();
  const shell = page.locator('.pptxv-shell');
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const reset = controls.getByRole('button', { name: 'Reset view' });
  const trigger = shell.locator('[data-slide-index="0"] .pptxv-animation-trigger');
  await expect(play).toBeVisible();
  expect((await sounds()).starts).toEqual([]);

  await play.press('Enter');
  await expect.poll(async () => (await sounds()).starts.length).toBe(1);
  let state = await sounds();
  expect(state.starts[0].delay).toBeGreaterThan(0.08);
  expect(state.starts[0].delay).toBeLessThanOrEqual(0.25);
  expect(state.starts[0].duration).toBeCloseTo(1.8, 2);
  expect(state.starts[0].volume).toBeCloseTo(0.35, 4);
  expect(state.stops[0].when! - state.starts[0].when).toBeCloseTo(1.4, 4);
  await reset.press('Enter');
  expect((await sounds()).stops).toContainEqual({ id: 1, when: undefined });

  await play.press('Enter');
  await expect.poll(async () => (await sounds()).starts.length).toBe(2);
  await next.press('Enter');
  await expect.poll(async () => (await sounds()).starts.length).toBe(3);
  state = await sounds();
  expect(state.stops).toContainEqual({ id: 2, when: undefined });
  expect(Math.abs(state.starts[2].delay)).toBeLessThan(0.06);
  await trigger.press('Enter');
  await expect.poll(async () => (await sounds()).starts.length).toBe(4);
  await trigger.press('Enter');
  expect((await sounds()).stops.filter(stop => stop.id === 4)).toEqual([]);

  const loopOnSlideTwo = async () => {
    await shell.press('ArrowRight');
    await expect(shell.locator('[data-slide-index="1"] .pptxv-slide')).toBeVisible();
    await expect.poll(async () => (await sounds()).starts.at(-1)?.loop).toBe(true);
    return (await sounds()).starts.at(-1)!;
  };
  const loop = await loopOnSlideTwo();
  expect(loop.id).toBe(5);
  expect(loop.duration).toBeCloseTo(0.8, 2);
  state = await sounds();
  expect(state.stops).toContainEqual({ id: 3, when: undefined });
  expect(state.stops).toContainEqual({ id: 4, when: undefined });
  await shell.press('ArrowRight');
  await expect.poll(async () => (await sounds()).stops.some(stop => stop.id === loop.id)).toBe(true);
  await shell.press('ArrowLeft');
  await expect.poll(async () => (await sounds()).starts.length).toBe(6);
  await open();
  await expect(play).toBeVisible();
  await expect.poll(async () => (await sounds()).closed).toBe(1);
  expect((await sounds()).stops).toContainEqual({ id: 6, when: undefined });
  expect(external).toEqual([]);
});

test('animates authored fill, line and paragraph colors and restores the original paint', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'colors.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideColorsFixture(base))
  });
  const shell = page.locator('.pptxv-shell');
  const stageFor = (index: number) => shell.locator(`[data-slide-index="${index}"] .pptxv-slide-stage`);
  let stage = stageFor(0);
  const item = (text: string) => stage.locator('.pptxv-slide > .pptxv-item').filter({ hasText: text });
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const reset = controls.getByRole('button', { name: 'Reset view' });
  const finish = () => finishSlideAnimations(stage);
  const scrub = async (time: number) => {
    expect(await scrubSlideAnimations(stage, time)).toBe(1);
    await stage.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  };
  const paragraph = (index: number) => item('Theme colors, placeholder inheritance')
    .locator('.pptxv-paragraph').nth(index).locator('.pptxv-run').first();
  await expect(play).toBeVisible();
  const firstColor = await paragraph(0).evaluate(element => getComputedStyle(element).color);
  const secondColor = await paragraph(1).evaluate(element => getComputedStyle(element).color);
  await play.press('Enter');
  await finish();
  await expect(paragraph(0)).toHaveCSS('color', firstColor);
  await expect(paragraph(1)).toHaveCSS('color', secondColor);
  await next.press('Enter');
  await finish();
  await expect(paragraph(0)).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(paragraph(1)).toHaveCSS('color', secondColor);
  await next.press('Enter');
  await finish();
  await expect(paragraph(0)).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(paragraph(1)).toHaveCSS('color', 'rgb(0, 116, 0)');
  await reset.press('Enter');
  await expect(paragraph(0)).toHaveCSS('color', firstColor);

  await shell.press('ArrowRight');
  stage = stageFor(1);
  const picture = item('Picture fill support').locator('.pptxv-shape-svg > [fill]');
  const outline = item('Theme style matrix').locator('.pptxv-shape-svg > [stroke]');
  const gradient = item('Gradient surface support');
  const basePicture = await picture.evaluate(element => getComputedStyle(element).fill);
  const baseLine = await outline.evaluate(element => getComputedStyle(element).stroke);
  const baseGradient = await gradient.evaluate(element => getComputedStyle(element).backgroundImage);
  expect(basePicture).toContain('url(');
  expect(baseGradient).toContain('gradient(');
  await play.press('Enter');
  await finish();
  await expect(picture).toHaveCSS('fill', 'rgb(255, 122, 89)');
  await next.press('Enter');
  await scrub(200);
  await expect(outline).toHaveCSS('stroke', 'rgb(64, 96, 128)');
  await finish();
  await expect(outline).toHaveCSS('stroke', 'rgb(96, 128, 160)');

  await next.press('Enter');
  await finish();
  await expect(gradient).toHaveCSS('background-image', 'none');
  await expect(gradient).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await next.press('Enter');
  await scrub(200);
  await expect(gradient).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  await finish();
  await expect(gradient).toHaveCSS('background-color', 'rgb(0, 255, 0)');
  await next.press('Enter');
  await finish();
  await expect(gradient).toHaveCSS('background-color', 'rgb(85, 255, 128)');
  for (let step = 0; step < 2; step++) {
    await next.press('Enter');
    await finish();
    await expect(gradient).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  await next.press('Enter');
  await finish();
  await expect(gradient).toHaveCSS('background-color', 'rgb(0, 102, 255)');
  await reset.press('Enter');
  await expect(picture).toHaveCSS('fill', basePicture);
  await expect(outline).toHaveCSS('stroke', baseLine);
  await expect(gradient).toHaveCSS('background-image', baseGradient);
});

test('animates paragraph ranges while keeping the text box and its layout intact', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'paragraph-builds.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideAnimationsFixture(base, 'paragraphs'))
  });
  const shell = page.locator('.pptxv-shell');
  const controls = shell.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const item = shell.locator('[data-slide-index="0"] .pptxv-slide > .pptxv-item').filter({ hasText: 'Inherited master body style.' });
  const paragraphs = item.locator('.pptxv-paragraph');
  const detailsLink = item.getByRole('link', { name: 'Open preview documentation', includeHidden: true });
  const assetBox = () => paragraphs.nth(2).evaluate(element => {
    const box = element.getBoundingClientRect();
    return [box.top - element.closest('.pptxv-item')!.getBoundingClientRect().top, box.height];
  });
  const scrub = (time: number) => item.evaluate(async (element, ms) => {
    const animations = element.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = ms;
    }
    await Promise.all(animations.map(animation => animation.ready));
    return animations.length;
  }, time);
  await expect(play).toBeVisible();
  let originalBox: number[] = [];
  await expect.poll(async () => {
    originalBox = await assetBox();
    return originalBox[1];
  }).toBeGreaterThan(0);
  await play.press('Enter');
  expect(await scrub(200)).toBe(3);
  await expect(paragraphs.nth(0)).toHaveCSS('opacity', '0.5');
  await expect(paragraphs.nth(1)).toHaveCSS('opacity', '0.5');
  await expect(paragraphs.nth(2)).toBeVisible();
  (await assetBox()).forEach((value, index) => expect(value).toBeCloseTo(originalBox[index], 2));
  await expect(paragraphs.nth(4)).toBeHidden();
  expect(await scrub(700)).toBe(3);
  await expect(paragraphs.nth(3)).toHaveCSS('clip-path', /50%/);
  expect(await scrub(850)).toBe(3);
  await expect(paragraphs.nth(3)).toBeHidden();
  await expect(item).toBeVisible();
  await next.press('Enter');
  await expect(detailsLink).toBeVisible();
  await expect(paragraphs.nth(4)).toBeVisible();
  await next.press('Enter');
  expect(await scrub(300)).toBe(2);
  await expect(item).toBeHidden();
  expect(await paragraphs.nth(0).evaluate(element => element.checkVisibility())).toBe(false);
  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  await expect(play).toBeFocused();
  await expect(paragraphs.nth(0)).toBeVisible();
  await expect(detailsLink).toBeVisible();
  await expect(item).toBeVisible();
});

test('builds rich text by word and grapheme in authored order without moving the text', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  // Keep font relayout out of the geometry comparison while animation playback defers it.
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'text-builds.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlideAnimationsFixture(base, 'text'))
  });
  const controls = page.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const reset = controls.getByRole('button', { name: 'Reset view' });
  const item = page.locator('.pptxv-slide > .pptxv-item').filter({ hasText: 'Inherited master body style.' });
  const paragraphs = item.locator('.pptxv-paragraph');
  const link = paragraphs.nth(3).locator('a');
  const fragment = (paragraph: number, text: string) =>
    paragraphs.nth(paragraph).locator('.pptxv-animation-text').getByText(text, { exact: true });
  const bounds = () => item.evaluate(element => {
    const itemBox = element.getBoundingClientRect();
    return Array.from(element.querySelectorAll('.pptxv-paragraph'), paragraph => {
      const { x, y, width, height } = paragraph.getBoundingClientRect();
      return [x - itemBox.x, y - itemBox.y, width, height];
    });
  });
  const scrub = (time: number) => item.evaluate(async (element, ms) => {
    const animations = element.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = ms;
    }
    await Promise.all(animations.map(animation => animation.ready));
  }, time);

  await expect(link).toHaveAccessibleName('Open preview documentation');
  const href = await link.getAttribute('href');
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  const original = await bounds();
  await play.press('Enter');
  await scrub(250);
  await expect(fragment(3, 'documentation')).toHaveCSS('opacity', '0.625');
  await expect(fragment(3, 'preview')).toHaveCSS('opacity', '0.125');
  await expect(fragment(3, 'Open')).toBeHidden();
  await expect(fragment(0, 'Theme')).toBeVisible();
  await expect(paragraphs.nth(2)).toBeVisible();
  await scrub(650);
  await expect(fragment(0, 'Theme')).toBeHidden();
  await expect(paragraphs.nth(0)).toBeVisible();

  await next.press('Enter');
  await scrub(300);
  await expect(fragment(5, '中')).toBeVisible();
  await expect(fragment(5, '👩‍💻')).toBeVisible();
  await expect(fragment(5, 'e\u0301')).toBeHidden();
  await expect(fragment(5, '字')).toBeHidden();
  const runs = paragraphs.nth(11).locator('.pptxv-run:not(.pptxv-run--bullet)');
  await expect(runs.nth(0)).toHaveCSS('opacity', '0.75');
  await expect(runs.nth(1)).toHaveCSS('opacity', '0.75');
  await expect(link).toHaveAccessibleName('Open preview documentation');
  await expect(link).toHaveAttribute('href', href!);
  for (const [index, box] of (await bounds()).entries()) {
    box.forEach((value, axis) => expect(Math.abs(value - original[index][axis]), `paragraph ${index}, dimension ${axis}`).toBeLessThan(1));
  }

  await reset.press('Enter');
  await expect(play).toBeFocused();
  await expect(item.locator('.pptxv-animation-text')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await play.press('Enter');
  await expect(fragment(3, 'Open')).toBeVisible();
  await expect(fragment(0, 'Theme')).toBeHidden();
  await next.press('Enter');
  await expect(fragment(5, 'e\u0301')).toBeVisible();
  await expect(fragment(5, '字')).toBeVisible();
  expect(await item.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
});

test('paints custom chart point labels with multiline text and skips deleted labels', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview&lang=en');
  for (const direction of ['col', 'bar'] as const) {
    const fixture = await buildChartPointLabelsFixture(base, direction);
    await page.locator('input[type=file]').first().setInputFiles({
      name: `${direction}-point-labels.pptx`, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(fixture)
    });
    const chart = page.locator('.pptxv-chart-svg');
    const labels = chart.locator('.pptxv-chart-data-label');
    await expect(labels).toHaveCount(3);
    await expect(labels.nth(0)).toHaveAttribute('text-anchor', direction === 'col' ? 'middle' : 'start');
    await expect(labels.nth(0)).toHaveText('Value 9.5!');
    const styledRun = labels.nth(0).locator('tspan tspan').first();
    await expect(styledRun).toHaveCSS('fill', 'rgb(189, 49, 13)');
    await expect(styledRun).toHaveCSS('font-weight', '700');
    await expect(styledRun).toHaveCSS('text-decoration-line', 'underline');
    await expect(labels.nth(1).locator(':scope > tspan')).toHaveText(['Mar / Products', 'Cached cell', 'Final line']);
    await expect(labels.nth(2)).toHaveText('10.0');
    await expect(chart.locator('.pptxv-chart-bar[data-category-index="1"]')).toBeVisible();
    const geometry = () => chart.evaluate(svg => {
      const label = (index: number) => svg.querySelector<SVGTextElement>(`.pptxv-chart-data-label[data-category-index="${index}"]`)!;
      const box = (element: SVGGraphicsElement) => {
        const { x, y, width, height } = element.getBBox();
        return { x, y, width, height };
      };
      const bar = (index: number) => box(svg.querySelector<SVGRectElement>(`.pptxv-chart-bar[data-category-index="${index}"]`)!);
      return {
        outside: box(label(0)), endBar: bar(0), centerBar: bar(2),
        rows: [...label(2).children].map(row => Number(row.getAttribute('y'))),
        center: { x: Number(label(2).getAttribute('x')), y: Number(label(2).getAttribute('y')) }
      };
    });
    await expect.poll(async () => {
      const { outside, endBar } = await geometry();
      return direction === 'col' ? endBar.y - outside.y - outside.height : outside.x - endBar.x - endBar.width;
    }).toBeGreaterThan(0);
    const { centerBar, center, rows } = await geometry();
    expect(center.x).toBeCloseTo(centerBar.x + centerBar.width / 2, 2);
    expect(center.y).toBeCloseTo(centerBar.y + centerBar.height / 2, 2);
    expect(rows[0]).toBeLessThan(rows[1]);
    expect(rows[1]).toBeLessThan(rows[2]);
  }
});

for (const kind of ['column', 'line'] as const) {
  test(`draws ${kind} chart label boxes at their saved sizes and manual positions`, async ({ page }) => {
    const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
    await page.goto('./?view=preview&lang=en');
    const chart = page.locator('.pptxv-chart-svg');
    const open = async (shifted: boolean) => {
      await page.locator('input[type=file]').first().setInputFiles({
        name: `${kind}-label-layout-${shifted}.pptx`, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        buffer: Buffer.from(await buildChartLabelLayoutFixture(base, kind, shifted))
      });
      await expect(chart.locator('.pptxv-chart-data-label')).toHaveText(['6', '3', '4']);
    };
    const geometry = () => chart.evaluate(svg => {
      const { width, height } = (svg as SVGSVGElement).viewBox.baseVal;
      const measure = (category: number) => {
        const label = svg.querySelector<SVGTextElement>(`.pptxv-chart-data-label[data-category-index="${category}"]`)!;
        const rect = label.parentElement!.querySelector<SVGRectElement>('.pptxv-chart-label-background')!;
        const [x, y] = rect.getAttribute('transform')!.match(/[-\d.]+/g)!.map(Number);
        return {
          x, y, w: Number(rect.getAttribute('width')), h: Number(rect.getAttribute('height')),
          textX: Number(label.getAttribute('x')), textY: Number(label.getAttribute('y'))
        };
      };
      return { width, height, first: measure(0), edge: measure(2) };
    });
    await open(false);
    const automatic = await geometry();
    await open(true);
    await expect.poll(async () => (await geometry()).first.x - automatic.first.x).toBeCloseTo(automatic.width * -0.06, 2);
    const moved = await geometry();
    const { width, height, first, edge } = moved;
    expect(first.w).toBeCloseTo(width * 0.2, 2);
    expect(first.h).toBeCloseTo(height * 0.13, 2);
    expect(first.x - automatic.first.x).toBeCloseTo(width * -0.06, 2);
    expect(first.y - automatic.first.y).toBeCloseTo(height * 0.05, 2);
    expect(first.textX - first.x - first.w / 2).toBeCloseTo(2, 2);
    expect(first.textY - first.y - first.h / 2).toBeCloseTo(0, 2);
    expect(edge.x).toBeCloseTo(width * 0.44, 2);
    expect(edge.y).toBeCloseTo(height * 0.12, 2);
    expect(edge.w).toBeCloseTo(width * 0.2, 2);
    expect(edge.h).toBeCloseTo(height * 0.14, 2);
    const boxes = chart.locator('.pptxv-chart-label-background');
    await expect(boxes).toHaveCount(2);
    await expect(boxes.first()).toHaveCSS('stroke', 'rgb(255, 255, 0)');
    await expect(boxes.first()).toHaveCSS('stroke-width', '2.4px');
    await expect(boxes.first()).toHaveCSS('fill', 'rgba(18, 52, 86, 0.6)');
    await expect(boxes.last()).toHaveAttribute('fill', /^url\(#pptx-chart-\d+-fill-gradient\)$/);
  });
}

test('wraps a moved pie label inside its box and connects it to its slice', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'pie-labels.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildCircularChartLabelsFixture(base, 'pie'))
  });
  const chart = page.locator('.pptxv-chart-svg');
  const label = chart.locator('.pptxv-chart-data-label[data-category-index="0"]');
  await expect(label.locator(':scope > tspan')).toHaveText(['Revenue', 'total $7,000']);
  await expect(label.locator('tspan tspan').first()).toHaveCSS('font-weight', '700');
  const other = chart.locator('.pptxv-chart-data-label[data-category-index="1"]');
  await expect(other.locator(':scope > tspan')).toHaveText(['-2000', '20.00%']);
  await expect(chart.locator('.pptxv-chart-data-label')).toHaveCount(2);
  await expect(chart.locator('.pptxv-chart-slice')).toHaveCount(3);
  const leader = chart.locator('.pptxv-chart-label-leader');
  await expect(leader).toHaveCount(1);
  await expect(leader).toHaveCSS('stroke', 'rgb(88, 34, 135)');
  await expect(leader).toHaveCSS('stroke-width', '2px');
  await expect(leader).toHaveAttribute('stroke-dasharray', /\d/);
  const geometry = await chart.evaluate(svg => {
    const box = svg.querySelector<SVGRectElement>('.pptxv-chart-label-background')!;
    const line = svg.querySelector<SVGLineElement>('.pptxv-chart-label-leader')!;
    const [left, top] = box.getAttribute('transform')!.match(/[-\d.]+/g)!.map(Number);
    const [fromX, fromY, toX, toY] = ['x1', 'y1', 'x2', 'y2'].map(key => Number(line.getAttribute(key)));
    const height = Number(box.getAttribute('height'));
    const slice = svg.querySelector<SVGPathElement>('.pptxv-chart-slice[data-category-index="0"]')!;
    const path = slice.getAttribute('d')!;
    const radius = Number(path.match(/ A ([.\d]+)/)![1]);
    const [, cx, cy] = path.match(/ L ([.\d]+) ([.\d]+) Z/)!;
    return { left, top, height, fromX, fromY, toX, toY, cx: Number(cx), cy: Number(cy), radius };
  });
  expect(Math.hypot(geometry.fromX - geometry.cx, geometry.fromY - geometry.cy)).toBeCloseTo(geometry.radius, 2);
  expect(geometry.toX).toBeCloseTo(geometry.left, 2);
  expect(geometry.toY).toBeGreaterThanOrEqual(geometry.top);
  expect(geometry.toY).toBeLessThanOrEqual(geometry.top + geometry.height);
});

test('keeps dense pie labels apart while preserving the saved label position', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview&lang=en');
  const chart = page.locator('.pptxv-chart-svg');
  const fixed = chart.locator('.pptxv-chart-data-label[data-category-index="3"]');
  const open = async (manualOnly: boolean) => {
    await page.locator('input[type=file]').first().setInputFiles({
      name: `pie-placement-${manualOnly}.pptx`, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(await buildDensePieLabelsFixture(base, manualOnly))
    });
    await expect(chart.locator('.pptxv-chart-data-label')).toHaveCount(manualOnly ? 1 : 8);
  };
  await open(false);
  await expect(fixed).toHaveText('Field service');
  const saved = await fixed.getAttribute('x');
  const top = await fixed.getAttribute('y');
  expect(await chart.locator('.pptxv-chart-label-leader').count()).toBeGreaterThan(1);
  await expect.poll(() => chart.evaluate(svg => {
    const { width, height } = (svg as SVGSVGElement).viewBox.baseVal;
    const boxes = [...svg.querySelectorAll<SVGTextElement>('.pptxv-chart-data-label')].map(label => label.getBBox());
    const clipped = boxes.some(box => box.width <= 0 || box.x < 0 || box.y < 0 ||
      box.x + box.width > width || box.y + box.height > height);
    const intersects = boxes.some((box, index) => boxes.slice(0, index).some(other =>
      box.x < other.x + other.width && other.x < box.x + box.width &&
      box.y < other.y + other.height && other.y < box.y + box.height));
    return { clipped, intersects };
  })).toEqual({ clipped: false, intersects: false });
  await open(true);
  await expect(fixed).toHaveAttribute('x', saved!);
  await expect(fixed).toHaveAttribute('y', top!);
});

test('builds chart grids, series, categories and individual points in authored click order', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  const fixture = await buildSlideAnimationsFixture(await buildChartAnimationDataFixture(base, 'column'), 'chart');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'chart-builds.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(fixture)
  });
  const chart = page.locator('.pptxv-chart-svg');
  const controls = page.getByRole('group', { name: 'Slide animations' });
  const play = controls.getByRole('button', { name: 'Play', exact: true });
  const next = controls.getByRole('button', { name: 'Next effect' });
  const mark = (series: number, category: number, label = false) => chart.locator(
    `.${label ? 'pptxv-chart-data-label' : 'pptxv-chart-bar'}[data-series-index="${series}"][data-category-index="${category}"]`
  );
  const legend = chart.locator('.pptxv-chart-legend');
  await expect(mark(0, 0)).toBeVisible();
  await play.press('Enter');
  await expect(legend).toBeVisible();
  await expect(chart.locator('.pptxv-chart-gridline').first()).toHaveCSS('visibility', 'visible');
  await expect(mark(0, 0)).toHaveCSS('visibility', 'hidden');
  await expect(mark(1, 0, true)).toHaveCSS('visibility', 'hidden');
  await next.press('Enter');
  const animated = await chart.evaluate(async svg => {
    const animations = svg.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 200;
    }
    await Promise.all(animations.map(animation => animation.ready));
    return animations.length;
  });
  expect(animated).toBe(8);
  await expect(mark(1, 0)).toHaveCSS('opacity', '0.5');
  const labelBox = mark(1, 0, true).locator('..');
  await expect(labelBox).toHaveCSS('opacity', '0.5');
  await expect(labelBox.locator('.pptxv-chart-label-background')).toHaveCSS('fill', 'rgb(244, 204, 85)');
  await expect(mark(0, 0)).toHaveCSS('visibility', 'hidden');
  await expect(legend).toHaveCSS('opacity', '1');
  await next.press('Enter');
  await expect(mark(0, 2)).toBeVisible();
  await expect(mark(0, 2, true)).toBeVisible();
  await expect(mark(0, 3)).toHaveCSS('visibility', 'hidden');
  await next.press('Enter');
  await expect(mark(0, 3)).toBeVisible();
  await expect(mark(0, 1)).toHaveCSS('visibility', 'hidden');
  await next.press('Enter');
  await expect(mark(0, 1)).toBeVisible();
  await expect(mark(0, 0)).toHaveCSS('visibility', 'hidden');
  await next.press('Enter');
  await expect(mark(0, 0)).toBeVisible();
  await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
  await expect(play).toBeFocused();
  await expect(mark(0, 0)).toBeVisible();
});

for (const kind of ['line', 'area'] as const) {
  test(`paints only the active ${kind} chart categories while preserving the continuous path`, async ({ page }) => {
    const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
    const fixture = await buildSlideAnimationsFixture(await buildChartAnimationDataFixture(base, kind), 'path-chart');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('./?view=preview&lang=en');
    await page.locator('input[type=file]').first().setInputFiles({
      name: `${kind}-category-builds.pptx`, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(fixture)
    });
    const chart = page.locator('.pptxv-chart-svg');
    const controls = page.getByRole('group', { name: 'Slide animations' });
    const play = controls.getByRole('button', { name: 'Play', exact: true });
    const next = controls.getByRole('button', { name: 'Next effect' });
    const path = chart.locator(`.pptxv-chart-${kind}[data-series-index="0"]`);
    const band = (series: number, category: number) =>
      chart.locator(`mask rect[data-series-index="${series}"][data-category-index="${category}"]`);
    const areaLabel = (series: number, category: number) =>
      chart.locator(`.pptxv-chart-data-label[data-series-index="${series}"][data-category-index="${category}"]`);
    const greenAt = async (category: number) => {
      const { x, y } = await path.evaluate((node, { category, kind }) => {
        const path = node as SVGPathElement;
        const rect = path.parentElement!.querySelector(`mask rect[data-series-index="0"][data-category-index="${category}"]`)!;
        const middle = Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) / 2;
        const box = path.getBBox();
        let point = new DOMPoint(middle, box.y);
        if (kind === 'area') {
          while (point.y < box.y + box.height && !path.isPointInFill(point)) point.y += 1;
          point.y += 7;
        } else {
          const length = path.getTotalLength();
          let distance = Infinity;
          for (let offset = 0; offset <= length; offset += 1) {
            const sample = path.getPointAtLength(offset);
            if (Math.abs(sample.x - middle) < distance) {
              point = sample;
              distance = Math.abs(sample.x - middle);
            }
          }
        }
        const { x, y } = point.matrixTransform(path.getScreenCTM()!);
        return { x, y };
      }, { kind, category });
      return countNearbyPixels(page, x, y, [20, 121, 53], 20, true);
    };

    await expect(play).toBeVisible();
    const data = await path.getAttribute('d');
    expect(await path.getAttribute('mask')).toBeNull();
    expect(await greenAt(2)).toBeGreaterThan(5);
    expect(await greenAt(3)).toBeGreaterThan(5);
    await play.press('Enter');
    expect(await greenAt(2)).toBe(0);
    expect(await greenAt(3)).toBe(0);
    if (kind === 'area') await expect(areaLabel(0, 2)).toHaveCSS('visibility', 'hidden');
    await expect(chart.locator('.pptxv-chart-legend')).toBeVisible();

    await next.press('Enter');
    await chart.evaluate(async element => {
      const running = element.getAnimations({ subtree: true });
      for (const animation of running) {
        animation.pause();
        animation.currentTime = 200;
      }
      await Promise.all(running.map(animation => animation.ready));
    });
    await expect(band(0, 2)).toHaveCSS('opacity', '0.5');
    await expect(band(1, 2)).toHaveCSS('opacity', '0.5');
    if (kind === 'area') await expect(areaLabel(0, 2)).toHaveCSS('opacity', '0.5');
    await next.press('Enter');
    await expect(band(0, 3)).toHaveCSS('visibility', 'visible');
    expect(await greenAt(2)).toBeGreaterThan(5);
    expect(await greenAt(3)).toBeGreaterThan(5);
    if (kind === 'line') await expect(chart.locator('.pptxv-chart-marker[data-series-index="1"][data-category-index="3"]'))
      .toHaveCSS('visibility', 'hidden');
    if (kind === 'area') {
      await expect(areaLabel(0, 3)).toHaveCSS('visibility', 'visible');
      await expect(areaLabel(1, 3)).toHaveCSS('visibility', 'hidden');
    }
    await next.press('Enter');
    await expect(chart.locator('mask rect[style*="hidden"]')).toHaveCount(0);

    await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
    expect(await path.getAttribute('mask')).toBeNull();
    await expect(path).toHaveAttribute('d', data!);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await play.press('Enter');
    await next.press('Enter');
    expect(await greenAt(2)).toBeGreaterThan(5);
    expect(await greenAt(3)).toBe(0);
    expect(await chart.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
  });
}

for (const blanks of ['gap', 'span'] as const) {
  test(`builds connected scatter points in data order with ${blanks} blanks`, async ({ page }) => {
    const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
    const fixture = await buildSlideAnimationsFixture(await buildScatterChartFixture(base, blanks), 'scatter-chart');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('./?view=preview&lang=en');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'scatter-builds.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(fixture)
    });
    const chart = page.locator('.pptxv-chart-svg');
    const controls = page.getByRole('group', { name: 'Slide animations' });
    const play = controls.getByRole('button', { name: 'Play', exact: true });
    const next = controls.getByRole('button', { name: 'Next effect' });
    const source = chart.locator('[data-chart-line-build-source]');
    const build = chart.locator('[data-chart-line-build]');
    const part = (point: number) => build.locator(`path[data-category-index="${point}"]`);
    const marker = (series: number, point: number) =>
      chart.locator(`.pptxv-chart-marker[data-series-index="${series}"][data-category-index="${point}"]`);
    const scrubFade = () => chart.evaluate(async svg => {
      const animations = svg.getAnimations({ subtree: true });
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = 200;
      }
      await Promise.all(animations.map(animation => animation.ready));
    });
    const blueAt = async (point: number) => {
      const { x, y } = await part(point).evaluate(node => {
        const path = node as SVGPathElement;
        const location = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
        return { x: location.x, y: location.y };
      });
      return countNearbyPixels(page, x, y, [40, 85, 170], 45, true);
    };
    await expect(play).toBeVisible();
    const data = await source.getAttribute('d');
    await expect(build).toHaveAttribute('display', 'none');
    await play.press('Enter');
    await expect(source).toHaveAttribute('display', 'none');
    expect(await blueAt(1)).toBe(0);
    expect(await blueAt(2)).toBe(0);
    const { deviation, runs } = await build.evaluate(element => {
      const source = element.previousElementSibling as SVGPathElement;
      let length = 0, deviation = 0;
      source.removeAttribute('display');
      try {
        const runs = [...element.children].map(run => [...run.querySelectorAll('path')].map(path => {
          const size = path.getTotalLength();
          for (const fraction of [0.2, 0.5, 0.8]) {
            const point = path.getPointAtLength(size * fraction);
            const original = source.getPointAtLength(length + size * fraction);
            deviation = Math.max(deviation, Math.hypot(point.x - original.x, point.y - original.y));
          }
          length += size;
          return [Number(path.getAttribute('stroke-dashoffset')), size];
        }));
        return { deviation, runs };
      } finally {
        source.setAttribute('display', 'none');
      }
    });
    expect(deviation).toBeLessThan(0.4);
    expect(runs.map(run => run.length)).toEqual(blanks === 'gap' ? [3, 2] : [5]);
    for (const run of runs) {
      let expectedOffset = 0;
      for (const [offset, length] of run) {
        expect(offset).toBeCloseTo(expectedOffset, 4);
        expectedOffset += length;
      }
    }

    await next.press('Enter');
    await scrubFade();
    await expect(part(2)).toHaveCSS('opacity', '0.5');
    await expect(marker(0, 2)).toHaveCSS('opacity', '0.5');
    await expect(part(1)).toHaveCSS('visibility', 'hidden');
    await expect(marker(0, 1)).toHaveCSS('visibility', 'hidden');
    await next.press('Enter');
    await expect(part(1)).toHaveCSS('visibility', 'visible');
    await expect(part(4)).toHaveCSS('visibility', 'visible');
    expect(await blueAt(1)).toBeGreaterThan(0);
    expect(await blueAt(2)).toBeGreaterThan(0);
    await expect(marker(1, 0)).toHaveCSS('visibility', 'hidden');
    await next.press('Enter');
    await expect(marker(1, 0)).toHaveCSS('visibility', 'visible');
    await next.press('Enter');
    await expect(build).toHaveAttribute('display', 'none');
    await expect(source).toBeVisible();
    await next.press('Enter');
    await scrubFade();
    await expect(part(2)).toHaveCSS('opacity', '0.5');
    await expect(part(1)).toHaveCSS('opacity', '1');
    await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
    await expect(build).toHaveAttribute('display', 'none');
    await expect(source).toHaveAttribute('d', data!);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await play.press('Enter');
    await next.press('Enter');
    expect(await blueAt(2)).toBeGreaterThan(0);
    expect(await blueAt(1)).toBe(0);
    expect(await chart.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
  });
}

for (const [style, blanks] of [['marker', 'gap'], ['marker', 'span'], ['filled', 'span']] as const) {
  test(`animates ${style} radar points with ${blanks} blanks`, async ({ page }) => {
    const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
    const fixture = await buildSlideAnimationsFixture(await buildRadarChartFixture(base, style, blanks), 'radar-chart');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('./?view=preview&lang=en');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'radar-builds.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(fixture)
    });
    const chart = page.locator('.pptxv-chart-svg');
    const controls = page.getByRole('group', { name: 'Slide animations' });
    const play = controls.getByRole('button', { name: 'Play', exact: true });
    const next = controls.getByRole('button', { name: 'Next effect' });
    const measured = chart.locator('.pptxv-chart-radar[data-series-index="0"]');
    const outline = measured.locator('xpath=following-sibling::*[1]');
    const part = (series: number, point: number) => chart.locator(
      `${style === 'filled' ? 'mask' : '[data-chart-line-build]'} path[data-series-index="${series}"][data-category-index="${point}"]`
    );
    const marker = (point: number) => chart.locator(`.pptxv-chart-marker[data-series-index="0"][data-category-index="${point}"]`);
    const label = (point: number) => chart.locator(`.pptxv-chart-data-label[data-series-index="0"][data-category-index="${point}"]`);
    const scrubFade = () => chart.evaluate(async svg => {
      const animations = svg.getAnimations({ subtree: true });
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = 200;
      }
      await Promise.all(animations.map(animation => animation.ready));
    });
    const fillPixel = async () => {
      const points = await measured.evaluate(path => {
        const axis = path.closest('svg')!.querySelector<SVGLineElement>('line[data-axis="radial"]')!;
        const radius = axis.y1.baseVal.value - axis.y2.baseVal.value;
        const screen = (path as SVGPathElement).getScreenCTM()!;
        return [0.06, 0.075, 0.09].flatMap(dx => [0.57, 0.60, 0.63].map(dy => {
          const { x, y } = new DOMPoint(axis.x1.baseVal.value + radius * dx, axis.y1.baseVal.value - radius * dy).matrixTransform(screen);
          return { x, y };
        }));
      });
      const pixels = await readViewportPixels(page, points);
      return [0, 1, 2].map(channel => pixels.map(pixel => pixel[channel]).sort((a, b) => a - b)[4]);
    };
    const readFill = () => measured.evaluate(path => {
      const fill = path.getAttribute('fill');
      if (!fill?.startsWith('url(#')) return fill;
      const gradient = (path as SVGPathElement).ownerSVGElement!.querySelector(fill.slice(4, -1))!;
      return gradient.outerHTML.replace(/ id="[^"]+"/, '');
    });
    const expectFillColor = async (expected: number[]) => {
      const sampled = await fillPixel();
      sampled.forEach((channel, index) => expect(Math.abs(channel - expected[index])).toBeLessThanOrEqual(5));
    };
    await expect(play).toBeVisible();
    const data = await measured.getAttribute('d');
    const fill = await readFill();
    const expectedColor = style === 'filled' ? await fillPixel() : undefined;
    if (expectedColor) expect(expectedColor[2] - expectedColor[0]).toBeGreaterThan(25);
    await play.press('Enter');
    await expect(marker(0)).toHaveCSS('visibility', 'hidden');
    await expect(label(0)).toHaveCSS('visibility', 'hidden');
    if (style === 'filled') await expect(measured).toHaveAttribute('mask', /^url\(#pptx-chart-build-/);
    const blankColor = style === 'filled' ? await fillPixel() : undefined;
    if (expectedColor && blankColor) expect(blankColor[0] - expectedColor[0]).toBeGreaterThan(50);
    if (style === 'marker') {
      await expect(measured).toHaveAttribute('display', 'none');
      const geometry = await outline.evaluate(element => {
        const source = element.previousElementSibling as SVGPathElement;
        source.removeAttribute('display');
        try {
          let length = 0;
          let error = 0;
          for (const path of element.querySelectorAll<SVGPathElement>('path')) {
            const size = path.getTotalLength();
            error = Math.max(error, Math.abs(Number(path.getAttribute('stroke-dashoffset')) - length));
            length += size;
          }
          return { lengthError: length - source.getTotalLength(), dashError: error };
        } finally {
          source.setAttribute('display', 'none');
        }
      });
      expect(geometry.lengthError).toBeCloseTo(0, 3);
      expect(geometry.dashError).toBeCloseTo(0, 4);
    }

    await next.press('Enter');
    await scrubFade();
    for (const piece of await part(0, 0).all()) await expect(piece).toHaveCSS('opacity', '0.5');
    await expect(marker(0)).toHaveCSS('opacity', '0.5');
    await expect(label(0)).toHaveCSS('opacity', '0.5');
    if (expectedColor && blankColor) {
      const [blended] = await fillPixel();
      const opacity = (blankColor[0] - blended) / (blankColor[0] - expectedColor[0]);
      expect(opacity).toBeGreaterThan(0.35);
      expect(opacity).toBeLessThan(0.65);
    }
    await next.press('Enter');
    await expect(part(0, 3)).toHaveCSS('visibility', 'visible');
    await expect(part(1, 3)).toHaveCount(0);
    await expect(part(1, 2)).toHaveCSS('visibility', 'visible');
    await expect(label(3)).toHaveCSS('visibility', 'visible');
    await next.press('Enter');
    if (style === 'marker') await expect(outline).toHaveAttribute('display', 'none');
    else if (expectedColor) {
      expect(await measured.getAttribute('mask')).toBeNull();
      await expectFillColor(expectedColor);
    }
    await expect(measured).toBeVisible();

    await next.press('Enter');
    await scrubFade();
    for (const piece of await part(0, 0).all()) await expect(piece).toHaveCSS('opacity', '0.5');
    await expect(label(0)).toHaveCSS('opacity', '0.5');
    if (style === 'filled') await expect(measured).toHaveAttribute('mask', /^url\(#pptx-chart-build-/);
    await chart.evaluate(svg => svg.getAnimations({ subtree: true }).forEach(animation => animation.finish()));
    await expect(marker(0)).toHaveCSS('visibility', 'hidden');
    await expect(label(0)).toHaveCSS('visibility', 'hidden');
    if (blankColor) await expectFillColor(blankColor);
    await controls.getByRole('button', { name: 'Reset view' }).press('Enter');
    await expect(measured).toHaveAttribute('d', data!);
    expect(await readFill()).toEqual(fill);
    expect(await measured.getAttribute('mask')).toBeNull();
    await expect(label(0)).toHaveCSS('visibility', 'visible');
    if (expectedColor) await expectFillColor(expectedColor);
  });
}

test('plays authored slide transitions, falls back to a compatible wipe, and clears motion on navigation', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const fixture = Buffer.from(await buildSlideTransitionsFixture(base));
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  const input = page.locator('input[type=file]').first();
  await input.setInputFiles({ name: 'slide-transitions.pptx', mimeType, buffer: fixture });
  const shell = page.locator('.pptxv-shell');
  const stage = (index: number) => shell.locator(`.pptxv-slide-shell[data-slide-index="${index}"] .pptxv-slide-stage`);
  const transitionLayer = '.pptxv-slide-transition';
  const backdrop = shell.locator(transitionLayer);
  await expect(stage(0)).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await expect(backdrop).toHaveCount(0);
  await shell.press('ArrowRight');
  await expect(stage(1).locator(transitionLayer)).toHaveAttribute('data-effect', 'push');
  await expect(backdrop).toHaveAttribute('inert', '');
  await expect(backdrop).toHaveAttribute('aria-hidden', 'true');
  const push = await stage(1).evaluate(async element => {
    const animations = element.getAnimations({ subtree: true });
    const duration = animations[0].effect!.getTiming().duration as number;
    for (const effect of animations) {
      effect.pause();
      effect.currentTime = duration / 2;
    }
    await Promise.all(animations.map(effect => effect.ready));
    const incoming = element.firstElementChild!.getBoundingClientRect();
    const old = element.lastElementChild!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return { duration, incoming: (incoming.top - box.top) / box.height, outgoing: (old.top - box.top) / box.height };
  });
  expect(push.duration).toBe(1600);
  expect(push.incoming).toBeCloseTo(0.5, 2);
  expect(push.outgoing).toBeCloseTo(-0.5, 2);
  await shell.press('ArrowRight');
  await expect(stage(2).locator(transitionLayer)).toHaveAttribute('data-effect', 'wipe');
  await expect(backdrop).toHaveCount(1);
  const wipe = await backdrop.evaluate(node => {
    const animation = node.getAnimations()[0];
    return { duration: animation.effect?.getTiming().duration, mask: getComputedStyle(node).maskImage };
  });
  expect(wipe.duration).toBe(1000);
  expect(wipe.mask).toContain('linear-gradient(to right');
  await expect(backdrop).toHaveCount(0);

  await shell.press('Home');
  await expect(stage(0).locator(transitionLayer)).toHaveAttribute('data-effect', 'fade');
  const fade = await backdrop.evaluate(async node => {
    const animations = node.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 250;
    }
    await Promise.all(animations.map(animation => animation.ready));
    return { backdrop: getComputedStyle(node).backgroundColor, outgoing: getComputedStyle(node.firstElementChild!).opacity };
  });
  expect(fade).toEqual({ backdrop: 'rgb(0, 0, 0)', outgoing: '0' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(backdrop).toHaveCount(0);
  await shell.press('ArrowRight');
  await expect(stage(1)).toBeInViewport();
  await expect(backdrop).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await shell.press('ArrowRight');
  await expect(backdrop).toHaveAttribute('data-effect', 'wipe');
  await input.setInputFiles({ name: 'static-slides.pptx', mimeType, buffer: base });
  await expect(stage(0)).toBeInViewport();
  await expect(backdrop).toHaveCount(0);
});

test('inherits PPTX layout and master transitions with part-local sounds and slide overrides', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const buffer = Buffer.from(await buildInheritedTransitionsFixture(base));
  type Playback = { starts: { durationMs: number; loop: boolean }[]; stops: number[] };
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.addInitScript(() => {
    const playback: Playback = { starts: [], stops: [] };
    Object.assign(window, { transitionPlayback: playback });
    const { start, stop } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args);
      playback.starts.push({ durationMs: Math.round(this.buffer!.duration * 1000), loop: this.loop });
    };
    AudioBufferSourceNode.prototype.stop = function (...args) {
      stop.apply(this, args);
      playback.stops.push(Math.round(this.buffer!.duration * 1000));
    };
  });
  const playback = () => page.evaluate(() => (window as unknown as { transitionPlayback: Playback }).transitionPlayback);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'inherited-transitions.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer
  });
  const shell = page.locator('.pptxv-shell');
  const stage = (index: number) => shell.locator(`[data-slide-index="${index}"] .pptxv-slide-stage`);
  const layer = '.pptxv-slide-transition';
  await expect(stage(0)).toBeVisible();
  await expect(shell.locator(layer)).toHaveCount(0);
  expect((await playback()).starts).toEqual([]);

  await shell.press('ArrowRight');
  const wipe = stage(1).locator(layer);
  await expect(wipe).toHaveAttribute('data-effect', 'wipe');
  expect(await wipe.evaluate(node => node.getAnimations()[0].effect?.getTiming().duration)).toBe(1000);
  await expect.poll(async () => (await playback()).starts).toEqual([{ durationMs: 700, loop: false }]);

  await shell.press('ArrowRight');
  const fade = stage(2).locator(layer);
  await expect(fade).toHaveAttribute('data-effect', 'fade');
  await expect(fade).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect.poll(async () => (await playback()).starts.at(-1)).toEqual({ durationMs: 1100, loop: true });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(shell.locator(layer)).toHaveCount(0);
  await shell.press('Home');
  await expect(stage(0)).toBeInViewport();
  await expect.poll(async () => (await playback()).stops).toContain(1100);
  await expect(shell.locator(layer)).toHaveCount(0);

  await shell.press('ArrowRight');
  await expect(stage(1)).toBeInViewport();
  await expect.poll(async () => (await playback()).starts).toEqual([
    { durationMs: 700, loop: false }, { durationMs: 1100, loop: true }, { durationMs: 700, loop: false }
  ]);
  await expect(shell.locator(layer)).toHaveCount(0);
});

test('times PPTX advances after entry and click effects, skips hidden slides, and loops within the show range', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.goto('./?view=preview&lang=en');
  const input = page.locator('input[type=file]').first();
  await input.setInputFiles({name: 'timed.pptx', mimeType, buffer: Buffer.from(await buildTimedPlaybackFixture(base))});
  const shell = page.locator('.pptxv-shell');
  const stage = (index: number) => shell.locator(`[data-slide-index="${index}"] .pptxv-slide-stage`);
  const timing = shell.getByRole('button', { name: 'Timed playback' });
  const first = stage(0);
  const artwork = first.locator(':scope > .pptxv-slide');
  await expect(timing).toHaveAttribute('aria-pressed', 'false');
  await expect(first).toBeInViewport();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  await page.clock.runFor(1000);
  await expect(first).toBeInViewport({ ratio: 0.8 });
  expect(await scrubSlideAnimations(first, 200)).toBe(0);

  await timing.press('Enter');
  await expect(timing).toHaveAttribute('aria-pressed', 'true');
  expect(await scrubSlideAnimations(first, 200)).toBe(1);
  await page.clock.runFor(1200);
  await expect(first).toBeInViewport({ ratio: 0.8 });
  await finishSlideAnimations(first);
  await page.clock.runFor(1500);
  await expect(first).toBeInViewport({ ratio: 0.8 });

  await artwork.dispatchEvent('click');
  expect(await scrubSlideAnimations(first, 200)).toBe(1);
  await finishSlideAnimations(first);
  await artwork.dispatchEvent('click');
  await page.clock.runFor(799);
  await expect(first).toBeInViewport({ ratio: 0.8 });
  await page.clock.runFor(1);
  const third = stage(2);
  await expect(third.locator('.pptxv-slide-transition')).toHaveAttribute('data-effect', 'fade');
  expect(await scrubSlideAnimations(third, 300)).toBe(1);
  await page.clock.runFor(1500);
  await expect(third).toBeInViewport({ ratio: 0.8 });
  await finishSlideAnimations(third);
  await page.clock.runFor(500);
  await expect(stage(3)).toBeInViewport({ ratio: 0.8 });
  await page.clock.runFor(600);
  await expect(first).toBeInViewport({ ratio: 0.8 });

  await shell.getByRole('button', { name: 'Reset view' }).press('Enter');
  await expect(timing).toHaveAttribute('aria-pressed', 'false');
  await input.setInputFiles({ name: 'untimed.pptx', mimeType, buffer: base });
  await page.clock.runFor(2000);
  await expect(timing).toBeHidden();
  await expect(first).toBeInViewport({ ratio: 0.8 });
});

test('honors PPTX manual timing and no-animation settings and accepts a zero hold', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=en');
  const input = page.locator('input[type=file]').first();
  const timing = page.getByRole('button', { name: 'Timed playback' });
  const stage = (index: number) => page.locator(`[data-slide-index="${index}"] .pptxv-slide-stage`);
  await input.setInputFiles({
    name: 'manual.pptx', mimeType, buffer: Buffer.from(await buildTimedPlaybackFixture(base, { useTimings: false }))
  });
  await expect(stage(0)).toBeVisible();
  await expect(timing).toBeHidden();
  await input.setInputFiles({
    name: 'instant.pptx', mimeType, buffer: Buffer.from(await buildTimedPlaybackFixture(base, { showAnimation: false, firstDelay: 0 }))
  });
  await expect(timing).toBeVisible();
  await timing.press('Enter');
  await expect(stage(2)).toBeInViewport({ ratio: 0.8 });
  await expect(stage(2).locator('.pptxv-slide-transition')).toHaveCount(0);
  await timing.press('Enter');
  await expect(timing).toHaveAttribute('aria-pressed', 'false');
});

test('waits for PPTX animation audio before starting the slide hold', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.addInitScript(() => {
    const cue = { started: 0, ended: 0 };
    Object.assign(window, { timedCue: cue });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args);
      cue.started = performance.now();
      this.addEventListener('ended', () => { cue.ended = performance.now(); }, { once: true });
    };
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'timed-audio.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildTimedPlaybackFixture(base, { sound: true, firstDelay: 400 }))
  });
  const timing = page.getByRole('button', { name: 'Timed playback' });
  const stage = (index: number) => page.locator(`[data-slide-index="${index}"] .pptxv-slide-stage`);
  await timing.press('Enter');
  await page.getByRole('group', { name: 'Slide animations' }).getByRole('button', { name: 'Next effect' }).press('Enter');
  const ended = await page.waitForFunction(() => {
    const cue = (window as unknown as { timedCue: { started: number; ended: number } }).timedCue;
    return cue.ended ? cue.ended - cue.started : 0;
  });
  expect(await ended.jsonValue()).toBeGreaterThan(700);
  await expect(stage(0)).toBeInViewport({ ratio: 0.8 });
  await expect(stage(2)).toBeInViewport({ ratio: 0.8 });
  await expect(timing).toBeFocused();
  expect(await page.evaluate(() => performance.now() -
    (window as unknown as { timedCue: { ended: number } }).timedCue.ended)).toBeGreaterThan(350);
  await timing.press('Escape');
});

test('plays cover and uncover along diagonal and default directions', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.route(/\.(?:woff2?|ttf|otf)(?:\?|$)/, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'sliding-transitions.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildSlidingTransitionsFixture(base))
  });
  const shell = page.locator('.pptxv-shell');
  const stage = (index: number) => shell.locator(`[data-slide-index="${index}"] .pptxv-slide-stage`);
  const layer = '.pptxv-slide-transition';
  const measure = (index: number, time: number) => stage(index).evaluate(async (element, ms) => {
    const [motion] = element.getAnimations({ subtree: true });
    motion.pause();
    motion.currentTime = ms;
    await motion.ready;
    const incoming = element.querySelector(':scope > .pptxv-slide')!;
    const outgoing = element.querySelector(':scope > .pptxv-slide-transition')!;
    const frame = element.getBoundingClientRect();
    const offset = (slide: Element) => {
      const bounds = slide.getBoundingClientRect();
      return [(bounds.x - frame.x) / frame.width, (bounds.y - frame.y) / frame.height];
    };
    return {
      incoming: offset(incoming), outgoing: offset(outgoing),
      incomingOnTop: element.lastElementChild === incoming,
      filters: [getComputedStyle(incoming).filter, getComputedStyle(outgoing).filter],
      duration: motion.effect?.getTiming().duration
    };
  }, time);
  await expect(stage(0)).toBeVisible();
  await shell.press('ArrowRight');
  await expect(stage(1).locator(layer)).toHaveAttribute('data-effect', 'cover');
  const held = await measure(1, 100);
  expect(held.duration).toBe(1000);
  expect(held.incoming[0]).toBeCloseTo(-1, 2);
  expect(held.incoming[1]).toBeCloseTo(-1, 2);
  expect(held.outgoing).toEqual([0, 0]);
  expect(held.incomingOnTop).toBe(true);
  expect(held.filters).toEqual(['brightness(0.977)', 'none']);
  const covering = await measure(1, 500);
  expect(covering.incoming[0]).toBeGreaterThan(-0.9);
  expect(covering.incoming[0]).toBeLessThan(-0.1);
  expect(covering.incoming[1]).toBeCloseTo(covering.incoming[0], 2);
  expect(covering.outgoing).toEqual([0, 0]);

  await shell.press('ArrowRight');
  await expect(stage(2).locator(layer)).toHaveAttribute('data-effect', 'pull');
  const uncovering = await measure(2, 500);
  expect(uncovering.incoming).toEqual([0, 0]);
  expect(uncovering.outgoing[0]).toBeCloseTo(-0.5, 2);
  expect(uncovering.outgoing[1]).toBeCloseTo(-0.5, 2);
  expect(uncovering.incomingOnTop).toBe(false);
  expect(uncovering.filters).toEqual(['none', 'brightness(0.977)']);
  await finishSlideAnimations(stage(2));
  await expect(shell.locator(layer)).toHaveCount(0);

  await shell.press('Home');
  await expect(stage(0).locator(layer)).toHaveAttribute('data-effect', 'cover');
  const defaultCover = await measure(0, 100);
  expect(defaultCover.incoming[0]).toBeCloseTo(1, 2);
  expect(defaultCover.incoming[1]).toBeCloseTo(0, 2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(shell.locator(layer)).toHaveCount(0);
  await shell.press('ArrowRight');
  await expect(stage(1)).toBeInViewport();
  await expect(shell.locator(layer)).toHaveCount(0);
});

test('blends both slide colors along the authored split and wipe axes', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'masked-transitions.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildMaskedTransitionsFixture(base))
  });
  const shell = page.locator('.pptxv-shell');
  const stage = (index: number) => shell.locator(`[data-slide-index="${index}"] .pptxv-slide-stage`);
  const layer = '.pptxv-slide-transition';
  await expect(stage(0)).toBeVisible();
  const cases = [
    { effect: 'split', horizontal: false, inwards: true },
    { effect: 'split', horizontal: false, inwards: false },
    { effect: 'split', horizontal: true, inwards: true },
    { effect: 'split', horizontal: true, inwards: false },
    { effect: 'wipe', horizontal: true, inwards: true },
    { effect: 'wipe', horizontal: false, inwards: false }
  ];
  for (const [step, { effect, horizontal, inwards }] of cases.entries()) {
    const target = stage(step + 1);
    await shell.press('ArrowRight');
    const backdrop = target.locator(layer);
    await expect(backdrop).toHaveAttribute('data-effect', effect);
    expect(await scrubSlideAnimations(target, 500)).toBe(1);
    const box = (await target.boundingBox())!;
    const distances = effect === 'split' ? [0.125, 0.25, 0.375, 0.5, 0.75] : [0.175, 0.5, 0.825];
    const actual = await readViewportPixels(page, distances.map(distance => ({
      x: box.x + box.width * (horizontal ? distance : 0.42),
      y: box.y + box.height * (horizontal ? 0.42 : distance)
    })));
    for (const [index, distance] of distances.entries()) {
      const fromEdge = effect === 'split' ? Math.min(distance, 1 - distance) * 2 : distance;
      const progress = Math.max(0, Math.min(1, ((inwards ? fromEdge : 1 - fromEdge) - 0.01) / 0.98));
      const expected = progress * progress * (3 - 2 * progress);
      const [red, green, blue] = actual[index];
      const saturation = red + blue - 2 * green;
      expect(saturation).toBeGreaterThan(130);
      const oldShare = ((step % 2 ? blue : red) - green) / saturation;
      expect(Math.abs(oldShare - expected), `slide ${step + 2}, distance ${distance}`).toBeLessThan(0.045);
    }
    await finishSlideAnimations(target);
    await expect(backdrop).toHaveCount(0);
  }
});

test('keeps split directions on browsers without animatable CSS properties', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.addInitScript(() => Object.defineProperty(CSS, 'registerProperty', { value: undefined }));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'split-fallback.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildMaskedTransitionsFixture(base))
  });
  const shell = page.locator('.pptxv-shell');
  const stage = (index: number) => shell.locator(`[data-slide-index="${index}"] .pptxv-slide-stage`);
  await expect(stage(0)).toBeVisible();
  await shell.press('ArrowRight');
  const outgoing = stage(1).locator('.pptxv-slide-transition');
  await expect(outgoing).toHaveAttribute('data-effect', 'split');
  expect(await scrubSlideAnimations(stage(1), 500)).toBe(1);
  await expect(outgoing).toHaveCSS('clip-path', 'inset(25% 0px)');
  await shell.press('ArrowRight');
  const incoming = stage(2).locator(':scope > .pptxv-slide');
  await expect(stage(2).locator('.pptxv-slide-transition')).toHaveAttribute('data-effect', 'split');
  expect(await scrubSlideAnimations(stage(2), 500)).toBe(1);
  await expect(incoming).toHaveCSS('clip-path', 'inset(25% 0px)');
  await finishSlideAnimations(stage(2));
  await expect(incoming).toHaveCSS('clip-path', 'none');
});

test('shows legacy and modern comment threads with slide navigation and restores the notes panel', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  const fixture = await buildSlideCommentsFixture(await buildSpeakerNotesFixture(base));
  await page.goto('./?view=preview&lang=zh');
  const input = page.getByLabel('导入文件', { exact: true });
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await input.setInputFiles({ name: 'reviewed-slides.pptx', mimeType, buffer: Buffer.from(fixture) });
  const comments = page.locator('.pptxv-slide-comments');
  const notes = page.locator('.pptxv-speaker-notes');
  const summary = comments.locator('summary');
  const body = comments.locator('.pptxv-slide-comments-text');
  await expect(summary).toHaveText('批注');
  await expect(body).toBeHidden();
  const notesSummary = notes.locator('summary');
  await expect(notesSummary).toBeVisible();
  await notesSummary.press('Enter');
  await expect(notes.locator('.pptxv-speaker-notes-text')).toContainText('先确认原始数据');
  await summary.press('Enter');
  await expect(notes.locator('.pptxv-speaker-notes-text')).toBeHidden();
  await expect(body.locator('.pptxv-comment-text').first()).toHaveText(legacyComment);
  expect(await body.locator('.pptxv-comment-text').first().textContent()).toBe(legacyComment);
  await expect(body.locator('em')).toHaveCount(0);
  await expect(body.locator('.pptxv-comment-replies .pptxv-comment-text')).toHaveText([
    'Legacy reply before its parent.', 'Reply to the reply.'
  ]);
  await expect(body.locator('time').first()).toHaveAttribute('datetime', '2026-11-26T04:30:00.000Z');

  const shell = page.locator('.pptxv-shell');
  await shell.press('ArrowRight');
  await expect(body.locator('.pptxv-comment-text').first()).toHaveText(modernComment);
  await expect(body.locator('header strong')).toHaveText(['Maya Chen', 'Luis Ortiz']);
  await expect(body.locator('.pptxv-comment-status')).toHaveText(['已解决', '已关闭']);
  await expect(body.locator('.pptxv-comment-replies .pptxv-comment-text')).toHaveText('The totals now agree.');
  await shell.press('ArrowRight');
  await expect(body).toHaveText('本页没有批注。');
  await body.press('Escape');
  await expect(summary).toBeFocused();
  await expect(body).toBeHidden();
  await shell.press('ArrowLeft');
  await notesSummary.press('Enter');
  await expect(notes.locator('.pptxv-speaker-notes-text')).toContainText('Inherited body.');
  await expect(body).toBeHidden();
  await input.setInputFiles({ name: 'clean-slides.pptx', mimeType, buffer: base });
  await expect(comments).toBeHidden();
  await expect(notes).toBeHidden();
  await expect(body).toBeEmpty();
});

test('locates review comments at a point, drawing, text range or whole slide', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.setViewportSize({ width: 960, height: 760 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=zh');
  const input = page.getByLabel('导入文件', { exact: true });
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await input.setInputFiles({ name: 'comment-locations.pptx', mimeType, buffer: Buffer.from(await buildCommentLocationsFixture(base)) });
  const panel = page.locator('.pptxv-slide-comments');
  const summary = panel.locator('summary');
  const body = panel.locator('.pptxv-slide-comments-text');
  const shell = page.locator('.pptxv-shell');
  const area = shell.locator('.pptxv-scroll-area');
  const highlight = shell.locator('.pptxv-comment-highlight');
  const thread = (text: string) => body.locator('.pptxv-comment').filter({ hasText: text });
  const locate = (text: string) => thread(text).getByRole('button', { name: '在幻灯片上定位' });

  await expect(summary).toBeVisible();
  await summary.press('Enter');
  const point = locate('先检查图注。');
  await point.press('Enter');
  await expect(point).toBeFocused();
  await expect(point).toHaveAttribute('aria-pressed', 'true');
  await expect(highlight).toHaveAttribute('data-kind', 'point');
  await expect(highlight.locator('span')).toHaveCSS('left', '600px');
  await expect(highlight.locator('span')).toHaveCSS('top', '0px');
  await point.press('Escape');
  await expect(highlight).toHaveCount(0);
  await expect(summary).toBeFocused();
  await summary.press('Enter');
  await expect(point).toHaveAttribute('aria-pressed', 'false');

  await shell.press('ArrowRight');
  await expect(thread('Missing drawing')).toBeVisible();
  await expect(locate('Missing drawing')).toHaveCount(0);
  await expect(locate('Check totals')).toHaveCount(0);

  const selection = locate('Selected words');
  await selection.press('Enter');
  await expect(selection).toBeFocused();
  await expect(highlight).toHaveAttribute('data-kind', 'text');
  await expect(highlight.locator('span')).toHaveCount(3);
  await expect(highlight).toHaveCSS('pointer-events', 'none');
  for (let step = 0; step < 11; step++) await shell.press('=');
  await expect(selection).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => area.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(() => highlight.locator('span').last().evaluate(marker => {
    const box = marker.getBoundingClientRect();
    const view = marker.closest('.pptxv-scroll-area')!.getBoundingClientRect();
    return box.left >= view.left && box.right <= view.right && box.top >= view.top && box.bottom <= view.bottom;
  })).toBe(true);

  const stage = shell.locator('.pptxv-slide-shell[data-slide-index="1"] .pptxv-slide-stage');
  const visibleItems = stage.locator('.pptxv-slide > .pptxv-item');
  const compareBounds = async (which: 'text' | 'text-box' | 'shape' | 'group') => {
    return stage.evaluate((element, which) => {
      const items = element.querySelectorAll('.pptxv-slide > .pptxv-item');
      const drawing = items[items.length - 2];
      const text = items[items.length - 1];
      const runs = text.querySelectorAll('.pptxv-run');
      const actual = [...element.querySelectorAll('.pptxv-comment-highlight > span')].map(span => span.getBoundingClientRect());
      const expected = [] as Array<Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>>;
      if (which === 'text') {
        for (const [index, start, end] of [[0, 7, 11], [1, 0, 7], [2, 0, 6]]) {
          const range = document.createRange();
          range.setStart(runs[index].firstChild!, start);
          range.setEnd(runs[index].firstChild!, end);
          expected.push(...range.getClientRects());
        }
      } else if (which === 'shape' || which === 'text-box') {
        expected.push((which === 'shape' ? drawing : text).getBoundingClientRect());
      } else {
        const a = drawing.getBoundingClientRect(), b = text.getBoundingClientRect();
        expected.push({ left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
          top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) });
      }
      return actual.length === expected.length && actual.every((rect, index) =>
        (['left', 'right', 'top', 'bottom'] as const).every(side => Math.abs(rect[side] - expected[index][side]) < 1));
    }, which);
  };
  await expect(visibleItems.last()).toContainText('Second line');
  await expect.poll(() => compareBounds('text')).toBe(true);

  await locate('Outdated text').press('Enter');
  await expect(selection).toHaveAttribute('aria-pressed', 'false');
  await expect(highlight).toHaveAttribute('data-kind', 'shape');
  await expect.poll(() => compareBounds('text-box')).toBe(true);
  await locate('Rotated shape').press('Enter');
  await expect.poll(() => compareBounds('shape')).toBe(true);
  await locate('Grouped shapes').press('Enter');
  await expect.poll(() => compareBounds('group')).toBe(true);

  await locate('On the next slide').press('Enter');
  const destination = shell.locator('.pptxv-slide-shell[data-slide-index="2"] .pptxv-slide-stage');
  await expect(destination).toBeFocused();
  await expect(destination.locator('.pptxv-comment-highlight')).toHaveAttribute('data-kind', 'slide');
  await expect.poll(() => destination.locator('.pptxv-comment-highlight > span').evaluate(marker => {
    const area = marker.closest('.pptxv-scroll-area')!;
    const view = area.getBoundingClientRect();
    const box = marker.getBoundingClientRect();
    return Math.abs(box.left - view.left - area.clientLeft) <= 1 &&
      Math.abs(box.top - view.top - area.clientTop) <= 1;
  })).toBe(true);
  await expect(body).toHaveText('本页没有批注。');
  await destination.press('ArrowLeft');
  await expect(selection).toHaveAttribute('aria-pressed', 'false');
  await expect(highlight).toHaveCount(0);
  await selection.press('Enter');
  await expect(highlight).toHaveAttribute('data-kind', 'text');
  await input.setInputFiles({ name: 'clean-slides.pptx', mimeType, buffer: base });
  await expect(highlight).toHaveCount(0);
  await expect(panel).toBeHidden();
});

test('locates master and unused layout comments and restores the original slide', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.setViewportSize({ width: 960, height: 760 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=zh');
  const input = page.getByLabel('导入文件', { exact: true });
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await input.setInputFiles({ name: 'comment-sources.pptx', mimeType, buffer: Buffer.from(await buildCommentSourcesFixture(base)) });
  const shell = page.locator('.pptxv-shell');
  const area = shell.locator('.pptxv-scroll-area');
  const panel = shell.locator('.pptxv-slide-comments');
  const thread = (text: string) => panel.locator('.pptxv-comment').filter({ hasText: text });
  const master = thread('Master review group').getByRole('button', { name: '在幻灯片母版上定位' });
  const layout = thread('Unused layout text').getByRole('button', { name: '在幻灯片版式上定位' });
  const dialog = page.getByRole('dialog');
  const back = dialog.getByRole('button', { name: '返回文档' });
  const highlight = dialog.locator('.pptxv-comment-highlight');
  await expect(panel.locator('summary')).toBeVisible();
  await panel.locator('summary').press('Enter');
  await shell.press('ArrowRight');
  for (const name of ['Stale master anchor', 'Wrong layout owner', 'Missing master drawing', 'Stale layout anchor']) {
    await expect(thread(name)).toBeVisible();
    await expect(thread(name).getByRole('button')).toHaveCount(0);
  }
  const scroll = () => area.evaluate(node => [node.scrollLeft, node.scrollTop]);
  const origin = await scroll();
  const slide = area.locator('[data-slide-index="1"]');
  const originalElement = await slide.elementHandle();
  await expect(master).toHaveAttribute('aria-haspopup', 'dialog');
  await master.press('Enter');
  await expect(dialog).toHaveAccessibleName('在幻灯片母版上定位');
  await expect(back).toBeFocused();
  await expect(dialog).toContainText('Master has');
  await expect(highlight).toHaveAttribute('data-kind', 'shape');
  await expect(highlight.locator('span')).toHaveCount(1);
  await back.press('ArrowRight');
  await expect(dialog).toBeVisible();
  await back.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(master).toBeFocused();
  expect(await scroll()).toEqual(origin);
  expect(await originalElement!.evaluate(node => node.isConnected)).toBe(true);

  await layout.press('Enter');
  await expect(dialog).toHaveAccessibleName('在幻灯片版式上定位');
  await expect(highlight).toHaveAttribute('data-kind', 'text');
  const matchesLayoutText = () => dialog.evaluate(node => {
    const runs = [...node.querySelectorAll('.pptxv-run')];
    const index = runs.findIndex(run => run.textContent === 'Layout has ');
    const text = runs[index + 1].getBoundingClientRect();
    const highlight = node.querySelector('.pptxv-comment-highlight > span')!.getBoundingClientRect();
    return (['left', 'top', 'right', 'bottom'] as const).every(key => Math.abs(text[key] - highlight[key]) < 1);
  });
  await expect.poll(matchesLayoutText).toBe(true);
  await page.setViewportSize({ width: 560, height: 500 });
  await expect.poll(matchesLayoutText).toBe(true);
  await back.click();
  await expect(layout).toBeFocused();
  await layout.press('Enter');
  await input.setInputFiles({ name: 'clean-slides.pptx', mimeType, buffer: base });
  await expect(dialog).toHaveCount(0);
  await expect(panel).toBeHidden();
});

test('offers separate locations for every resolvable drawing and text anchor in one comment', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'multiple-comment-anchors.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildCommentSourcesFixture(base, 'multiple'))
  });
  const shell = page.locator('.pptxv-shell');
  const summary = shell.locator('.pptxv-slide-comments > summary');
  await expect(summary).toBeVisible();
  await summary.press('Enter');
  await shell.press('ArrowRight');
  const comment = (text: string) => shell.locator('.pptxv-comment').filter({ hasText: text });
  const drawings = comment('Several drawings');
  const ranges = comment('Several text ranges');
  await expect(drawings.getByRole('button')).toHaveText([
    '在幻灯片上定位 (1)', '在幻灯片母版上定位 (2)', '在幻灯片上定位 (3)'
  ]);
  await expect(ranges.getByRole('button')).toHaveText([
    '在幻灯片上定位 (1)', '在幻灯片版式上定位 (2)', '在幻灯片上定位 (3)'
  ]);
  const range = (index: number) => ranges.getByRole('button', { name: `在幻灯片上定位 (${index})`, exact: true });
  const onSlide = shell.locator('.pptxv-scroll-area .pptxv-comment-highlight');
  await range(1).press('Enter');
  await expect(onSlide).toHaveAttribute('data-kind', 'text');
  const start = await onSlide.locator('span').evaluate(node => parseFloat((node as HTMLElement).style.left));
  await range(3).press('Enter');
  await expect(range(1)).toHaveAttribute('aria-pressed', 'false');
  await expect(range(3)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => onSlide.locator('span').evaluate(node => parseFloat((node as HTMLElement).style.left))).toBeGreaterThan(start);

  const dialog = page.getByRole('dialog');
  const back = dialog.getByRole('button', { name: '返回文档' });
  const visitSource = async (button: ReturnType<typeof range>, text: string, kind: string) => {
    await button.press('Enter');
    await expect(dialog).toContainText(text);
    await expect(dialog.locator('.pptxv-comment-highlight')).toHaveAttribute('data-kind', kind);
    await back.press('Escape');
    await expect(button).toBeFocused();
  };
  await visitSource(ranges.getByRole('button', { name: '在幻灯片版式上定位 (2)' }), 'Layout has', 'text');
  await visitSource(drawings.getByRole('button', { name: '在幻灯片母版上定位 (2)' }), 'Master has', 'shape');
  await drawings.getByRole('button', { name: '在幻灯片上定位 (3)', exact: true }).press('Enter');
  const destination = shell.locator('[data-slide-index="2"] .pptxv-slide-stage');
  await expect(destination).toBeFocused();
  await expect(destination.locator('.pptxv-comment-highlight')).toHaveAttribute('data-kind', 'shape');
  await expect(shell.locator('.pptxv-slide-comments-text')).toHaveText('本页没有批注。');
});

test('opens modern reactions and task history by keyboard in the active slide comments', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=zh_CN');
  const input = page.getByLabel('导入文件', { exact: true });
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await input.setInputFiles({ name: 'review-events.pptx', mimeType, buffer: Buffer.from(await buildCommentReviewFixture(base)) });
  const panel = page.locator('.pptxv-slide-comments');
  const summary = panel.locator(':scope > summary');
  const body = panel.locator('.pptxv-slide-comments-text');
  await expect(summary).toBeVisible();
  await summary.press('Enter');
  const shell = page.locator('.pptxv-shell');
  await shell.press('ArrowRight');
  const thread = body.locator('.pptxv-comment').first();
  const thumbs = thread.locator('summary[aria-label="表情回应 · 👍 2"]');
  await expect(thumbs).toHaveText('👍 2');
  await thumbs.press('Enter');
  await expect(thumbs).toBeFocused();
  const reactors = thumbs.locator('..').locator('li');
  await expect(reactors.locator('strong')).toHaveText(['Luis Ortiz', '未知作者']);
  await expect(reactors.first().locator('time')).toHaveAttribute('datetime', '2026-11-26T09:15:00Z');
  const replyReaction = thread.locator('.pptxv-comment-replies summary[aria-label="表情回应 · 🤝 1"]');
  await replyReaction.press('Enter');
  await expect(replyReaction.locator('..').locator('li strong')).toHaveText('Maya Chen');

  const snapshot = thread.locator('.pptxv-comment-task');
  await expect(snapshot.locator('dt')).toHaveText(['指派给', '开始日期', '截止日期', '任务进度']);
  await expect(snapshot.locator('dd').last()).toHaveText('75%');
  const history = thread.locator('.pptxv-comment-history');
  const historySummary = history.locator('summary');
  await expect(historySummary).toHaveText('任务历史');
  await expect(history.locator('ol')).toBeHidden();
  await historySummary.press('Enter');
  await expect(history.locator('ol')).toBeVisible();
  await expect(history.locator('li > div:last-child')).toHaveText([
    '已创建任务', '指派给 · Luis Ortiz', '任务标题 · <b>Finalize</b>',
    '任务日程 · 开始日期 2026-11-25 00:00:00 UTC · 截止日期 2026-11-30 00:00:00 UTC',
    '任务进度 · 25%', '已撤销任务变更 · 任务进度', '已清除指派', '已更新任务'
  ]);
  await expect(history.locator('b')).toHaveCount(0);
  await expect(snapshot.locator('dd').last()).toHaveText('75%');
  await historySummary.press('Escape');
  await expect(summary).toBeFocused();
  await expect(body).toBeHidden();
  await summary.press('Enter');
  await expect(history.locator('ol')).toBeHidden();
  await shell.press('ArrowRight');
  await expect(body).toHaveText('本页没有批注。');
});

test('opens speaker notes by keyboard and follows the active slide and source', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/sample-deck.pptx'));
  await page.goto('./?view=preview&lang=zh');
  const input = page.getByLabel('导入文件', { exact: true });
  const mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  await input.setInputFiles({ name: 'with-speaker-notes.pptx', mimeType, buffer: Buffer.from(await buildSpeakerNotesFixture(base)) });
  const panel = page.locator('.pptxv-speaker-notes');
  const summary = panel.locator('summary');
  const body = panel.locator('.pptxv-speaker-notes-text');
  await expect(summary).toHaveText('演讲者备注');
  await expect(body).toBeHidden();
  await expect(body).toHaveText('');
  await summary.press('Enter');
  await expect(body).toBeVisible();
  await expect.poll(() => body.textContent()).toBe(firstSpeakerNotes);
  await expect(body.locator('em')).toHaveCount(0);
  await expect(page.locator('.pptxv-slide-stage').filter({ hasText: '先确认原始数据' })).toHaveCount(0);

  const shell = page.locator('.pptxv-shell');
  await shell.press('ArrowRight');
  await expect(body).toContainText('Inherited body.');
  await expect.poll(() => body.textContent()).toBe(secondSpeakerNotes);
  await body.press('PageDown');
  await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(body).toContainText('Inherited body.');
  await shell.press('ArrowRight');
  await expect(body).toHaveText('本页没有演讲者备注。');
  await body.press('Escape');
  await expect(summary).toBeFocused();
  await expect(body).toBeHidden();
  await shell.press('ArrowLeft');
  await summary.press('Enter');
  await expect(body).toContainText('Inherited body.');
  await input.setInputFiles({ name: 'without-speaker-notes.pptx', mimeType, buffer: base });
  await expect(panel).toBeHidden();
  await expect(body).toHaveText('');
});

test('paints a cached doughnut chart as concentric rings with a transparent center', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'cached-doughnut.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildCachedChartFixture(source, 'doughnut'))
  });
  const slices = page.locator('.pptxv-chart-slice');
  await expect(slices).toHaveCount(3);
  const layout = await page.evaluate(async () => {
    const elements = [...document.querySelectorAll<SVGPathElement>('.pptxv-chart-slice')];
    const [inner, largeSlice, smallSlice] = elements;
    const bounds = inner.getBBox();
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    const radius = bounds.width / 1.6;
    const offset = 0.9 * radius / Math.SQRT2;
    const innerRing = inner.isPointInFill(new DOMPoint(x + radius * 0.7, y));
    const gap = inner.isPointInFill(new DOMPoint(x + radius * 0.59, y));
    const sweep = [largeSlice, smallSlice].map(path => [
      path.isPointInFill(new DOMPoint(x + offset, y + offset)),
      path.isPointInFill(new DOMPoint(x + offset, y - offset))
    ]);
    const image = new Image();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"
      viewBox="${x - radius} ${y - radius} ${2 * radius} ${2 * radius}">${elements.map(path => path.outerHTML).join('')}</svg>`;
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return { centerAlpha: context.getImageData(64, 64, 1, 1).data[3], innerRing, gap, sweep };
  });
  expect(layout).toEqual({ centerAlpha: 0, innerRing: true, gap: false, sweep: [[true, false], [false, true]] });
});

test('renders cached line data in reverse category order and leaves missing points empty', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'cached-line.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildCachedChartFixture(source, 'line'))
  });
  const line = page.locator('.pptxv-chart-line');
  await expect(line).toHaveCount(1);
  const markers = page.locator('.pptxv-chart-marker[data-series-index="0"]');
  await expect(markers).toHaveCount(3);
  const points = await markers.evaluateAll((elements: SVGGraphicsElement[]) =>
    elements.map(element => {
      const bounds = element.getBBox();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    })
  );
  expect(points[0].x - points[1].x).toBeCloseTo(2 * (points[1].x - points[2].x), 2);
  expect(points[0].x).toBeGreaterThan(points[1].x);
  expect(points[1].y).toBeGreaterThan(points[0].y);
  expect(points[2].y).toBeLessThan(points[0].y);
  expect(await line.evaluate((path: SVGPathElement) => path.getTotalLength()))
    .toBeCloseTo(Math.hypot(points[1].x - points[2].x, points[1].y - points[2].y), 2);
});

for (const kind of ['scatter', 'bubble'] as const) {
  test(`draws ${kind} data labels at their marks and saved positions`, async ({ page }) => {
    const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
    await page.goto('./?view=preview&lang=en');
    await page.locator('input[type=file]').first().setInputFiles({
      name: `${kind}-data-labels.pptx`, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(await buildXYChartLabelsFixture(base, kind))
    });
    const chart = page.locator('.pptxv-chart-svg');
    const labels = chart.locator('.pptxv-chart-data-label');
    const bubble = kind === 'bubble';
    await expect(labels).toHaveCount(bubble ? 3 : 4);
    await expect(labels.nth(0)).toHaveText(bubble ? 'Measured | 10.0 | 12.5% | 4.00' : 'Measured | 10.0 | 12.5%');
    await expect(labels.nth(1).locator(':scope > tspan')).toHaveText(['X: 20.000', 'Y: 0.500']);
    if (bubble) await expect(labels.nth(2)).toHaveText('-9.00');
    const geometry = await chart.evaluate((element, isBubble) => {
      const svg = element as SVGSVGElement;
      const mark = svg.querySelector<SVGGraphicsElement>(
        `${isBubble ? '.pptxv-chart-bubble' : '.pptxv-chart-marker'}[data-series-index="0"][data-category-index="0"]`
      )!.getBBox();
      const label = svg.querySelector<SVGGraphicsElement>('.pptxv-chart-data-label')!.getBBox();
      const saved = svg.querySelector<SVGGraphicsElement>('.pptxv-chart-label-background')!.getCTM()!;
      const chartPoint = new DOMPoint(saved.e, saved.f).matrixTransform(svg.getCTM()!.inverse());
      return { gap: label.x - mark.x - mark.width, x: chartPoint.x / svg.viewBox.baseVal.width,
        y: chartPoint.y / svg.viewBox.baseVal.height };
    }, bubble);
    expect(geometry.gap).toBeGreaterThan(0);
    expect(geometry.x).toBeCloseTo(0.25, 4);
    expect(geometry.y).toBeCloseTo(0.22, 4);
  });
}

test('plots cached scatter points on separate numeric axes and clips out-of-range marks', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'cached-scatter.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildScatterChartFixture(source, 'span'))
  });
  const chart = page.locator('.pptxv-chart-svg');
  await expect(chart.locator('.pptxv-chart-marker[data-series-index="0"]')).toHaveCount(5);
  await expect(chart.locator('.pptxv-chart-legend-item text')).toHaveText(['Measured', 'Reference']);
  await expect(chart.locator('.pptxv-chart-axis-title')).toHaveText(['Distance', 'Response']);
  await expect(chart.locator('.pptxv-chart-gridline[data-axis="x"]')).toHaveCount(6);
  const positions = await page.evaluate(() => {
    const svg = document.querySelector<SVGSVGElement>('.pptxv-chart-svg')!;
    const tick = (axis: string, text: string) => [...svg.querySelectorAll<SVGTextElement>(`.pptxv-chart-axis-label[data-axis="${axis}"]`)]
      .find(label => label.textContent === text)!;
    const coordinate = (node: Element, attribute: string) => Number(node.getAttribute(attribute));
    const markers = [...svg.querySelectorAll<SVGGraphicsElement>('.pptxv-chart-marker[data-series-index="0"]')];
    const [x0, x50] = [tick('x', '0.0'), tick('x', '50.0')].map(tick => coordinate(tick, 'x'));
    const [yMin, yMax] = [tick('y', '-10.00'), tick('y', '20.00')].map(tick => coordinate(tick, 'y'));
    const expectedX = (value: number) => x0 + (x50 - x0) * value / 50;
    const expectedY = (value: number) => yMin + (yMax - yMin) * (value + 10) / 30;
    const positions = markers.map(marker => {
      const box = marker.getBBox();
      return [box.x + box.width / 2 - expectedX(coordinate(marker, 'data-x-value')),
        box.y + box.height / 2 - expectedY(coordinate(marker, 'data-value'))];
    });
    const lineX = svg.querySelector('.pptxv-chart-axis-line[data-axis="x"]')!;
    const lineY = svg.querySelector('.pptxv-chart-axis-line[data-axis="y"]')!;
    const outside = svg.querySelector<SVGGraphicsElement>('.pptxv-chart-marker[data-x-value="60"]')!;
    const curve = svg.querySelector<SVGPathElement>('.pptxv-chart-line')!;
    const end = curve.getPointAtLength(curve.getTotalLength());
    const rightTick = tick('y', '20.00').getBBox();
    return {
      reversed: x0 > x50, positions, crossing: [coordinate(lineX, 'y1') - expectedY(5), coordinate(lineY, 'x1') - expectedX(20)],
      outsideIsClipped: outside.getBBox().x < x50 && outside.parentElement!.getAttribute('overflow') === 'hidden',
      curveEndsAtLastPoint: [end.x - expectedX(40), end.y - expectedY(16)],
      curveCommands: curve.getAttribute('d')!.match(/[MC]/g),
      labelsInside: rightTick.x + rightTick.width <= svg.viewBox.baseVal.width
    };
  });
  expect(positions.reversed).toBe(true);
  for (const offset of [...positions.positions.flat(), ...positions.crossing, ...positions.curveEndsAtLastPoint]) {
    expect(offset).toBeCloseTo(0, 2);
  }
  expect(positions.outsideIsClipped).toBe(true);
  expect(positions.curveCommands).toEqual(['M', 'C', 'C', 'C', 'C']);
  expect(positions.labelsInside).toBe(true);
});

test('places points and axis crossings on independent logarithmic scatter scales', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'log-scatter.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildLogScatterFixture(source))
  });
  const chart = page.locator('.pptxv-chart-svg');
  await expect(chart.locator('.pptxv-chart-axis-label[data-axis="x"]')).toHaveText(['1.0E+00', '1.0E+01', '1.0E+02', '1.0E+03']);
  await expect(chart.locator('.pptxv-chart-axis-label[data-axis="y"]')).toHaveText(['2', '4', '8', '16', '32', '64']);
  await expect(chart.locator('.pptxv-chart-marker')).toHaveCount(6);
  await expect(chart.locator('.pptxv-chart-gridline--minor[data-axis="x"]')).toHaveCount(24);
  await expect(chart.locator('.pptxv-chart-gridline--minor[data-axis="y"]')).toHaveCount(0);
  await expect(chart.locator('.pptxv-chart-gridline--minor[data-axis="x"][data-value="2"]')).toHaveCSS('stroke', 'rgb(51, 68, 85)');
  const positions = await chart.evaluate(svg => {
    const at = (node: Element, name: string) => Number(node.getAttribute(name));
    const ticks = (axis: string) => [...svg.querySelectorAll(`.pptxv-chart-axis-label[data-axis="${axis}"]`)].map(label => at(label, axis));
    const x = ticks('x'), y = ticks('y');
    const minor = svg.querySelector('.pptxv-chart-gridline--minor[data-axis="x"][data-value="2"]')!;
    const horizontal = svg.querySelector('.pptxv-chart-axis-line[data-axis="x"]')!;
    const vertical = svg.querySelector('.pptxv-chart-axis-line[data-axis="y"]')!;
    const marker = svg.querySelector('.pptxv-chart-marker[data-x-value="200"]')!;
    const outside = svg.querySelector('.pptxv-chart-marker[data-x-value="9999"]')!;
    const xFor = (value: number) => x[0] + (x[1] - x[0]) * Math.log10(value);
    return {
      x, y, verticalOffset: at(vertical, 'x1') - x[1], horizontalOffset: at(horizontal, 'y1') - y[1],
      minorOffset: at(minor, 'x1') - xFor(2),
      point: [at(marker, 'cx') - xFor(200), at(marker, 'cy') - y[4]],
      outside: at(outside, 'cx') < x[3] && outside.parentElement!.getAttribute('overflow') === 'hidden',
      segments: svg.querySelector('.pptxv-chart-line')!.getAttribute('d')!.match(/M/g)?.length
    };
  });
  expect(positions.x[0]).toBeGreaterThan(positions.x[1]);
  expect(positions.x[2] - positions.x[1]).toBeCloseTo(positions.x[1] - positions.x[0], 2);
  expect(positions.y[3] - positions.y[2]).toBeCloseTo(positions.y[1] - positions.y[0], 2);
  for (const offset of [...positions.point, positions.verticalOffset, positions.horizontalOffset, positions.minorOffset]) {
    expect(offset).toBeCloseTo(0, 2);
  }
  expect(positions.outside).toBe(true);
  expect(positions.segments).toBe(3);
});

for (const style of ['standard', 'marker', 'filled'] as const) {
  test(`draws ${style} radar series on the saved radial scale`, async ({ page }) => {
    const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
    await page.goto('./?view=preview&lang=en');
    await page.locator('input[type=file]').first().setInputFiles({
      name: `${style}-radar.pptx`, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(await buildRadarChartFixture(base, style))
    });
    const chart = page.locator('.pptxv-chart-svg');
    await expect(chart.locator('.pptxv-chart-category-label')).toHaveText(['Jan', 'Feb', 'Mar', 'Apr']);
    await expect(chart.locator('.pptxv-chart-axis-label')).toHaveText(['-2', '0', '2', '4', '6']);
    await expect(chart.locator('.pptxv-chart-legend-item text')).toHaveText(['Measured', 'Reference']);
    await expect(chart.locator('.pptxv-chart-data-label')).toHaveText(['6.0', '4.0', '-2.0', '0.0']);
    await expect(chart.locator('.pptxv-chart-marker')).toHaveCount(4);
    const measured = chart.locator('.pptxv-chart-radar[data-series-index="0"]');
    await expect(measured).toHaveCSS('stroke', 'rgb(23, 54, 93)');
    const [dash, space] = (await measured.getAttribute('stroke-dasharray'))!.split(' ').map(Number);
    expect(dash).toBeCloseTo(8, 3);
    expect(space).toBeCloseTo(16 / 3, 3);
    await expect(measured).toHaveCSS('fill', style === 'filled' ? /url\("#pptx-chart-\d+-fill-gradient"\)/ : 'none');
    const geometry = await chart.evaluate((svg, reversed) => {
      const axis = svg.querySelector('.pptxv-chart-axis[data-axis="radial"]')!;
      const cx = Number(axis.getAttribute('x1')), cy = Number(axis.getAttribute('y1'));
      const radius = cy - Number(axis.getAttribute('y2'));
      const ring = svg.querySelector(`polygon[data-axis="radial"][data-value="${reversed ? -2 : 6}"]`)!.getAttribute('points')!;
      const polygon = ring.split(' ').map(vertex => vertex.split(',').map(Number));
      const line = svg.querySelector('.pptxv-chart-radar[data-series-index="0"]')!.getAttribute('d')!;
      const [ax, ay] = polygon[1];
      return {
        vertices: polygon.length, first: polygon[0], center: [cx, cy], radius, secondAngle: Math.atan2(ax - cx, cy - ay),
        values: [...line.matchAll(/[ML] ([^ ]+) ([^ ]+)/g)].map(([, x, y]) => Math.hypot(Number(x) - cx, Number(y) - cy) / radius),
        closed: line.endsWith('Z')
      };
    }, style === 'standard');
    expect(geometry.vertices).toBe(5);
    expect(geometry.first[0]).toBeCloseTo(geometry.center[0], 2);
    expect(geometry.first[1]).toBeCloseTo(geometry.center[1] - geometry.radius, 2);
    expect(geometry.secondAngle).toBeCloseTo((style === 'standard' ? -1 : 1) * 2 * Math.PI / 5, 4);
    const expected = style === 'standard' ? [0.25, 1, 0.75, 0] : [0.75, 0, 0.25, 1];
    expect(geometry.values).toHaveLength(expected.length);
    geometry.values.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 4));
    expect(geometry.closed).toBe(false);
  });
}

for (const kind of ['ohlc', 'vohlc'] as const) {
  test(`aligns ${kind} stock candles and wicks to the price scale and saved dates`, async ({ page }) => {
    const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
    await page.goto('./?view=preview&lang=en');
    await page.locator('input[type=file]').first().setInputFiles({
      name: `${kind}-stock.pptx`, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(await buildStockChartFixture(base, kind))
    });
    const volume = kind === 'vohlc';
    const chart = page.locator('.pptxv-chart-svg');
    const candles = chart.locator('.pptxv-chart-stock-candle');
    const wicks = chart.locator('.pptxv-chart-stock-wick');
    await expect(candles).toHaveCount(3);
    await expect(wicks).toHaveCount(3);
    await expect(candles.nth(0)).toHaveCSS('fill', 'rgb(148, 56, 53)');
    await expect(candles.nth(0)).toHaveCSS('stroke', 'rgb(104, 38, 38)');
    await expect(candles.nth(1)).toHaveCSS('fill', 'rgb(220, 239, 229)');
    await expect(candles.nth(1)).toHaveCSS('stroke', 'none');
    await expect(candles.nth(2)).toHaveAttribute('height', '1');
    await expect(chart.locator('.pptxv-chart-legend-item text')).toHaveText([
      ...(volume ? ['Amount'] : []), 'First', 'Top', 'Bottom', 'Last'
    ]);
    await expect(chart.locator('.pptxv-chart-bar')).toHaveCount(volume ? 4 : 0);
    const geometry = await chart.evaluate((svg, hasAmount) => {
      const at = (el: Element, key: string) => Number(el.getAttribute(key));
      const candlesticks = [...svg.querySelectorAll('.pptxv-chart-stock-candle')];
      const first = candlesticks[0];
      const wick = svg.querySelector('.pptxv-chart-stock-wick[data-category-index="0"]')!;
      const frame = wick.parentElement!;
      const ticks = [...svg.querySelectorAll(`.pptxv-chart-axis-label[data-axis="${hasAmount ? 'secondary' : 'primary'}"]`)];
      const zero = at(ticks.find(tick => tick.textContent === '0')!, 'y');
      const perUnit = (at(ticks.find(tick => tick.textContent === '10')!, 'y') - zero) / 10;
      const x = (el: Element) => at(el, 'x') + at(el, 'width') / 2;
      const amount = [...svg.querySelectorAll('.pptxv-chart-bar')];
      return {
        wickY: [at(wick, 'y1'), at(wick, 'y2')], wickExpectedY: [zero + 55 * perUnit, zero + 11 * perUnit],
        priceTop: at(frame, 'y'), clip: frame.getAttribute('overflow'), sameCenter: x(first) - at(wick, 'x1'),
        dateSteps: [(x(candlesticks[1]) - x(first)), (x(candlesticks[2]) - x(candlesticks[1]))],
        amountCenters: amount.slice(0, 3).map((bar, index) => x(bar) - x(candlesticks[index])),
        amountWidth: amount.length ? at(amount[0], 'width') - at(first, 'width') : 0
      };
    }, volume);
    expect(geometry.clip).toBe('hidden');
    geometry.wickY.forEach((y, index) => expect(y).toBeCloseTo(geometry.wickExpectedY[index], 2));
    if (volume) expect(geometry.wickY[0]).toBeLessThan(geometry.priceTop);
    expect(geometry.sameCenter).toBeCloseTo(0, 2);
    expect(geometry.dateSteps[1] / geometry.dateSteps[0]).toBeCloseTo(3, 3);
    for (const offset of [...geometry.amountCenters, geometry.amountWidth]) expect(offset).toBeCloseTo(0, 2);
  });
}

test('clips styled error bars and reveals them with their scatter points', async ({ page }) => {
  const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  const chart = await buildChartErrorBarsFixture(base, 'scatter');
  const fixture = await buildSlideAnimationsFixture(chart, 'scatter-chart');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./?view=preview&lang=en');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'error-bars.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(fixture)
  });
  const svg = page.locator('.pptxv-chart-svg');
  const errors = svg.locator('.pptxv-chart-error-bar');
  await expect(errors).toHaveCount(6);
  const point = svg.locator('.pptxv-chart-marker[data-category-index="2"]');
  const error = (index: number) => svg.locator(`.pptxv-chart-error-bar[data-category-index="${index}"][data-error-axis="y"]`);
  const clipped = error(2);
  const controls = page.getByRole('group', { name: 'Slide animations' });
  const next = controls.getByRole('button', { name: 'Next effect' });
  await controls.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(clipped).toHaveCSS('visibility', 'hidden');
  await next.click();
  await expect(clipped).toHaveCSS('visibility', 'visible');
  await expect(point).toHaveCSS('visibility', 'visible');
  await expect(error(1)).toHaveCSS('visibility', 'hidden');
  await expect(clipped).toHaveCSS('stroke', 'rgb(204, 34, 68)');
  await expect(clipped).toHaveCSS('stroke-width', '2px');
  await expect(clipped).toHaveCSS('stroke-dasharray', '6px, 4px');
  const geometry = await clipped.evaluate((path: SVGPathElement) => {
    const viewport = path.ownerSVGElement!;
    const marker = viewport.parentElement!.querySelector('.pptxv-chart-marker[data-category-index="2"]')!;
    const [stem, cap] = path.getAttribute('d')!.slice(2).split(' M ');
    const [lower, upper] = stem.split(' L ').map(point => Number(point.split(' ')[1]));
    const [left, right] = cap.split(' L ').map(point => Number(point.split(' ')[0]));
    return { top: Math.min(lower, upper) - viewport.y.baseVal.value,
      capCenter: (left + right) / 2 - Number(marker.getAttribute('cx')), capWidth: right - left,
      overflow: getComputedStyle(viewport).overflow };
  });
  expect(geometry.top).toBeCloseTo(0, 2);
  expect(geometry.capCenter).toBeCloseTo(0, 2);
  expect(geometry.capWidth).toBeCloseTo(6, 2);
  expect(geometry.overflow).toBe('hidden');
});

test('paints styled bubbles on numeric axes with authored bounds and legend order', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'cached-bubble.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildBubbleChartFixture(source, '<c:bubbleScale val="150"/><c:showNegBubbles val="1"/><c:sizeRepresents val="w"/>'))
  });
  const chart = page.locator('.pptxv-chart-svg');
  const marks = chart.locator('.pptxv-chart-bubble');
  await expect(marks).toHaveCount(7);
  await expect(chart.locator('.pptxv-chart-legend-item text')).toHaveText(['Measured', 'Reference']);
  await expect(chart.locator('.pptxv-chart-legend-item circle')).toHaveCount(2);
  await expect(chart.locator('.pptxv-chart-axis-label[data-axis="x"]')).toHaveText(['1', '10', '100']);
  await expect(chart.locator('.pptxv-chart-axis-label[data-axis="y"]')).toHaveText(['-10', '0', '10', '20', '30']);
  await expect(chart.locator('svg[overflow="hidden"]')).toHaveCSS('overflow', 'hidden');
  const atSize = (size: number) => chart.locator(`.pptxv-chart-bubble[data-series-index="0"][data-size-value="${size}"]`);
  await expect(atSize(4)).toHaveCSS('fill', 'rgba(40, 85, 170, 0.6)');
  await expect(atSize(4)).toHaveCSS('stroke', 'rgb(18, 52, 86)');
  await expect(atSize(16)).toHaveCSS('fill', 'rgba(255, 0, 0, 0.5)');
  await expect(atSize(16)).toHaveCSS('stroke', 'none');
  await expect(atSize(-9)).toHaveCSS('stroke', 'rgb(255, 136, 0)');
  await expect(atSize(9)).toHaveCSS('fill', 'rgba(40, 85, 170, 0)');
  await expect(atSize(9)).toHaveCSS('stroke-dasharray', '6px, 4px');

  const layout = await chart.evaluate(svg => {
    const at = (node: Element, attr: string) => Number(node.getAttribute(attr));
    const tick = (axis: string, value: string) => [...svg.querySelectorAll(`.pptxv-chart-axis-label[data-axis="${axis}"]`)]
      .find(label => label.textContent === value)!;
    const find = (value: string) => svg.querySelector(`.pptxv-chart-bubble[data-series-index="0"][data-x-value="${value}"]`)!;
    const x10 = at(tick('x', '10'), 'x'), x100 = at(tick('x', '100'), 'x');
    const near = find('10'), far = find('200'), edge = find('100');
    return {
      nearAtTick: [at(near, 'cx') - x10, at(near, 'cy') - at(tick('y', '10'), 'y')],
      logOffset: at(find('20'), 'cx') - (x10 + (x100 - x10) * Math.log10(2)),
      clipped: at(far, 'cx') + at(far, 'r') < x100 && at(edge, 'cx') === x100
    };
  });
  expect(layout.clipped).toBe(true);
  for (const offset of [...layout.nearAtTick, layout.logOffset]) expect(offset).toBeCloseTo(0, 2);
});

test('plots an authored date axis with unequal gaps, reversed bounds and calendar labels', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'date-axis.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildDateChartFixture(source, 'line'))
  });
  const chart = page.locator('.pptxv-chart-svg');
  await expect(chart.locator('.pptxv-chart-category-label')).toHaveText(['1904-01-01', '1904-01-06', '1904-01-11']);
  await expect(chart.locator('.pptxv-chart-marker')).toHaveCount(4);
  await expect(chart.locator('.pptxv-chart-gridline[data-axis="category"]:not(.pptxv-chart-gridline--minor)')).toHaveCount(3);
  await expect(chart.locator('.pptxv-chart-gridline--minor[data-axis="category"][data-value="7"]')).toHaveCSS('stroke', 'rgb(161, 178, 195)');
  await expect(chart.locator('svg[overflow="hidden"]')).toHaveCSS('overflow', 'hidden');
  const offsets = await page.evaluate(() => {
    const svg = document.querySelector('.pptxv-chart-svg')!;
    const attr = (element: Element, name: string) => Number(element.getAttribute(name));
    const at = (serial: number) => svg.querySelector(`.pptxv-chart-marker[data-date-serial="${serial}"]`)!;
    const labels = [...svg.querySelectorAll('.pptxv-chart-category-label')];
    const x0 = attr(labels[0], 'x'), x10 = attr(labels[2], 'x');
    const expected = (day: number) => x0 + (x10 - x0) * day / 10;
    const y4 = attr([...svg.querySelectorAll('.pptxv-chart-axis-label')].find(label => label.textContent === '4')!, 'y');
    const categoryAxis = [...svg.querySelectorAll('.pptxv-chart-axis')].find(line =>
      attr(line, 'x1') === x10 && attr(line, 'x2') === x0 && attr(line, 'y1') === attr(line, 'y2'))!;
    return {
      pixels: [0, 2, 7, 15].map(day => attr(at(day), 'cx') - expected(day)),
      reversed: x0 > x10,
      outside: attr(at(15), 'cx') + attr(at(15), 'r') < x10,
      chronological: [...svg.querySelectorAll('.pptxv-chart-marker')].map(mark => attr(mark, 'data-date-serial')),
      crossing: attr(categoryAxis, 'y1') - y4
    };
  });
  expect(offsets.reversed).toBe(true);
  expect(offsets.outside).toBe(true);
  expect(offsets.chronological).toEqual([0, 2, 7, 15]);
  for (const offset of [...offsets.pixels, offsets.crossing]) expect(offset).toBeCloseTo(0, 2);
});

test('paints a smoothed percent-stacked line through the cached series points', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'cached-percent.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildStackedLineChartFixture(source, 'percentStacked', 'span'))
  });
  const chart = page.locator('.pptxv-chart-svg');
  await expect(chart.locator('.pptxv-chart-line')).toHaveCount(2);
  const layout = await chart.evaluate(svg => {
    const tick = (text: string) => [...svg.querySelectorAll('.pptxv-chart-axis-label')].find(label => label.textContent === text);
    const yZero = Number(tick('0.0%')!.getAttribute('y'));
    const yOne = Number(tick('100.0%')!.getAttribute('y'));
    const markers = (index: number) => [...svg.querySelectorAll(`.pptxv-chart-marker[data-series-index="${index}"]`)].map(marker => ({
      x: Number(marker.getAttribute('cx')), y: Number(marker.getAttribute('cy'))
    }));
    const first = markers(0);
    const second = markers(1);
    const curve = svg.querySelector<SVGPathElement>('.pptxv-chart-line[data-series-index="0"]')!;
    const length = curve.getTotalLength();
    const midpointX = (first[0].x + first[1].x) / 2;
    let lo = 0;
    let hi = length;
    for (let step = 0; step < 20; step++) {
      const mid = (lo + hi) / 2;
      if (curve.getPointAtLength(mid).x > midpointX) lo = mid;
      else hi = mid;
    }
    const point = curve.getPointAtLength((lo + hi) / 2);
    const end = curve.getPointAtLength(length);
    return {
      firstStack: first.map(({ y }) => (y - yZero) / (yOne - yZero)),
      secondStack: second.map(({ y }) => (y - yZero) / (yOne - yZero)),
      deviation: Math.abs(point.y - (first[0].y + first[1].y) / 2),
      endpointError: Math.hypot(end.x - first[2].x, end.y - first[2].y)
    };
  });
  [0.6, -2 / 3, 5 / 6].forEach((value, i) => expect(layout.firstStack[i]).toBeCloseTo(value, 3));
  [1, 1, -1 / 3, 1].forEach((value, i) => expect(layout.secondStack[i]).toBeCloseTo(value, 3));
  expect(layout.deviation).toBeGreaterThan(0.1);
  expect(layout.endpointError).toBeLessThan(0.01);
});

for (const kind of ['standard', 'stacked', 'percentStacked', 'combo'] as const) {
  test(`centers ${kind} area labels in visible bands and honors saved positions`, async ({ page }) => {
    const base = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
    await page.goto('./?view=preview&lang=en');
    await page.locator('input[type=file]').first().setInputFiles({
      name: `${kind}-area-labels.pptx`, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: Buffer.from(await buildAreaLabelsFixture(base, kind))
    });
    const chart = page.locator('.pptxv-chart-svg');
    const labels = chart.locator('.pptxv-chart-data-label');
    const upper = kind === 'combo' ? 2 : 1;
    await expect(labels).toHaveText(['4.0', '2.0', '-4.0', 'Changes2.0', '6.0', '2.0']);
    await expect(labels.nth(3).locator(':scope > tspan')).toHaveText(['Changes', '2.0']);
    const geometry = await chart.evaluate((element, upperSeries) => {
      const svg = element as SVGSVGElement;
      const at = (el: Element, key: string) => Number(el.getAttribute(key));
      const bands = (index: number) => {
        const area = svg.querySelector(`.pptxv-chart-area[data-series-index="${index}"]`)!;
        const points = [...area.getAttribute('d')!.matchAll(/[ML] ([^ ]+) ([^ ]+)/g)].map(([, x, y]) => [Number(x), Number(y)]);
        const viewport = area.parentElement!;
        const top = at(viewport, 'y');
        const bottom = top + at(viewport, 'height');
        return points.slice(0, 4).map(([x, y], point) => {
          const baseY = points[points.length - 1 - point][1];
          return { x, y: (Math.max(top, Math.min(y, baseY)) + Math.min(bottom, Math.max(y, baseY))) / 2, clipped: y < top };
        });
      };
      const areas = new Map([[0, bands(0)], [upperSeries, bands(upperSeries)]]);
      const errors = [...svg.querySelectorAll('text.pptxv-chart-data-label')].flatMap(label => {
        if (label.closest('.pptxv-chart-label')) return [];
        const expected = areas.get(at(label, 'data-series-index'))![at(label, 'data-category-index')];
        return [at(label, 'x') - expected.x, at(label, 'y') - expected.y];
      });
      const box = svg.querySelector<SVGGraphicsElement>('.pptxv-chart-label-background')!.getCTM()!;
      const manual = new DOMPoint(box.e, box.f).matrixTransform(svg.getCTM()!.inverse());
      return { errors, clipped: areas.get(upperSeries)![1].clipped,
        x: manual.x / svg.viewBox.baseVal.width, y: manual.y / svg.viewBox.baseVal.height };
    }, upper);
    expect(geometry.errors).toHaveLength(10);
    for (const error of geometry.errors) expect(error).toBeCloseTo(0, 2);
    if (kind === 'combo') expect(geometry.clipped).toBe(true);
    expect(geometry.x).toBeCloseTo(0.25, 4);
    expect(geometry.y).toBeCloseTo(0.18, 4);
  });
}

test('layers stacked areas behind columns and a line while sharing category positions', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'area-combination.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildAreaCombinationFixture(source))
  });
  const chart = page.locator('.pptxv-chart-svg');
  await expect(chart.locator('.pptxv-chart-area')).toHaveCount(2);
  await expect(chart.locator('.pptxv-chart-bar')).toHaveCount(4);
  await expect(chart.locator('.pptxv-chart-marker')).toHaveCount(4);
  await expect(chart.locator('.pptxv-chart-legend-item text')).toHaveText(['Base', 'Budget', 'Changes', 'Margin']);
  await expect(chart.locator('.pptxv-chart-axis-label[data-axis="secondary"]')).toHaveText(['0%', '25%', '50%', '75%', '100%']);
  const base = chart.locator('.pptxv-chart-area[data-series-index="0"]');
  const changes = chart.locator('.pptxv-chart-area[data-series-index="2"]');
  await expect(base).toHaveCSS('fill', /url\("#pptx-chart-\d+-fill-gradient"\)/);
  await expect(base).toHaveCSS('stroke', 'rgb(18, 52, 86)');
  await expect(changes).toHaveCSS('fill', 'rgba(255, 136, 0, 0.6)');
  await expect(changes).toHaveCSS('stroke', 'none');
  await expect(chart.locator('svg[overflow="hidden"]').first()).toHaveCSS('overflow', 'hidden');
  const layout = await page.evaluate(() => {
    const svg = document.querySelector('.pptxv-chart-svg')!;
    const [base, changes] = [...svg.querySelectorAll('.pptxv-chart-area')];
    const points = (path: Element) => [...(path.getAttribute('d') ?? '').matchAll(/[ML] ([^ ]+) ([^ ]+)/g)]
      .map(([, x, y]) => [Number(x), Number(y)]);
    const bars = [...svg.querySelectorAll('.pptxv-chart-bar')];
    const markers = [...svg.querySelectorAll('.pptxv-chart-marker')];
    const then = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    const at = (element: Element, name: string) => Number(element.getAttribute(name));
    const y = (axis: string, text: string) => at([...svg.querySelectorAll(`.pptxv-chart-axis-label[data-axis="${axis}"]`)]
      .find(node => node.textContent === text)!, 'y');
    const basePoints = points(base), changePoints = points(changes);
    return {
      offsets: bars.flatMap((bar, index) => {
        const x = at(bar, 'x') + at(bar, 'width') / 2;
        return [x - basePoints[index][0], x - at(markers[index], 'cx')];
      }),
      layerOrder: then(base, changes) && then(changes, bars[0]) && then(bars[0], markers[0]),
      outside: changePoints[1][1] < at(changes.parentElement!, 'y'),
      lowerGapSpanned: basePoints[2][1] - (y('primary', '0') + (y('primary', '0') - y('primary', '2')) / 2),
      borrowedBoundary: changePoints[5][1] - basePoints[2][1],
      usesSecondary: at(markers[1], 'cy') - y('secondary', '50%')
    };
  });
  expect(layout.layerOrder).toBe(true);
  expect(layout.outside).toBe(true);
  for (const offset of [...layout.offsets, layout.lowerGapSpanned, layout.borrowedBoundary, layout.usesSecondary]) {
    expect(offset).toBeCloseTo(0, 2);
  }
});

test('aligns combination chart categories while scaling the line on its secondary axis', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'secondary-combination.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildCombinedChartFixture(source, true))
  });
  const chart = page.locator('.pptxv-chart-svg');
  await expect(chart.locator('.pptxv-chart-marker')).toHaveCount(3);
  const measure = () => chart.evaluate(svg => {
    const tick = (axis: string, label: string) => [...svg.querySelectorAll(`.pptxv-chart-axis-label[data-axis="${axis}"]`)]
      .find(element => element.textContent === label)!;
    const position = (element: Element, attribute: string) => Number(element.getAttribute(attribute));
    const bars = (index: number) => [...svg.querySelectorAll(`.pptxv-chart-bar[data-series-index="${index}"]`)] as SVGRectElement[];
    const products = bars(1).map(bar => bar.getBBox());
    const services = bars(2).map(bar => bar.getBBox());
    const markers = [...svg.querySelectorAll('.pptxv-chart-marker')].map(marker => ({
      category: position(marker, 'data-category-index'), x: position(marker, 'cx'), y: position(marker, 'cy')
    }));
    const rightLabels = ['50%', '75%', '25%'].map(label => tick('secondary', label));
    const productsAxisY = position(tick('primary', '40'), 'y');
    const primaryTwenty = position(tick('primary', '20'), 'y');
    const screenBoxes = rightLabels.map(label => label.getBoundingClientRect());
    const legend = svg.querySelector('.pptxv-chart-legend')!.getBoundingClientRect();
    return {
      painted: products[0].width > 0 && legend.width > 0,
      markers,
      centers: markers.map(({ category }) => products[category].x + products[category].width / 2),
      markerY: rightLabels.map(label => position(label, 'y')),
      productsY: products[0].y,
      servicesY: services[0].y,
      expectedProductsY: productsAxisY,
      expectedServicesY: productsAxisY + (productsAxisY - primaryTwenty) / 2,
      rightOfData: position(rightLabels[0], 'x') > Math.max(...products.map(bar => bar.x + bar.width)),
      legendClear: legend.left > Math.max(...screenBoxes.map(box => box.right))
    };
  });
  let layout!: Awaited<ReturnType<typeof measure>>;
  await expect.poll(async () => (layout = await measure()).painted).toBe(true);
  expect(layout.markers.map(marker => marker.category)).toEqual([0, 2, 3]);
  layout.markers.forEach((marker, index) => {
    expect(marker.x).toBeCloseTo(layout.centers[index], 2);
    expect(marker.y).toBeCloseTo(layout.markerY[index], 2);
  });
  expect(layout.markers[0].x).toBeGreaterThan(layout.markers[2].x);
  expect(layout.productsY).toBeCloseTo(layout.expectedProductsY, 2);
  expect(layout.servicesY).toBeCloseTo(layout.expectedServicesY, 2);
  expect(layout.rightOfData).toBe(true);
  expect(layout.legendClear).toBe(true);
});

test('updates chart typography after a host font loads and still preserves slide zoom', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  const bytes = [...await buildChartFontFixture(source)];
  const font = await readFile(resolve('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Italic.ttf'));
  await page.goto('./');
  const entry = new URL(`@fs${resolve('packages/pptx/src/index.ts')}`, page.url()).href;
  const fontUrl = new URL('chart-legend-font.ttf', page.url()).href;
  let releaseFont!: () => void;
  const pendingFont = new Promise<void>(done => { releaseFont = done; });
  await page.route(fontUrl, async route => {
    await pendingFont;
    await route.fulfill({ body: font, contentType: 'font/ttf' });
  });
  const target = { entry, fontUrl, bytes, family: 'Filens Chart Legend', mapped: 'Filens Hosted Legend' };
  try {
    const before = await page.evaluate(async ({ entry, bytes, fontUrl, family, mapped }) => {
      const { createPptxPreviewDriver } = await import(/* @vite-ignore */ entry);
      const host = document.createElement('div');
      host.id = 'chart-font-preview';
      host.style.cssText = 'width:800px;height:600px';
      document.body.append(host);
      const requests: Array<{ family?: string; style?: string }> = [];
      const session = createPptxPreviewDriver().createSession(host, {
        fit: 'none',
        fontLoading: { packs: [], preferLocal: false },
        fontResolver: (request: { fontFamily?: string; fontStyle?: string }) => {
          requests.push({ family: request.fontFamily, style: request.fontStyle });
          if (request.fontFamily !== family) return undefined;
          return { fontFamily: mapped, assets: [{ id: 'chart-legend-italic', fontFamily: mapped, sources: [{ url: fontUrl }], descriptors: { style: 'italic' } }] };
        }
      });
      const input = new Uint8Array(bytes);
      await session.load(input, { descriptor: { source: input, extension: 'pptx' } });
      session.setScale(1.35);
      const legend = host.querySelector('.pptxv-chart-legend-item text')!;
      (window as any).filensChartFonts = { session, host, requests, legend };
      const rows = [...host.querySelectorAll<SVGGraphicsElement>('.pptxv-chart-title > text')];
      return {
        font: getComputedStyle(legend).fontFamily,
        status: session.getState().fonts.find((item: { fontFamily?: string }) => item.fontFamily === family)?.status,
        rows: rows.map(row => [row.textContent, row.getBBox().y])
      };
    }, target);
    expect(before.font).toContain(target.family);
    expect(before.status).toBe('missing');
    expect(before.rows.map(row => row[0])).toEqual(['Net margin report', 'Quarterly view']);
    expect(before.rows[1][1]).toBeGreaterThan(before.rows[0][1] as number);
    releaseFont();
    const legend = page.locator('#chart-font-preview .pptxv-chart-legend-item text').first();
    await expect.poll(() => legend.evaluate(node => getComputedStyle(node).fontFamily)).toContain(target.mapped);
    const after = await page.evaluate(({ family, mapped }) => {
      const { session, host, requests, legend } = (window as any).filensChartFonts;
      const current = session.getState();
      const label = host.querySelector('.pptxv-chart-legend-item text');
      const result = {
        requests: requests.filter((item: { family?: string }) => item.family === family),
        hiddenRequested: requests.some((item: { family?: string }) => item.family === 'Filens Hidden Labels'),
        refreshed: legend !== label,
        style: getComputedStyle(label).fontStyle,
        zoom: current.scale,
        diagnostic: current.fonts.find((item: { fontFamily?: string }) => item.fontFamily === family),
        loaded: [...document.fonts].some(face => face.family === mapped && face.status === 'loaded'),
      };
      session.destroy();
      host.remove();
      return { ...result, released: ![...document.fonts].some(face => face.family === mapped) };
    }, target);
    expect(after).toMatchObject({
      requests: [{ family: target.family, style: 'italic' }], hiddenRequested: false,
      refreshed: true, style: 'italic', zoom: 1.35, loaded: true, released: true,
      diagnostic: { fontFamily: target.family, resolvedFontFamily: target.mapped, source: 'application', status: 'substituted' }
    });
  } finally {
    releaseFont();
  }
});

test('places axis titles beyond their ticks and keeps the secondary title clear of the legend', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'axis-titles.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildChartAxisTitleFixture(source))
  });
  const chart = page.locator('.pptxv-chart-svg');
  const titles = chart.locator('.pptxv-chart-axis-title');
  await expect(titles).toHaveCount(3);
  const measure = () => chart.evaluate(svg => {
    const bounds = (selector: string) => svg.querySelector(selector)!.getBoundingClientRect();
    const tickBounds = (selector: string) => Array.from(svg.querySelectorAll(selector), tick => tick.getBoundingClientRect());
    const category = bounds('.pptxv-chart-axis-title[data-axis="category"]');
    const primary = bounds('.pptxv-chart-axis-title[data-axis="primary"]');
    const secondary = bounds('.pptxv-chart-axis-title[data-axis="secondary"]');
    const legend = bounds('.pptxv-chart-legend');
    const chartBounds = svg.getBoundingClientRect();
    return {
      painted: category.width > 0 && primary.width > 0 && secondary.width > 0 && legend.width > 0,
      categoryClear: category.top > Math.max(...tickBounds('.pptxv-chart-category-label').map(label => label.bottom)),
      primaryClear: primary.right < Math.min(...tickBounds('.pptxv-chart-axis-label[data-axis="primary"]').map(label => label.left)),
      secondaryClear: secondary.left > Math.max(...tickBounds('.pptxv-chart-axis-label[data-axis="secondary"]').map(label => label.right))
        && secondary.right < legend.left,
      inside: category.bottom <= chartBounds.bottom && primary.left >= chartBounds.left && secondary.right <= chartBounds.right
    };
  });
  let layout!: Awaited<ReturnType<typeof measure>>;
  await expect.poll(async () => (layout = await measure()).painted).toBe(true);
  expect(layout).toMatchObject({ categoryClear: true, primaryClear: true, secondaryClear: true, inside: true });
  await expect(titles.first().locator('text')).toHaveText(['Fiscal 年度 trends', 'Q1–Q4']);
  await expect(titles.nth(1)).toHaveAttribute('transform', /rotate\(-90\)/);
  await expect(titles.nth(2)).toHaveAttribute('transform', /rotate\(20\)/);
});

test('places chart and axis titles at authored edges and offsets', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  const input = page.getByLabel('导入文件', { exact: true });
  const chart = page.locator('.pptxv-chart-svg');
  const title = chart.locator('.pptxv-chart-title');
  const load = async (name: string, buffer: Uint8Array) => {
    await input.setInputFiles({ name, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: Buffer.from(buffer) });
    await expect(title).toBeVisible();
  };
  const measure = () => chart.evaluate((svg: SVGSVGElement) => {
    const title = (selector: string) => svg.querySelector<SVGGElement>(selector)!;
    const center = (group: SVGGElement) => group.transform.baseVal.getItem(0).matrix;
    const root = svg.getBoundingClientRect();
    const main = title('.pptxv-chart-title');
    const category = title('[data-axis="category"].pptxv-chart-axis-title');
    const primary = title('[data-axis="primary"].pptxv-chart-axis-title');
    const mainBounds = main.getBoundingClientRect();
    const bar = svg.querySelector('.pptxv-chart-bar')!.getBoundingClientRect();
    return {
      mainLeft: (mainBounds.left - root.left) / root.width,
      mainTop: (mainBounds.top - root.top) / root.height,
      categoryTop: (category.getBoundingClientRect().top - root.top) / root.height,
      categoryX: center(category).e / svg.viewBox.baseVal.width,
      primaryX: center(primary).e / svg.viewBox.baseVal.width,
      primaryY: center(primary).f / svg.viewBox.baseVal.height,
      barHeight: bar.height
    };
  });
  await load('auto-titles.pptx', await buildChartAxisTitleFixture(source, 'bar'));
  const automatic = await measure();
  await load('manual-titles.pptx', await buildManualChartTitleFixture(source));
  await expect(title).toHaveAttribute('transform', /translate/);
  const manual = await measure();
  expect(Math.abs(manual.mainLeft - 0.24)).toBeLessThan(0.015);
  // The browser's fallback font ascent affects the painted edge of the layout box.
  expect(Math.abs(manual.mainTop - 0.36)).toBeLessThan(0.04);
  expect(Math.abs(manual.categoryTop - 0.29)).toBeLessThan(0.015);
  expect(manual.categoryX - automatic.categoryX).toBeCloseTo(0.28, 3);
  expect(manual.primaryX).toBeCloseTo(automatic.primaryX, 3);
  expect(manual.primaryY - automatic.primaryY).toBeCloseTo(-0.16, 3);
  expect(manual.barHeight).toBeGreaterThan(automatic.barHeight);
});

test('lays out vertical chart titles in their authored scripts and column order', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'vertical-titles.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildVerticalChartTitleFixture(source))
  });
  const chart = page.locator('.pptxv-chart-svg');
  const main = chart.locator('.pptxv-chart-title');
  const category = chart.locator('.pptxv-chart-axis-title[data-axis="category"]');
  const primary = chart.locator('.pptxv-chart-axis-title[data-axis="primary"]');
  const secondary = chart.locator('.pptxv-chart-axis-title[data-axis="secondary"]');
  await expect(main.locator('text')).toHaveText(['春A期', '第二季主要產品出貨與收入']);
  await expect(category.locator('text')).toHaveText(['Cafe\u0301 年度𠀀', 'Q1–Q4']);
  await expect(primary.locator('text')).toHaveText(['2026', 'USD']);
  await expect(secondary.locator('text')).toHaveText(['ᠮᠣᠩᠭᠣᠯ', 'ᠪᠢᠴᠢᠭ']);
  await expect(primary).toHaveAttribute('transform', /rotate\(15\)/);
  await expect(secondary).toHaveAttribute('transform', /rotate\(0\)/);
  const measure = (group: typeof main) => group.locator('text').evaluateAll((columns: SVGTextElement[]) => {
    const [first, second] = columns;
    const style = getComputedStyle(first);
    return {
      flow: style.writingMode, orientation: style.textOrientation,
      rightToLeft: first.x.baseVal.getItem(0).value > second.x.baseVal.getItem(0).value,
      down: first.getStartPositionOfChar(0).y < first.getStartPositionOfChar(2).y,
      angles: [0, 1, 2].map(index => first.getRotationOfChar(index))
    };
  });
  expect(await measure(main)).toEqual({ flow: 'vertical-rl', orientation: 'mixed', rightToLeft: true, down: true, angles: [0, 90, 0] });
  expect(await measure(category)).toEqual({ flow: 'vertical-lr', orientation: 'upright', rightToLeft: false, down: true, angles: [0, 0, 0] });
  expect(await measure(primary)).toEqual({ flow: 'vertical-rl', orientation: 'upright', rightToLeft: true, down: true, angles: [0, 0, 0] });
  expect(await measure(secondary)).toMatchObject({ flow: 'vertical-lr', orientation: 'mixed', rightToLeft: false, down: true });
  const readLayout = () => chart.evaluate(svg => {
    // Font refresh can replace the SVG between locator resolution and measurement.
    if (!svg.isConnected) return;
    const title = svg.querySelector<SVGGElement>('.pptxv-chart-title')!;
    const main = title.getBoundingClientRect();
    const scale = title.transform.baseVal.getItem(2).matrix.a;
    const top = svg.getBoundingClientRect().top;
    const columnTop = Math.min(...Array.from(svg.querySelectorAll('.pptxv-chart-bar'), bar => bar.getBoundingClientRect().top));
    return { scale, width: main.width, topGap: main.top - top, plotGap: columnTop - main.bottom };
  });
  let layout!: NonNullable<Awaited<ReturnType<typeof readLayout>>>;
  await expect.poll(async () => {
    const current = await readLayout();
    if (!current) return false;
    layout = current;
    return true;
  }).toBe(true);
  expect(layout.scale).toBeLessThan(1);
  expect(layout.width).toBeGreaterThan(0);
  expect(layout.topGap, JSON.stringify(layout)).toBeGreaterThanOrEqual(0);
  expect(layout.plotGap, JSON.stringify(layout)).toBeGreaterThan(0);
});

test('loads the mixed-script tick face without changing the differently styled legend face', async ({ page }) => {
  const source = await readFile(resolve('apps/demo/public/samples/rich-pptx-shapes.pptx'));
  const deck = Buffer.from(await buildMixedChartLabelFixture(source)).toString('base64');
  const font = await readFile(resolve('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf'));
  await page.goto('./');
  const entry = new URL(`@fs${resolve('packages/pptx/src/index.ts')}`, page.url()).href;
  const family = 'Filens Theme Japanese', mapped = 'Filens Hosted Tick Face';
  await page.evaluate(async ({ entry, deck, fontBytes, family, mapped }) => {
    const { createPptxPreviewDriver } = await import(/* @vite-ignore */ entry);
    const host = document.createElement('div');
    host.id = 'mixed-chart-preview';
    host.style.cssText = 'width:800px;height:600px';
    document.body.append(host);
    const requests: string[] = [];
    const session = createPptxPreviewDriver().createSession(host, {
      fit: 'none', fontLoading: { packs: [], preferLocal: false },
      fontResolver: (request: { fontFamily?: string; fontStyle?: string }) => {
        if (request.fontFamily !== family) return undefined;
        requests.push(request.fontStyle ?? '');
        if (request.fontStyle !== 'normal') return undefined;
        return { fontFamily: mapped, assets: [{ id: 'mixed-chart-bold', fontFamily: mapped,
          descriptors: { weight: '700' }, data: new Uint8Array(fontBytes) }] };
      }
    });
    const input = Uint8Array.from(atob(deck), char => char.charCodeAt(0));
    (window as any).mixedChartFontTest = { session, host, requests };
    await session.load(input, { descriptor: { source: input, extension: 'pptx' } });
  }, { entry, deck, fontBytes: [...font], family, mapped });
  const chart = page.locator('#mixed-chart-preview .pptxv-chart-svg');
  const category = chart.locator('.pptxv-chart-category-label').filter({ hasText: 'Q1' });
  const legend = chart.locator('.pptxv-chart-legend-item text').filter({ hasText: 'Products' });
  await expect(category.locator('tspan')).toHaveText(['Q1 ', '季節 ', 'العَرَبِيَّة']);
  await expect(legend.locator('tspan')).toHaveText(['Products ', '日本語 ', 'العربية']);
  const categoryFont = () => category.locator('tspan').nth(1).evaluate(node => getComputedStyle(node).fontFamily);
  await expect.poll(categoryFont).toContain(mapped);
  expect(await legend.locator('tspan').nth(1).evaluate(node => getComputedStyle(node).fontFamily)).toContain(family);
  expect(await category.locator('tspan').nth(2).evaluate(node => getComputedStyle(node).fontFamily)).toContain('Filens Tick Arabic');
  expect(await legend.locator('tspan').nth(2).evaluate(node => getComputedStyle(node).fontFamily)).toContain('Filens Label Arabic');

  const result = await page.evaluate(({ family, mapped }) => {
    const { session, host, requests } = (window as any).mixedChartFontTest;
    const fonts = session.getState().fonts;
    const loaded = [...document.fonts].some(face => face.family === mapped && face.status === 'loaded');
    session.destroy();
    host.remove();
    return { requests, loaded, released: ![...document.fonts].some(face => face.family === mapped),
      recognized: fonts.some((font: { fontFamily: string; resolvedFontFamily?: string }) => font.fontFamily === family && font.resolvedFontFamily === mapped),
      unused: fonts.some((font: { fontFamily: string }) => font.fontFamily === 'Filens Unused Numeric Han') };
  }, { family, mapped });
  expect(result).toEqual({ requests: ['italic', 'normal'], loaded: true, released: true, recognized: true, unused: false });
});

test('renders guided ellipse arcs with the authored sweep and shape scaling', async ({ page }) => {
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'guided-ellipse.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildGuidedCustomPathFixture())
  });
  const path = page.locator('.pptxv-shape-svg path').first();
  await expect(path).toBeVisible();
  const result = await path.evaluate((element: SVGPathElement) => {
    const { x, y, width, height } = element.getBBox();
    const firstArc = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    firstArc.setAttribute('d', element.getAttribute('d')!.split(' L ')[0]);
    const middle = firstArc.getPointAtLength(firstArc.getTotalLength() / 2);
    return { box: [x, y, width, height], middle: [middle.x, middle.y] };
  });
  [0, 48, 384, 144].forEach((edge, index) => expect(result.box[index]).toBeCloseTo(edge, 1));
  const offset = 30 * 20 / Math.hypot(30, 20);
  const ellipseX = (60 - offset) * 3.2;
  const ellipseY = (40 - offset) * 2.4;
  const [x, y] = result.middle;
  expect(((x - ellipseX) / 96) ** 2 + ((y - ellipseY) / 48) ** 2).toBeCloseTo(1, 3);
  expect(x).toBeGreaterThan(ellipseX);
  expect(y).toBeGreaterThan(96);
});

test('places freeform text inside its authored rectangle on the preview surface', async ({ page }) => {
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'freeform-text.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from(await buildCustomGeometryTextRectangleFixture())
  });
  const centered = page.locator('.pptxv-shape-text').filter({ hasText: 'Grouped guide rectangle' });
  await expect(centered).toBeVisible();
  const layout = await centered.evaluate(element => {
    const shape = element.parentElement!.getBoundingClientRect();
    const text = element.getBoundingClientRect();
    const scale = shape.width / 768;
    return { x: (text.x - shape.x) / scale, center: (text.y + text.height / 2 - shape.y) / scale, width: text.width / scale };
  });
  expect(layout.x).toBeCloseTo(144, 1);
  expect(layout.center).toBeCloseTo(60, 1);
  expect(layout.width).toBeCloseTo(432, 1);
});

test('refreshes PPTX font weights after a font is added and removed', async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/core/src/index.ts')}`, page.url()).href;
  const bytes = [...await readFile(resolve('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'))];
  const weights = await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { renderSlideToElement } = await import(/* @vite-ignore */ moduleUrl);
    const family = 'Filens Dynamic Light';
    const slide = {
      id: 'dynamic-font', index: 0, title: 'Dynamic font', width: 400, height: 200,
      background: { type: 'solid', color: '#ffffff' }, warnings: [],
      items: [{
        id: 'title', kind: 'text', name: 'Title', order: 1, groupPath: [],
        transform: { x: 0, y: 0, width: 320, height: 100, rotation: 0, flipH: false, flipV: false },
        fill: { type: 'none' },
        textFrame: {
          verticalAlign: 'top', padding: { top: 0, right: 0, bottom: 0, left: 0 },
          paragraphs: [{ runs: [{ text: 'Dynamic title', fontSize: 44, fontFamily: family }] }]
        }
      }]
    };
    const presentation = { size: { width: 400, height: 200 }, slides: [slide], media: {}, warnings: [] };
    const weight = () => (renderSlideToElement(slide, presentation).querySelector('.pptxv-run') as HTMLElement).style.fontWeight;
    const before = weight();
    const face = new FontFace(family, new Uint8Array(bytes));
    try {
      await face.load();
      document.fonts.add(face);
      const loaded = weight();
      document.fonts.delete(face);
      return { before, loaded, removed: weight() };
    } finally {
      document.fonts.delete(face);
    }
  }, { moduleUrl, bytes });
  expect(weights).toEqual({ before: '310', loaded: '', removed: '310' });
});

test('stops a cancelled file and preserves the latest preview through switching and destruction', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/core/src/index.ts')}`, page.url()).href;
  const pptxUrl = new URL(`@fs${resolve('packages/pptx/src/index.ts')}`, page.url()).href;
  const sampleUrl = new URL('samples/filens-field-notes.pptx', page.url()).href;
  const result = await page.evaluate(async ({ moduleUrl, pptxUrl, sampleUrl }) => {
    const { createViewer, loadPptx } = await import(/* @vite-ignore */ moduleUrl);
    const standalone = await import(/* @vite-ignore */ pptxUrl);
    const sharesImplementation = standalone.createViewer === createViewer && standalone.loadPptx === loadPptx;
    const bytes = await (await fetch(sampleUrl)).arrayBuffer();
    const delayedFile = () => {
      let release!: (value: ArrayBuffer) => void;
      const file = new File([], 'late.pptx');
      Object.defineProperty(file, 'arrayBuffer', { value: () => new Promise<ArrayBuffer>(done => { release = done; }) });
      return { file, release: () => release(new ArrayBuffer(4)) };
    };
    const controller = new AbortController();
    const direct = delayedFile();
    const pending = loadPptx(direct.file, { signal: controller.signal }).then(
      () => 'parsed', (error: Error) => error.name
    );
    controller.abort();
    direct.release();
    const cancelled = await pending;
    const host = document.createElement('div');
    host.style.cssText = 'width:800px;height:600px';
    document.body.append(host);
    const viewer = createViewer(host);
    let rendered = 0, errors = 0;
    viewer.on('rendered', () => rendered++);
    viewer.on('error', () => errors++);
    try {
      const first = delayedFile();
      const previous = viewer.preview(first.file);
      await viewer.preview(new File([bytes], 'current.pptx'));
      const current = viewer.getState().presentation;
      first.release();
      await previous;
      const latestPreserved = !!current && viewer.getState().presentation === current && !!host.querySelector('.pptxv-slide');
      const last = delayedFile();
      const unfinished = viewer.preview(last.file);
      viewer.destroy();
      last.release();
      await unfinished;
      return { sharesImplementation, cancelled, latestPreserved, rendered, errors, destroyed: !host.childElementCount && !viewer.getState().presentation };
    } finally {
      viewer.destroy();
      host.remove();
    }
  }, { moduleUrl, pptxUrl, sampleUrl });
  expect(result).toEqual({ sharesImplementation: true, cancelled: 'AbortError', latestPreserved: true, rendered: 1, errors: 0, destroyed: true });
  expect(errors).toEqual([]);
});
