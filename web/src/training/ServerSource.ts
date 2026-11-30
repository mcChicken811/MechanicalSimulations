/**
 * The local training server (`linkage-lab serve`), from the app it serves: its runs listed,
 * started, stopped, paused and followed live, and each run's files read as a run folder's are. The
 * app knows it was opened from the server when it was served over HTTP with a token in its address.
 *
 * @module
 */
import { FileBackedRun } from './RunSource';

/** A run as the server lists it. */
export interface ServerRunSummary {
  id: string;
  status: string;
  created: string | null;
  chip: number;
  algorithm: string | null;
  steps: number | null;
  best: { step: number; return: number } | null;
  error: string | null;
  /** The project it was started from (its id and name), or null. */
  project: { id: string; name: string } | null;
}

/** A live event from a training run: a metrics line, an episode or checkpoint written, or its status. */
export interface LiveEvent {
  kind: 'metric' | 'episode' | 'checkpoint' | 'status' | 'error';
  data: Record<string, unknown>;
}

/** What the server said went wrong: its own words if it gave them, else its status. */
async function failure(r: Response): Promise<string> {
  const e = (await r.json().catch(() => ({}))) as { detail?: string; error?: string };
  return e.detail ?? e.error ?? `the server answered ${r.status}`;
}

/** The server the app was opened from. */
export class ServerConnection {
  constructor(
    readonly base: string,
    private readonly token: string,
  ) {}

  /** The server, if the page came from one (http(s) with ?token=…). */
  static fromLocation(loc: Location = location): ServerConnection | null {
    const token = new URLSearchParams(loc.search).get('token');
    return /^https?:$/.test(loc.protocol) && token ? new ServerConnection(loc.origin, token) : null;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const r = await fetch(`${this.base}/api${path}`, this.request(method, body));
    if (!r.ok) throw new Error(await failure(r));
    return (await r.json()) as T;
  }

  /** A request with the token, and a JSON body if there is one; never cached. */
  private request(method: 'GET' | 'POST', body?: unknown): RequestInit {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}` };
    if (body) headers['Content-Type'] = 'application/json';
    return { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' };
  }

  info(): Promise<{ version: string; algorithms: string[]; devices: string[]; runs: string }> {
    return this.call('GET', '/info');
  }

  runs(): Promise<ServerRunSummary[]> {
    return this.call('GET', '/runs');
  }

  /** Start a run of a spec on a package, of a project (or none); its id. Throws with what is wrong with the spec. */
  async start(spec: unknown, pkg: Uint8Array, name: string, project: { id: string; name: string } | null = null): Promise<string> {
    let s = '';
    for (let i = 0; i < pkg.length; i += 0x8000) s += String.fromCharCode(...pkg.subarray(i, i + 0x8000));
    return (await this.call<{ id: string }>('POST', '/runs', { spec, package: btoa(s), name, project })).id;
  }

  control(id: string, action: 'stop' | 'pause' | 'resume'): Promise<ServerRunSummary> {
    return this.call('POST', `/runs/${encodeURIComponent(id)}/${action}`);
  }

  run(id: string): ServerRun {
    return new ServerRun(this, id);
  }

  /** Follow a run live; returns a function that stops following. */
  live(id: string, f: (e: LiveEvent) => void): () => void {
    const ws = new WebSocket(`${this.base.replace(/^http/, 'ws')}/api/runs/${encodeURIComponent(id)}/live?token=${encodeURIComponent(this.token)}`);
    ws.onmessage = (m) => f(JSON.parse(String(m.data)) as LiveEvent);
    return () => ws.close();
  }

  /** A run's file (null if it has none). */
  async file(id: string, path: string): Promise<Uint8Array | null> {
    const r = await fetch(`${this.base}/api/runs/${encodeURIComponent(id)}/files/${path.split('/').map(encodeURIComponent).join('/')}`, { headers: { Authorization: `Bearer ${this.token}` }, cache: 'no-store' });
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  }

  files(id: string): Promise<string[]> {
    return this.call('GET', `/runs/${encodeURIComponent(id)}/files`);
  }
}

/** A run on the server, read file by file. */
export class ServerRun extends FileBackedRun {
  private listed: string[] = [];

  constructor(
    readonly server: ServerConnection,
    readonly id: string,
  ) {
    super();
  }

  get name(): string {
    return this.id;
  }

  /** Read the run's list of files again (it grows as it trains). */
  async refresh() {
    this.listed = await this.server.files(this.id);
  }

  protected paths(): string[] {
    return this.listed;
  }

  /** Whether the run had a file when last refreshed. */
  has(path: string): boolean {
    return this.listed.includes(path);
  }

  file(path: string): Promise<Uint8Array | null> {
    return this.server.file(this.id, path);
  }
}
