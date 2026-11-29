/**
 * The chips' worker: Pyodide, with the chips' programs on it (`PythonHost`), apart from the page,
 * so a slow or stuck program never holds the page up. Once Python and the packages the programs
 * import are loaded, the network is taken away before any program runs: a program cannot reach the
 * page, its storage, or the network through the usual APIs.
 *
 * @module
 */
import type { PyodideAPI } from 'pyodide';
import { PythonHost } from '../PythonHost';
import type { FromWorker, LoadStage, PyodideFiles, ToWorker } from './protocol';

interface WorkerScope {
  postMessage(m: FromWorker): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
}
const scope = self as unknown as WorkerScope;

/** What reaches the network from a worker, taken away while programs run. */
const NETWORK = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'Worker', 'SharedWorker', 'caches'];
const removed: { on: object; name: string; d: PropertyDescriptor }[] = [];

/** Take the network away (from the global and the prototypes it inherits from), or give it back. */
function network(on: boolean) {
  if (on) {
    for (const r of removed.splice(0)) Object.defineProperty(r.on, r.name, r.d);
    return;
  }
  for (let o: object | null = scope; o; o = Object.getPrototypeOf(o)) {
    for (const name of NETWORK) {
      const d = Object.getOwnPropertyDescriptor(o, name);
      if (d?.configurable && delete (o as Record<string, unknown>)[name]) removed.push({ on: o, name, d });
    }
  }
}

// A classic worker (a module worker made from a blob fails on a page opened from disk), without
// importScripts: Pyodide refuses to load where it sees it, and the worker never uses it.
for (let o: object | null = scope; o; o = Object.getPrototypeOf(o)) delete (o as Record<string, unknown>).importScripts;

let host: Promise<PythonHost> | null = null;

function start(files: PyodideFiles, stage: (s: LoadStage) => void): Promise<PythonHost> {
  return (host ??= (async () => {
    stage('python');
    const { loadPyodide } = (await import(/* @vite-ignore */ `${files.core}pyodide.mjs`)) as { loadPyodide(o: object): Promise<PyodideAPI> };
    const py = await loadPyodide({ indexURL: files.core, packageBaseUrl: files.packages, env: { PYTHONHASHSEED: '0' } });
    return new PythonHost(py);
  })());
}

async function answer(m: ToWorker): Promise<unknown> {
  if (m.kind === 'load') {
    const stage = (s: LoadStage) => scope.postMessage({ id: m.id, stage: s });
    network(true);
    const h = await start(m.files, stage).catch((e: unknown) => {
      host = null;
      throw e;
    });
    stage('packages');
    await h.packages(m.chips);
    network(false);
    stage('programs');
    return h.load(m.chips, m.seed);
  }
  const h = await host;
  if (!h) throw new Error('Python is not loaded');
  if (m.kind === 'tick') return h.tick(m.inputs);
  h.reset();
  return null;
}

scope.onmessage = (e) => {
  answer(e.data).then(
    (result) => scope.postMessage({ id: e.data.id, result }),
    (err: unknown) => scope.postMessage({ id: e.data.id, failed: err instanceof Error ? err.message : String(err) }),
  );
};
