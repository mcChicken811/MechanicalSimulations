import type { Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, lab, open, openExample, test } from './lab';

/** Files and the gallery: designs and projects saved, loaded, imported and refused; the gallery's projects; the background editor with images. */

/** Press a button by its selector (the side bar slides away when the mouse leaves it, so not by a click where it was). */
const press = (page: Page, sel: string) => page.locator(sel).first().evaluate((b) => (b as HTMLElement).click());

/** Press a button that opens the file dialog, and choose a file of the test's own. */
async function choose(page: Page, sel: string, name: string, body: string | Buffer, mimeType = 'application/json') {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press(page, sel)]);
  await chooser.setFiles({ name, mimeType, buffer: typeof body === 'string' ? Buffer.from(body) : body });
}

const hint = (page: Page) => page.locator('#hint');

/** A bar on a pivot, as a design of the test's own. */
const design = { points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 0.4, y: 0, kind: 'free', mass: 0 }], links: [{ id: 0, a: 0, b: 1, mass: 1 }], springs: [], gears: [], meshes: [], rackMeshes: [] };

/** Choose a design file to import, and answer what it asks: added, or (`override`) in place of the drawing. */
async function importDesign(page: Page, name: string, body: string, override = false) {
  await choose(page, '#import-design', name, body);
  const box = page.locator('.dialog .d-check input');
  await expect(box).not.toBeChecked();
  if (override) await box.check();
  await page.locator('.dialog [data-id="import"]').click();
}

const links = (page: Page) => lab(page, (l) => l.design.links.length);
const opened = (page: Page) => page.locator('#sum-file');
type Stored = { id: string; name: string; project: { design: { links: unknown[] }; controls: Record<string, unknown>; pins: unknown[]; graphs: unknown[]; view?: object; run?: { design: { links: unknown[] } | null; coords: string[] } } };
/** The projects the gallery keeps, newest first. */
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('linkage-lab:projects') ?? '[]')) as Promise<Stored[]>;
const loadDesign = (page: Page, d: object) => page.evaluate((x) => (window as unknown as { linkageLab: { loadDesign: (x: unknown) => void } }).linkageLab.loadDesign(x), d);
/** Press Ctrl/⌘+S on the drawing. */
const save = (page: Page) => page.keyboard.press('ControlOrMeta+s');
const dialog = (page: Page) => page.locator('.dialog');
/** Answer the question a name is asked in (and, `next`, another question follows). */
async function name(page: Page, text: string, next = false) {
  await dialog(page).locator('.d-text input').fill(text);
  await dialog(page).locator('.d-text input').press('Enter');
  if (!next) await expect(dialog(page)).toHaveCount(0);
}

test('a project exported to a file and opened again; designs exported, imported (added, or in place of the drawing) and refused', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker); // as a download
  const [download] = await Promise.all([page.waitForEvent('download'), press(page, '#export-project')]);
  const saved = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(saved.format).toBeTruthy();
  const [d2] = await Promise.all([page.waitForEvent('download'), press(page, '#export-design')]);
  expect(JSON.parse(await readFile((await d2.path())!, 'utf8')).design.points.length).toBeGreaterThan(0);
  // a project with other settings, beam colouring, view and background
  const project = { ...saved, design, controls: { ...saved.controls, friction: true }, beamColour: { q: 'M', mode: 'dist', scale: 'set', fixed: { M: 5 } }, view: { ox: 300, oy: 200, scale: 150 }, background: { kind: 'blueprint' } };
  await choose(page, '#open-project', 'mine.project.json', JSON.stringify(project));
  await expect(hint(page)).toContainText('Opened project mine');
  expect(await links(page)).toBe(1);
  await choose(page, '#open-project', 'no-view.project.json', JSON.stringify({ ...project, view: null, beamColour: 'x', controls: undefined, background: undefined }));
  await expect(hint(page)).toContainText('Opened project no-view');
  await choose(page, '#open-project', 'bare.json', JSON.stringify(design)); // a design is not a project
  await expect(hint(page)).toContainText('is a design, not a project');
  await choose(page, '#import-design', 'nonsense.json', '{"a": 1}');
  await expect(hint(page)).toContainText('is not a Linkage Lab design');
  await choose(page, '#import-design', 'broken.json', '{not json');
  await expect(hint(page)).toContainText('is not a JSON file');
  await expect(dialog(page)).toHaveCount(0);
  // imported: added, its outline following the mouse until a click places it; or cancelled
  await choose(page, '#import-design', 'bar.json', JSON.stringify(design));
  await dialog(page).locator('[data-id="cancel"]').click();
  await expect.poll(() => page.locator('#canvas').evaluate((c) => (c as HTMLElement).style.cursor)).not.toContain('copy');
  await importDesign(page, 'bar.json', JSON.stringify(design));
  await expect.poll(() => page.locator('#canvas').evaluate((c) => (c as HTMLElement).style.cursor)).toContain('copy');
  await page.mouse.move(500, 300);
  await page.mouse.click(520, 320);
  expect(await links(page)).toBe(2);
  // in place of the drawing (a design file, a bare one, a project's drawing), and back with Undo
  for (const [file, body] of [['bar.design.json', { format: saved.format.replace('project', 'design'), version: 1, design }], ['bare.json', design], ['mine.project.json', project]] as const) {
    await importDesign(page, file, JSON.stringify(body), true);
    await expect(hint(page)).toContainText(`Imported ${file.split('.')[0]} in place of the drawing`);
    expect(await links(page)).toBe(1);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await links(page)).toBe(2);
  }
  await importDesign(page, 'empty.json', JSON.stringify({ ...design, points: [], links: [] }));
  await expect(hint(page)).toContainText('is empty');
  // a mechanism package exported
  const [pkg] = await Promise.all([page.waitForEvent('download'), press(page, '#export-package')]);
  expect(pkg.suggestedFilename()).toMatch(/\.llpkg$/);
  expect(errors).toEqual([]);
});

const two = { ...design, points: [...design.points, { id: 2, x: 0.8, y: 0, kind: 'free', mass: 0 }], links: [...design.links, { id: 1, a: 1, b: 2, mass: 1 }] };

test('Ctrl/⌘+S and Save: to the project open; with none open (a first visit, an example, a file, undone past an opening, deleted) as a new one, asking its name', async ({ page }) => {
  const errors = await open(page);
  await page.mouse.move(700, 120);
  await expect(opened(page)).toHaveText('no project open');
  // a first visit: asked, cancelled; then named with Enter
  await save(page);
  await expect(dialog(page)).toContainText('Save as a new project');
  await page.keyboard.press('Escape');
  expect(await stored(page)).toHaveLength(0);
  await loadDesign(page, design);
  await save(page);
  await name(page, 'One');
  await expect(opened(page)).toHaveText('One');
  // edited and saved: to it, without asking; by the button too, and from a field (what is typed in it taken)
  await loadDesign(page, two);
  await save(page);
  await expect(hint(page)).toContainText('Saved “One”');
  await expect(dialog(page)).toHaveCount(0);
  expect((await stored(page)).map((p) => [p.name, p.project.design.links.length])).toEqual([['One', 2]]);
  await page.evaluate(() => (window as unknown as { linkageLab: { select: (s: unknown) => void } }).linkageLab.select({ kind: 'link', id: 0 }));
  await page.locator('#i-mass').fill('7');
  await save(page);
  await expect.poll(async () => ((await stored(page))[0].project.design.links[0] as { mass: number }).mass).toBe(7);
  await loadDesign(page, design);
  await press(page, '#save-project');
  await expect.poll(async () => (await stored(page))[0].project.design.links.length).toBe(1);
  // a design imported in place of the drawing is still the project's
  await importDesign(page, 'two.json', JSON.stringify(two), true);
  await expect(opened(page)).toHaveText('One');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(opened(page)).toHaveText('One');
  // an example: no project's; Undo back past its opening: no project's either, so One is not saved over
  await openExample(page, 1);
  await expect(opened(page)).toHaveText('no project open');
  await page.keyboard.press('ControlOrMeta+z');
  expect(await links(page)).toBe(1);
  await expect(opened(page)).toHaveText('no project open');
  await save(page);
  await expect(dialog(page).locator('.d-text input')).toHaveValue('One');
  await name(page, 'Two');
  await page.keyboard.press('ControlOrMeta+z'); // (an edit of before it was saved: still Two's)
  await expect(opened(page)).toHaveText('Two');
  expect((await stored(page)).map((p) => p.name)).toEqual(['Two', 'One']);
  // a project's file
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  const [d] = await Promise.all([page.waitForEvent('download'), press(page, '#export-project')]);
  await choose(page, '#open-project', 'mine.project.json', await readFile((await d.path())!, 'utf8'));
  await expect(opened(page)).toHaveText('no project open');
  await press(page, '#save-project');
  await expect(dialog(page).locator('.d-text input')).toHaveValue('mine');
  await name(page, '  '); // (none given)
  await expect(opened(page)).toHaveText('Untitled project');
  // renamed in the gallery, then deleted: no project's, with changes to save
  await press(page, '#gallery-btn');
  const g = page.locator('#gallery');
  await expect(g.locator('.g-card.current')).toHaveAttribute('title', 'Untitled project');
  await g.locator('.g-card.current').click();
  await expect(g.locator('.g-notes')).toContainText('open');
  await g.locator('.g-name-edit').fill('Three');
  await g.locator('.g-name-edit').press('Enter');
  await expect(opened(page)).toHaveText('Three');
  await g.locator('.g-delete').click();
  await page.locator('.dialog [data-id="delete"]').click();
  await expect(opened(page)).toHaveText('no project open');
  expect(await page.evaluate(() => localStorage.getItem('linkage-lab:unsaved'))).toBe('1');
  await expect(g.locator('.g-card.current')).toHaveCount(0);
  // another saved over: it is the one open
  await g.locator('.g-own-section .g-card[data-key]', { hasText: 'One' }).click();
  await g.locator('.g-replace').click();
  await expect(opened(page)).toHaveText('One');
  await page.keyboard.press('Escape');
  // one deleted elsewhere (another tab): asked
  await page.evaluate(() => localStorage.setItem('linkage-lab:projects', '[]'));
  await save(page);
  await name(page, 'Four');
  expect((await stored(page)).map((p) => p.name)).toEqual(['Four']);
  // a copy, from the right-click list's command
  await page.mouse.click(700, 120, { button: 'right' });
  await page.keyboard.type('Save as a new project');
  await page.keyboard.press('Enter');
  await name(page, 'Five');
  expect((await stored(page)).map((p) => p.name)).toEqual(['Five', 'Four']);
  await expect(opened(page)).toHaveText('Five');
  expect(errors).toEqual([]);
});

test('a new project from the gallery: asked about unsaved changes, named, empty and open; the one before left as it was', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, two);
  await page.mouse.move(700, 120);
  const g = page.locator('#gallery');
  const make = async () => {
    await press(page, '#gallery-btn');
    await g.locator('.g-new').click();
  };
  await make();
  await expect(dialog(page)).toContainText('A new project replaces your drawing');
  await dialog(page).locator('[data-id="cancel"]').click();
  await expect(g).toBeVisible();
  // saved first (no project open: as a new one), then the new one's name cancelled
  await g.locator('.g-new').click();
  await dialog(page).locator('[data-id="save"]').click();
  await name(page, 'Mine', true);
  await expect(dialog(page)).toContainText('New project');
  await dialog(page).locator('[data-id="cancel"]').click();
  await expect(g.locator('.g-card.current')).toHaveAttribute('title', 'Mine');
  expect(await links(page)).toBe(2);
  // named: the gallery closes on an empty drawing, that project's
  await g.locator('.g-new').click();
  await name(page, 'Fresh');
  await expect(g).toBeHidden();
  await expect(opened(page)).toHaveText('Fresh');
  expect(await links(page)).toBe(0);
  await loadDesign(page, design);
  await save(page);
  expect((await stored(page)).map((p) => [p.name, p.project.design.links.length])).toEqual([['Fresh', 1], ['Mine', 2]]);
  expect(errors).toEqual([]);
});

test('a reload goes on with the project open: the drawing’s unsaved changes kept, its settings, view and pinned inspectors back, so that saving it loses nothing; not once it is gone', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, design);
  await page.mouse.move(700, 120);
  await page.evaluate(() => (document.querySelector('#gravity') as HTMLInputElement).click()); // off
  await page.evaluate(() => (window as unknown as { linkageLab: { select: (s: unknown) => void } }).linkageLab.select({ kind: 'link', id: 0 }));
  await page.locator('#inspector h4 .pin').first().evaluate((b) => (b as HTMLElement).click());
  await expect(page.locator('.pinned-inspector')).toHaveCount(1);
  // a run, with a graph of it
  await page.keyboard.press('Space');
  await page.waitForTimeout(600);
  await page.keyboard.press('Space');
  await page.locator('#status [data-q="E"]').dispatchEvent('pointerdown');
  await page.keyboard.press('r');
  await save(page);
  await name(page, 'Kept');
  const [was] = await stored(page);
  expect([was.project.controls.gravity, was.project.pins.length]).toEqual([false, 1]);
  await loadDesign(page, two); // an edit, not saved
  const reload = async () => {
    await page.reload();
    await page.waitForFunction(() => 'linkageLab' in window);
    await page.mouse.move(700, 120);
  };
  await reload();
  await expect(opened(page)).toHaveText('Kept');
  expect(await links(page)).toBe(2);
  await expect(page.locator('#gravity')).not.toBeChecked();
  await expect(page.locator('.pinned-inspector')).toHaveCount(1);
  await expect(page.locator('.graph-panel .cp-stamp')).toHaveAttribute('title', /mechanism has changed/); // (the run of the drawing saved, not of the one edited since)
  await save(page);
  await expect(hint(page)).toContainText('Saved “Kept”');
  const [now] = await stored(page);
  expect([was, now].map((p) => [p.project.graphs.length, p.project.run!.design?.links.length, p.project.run!.coords])).toEqual([[1, undefined, was.project.run!.coords], [1, 1, was.project.run!.coords]]);
  expect(now.project.design.links.length).toBe(2);
  expect([now.project.controls, now.project.pins.length, now.project.view]).toEqual([was.project.controls, 1, was.project.view]);
  await page.evaluate(() => localStorage.setItem('linkage-lab:projects', '[]'));
  await reload();
  await expect(opened(page)).toHaveText('no project open');
  expect(await links(page)).toBe(2);
  expect(errors).toEqual([]);
});

test('the gallery: a project opened, updated, renamed, imported and deleted; asked first about unsaved changes', async ({ page }) => {
  const errors = await open(page);
  await loadDesign(page, design);
  await page.mouse.move(700, 120);
  await save(page);
  await name(page, 'A bar');
  await press(page, '#gallery-btn');
  const g = page.locator('#gallery');
  await expect(g).toBeVisible();
  const mine = g.locator('.g-own-section .g-card:not(.g-new)').first();
  await mine.click();
  await expect(g.locator('.g-open')).toBeVisible();
  // the preview: dragged, zoomed, fitted; labels off and on
  const pv = await g.locator('.g-preview').boundingBox();
  if (pv) {
    await page.mouse.move(pv.x + pv.width / 2, pv.y + pv.height / 2);
    await page.mouse.down();
    await page.mouse.move(pv.x + pv.width / 2 + 20, pv.y + pv.height / 2 + 10, { steps: 3 });
    await page.mouse.up();
    await page.mouse.wheel(0, -100);
    await page.mouse.dblclick(pv.x + pv.width / 2, pv.y + pv.height / 2);
  }
  await g.locator('.g-labels input').click();
  await g.locator('.g-labels input').click();
  // renamed and described
  await g.locator('.g-name-edit').fill('My bar');
  await g.locator('.g-name-edit').dispatchEvent('change');
  await g.locator('.g-desc-edit').fill('A bar on a pivot');
  await g.locator('.g-desc-edit').dispatchEvent('change');
  await g.locator('.g-filter').fill('bar');
  await g.locator('.g-filter').fill('');
  await g.locator('.g-replace').click(); // updated with the current project
  await g.locator('.g-import').click(); // its drawing added: placed with a click
  await page.mouse.click(600, 300);
  // opened with unsaved changes: asked, cancelled; then opened without saving, not asked again this session
  await press(page, '#gallery-btn');
  await mine.click();
  await g.locator('.g-open').click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).locator('[data-id="cancel"]').click();
  await press(page, '#gallery-btn');
  await mine.click();
  await g.locator('.g-open').click();
  await dialog(page).locator('.d-remember input').check();
  await dialog(page).locator('[data-id="open"]').click();
  await expect(hint(page)).not.toContainText('error');
  // an example opened from the gallery, saving to the project open first
  await loadDesign(page, two);
  await page.evaluate(() => sessionStorage.clear());
  await press(page, '#gallery-btn');
  await g.locator('.g-card[data-key^="e:"]').first().dblclick();
  await dialog(page).locator('[data-id="save"]').click();
  await expect(opened(page)).toHaveText('no project open');
  expect((await stored(page)).map((p) => [p.name, p.project.design.links.length])).toEqual([['My bar', 2]]);
  // deleted: asked, cancelled, then deleted
  await press(page, '#gallery-btn');
  await mine.click();
  await g.locator('.g-delete').click();
  await page.locator('.dialog [data-id="cancel"]').click();
  await g.locator('.g-delete').click();
  await page.locator('.dialog [data-id="delete"]').click();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

const svg = (fill: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="${fill}"/></svg>`);

test('the background editor: images added, moved, resized, set nearer and farther, reordered, filled, deleted', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => {
    const el = document.getElementById('bg-kind') as HTMLSelectElement;
    el.value = 'custom';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await press(page, '#bg-edit');
  const panel = page.locator('.be-done').locator('xpath=ancestor::*[contains(@class,"panel")][1]');
  await choose(page, '.be-add', 'a.svg', svg('#c33'), 'image/svg+xml');
  await choose(page, '.be-add', 'b.svg', svg('#33c'), 'image/svg+xml');
  await choose(page, '.be-add', 'bad.png', Buffer.from('not an image'), 'image/png');
  // the newest is selected, across the middle of the view: dragged, then by its corner
  const c = (await page.locator('canvas').first().boundingBox())!;
  const [cx, cy] = [c.x + c.width / 2, c.y + c.height / 2];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 40, cy + 20, { steps: 4 });
  await page.mouse.up();
  for (const [x, y] of [[c.x + c.width * 0.8 + 40, c.y + c.height * 0.5 + 20 + c.width * 0.3 * 0.5], [c.x + 10, c.y + 10]]) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 30, y - 20, { steps: 3 });
    await page.mouse.up();
  }
  const rows = page.locator('[class*="be-row"], .be-layer');
  const first = (sel: string) => page.locator(sel).first();
  await first('.be-depth').fill('3');
  await first('.be-depth').dispatchEvent('change');
  await first('.be-far').evaluate((el) => {
    (el as HTMLInputElement).click();
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await first('.be-fill').evaluate((b) => (b as HTMLElement).click());
  await first('.be-down').evaluate((b) => (b as HTMLElement).click());
  await first('.be-up').evaluate((b) => (b as HTMLElement).click());
  await page.locator('.be-base').selectOption({ index: 1 });
  void rows;
  void panel;
  // chosen on the drawing and deleted with the key; one by its button
  await page.mouse.click(cx + 40, cy + 20);
  await page.keyboard.press('Delete');
  await first('.be-del').evaluate((b) => (b as HTMLElement).click());
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('a project’s training spec goes with it: kept in the gallery and in its file, another’s or an example’s not shown in its place', async ({ page }) => {
  const errors = await open(page);
  const swing = await page.evaluate(() => (window as unknown as { linkageLab: { examples: string[] } }).linkageLab.examples.findIndex((n) => n.startsWith('Pendulum to swing up')));
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  const editSeed = async (seed?: string) => {
    await press(page, '#new-training');
    const box = page.locator('#training-panel [data-k="seed"]');
    await expect(box).toBeVisible();
    if (seed === undefined) return box.inputValue();
    await box.fill(seed);
    await box.dispatchEvent('change');
    await Promise.all([page.waitForEvent('download'), press(page, '#se-save')]); // (kept as it is saved)
    return seed;
  };
  await openExample(page, swing);
  await editSeed('7');
  await page.mouse.move(700, 120);
  await save(page);
  await name(page, 'Trained');
  // an example: a spec made for it, not the project's
  await openExample(page, 0);
  await openExample(page, swing);
  expect(await editSeed()).toBe('0');
  // the project opened again: its own
  await press(page, '#gallery-btn');
  await page.locator('#gallery .g-card[data-key^="p:"]').first().dblclick();
  if (await dialog(page).isVisible()) await dialog(page).locator('[data-id="open"]').click();
  expect(await editSeed()).toBe('7');
  const [d] = await Promise.all([page.waitForEvent('download'), press(page, '#export-project')]);
  const file = JSON.parse(await readFile((await d.path())!, 'utf8'));
  expect(file.training.spec.seed).toBe(7);
  // from a file, with another; and one with none: a spec made for it
  await choose(page, '#open-project', 'other.project.json', JSON.stringify({ ...file, training: { spec: { ...file.training.spec, seed: 11 } } }));
  expect(await editSeed()).toBe('11');
  await choose(page, '#open-project', 'none.project.json', JSON.stringify({ ...file, training: undefined }));
  expect(await editSeed()).toBe('0');
  expect(errors).toEqual([]);
});
