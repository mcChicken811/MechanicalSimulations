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
import { ChipWorkerCore, NetworkGuard } from './ChipWorkerCore';
import type { FromWorker, LoadStage, PyodideFiles, ToWorker } from './protocol';

interface WorkerScope {
  postMessage(m: FromWorker): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
}
const scope = self as unknown as WorkerScope;

// A classic worker (a module worker made from a blob fails on a page opened from disk), without
// importScripts: Pyodide refuses to load where it sees it, and the worker never uses it.
for (let o: object | null = scope; o; o = Object.getPrototypeOf(o)) delete (o as Record<string, unknown>).importScripts;

async function startPython(files: PyodideFiles, stage: (s: LoadStage) => void): Promise<PythonHost> {
  stage('python');
  const { loadPyodide } = (await import(/* @vite-ignore */ `${files.core}pyodide.mjs`)) as { loadPyodide(o: object): Promise<PyodideAPI> };
  const py = await loadPyodide({ indexURL: files.core, packageBaseUrl: files.packages, env: { PYTHONHASHSEED: '0' } });
  return new PythonHost(py);
}

const core = new ChipWorkerCore((m) => scope.postMessage(m), new NetworkGuard(scope), startPython);
scope.onmessage = (e) => void core.receive(e.data);
