import { afterEach, expect, test, vi } from 'vitest';
import { ServerConnection } from './ServerSource';

afterEach(() => vi.unstubAllGlobals());

/** A fetch answering with `status` and `body`, recording what was asked. */
function server(status: number, body: unknown) {
  const asked: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    return { ok: status < 400, status, json: async () => (body === undefined ? Promise.reject(new Error('no json')) : body), arrayBuffer: async () => new Uint8Array([1, 2]).buffer };
  });
  return asked;
}

test('the token goes with every call, and a body as JSON', async () => {
  const asked = server(200, { id: 'run-1' });
  const s = new ServerConnection('http://127.0.0.1:8000', 'tok');
  expect(await s.start({ version: 1 }, new Uint8Array([104, 105]), 'swing')).toBe('run-1');
  const { url, init } = asked[0];
  expect(url).toBe('http://127.0.0.1:8000/api/runs');
  expect(init.headers).toEqual({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' });
  expect(JSON.parse(String(init.body))).toEqual({ spec: { version: 1 }, package: btoa('hi'), name: 'swing', project: null });
  await s.start({}, new Uint8Array(), 'x', { id: 'p1', name: 'Mine' });
  expect(JSON.parse(String(asked[1].init.body)).project).toEqual({ id: 'p1', name: 'Mine' }); // (whose it is)
  asked.splice(1, 1);
  await s.info();
  expect(asked[1].init).toMatchObject({ method: 'GET', body: undefined, headers: { Authorization: 'Bearer tok' } });
});

test('what goes wrong is said in the server’s words, or by its status', async () => {
  const s = new ServerConnection('http://x', 't');
  server(422, { detail: 'the spec observes nothing' });
  await expect(s.runs()).rejects.toThrow('the spec observes nothing');
  server(500, { error: 'out of memory' });
  await expect(s.control('a b', 'stop')).rejects.toThrow('out of memory');
  server(502, undefined);
  await expect(s.files('r')).rejects.toThrow('the server answered 502');
});

test('a run’s files, read through the server', async () => {
  const asked = server(200, ['metrics.jsonl']);
  const run = new ServerConnection('http://x', 't').run('r 1');
  await run.refresh();
  expect(run.has('metrics.jsonl')).toBe(true);
  expect(run.name).toBe('r 1');
  expect(await run.file('episodes/a b.npz')).toEqual(new Uint8Array([1, 2]));
  expect(asked.at(-1)!.url).toBe('http://x/api/runs/r%201/files/episodes/a%20b.npz');
  expect(ServerConnection.fromLocation({ protocol: 'file:', search: '?token=t', origin: 'null' } as Location)).toBeNull();
  expect(ServerConnection.fromLocation({ protocol: 'http:', search: '?token=t', origin: 'http://h' } as Location)?.base).toBe('http://h');
});
