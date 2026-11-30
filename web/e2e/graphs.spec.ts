import type { Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { barMid, expect, lab, open, openExample, test } from './lab';

/** The graph panel's mouse: zooming and scrolling each axis, dragging, double-clicks; phase plots turned; a bar's diagram; the status bar's energy figures. */

/** The graph's canvas box on the page. */
const canvasBox = async (page: Page) => (await page.locator('.graph-panel canvas').boundingBox())!;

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
  await expect(page.locator('.graph-panel')).toBeVisible();
  await workMouse(page);
  await page.locator('.graph-panel .cp-big').click();
  await workMouse(page);
  await page.locator('.graph-panel .cp-big').click();
  // a 2D phase plot, then 3D: turned by dragging, back with a double click
  await rows.nth(1).dispatchEvent('click', { shiftKey: true });
  await workMouse(page);
  await rows.nth(2).dispatchEvent('click', { shiftKey: true });
  await expect(page.locator('.graph-panel .g-title')).toContainText('3D phase');
  await workMouse(page);
  await rows.nth(3).dispatchEvent('click', { shiftKey: true }); // a fourth replaces the third
  await rows.nth(2).dispatchEvent('click', { shiftKey: true }); // out again
  await rows.nth(0).dispatchEvent('click', { shiftKey: true }); // the first out: the next takes its place
  await expect(page.locator('.graph-panel .g-title')).toContainText('2D phase');
  // a bar's diagram: only its values zoom and slide
  await page.locator('#inspector .m-row.m-beam').first().dispatchEvent('click');
  await expect(page.locator('.graph-panel .g-title')).toContainText('along');
  await workMouse(page);
  await rows.nth(0).dispatchEvent('click', { shiftKey: true }); // no phase plot from a diagram: the quantity replaces it
  await page.keyboard.press('Space'); // running: it follows the latest time, scrolled back with the wheel
  await page.waitForTimeout(400);
  await workMouse(page);
  await page.keyboard.press('Space');
  await page.locator('.graph-panel .cp-close').click();
  await expect(page.locator('.graph-panel')).toBeHidden();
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
    await expect(page.locator('.graph-panel')).toBeVisible();
    await page.waitForTimeout(50);
  }
  await page.locator(`#status [data-q="${keys[0]}"]`).dispatchEvent('pointerdown', { shiftKey: true });
  await page.locator(`#status [data-q="${keys.at(-1)}"]`).dispatchEvent('pointerdown');
  await page.locator(`#status [data-q="${keys.at(-1)}"]`).dispatchEvent('pointerdown'); // the one open: closed
  await expect(page.locator('.graph-panel')).toBeHidden();
  expect(errors).toEqual([]);
});

test('graph panels in the drawing: several at once, phase plots into the selected one, the record kept after Reset, deprecated by edits and back on Undo, closed at the next run when its part is gone; enlarged, zoomed', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, 0);
  await page.getByRole('button', { name: 'Step' }).click();
  const [bar1, bar2] = await lab(page, (l) => [l.design.links[l.design.links.length - 1].id, l.design.links[l.design.links.length - 3].id]);
  const rows = page.locator('#inspector .m-row:not(.m-beam)');
  const panels = page.locator('.graph-panel');
  const stamps = page.locator('.graph-panel .g-stamp:visible');
  // a quantity clicked with no graph panel selected: a new one, selected; shift-clicked: into its phase plot
  await page.mouse.click(...(await barMid(page, bar1)));
  await rows.nth(0).dispatchEvent('click');
  await expect(panels).toHaveCount(1);
  await expect(panels.first()).toHaveClass(/selected/);
  await rows.nth(1).dispatchEvent('click', { shiftKey: true });
  await expect(panels.first().locator('.g-title')).toContainText('2D phase');
  // another part pressed on the drawing: no panel selected, so a shift-click opens a second graph
  await page.mouse.click(...(await barMid(page, bar2)));
  await expect(page.locator('.canvas-panel.selected')).toHaveCount(0);
  await rows.nth(0).dispatchEvent('click', { shiftKey: true });
  await expect(panels).toHaveCount(2);
  await expect(panels.nth(1)).toHaveClass(/selected/);
  await expect(panels.nth(1).locator('.g-title')).not.toContainText('phase');
  // a plain click with it selected: shown in it, in place of what it showed
  const second = await rows.nth(1).locator('.m-name').textContent();
  await rows.nth(1).dispatchEvent('click');
  await expect(panels).toHaveCount(2);
  await expect(panels.nth(1).locator('.g-title')).toContainText(second!);
  // after the run, in editing, each still shows the run's record, not deprecated
  await page.mouse.move(700, 120);
  await page.keyboard.press('Space');
  await page.waitForTimeout(800);
  await page.keyboard.press('Space');
  await page.keyboard.press('r');
  await expect.poll(() => lab(page, (l) => l.sim === null)).toBe(true); // (back to editing)
  await expect(panels).toHaveCount(2);
  await page.waitForTimeout(200);
  await expect(stamps).toHaveCount(0);
  for (const i of [0, 1]) await expect(panels.nth(i).locator('.g-now')).not.toHaveText('');
  // an edit of the mechanism (a joint dragged): both deprecated, still showing their content
  const joint = await lab(page, (l) => l.toScreen([l.design.points[2].x, l.design.points[2].y]));
  await page.mouse.move(...joint);
  await page.mouse.down();
  await page.mouse.move(joint[0] + 30, joint[1] + 10, { steps: 5 });
  await page.mouse.up();
  await expect(stamps).toHaveCount(2);
  await expect(panels.first().locator('.g-stamp')).toHaveAttribute('title', /mechanism has changed/);
  await expect(panels.first().locator('.g-now')).not.toHaveText('');
  // undone: the record fits again
  await page.getByRole('button', { name: 'Undo' }).dispatchEvent('click'); // (pressed itself: the side bar may have slid away)
  await expect(stamps).toHaveCount(0);
  // the second graph's bar deleted: it says so; the first, that the mechanism changed
  await page.keyboard.press('d');
  await page.mouse.click(...(await barMid(page, bar2)));
  await expect(panels.nth(1).locator('.g-stamp')).toHaveAttribute('title', /has been removed/);
  await expect(panels.first().locator('.g-stamp')).toHaveAttribute('title', /mechanism has changed/);
  // the next run: the first worked out afresh, the second closed (its bar is gone)
  await page.keyboard.press('v');
  await page.mouse.move(700, 120);
  await page.keyboard.press('Space');
  await expect(panels).toHaveCount(1);
  await expect(stamps).toHaveCount(0);
  await page.keyboard.press('Space');
  // enlarged in the middle of the screen at its own scale, then back where it was
  const g = panels.first();
  const before = (await g.boundingBox())!;
  await g.locator('.cp-big').click();
  await page.waitForTimeout(100);
  const big = (await g.boundingBox())!;
  const vw = page.viewportSize()!;
  expect(big.width).toBeCloseTo(Math.min(960, vw.width * 0.84), 0);
  expect(big.x + big.width / 2).toBeCloseTo(vw.width / 2, -1);
  await g.locator('.cp-big').click();
  await page.waitForTimeout(100); // (placed at the next frame)
  expect(await g.boundingBox()).toEqual(before);
  // zoomed out about the drawing, it scales with it
  await page.mouse.move(before.x - 20, before.y + 20);
  await page.mouse.wheel(0, 150);
  await page.waitForTimeout(200);
  const k = await g.evaluate((e) => Number((e as HTMLElement).style.getPropertyValue('--k')));
  expect(k).toBeCloseTo(Math.exp(-150 * 0.0015), 2);
  expect((await g.boundingBox())!.width).toBeCloseTo(before.width * k, 0);
  expect(errors).toEqual([]);
});

/** Select a part, as a click on it does. */
const select = (page: Page, kind: string, id: number) => page.evaluate((s) => (window as unknown as { linkageLab: { select: (x: unknown) => void } }).linkageLab.select(s), { kind, id });
const press = (page: Page, sel: string) => page.locator(sel).first().evaluate((b) => (b as HTMLElement).click());

test('graph panels saved in a project: their places, sizes and quantities back on loading it, in place of those open, filled by the next run', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker); // as a download
  await openExample(page, 0);
  await page.mouse.move(700, 120);
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  await page.keyboard.press('Space');
  const panels = page.locator('.graph-panel');
  const bars = await lab(page, (l) => l.design.links.map((x) => x.id));
  const row = (key: string) => page.locator(`#inspector .m-row[data-key="${key}"]`);
  const deselect = () => page.mouse.click(700, 120, { button: 'middle' }); // (a press on the drawing that keeps the part measured)
  // a phase plot, dragged and resized; a force, opened at another zoom and collapsed; a bar's diagram, enlarged
  await select(page, 'link', bars[0]);
  await row('xG').dispatchEvent('click');
  await row('yG').dispatchEvent('click', { shiftKey: true });
  const head = (await panels.first().locator('.cp-head').boundingBox())!;
  await page.mouse.move(head.x + 10, head.y + 8);
  await page.mouse.down();
  await page.mouse.move(head.x - 190, head.y - 92, { steps: 5 });
  await page.mouse.up();
  await panels.first().evaluate((e) => Object.assign((e as HTMLElement).style, { width: '420px', height: '260px' })); // (as its corner does)
  await page.mouse.move(700, 120);
  await page.mouse.wheel(0, 100);
  await deselect();
  await page.locator('#inspector .m-row[data-key^="F:"]').first().dispatchEvent('click');
  await panels.nth(1).locator('.cp-head').click({ position: { x: 12, y: 8 } });
  await deselect();
  await page.locator('#inspector .m-row.m-beam').first().dispatchEvent('click');
  await expect(panels).toHaveCount(3);
  await page.waitForTimeout(150);
  const at = () => panels.evaluateAll((es) => es.map((e) => [e.getBoundingClientRect().x, e.getBoundingClientRect().y, e.getBoundingClientRect().width, e.getBoundingClientRect().height].map((v) => Math.round(v))));
  const titles = () => panels.evaluateAll((es) => es.map((e) => e.querySelector('.g-title')!.textContent));
  const [places, names] = [await at(), await titles()];
  await panels.nth(2).locator('.cp-big').click();
  const [download] = await Promise.all([page.waitForEvent('download'), press(page, '#save-project')]);
  const file = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(file.graphs).toHaveLength(3);
  // another mechanism, run, with a graph of its own; then the project loaded
  const load = async (project: unknown) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press(page, '#load-project')]);
    await chooser.setFiles({ name: 'mine.project.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
    await expect(page.locator('#hint')).toContainText('Loaded project');
    await page.waitForTimeout(150);
  };
  await openExample(page, 3);
  await page.locator('.graph-panel .cp-close').first().evaluate((b) => (b as HTMLElement).click());
  await load(file);
  await expect(panels).toHaveCount(3);
  expect(await at()).toEqual(places);
  expect(await titles()).toEqual(names);
  await expect(panels.nth(1)).toHaveClass(/collapsed/);
  await expect(page.locator('.canvas-panel.selected')).toHaveCount(0);
  // no record in the file: they wait for a run, not deprecated (nor after R), then fill
  await expect(panels.first().locator('.g-wait')).toHaveText('Play to fill this graph.');
  await page.mouse.move(700, 120);
  await page.keyboard.press('r');
  await page.waitForTimeout(150);
  await expect(page.locator('.graph-panel .g-stamp:visible')).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(panels).toHaveCount(3);
  for (const i of [0, 2]) {
    await expect(panels.nth(i).locator('.g-wait')).toBeHidden();
    await expect(panels.nth(i).locator('.g-now')).toContainText(/\d/);
  }
  expect(await titles()).toEqual(names);
  await panels.nth(2).locator('.cp-close').evaluate((b) => (b as HTMLElement).click()); // (in front of the second, as it was)
  await panels.nth(1).locator('.cp-head').click({ position: { x: 12, y: 8 } });
  await expect(panels.nth(1).locator('.g-now')).toContainText(/\d/);
  await page.keyboard.press('r');
  // a settings change stamps them, and R while editing leaves the stamp
  await page.evaluate(() => (document.querySelector('#gravity') as HTMLInputElement).click());
  await expect(panels.first().locator('.g-stamp')).toBeVisible();
  await page.keyboard.press('r');
  await page.waitForTimeout(150);
  await expect(panels.first().locator('.g-stamp')).toBeVisible();
  // a graph of a part the drawing has not, left out; a project without graphs has none
  await load({ ...file, graphs: [{ ...file.graphs[0], series: [{ ...file.graphs[0].series[0], id: 9999 }] }, file.graphs[0], 'x'] });
  await expect(panels).toHaveCount(1);
  await load({ ...file, graphs: undefined });
  await expect(panels).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a force not acting at a run’s start: its graph stays at the next run, waiting until it acts', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, await lab(page, (l) => (l as unknown as { examples: string[] }).examples.findIndex((n) => n.startsWith('Box dropped'))));
  await page.mouse.move(700, 120);
  await page.keyboard.press('Space');
  await page.waitForTimeout(2500);
  await page.keyboard.press('Space');
  const contact = page.locator('#inspector .m-row[data-key^="L:contact"]').first();
  for (const id of await lab(page, (l) => l.design.points.map((x) => x.id))) {
    await select(page, 'point', id);
    if (await contact.count()) break;
  }
  await contact.dispatchEvent('click');
  const g = page.locator('.graph-panel');
  await expect(g).toHaveCount(1);
  await page.keyboard.press('r');
  await page.keyboard.press('Space');
  await expect(g.locator('.g-wait')).toHaveText('Not acting so far in this run.');
  await expect(g).toHaveCount(1);
  await expect(g.locator('.g-wait')).toBeHidden({ timeout: 10_000 });
  await expect(g.locator('.g-now')).toContainText(/\d/);
  expect(errors).toEqual([]);
});
