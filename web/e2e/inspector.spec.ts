import type { Page } from '@playwright/test';
import { expect, open, test } from './lab';

/**
 * The inspector worked control by control: for each kind of part in examples that have them
 * (joints on rails with stops, bars, racks, springs, gears and wheels with motors, levers and PID
 * controllers, propellers, chips and wires), every field changed, box ticked, list chosen and
 * button pressed, editing and while it runs; and the measurements clicked. Nothing may fail.
 */

type Sel = { kind: string; id: number };

const EXAMPLES = [
  'Bead on a swinging rod, with end stops',
  'Rack and pinion on a spring',
  'Geared five-bar linkage',
  'Robot-arm joint held by a PID controller',
  'Twin-rotor drone with a lever per motor',
  'Motor car on wheels over hills',
  'Pendulum to swing up, with a chip for training',
  'Tower Bridge: bascules opening (beam forces, deflection)',
];

/** Opens an example by name; its parts, each kind's first few. */
async function openNamed(page: Page, name: string): Promise<Sel[]> {
  return page.evaluate((n) => {
    const l = (window as unknown as { linkageLab: { examples: string[]; openExample: (i: number) => void; design: Record<string, { id: number; motor?: { lever?: unknown; pid?: unknown } }[]> } }).linkageLab;
    const i = l.examples.indexOf(n);
    if (i < 0) throw new Error(`no example ${n}`);
    l.openExample(i);
    const d = l.design;
    const s: Sel[] = [];
    const few = <T>(xs: T[] | undefined) => (xs ?? []).slice(0, 3);
    for (const p of few(d.points)) s.push({ kind: 'point', id: p.id });
    for (const x of few(d.links)) s.push({ kind: 'link', id: x.id });
    for (const x of few(d.springs)) s.push({ kind: 'spring', id: x.id });
    for (const g of few(d.gears)) {
      s.push({ kind: 'gear', id: g.id });
      if (g.motor?.lever) s.push({ kind: 'lever', id: g.id });
      if (g.motor?.pid) s.push({ kind: 'pid', id: g.id });
    }
    for (const c of few(d.chips)) s.push({ kind: 'chip', id: c.id });
    for (const w of few(d.wires)) s.push({ kind: 'wire', id: w.id });
    return s;
  }, name);
}

/**
 * Every control of the part's inspector worked in turn, each on the part as it was: editing, the
 * example opened again before each (`example`: its index); while it runs (null), the part selected
 * again and its settings opened. How many were worked.
 */
async function workControls(page: Page, sel: Sel, example: number | null): Promise<number> {
  return page.evaluate(
    ([s, ex]) => {
      type L = { select: (x: Sel | null) => void; openExample: (i: number) => void; design: Record<string, { id: number }[]> };
      const l = (window as unknown as { linkageLab: L }).linkageLab;
      // files, editors and picks that wait for the user
      const skip = new Set(['i-uploadprog', 'i-loadpolicy', 'i-attach', 'i-downloadprog', 'i-psensor', 'i-wire', 'i-editprog', 'i-newprog', 'i-newblocks', 'm-back']);
      const list = { point: 'points', link: 'links', spring: 'springs', gear: 'gears', lever: 'gears', pid: 'gears', chip: 'chips', wire: 'wires' }[s.kind]!;
      const fire = (c: Element, ...evs: string[]) => evs.forEach((e) => c.dispatchEvent(new Event(e, { bubbles: true })));
      let done = 0;
      for (let i = 0; i < 60; i++) {
        if (ex !== null) l.openExample(ex);
        if (!(l.design[list] ?? []).some((x) => x.id === s.id)) break; // deleted
        l.select(s);
        if (ex === null) (document.querySelector('#m-settings') as HTMLElement | null)?.click();
        const all = [...document.querySelectorAll<HTMLInputElement>('#inspector input, #inspector select, #inspector button')].filter((c) => !c.disabled && !skip.has(c.id) && !c.classList.contains('pin')); // (pinned, it would leave the side: pins.spec.ts)
        if (i >= all.length) break;
        const c = all[i];
        if (c.tagName === 'BUTTON' || c.type === 'checkbox') c.click();
        else if (c.tagName === 'SELECT') {
          const o = (c as unknown as HTMLSelectElement).options;
          (c as unknown as HTMLSelectElement).selectedIndex = o.length - 1;
          fire(c, 'change');
        } else {
          c.value = c.type === 'number' ? String((Number(c.value) || 0) + 1) : c.type === 'color' ? '#336699' : c.value || '1';
          fire(c, 'input', 'change');
        }
        done++;
      }
      return done;
    },
    [sel, example] as const,
  );
}

for (const name of EXAMPLES)
  test(`the inspector worked control by control: ${name}`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors = await open(page);
    let worked = 0;
    const index = await page.evaluate((n) => (window as unknown as { linkageLab: { examples: string[] } }).linkageLab.examples.indexOf(n), name);
    for (const sel of await openNamed(page, name)) worked += await workControls(page, sel, index);
    // while it runs (paused, so parts stay put): the measurements, each graphed and added to a phase plot; then the settings
    const parts = (await openNamed(page, name)).filter((s) => ['point', 'link', 'gear', 'spring'].includes(s.kind));
    await page.mouse.move(700, 450);
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    for (const sel of parts) {
      await page.evaluate((s) => {
        const l = (window as unknown as { linkageLab: { select: (x: Sel) => void } }).linkageLab;
        l.select(s);
        const rows = [...document.querySelectorAll<HTMLButtonElement>('#inspector .m-row')];
        for (const r of rows.slice(0, 4)) r.click();
        rows[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
      }, sel);
      worked += await workControls(page, sel, null);
    }
    await page.keyboard.press('r');
    expect(worked).toBeGreaterThan(10);
    expect(errors).toEqual([]);
  });
