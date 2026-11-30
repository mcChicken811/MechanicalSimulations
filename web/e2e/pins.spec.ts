import type { Locator, Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { barMid, expect, lab, open, openExample, test } from './lab';

/** Panels pinned on the drawing: the equations, the status bar, inspectors of parts (linked to them, deprecated when they go). */

const select = (page: Page, kind: string, id: number) => page.evaluate((s) => (window as unknown as { linkageLab: { select: (x: unknown) => void } }).linkageLab.select(s), { kind, id });
const loadDesign = (page: Page, d: unknown) => page.evaluate((x) => (window as unknown as { linkageLab: { loadDesign: (x: unknown) => void } }).linkageLab.loadDesign(x), d);
/** Press a button itself (a side panel may have slid away). */
const press = (page: Page, sel: string) => page.locator(sel).first().evaluate((b) => (b as HTMLElement).click());
/** A press on the drawing that selects no panel, and leaves the part selected. */
const deselect = (page: Page) => page.mouse.click(640, 90, { button: 'middle' });
const pinPart = async (page: Page, kind: string, id: number) => {
  await select(page, kind, id);
  await press(page, '#inspector h4 .pin');
};
const pinned = (page: Page) => page.locator('.pinned-inspector');
/** Move a canvas panel by its title bar to (x, y). */
async function moveTo(page: Page, p: Locator, x: number, y: number) {
  const b = (await p.locator('.cp-head').boundingBox())!;
  await page.mouse.move(b.x + 8, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(x + 8, y + 8, { steps: 4 });
  await page.mouse.up();
}
/** The far ends of the links drawn, on the screen. */
const linkEnds = (page: Page) => page.locator('#canvas-panels g').evaluateAll((gs) => gs.filter((g) => (g as SVGElement).style.display !== 'none').map((g) => ['x2', 'y2'].map((k) => Number(g.children[0].getAttribute(k)))));
const near = (ends: number[][], at: number[]) => ends.some(([x, y]) => Math.hypot(x - at[0], y - at[1]) < 2);

/** Two bars hung from a pivot, and a third apart. */
const bars = { points: [{ id: 0, x: 0, y: 0.6, kind: 'fixed', mass: 0 }, { id: 1, x: 0.5, y: 0.6, kind: 'free', mass: 1 }, { id: 2, x: 0.9, y: 0.6, kind: 'free', mass: 1 }, { id: 3, x: -1, y: 0.4, kind: 'fixed', mass: 0 }, { id: 4, x: -0.6, y: 0.4, kind: 'free', mass: 0 }], links: [{ id: 0, a: 0, b: 1, mass: 1 }, { id: 1, a: 1, b: 2, mass: 1 }, { id: 2, a: 3, b: 4, mass: 2 }], springs: [], gears: [], meshes: [], rackMeshes: [] };

test('the equations pinned on the drawing: not at the side, kept up to date, zoomed with it; closed, back at the side', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, bars);
  const side = page.locator('#eom-wrap');
  await press(page, '#eom-pin');
  const p = page.locator('.pinned-eom');
  await expect(side).toBeHidden();
  await expect(p.locator('#eom')).toContainText('Generalized coordinates');
  await expect(p).toContainText('3 DOF');
  // typeset again as the drawing changes
  await select(page, 'point', 4);
  await page.keyboard.press('Delete');
  await expect(p).toContainText('2 DOF');
  // zoomed with the drawing; long equations scroll within it, by the wheel
  const before = (await p.boundingBox())!;
  await page.mouse.move(640, 120);
  await page.mouse.wheel(0, 150);
  await page.waitForTimeout(200);
  expect((await p.boundingBox())!.width).toBeCloseTo(before.width * Math.exp(-0.225), 0);
  // the mouse at its part of the right edge brings no side panel; the list offers to unpin it
  await page.mouse.move(1398, 100);
  await page.waitForTimeout(300);
  await expect(side).toBeHidden();
  expect(await page.locator('.edge-tab.right.shown').count()).toBeLessThanOrEqual(1); // (the inspector's at most)
  await page.mouse.click(640, 400, { button: 'right' });
  await page.keyboard.type('unpin the equations');
  await page.keyboard.press('Enter');
  await expect(p).toHaveCount(0);
  await expect(side).toBeVisible();
  await press(page, '#eom-toggle'); // (it starts folded)
  await expect(side.locator('#eom')).toContainText('2 DOF');
  // and again, folded at the side: it opens out on the drawing, and is folded again at the side
  await press(page, '#eom-toggle');
  await press(page, '#eom-pin');
  await expect(p.locator('#eom')).toBeVisible();
  await press(page, '.pinned-eom .cp-close');
  await expect(side).toBeVisible();
  await expect(side.locator('#eom')).toBeHidden();
  expect(errors).toEqual([]);
});

test('the status bar pinned on the drawing: not at the side, live, its figures graphed into the selected graph; closed, back at the side', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, bars);
  const side = page.locator('#status-bar');
  await press(page, '#status-pin');
  const p = page.locator('.pinned-status');
  await expect(side).toBeHidden();
  await expect(p).toContainText('Editing · 3 bars');
  await page.mouse.move(640, 120);
  await page.keyboard.press('Space');
  await expect(p).toContainText('Running');
  await page.waitForTimeout(300);
  await page.keyboard.press('Space');
  await expect(p).toContainText('Paused');
  // its figures: a graph, selected; shift-pressed, into that graph's phase plot (pressing it does not select the panel instead)
  await p.locator('[data-q="E"]').click();
  const g = page.locator('.graph-panel');
  await expect(g).toHaveClass(/selected/);
  await select(page, 'link', 0);
  await page.locator('#inspector .m-row[data-key="xG"]').dispatchEvent('click', { shiftKey: true });
  await expect(g.locator('.g-title')).toContainText('phase');
  await expect(g).toHaveCount(1);
  await press(page, '.pinned-status .cp-close');
  await expect(side).toBeVisible();
  await expect(side).toContainText('Paused');
  await page.keyboard.press('r');
  await expect(side).toContainText('Editing');
  expect(errors).toEqual([]);
});

test('a part’s inspector pinned: the side one says so and shows the next part; edited each on its own; linked to its part; closed, back at the side', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, bars);
  const side = page.locator('#inspector');
  const mass = (i: number) => lab(page, (l) => l.design.links.map((x) => (x as unknown as { mass: number }).mass)).then((m) => m[i]);
  await pinPart(page, 'link', 0);
  const [a, b] = [pinned(page).nth(0), pinned(page).nth(1)];
  await expect(a.locator('.cp-name')).toHaveText('Bar 1 (A–B)');
  await expect(side).toContainText('pinned on the drawing');
  await expect(side.locator('.pin')).toHaveCount(0);
  // Show it: opened out, in view, selected
  await a.locator('.cp-head').click({ position: { x: 10, y: 8 } });
  await expect(a).toHaveClass(/collapsed/);
  await deselect(page);
  await press(page, '#i-showpin');
  await expect(a).not.toHaveClass(/collapsed/);
  await expect(a).toHaveClass(/selected/);
  // another part selected: at the side, with its pin; pinned too
  await page.mouse.click(...(await barMid(page, 1)));
  await expect(side).toContainText('Bar 2');
  await expect(a.locator('.cp-name')).toHaveText('Bar 1 (A–B)');
  // a number box dragged at the side changes that part, not the pinned one's box of the same id; and the other way
  const drag = async (box: Locator, dx: number) => {
    await page.waitForTimeout(100); // (the pinned ones are drawn again at the next frame)
    const r = (await box.boundingBox())!;
    await page.mouse.move(r.x + 40, r.y + r.height / 2);
    await page.mouse.down();
    await page.mouse.move(r.x + 40 + dx, r.y + r.height / 2, { steps: 5 });
    await page.mouse.up();
  };
  await page.mouse.move(1250, 850); // (the side inspector brought out)
  await page.waitForTimeout(300);
  await drag(side.locator('#i-mass'), 50);
  expect([await mass(0), await mass(1)]).toEqual([1, 1.5]);
  await drag(a.locator('#i-mass'), 30);
  expect([await mass(0), await mass(1)]).toEqual([1.3, 1.5]);
  await expect(side.locator('#i-mass')).toHaveValue('1.50');
  // two pinned: typed in one, then a press in the other at once, both take
  await page.keyboard.press('Escape');
  await pinPart(page, 'link', 1);
  await expect(pinned(page)).toHaveCount(2);
  await moveTo(page, b, 260, 480); // (it opened over the first)
  await moveTo(page, a, 620, 480);
  await a.locator('#i-mass').click();
  await a.locator('#i-mass').fill('4');
  await b.locator('#i-rack').click({ delay: 120 }); // (pressed for several frames: not drawn again under the press)
  expect(await mass(0)).toBe(4);
  expect(await lab(page, (l) => (l.design.links[1] as unknown as { rack?: number }).rack)).toBe(1);
  await expect(b.locator('.cp-name')).toContainText('Rack 2');
  // the links: each to its bar's middle, moving with it as it runs
  const middle = async (i: number) => barMid(page, i);
  await expect.poll(async () => near(await linkEnds(page), await middle(0)) && near(await linkEnds(page), await middle(1))).toBe(true);
  expect(await linkEnds(page)).toHaveLength(2);
  const dash = await page.locator('#canvas-panels .cp-line').first().evaluate((e) => getComputedStyle(e).strokeDasharray);
  expect(dash).not.toBe('none');
  const [ex] = await linkEnds(page);
  await page.mouse.move(640, 90);
  await page.keyboard.press('Space');
  await expect(a).toContainText('centre of mass, x');
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  await page.waitForTimeout(100);
  const now = await linkEnds(page);
  expect(Math.hypot(now[0][0] - ex[0], now[0][1] - ex[1])).toBeGreaterThan(5);
  // its measurements are live, and its settings by its own button
  const value = a.locator('.m-val').nth(1);
  const was = await value.textContent();
  await page.keyboard.press('Space');
  await expect(value).not.toHaveText(was!);
  await page.keyboard.press('Space');
  await a.locator('#m-settings').click();
  await expect(a.locator('#m-back')).toBeVisible();
  await expect(b.locator('#m-back')).toHaveCount(0);
  await page.keyboard.press('r');
  // closed, its part, selected, is at the side again
  await select(page, 'link', 0);
  await expect(side).toContainText('pinned on the drawing');
  await press(page, '.pinned-inspector .cp-close');
  await expect(side).toContainText('Bar 1');
  await expect(side.locator('#i-mass')).toHaveValue('4');
  await expect(pinned(page)).toHaveCount(1);
  expect(await linkEnds(page)).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('quantities graphed from pinned inspectors go to the selected graph, linked to each part it graphs', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, bars);
  for (const i of [0, 1]) await pinPart(page, 'link', i);
  await moveTo(page, pinned(page).nth(1), 260, 480);
  await moveTo(page, pinned(page).nth(0), 620, 480);
  await page.mouse.move(640, 90);
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  await page.keyboard.press('Space');
  const g = page.locator('.graph-panel');
  const row = (i: number, key: string) => pinned(page).nth(i).locator(`.m-row[data-key="${key}"]`);
  await row(0, 'xG').click();
  await expect(g).toHaveClass(/selected/);
  await expect(row(0, 'xG')).toHaveClass(/on/);
  await row(1, 'yG').click({ modifiers: ['Shift'] });
  await expect(g).toHaveCount(1);
  await expect(g.locator('.g-title')).toContainText('2D phase');
  await expect(row(1, 'yG')).toHaveClass(/on/);
  // the pinned ones unpinned, the graph's own links are left: one to each bar
  for (let i = 0; i < 2; i++) await press(page, '.pinned-inspector .cp-close');
  await page.waitForTimeout(100);
  const ends = await linkEnds(page);
  expect(ends).toHaveLength(2);
  const middles = await page.evaluate(() => {
    const l = (window as unknown as { linkageLab: { design: { links: { a: number; b: number }[] }; drawn: Map<number, [number, number]>; toScreen: (v: [number, number]) => [number, number] } }).linkageLab;
    return l.design.links.slice(0, 2).map((x) => {
      const [a, b] = [l.drawn.get(x.a)!, l.drawn.get(x.b)!];
      return l.toScreen([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    });
  });
  for (const m of middles) expect(near(ends, m)).toBe(true);
  // of the whole mechanism: none; of one part twice: one
  await page.locator('#status [data-q="E"]').dispatchEvent('pointerdown');
  await page.waitForTimeout(100);
  expect(await linkEnds(page)).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('a pinned inspector deprecated: its part removed, another with its number, another drawing opened; back with Undo', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, bars);
  await pinPart(page, 'link', 2); // (the last: the next bar drawn takes its number)
  const p = pinned(page).first();
  const stamp = p.locator('.cp-stamp');
  await moveTo(page, p, 900, 420);
  await expect(stamp).toHaveCount(0);
  const undo = () => press(page, '#undo');
  await select(page, 'link', 2);
  await page.keyboard.press('Delete');
  await expect(stamp).toHaveAttribute('title', 'Deprecated: Bar 3 (D–E) has been removed.');
  await expect(p.locator('#i-mass')).toHaveValue('2'); // (as it was)
  expect(await p.locator('.inspector-body').evaluate((e) => (e as HTMLElement).inert)).toBe(true);
  expect(await linkEnds(page)).toHaveLength(0);
  // another bar drawn, with its number: not the same part, so it can be pinned as well
  await page.keyboard.press('b');
  await page.mouse.move(330, 620);
  await page.mouse.down();
  await page.mouse.move(430, 660, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('v');
  expect(await lab(page, (l) => l.design.links.at(-1)!.id)).toBe(2);
  await expect(stamp).toBeVisible();
  await pinPart(page, 'link', 2);
  await expect(pinned(page)).toHaveCount(2);
  await pinned(page).nth(1).locator('.cp-close').evaluate((b) => (b as HTMLElement).click());
  // undone to before: the part as it was
  for (let i = 0; i < 6 && (await stamp.isVisible()); i++) {
    await undo();
    await page.waitForTimeout(100); // (stamped or not at the next frame)
  }
  await expect(stamp).toBeHidden();
  await expect(p.locator('#i-mass')).toHaveValue('2');
  expect(await linkEnds(page)).toHaveLength(1);
  await p.locator('#i-mass').fill('3');
  await p.locator('#i-mass').dispatchEvent('change');
  expect(await lab(page, (l) => (l.design.links.find((x) => x.id === 2) as unknown as { mass: number }).mass)).toBe(3);
  // another drawing has a bar of that number: not this one
  await openExample(page, 0);
  expect(await lab(page, (l) => l.design.links.some((x) => x.id === 2))).toBe(true);
  await expect(stamp).toHaveAttribute('title', 'Deprecated: Bar 3 (D–E) is in another drawing.');
  await expect(stamp).toHaveAttribute('title', 'Deprecated: Bar 3 (D–E) is in another drawing.');
  await undo();
  await expect(stamp).toBeHidden();
  await expect(p.locator('#i-mass')).toHaveValue('3');
  expect(errors).toEqual([]);
});

test('every kind of part’s inspector pinned, editing and running: levers, controllers, chips and wires live', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = await open(page);
  const names = await lab(page, (l) => (l as unknown as { examples: string[] }).examples);
  for (const ex of ['Robot-arm joint held by a PID', 'Motor car driven by a chip', 'Twin-rotor drone']) {
    await openExample(page, names.findIndex((n) => n.startsWith(ex)));
    const parts = await lab(page, (l) => {
      const d = l.design as unknown as Record<'points' | 'links' | 'springs' | 'gears' | 'chips' | 'wires', { id: number; motor?: { lever?: unknown; pid?: { lever?: unknown } } }[] | undefined>;
      const first = (kind: string, list?: { id: number }[]) => (list?.length ? [{ kind, id: list[0].id }] : []);
      const motor = d.gears?.find((g) => g.motor?.lever || g.motor?.pid);
      return [...first('point', d.points), ...first('link', d.links), ...first('spring', d.springs), ...first('gear', d.gears), ...first('chip', d.chips), ...first('wire', d.wires), ...(motor?.motor?.pid ? [{ kind: 'pid', id: motor.id }] : []), ...(motor?.motor?.lever || motor?.motor?.pid?.lever ? [{ kind: 'lever', id: motor.id }] : [])];
    });
    for (const s of parts) await pinPart(page, s.kind, s.id);
    await expect(pinned(page)).toHaveCount(parts.length);
    await page.waitForTimeout(150);
    expect((await linkEnds(page)).length).toBeGreaterThan(0);
    if (ex.startsWith('Robot')) {
      const live = page.locator('.pinned-inspector #i-plive');
      const was = await live.textContent();
      await page.mouse.move(640, 90);
      await page.keyboard.press('Space');
      await expect(live).not.toHaveText(was!);
      await page.keyboard.press('r');
      // a lever's controller, picked in it, shows at the side (that one is pinned: says so)
      await page.locator('.pinned-inspector #i-gopid').first().evaluate((b) => (b as HTMLElement).click());
      await expect(page.locator('#inspector')).toContainText('pinned on the drawing');
    }
    while (await pinned(page).count()) await press(page, '.pinned-inspector .cp-close');
  }
  await expect(page.locator('#canvas-panels .cp-line')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('pinned inspectors saved in a project, and not deprecated when it is opened again: at once, edited since, from the gallery, after a reload; nor when the same design is', async ({ page }) => {
  const errors = await open(page);
  const asDownloads = () => page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  await asDownloads();
  await loadDesign(page, bars);
  const save = async (sel: string) => {
    const [d] = await Promise.all([page.waitForEvent('download'), press(page, sel)]);
    return readFile((await d.path())!, 'utf8');
  };
  const load = async (sel: string, text: string) => {
    const [c] = await Promise.all([page.waitForEvent('filechooser'), press(page, sel)]);
    await c.setFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    if (sel === '#import-design') {
      await page.locator('.dialog .d-check input').check(); // (in place of the drawing)
      await page.locator('.dialog [data-id="import"]').click();
    }
    await expect(page.locator('#hint')).toContainText(sel === '#import-design' ? 'Imported' : 'Opened project');
    await page.waitForTimeout(200);
  };
  const stamps = page.locator('.pinned-inspector .cp-stamp:visible');
  const where = () => pinned(page).evaluateAll((es) => es.map((e) => [e.querySelector('.cp-name')!.textContent, e.classList.contains('collapsed'), ...[e.getBoundingClientRect()].flatMap((r) => [r.x, r.y, r.width, r.height].map(Math.round))]));
  // two pinned: one moved and resized, one collapsed; a third of a part since removed
  await pinPart(page, 'link', 2);
  await select(page, 'link', 2);
  await page.keyboard.press('Delete');
  await moveTo(page, pinned(page).nth(0), 900, 120);
  await pinPart(page, 'link', 0);
  await moveTo(page, pinned(page).nth(1), 300, 480);
  await pinned(page).nth(1).evaluate((e) => Object.assign((e as HTMLElement).style, { width: '340px', height: '250px' }));
  await pinPart(page, 'point', 1);
  await moveTo(page, pinned(page).nth(2), 700, 560);
  await pinned(page).nth(2).locator('.cp-head').click({ position: { x: 12, y: 8 } });
  await deselect(page);
  await page.waitForTimeout(150);
  const places = (await where()).slice(1); // (not the deprecated one's)
  await expect(stamps).toHaveCount(1);
  const project = await save('#export-project');
  const design = await save('#export-design');
  await expect(stamps).toHaveCount(1); // (saving changes nothing)
  // opened again at once: those of parts in the drawing, where they were, live
  const back = async (view = true) => {
    await expect(pinned(page)).toHaveCount(2);
    await expect(stamps).toHaveCount(0);
    if (view) expect(await where()).toEqual(places);
    await expect(page.locator('.canvas-panel.selected')).toHaveCount(0);
    expect(await linkEnds(page)).toHaveLength(2);
  };
  await load('#open-project', project);
  await back();
  const mass = pinned(page).nth(0).locator('#i-mass');
  await mass.fill('8');
  await mass.dispatchEvent('change');
  expect(await lab(page, (l) => (l.design.links[0] as unknown as { mass: number }).mass)).toBe(8);
  // edited since: as the project has it
  await load('#open-project', project);
  await back();
  await expect(mass).toHaveValue('1');
  // the same design opened again: the same drawing (fitted in view)
  await load('#import-design', design);
  await back(false);
  await load('#open-project', project);
  // the gallery, with another drawing between
  await press(page, '#save-project');
  await page.locator('.dialog [data-id="ok"]').click();
  await openExample(page, 1);
  await expect(page.locator('.pinned-inspector .cp-stamp:not([hidden])')).toHaveCount(2); // (a collapsed one's is not seen)
  await press(page, '#gallery-btn');
  await page.locator('#gallery .g-own-section .g-card:not(.g-new)').first().click();
  await page.locator('#gallery .g-open').click();
  await page.waitForTimeout(200);
  await back();
  // a project without them has none
  await load('#open-project', JSON.stringify({ ...JSON.parse(project), pins: undefined }));
  await expect(pinned(page)).toHaveCount(0);
  // after a reload
  await page.reload();
  await page.waitForFunction(() => 'linkageLab' in window);
  await asDownloads();
  await load('#open-project', project);
  await back();
  expect(errors).toEqual([]);
});
