import type { Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, open, test } from './lab';

/** A graph's spectrum and spectrogram in the browser: a pendulum's frequency read as theory has it, every setting, the mouse, a project. */

const press = (page: Page, sel: string) => page.locator(sel).first().evaluate((b) => (b as HTMLElement).click());
const loadDesign = (page: Page, d: unknown) => page.evaluate((x) => (window as unknown as { linkageLab: { loadDesign: (x: unknown) => void } }).linkageLab.loadDesign(x), d);
const select = (page: Page, kind: string, id: number) => page.evaluate((s) => (window as unknown as { linkageLab: { select: (x: unknown) => void } }).linkageLab.select(s), { kind, id });

/** A uniform bar 0.5 m long on a pivot, swung 0.1 rad: small swings at (1/2π)√(3g/2L) = 0.8634 Hz, less 1/16 of θ₀² for the swing's size. */
const THETA = 0.1;
const pendulum = { points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 0.5 * Math.sin(THETA), y: -0.5 * Math.cos(THETA), kind: 'free', mass: 0 }], links: [{ id: 0, a: 0, b: 1, mass: 1 }], springs: [], gears: [], meshes: [], rackMeshes: [] };
const F0 = Math.sqrt((3 * 9.81) / (2 * 0.5)) / (2 * Math.PI) / (1 + (THETA * THETA) / 16);

/** The wheel both ways, a drag and a double click at each part of the graph, and the mouse leaving. */
async function workMouse(page: Page) {
  const b = (await page.locator('.graph-panel canvas').boundingBox())!;
  for (const at of [[b.x + 20, b.y + b.height / 2], [b.x + b.width / 2, b.y + b.height - 6], [b.x + b.width / 2, b.y + b.height / 2]] as [number, number][]) {
    await page.mouse.move(...at);
    await page.mouse.wheel(0, -120);
    await page.mouse.wheel(0, 60);
    await page.mouse.wheel(80, 0);
    await page.mouse.down();
    await page.mouse.move(at[0] + 30, at[1] + 15, { steps: 3 });
    await page.mouse.up();
    await page.mouse.dblclick(...at);
  }
  await page.mouse.move(5, 5);
}

test('a pendulum’s spectrum: its frequency as theory has it; every setting; the mouse; a spectrogram; none for a phase plot; kept in a project', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, pendulum);
  await page.evaluate(() => Object.assign(document.getElementById('speed')!, { value: '2' }).dispatchEvent(new Event('input', { bubbles: true })));
  await page.mouse.move(700, 60);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => ((window as unknown as { linkageLab: { sim: { t: number } | null } }).linkageLab.sim?.t ?? 0) > 13, null, { timeout: 30000 });
  await page.keyboard.press('Space');
  await select(page, 'point', 1);
  await page.locator('#inspector .m-row[data-key="x"]').dispatchEvent('click');
  const g = page.locator('.graph-panel');
  const now = g.locator('.g-now');
  await expect(g.locator('.g-opts')).toBeHidden();
  // its spectrum: the strongest peak where theory puts it, to a hundredth of a hertz (its resolution is a tenth)
  await press(page, '.graph-panel [data-mode="spectrum"]');
  await expect(now).toHaveText(/Hz/);
  const f = parseFloat((await now.textContent())!);
  expect(Math.abs(f - F0)).toBeLessThan(0.01);
  await expect(g.locator('.g-title')).toContainText('spectrum');
  // every setting, each showing something
  for (const [sel, values] of [['.g-window', ['flattop', 'none', 'hann']], ['.g-trend', ['linear', 'none', 'mean']], ['.g-span', ['5', '600', '10']], ['.g-scale', ['db', 'psd', 'amplitude']]] as const)
    for (const v of values) {
      await g.locator(sel).selectOption(v);
      await expect(g.locator('.g-wait')).toBeHidden();
    }
  await g.locator('.g-avg input').check();
  await expect(now).toHaveText(/Hz/);
  await workMouse(page);
  await g.locator('.cp-big').click();
  await workMouse(page);
  await g.locator('.cp-big').click();
  // a short span, not averaged
  await g.locator('.g-avg input').uncheck();
  await g.locator('.g-span').selectOption('2');
  await expect(g.locator('.g-wait')).toBeHidden();
  await expect(now).toHaveText(/Hz/);
  // its spectrogram, and its mouse (time as the graph's)
  await press(page, '.graph-panel [data-mode="spectrogram"]');
  await expect(g.locator('.g-scale')).toBeHidden();
  await g.locator('.g-span').selectOption('10');
  await workMouse(page);
  // running: it follows, worked out again as it goes
  await page.keyboard.press('Space');
  await page.waitForTimeout(600);
  await workMouse(page);
  await page.keyboard.press('Space');
  // a phase plot: no spectrum, no controls; back to one quantity, as it was
  await select(page, 'point', 1);
  await page.locator('#inspector .m-row[data-key="y"]').dispatchEvent('click', { shiftKey: true });
  await expect(g.locator('.g-title')).toContainText('2D phase');
  await expect(g.locator('.g-modes')).toBeHidden();
  await page.locator('#inspector .m-row[data-key="y"]').dispatchEvent('click', { shiftKey: true });
  await expect(g.locator('.g-modes')).toBeVisible();
  await expect(g.locator('.g-seg .on')).toHaveText('Spectrogram');
  // in a project, as it was
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  const [d] = await Promise.all([page.waitForEvent('download'), press(page, '#export-project')]);
  const file = JSON.parse(await readFile((await d.path())!, 'utf8'));
  expect(file.graphs[0].spectrum).toEqual({ mode: 'spectrogram', window: 'hann', scale: 'amplitude', trend: 'mean', average: false });
  await press(page, '.graph-panel [data-mode="time"]');
  const [c] = await Promise.all([page.waitForEvent('filechooser'), press(page, '#open-project')]);
  await c.setFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(g.locator('.g-seg .on')).toHaveText('Spectrogram');
  await expect(g.locator('.g-span')).toHaveValue('10');
  expect(errors).toEqual([]);
});
