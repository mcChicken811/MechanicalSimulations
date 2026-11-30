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
  b = await box(g);
  expect([Math.round(b.width), Math.round(b.height)]).toEqual([110, 120]);
  expect(await scaleOf(g)).toBeCloseTo(0.5, 2); // (the width: 110 of 220)
  expect([b.x, b.y].map(Math.round)).toEqual([was.x, was.y].map(Math.round));
  // back: scaled up first, to 1, then larger
  await dragCorner(page, g, 220 - 110 + 50, 150 - 120 + 30);
  b = await box(g);
  expect(await scaleOf(g)).toBeCloseTo(1, 3);
  expect([Math.round(b.width), Math.round(b.height)]).toEqual([270, 180]);
  expect(errors).toEqual([]);
});
