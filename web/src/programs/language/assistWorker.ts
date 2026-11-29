/**
 * The code editor's worker: Pyodide with Jedi (`PythonAssistHost`), apart from the page and from
 * the chips' worker (which runs programs in step with the simulation, and is restarted when one
 * hangs). It reads programs, never runs them.
 *
 * @module
 */
import type { PyodideAPI } from 'pyodide';
import type { PyodideFiles } from '../worker/protocol';
import { type AssistRequest, PythonAssistHost } from './PythonAssistHost';

/** What the page asks: to start (once), then requests; each answered with its id. */
export type ToAssist = ({ kind: 'start'; files: PyodideFiles } | AssistRequest) & { id: number };
export type FromAssist = { id: number; result: unknown } | { id: number; failed: string };

interface WorkerScope {
  postMessage(m: FromAssist): void;
  onmessage: ((e: MessageEvent<ToAssist>) => void) | null;
}
const scope = self as unknown as WorkerScope;

// A classic worker without importScripts, as the chips' (Pyodide refuses to load where it sees it).
for (let o: object | null = scope; o; o = Object.getPrototypeOf(o)) delete (o as Record<string, unknown>).importScripts;

let host: Promise<PythonAssistHost> | null = null;

async function start(files: PyodideFiles): Promise<PythonAssistHost> {
  const { loadPyodide } = (await import(/* @vite-ignore */ `${files.core}pyodide.mjs`)) as { loadPyodide(o: object): Promise<PyodideAPI> };
  const py = await loadPyodide({ indexURL: files.core, packageBaseUrl: files.packages });
  await py.loadPackage('jedi', { messageCallback: () => {} });
  return new PythonAssistHost(py);
}

async function answer(m: ToAssist): Promise<unknown> {
  if (m.kind === 'start') {
    host ??= start(m.files);
    await host;
    return null;
  }
  const h = await host;
  if (!h) throw new Error('Jedi is not loaded');
  if ('code' in m) void h.packages(m.code);
  return h.answer(m);
}

scope.onmessage = (e) => {
  answer(e.data).then(
    (result) => scope.postMessage({ id: e.data.id, result }),
    (err: unknown) => scope.postMessage({ id: e.data.id, failed: err instanceof Error ? err.message : String(err) }),
  );
};
