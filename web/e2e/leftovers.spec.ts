import type { Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { pidGeometry } from '../src/render/parts/controls';
import { barMid, expect, lab, open, test } from './lab';

/** What the other tests leave out: a chip's program files and parameters, deflection settings, lightning, waypoints, initial states on rails with stops, deleting a selection, the right-click list's mouse, renaming wires. */

const press = (page: Page, sel: string) => page.locator(sel).first().evaluate((b) => (b as HTMLElement).click());
async function example(page: Page, name: string) {
  await page.evaluate((n) => {
    const l = (window as unknown as { linkageLab: { examples: string[]; openExample: (i: number) => void } }).linkageLab;
    l.openExample(l.examples.findIndex((x) => x.startsWith(n)));
  }, name);
}
const select = (page: Page, s: { kind: string; id: number } | null) => page.evaluate((x) => (window as unknown as { linkageLab: { select: (y: unknown) => void } }).linkageLab.select(x), s);
const setField = (page: Page, sel: string, v: string) =>
  page.locator(sel).first().evaluate((el, value) => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);

test('a chip’s Python program: uploaded with parameters, files attached and removed, a parameter set, downloaded; its wires renamed', async ({ page }) => {
  const errors = await open(page);
  await example(page, 'Pendulum to swing up');
  const chip = await lab(page, (l) => l.design.chips![0].id);
  await select(page, { kind: 'chip', id: chip });
  const source = "import rclpy\nclass N:\n  def __init__(self):\n    self.declare_parameter('gain', 2.0)\n    self.declare_parameter('name', 'x')\n";
  const [c1] = await Promise.all([page.waitForEvent('filechooser'), press(page, '#i-uploadprog')]);
  await c1.setFiles({ name: 'node.py', mimeType: 'text/x-python', buffer: Buffer.from(source) });
  await expect(page.locator('#inspector [data-param="gain"]')).toBeVisible();
  const [c2] = await Promise.all([page.waitForEvent('filechooser'), press(page, '#i-attach')]);
  await c2.setFiles([{ name: 'w.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('12345678') }, { name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(1100 * 1024) }]);
  await expect(page.locator('#inspector [data-unattach="w.bin"]')).toBeVisible();
  await press(page, '#inspector [data-unattach="w.bin"]');
  await setField(page, '#inspector [data-param="gain"]', '3.5');
  await setField(page, '#inspector [data-param="gain"]', ' ');
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  const [dl] = await Promise.all([page.waitForEvent('download'), press(page, '#i-downloadprog')]);
  expect(dl.suggestedFilename()).toBe('node.py');
  // its wires: renamed (a bad name, a name taken, a good one)
  const wires = await lab(page, (l) => l.design.wires!.map((w) => w.id));
  await select(page, { kind: 'wire', id: wires[0] });
  await setField(page, '#i-wname', '9bad');
  await select(page, { kind: 'wire', id: wires[0] });
  if (wires.length > 1) {
    const other = await page.evaluate((id) => {
      (window as unknown as { linkageLab: { select: (y: unknown) => void } }).linkageLab.select({ kind: 'wire', id });
      return (document.querySelector('#i-wname') as HTMLInputElement).value;
    }, wires[1]);
    await select(page, { kind: 'wire', id: wires[0] });
    await setField(page, '#i-wname', other);
  }
  await select(page, { kind: 'wire', id: wires[0] });
  await setField(page, '#i-wname', 'renamed_wire');
  await press(page, '#i-wchip');
  // a policy's files asked for, and none chosen
  const [c3] = await Promise.all([page.waitForEvent('filechooser'), press(page, '#i-loadpolicy')]);
  await c3.setFiles([]);
  await press(page, '#i-noprogram');
  expect(errors).toEqual([]);
});

test('deflection settings, lightning with its thunder, a waypoint added by double click and edited', async ({ page }) => {
  const errors = await open(page);
  await example(page, 'Motor car on wheels');
  for (const [sel, v] of [['#deflect-scale', '50'], ['#beam-E', '150'], ['#beam-I', '2'], ['#beam-E', '-1']] as const) await setField(page, sel, v);
  await press(page, '#deflect');
  // a scene with weather and sound: lightning now
  await page.evaluate(() => {
    const k = document.getElementById('bg-kind') as HTMLSelectElement;
    k.value = 'mountains';
    k.dispatchEvent(new Event('change', { bubbles: true }));
    for (const id of ['bg-animate', 'bg-sound']) {
      const b = document.getElementById(id) as HTMLInputElement;
      if (!b.checked) b.click();
    }
  });
  await press(page, '#bg-strike');
  await page.waitForTimeout(300);
  // a waypoint added where the ground is, and its numbers edited
  const at = await lab(page, (l) => {
    const g = (l.design as unknown as { ground: { points: [number, number][] } }).ground.points;
    const [a, b] = [g[0], g[1]];
    return l.toScreen([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  });
  await page.mouse.dblclick(...at);
  for (const [sel, v] of [['#ground-e', '0.4'], ['#ground-mu', '0.7']] as const) await setField(page, sel, v); // the ground's restitution and friction
  for (const sel of ['#i-gx', '#i-gy']) if (await page.locator(sel).count()) await setField(page, sel, '0.5');
  if (await page.locator('#i-gx').count()) await setField(page, '#i-gx', 'x');
  expect(errors).toEqual([]);
});

test('the initial state set on a joint on a rail with stops; everything chosen and deleted; a bar pulled while it breaks', async ({ page }) => {
  const errors = await open(page);
  await example(page, 'Bead on a swinging rod');
  const bead = await lab(page, (l) => {
    const p = (l.design.points as { id: number; x: number; y: number; slide?: unknown }[]).find((x) => x.slide)!;
    return l.toScreen([p.x, p.y]);
  });
  await press(page, '[data-tool="initial"]');
  await page.mouse.click(...bead);
  // the menu of what to set there: a position
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sm-title')].find((t) => t.offsetParent)?.parentElement?.querySelector<HTMLElement>('[data-k][data-rate="0"]')?.click());
  await page.mouse.move(bead[0] + 30, bead[1] + 10, { steps: 3 });
  await page.mouse.click(bead[0] + 30, bead[1] + 10);
  await page.keyboard.press('Escape');
  // everything chosen together and deleted (springs too)
  await press(page, '[data-tool="select"]');
  await example(page, 'Spring-loaded four-bar');
  await page.mouse.move(700, 450);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  expect(await lab(page, (l) => l.design.points.length)).toBe(0);
  // a heavy bar that breaks while it is pulled: the pull holds the piece it was on
  await page.evaluate(() => {
    const l = (window as unknown as { linkageLab: { loadDesign: (d: unknown) => void } }).linkageLab;
    l.loadDesign({ points: [{ id: 0, x: -0.6, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 0.6, y: 0, kind: 'free', mass: 2 }], links: [{ id: 0, a: 0, b: 1, mass: 5 }], springs: [], gears: [], meshes: [], rackMeshes: [] });
    for (const [id, v] of [['break-at', '0.3'], ['breakable', true]] as const) {
      const el = document.getElementById(id) as HTMLInputElement;
      if (typeof v === 'boolean') el.checked = v;
      else el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await page.mouse.move(700, 450);
  await page.keyboard.press('Space');
  await page.waitForTimeout(60);
  await page.keyboard.press('Space'); // paused: a press on the bar sets up a pull
  const mid = await page.evaluate(() => {
    const l = (window as unknown as { linkageLab: { drawn: Map<number, [number, number]>; toScreen: (v: [number, number]) => [number, number] } }).linkageLab;
    const [p, q] = [l.drawn.get(0)!, l.drawn.get(1)!];
    return l.toScreen([p[0] + (q[0] - p[0]) * 0.75, p[1] + (q[1] - p[1]) * 0.75]);
  });
  await page.mouse.move(...mid);
  await page.mouse.down();
  await page.keyboard.press('Space'); // let it act, held
  await page.mouse.move(mid[0] + 20, mid[1] + 120, { steps: 10 });
  await page.waitForTimeout(800);
  await page.mouse.up();
  await page.keyboard.press('Space');
  await page.keyboard.press('r');
  expect(errors).toEqual([]);
});

test('the right-click list by mouse: rows hovered and clicked, a number box worked in its row, closed with Esc from a slider', async ({ page }) => {
  const errors = await open(page);
  await page.mouse.click(900, 200, { button: 'right' });
  const rows = page.locator('.p-item');
  await expect(rows.first()).toBeVisible();
  await rows.nth(2).hover();
  await rows.nth(1).hover();
  await page.keyboard.type('friction');
  const slider = page.locator('.p-item input').first();
  if (await slider.count()) {
    await slider.click();
    await slider.press('Escape');
  }
  await page.mouse.click(900, 200, { button: 'right' });
  await page.keyboard.type('gravity');
  await rows.first().click();
  // a part's own number set in its row
  await page.evaluate(() => {
    const l = (window as unknown as { linkageLab: { examples: string[]; openExample: (i: number) => void } }).linkageLab;
    l.openExample(l.examples.findIndex((x) => x.startsWith('Simple pendulum')));
  });
  const mid = await barMid(page, await lab(page, (l) => l.design.links[0].id));
  await page.mouse.click(mid[0], mid[1], { button: 'right' });
  const num = page.locator('.p-item input[type="number"]').first();
  if (await num.count()) {
    await num.fill('2');
    await num.press('Enter');
  }
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('a PID controller: its sensor on a gear, a lever put on it with the Lever tool, its live line while it runs; rain and snow drawn in WebGL; the gallery’s name typed and the window resized', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => {
    const l = (window as unknown as { linkageLab: { loadDesign: (d: unknown) => void } }).linkageLab;
    l.loadDesign({
      points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 0.6, y: 0, kind: 'fixed', mass: 0 }, { id: 2, x: 0.2, y: 0, kind: 'free', mass: 0 }],
      links: [{ id: 0, a: 0, b: 2, mass: 0.5 }], springs: [], meshes: [], rackMeshes: [],
      gears: [
        { id: 0, center: 0, radius: 0.15, teeth: 15, mass: 0.3, locked: false, motor: { torque: 1, noLoadRpm: 0, mass: 0.5, mounted: true, pid: { kp: 2, ki: 0, kd: 0.1, offset: 0, color: '#c33', sensor: null } } },
        { id: 1, center: 1, radius: 0.15, teeth: 15, mass: 0.3, locked: false },
      ],
    });
  });
  await select(page, { kind: 'pid', id: 0 });
  await press(page, '#i-psensor');
  const rim = await lab(page, (l) => l.toScreen([0.6 + 0.1, 0.02]));
  await page.mouse.click(...rim);
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sm-title')].find((t) => t.offsetParent)?.parentElement?.querySelector<HTMLElement>('[data-q]')?.click());
  // its live line while it runs
  await page.mouse.move(700, 450);
  await page.keyboard.press('Space');
  await select(page, { kind: 'pid', id: 0 });
  await page.waitForTimeout(300);
  await page.keyboard.press('Space');
  await page.keyboard.press('r');
  // the Lever tool on the controller's box: a lever setting its target, then taken off again
  const box = await page.evaluate(() => {
    const l = (window as unknown as { linkageLab: { toScreen: (v: [number, number]) => [number, number]; design: { gears: unknown[] } } }).linkageLab;
    const [o, x] = [l.toScreen([0, 0]), l.toScreen([1, 0])];
    return { view: { ox: o[0], oy: o[1], scale: x[0] - o[0] }, gear: l.design.gears[0] };
  });
  const P = pidGeometry(box.view, [0, 0], 0, box.gear as Parameters<typeof pidGeometry>[3]);
  await press(page, '[data-tool="lever"]');
  await page.mouse.click(P.c[0], P.c[1]);
  await page.mouse.click(P.c[0], P.c[1]);
  await press(page, '[data-tool="select"]');
  // rain, then snow, in a scene drawn in WebGL
  for (const w of ['rain', 'snow', 'hail']) {
    await page.evaluate((weather) => {
      const set = (id: string, v: string) => {
        const el = document.getElementById(id) as HTMLSelectElement;
        el.value = v;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      set('bg-kind', 'mountains');
      const a = document.getElementById('bg-animate') as HTMLInputElement;
      if (!a.checked) a.click();
      set('bg-weather', weather);
    }, w);
    await page.waitForTimeout(400);
  }
  // the gallery: a project's name typed and finished with Enter; the window resized with it open
  await press(page, '#save-project');
  await page.locator('.dialog [data-id="ok"]').click();
  await press(page, '#gallery-btn');
  const g = page.locator('#gallery');
  await g.locator('.g-own-section .g-card:not(.g-new)').first().click();
  const name = g.locator('.g-name-edit');
  if (await name.isVisible()) {
    await name.fill('Typed');
    await name.press('Enter');
    await g.locator('.g-desc-edit').fill('Notes');
    await g.locator('.g-desc-edit').press('ControlOrMeta+Enter');
  }
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
