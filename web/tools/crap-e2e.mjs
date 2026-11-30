#!/usr/bin/env node
/**
 * The browser tests' coverage, for `tools/crap.mjs`: builds the page unminified with a source map
 * into `coverage-e2e/build/`, then runs the browser tests on it, each writing the V8 coverage of
 * the page's script into `coverage-e2e/raw/` (see e2e/smoke.spec.ts). `--out DIR` (relative to
 * `web/`) writes there instead of `coverage-e2e/`; other arguments go to Playwright (which tests).
 */
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const out = args.indexOf('--out');
const dir = resolve(web, out >= 0 ? args.splice(out, 2)[1] : 'coverage-e2e');
const run = (cmd, args, env = {}) => spawnSync(cmd, args, { cwd: web, stdio: 'inherit', env: { ...process.env, ...env } }).status;

rmSync(dir, { recursive: true, force: true });
if (run('npx', ['vite', 'build', '--outDir', resolve(dir, 'build'), '--emptyOutDir', '--sourcemap', '--minify', 'false', '--logLevel', 'warn']) !== 0) process.exit(1);
// a failing test still ran what it ran: its coverage counts, and the run goes on to the report
run('npx', ['playwright', 'test', ...args], { E2E_PAGE: resolve(dir, 'build/index.html'), E2E_COVERAGE: resolve(dir, 'raw') });
