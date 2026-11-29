/**
 * Linkage Lab without the page, in Node: built into `dist/headless.mjs` (`npm run build`).
 *
 * - `node dist/headless.mjs examples`: the examples' names.
 * - `node dist/headless.mjs design NAME`: an example's design, as JSON (to build packages from in tests).
 * - `node dist/headless.mjs export <design or project .json | --example NAME> <out.llpkg> [--gravity m/s²] [--damping 1/s] [--step s] [--integrator NAME] [--tolerance x] [--friction on|off]`:
 *   package a design for training, as the app's Export package does: a project with the Simulation
 *   block's settings it was saved with (gravity, air drag, integrator, step, tolerance, friction),
 *   each flag given overriding its setting; a design or an example with the app's defaults.
 * - `node dist/headless.mjs serve`: the training engine, over standard input and output (EngineServer.ts).
 * - `node dist/headless.mjs policy NAME.json NAME.npz '[[obs…], …]'`: a policy's commands for observations, as a chip computes
 *   them (JSON on standard output), to check the app's evaluation against Python's.
 *
 * @module
 */
import { readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { runCommand } from './commands';
import { serveFrames } from './EngineServer';

runCommand(process.argv[2], process.argv.slice(3), {
  readText: (path) => readFile(path, 'utf8'),
  readBytes: (path) => readFile(path),
  writeBytes: (path, data) => writeFile(path, data),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  serve: () => {
    // standard output carries the protocol: anything logged goes to standard error
    console.log = console.info = console.warn = (...a: unknown[]) => process.stderr.write(`${a.join(' ')}\n`);
    return serveFrames(process.stdin, (b) => process.stdout.write(b));
  },
}).then(
  (code) => (process.exitCode = code),
  (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  },
);
