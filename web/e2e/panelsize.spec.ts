import type { Locator, Page } from '@playwright/test';
import { expect, open, openExample, test } from './lab';

/** Panels in the drawing resized by their corner, popped up when drawn small, enlarged in the middle of the screen. */

const box = async (l: Locator) => (await l.boundingBox())!;
/** The scale a panel is drawn at (its --k). */
const scaleOf = (p: Locator) => p.evaluate((e) => Number((e as HTMLElement).style.getPropertyValue('--k')));

/** A graph of a running example's first quantity, paused. */
async function graph(page: Page) {
  await openExample(page, 0);
  await page.mouse.move(700, 450);
  await page.keyboard.press('Space');
  await page.waitForTimeout(600);
  await page.keyboard.press('Space');
  await page.evaluate(() => (window as unknown as { linkageLab: { select: (s: unknown) => void } }).linkageLab.select({ kind: 'point', id: 5 }));
  await page.locator('#inspector .m-row').first().dispatchEvent('click');
  const g = page.locator('.graph-panel');
  await expect(g).toBeVisible();
  // up and left, clear of the status bar and the inspector
  const h = await box(g.locator('.cp-head'));
  await page.mouse.move(h.x + 10, h.y + 8);
  await page.mouse.down();
  await page.mouse.move(300, 120, { steps: 5 });
  await page.mouse.up();
  await page.mouse.click(700, 60, { button: 'middle' }); // (none selected)
  return g;
}

/** Drag a panel's corner by (dx, dy), in steps. */
async function dragCorner(page: Page, p: Locator, dx: number, dy: number) {
  const b = await box(p.locator('.cp-grip'));
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

test('a panel resized by its corner: its size at its scale; past its smallest, scaled down, following the pointer; dragged back, scaled up first', async ({ page }) => {
  const errors = await open(page);
  const g = await graph(page);
  const was = await box(g);
  expect(await scaleOf(g)).toBeCloseTo(1, 3);
  // larger: the size, not the scale
  await dragCorner(page, g, 80, 40);
  let b = await box(g);
  expect([Math.round(b.width - was.width), Math.round(b.height - was.height), await scaleOf(g)]).toEqual([80, 40, 1]);
  // smaller than its smallest (220 × 150): scaled down, its corner where the pointer is
  await dragCorner(page, g, -(b.width - 110), -(b.height - 120));
  await expect.poll(() => scaleOf(g)).toBeCloseTo(0.5, 2);
  b = await box(g);
  expect([Math.round(b.width), Math.round(b.height)]).toEqual([110, 120]); // (the width: 110 of 220)
  expect([b.x, b.y].map(Math.round)).toEqual([was.x, was.y].map(Math.round));
  // back: scaled up first, to 1, then larger
  await dragCorner(page, g, 220 - 110 + 50, 150 - 120 + 30);
  await expect.poll(() => scaleOf(g)).toBeCloseTo(1, 3);
  b = await box(g);
  expect([Math.round(b.width), Math.round(b.height)]).toEqual([270, 180]);
  expect(errors).toEqual([]);
});

/** A point of the drawing itself, with no panel over it. */
const free = (page: Page) =>
  page.evaluate(() => {
    for (const [x, y] of [[900, 600], [560, 640], [760, 300], [400, 500], [1000, 200], [700, 90]]) if (document.elementFromPoint(x, y)?.id === 'canvas') return [x, y] as [number, number];
    throw new Error('no drawing in view');
  });
/** Press the drawing: no panel selected. */
const deselect = async (page: Page) => page.mouse.click(...(await free(page)));

/** Zoom the drawing by f, with the wheel. */
async function zoom(page: Page, f: number) {
  await page.mouse.move(...(await free(page))); // (over a panel the wheel is the panel's)
  await page.mouse.wheel(0, -Math.log(f) / 0.0015);
  await page.waitForTimeout(150);
}

test('a panel drawn small enough to show only its name: a click pops it up at its own size, until it is no longer selected, unless kept or moved; drawn smaller, a click does nothing', async ({ page }) => {
  const errors = await open(page);
  const g = await graph(page);
  const own = await box(g);
  await g.locator('.cp-head').click({ position: { x: 12, y: 8 } }); // collapsed: it opens out when it pops up, and is collapsed again after
  await expect(g).toHaveClass(/collapsed/);
  await zoom(page, 0.4);
  await expect(g).toHaveClass(/detail-title/);
  const small = await box(g);
  const middle = [small.x + small.width / 2, small.y + small.height / 2];
  await page.mouse.click(...(middle as [number, number]));
  await expect(g).not.toHaveClass(/detail-title|collapsed/);
  await expect.poll(() => scaleOf(g)).toBeCloseTo(1, 3);
  let b = await box(g);
  expect([Math.round(b.width), Math.round(b.height)]).toEqual([Math.round(own.width), Math.round(own.height)]);
  expect([b.x + b.width / 2 - middle[0], b.y + b.height / 2 - middle[1]].map((v) => Math.abs(v) < 2)).toEqual([true, true]); // (where it was, unless off the screen)
  await expect(g.locator('.cp-keep')).toBeVisible();
  // pressed inside: still selected, still up; the drawing pressed: back as it was
  await g.locator('canvas').click();
  await expect(g).not.toHaveClass(/detail-title/);
  await deselect(page);
  await expect(g).toHaveClass(/detail-title/);
  await expect(g).toHaveClass(/collapsed/);
  expect(await box(g)).toEqual(small);
  // kept with its ✓: it stays after
  await page.mouse.click(...(middle as [number, number]));
  await g.locator('.cp-keep').click();
  await expect(g.locator('.cp-keep')).toBeHidden();
  await deselect(page);
  await page.waitForTimeout(150); // (its scale is set at the next frame)
  expect(await scaleOf(g)).toBeCloseTo(1, 3);
  // moved: kept too
  await zoom(page, 0.4);
  b = await box(g);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  b = await box(g.locator('.cp-head'));
  await page.mouse.move(b.x + 10, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 40, { steps: 4 });
  await page.mouse.up();
  await deselect(page);
  await page.waitForTimeout(150); // (its scale is set at the next frame)
  expect(await scaleOf(g)).toBeCloseTo(1, 3);
  // drawn smaller still: blank, and a click changes nothing (scaled down by its corner to 0.4, then zoomed out by half: 0.2)
  b = await box(g);
  await dragCorner(page, g, -(b.width - 88), -(b.height - 60));
  await zoom(page, 0.5);
  await expect(g).toHaveClass(/detail-blank/);
  b = await box(g);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  expect(await box(g)).toEqual(b);
  await expect(g).not.toHaveClass(/collapsed/);
  expect(errors).toEqual([]);
});

test('a panel enlarged: in the middle of the screen whatever the view does, not dragged, its button the shrink button; a press anywhere else shrinks it back', async ({ page }) => {
  const errors = await open(page);
  const g = await graph(page);
  const was = await box(g);
  const big = g.locator('.cp-big');
  await expect(big).toHaveAttribute('title', 'Enlarge');
  await big.click();
  await expect(big).toHaveAttribute('title', 'Shrink back');
  await expect(g).toHaveClass(/enlarged/);
  await page.waitForTimeout(100);
  const middle = await box(g);
  const vw = page.viewportSize()!;
  expect([Math.round(middle.x + middle.width / 2), Math.round(middle.y + middle.height / 2)]).toEqual([vw.width / 2, vw.height / 2]);
  // the view panned (a middle drag) and zoomed: it stays, at its own scale
  const at = await free(page);
  await page.mouse.move(...at);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(at[0] - 120, at[1] - 80, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  await zoom(page, 0.6);
  await page.waitForTimeout(100);
  await expect(g).toHaveClass(/enlarged/);
  expect(await box(g)).toEqual(middle);
  expect(await scaleOf(g)).toBe(1);
  // its title bar: not a handle while enlarged (no drag, no collapse)
  const h = await box(g.locator('.cp-head'));
  await page.mouse.move(h.x + 30, h.y + 8);
  await page.mouse.down();
  await page.mouse.move(h.x + 130, h.y + 80, { steps: 4 });
  await page.mouse.up();
  await page.mouse.click(h.x + 30, h.y + 8);
  await expect(g).not.toHaveClass(/collapsed/);
  expect(await box(g)).toEqual(middle);
  // pressed inside: still enlarged; a click anywhere else (the side bar, the drawing): back where it was, as the view now has it
  await g.locator('canvas').click();
  await expect(g).toHaveClass(/enlarged/);
  await page.locator('#toolbar .block').first().dispatchEvent('pointerdown', { button: 0 });
  await expect(g).not.toHaveClass(/enlarged/);
  await expect(big).toHaveAttribute('title', 'Enlarge');
  await expect.poll(() => scaleOf(g)).toBeCloseTo(0.6, 3);
  const back = await box(g);
  expect(back.width).toBeCloseTo(was.width * 0.6, 0);
  await big.click();
  await page.waitForTimeout(150); // (in the middle at the next frame: the drawing pressed is clear of it)
  await deselect(page);
  await expect(g).not.toHaveClass(/enlarged/);
  await big.click(); // (and by its own button)
  await big.click();
  await expect(g).not.toHaveClass(/enlarged/);
  await page.waitForTimeout(100);
  expect(await box(g)).toEqual(back);
  expect(errors).toEqual([]);
});
