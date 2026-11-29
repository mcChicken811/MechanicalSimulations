/**
 * What the browser tests share: the page to open, Playwright's `test` with coverage for `npm run crap`,
 * and helpers that drive the app through `window.linkageLab`.
 *
 * @module
 */
import { test as base, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/** The built page, opened from disk as a user would; `npm run crap` gives its own build, with a source map. */
export const PAGE = process.env.E2E_PAGE ? pathToFileURL(resolve(process.env.E2E_PAGE)).href : new URL('../dist/index.html', import.meta.url).href;

/**
 * Playwright's `test`, saving each test's V8 coverage of the page's script (the one with a source
 * map) when `npm run crap` asks for it (`E2E_COVERAGE`), for tools/crap.mjs.
 */
export const test = base.extend<{ coverage: void }>({
  coverage: [
    async ({ page }, use, info) => {
      const dir = process.env.E2E_COVERAGE;
      if (!dir) return use();
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      await use();
      const scripts = (await page.coverage.stopJSCoverage()).filter((e) => e.source?.includes('sourceMappingURL=index-'));
      await mkdir(dir, { recursive: true });
      await writeFile(resolve(dir, `${info.testId}.json`), JSON.stringify(scripts.map((e) => ({ length: e.source!.length, functions: e.functions }))));
    },
    { auto: true },
  ],
});
export { expect } from '@playwright/test';

export type Lab = {
  design: {
    points: { id: number; x: number; y: number }[];
    links: { id: number; a: number; b: number }[];
    gears: { id: number; center: number; radius: number; propeller?: unknown }[];
    springs: { id: number; a: number; b: number }[];
    chips?: { id: number; on: { kind: string; id: number } | null; program?: { kind: string } | null }[];
    wires?: { id: number; chip: number; length: number; to: { kind: string } }[];
  };
  sim: { q: Float64Array; qd: Float64Array } | null;
  running: boolean;
  simError: string | null;
  openExample: (i: number) => void;
  select: (s: { kind: string; id: number } | null) => void;
  toScreen: (v: [number, number]) => [number, number];
  pythonHelp: 'off' | 'loading' | 'ready' | 'failed';
};

/** Pyodide's files served from node_modules in place of the CDN, so the tests run offline (packages not there, such as Jedi before the unit tests have fetched it, from the CDN). */
export async function servePyodide(page: Page) {
  const dir = new URL('../node_modules/pyodide/', import.meta.url);
  await page.context().route(/cdn\.jsdelivr\.net\/pyodide\/v[\d.]+\/full\/(.+)$/, async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    const type = name.endsWith('.wasm') ? 'application/wasm' : name.endsWith('.js') || name.endsWith('.mjs') ? 'text/javascript' : name.endsWith('.json') ? 'application/json' : 'application/zip';
    try {
      await route.fulfill({ body: await readFile(decodeURIComponent(new URL(name, dir).pathname)), contentType: type, headers: { 'access-control-allow-origin': '*' } });
    } catch {
      await (name.endsWith('.whl') ? route.continue() : route.fulfill({ status: 404 }));
    }
  });
}

/** Opens the page and collects its errors: every test ends by checking there were none. */
export async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(PAGE);
  await page.waitForFunction(() => 'linkageLab' in window);
  return errors;
}

/** Runs f on the page's `window.linkageLab` (f must not use anything from this file). */
export const lab = <T>(page: Page, f: (l: Lab) => T) => page.evaluate(`(${f.toString()})(window.linkageLab)`) as Promise<T>;

export async function openExample(page: Page, i: number) {
  await page.evaluate((k) => (window as unknown as { linkageLab: Lab }).linkageLab.openExample(k), i);
}

/** Screen position of a bar's midpoint, as drawn. */
export async function barMid(page: Page, id: number): Promise<[number, number]> {
  return page.evaluate((lid) => {
    const l = (window as unknown as { linkageLab: Lab }).linkageLab;
    const bar = l.design.links.find((x) => x.id === lid)!;
    const [a, b] = [bar.a, bar.b].map((pid) => l.design.points.find((p) => p.id === pid)!);
    return l.toScreen([(a.x + b.x) / 2, (a.y + b.y) / 2]);
  }, id);
}

