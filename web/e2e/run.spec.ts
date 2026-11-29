import type { Page } from '@playwright/test';
import type { Design } from '../src/mechanics/model';
import { expect, open, test } from './lab';

/** Running mechanisms of the tests' own: bars breaking, settings changed mid-run, the forces on welded bodies measured. */

type Vec = [number, number];
type LabRun = { loadDesign: (d: Design, scale?: number) => void; toScreen: (v: Vec) => Vec; design: Design; running: boolean; simError: string | null };
const lab = <T>(page: Page, f: (l: LabRun) => T) => page.evaluate(`(${f.toString()})(window.linkageLab)`) as Promise<T>;
const load = (page: Page, d: Design) => page.evaluate((x) => (window as unknown as { linkageLab: LabRun }).linkageLab.loadDesign(x), d);
/** Set a setting on the side bar (checked, or a value), as a change from the user. */
const setting = (page: Page, sel: string, value: boolean | string) =>
  page.evaluate(
    ([s, v]) => {
      const el = document.querySelector(s as string) as HTMLInputElement;
      if (typeof v === 'boolean') el.checked = v;
      else el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    [sel, value] as const,
  );

/** A heavy bar on a pivot, let go level. */
const beam = (): Design => ({
  points: [{ id: 0, x: -0.6, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 0.6, y: 0, kind: 'free', mass: 2 }],
  links: [{ id: 0, a: 0, b: 1, mass: 5 }],
  springs: [], gears: [], meshes: [], rackMeshes: [],
});

/** Two bars welded into an L on a pivot, and a gear welded to the first. */
const welded = (): Design => ({
  points: [{ id: 0, x: -0.5, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 0, y: 0, kind: 'free', mass: 0 }, { id: 2, x: 0, y: -0.4, kind: 'free', mass: 0.5 }],
  links: [{ id: 0, a: 0, b: 1, mass: 1 }, { id: 1, a: 1, b: 2, mass: 1 }],
  springs: [], meshes: [], rackMeshes: [],
  gears: [{ id: 0, center: 0, radius: 0.12, teeth: 12, mass: 0.5, locked: false }],
  joins: [{ id: 0, a: { kind: 'link', id: 0 }, b: { kind: 'link', id: 1 } }, { id: 1, a: { kind: 'gear', id: 0 }, b: { kind: 'link', id: 0 } }],
});

test('bars break while it runs, the run carrying on in pieces; Reset puts them back', async ({ page }) => {
  const errors = await open(page);
  await load(page, beam());
  await setting(page, '#break-at', '0.5');
  await setting(page, '#breakable', true);
  await page.mouse.move(700, 450);
  await page.keyboard.press('Space');
  await expect(page.locator('#hint')).toContainText('Broke:', { timeout: 10_000 });
  expect(await lab(page, (l) => l.design.links.length)).toBeGreaterThan(1);
  await page.waitForTimeout(300);
  expect(await lab(page, (l) => [l.running, l.simError])).toEqual([true, null]);
  await page.keyboard.press('r');
  expect(await lab(page, (l) => l.design.links.length)).toBe(1);
  await setting(page, '#breakable', false);
  expect(errors).toEqual([]);
});

test('settings changed while it runs rebuild it in place; the forces on welded bodies, a joint and a gear measured', async ({ page }) => {
  const errors = await open(page);
  await load(page, welded());
  await page.mouse.move(700, 450);
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  await setting(page, '#gravity', false); // rebuilt with the state carried over
  await page.waitForTimeout(200);
  await setting(page, '#gravity', true);
  expect(await lab(page, (l) => [l.running, l.simError])).toEqual([true, null]);
  await page.keyboard.press('Space'); // paused: parts are measured where they are drawn
  /** Where joints a and b are drawn now, mixed: t = 0 at a, 1 at b. */
  const drawn = (a: number, b: number, t: number) =>
    page.evaluate(
      ([i, j, u]) => {
        const l = (window as unknown as { linkageLab: { drawn: Map<number, Vec>; toScreen: (v: Vec) => Vec } }).linkageLab;
        const [p, q] = [l.drawn.get(i)!, l.drawn.get(j)!];
        return l.toScreen([p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]);
      },
      [a, b, t],
    );
  for (const [a, b, t, want] of [[0, 1, 0.5, /weld/], [1, 2, 0.5, /weld/], [0, 0, 0, /joint/i]] as [number, number, number, RegExp][]) {
    await page.mouse.click(...(await drawn(a, b, t)));
    await expect(page.locator('#inspector')).toContainText(want);
  }
  await page.mouse.click(...(await drawn(0, 0, 0))); // the part measured, clicked again: let go
  await page.keyboard.press('r');
  expect(errors).toEqual([]);
});
