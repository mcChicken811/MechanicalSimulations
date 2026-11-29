import type { Page } from '@playwright/test';
import { barMid, expect, lab, open, test } from './lab';

/** The page's smaller controls: settings kept in the browser, number boxes dragged, levers, a PID controller's sensor picked, the right-click list by keyboard, the beam colouring, deleting parts with controllers, panning. */

const press = (page: Page, sel: string) => page.locator(sel).first().evaluate((b) => (b as HTMLElement).click());

/** Opens an example by its name's start. */
async function example(page: Page, name: string) {
  await page.evaluate((n) => {
    const l = (window as unknown as { linkageLab: { examples: string[]; openExample: (i: number) => void } }).linkageLab;
    l.openExample(l.examples.findIndex((x) => x.startsWith(n)));
  }, name);
}
const select = (page: Page, s: { kind: string; id: number } | null) => page.evaluate((x) => (window as unknown as { linkageLab: { select: (y: unknown) => void } }).linkageLab.select(x), s);

for (const [what, stored] of [
  ['good', { deflection: { on: true, scale: 50, E: 1e11, I: 2e-8 }, 'beam-colour': { q: 'M', mode: 'dist', scale: 'set', fixed: { M: 3, x: 'y' } }, integrator: { integrator: 'rk45', h: 0.002, tolerance: 1e-7 }, breaking: { on: true, at: 4 } }],
  ['odd', { deflection: { on: 'x', scale: -1, E: 'no' }, 'beam-colour': { q: 'Z', mode: 1, scale: null, fixed: 3 }, integrator: { integrator: 'nope', h: 9, tolerance: -1 }, breaking: 'x' }],
] as const)
  test(`settings kept in the browser read back (${what} ones)`, async ({ page }) => {
    await page.addInitScript((s) => {
      for (const [k, v] of Object.entries(s)) localStorage.setItem(`linkage-lab:${k}`, JSON.stringify(v));
      localStorage.setItem('linkage-lab:background', '{not json');
    }, stored as Record<string, unknown>);
    const errors = await open(page);
    expect(await lab(page, (l) => l.design.points.length)).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

test('number boxes dragged sideways (finer with Alt, coarser with Shift, put back with Esc), clicked to type', async ({ page }) => {
  const errors = await open(page);
  await example(page, 'Simple pendulum');
  const id = await lab(page, (l) => l.design.points.find((p) => p.id !== undefined)!.id);
  await select(page, { kind: 'point', id });
  const box = page.locator('#i-x');
  const before = await box.inputValue();
  const drag = async (dx: number, keys: string[] = [], cancel = false) => {
    const b = (await box.boundingBox())!;
    for (const k of keys) await page.keyboard.down(k);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 5 });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    for (const k of keys) await page.keyboard.up(k);
  };
  await drag(40);
  await expect.poll(() => box.inputValue()).not.toBe(before);
  await drag(-30, ['Alt']);
  await drag(20, ['Shift']);
  await drag(25, [], true); // put back
  const n = page.locator('#inspector input[type="number"][step="1"]').first();
  if (await n.count()) await n.dispatchEvent('pointerdown');
  await box.click(); // a click: typing
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  expect(errors).toEqual([]);
});

test('levers dragged up and down, double-clicked to centre, editing and running; their settings opened', async ({ page }) => {
  const errors = await open(page);
  await example(page, 'Twin-rotor drone');
  const tracks = page.locator('.lever-track');
  await expect(tracks.first()).toBeVisible();
  const drag = async (i: number) => {
    const b = (await tracks.nth(i).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + 8, { steps: 4 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 1, { steps: 2 }); // near the centre: it snaps there
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 8, { steps: 4 });
    await page.mouse.up();
    await tracks.nth(i).dblclick();
  };
  await drag(0);
  await page.locator('.lever-name').first().click();
  await expect(page.locator('#inspector')).toContainText('ever');
  await page.mouse.move(700, 450);
  await page.keyboard.press('Space');
  await drag(1);
  await page.waitForTimeout(200);
  await page.keyboard.press('Space');
  await page.keyboard.press('r');
  // a lever on a PID controller
  await example(page, 'Robot-arm joint held by a PID');
  if (await tracks.count()) await drag(0);
  expect(errors).toEqual([]);
});

test('a PID controller’s sensor picked on a joint, a bar and a gear; deleting a gear with its lever and controller', async ({ page }) => {
  const errors = await open(page);
  await example(page, 'Robot-arm joint held by a PID');
  const g = await lab(page, (l) => (l.design.gears as { id: number; motor?: { pid?: unknown } }[]).find((x) => x.motor?.pid)!.id);
  const pick = async (at: [number, number]) => {
    await select(page, { kind: 'pid', id: g });
    await press(page, '#i-psensor');
    await page.mouse.click(...at);
    // the menu of what it can measure there: each quantity's first offered (the menu sits beside the click)
    const chosen = await page.evaluate(() => {
      const b = [...document.querySelectorAll<HTMLElement>('.sm-title')].find((t) => t.offsetParent)?.parentElement?.querySelector<HTMLElement>('[data-q]');
      b?.click();
      return !!b;
    });
    if (!chosen) await page.keyboard.press('Escape');
  };
  const bar = await lab(page, (l) => l.design.links[0].id);
  await pick(await barMid(page, bar));
  const pt = await lab(page, (l) => l.toScreen([l.design.points[1].x, l.design.points[1].y]));
  await pick(pt);
  const gc = await lab(page, (l) => {
    const gear = l.design.gears[0];
    const c = l.design.points.find((p) => p.id === gear.center)!;
    return l.toScreen([c.x + gear.radius * 0.7, c.y]);
  });
  await pick(gc);
  // the lever on its own, then the gear with its motor's controller
  await select(page, { kind: 'lever', id: g });
  await page.keyboard.press('Delete');
  await select(page, { kind: 'pid', id: g });
  await page.keyboard.press('Delete');
  await select(page, { kind: 'gear', id: g });
  await page.keyboard.press('Delete');
  expect(errors).toEqual([]);
});

test('the right-click list by keyboard: moved through, a slider set in its row, run with Enter; the beam colouring chosen; the view panned with a right drag', async ({ page }) => {
  const errors = await open(page);
  await page.mouse.click(900, 200, { button: 'right' });
  await page.keyboard.type('speed');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  const slider = page.locator('.palette input[type="range"], #palette input[type="range"]').first();
  if (await slider.count()) {
    await slider.evaluate((el) => {
      (el as HTMLInputElement).value = (el as HTMLInputElement).max;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  await page.keyboard.press('Escape');
  await page.mouse.click(900, 200, { button: 'right' });
  await page.keyboard.type('gravity');
  await page.keyboard.press('Enter');
  // the beam colouring: each switch, then a scale set by hand
  for (const b of await page.locator('#beam-colour .seg button').all()) await b.evaluate((x) => (x as HTMLElement).click());
  const scale = page.locator('#beam-scale');
  if (await scale.count())
    await scale.evaluate((el) => {
      (el as HTMLInputElement).value = '12';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  // panned
  await page.mouse.move(800, 400);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(860, 440, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  expect(errors).toEqual([]);
});
