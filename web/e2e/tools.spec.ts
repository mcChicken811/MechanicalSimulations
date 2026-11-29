import type { Page } from '@playwright/test';
import type { Design } from '../src/mechanics/model';
import { expect, open, test } from './lab';

/**
 * The editing tools, driven as a user does: keys to choose a tool, clicks and drags on the
 * drawing, from designs of the tests' own (loaded at 200 px per metre, the origin in the middle).
 */

type Vec = [number, number];
type LabTools = { loadDesign: (d: Design, scale?: number) => void; toScreen: (v: Vec) => Vec; design: Design; tool: string; selection: { kind: string; id: number } | null; multi: { points: number[] } | null };

const screen = (page: Page, w: Vec) => page.evaluate((v) => (window as unknown as { linkageLab: LabTools }).linkageLab.toScreen(v), w);
const design = (page: Page) => page.evaluate(() => (window as unknown as { linkageLab: LabTools }).linkageLab.design);
const load = (page: Page, d: Design) => page.evaluate((x) => (window as unknown as { linkageLab: LabTools }).linkageLab.loadDesign(x), d);

async function click(page: Page, w: Vec) {
  const [x, y] = await screen(page, w);
  await page.mouse.click(x, y);
}

async function drag(page: Page, from: Vec, to: Vec, steps = 8) {
  const [a, b] = [await screen(page, from), await screen(page, to)];
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move(...b, { steps });
  await page.mouse.up();
}

/** Choose a tool by its key, with the mouse over the drawing. */
async function tool(page: Page, key: string) {
  await page.mouse.move(700, 450);
  await page.keyboard.press(key);
}

const empty = (): Design => ({ points: [], links: [], springs: [], gears: [], meshes: [], rackMeshes: [] });

/** A crank A–B on a fixed pivot A, a coupler B–C, and a free joint D off to the side. */
const crank = (): Design => ({
  points: [
    { id: 0, x: -0.5, y: 0, kind: 'fixed', mass: 0 },
    { id: 1, x: -0.1, y: 0, kind: 'free', mass: 0 },
    { id: 2, x: 0.4, y: 0.3, kind: 'free', mass: 0.5 },
    { id: 3, x: 0.6, y: -0.5, kind: 'free', mass: 0.3 },
  ],
  links: [{ id: 0, a: 0, b: 1, mass: 1 }, { id: 1, a: 1, b: 2, mass: 1 }],
  springs: [],
  gears: [],
  meshes: [],
  rackMeshes: [],
});

test('drawing every kind of part: gears meshing with a gear and a rack, a rack tangent to a gear, springs, wheels, propellers, bars clicked end to end', async ({ page }) => {
  const errors = await open(page);
  await load(page, empty());
  await tool(page, 'g');
  await drag(page, [0, 0], [0.3, 0]); // gear A on a fixed axle
  await drag(page, [0.4, 0.4], [0.4 + 0.2, 0.4]); // gear B: snaps to touch A, in mesh
  await tool(page, 'k');
  await drag(page, [-0.6, -0.31], [0.6, -0.29]); // turned tangent under A, in mesh
  await tool(page, 'g');
  await drag(page, [-0.4, -0.56], [-0.4, -0.32]); // gear C: on the rack's pitch line
  await tool(page, 's');
  await drag(page, [1.2, 0.8], [1.2, 0.3]);
  await tool(page, 'w');
  await drag(page, [-1.2, 0.8], [-1.2, 0.6]);
  await tool(page, 'p');
  await drag(page, [1.2, -0.6], [1.5, -0.6]);
  await tool(page, 'b');
  await click(page, [-1.5, 0]);
  await click(page, [-1.0, 0.2]); // click, click: a bar
  const d = await design(page);
  expect(d.gears.filter((g) => !g.wheel && !g.propeller).length).toBe(3);
  expect(d.gears.some((g) => g.wheel) && d.gears.some((g) => g.propeller)).toBe(true);
  expect(d.meshes.length).toBe(1);
  expect(d.rackMeshes.length).toBe(2);
  expect(d.links.filter((l) => l.rack).length).toBe(1);
  expect(d.springs.length).toBe(1);
  expect(d.links.length).toBe(2);
  // a bar between joints that already have one: none added; a tiny one: none
  await click(page, [-1.5, 0]);
  await click(page, [-1.0, 0.2]);
  await tool(page, 'g');
  await drag(page, [1.6, 0.8], [1.605, 0.8], 2);
  await page.keyboard.press('Escape');
  const after = await design(page);
  expect([after.links.length, after.gears.length]).toEqual([2, 5]);
  expect(errors).toEqual([]);
});

test('pins and rails: a joint pinned to a bar, to the ground and onto a gear; rails on the ground with and without stops, and on a bar; freeing joints', async ({ page }) => {
  const errors = await open(page);
  const d = crank();
  d.gears.push({ id: 0, center: 0, radius: 0.15, teeth: 15, mass: 0.5, locked: false });
  d.points.push({ id: 4, x: -0.3, y: 0.6, kind: 'free', mass: 0.2 }, { id: 5, x: 0.9, y: 0.5, kind: 'free', mass: 0.2 });
  await load(page, d);
  const point = async (id: number) => (await design(page)).points.find((p) => p.id === id)!;
  await tool(page, 'f');
  await click(page, [0.6, -0.5]); // joint D
  await click(page, [0.15, 0.15]); // the coupler B–C: pinned on it
  expect((await point(3)).pin).toEqual({ kind: 'link', id: 1 });
  await click(page, [-0.3, 0.6]); // joint E
  await click(page, [-0.3, 0.9]); // empty space: the ground
  expect((await point(4)).kind).toBe('fixed');
  await click(page, [0.9, 0.5]); // joint F
  await click(page, [-0.5, 0.1]); // the gear: pinned on it
  expect((await point(5)).gear).toBe(0);
  await click(page, [-0.1, 0]); // joint B
  await click(page, [-0.3, 0]); // the crank, which already carries it: refused
  await expect(page.locator('#hint')).toContainText('already moves with');
  await page.keyboard.press('Escape');
  // the Slider tool: a ground rail with stops at both ends
  await tool(page, 'x');
  await click(page, [-0.3, 0.6]); // joint E
  await click(page, [-0.3, 1.0]); // the ground
  await click(page, [0.3, 0.6]); // its direction: along x
  await click(page, [-0.6, 0.6]);
  await click(page, [0.2, 0.6]); // its two ends
  const e = await point(4);
  expect(e.slide?.on).toBeNull();
  expect(e.slide?.range?.min).toBeLessThan(0);
  expect(e.slide?.range?.max).toBeGreaterThan(0);
  // a rail on a bar, with no ends (Enter)
  await click(page, [0.6, -0.5]); // joint D, pinned on the coupler
  await click(page, [-0.3, 0]); // the crank
  await click(page, [0.6, -0.2]);
  await page.keyboard.press('Enter');
  expect((await point(3)).slide?.on).toEqual({ kind: 'link', id: 0 });
  // one end only, and both on one side: the nearer at the joint
  await click(page, [0.9, 0.5]); // joint F
  await click(page, [0.9, 1.0]);
  await click(page, [1.3, 0.5]);
  await click(page, [1.1, 0.5]);
  await click(page, [1.3, 0.5]);
  await expect(page.locator('#hint')).toContainText('nearer end is at the joint');
  // freeing: the joint clicked twice, and the Free tool
  await tool(page, 'f');
  await click(page, [0.9, 0.5]);
  await click(page, [0.9, 0.5]);
  expect((await point(5)).slide).toBeUndefined();
  await tool(page, 'n');
  await click(page, [-0.3, 0.6]);
  expect((await point(4)).slide).toBeUndefined();
  expect(errors).toEqual([]);
});

test('the one-click tools: mass, motor, lever, PID controller with its sensor, locking, deleting', async ({ page }) => {
  const errors = await open(page);
  const d = crank();
  d.gears.push({ id: 0, center: 0, radius: 0.15, teeth: 15, mass: 0.5, locked: false });
  await load(page, d);
  const gear = async () => (await design(page)).gears[0];
  await tool(page, 'm');
  await click(page, [1.0, 0.8]); // empty space: a free mass
  await click(page, [-0.1, 0]); // joint B: a mass hung on it
  let now = await design(page);
  expect(now.points.find((p) => p.id === 1)!.mass).toBeGreaterThan(0);
  expect(now.points.length).toBe(5);
  await tool(page, 'o');
  await click(page, [-0.5, -0.1]); // the gear: a motor
  expect((await gear()).motor).toBeTruthy();
  await tool(page, 'e');
  await click(page, [-0.5, -0.1]); // a lever on the motor
  expect((await gear()).motor?.lever).toBeTruthy();
  await tool(page, 'c');
  await click(page, [-0.5, -0.1]); // a PID controller in the lever's place; now its sensor
  expect((await gear()).motor?.pid).toBeTruthy();
  expect((await gear()).motor?.lever).toBeUndefined();
  await click(page, [1.4, 0.9]); // nothing there
  await expect(page.locator('#hint')).toContainText('for the sensor');
  await click(page, [0.15, 0.15]); // the coupler: what to measure
  await expect(page.locator('#sensor-menu')).toBeVisible();
  await page.locator('#sensor-menu [data-q="angle"]').click();
  expect((await gear()).motor?.pid?.sensor).toMatchObject({ body: { kind: 'link', id: 1 }, quantity: 'angle' });
  await tool(page, 'e');
  const pidAt = await page.evaluate(() => {
    const l = (window as unknown as { linkageLab: { design: Design } }).linkageLab;
    return l.design.gears[0].center;
  });
  expect(pidAt).toBe(0);
  await tool(page, 'l');
  await click(page, [-0.5, -0.1]); // lock: the motor needs it free, but the lock is the user's call
  expect((await gear()).locked).toBe(true);
  await click(page, [-0.5, -0.1]);
  expect((await gear()).locked).toBe(false);
  await tool(page, 'c');
  await click(page, [-0.5, -0.1]); // the controller off again
  expect((await gear()).motor?.pid).toBeUndefined();
  await tool(page, 'o');
  await click(page, [-0.5, -0.1]); // and the motor
  expect((await gear()).motor).toBeUndefined();
  await tool(page, 'd');
  await click(page, [0.15, 0.15]); // the coupler
  await click(page, [1.0, 0.8]); // the free mass
  now = await design(page);
  expect(now.links.length).toBe(1);
  await tool(page, 'm');
  await click(page, [-0.1, 0]); // the mass taken off B
  expect((await design(page)).points.find((p) => p.id === 1)?.mass ?? 0).toBe(0);
  expect(errors).toEqual([]);
});

test('joining bodies, and the Dimension tool: shown, dragged, hidden', async ({ page }) => {
  const errors = await open(page);
  await load(page, crank());
  await tool(page, 'j');
  await click(page, [-0.3, 0]); // the crank
  await click(page, [-0.3, 0]); // again: cancelled
  await click(page, [-0.3, 0]);
  await click(page, [0.15, 0.15]); // and the coupler: joined
  expect((await design(page)).joins?.length).toBe(1);
  await click(page, [-0.3, 0]);
  await click(page, [0.15, 0.15]); // again: separated
  expect((await design(page)).joins?.length ?? 0).toBe(0);
  await click(page, [1.4, 0.9]); // empty space
  await tool(page, 'u');
  await click(page, [-0.3, 0]); // the crank's length
  await click(page, [0.6, -0.5]); // joint D's position
  expect((await design(page)).dimensions?.length).toBe(2);
  await drag(page, [-0.3, 0.1], [-0.3, 0.35]); // the crank's dimension line, dragged up
  await drag(page, [0.15, 0.15], [0.3, 0.45]); // the coupler's dragged out (it was not shown)
  const dims = (await design(page)).dimensions!;
  expect(dims.length).toBe(3);
  expect(dims.find((x) => x.kind === 'link' && x.id === 0)!.offset).toBeGreaterThan(0.1);
  await click(page, [0.6, -0.5]); // joint D's again: hidden
  expect((await design(page)).dimensions?.length).toBe(2);
  expect(errors).toEqual([]);
});

test('selecting: a joint dragged, a box of parts dragged as one, cycling through parts at one place; copy, cut, paste, duplicate, select all, delete', async ({ page }) => {
  const errors = await open(page);
  await load(page, crank());
  await tool(page, 'v');
  await drag(page, [0.4, 0.3], [0.5, 0.4]); // joint C dragged
  expect((await design(page)).points.find((p) => p.id === 2)!.x).toBeCloseTo(0.5, 1);
  await drag(page, [-0.7, -0.2], [0.0, 0.2]); // a box round A and B
  const multi = await page.evaluate(() => (window as unknown as { linkageLab: LabTools }).linkageLab.multi);
  expect(multi?.points.sort()).toEqual([0, 1]);
  await drag(page, [-0.3, 0], [-0.3, -0.2]); // the group dragged by its bar
  expect((await design(page)).points.find((p) => p.id === 0)!.y).toBeCloseTo(-0.2, 1);
  await click(page, [-0.1, -0.2]); // B: the joint and both bars are there
  await click(page, [-0.1, -0.2]); // again: the next thing under it
  await expect(page.locator('#hint')).toContainText('click again in the same spot');
  await page.mouse.move(...(await screen(page, [1.0, 0.6])));
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  expect((await design(page)).points.length).toBe(8);
  await page.keyboard.press('ControlOrMeta+x'); // the pasted copy, cut
  expect((await design(page)).points.length).toBe(4);
  await click(page, [0.2, 0.1]); // the coupler
  await page.keyboard.press('ControlOrMeta+d');
  await page.mouse.move(...(await screen(page, [0.8, 0.8])));
  await click(page, [0.8, 0.8]); // the copy placed
  expect((await design(page)).links.length).toBe(3);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+d'); // nothing selected
  await expect(page.locator('#hint')).toContainText('Select something to duplicate');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  expect((await design(page)).points.length).toBe(0);
  await page.keyboard.press('ControlOrMeta+z');
  expect((await design(page)).points.length).toBe(6);
  expect(errors).toEqual([]);
});

test('the initial state: a crank pulled round into a new pose, a rate set by the mouse, and cleared', async ({ page }) => {
  const errors = await open(page);
  await load(page, crank());
  await tool(page, 'i');
  await click(page, [1.4, 0.9]); // nothing there
  await click(page, [-0.2, 0]); // the crank
  await expect(page.locator('#ic-menu')).toBeVisible();
  await page.locator('#ic-menu [data-k][data-rate="0"]').first().click();
  await page.mouse.move(...(await screen(page, [-0.5, 0.4])), { steps: 10 });
  await page.waitForTimeout(500);
  await page.mouse.click(...(await screen(page, [-0.5, 0.4]))); // settle
  const b = (await design(page)).points.find((p) => p.id === 1)!;
  expect(b.y).toBeGreaterThan(0.1); // pulled up round its pivot
  expect(Math.hypot(b.x + 0.5, b.y)).toBeCloseTo(0.4, 2); // the crank keeping its length
  const crankMid = async (): Promise<Vec> => {
    const p = (await design(page)).points;
    const [a, c] = [p.find((q) => q.id === 0)!, p.find((q) => q.id === 1)!];
    return [(a.x + c.x) / 2, (a.y + c.y) / 2];
  };
  await click(page, await crankMid()); // the crank, where it is now
  await page.locator('#ic-menu [data-rate="1"]').first().click();
  await page.mouse.move(...(await screen(page, [0.2, 0.5])), { steps: 6 });
  await page.mouse.click(...(await screen(page, [0.2, 0.5])));
  expect(Object.keys((await design(page)).initialRates ?? {}).length).toBeGreaterThan(0);
  await click(page, await crankMid());
  await page.locator('#ic-menu .sm-clear').click();
  expect((await design(page)).initialRates).toBeUndefined();
  await click(page, await crankMid());
  await page.locator('#ic-menu .sm-cancel').click();
  await expect(page.locator('#ic-menu')).toBeHidden();
  expect(errors).toEqual([]);
});

test('the ground: turned on under the machine, a waypoint dragged, one added by a double click and removed', async ({ page }) => {
  const errors = await open(page);
  await load(page, crank());
  await page.evaluate(() => (document.querySelector('#ground') as HTMLInputElement).click());
  const ground = async () => (await design(page)).ground!;
  const g = await ground();
  expect(g.points.length).toBe(9);
  await tool(page, 'v');
  const [x0, y0] = g.points[4];
  await click(page, [x0, y0]); // the ground: its waypoints show
  await drag(page, [x0, y0], [x0, y0 - 0.2]); // one dragged down
  expect((await ground()).points[4][1]).toBeLessThan(y0 - 0.1);
  const x = (g.points[1][0] + g.points[2][0]) / 2;
  const [sx, sy] = await screen(page, [x, y0]);
  await page.mouse.dblclick(sx, sy);
  expect((await ground()).points.length).toBe(10);
  await page.keyboard.press('Delete');
  expect((await ground()).points.length).toBe(9);
  await page.evaluate(() => (document.querySelector('#ground') as HTMLInputElement).click());
  expect((await design(page)).ground).toBeUndefined();
  expect(errors).toEqual([]);
});

test('wiring a chip: to a motor, a PID controller, a joint, a bar and a gear (asked which), and the wires refused', async ({ page }) => {
  const errors = await open(page);
  const d = crank();
  d.gears.push({ id: 0, center: 0, radius: 0.15, teeth: 15, mass: 0.5, locked: false, motor: { torque: 1, noLoadRpm: 60, mounted: true, lever: { color: '#f00', scale: 1, position: 0 } } });
  d.points.push({ id: 6, x: 0.9, y: -0.1, kind: 'fixed', mass: 0 });
  d.gears.push({ id: 1, center: 6, radius: 0.12, teeth: 12, mass: 0.5, locked: false, motor: { torque: 1, noLoadRpm: 60, mounted: true, pid: { kp: 1, ki: 0, kd: 0, offset: 0, sensor: null, color: '#0f0' } } });
  await load(page, d);
  await tool(page, 'h');
  await click(page, [-0.9, 0.6]); // a chip on the ground
  expect((await design(page)).chips?.length).toBe(1);
  await tool(page, 't');
  await click(page, [0.6, -0.5]); // no chip chosen yet
  await expect(page.locator('#hint')).toContainText('Click a chip first');
  await click(page, [-0.9, 0.6]); // the chip
  await click(page, [-0.5, -0.07]); // the motor's gear: drive it or sense it?
  await expect(page.locator('#wire-menu')).toBeVisible();
  await page.locator('#wire-menu [data-i="0"]').click(); // drive it, in the lever's place
  await expect(page.locator('#hint')).toContainText('in place of lever');
  await click(page, [0.6, -0.5]); // joint D: sensed
  await click(page, [0.15, 0.15]); // the coupler: sensed where clicked
  await click(page, [0.15, 0.15]); // again: refused
  await expect(page.locator('#hint')).toContainText('already senses');
  await click(page, [0.9, -0.19]); // the second gear's lower rim: through its controller
  await page.locator('#wire-menu [data-i="0"]').click();
  await click(page, [1.4, 0.9]); // nothing there
  await expect(page.locator('#hint')).toContainText("wire goes to");
  const wires = (await design(page)).wires!;
  expect(wires.map((w) => w.to.kind).sort()).toEqual(['motor', 'pid', 'sensor', 'sensor']);
  await click(page, [-0.9, 0.6]); // the chip again: let go
  expect(errors).toEqual([]);
});
