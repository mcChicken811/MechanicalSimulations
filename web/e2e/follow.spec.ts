import type { Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, lab, open, openExample, test } from './lab';

/** The view following a body: picked, kept with and turned with, the background too; the right-click list; projects. */

type Pt = [number, number];
const press = (page: Page, sel: string) => page.locator(sel).first().evaluate((b) => (b as HTMLElement).click());
const loadDesign = (page: Page, d: unknown) => page.evaluate((x) => (window as unknown as { linkageLab: { loadDesign: (x: unknown) => void } }).linkageLab.loadDesign(x), d);
/** A bar swung from a pivot, another hung from its end, and a spring apart. */
const pendulum = { points: [{ id: 0, x: 0, y: 0.6, kind: 'fixed', mass: 0 }, { id: 1, x: 0.5, y: 0.6, kind: 'free', mass: 1 }, { id: 2, x: 0.9, y: 0.6, kind: 'free', mass: 1 }, { id: 3, x: -1.2, y: 0.4, kind: 'fixed', mass: 0 }, { id: 4, x: -0.6, y: 0.4, kind: 'fixed', mass: 0 }], links: [{ id: 0, a: 0, b: 1, mass: 1 }, { id: 1, a: 1, b: 2, mass: 1 }], springs: [{ id: 0, a: 3, b: 4, k: 10, rest: 0.5 }], gears: [], meshes: [], rackMeshes: [] };
/** Where a joint is drawn (screen px), and how far the view is turned (rad). */
const joint = (page: Page, id: number) => page.evaluate((i) => (({ toScreen, drawn }) => toScreen(drawn.get(i)!))((window as unknown as { linkageLab: { toScreen: (v: Pt) => Pt; drawn: Map<number, Pt> } }).linkageLab), id);
const turn = (page: Page) => page.evaluate(() => (({ toScreen }) => (([a, b]) => -Math.atan2(b[1] - a[1], b[0] - a[0]))([toScreen([0, 0]), toScreen([1, 0])]))((window as unknown as { linkageLab: { toScreen: (v: Pt) => Pt } }).linkageLab));
/** Where bar 1's ends are drawn (together: the next frame may be elsewhere). */
const bar = (page: Page) => page.evaluate(() => (({ toScreen, drawn }) => [0, 1].map((i) => toScreen(drawn.get(i)!)))((window as unknown as { linkageLab: { toScreen: (v: Pt) => Pt; drawn: Map<number, Pt> } }).linkageLab));
const way = ([a, b]: Pt[]) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const target = (page: Page) => page.locator('#follow-target');
const mid = (page: Page, a: number, b: number) =>
  page.evaluate(([i, j]) => {
    const l = (window as unknown as { linkageLab: { toScreen: (v: Pt) => Pt; design: { points: { id: number; x: number; y: number }[] } } }).linkageLab;
    const [p, q] = [i, j].map((id) => l.design.points.find((x) => x.id === id)!);
    return l.toScreen([(p.x + q.x) / 2, (p.y + q.y) / 2]);
  }, [a, b]);

test('what the view follows, picked on the drawing: a body, or on empty space the mechanism; Esc leaves it; a body deleted, or another drawing, the mechanism again', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, pendulum);
  await expect(target(page)).toHaveText('the mechanism');
  await press(page, '#follow-target');
  await expect(page.locator('#hint')).toContainText('what the view should follow');
  await page.mouse.move(700, 120);
  await page.keyboard.press('Escape');
  await expect(target(page)).toHaveText('the mechanism');
  await expect(page.locator('#follow')).not.toBeChecked();
  await press(page, '#follow-target');
  await page.mouse.click(...(await mid(page, 3, 4))); // a spring: no body
  await expect(target(page)).toHaveText('click a body…');
  await page.mouse.click(...(await mid(page, 0, 1)));
  await expect(target(page)).toHaveText('bar 1');
  await expect(page.locator('#follow')).toBeChecked();
  expect(await lab(page, (l) => (l as unknown as { selection: unknown }).selection)).toBeNull(); // (the press picked, and did nothing else)
  // from the right-click list: on, off, and on an empty place picking
  const list = async (at: Pt, text: string) => {
    await page.mouse.click(...at, { button: 'right' });
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
  };
  await list(await mid(page, 1, 2), 'Follow it with the view');
  await expect(target(page)).toHaveText('bar 2');
  await list(await mid(page, 1, 2), 'Follow it with the view');
  await expect(page.locator('#follow')).not.toBeChecked();
  await page.mouse.click(300, 700, { button: 'right' });
  await page.keyboard.type('Follow a body');
  await page.keyboard.press('Enter');
  await expect(target(page)).toHaveText('click a body…');
  await page.mouse.click(300, 700);
  await expect(target(page)).toHaveText('the mechanism');
  await expect(page.locator('#follow')).toBeChecked();
  // deleted; another drawing
  await list(await mid(page, 1, 2), 'Follow it with the view');
  await page.evaluate(() => (window as unknown as { linkageLab: { select: (x: unknown) => void } }).linkageLab.select({ kind: 'link', id: 1 }));
  await page.keyboard.press('Delete');
  await expect(target(page)).toHaveText('the mechanism');
  await list(await mid(page, 0, 1), 'Follow it with the view');
  await openExample(page, 0);
  await expect(target(page)).toHaveText('the mechanism');
  await expect(page.locator('#follow')).not.toBeChecked();
  expect(errors).toEqual([]);
});

test('following a body: it stays as it was on the screen while the view turns; parts are worked where they show; paused, zoomed and panned; another body, none; upright when the run ends', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, pendulum);
  await press(page, '#follow-target');
  await page.mouse.click(...(await mid(page, 0, 1)));
  const was = way([await mid(page, 0, 0), await mid(page, 1, 1)]);
  await page.mouse.move(700, 60);
  await page.keyboard.press('Space');
  let most = 0;
  for (let k = 0; k < 12; k++) {
    await page.waitForTimeout(150);
    most = Math.max(most, Math.abs(await turn(page)));
    expect(Math.cos(way(await bar(page)) - was)).toBeGreaterThan(0.999);
  }
  expect(most).toBeGreaterThan(0.5);
  // paused where it is turned: a press on a bar where it shows takes that bar; the place under the mouse stays as it zooms; the pan holds
  while (Math.abs(await turn(page)) < 0.5) await page.waitForTimeout(16);
  await page.keyboard.press('Space');
  await page.waitForTimeout(100);
  const at = await bar(page);
  await page.mouse.click((at[0][0] + at[1][0]) / 2, (at[0][1] + at[1][1]) / 2);
  expect(await lab(page, (l) => (l as unknown as { selection: unknown }).selection)).toEqual({ kind: 'link', id: 0 });
  await page.mouse.move(...at[1]);
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(100);
  const zoomed = await bar(page);
  expect(Math.hypot(zoomed[1][0] - at[1][0], zoomed[1][1] - at[1][1])).toBeLessThan(1);
  expect(way(zoomed)).toBeCloseTo(way(at), 3);
  await page.mouse.move(500, 700);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(560, 660, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  await page.waitForTimeout(200);
  const panned = await bar(page);
  expect([panned[0][0] - zoomed[0][0], panned[0][1] - zoomed[0][1]].map(Math.round)).toEqual([60, -40]);
  // the other bar: the view goes on from the turn it has; none: it comes upright
  const before = await turn(page);
  await press(page, '#follow-target');
  const [b, c] = [await joint(page, 1), await joint(page, 2)];
  await page.mouse.click((b[0] + c[0]) / 2, (b[1] + c[1]) / 2);
  await expect(target(page)).toHaveText('bar 2');
  expect(await turn(page)).toBeCloseTo(before, 3);
  await press(page, '#follow');
  await expect.poll(() => turn(page)).toBeCloseTo(0, 6);
  // and when the run ends, at once
  await press(page, '#follow');
  await page.keyboard.press('Space');
  await expect.poll(async () => Math.abs(await turn(page))).toBeGreaterThan(0.3);
  await page.keyboard.press('r');
  expect(await turn(page)).toBeCloseTo(0, 9);
  expect(errors).toEqual([]);
});

/** The colour of the page at (x, y). */
async function colour(page: Page, x: number, y: number): Promise<number[]> {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(async (src) => {
    const bmp = await createImageBitmap(await (await fetch(src)).blob());
    const c = new OffscreenCanvas(1, 1).getContext('2d')!;
    c.drawImage(bmp, 0, 0);
    return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, `data:image/png;base64,${png.toString('base64')}`);
}

for (const gl of [true, false])
  test(`the background turns with the view (${gl ? 'WebGL' : 'on a 2D canvas'})`, async ({ page }) => {
    if (!gl)
      await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, t: string, ...a: unknown[]) => unknown;
        HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, t: string, ...a: unknown[]) {
          return t === 'webgl2' ? null : get.call(this, t, ...a);
        } as never;
      });
    test.slow(); // (WebGL is drawn by the processor here)
    const errors = await open(page);
    // an upside-down pendulum, falling; its bar followed until the view is over on its other side
    await loadDesign(page, { ...pendulum, points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 0.05, y: 0.5, kind: 'free', mass: 1 }], links: [{ id: 0, a: 0, b: 1, mass: 1 }], springs: [] });
    await page.evaluate(() => {
      const set = (id: string, v: string) => Object.assign(document.getElementById(id)!, { value: v }).dispatchEvent(new Event('change', { bubbles: true }));
      set('bg-kind', 'mountains');
      const still = document.querySelector<HTMLInputElement>('#bg-animate')!;
      if (still.checked) still.click();
    });
    await page.waitForTimeout(400);
    const [x, top, bottom] = [660, 120, 840];
    const [sky, land] = [await colour(page, x, top), await colour(page, x, bottom)];
    const far = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));
    expect(far(sky, land)).toBeGreaterThan(60);
    /** Whether the sky is at the top and the land at the bottom (the sky paler or deeper, as it is there). */
    const upright = async () => {
      const [t, b] = [await colour(page, x, top), await colour(page, x, bottom)];
      return [far(t, sky) < far(t, land), far(b, land) < far(b, sky)];
    };
    expect(await upright()).toEqual([true, true]);
    await press(page, '#follow-target');
    await page.mouse.click(...(await mid(page, 0, 1)));
    await page.mouse.move(700, 60);
    await page.keyboard.press('Space');
    // paused in the frame it is over (the page's own, as it may be past by the next)
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          const { toScreen } = (window as unknown as { linkageLab: { toScreen: (v: [number, number]) => [number, number] } }).linkageLab;
          const look = () => {
            const [[x0, y0], [x1, y1]] = [toScreen([0, 0]), toScreen([1, 0])];
            if ((x1 - x0) / Math.hypot(x1 - x0, y1 - y0) > -0.9) return void requestAnimationFrame(look);
            document.querySelector<HTMLButtonElement>('#play')!.click();
            done();
          };
          look();
        }),
    );
    await page.waitForTimeout(300);
    expect(await upright()).toEqual([false, false]);
    await page.keyboard.press('r');
    await page.waitForTimeout(300);
    expect(await upright()).toEqual([true, true]);
    expect(errors).toEqual([]);
  });

test('the body followed saved in a project, its view upright; a body the project has not, the mechanism', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  await loadDesign(page, pendulum);
  await press(page, '#follow-target');
  await page.mouse.click(...(await mid(page, 0, 1)));
  await page.mouse.move(700, 60);
  await page.keyboard.press('Space');
  await expect.poll(async () => Math.abs(await turn(page))).toBeGreaterThan(0.3);
  const [d] = await Promise.all([page.waitForEvent('download'), press(page, '#export-project')]);
  const file = JSON.parse(await readFile((await d.path())!, 'utf8'));
  expect([file.follow, file.controls.follow, Object.keys(file.view).sort()]).toEqual([{ kind: 'link', id: 0 }, true, ['ox', 'oy', 'scale']]);
  const load = async (body: object) => {
    const [c] = await Promise.all([page.waitForEvent('filechooser'), press(page, '#open-project')]);
    await c.setFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(body)) });
    await expect(page.locator('#hint')).toContainText('Opened project');
  };
  await openExample(page, 1);
  await load(file);
  await expect(target(page)).toHaveText('bar 1');
  await expect(page.locator('#follow')).toBeChecked();
  expect(await turn(page)).toBeCloseTo(0, 9);
  await load({ ...file, follow: { kind: 'link', id: 77 } });
  await expect(target(page)).toHaveText('the mechanism');
  await load({ ...file, follow: undefined });
  await expect(target(page)).toHaveText('the mechanism');
  expect(errors).toEqual([]);
});
