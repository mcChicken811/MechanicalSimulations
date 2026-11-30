#!/usr/bin/env node
/**
 * CRAP scores of the code changed since the last full run (`npm run crap:changed`), from only the
 * tests that can reach it: what `npm run crap` checks for every function, in a fraction of the time.
 *
 * 1. The last full run is the commit in `tools/crap-full-run.json` (`npm run crap` notes it). Once
 *    FULL_RUN_LINES lines of code (added plus removed, in web/src, web/e2e, web/tools, python and
 *    cpp, uncommitted included) have changed since, it stops and asks for a full run instead.
 * 2. The files changed since then (or since `--base REF`): `web/src` TypeScript (and its unit
 *    tests), `web/e2e` specs and `python/linkage_lab`.
 * 3. Unit tests: `vitest related` runs those that import a changed file, with coverage of the
 *    changed files only.
 * 4. Browser tests: those whose coverage in the last full run (`coverage-e2e/raw/<test id>.json`)
 *    ran code of a changed file, those of a changed spec file, and those new since; all of them if
 *    `e2e/lab.ts` or the Playwright settings changed, or there is no full run's coverage here. They
 *    run on a coverage build in `coverage-e2e-changed/`, leaving the full run's coverage as it was.
 * 5. The report (`tools/crap.mjs`) for the changed files; and `python/tools/crap.py` for changed
 *    Python modules. Exits with 1 if a function scores above `--max` (10), 3 if a full run is due.
 *
 *     node tools/crap-changed.mjs [--base REF] [--max S]
 *
 * @module
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { testsMeasured, testsTouching } from './e2eCoverage.mjs';

/** Lines of code changed since the last full run at which a full run (`npm run crap`) is due. */
export const FULL_RUN_LINES = 2000;
const CODE = ['web/src', 'web/e2e', 'web/tools', 'python', 'cpp'];

const web = resolve(import.meta.dirname, '..');
const root = resolve(web, '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const max = opt('--max', '10');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
const run = (cmd, a, cwd = web) => spawnSync(cmd, a, { cwd, stdio: 'inherit' }).status;
const untracked = (paths) => git('ls-files', '--others', '--exclude-standard', '--', ...paths).split('\n').filter(Boolean);

/** The last full run, as `npm run crap` noted it, or null. */
function lastFullRun() {
  try {
    return JSON.parse(readFileSync(resolve(web, 'tools/crap-full-run.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** Lines of code added plus removed since `commit`, the working tree's changes and new files included. */
function linesChangedSince(commit) {
  let n = 0;
  for (const row of git('diff', '--numstat', commit, '--', ...CODE).split('\n')) {
    const [added, removed] = row.split('\t');
    if (added && added !== '-') n += Number(added) + Number(removed); // ('-': a binary file)
  }
  for (const f of untracked(CODE)) n += readFileSync(resolve(root, f), 'utf8').split('\n').length;
  return n;
}

/** The files changed since `base` that still exist, relative to the repository, by kind. */
function changedSince(base) {
  const paths = [...git('diff', '--name-only', base, '--', 'web', 'python').split('\n'), ...untracked(['web', 'python'])];
  const all = [...new Set(paths)].filter((p) => p && existsSync(resolve(root, p)));
  const isSource = (p) => /^web\/src\/.*\.ts$/.test(p) && !/\.(test|d)\.ts$/.test(p) && !p.startsWith('web/src/testing/');
  return {
    source: all.filter(isSource),
    unitTests: all.filter((p) => /^web\/src\/.*\.test\.ts$/.test(p)),
    specs: all.filter((p) => /^web\/e2e\/.*\.spec\.ts$/.test(p)),
    everyBrowserTest: all.some((p) => p === 'web/e2e/lab.ts' || p === 'web/playwright.config.ts'),
    python: all.filter((p) => /^python\/linkage_lab\/.*\.py$/.test(p)),
  };
}

/** Every browser test: its id and where it is (`e2e/file.spec.ts:line`). */
function browserTests() {
  const out = execFileSync('npx', ['playwright', 'test', '--list', '--reporter=json'], { cwd: web, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const tests = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) tests.push({ id: spec.id, at: `e2e/${spec.file}:${spec.line}` });
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of JSON.parse(out).suites) walk(s);
  return tests;
}

/** The browser tests to run for the changes (see the module's comment), as `file:line` locations. */
function browserTestsFor(changed) {
  const tests = browserTests();
  const full = resolve(web, 'coverage-e2e');
  const measured = testsMeasured(full);
  if (changed.everyBrowserTest || !measured) {
    console.log(`crap:changed: running every browser test (${measured ? 'their shared helpers or settings changed' : 'no full run’s browser coverage here'})`);
    return tests.map((t) => t.at);
  }
  const touching = testsTouching(full, changed.source.map((p) => resolve(root, p)));
  const specs = new Set(changed.specs.map((p) => relative('web', p)));
  return tests.filter((t) => touching.has(t.id) || !measured.has(t.id) || specs.has(t.at.slice(0, t.at.lastIndexOf(':')))).map((t) => t.at);
}

/** Python's CRAP for the changed modules: the tests run once, each module reported from that run. */
function pythonCrap(modules) {
  const py = resolve(root, 'python/.venv/bin/python');
  if (!modules.length) return 0;
  if (!existsSync(py)) {
    console.log('crap:changed: Python changed, but there is no python/.venv: see introduction.md to set it up');
    return 2;
  }
  let status = 0;
  modules.forEach((m, i) => {
    const only = relative('python/linkage_lab', m);
    status ||= run(py, ['tools/crap.py', '--only', only, '--max', max, ...(i ? ['--no-run'] : [])], resolve(root, 'python'));
  });
  return status;
}

const full = lastFullRun();
if (!full) {
  console.error('crap:changed: no full run noted (tools/crap-full-run.json): run `npm run crap` first');
  process.exit(2);
}
const lines = linesChangedSince(full.commit);
console.log(`crap:changed: ${lines} lines of code changed since the last full run (commit ${full.commit}, ${full.date})`);
if (lines >= FULL_RUN_LINES) {
  console.error(`crap:changed: that is ${FULL_RUN_LINES} or more: a full run is due instead (npm run crap; project-rule.md)`);
  process.exit(3);
}

const changed = changedSince(opt('--base', full.commit));
const unit = [...changed.source, ...changed.unitTests];
if (!unit.length && !changed.specs.length && !changed.python.length) {
  console.log('crap:changed: no app or Python code changed: nothing to check');
  process.exit(0);
}
let status = 0;
if (unit.length) run('npx', ['vitest', 'related', '--run', '--coverage', '--passWithNoTests', ...unit.map((p) => resolve(root, p))]); // (a failing test's coverage still counts, as in the full run)
if (changed.source.length) {
  const locations = browserTestsFor(changed);
  console.log(`crap:changed: ${locations.length} browser tests reach the changes`);
  if (locations.length) run('node', ['tools/crap-e2e.mjs', '--out', 'coverage-e2e-changed', ...locations]);
  const files = changed.source.map((p) => relative('web/src', p)).join(',');
  status = run('node', ['tools/crap.mjs', '--files', files, '--top', '1000', '--max', max, ...(locations.length ? ['--e2e', 'coverage-e2e-changed'] : ['--unit'])]);
}
status ||= pythonCrap(changed.python);
process.exit(status);
