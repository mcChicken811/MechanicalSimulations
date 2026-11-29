/**
 * What the code editor's worker does with each message (assistWorker.ts only wires it): starting
 * Jedi once, then answering requests, the packages a program imports fetched first. Given how to
 * start, so tests can drive it.
 *
 * @module
 */
import type { PyodideFiles } from '../worker/protocol';
import type { AssistRequest } from './PythonAssistHost';
import type { FromAssist, ToAssist } from './assistWorker';

/** The assist host, as the worker uses it. */
export interface AssistHost {
  packages(code: string): Promise<void>;
  answer(r: AssistRequest): unknown;
}

export class AssistWorkerCore {
  private host: Promise<AssistHost> | null = null;

  constructor(
    private readonly post: (m: FromAssist) => void,
    private readonly start: (files: PyodideFiles) => Promise<AssistHost>,
  ) {}

  /** A message answered: its result posted with its id, or why it failed. */
  receive(m: ToAssist): Promise<void> {
    return this.answer(m).then(
      (result) => this.post({ id: m.id, result }),
      (err: unknown) => this.post({ id: m.id, failed: err instanceof Error ? err.message : String(err) }),
    );
  }

  private async answer(m: ToAssist): Promise<unknown> {
    if (m.kind === 'start') {
      await (this.host ??= this.start(m.files));
      return null;
    }
    const h = await this.host;
    if (!h) throw new Error('Jedi is not loaded');
    if ('code' in m) void h.packages(m.code);
    return h.answer(m);
  }
}
