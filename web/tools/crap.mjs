#!/usr/bin/env node
/**
 * CRAP scores (Change Risk Anti-Patterns) of the app's functions: how risky each one is to change,
 * from how complex it is and how much of it the tests run.
 *
 *     CRAP = c² · (1 − cov)³ + c
 *
 * with c the function's cyclomatic complexity and cov the fraction of its statements the tests ran.
 * A fully tested function scores its complexity; an untested one c² + c. The project's limit is
 * 10: above it a function is too complex for its tests (test it more or split it).
 *
 * Reads the statement coverage Vitest wrote (`coverage/coverage-final.json`, from
 * `vitest run --coverage`) and, where `tools/crap-e2e.mjs` has run them, the browser tests'
 * (`coverage-e2e/`): a statement counts as run if either ran it. Parses each file with oxc to find
 * its functions and their complexity, prints the worst and a summary by folder, and writes every
 * function to `coverage/crap.json`.
 *
 *     node tools/crap.mjs [--top N] [--only TEXT] [--files LIST] [--threshold S] [--max S] [--unit]
 *                         [--e2e DIR] [--record-full]
 *
 * --top N        how many of the worst to list (25)
 * --only TEXT    only files whose path contains TEXT, e.g. `mechanics/`
 * --files LIST   only these files, comma-separated, relative to `src/` (tools/crap-changed.mjs)
 * --threshold S  the score counted as too high in the summary (10)
 * --max S        exit with 1 if any function listed scores above S (for checks)
 * --unit         the unit tests' coverage alone
 * --e2e DIR      the browser tests' coverage from DIR (relative to `web/`) instead of `coverage-e2e/`
 * --record-full  a full run (`npm run crap`): note its commit in `tools/crap-full-run.json`, which
 *                tools/crap-changed.mjs counts the lines changed since from
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseSync } from 'oxc-parser';
import { e2eRan } from './e2eCoverage.mjs';

const web = resolve(import.meta.dirname, '..');
const src = resolve(web, 'src');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const top = Number(opt('--top', 25));
const only = opt('--only', '');
const threshold = Number(opt('--threshold', 10));
const max = opt('--max', undefined);
const listed = opt('--files', null)?.split(',').filter(Boolean);
const e2eDir = resolve(web, opt('--e2e', 'coverage-e2e'));

/** McCabe's decision points, as ESLint's `complexity` counts them. */
function decisions(node) {
  switch (node.type) {
    case 'IfStatement':
    case 'ConditionalExpression':
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement':
    case 'WhileStatement':
    case 'DoWhileStatement':
    case 'CatchClause':
    case 'LogicalExpression': // && || ??
      return 1;
    case 'SwitchCase':
      return node.test ? 1 : 0;
    case 'AssignmentExpression':
      return ['&&=', '||=', '??='].includes(node.operator) ? 1 : 0;
    default:
      return 0;
  }
}

const isFunction = (n) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

function keyName(key, computed) {
  if (computed) return '[…]';
  if (key.type === 'PrivateIdentifier') return `#${key.name}`;
  return key.name ?? String(key.value);
}

/** What the function is called, from where it sits: `Class.method`, `name`, `outer › (arrow)`. */
function functionName(fn, parent, cls, outer) {
  if (fn.id?.name) return fn.id.name;
  switch (parent?.type) {
    case 'MethodDefinition': {
      const name = keyName(parent.key, parent.computed);
      const kind = parent.kind === 'get' || parent.kind === 'set' ? `${parent.kind} ` : '';
      return `${kind}${cls ?? '(class)'}.${parent.kind === 'constructor' ? 'constructor' : name}`;
    }
    case 'PropertyDefinition':
      return `${cls ?? '(class)'}.${keyName(parent.key, parent.computed)}`;
    case 'VariableDeclarator':
      if (parent.id.type === 'Identifier') return parent.id.name;
      break;
    case 'Property':
      return outer ? `${outer} › ${keyName(parent.key, parent.computed)}` : keyName(parent.key, parent.computed);
  }
  const anon = fn.type === 'ArrowFunctionExpression' ? '(arrow)' : '(function)';
  return outer ? `${outer} › ${anon}` : anon;
}

/** Every function of a file with its complexity and its span, as UTF-16 offsets. */
function functionsOf(file, text) {
  const { program, errors } = parseSync(file, text);
  if (errors.length) console.warn(`crap: ${relative(web, file)}: ${errors[0].message}`);
  const found = [];
  const walk = (node, parent, fn, cls) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const n of node) walk(n, parent, fn, cls);
      return;
    }
    if (typeof node.type !== 'string') return;
    let here = fn;
    if (isFunction(node) && node.body) {
      here = { name: functionName(node, parent, cls, fn?.name), start: node.start, end: node.end, body: node.body.start, complexity: 1 };
      found.push(here);
    } else if (fn) fn.complexity += decisions(node);
    const inClass = node.type === 'ClassDeclaration' || node.type === 'ClassExpression' ? (node.id?.name ?? cls) : cls;
    for (const k in node) if (k !== 'type' && k !== 'start' && k !== 'end') walk(node[k], node, here, inClass);
  };
  walk(program, null, null, null);
  return found;
}

/** Turns UTF-16 offsets into Istanbul's positions: line from 1, column from 0. */
function positions(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - starts[lo] };
  };
}

const before = (a, b) => a.line < b.line || (a.line === b.line && a.column <= b.column);

/** The innermost function whose span holds `p`. */
function innermost(fns, p) {
  let best;
  for (const f of fns) if (before(f.from, p) && before(p, f.to) && (!best || before(best.from, f.from))) best = f;
  return best;
}

const crap = (c, cov) => c * c * (1 - cov) ** 3 + c;

let coverage;
try {
  coverage = JSON.parse(readFileSync(resolve(web, 'coverage/coverage-final.json'), 'utf8'));
} catch {
  console.error('crap: no coverage/coverage-final.json: run `npm run crap` (or `npx vitest run --coverage` first)');
  process.exit(2);
}

// the browser tests' coverage too, where tools/crap-e2e.mjs has run them (--unit: the unit tests' alone)
const wanted = (file) => (!only || file.includes(only)) && (!listed || listed.includes(file));
const files = Object.entries(coverage).filter(([path]) => wanted(relative(src, path)));
if (listed && !files.length) {
  console.error(`crap: none of --files has coverage: ${listed.join(', ')}`);
  process.exit(2);
}
const queries = files.flatMap(([path, data]) => [
  ...Object.values(data.statementMap).map((loc) => ({ path, ...loc.start })),
  ...Object.values(data.fnMap).map((entry) => ({ path, ...entry.loc.start })),
]);
const e2e = args.includes('--unit') ? null : e2eRan(e2eDir, queries);
let q = 0;
const inBrowser = () => (e2e ? e2e.ran[q++] === 1 : (q++, false));

const all = [];
for (const [path, data] of files) {
  const file = relative(src, path);
  const text = readFileSync(path, 'utf8');
  const at = positions(text);
  const fns = functionsOf(path, text).map((f) => ({ ...f, from: at(f.start), to: at(f.end), statements: 0, covered: 0, calls: 0 }));
  for (const [id, loc] of Object.entries(data.statementMap)) {
    const b = inBrowser(); // (called for every statement, to keep in step with the queries)
    const ran = data.s[id] > 0 || b;
    const f = innermost(fns, loc.start);
    if (!f) continue;
    f.statements++;
    if (ran) f.covered++;
  }
  for (const [id, entry] of Object.entries(data.fnMap)) {
    const b = inBrowser();
    const called = data.f[id] > 0 || b;
    const f = innermost(fns, entry.loc.start);
    if (f && called) f.calls = 1;
  }
  for (const f of fns) {
    // a function with no statement of its own (`(x) => x * 2` inside another's line) counts as run if it was called
    const cov = f.statements ? f.covered / f.statements : f.calls > 0 ? 1 : 0;
    all.push({ file, line: f.from.line, name: f.name, complexity: f.complexity, coverage: cov, statements: f.statements, crap: crap(f.complexity, cov) });
  }
}
all.sort((a, b) => b.crap - a.crap || b.complexity - a.complexity);

const pct = (x) => `${Math.round(100 * x)}%`;
const pad = (s, n) => String(s).padStart(n);
const high = all.filter((f) => f.crap > threshold);
const statements = all.reduce((s, f) => s + f.statements, 0);
const covered = all.reduce((s, f) => s + f.coverage * f.statements, 0);

console.log(`\nCRAP: ${all.length} functions in ${new Set(all.map((f) => f.file)).size} files${only ? ` matching "${only}"` : ''}, statement coverage from ${e2e ? `the unit tests and ${e2e.tests} browser tests` : 'the unit tests'}`);
if (e2e?.stale.length) console.log(`  changed since the browser tests ran, so counted from the unit tests alone: ${e2e.stale.length} files (rerun tools/crap-e2e.mjs)`);
console.log(`  ${high.length} score above ${threshold} (${pct(high.length / (all.length || 1))}); statements run: ${pct(covered / (statements || 1))}\n`);
console.log(`${pad('CRAP', 8)} ${pad('complexity', 10)} ${pad('covered', 7)}  function`);
for (const f of all.slice(0, top)) console.log(`${pad(f.crap.toFixed(0), 8)} ${pad(f.complexity, 10)} ${pad(pct(f.coverage), 7)}  ${f.name}  src/${f.file}:${f.line}`);

const folders = new Map();
for (const f of all) {
  const folder = f.file.includes('/') ? f.file.slice(0, f.file.indexOf('/')) : '(src)';
  const g = folders.get(folder) ?? { functions: 0, high: 0, statements: 0, covered: 0, worst: 0 };
  g.functions++;
  if (f.crap > threshold) g.high++;
  g.statements += f.statements;
  g.covered += f.coverage * f.statements;
  g.worst = Math.max(g.worst, f.crap);
  folders.set(folder, g);
}
console.log(`\n${'folder'.padEnd(14)} ${pad('functions', 9)} ${pad(`>${threshold}`, 5)} ${pad('run', 5)} ${pad('worst', 7)}`);
for (const [name, g] of [...folders].sort((a, b) => b[1].high - a[1].high))
  console.log(`${name.padEnd(14)} ${pad(g.functions, 9)} ${pad(g.high, 5)} ${pad(pct(g.covered / (g.statements || 1)), 5)} ${pad(g.worst.toFixed(0), 7)}`);

writeFileSync(resolve(web, 'coverage/crap.json'), JSON.stringify({ threshold, functions: all }, null, 1));
console.log(`\nAll ${all.length} in coverage/crap.json; line by line in coverage/index.html`);

if (args.includes('--record-full') && e2e) recordFull();

/** Note this full run: its commit (and whether the tree had changes beyond it), its date, how many browser tests it measured. */
function recordFull() {
  const git = (...a) => execFileSync('git', a, { cwd: web, encoding: 'utf8' }).trim();
  const date = new Date().toLocaleDateString('sv'); // (local, YYYY-MM-DD, as the journal's)
  const run = { commit: git('rev-parse', '--short', 'HEAD'), uncommitted: git('status', '--porcelain', '--', 'src', 'e2e').length > 0, date, browserTests: e2e.tests };
  writeFileSync(resolve(web, 'tools/crap-full-run.json'), `${JSON.stringify(run, null, 2)}\n`);
  console.log(`Full run noted in tools/crap-full-run.json (commit ${run.commit}): commit it with the change.`);
}

if (max !== undefined && all.some((f) => f.crap > Number(max))) {
  console.error(`crap: ${all.filter((f) => f.crap > Number(max)).length} functions score above ${max}`);
  process.exit(1);
}
