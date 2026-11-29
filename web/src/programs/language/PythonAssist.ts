/**
 * The code editor's help with Python, from the page: one worker (Jedi on Pyodide) for every code
 * editor, started when the first opens (about 2 s, Jedi from the CDN). Until it is ready, or if it
 * cannot load (no network), every answer is null and the editor offers its own simpler completions.
 *
 * @module
 */
import { pyodideFiles } from '../assets';
import type { AssistCompletion, AssistDoc, AssistRequest, AssistSignature } from './PythonAssistHost';
import AssistWorker from './assistWorker?worker&inline';
import type { FromAssist, ToAssist } from './assistWorker';

export type AssistState = 'off' | 'loading' | 'ready' | 'failed';

/** The answers' types, by request. */
interface Answers {
  complete: AssistCompletion[];
  info: AssistDoc | null;
  signature: AssistSignature | null;
  hover: AssistDoc | null;
}

/** Python help for the code editors. */
export class PythonAssist {
  state: AssistState = 'off';
  private worker: Worker | null = null;
  private readonly calls = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  private nextId = 0;
  private readonly waiting = new Set<() => void>();

  /** Start the worker, if it is not started. */
  start() {
    if (this.state !== 'off') return;
    this.state = 'loading';
    const w = new AssistWorker();
    w.onmessage = (e: MessageEvent<FromAssist>) => {
      const c = this.calls.get(e.data.id);
      this.calls.delete(e.data.id);
      if ('failed' in e.data) c?.reject(new Error(e.data.failed));
      else c?.resolve(e.data.result);
    };
    w.onerror = (e) => {
      e.preventDefault();
      this.fail();
    };
    this.worker = w;
    void pyodideFiles()
      .then((files) => this.post({ kind: 'start', files }))
      .then(
        () => {
          this.state = 'ready';
          for (const f of this.waiting) f();
          this.waiting.clear();
        },
        () => this.fail(),
      );
  }

  /** Call `f` once it is ready (at once if it is). */
  whenReady(f: () => void) {
    if (this.state === 'ready') f();
    else this.waiting.add(f);
  }

  /** Jedi's answer; null if it is not ready or failed. */
  async ask<K extends AssistRequest['kind']>(r: Extract<AssistRequest, { kind: K }>): Promise<Answers[K] | null> {
    if (this.state !== 'ready') return null;
    try {
      return (await this.post(r)) as Answers[K];
    } catch {
      return null;
    }
  }

  private post(r: AssistRequest | { kind: 'start'; files: unknown }): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      this.worker!.postMessage({ ...r, id } as ToAssist);
    });
  }

  private fail() {
    this.state = 'failed';
    this.worker?.terminate();
    this.worker = null;
    for (const c of this.calls.values()) c.reject(new Error('the Python help stopped'));
    this.calls.clear();
    this.waiting.clear();
  }
}

/** The page's one. */
export const pythonAssist = new PythonAssist();
