import type { Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, lab, open, test } from './lab';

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

test('a project saved as a file and loaded again; designs loaded, imported and refused', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker); // as a download
  const [download] = await Promise.all([page.waitForEvent('download'), press(page, '#save-project')]);
  const saved = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(saved.format).toBeTruthy();
  const [d2] = await Promise.all([page.waitForEvent('download'), press(page, '#save-design')]);
  expect(JSON.parse(await readFile((await d2.path())!, 'utf8')).design.points.length).toBeGreaterThan(0);
  // a project with other settings, beam colouring, view and background
  const project = { ...saved, design, controls: { ...saved.controls, friction: true }, beamColour: { q: 'M', mode: 'dist', scale: 'set', fixed: { M: 5 } }, view: { ox: 300, oy: 200, scale: 150 }, background: { kind: 'blueprint' } };
  await choose(page, '#load-project', 'mine.project.json', JSON.stringify(project));
  await expect(hint(page)).toContainText('Loaded project mine');
  expect(await lab(page, (l) => l.design.links.length)).toBe(1);
  await choose(page, '#load-project', 'no-view.project.json', JSON.stringify({ ...project, view: null, beamColour: 'x', controls: undefined, background: undefined }));
  await choose(page, '#load-design', 'bar.design.json', JSON.stringify({ format: saved.format.replace('project', 'design'), version: 1, design }));
  await choose(page, '#load-design', 'bare.json', JSON.stringify(design)); // a bare design
  await expect(hint(page)).toContainText('Loaded bare');
  await choose(page, '#load-design', 'mine.project.json', JSON.stringify(project)); // a project's drawing only
  await choose(page, '#load-project', 'bare.json', JSON.stringify(design)); // a design is not a project
  await expect(hint(page)).toContainText('is a design, not a project');
  await choose(page, '#load-design', 'nonsense.json', '{"a": 1}');
  await expect(hint(page)).toContainText('is not a Linkage Lab design');
  await choose(page, '#load-design', 'broken.json', '{not json');
  await expect(hint(page)).toContainText('is not a JSON file');
  // imported: its outline follows the mouse until a click places it
  await choose(page, '#import-design', 'bar.json', JSON.stringify(design));
  await expect.poll(() => page.locator('#canvas').evaluate((c) => (c as HTMLElement).style.cursor)).toContain('copy'); // (the file read: its outline follows the mouse)
  await page.mouse.move(500, 300);
  await page.mouse.click(520, 320);
  expect(await lab(page, (l) => l.design.links.length)).toBe(2);
  await choose(page, '#import-design', 'empty.json', JSON.stringify({ ...design, points: [], links: [] }));
  await expect(hint(page)).toContainText('is empty');
  // a mechanism package exported
  const [pkg] = await Promise.all([page.waitForEvent('download'), press(page, '#export-package')]);
  expect(pkg.suggestedFilename()).toMatch(/\.llpkg$/);
  expect(errors).toEqual([]);
});

test('the gallery: the current project saved, opened, updated, renamed, imported and deleted; asked first about unsaved changes', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate((d) => (window as unknown as { linkageLab: { loadDesign: (x: unknown) => void } }).linkageLab.loadDesign(d), design);
  await press(page, '#gallery-btn');
  const g = page.locator('#gallery');
  await expect(g).toBeVisible();
  await g.locator('.g-save').click();
  const mine = g.locator('.g-own-section .g-card:not(.g-save)').first();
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
  // renamed and described (double-click the name)
  const name = g.locator('.g-name-edit');
  if (await name.isVisible()) {
    await name.fill('My bar');
    await name.dispatchEvent('change');
    await g.locator('.g-desc-edit').fill('A bar on a pivot');
    await g.locator('.g-desc-edit').dispatchEvent('change');
  }
  await g.locator('.g-filter').fill('bar');
  await g.locator('.g-filter').fill('');
  await g.locator('.g-replace').click(); // updated with the current project
  await g.locator('.g-import').click(); // its drawing added: placed with a click
  await page.mouse.click(600, 300);
  // opened with unsaved changes: asked, cancelled; then opened without saving, not asked again this session
  await press(page, '#gallery-btn');
  await mine.click();
  await g.locator('.g-open').click();
  const dialog = page.locator('.dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-id="cancel"]').click();
  await press(page, '#gallery-btn');
  await mine.click();
  await g.locator('.g-open').click();
  await dialog.locator('.d-remember input').check();
  await dialog.locator('[data-id="open"]').click();
  await expect(hint(page)).not.toContainText('error');
  // an example opened from the gallery, then another with saving to the gallery first
  await page.evaluate((d) => (window as unknown as { linkageLab: { loadDesign: (x: unknown) => void } }).linkageLab.loadDesign(d), design);
  await page.evaluate(() => sessionStorage.clear());
  await press(page, '#gallery-btn');
  await g.locator('.g-card[data-key^="e:"]').first().dblclick();
  const ask = page.locator('.dialog');
  if (await ask.isVisible()) await ask.locator('[data-id="gallery"]').click();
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
