import type { Page } from '@playwright/test';
import { expect, lab, open, openExample, test } from './lab';

/** The graph panel's mouse: zooming and scrolling each axis, dragging, double-clicks; phase plots turned; a bar's diagram; the status bar's energy figures. */

/** The graph's canvas box on the page. */
const canvasBox = async (page: Page) => (await page.locator('#graph canvas').boundingBox())!;

/** Over the value axis, the time axis and the plot (the plot's margins: 58 px left, 22 px below). */
async function zones(page: Page) {
  const b = await canvasBox(page);
  return { y: [b.x + 20, b.y + b.height / 2], x: [b.x + b.width / 2, b.y + b.height - 6], plot: [b.x + b.width / 2, b.y + b.height / 2] } as Record<'x' | 'y' | 'plot', [number, number]>;
}

/** The wheel both ways, a drag and a double click at each zone, and the mouse leaving. */
async function workMouse(page: Page) {
  const z = await zones(page);
  for (const at of [z.y, z.x, z.plot]) {
    await page.mouse.move(...at);
    await page.mouse.wheel(0, 120);
    await page.mouse.wheel(0, -60);
    await page.mouse.wheel(80, 0);
    await page.mouse.down();
    await page.mouse.move(at[0] + 30, at[1] + 15, { steps: 3 });
    await page.mouse.up();
    await page.mouse.dblclick(...at);
  }
  await page.mouse.move(5, 5);
}

test('a graph zoomed, scrolled and dragged on each axis, enlarged, back to now; a 3D phase plot turned; a bar’s diagram', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, 0);
  await page.mouse.move(700, 450);
  await page.keyboard.press('Space');
  await page.waitForTimeout(1200);
  await page.keyboard.press('Space');
  const id = await lab(page, (l) => l.design.links[l.design.links.length - 1].id);
  await page.evaluate((b) => (window as unknown as { linkageLab: { select: (s: { kind: string; id: number }) => void } }).linkageLab.select({ kind: 'link', id: b }), id); // (it has swung from where it was drawn)
  const rows = page.locator('#inspector .m-row:not(.m-beam)');
  await rows.nth(0).dispatchEvent('click'); // (the inspector slides away when the mouse leaves it)
  await expect(page.locator('#graph')).toBeVisible();
  await workMouse(page);
  await page.locator('#graph .g-big').click();
  await workMouse(page);
  await page.locator('#graph .g-big').click();
  // a 2D phase plot, then 3D: turned by dragging, back with a double click
  await rows.nth(1).dispatchEvent('click', { shiftKey: true });
  await workMouse(page);
  await rows.nth(2).dispatchEvent('click', { shiftKey: true });
  await expect(page.locator('#graph .g-title')).toContainText('3D phase');
  await workMouse(page);
  await rows.nth(3).dispatchEvent('click', { shiftKey: true }); // a fourth replaces the third
  await rows.nth(2).dispatchEvent('click', { shiftKey: true }); // out again
  await rows.nth(0).dispatchEvent('click', { shiftKey: true }); // the first out: the next takes its place
  await expect(page.locator('#graph .g-title')).toContainText('2D phase');
  // a bar's diagram: only its values zoom and slide
  await page.locator('#inspector .m-row.m-beam').first().dispatchEvent('click');
  await expect(page.locator('#graph .g-title')).toContainText('along');
  await workMouse(page);
  await rows.nth(0).dispatchEvent('click', { shiftKey: true }); // no phase plot from a diagram: the quantity replaces it
  await page.keyboard.press('Space'); // running: it follows the latest time, scrolled back with the wheel
  await page.waitForTimeout(400);
  await workMouse(page);
  await page.keyboard.press('Space');
  await page.locator('#graph .g-close').click();
  await expect(page.locator('#graph')).toBeHidden();
  expect(errors).toEqual([]);
});

test('every energy figure on the status bar graphed, closed on a second press, added to a phase plot with shift', async ({ page }) => {
  const errors = await open(page);
  const i = await lab(page, (l) => (l as unknown as { examples: string[] }).examples.indexOf('Motor car on wheels over hills'));
  await openExample(page, i);
  await page.evaluate(() => (document.querySelector('#friction') as HTMLInputElement).click()); // heat as well as motor work
  await page.mouse.move(700, 450);
  await page.keyboard.press('Space');
  await page.waitForTimeout(800);
  await page.keyboard.press('Space');
  const keys = await page.locator('#status [data-q]').evaluateAll((bs) => bs.map((b) => (b as HTMLElement).dataset.q!));
  expect(keys).toEqual(expect.arrayContaining(['E', 'budget']));
  for (const k of keys) {
    await page.locator(`#status [data-q="${k}"]`).dispatchEvent('pointerdown');
    await expect(page.locator('#graph')).toBeVisible();
    await page.waitForTimeout(50);
  }
  await page.locator(`#status [data-q="${keys[0]}"]`).dispatchEvent('pointerdown', { shiftKey: true });
  await page.locator(`#status [data-q="${keys.at(-1)}"]`).dispatchEvent('pointerdown');
  await page.locator(`#status [data-q="${keys.at(-1)}"]`).dispatchEvent('pointerdown'); // the one open: closed
  await expect(page.locator('#graph')).toBeHidden();
  expect(errors).toEqual([]);
});
