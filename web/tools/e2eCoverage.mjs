/**
 * Which statements of the source the browser tests ran, from their V8 coverage: `crap-e2e.mjs`
 * builds the page with a source map into `coverage-e2e/build/` and runs the tests, each writing the
 * coverage of the page's script into `coverage-e2e/raw/`. A position of the source is mapped to
 * the built script, and counts as run if the innermost range V8 reports around it ran.
 *
 * @module
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { GREATEST_LOWER_BOUND, LEAST_UPPER_BOUND, TraceMap, generatedPositionFor, originalPositionFor } from '@jridgewell/trace-mapping';

/** The page's own script, as the browser saw it, and its source map. */
function builtScript(build) {
  const html = readFileSync(resolve(build, 'index.html'), 'utf8');
  const m = /sourceMappingURL=(index-[\w-]+\.js\.map)/.exec(html);
  if (!m) throw new Error('crap: coverage-e2e/build/index.html has no source map: rerun tools/crap-e2e.mjs');
  const start = html.indexOf('>', html.lastIndexOf('<script', m.index)) + 1;
  const script = html.slice(start, html.indexOf('</script>', m.index));
  const map = new TraceMap(readFileSync(resolve(build, m[1]), 'utf8'), resolve(build, m[1]));
  return { script, map };
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

/** Marks in `ran` each query whose innermost enclosing range has run (V8's ranges nest). */
function markRun(ranges, queries, ran) {
  ranges.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const stack = [];
  let r = 0;
  for (const q of queries) {
    for (; r < ranges.length && ranges[r].startOffset <= q.offset; r++) {
      while (stack.length && stack.at(-1).endOffset <= ranges[r].startOffset) stack.pop();
      stack.push(ranges[r]);
    }
    while (stack.length && stack.at(-1).endOffset <= q.offset) stack.pop();
    if (stack.length && stack.at(-1).count > 0) ran[q.index] = 1;
  }
}

/**
 * For each of `positions` (`{ path, line, column }`, line from 1 and column from 0, as Istanbul
 * gives them), whether a browser test ran it: an array of 0 and 1, or null without browser coverage.
 * A file changed since the build is left out (all 0), and named in `stale`.
 */
export function e2eRan(dir, positions) {
  const raw = resolve(dir, 'raw');
  if (!existsSync(raw) || !existsSync(resolve(dir, 'build/index.html'))) return null;
  const { script, map } = builtScript(resolve(dir, 'build'));
  const starts = lineStarts(script);
  const fresh = new Map();
  const stale = new Set();
  const isFresh = (path) => {
    if (!fresh.has(path)) {
      const i = map.resolvedSources.indexOf(path);
      const ok = i >= 0 && map.sourcesContent?.[i] === readFileSync(path, 'utf8');
      fresh.set(path, ok);
      if (i >= 0 && !ok) stale.add(path);
    }
    return fresh.get(path);
  };
  const queries = [];
  positions.forEach((p, index) => {
    if (!isFresh(p.path)) return;
    const at = { source: p.path, line: p.line, column: p.column };
    let g = generatedPositionFor(map, { ...at, bias: GREATEST_LOWER_BOUND });
    if (g.line === null) g = generatedPositionFor(map, { ...at, bias: LEAST_UPPER_BOUND });
    if (g.line !== null) queries.push({ index, offset: starts[g.line - 1] + g.column });
  });
  queries.sort((a, b) => a.offset - b.offset);
  const ran = new Uint8Array(positions.length);
  let tests = 0;
  for (const name of readdirSync(raw)) {
    for (const entry of JSON.parse(readFileSync(resolve(raw, name), 'utf8'))) {
      if (entry.length !== script.length) continue; // another build's
      markRun(entry.functions.flatMap((f) => f.ranges), queries, ran);
    }
    tests++;
  }
  return { ran, tests, stale: [...stale] };
}

/**
 * Which browser tests called a function of `files` (absolute paths), by the coverage each saved in
 * `dir/raw/<test id>.json` against the build it ran on: a Set of test ids, or null without that
 * coverage. A function counts where it starts in the source; the page's top-level code, which runs
 * for every test as the page loads (imports, class definitions), does not. A file the build did
 * not have (new since) is touched by none.
 */
export function testsTouching(dir, files) {
  const raw = resolve(dir, 'raw');
  if (!existsSync(raw) || !existsSync(resolve(dir, 'build/index.html'))) return null;
  const { script, map } = builtScript(resolve(dir, 'build'));
  const starts = lineStarts(script);
  const wanted = new Set(files);
  const sourceAt = new Map(); // (offset → whether a changed file's code starts there; the same build for every test)
  const inWanted = (offset) => {
    if (!sourceAt.has(offset)) {
      const line = starts.findLastIndex((s) => s <= offset);
      const { source } = originalPositionFor(map, { line: line + 1, column: offset - starts[line], bias: GREATEST_LOWER_BOUND });
      sourceAt.set(offset, !!source && wanted.has(source));
    }
    return sourceAt.get(offset);
  };
  const touching = new Set();
  for (const name of readdirSync(raw)) {
    const entries = JSON.parse(readFileSync(resolve(raw, name), 'utf8')).filter((e) => e.length === script.length);
    const called = entries.some((e) => e.functions.some((f) => f.ranges[0].startOffset > 0 && f.ranges[0].count > 0 && inWanted(f.ranges[0].startOffset)));
    if (called) touching.add(name.replace(/\.json$/, ''));
  }
  return touching;
}

/** The test ids that have coverage in `dir/raw` (null without it): a test not among them is new since. */
export function testsMeasured(dir) {
  const raw = resolve(dir, 'raw');
  return existsSync(raw) ? new Set(readdirSync(raw).map((n) => n.replace(/\.json$/, ''))) : null;
}
